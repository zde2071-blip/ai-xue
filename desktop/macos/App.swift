import Cocoa
import WebKit

@main
struct StudyApp {
    @MainActor static func main() {
        let app = NSApplication.shared
        #if AIXUE_TEST
        app.setActivationPolicy(.prohibited)
        #else
        app.setActivationPolicy(.regular)
        #endif
        let desktop = Desktop()
        app.delegate = desktop
        withExtendedLifetime(desktop) { app.run() }
    }
}

@MainActor
final class Desktop: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler,
                     WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let main = NSWindow(contentRect:NSRect(x:0,y:0,width:1320,height:830),
                        styleMask:[.titled,.resizable,.closable,.miniaturizable], backing:.buffered,defer:false)
    let service = LocalService()
    var view: WKWebView!
    var school: SchoolWindow?
    var temporary: WKWebsiteDataStore?
    #if AIXUE_TEST
    let storeID = UUID()
    var remember = true
    #else
    private let storeID = UUID(uuidString:"e2328a72-11f5-4819-af2d-627575d0d47a")!
    private var remember: Bool {
        get { UserDefaults.standard.object(forKey:"KeepSchoolProfile") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue,forKey:"KeepSchoolProfile") }
    }
    #endif
    // One named WebKit profile across windows and launches. WebKit and the
    // university control cookie lifetimes, including session-only cookies.
    private lazy var savedSchoolProfile = WKWebsiteDataStore(forIdentifier:storeID)
    private var document = 0
    private var schoolGeneration = 0
    private var ready = false
    private var shuttingDown = false
    private var clearing = false
    private let spinner = NSProgressIndicator()
    private lazy var reader: String = {
        guard let url = Bundle.main.url(forResource:"school-reader",withExtension:"js") else { return "" }
        return (try? String(contentsOf:url,encoding:.utf8)) ?? ""
    }()
    private var workspace: Bool {
        ready && service.ready && Sites.same(view.url,service.origin) && view.url?.path == "/"
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        #if AIXUE_SAMPLE
        config.applicationNameForUserAgent = "AiXueSample/2"
        #else
        config.applicationNameForUserAgent = "AiXueDesktop/2"
        #endif
        config.preferences.inactiveSchedulingPolicy = .none
        #if !AIXUE_SAMPLE
        config.userContentController.add(self,name:"studySchool")
        #endif
        #if AIXUE_TEST || AIXUE_SAMPLE
        config.websiteDataStore = .nonPersistent()
        #endif
        #if AIXUE_SAMPLE
        main.title = "AI 学体验 · 示例资料独立保存"
        #else
        main.title = "AI 学"
        #endif
        main.minSize = NSSize(width:1060,height:690)
        main.isReleasedWhenClosed = false
        main.delegate = self
        view = WKWebView(frame:main.contentView!.bounds,configuration:config)
        view.navigationDelegate = self
        view.uiDelegate = self
        main.contentView = view
        spinner.style = .spinning
        spinner.isDisplayedWhenStopped = false
        spinner.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(spinner)
        NSLayoutConstraint.activate([spinner.centerXAnchor.constraint(equalTo:view.centerXAnchor),
                                     spinner.centerYAnchor.constraint(equalTo:view.centerYAnchor)])
        spinner.startAnimation(nil)
        main.center()
        #if !AIXUE_TEST
        installMenus()
        main.setFrameAutosaveName("AI Xue Workspace")
        main.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        #endif
        service.started = { [weak self] in
            guard let self else { return }
            self.view.load(URLRequest(url:URL(string:self.service.origin + "/")!))
        }
        service.failed = { [weak self] message in self?.failed(message) }
        service.launch()
        #if AIXUE_TEST && AIXUE_SAMPLE
        runSampleTest()
        #elseif AIXUE_TEST
        runTest()
        #endif
    }

    private func installMenus() {
        let menu = NSMenu(), app = NSMenu()
        menu.addItem(withTitle:"AI 学",action:nil,keyEquivalent:"").submenu = app
        app.addItem(withTitle:"关于 AI 学",action:#selector(NSApplication.orderFrontStandardAboutPanel(_:)),keyEquivalent:"")
        app.addItem(.separator())
        app.addItem(withTitle:"打开资料目录",action:#selector(showData),keyEquivalent:"").target = self
        app.addItem(withTitle:"隐藏 AI 学",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"退出 AI 学",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let edit = NSMenu(title:"编辑")
        menu.addItem(withTitle:edit.title,action:nil,keyEquivalent:"").submenu = edit
        for (name,cmd,key) in [("撤销","undo:","z"),("重做","redo:","Z"),("剪切","cut:","x"),
                               ("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")] {
            edit.addItem(withTitle:name,action:Selector(cmd),keyEquivalent:key)
        }
        let window = NSMenu(title:"窗口")
        menu.addItem(withTitle:window.title,action:nil,keyEquivalent:"").submenu = window
        window.addItem(withTitle:"关闭",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        window.addItem(withTitle:"最小化",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        NSApp.mainMenu = menu
    }
    @objc private func showData() {
        if let root = LocalService.dataURL {
            NSWorkspace.shared.open(root.appendingPathComponent("知识库",isDirectory:true))
        }
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if !workspace { return .terminateNow }
        if shuttingDown { return .terminateLater }
        shuttingDown = true
        view.callAsyncJavaScript("return window.StudyDesktop ? await window.StudyDesktop.guard() : true",
                                 arguments:[:],in:nil,in:.page) { [weak self] result in
            self?.shuttingDown = false
            if case let .success(canLeave) = result, let allowed = canLeave as? Bool {
                sender.reply(toApplicationShouldTerminate:allowed)
            } else {
                let alert = NSAlert()
                alert.messageText = "暂时无法确认草稿是否已保存"
                alert.informativeText = "退出可能丢失最新输入。"
                alert.addButton(withTitle:"继续学习")
                alert.addButton(withTitle:"仍然退出")
                sender.reply(toApplicationShouldTerminate:alert.runModal() == .alertSecondButtonReturn)
            }
        }
        return .terminateLater
    }
    func applicationWillTerminate(_ notification: Notification) {
        releaseSchool()
        view.configuration.userContentController.removeScriptMessageHandler(forName:"studySchool")
        service.stop()
    }
    private func failed(_ message: String) {
        #if AIXUE_TEST
        print("FAIL: \(message)")
        service.stop()
        exit(1)
        #else
        ready = false
        releaseSchool()
        let alert = NSAlert()
        alert.messageText = "无法打开 AI 学"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
        #endif
    }
    private func releaseSchool() {
        schoolGeneration += 1
        school?.end()
        school = nil
        temporary = nil
    }
    private func clearProfile(_ completion: @escaping () -> Void) {
        releaseSchool()
        clearing = true
        remember = false
        let store = savedSchoolProfile
        store.removeData(ofTypes:WKWebsiteDataStore.allWebsiteDataTypes(),modifiedSince:.distantPast) { [weak self] in
            self?.clearing = false
            completion()
        }
    }
    func userContentController(_ controller: WKUserContentController, didReceive event: WKScriptMessage) {
        let origin = event.frameInfo.securityOrigin
        guard event.name == "studySchool", event.webView === view, event.frameInfo.isMainFrame, workspace,
              origin.protocol == "http", origin.host == "127.0.0.1", origin.port == view.url?.port,
              let job = Command.decode(event.body) else { return }
        let index = document
        if job.type == "release" { releaseSchool(); return }
        if job.type == "cancel" {
            guard school?.command.request == job.request else { return }
            releaseSchool()
            return
        }
        guard school == nil, !clearing else { return send(job,"failed",index) }
        if job.type == "preferences" || job.type == "retain" {
            if job.type == "retain" { remember = true }
            return send(job,"preferences",index,["remember":remember])
        }
        if job.type == "forget" {
            return clearProfile { [weak self] in self?.send(job,"forgot",index) }
        }
        if job.type == "connect", job.useSaved != true, !job.remember, remember {
            // Closing the dialog while WebKit clears the store cancels this launch too.
            let expected = schoolGeneration + 1
            return clearProfile { [weak self] in
                guard let self, self.schoolGeneration == expected else { return }
                self.begin(job,index)
            }
        }
        begin(job,index)
    }

    private func begin(_ job: Command, _ index: Int) {
        guard index == document, workspace, school == nil, !reader.isEmpty else { return send(job,"failed",index) }
        if job.type == "connect", job.useSaved != true { remember = job.remember }
        let store: WKWebsiteDataStore
        if remember {
            temporary = nil
            store = savedSchoolProfile
        } else {
            store = temporary ?? WKWebsiteDataStore.nonPersistent()
            temporary = store
        }
        let child = SchoolWindow(job,reader:reader,store:store)
        school = child
        child.deliver = { [weak self,weak child] kind, data in
            guard let self, let child, self.school === child else { return }
            if kind != "progress" {
                self.school = nil
                if job.type == "open" || kind == "cancelled" || (kind == "failed" && !["fetch","etd"].contains(job.type)) { self.temporary = nil }
                #if !AIXUE_TEST
                if NSApp.isActive { self.main.makeKeyAndOrderFront(nil) }
                #endif
            }
            self.send(job,kind,index,data)
        }
        child.start()
    }
    private func send(_ job: Command, _ type: String, _ index: Int, _ data: [String:Any] = [:]) {
        guard index == document, workspace else { return }
        var payload = data
        payload["request"] = job.request
        payload["type"] = type
        view.callAsyncJavaScript("""
            if (window === top && location.origin === site && location.pathname === '/')
              window.StudySchool?.receive(payload)
            """,arguments:["payload":payload,"site":service.origin],in:nil,in:.page,completionHandler:nil)
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        let own = Sites.same(url,service.origin)
        let blob = url.scheme == "blob" && url.absoluteString.hasPrefix("blob:" + service.origin + "/")
        if action.targetFrame?.isMainFrame == false {
            return decisionHandler(own || blob || url.scheme == "about" ? .allow : .cancel)
        }
        if action.shouldPerformDownload && (own || blob) { return decisionHandler(.download) }
        if own, url.path == "/", action.targetFrame != nil { return decisionHandler(.allow) }
        if own, url.path.hasPrefix("/api/"), action.navigationType == .linkActivated || action.targetFrame == nil {
            return decisionHandler(.download)
        }
        decisionHandler(.cancel)
        #if !AIXUE_TEST
        if url.scheme == "https", url.user == nil, url.password == nil, action.sourceFrame.isMainFrame,
           action.navigationType == .linkActivated || action.targetFrame == nil { NSWorkspace.shared.open(url) }
        #endif
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
        panel.beginSheetModal(for:main) { result in completionHandler(result == .OK ? panel.url : nil) }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard workspace, frame.isMainFrame else { return completionHandler(false) }
        #if AIXUE_TEST
        completionHandler(true)
        #else
        let alert = NSAlert()
        alert.messageText = "AI 学"
        alert.informativeText = message
        alert.addButton(withTitle:"确认")
        alert.addButton(withTitle:"取消")
        alert.beginSheetModal(for:main) { completionHandler($0 == .alertFirstButtonReturn) }
        #endif
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard workspace, frame.isMainFrame else { return completionHandler(nil) }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for:main) { result in completionHandler(result == .OK ? panel.urls : nil) }
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        document += 1
        ready = false
        releaseSchool()
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        ready = Sites.same(webView.url,service.origin) && webView.url?.path == "/"
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { spinner.stopAnimation(nil) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed("工作区载入失败，请重新打开应用。") }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        releaseSchool()
        if service.ready { webView.reload() }
    }
}
