import Cocoa
import WebKit

// Only linked into the disposable test host by test_updates.py.
extension Desktop {
    func runTest() {
        guard ProcessInfo.processInfo.environment["AI_XUE_DATA_HOME"] != nil,
              let mode = Bundle.main.infoDictionary?["TestMode"] as? String,
              let feed = Bundle.main.infoDictionary?["SUFeedURL"] as? String,
              URL(string:feed)?.host == "127.0.0.1" else { exit(4) }
        guard let screen = main.screen ?? NSScreen.main else { exit(4) }
        let space = main.contentRect(forFrameRect:screen.visibleFrame).size
        let expected = NSSize(width:min(space.width,1160),height:min(space.height,720))
        precondition(main.contentMinSize == expected)
        main.setContentSize(expected)
        precondition(view.bounds.size == expected)
        Task { @MainActor in
            do {
                await until("window.StudyUpdates && document.querySelector('.desktop-status')")
                try await execute("document.querySelector('[data-onboard=skip]')?.click()")
                if mode == "feed" {
                    try await execute("StudyUpdates && window.webkit.messageHandlers.studyUpdates.postMessage('check')")
                } else {
                    await until("document.querySelector('#app-update [data-update=download]')")
                    try await execute("document.querySelector('[data-update=open]')?.click()")
                    try await Task.sleep(nanoseconds:350_000_000)
                    try await execute("""
                      const card=document.getElementById('app-update');
                      card.getAnimations().forEach(a=>a.finish()); const rect=card.getBoundingClientRect();
                      if (rect.width!==330 || rect.x!==18 || innerHeight-rect.bottom!==44 ||
                          !card.textContent.includes('签名测试')) throw Error(JSON.stringify([rect,innerHeight,card.hidden,card.innerText]));
                      card.querySelector('[data-update=later]').click();
                      StudyDesktop.updateStatus();
                      document.querySelector('[data-update=open]').click();
                      card.querySelector('[data-update=download]').click();
                    """)
                }
                if mode == "feed" || mode == "archive" {
                    await until("document.querySelector('#app-update:not([hidden]) [data-update=check]')")
                    service.stop()
                    exit(0)
                }
                await until("document.querySelector('#app-update [data-update=install]')")
                if mode == "valid" {
                    try await execute("document.querySelector('[data-update=install]').click()")
                    return
                }
                // A refused quit must not discard the pending update or restart the workspace.
                try await execute("""
                  window.originalGuard=StudyDesktop.guard;
                  StudyDesktop.guard=async()=>{window.blocked=true;return false};
                  document.querySelector('[data-update=install]').click();
                """)
                await until("window.blocked && !document.querySelector('.update-actions').hidden")
                try await execute("""
                  StudyDesktop.guard=window.originalGuard;
                  document.querySelector('[data-update=install]').click();
                """)
            } catch {
                print("FAIL update UI", error)
                service.stop()
                exit(1)
            }
        }
    }
    private func execute(_ code: String) async throws {
        _ = try await view.evaluateJavaScript("(()=>{"+code+"})()")
    }
    private func until(_ script: String) async {
        for _ in 0..<200 {
            if (try? await view.evaluateJavaScript("Boolean("+script+")")) as? Bool == true { return }
            try? await Task.sleep(nanoseconds:100_000_000)
        }
        print("FAIL waiting for", script)
        print((try? await view.evaluateJavaScript("document.querySelector('#app-update')?.innerText")) ?? "")
        service.stop()
        exit(1)
    }
}
