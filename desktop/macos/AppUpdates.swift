#if AIXUE_UPDATES
import Cocoa
import Sparkle

/// Sparkle owns authentication, extraction, replacement and relaunch. The page can
/// answer an outstanding choice, but cannot supply a feed, package or path.
@MainActor
final class AppUpdates: NSObject, SPUUserDriver {
    private let send: ([String:Any]) -> Void
    private lazy var updater = SPUUpdater(hostBundle:.main, applicationBundle:.main,
                                         userDriver:self, delegate:nil)
    private var started = false
    private var phase = "idle"
    private var version = ""
    private var summary = ""
    private var progress = 0
    private var expected: UInt64 = 0
    private var received: UInt64 = 0
    private var choose: ((SPUUserUpdateChoice) -> Void)?
    private var retryQuit: (() -> Void)?

    init(send: @escaping ([String:Any]) -> Void) { self.send = send }

    func start() {
        if started { publish(phase); return }
        do {
            try updater.start()
            started = true
            // Check once on launch and leave recurring checks to Sparkle.
            if updater.canCheckForUpdates && updater.automaticallyChecksForUpdates {
                updater.checkForUpdatesInBackground()
            }
        } catch { publish("error") }
    }
    private func publish(_ next: String, focus: Bool = false) {
        phase = next
        send(["phase":phase, "version":version, "summary":summary, "progress":progress, "focus":focus])
    }
    func command(_ action: String) {
        switch action {
        case "check":
            if !started { publish("checking"); start() }
            guard started else { return }
            if ["available","downloading","extracting","ready","installing"].contains(phase) {
                publish(phase, focus:true)
            } else if updater.canCheckForUpdates {
                updater.checkForUpdates()
            }
        case "download" where phase == "available", "install" where phase == "ready":
            let reply = choose
            choose = nil
            if phase == "ready" {
                publish("installing")
                if let retryQuit { retryQuit(); return }
            } else {
                progress = 0
                publish("downloading")
            }
            reply?(.install)
        default: break
        }
    }
    func stayedOpen() {
        if phase == "installing" { publish("ready") }
    }
    func show(_ request: SPUUpdatePermissionRequest, reply: @escaping (SUUpdatePermissionResponse) -> Void) {
        reply(SUUpdatePermissionResponse(automaticUpdateChecks:true, sendSystemProfile:false))
    }
    func showUserInitiatedUpdateCheck(cancellation: @escaping () -> Void) { publish("checking") }
    func showUpdateFound(with appcastItem: SUAppcastItem, state: SPUUserUpdateState,
                         reply: @escaping (SPUUserUpdateChoice) -> Void) {
        guard !appcastItem.isInformationOnlyUpdate, appcastItem.fileURL != nil else {
            reply(.dismiss)
            publish("error")
            return
        }
        version = appcastItem.displayVersionString
        summary = String((appcastItem.itemDescription ?? "").prefix(100))
        choose = reply
        retryQuit = nil
        publish(state.stage == .installing ? "ready" : "available", focus:state.userInitiated)
    }
    func showUpdateReleaseNotes(with downloadData: SPUDownloadData) {}
    func showUpdateReleaseNotesFailedToDownloadWithError(_ error: Error) {}
    func showUpdateNotFoundWithError(_ error: Error, acknowledgement: @escaping () -> Void) {
        publish("current")
        acknowledgement()
    }
    func showUpdaterError(_ error: Error, acknowledgement: @escaping () -> Void) {
        publish("error")
        acknowledgement()
    }
    func showDownloadInitiated(cancellation: @escaping () -> Void) {
        received = 0
        expected = 0
        progress = 0
        publish("downloading")
    }
    func showDownloadDidReceiveExpectedContentLength(_ length: UInt64) { expected = length }
    func showDownloadDidReceiveData(ofLength length: UInt64) {
        received += length
        guard expected > 0 else { return }
        let percent = Int(min(100, Double(received) / Double(expected) * 100))
        if percent != progress {
            progress = percent
            publish("downloading")
        }
    }
    func showDownloadDidStartExtractingUpdate() { publish("extracting") }
    func showExtractionReceivedProgress(_ progress: Double) {}
    func showReady(toInstallAndRelaunch reply: @escaping (SPUUserUpdateChoice) -> Void) {
        choose = reply
        publish("ready")
    }
    func showInstallingUpdate(withApplicationTerminated terminated: Bool,
                              retryTerminatingApplication: @escaping () -> Void) {
        if !terminated { retryQuit = retryTerminatingApplication }
    }
    func showUpdateInstalledAndRelaunched(_ relaunched: Bool, acknowledgement: @escaping () -> Void) {
        acknowledgement()
    }
    func dismissUpdateInstallation() {
        choose = nil
        retryQuit = nil
        if !["current","error"].contains(phase) { publish("idle") }
    }
    func showUpdateInFocus() { publish(phase, focus:true) }
}
#endif
