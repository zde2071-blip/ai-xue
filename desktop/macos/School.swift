import Cocoa
import WebKit

enum Sites {
    static let core = "https://core.xjtlu.edu.cn"
    static let etd = "https://etd.xjtlu.edu.cn"
    #if AIXUE_TEST && !AIXUE_SAMPLE
    static let origins = Array(CommandLine.arguments[1...3])
    #else
    static let origins = ["https://ebridge.xjtlu.edu.cn", core, etd]
    #endif
    static let steps = ["ebridge", "lm", "etd"]
    #if AIXUE_TEST && !AIXUE_SAMPLE
    static let entries = ["/", "/my", "/index.html"]
    #else
    static let entries = ["/urd/sits.urd/run/siw_portal.url", "/my/", "/index.html"]
    #endif
    static let authenticationHosts = [
        "sso.xjtlu.edu.cn", "authcenter.xjtlu.edu.cn", "uim.xjtlu.edu.cn",
        "trust.xjtlu.edu.cn", "portalapp.xjtlu.edu.cn",
        "sso-xjtlu-edu-cn-s.xjtlu.edu.cn", "uim-xjtlu-edu-cn-s.xjtlu.edu.cn",
        "authcenter-xjtlu-edu-cn-s.xjtlu.edu.cn", "portalapp-xjtlu-edu-cn-s.xjtlu.edu.cn",
        "login.microsoftonline.com", "login.microsoft.com", "login.live.com"
    ]
    static func authentication(_ url: URL?) -> Bool {
        #if AIXUE_TEST && !AIXUE_SAMPLE
        if same(url, origins[0]), url?.path == "/university-login" { return true }
        #endif
        guard let url, let host = url.host?.lowercased() else { return false }
        return authenticationHosts.contains(host) && same(url, "https://" + host)
    }
    static func same(_ uri: URL?, _ origin: String) -> Bool {
        guard let url = uri, let base = URL(string: origin), url.user == nil, url.password == nil,
              url.scheme == base.scheme, url.host?.lowercased() == base.host else { return false }
        let port = base.scheme == "https" ? 443 : 80
        return (url.port ?? port) == (base.port ?? port)
    }
    static func school(_ url: URL) -> Bool {
        #if AIXUE_TEST
        return origins.contains { same(url, $0) }
        #else
        guard url.scheme == "https", url.user == nil, url.password == nil, (url.port ?? 443) == 443,
              let host = url.host?.lowercased() else { return false }
        return host.hasSuffix(".xjtlu.edu.cn") || authentication(url)
        #endif
    }
    static func route(_ url: String, fetch: Bool) -> Bool {
        func matches(_ pattern: String) -> Bool {
            url.range(of: pattern, options:.regularExpression) == url.startIndex..<url.endIndex
        }
        if matches(#"^https://core\.xjtlu\.edu\.cn/mod/(resource|folder)/view\.php\?id=[1-9][0-9]{0,11}$"#) { return true }
        if matches(#"^https://etd\.xjtlu\.edu\.cn/index\.html#/(SearchDetail/[\w-]+|(New)?PaperDetail/[\w-]+/[\w-]+/[\w-]+)$"#) { return true }
        return !fetch && (matches(#"^https://core\.xjtlu\.edu\.cn/mod/quiz/view\.php\?id=[1-9][0-9]{0,11}$"#) || matches(#"^https://core\.xjtlu\.edu\.cn/mod/forum/discuss\.php\?d=[1-9][0-9]{0,11}$"#))
    }
    @MainActor static func persistSessionCookies(in store: WKWebsiteDataStore) {
        guard store.isPersistent else { return }
        let expiry = Date().addingTimeInterval(7 * 24 * 3600)
        store.httpCookieStore.getAllCookies { cookies in
            for cookie in cookies where cookie.isSessionOnly {
                let domain = cookie.domain.lowercased()
                guard domain.hasSuffix(".xjtlu.edu.cn") || domain == "xjtlu.edu.cn" else { continue }
                guard var props = cookie.properties else { continue }
                props.removeValue(forKey: .discard)
                props[.expires] = expiry
                if let persisted = HTTPCookie(properties: props) {
                    store.httpCookieStore.setCookie(persisted)
                }
            }
        }
    }
}

struct Command: Decodable {
    let type: String, request: String, remember: Bool, courses: [String], url: String
    let useSaved: Bool?, background: Bool?, agreeEtd: Bool?
    let offset: Int?, paperTitle: String?, only: [Int]?
    let programmeChoice: String?
    static func decode(_ body: Any) -> Command? {
        guard let text = body as? String, text.utf8.count <= 4096,
              let job = try? JSONDecoder().decode(Command.self, from: Data(text.utf8)),
              UUID(uuidString: job.request)?.uuidString.lowercased() == job.request,
              ["preferences","retain","release","cancel","connect","programme","etd","fetch","open","forget"].contains(job.type),
              (job.programmeChoice ?? "").count <= 180,
              (job.only ?? []).count <= 500, (job.only ?? []).allSatisfy({ (0..<500).contains($0) }),
              job.courses.count <= 60, (0...5000).contains(job.offset ?? 0), (job.paperTitle ?? "").count <= 400, job.courses.allSatisfy({
                  $0.range(of: #"^[A-Z]{2,8}[0-9]{2,4}(TC|[A-Z])?\z"#, options:.regularExpression) != nil
              }) else { return nil }
        if job.type == "fetch" || job.type == "open" {
            guard job.url.count < 400, job.url.utf8.count == job.url.count,
                  Sites.route(job.url, fetch: job.type == "fetch") else { return nil }
        } else if !job.url.isEmpty { return nil }
        return job
    }
    var destination: String {
        #if AIXUE_TEST
        return url.replacingOccurrences(of: Sites.core, with: Sites.origins[1])
                  .replacingOccurrences(of: Sites.etd, with: Sites.origins[2])
        #else
        return url
        #endif
    }
}

@MainActor
final class SchoolWindow: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    let command: Command
    private(set) var view: WKWebView
    private var openers: [WKWebView] = []
    let panel: NSWindow
    var deliver: ((String, [String: Any]) -> Void)?
    private let reader: String
    private var timer: Timer?
    private var phase = ""
    private var phaseStarted: TimeInterval = 0
    private var phaseSpent: [String:TimeInterval] = [:]
    private var courseCount = -1
    private var step = -1
    private var generation = 0
    private(set) var passwords: SchoolAutoFill?
    var passwordSaveFailed: (() -> Void)?
    private var loginDismissed = false
    private var authStarted: TimeInterval = 0
    private var sessionChecked = false
    private var visits: [URL:Int] = [:]
    private var navigation: WKNavigation?
    private var partial: [String:Any]?
    private var paperDownload: String?
    private var etdAccount: String?
    static func approvalKey(_ profile: UUID) -> String { "EXAMXJTLU.approval." + profile.uuidString }
    private var approvalKey: String? { view.configuration.websiteDataStore.identifier.map(Self.approvalKey) }
    private var ready = false
    private var busy = false
    private var ended = false
    private var snapshot: [String:Any] = [:]
    private var errors: [String:String] = [:]

    private var kind: String { command.type == "fetch" ? "asset" : Sites.steps[step] }

    init(_ job: Command, reader: String, store: WKWebsiteDataStore) {
        command = job
        self.reader = reader
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        config.preferences.inactiveSchedulingPolicy = .none
        view = WKWebView(frame:.zero, configuration:config)
        panel = NSWindow(contentRect:NSRect(x:0,y:0,width:1030,height:720),
                         styleMask:[.titled,.closable,.resizable,.miniaturizable], backing:.buffered, defer:false)
        super.init()
        panel.isReleasedWhenClosed = false
        panel.delegate = self
        panel.title = job.type == "open" ? "学校原文 · 仅供个人学习" : "学校账号登录"
        panel.minSize = NSSize(width:650, height:480)
        panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
        panel.center()
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        installSchoolView()
    }
    private func installSchoolView() {
        if command.background != true, let profile = view.configuration.websiteDataStore.identifier {
            passwords = SchoolAutoFill(view,panel:panel,profile:profile)
        } else {
            panel.contentView = view
        }
    }
    private func present() {
        guard !panel.isVisible, !ended else { return }
        #if AIXUE_TEST
        // Exercise the same presentation path without exposing a window or taking user focus.
        panel.alphaValue = 0
        panel.ignoresMouseEvents = true
        #else
        NSApp.activate(ignoringOtherApps:true)
        #endif
        if panel.isMiniaturized { panel.deminiaturize(nil) }
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(view)
    }
    func start() {
        let poll = Timer(timeInterval:0.25, repeats:true) { [weak self] _ in
            MainActor.assumeIsolated { self?.check() }
        }
        timer = poll
        RunLoop.main.add(poll, forMode:.common)
        if command.type == "open" {
            present()
            deliver?("progress", ["step":"open","phase":"loading"])
            view.load(URLRequest(url:URL(string:command.destination)!))
            return
        }
        advance()
    }

    private func advance() {
        guard !ended else { return }
        passwords?.reset()
        if let partial, command.type != "fetch" { snapshot[kind] = partial }
        partial = nil
        if command.type == "fetch" {
            if step != -1 { end("failed"); return }
            step = command.url.hasPrefix(Sites.etd + "/") ? 2 : 1
        } else if command.type == "etd" && step == -1 { step = 2 }
        else { step += 1 }
        // The desktop first asks the student to resolve enrollment ambiguities.
        // ETD gets only the confirmed course codes in a separate session job.
        if step >= Sites.steps.count || (command.type == "connect" && step == 2) ||
            (command.type == "programme" && step == 1) {
            var result: [String:Any] = ["snapshot":snapshot]
            if !errors.isEmpty { result["errors"] = errors }
            end("result", result)
            return
        }
        generation += 1
        ready = false
        busy = false
        phase = ""
        phaseSpent.removeAll()
        courseCount = -1
        visits.removeAll()
        progress("loading")
        view.stopLoading()
        let url = URL(string:command.type == "fetch" && step == 2 ? command.destination : Sites.origins[step] + Sites.entries[step])!
        navigation = view.load(URLRequest(url:url))
    }
    private func elapsed(_ state: String, at now: TimeInterval) -> TimeInterval {
        (phaseSpent[state] ?? 0) + (phase == state ? now - phaseStarted : 0)
    }
    private func trace(_ event: String) {
        #if !AIXUE_TEST
        let logURL = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/AI Xue/config/school-sync.log")
        let host = view.url?.host ?? "-"
        let line = "\(ISO8601DateFormatter().string(from:Date())) step=\(Sites.steps.indices.contains(step) ? kind : "-") phase=\(phase) event=\(event) host=\(host)\n"
        guard let data = line.data(using:.utf8) else { return }
        do {
            try FileManager.default.createDirectory(at:logURL.deletingLastPathComponent(), withIntermediateDirectories:true)
            if !FileManager.default.fileExists(atPath:logURL.path) {
                _ = FileManager.default.createFile(atPath:logURL.path, contents:nil, attributes:[.posixPermissions:0o600])
            }
            let handle = try FileHandle(forWritingTo:logURL)
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf:data)
        } catch { /* Diagnostics must not interrupt synchronization. */ }
        #endif
    }
    private func remaining() -> TimeInterval {
        let now = ProcessInfo.processInfo.systemUptime
        if phase == "login" { return 600 - elapsed(phase, at:now) }
        if phase == "assist" { return 170 - elapsed(phase, at:now) }
        let loading = elapsed("loading", at:now), reading = elapsed("reading", at:now)
        return min(85 - loading - reading, phase == "reading" ? 65 - reading : 24 - loading)
    }
    private func skipOrFail(_ reason: String) {
        let reason = recordable(reason)
        trace("siteEnded:\(reason)")
        if ["connect","etd"].contains(command.type), Sites.steps.indices.contains(step) {
            errors[kind] = reason
            advance()
        } else {
            end("failed", ["reason":reason])
        }
    }
    private func recordable(_ reason: String) -> String {
        ["timeout","session","cancelled","network","blocked","loop","reader","window","no-exam","no-catalog","bridge-extras","policy",
         "no-search","no-courses","no-files","file-route","file-type","file-size","unavailable"].contains(reason)
            ? reason : "unavailable"
    }
    private func progress(_ state: String, reason: String? = nil) {
        if state == "assist" && step == 2 {
            panel.title = reason == "policy" ? "ETD · 请核对真题使用协议" : "ETD · 打开历年真题检索页"
        }
        guard !ended, phase != state, command.type != "open", Sites.steps.indices.contains(step) else { return }
        let now = ProcessInfo.processInfo.systemUptime
        if !phase.isEmpty { phaseSpent[phase, default:0] += now - phaseStarted }
        phase = state
        phaseStarted = now
        if state == "login" || state == "assist" {
            if state == "login" { panel.title = "学校账号登录" }
            else if step != 2 { panel.title = "打开 Examination Timetable · 关闭可跳过" }
            present()
        }
        else if panel.isVisible { panel.orderOut(nil) }
        trace("progress:\(state)")
        var event = ["step":kind,"phase":phase]
        if reason == "policy" { event["reason"] = reason }
        deliver?("progress", event)
    }
    private func requestLogin() {
        if command.background == true || loginDismissed { skipOrFail("session"); return }
        progress("login")
        passwords?.refresh()
    }
    private func check() {
        guard !ended else { return }
        if command.type == "open" {
            if ready, Sites.authentication(view.url) { passwords?.refresh() }
            else if ready, !busy, passwords?.waiting == true {
                checkSession(command.url.hasPrefix(Sites.etd + "/") ? 2 : 1)
            }
            return
        }
        if remaining() <= 0 {
            skipOrFail(phase == "login" ? "session" : "timeout")
            return
        }
        let origin = Sites.origins[step]
        guard !busy, ready else { return }
        if let url = view.url, Sites.authentication(url),
           var address = URLComponents(url:url,resolvingAgainstBaseURL:false) {
            address.path = ""; address.query = nil; address.fragment = nil
            if phase == "login" {
                passwords?.refresh()
            } else if ProcessInfo.processInfo.systemUptime - authStarted >= 8 {
                // A slow redirect is common. Offer the window as a fallback for
                // a school verification method the input probe does not know.
                requestLogin()
            } else if let origin = address.string { checkAuthentication(origin) }
            return
        }
        guard Sites.same(view.url,origin) else { return }
        if passwords?.waiting == true && !sessionChecked {
            checkSession(step)
            return
        }
        let bridge = snapshot["ebridge"] as? [String:Any]
        let modules = bridge?["modules"] as? [String] ?? []
        let roster = (bridge?["enrollments"] as? [[String:Any]] ?? []).compactMap { $0["course"] as? String }
        var job: [String:Any] = ["origin":origin,"step":kind,"request":command.request,
                                 "authenticationHosts":Sites.authenticationHosts,"courses":command.courses,
                                 "ebridge":["modules":modules, "roster":kind == "lm" ? roster : []],"url":command.destination,
                                 "offset":command.offset ?? 0,"paperTitle":command.paperTitle ?? "","only":command.only ?? []]
        if command.type == "programme" {
            job["programme"] = true
            job["programmeChoice"] = command.programmeChoice ?? ""
        }
        if let paperDownload, command.type == "fetch", view.url?.absoluteString == command.destination {
            job["paperDownload"] = paperDownload
            self.paperDownload = nil
        }
        if command.type == "etd", let etdAccount {
            job["etdAccount"] = etdAccount
            job["agreeEtd"] = command.agreeEtd == true
            if let approvalKey { job["etdApproval"] = UserDefaults.standard.string(forKey:approvalKey) }
        }
        let current = generation
        busy = true
        view.callAsyncJavaScript("return (\(reader))(job)",arguments:["job":job],in:nil,in:.page) { [weak self] response in
            guard let self, !self.ended, current == self.generation else { return }
            self.busy = false
            guard self.ready, Sites.same(self.view.url,origin) else { return }
            guard case let .success(result) = response, let item = result as? [String:Any],
                  let state = item["state"] as? String else {
                self.skipOrFail("reader"); return
            }
            if let data = item["partial"] as? [String:Any], JSONSerialization.isValidJSONObject(data) {
                self.partial = data
            }
            if state == "done" || (self.step == 1 && state == "working") || item["etdAccount"] != nil ||
                (self.step == 0 && (self.partial?["modules"] as? [String])?.isEmpty == false) {
                self.confirmSession()
            }
            if state == "wait" {
                if self.step == 2, self.command.type == "etd", self.view.url?.fragment == "/index",
                   let account = item["etdAccount"] as? String, account.range(of:#"^[a-f0-9]{64}$"#,options:.regularExpression) != nil {
                    self.etdAccount = account
                }
                if self.step == 2, self.command.type == "etd", self.etdAccount != nil,
                   self.view.url?.fragment == "/SearchDetail/EXAMXJTLU", let key = self.approvalKey,
                   let id = item["etdApproval"] as? String, id.range(of:#"^[a-f0-9]{64}$"#,options:.regularExpression) != nil {
                    UserDefaults.standard.set(id,forKey:key)
                }
                return
            }
            if state == "assist" {
                if self.command.background == true { self.skipOrFail(item["reason"] as? String ?? "unavailable") }
                else { self.progress("assist",reason:item["reason"] as? String) }
                return
            }
            if state == "login" { self.requestLogin(); return }
            if state == "working" {
                self.progress("reading")
                if let completed = item["completed"] as? Int, let total = item["total"] as? Int,
                   total > 0, completed != self.courseCount {
                    self.courseCount = completed
                    self.deliver?("progress", ["step":self.kind,"phase":"reading","completed":completed,"total":total])
                }
                return
            }
            if state == "unavailable" {
                self.skipOrFail(item["reason"] as? String ?? "unavailable")
                return
            }
            guard state == "done", let data = item["data"] as? [String:Any],
                  JSONSerialization.isValidJSONObject(data) else { return }
            if self.kind == "asset" { self.end("asset", ["data":data]); return }
            self.partial = nil
            if let reason = item["reason"] as? String { self.errors[self.kind] = self.recordable(reason) }
            self.snapshot[self.kind] = data
            self.advance()
        }
    }

    private func checkAuthentication(_ origin: String) {
        let current = generation
        let job: [String:Any] = ["origin":origin,"authenticationProbe":true,"authenticationHosts":Sites.authenticationHosts]
        busy = true
        view.callAsyncJavaScript("return (\(reader))(job)",arguments:["job":job],in:nil,in:.page) { [weak self] response in
            guard let self, !self.ended, current == self.generation else { return }
            self.busy = false
            guard self.ready, Sites.same(self.view.url,origin),
                  case let .success(result) = response, let item = result as? [String:Any],
                  item["state"] as? String == "login" else { return }
            self.requestLogin()
        }
    }

    private func checkSession(_ index: Int) {
        let origin = Sites.origins[index]
        guard Sites.same(view.url,origin), !Sites.authentication(view.url) else { return }
        busy = true
        let current = generation
        let job: [String:Any] = ["origin":origin,"step":Sites.steps[index],"sessionProbe":true]
        view.callAsyncJavaScript("return (\(reader))(job)",arguments:["job":job],in:nil,in:.page) { [weak self] result in
            guard let self, !self.ended, current == self.generation else { return }
            self.busy = false
            self.sessionChecked = true
            if self.ready, Sites.same(self.view.url,origin), !Sites.authentication(self.view.url),
               case .success(let value) = result, value as? Bool == true { self.confirmSession() }
        }
    }
    private func confirmSession() {
        guard let passwords, passwords.waiting else { return }
        passwords.authenticated(onFailure:passwordSaveFailed)
    }

    func end(_ type: String? = nil, _ data: [String:Any] = [:]) {
        guard !ended else { return }
        ended = true
        passwords?.detach()
        passwords = nil
        if type == "result" || type == "asset" || type == "opened" {
            Sites.persistSessionCookies(in:view.configuration.websiteDataStore)
        }
        timer?.invalidate()
        view.stopLoading()
        view.navigationDelegate = nil
        view.uiDelegate = nil
        openers.removeAll()
        if panel.delegate != nil { panel.delegate = nil; panel.close() }
        if let type { deliver?(type,data) }
        deliver = nil
    }
    func windowWillClose(_ notification: Notification) {
        if ["connect","etd"].contains(command.type) {
            if phase == "login" { loginDismissed = true }
            passwords?.reset()
            // Continue to other sites after AppKit finishes closing the login window.
            let current = generation
            Task { @MainActor [weak self] in
                guard let self, !self.ended, current == self.generation else { return }
                self.skipOrFail("cancelled")
            }
        } else {
            panel.delegate = nil
            end(command.type == "open" ? "opened" : "cancelled")
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let topLevel = action.targetFrame?.isMainFrame ?? true
        let syncing = command.type != "open" && Sites.steps.indices.contains(step)
        func reject(_ reason: String = "blocked") {
            decisionHandler(.cancel)
            guard topLevel, action.request.url?.scheme != "about" else { return }
            let current = generation
            Task { @MainActor [weak self] in
                guard let self, !self.ended, self.generation == current else { return }
                self.skipOrFail(reason)
            }
        }
        guard let url = action.request.url else { reject(); return }
        // The ETD Download button replaces the top-level page with the PDF.
        // Keep the detail page alive and let its reader fetch that very URL
        // in the same authenticated origin. Never persist the transient link.
        if topLevel, command.type == "fetch", step == 2, webView === view,
           action.sourceFrame.isMainFrame, action.request.httpMethod == "GET",
           webView.url?.absoluteString == command.destination, Sites.same(url, Sites.origins[2]),
           url.path.hasPrefix("/api/v1/File/") {
            paperDownload = url.absoluteString
            decisionHandler(.cancel)
            return
        }
        if !topLevel && url.scheme == "about" { decisionHandler(.allow); return }
        #if !AIXUE_TEST
        if topLevel && url.scheme == "http", let host = url.host?.lowercased(), host.hasSuffix(".xjtlu.edu.cn"),
           var upgraded = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            upgraded.scheme = "https"
            if upgraded.port == 80 { upgraded.port = nil }
            if let httpsURL = upgraded.url {
                decisionHandler(.cancel)
                navigation = webView.load(URLRequest(url: httpsURL))
                return
            }
        }
        #endif
        guard Sites.school(url), !action.shouldPerformDownload else {
            trace("blocked:\(url.scheme ?? "-")://\(url.host ?? "-")\(url.path)")
            reject(); return
        }
        if syncing && topLevel {
            guard Sites.same(url, Sites.origins[step]) || Sites.authentication(url) else { reject(); return }
            // A second SSO round can return a different student.
            if step == 2 && Sites.authentication(url) { etdAccount = nil }
            if phase != "login" {
                // SITS menu destinations share one path. Their query selects the page.
                var address = URLComponents(url:url,resolvingAgainstBaseURL:false)
                address?.fragment = nil
                let route = address?.url ?? url
                visits[route, default:0] += 1
                guard visits[route, default:0] <= 5, visits.values.reduce(0,+) <= 30 else { reject("loop"); return }
            }
        }
        if action.targetFrame == nil, isPaperPopup(webView,action) {
            decisionHandler(.allow)
        } else if action.targetFrame == nil {
            decisionHandler(.cancel)
            if action.sourceFrame.isMainFrame || action.navigationType == .linkActivated { webView.load(action.request) }
        } else { decisionHandler(.allow) }
    }
    private func isPaperPopup(_ parent: WKWebView, _ action: WKNavigationAction) -> Bool {
        guard !ended, parent === view, action.sourceFrame.isMainFrame,
              Sites.same(parent.url, Sites.origins[2]), Sites.same(action.request.url, Sites.origins[2]),
              let target = action.request.url, target.path == "/index.html" else { return false }
        return (target.fragment ?? "").range(of: #"^/(Policy|SearchDetail|PaperDetail|NewPaperDetail)/"#,
                                             options:.regularExpression) != nil
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // ETD boots its router on a new document. Changing the hash on the
        // homepage leaves its old tiles visible at the policy URL.
        if isPaperPopup(webView,navigationAction) {
            guard openers.count < 6 else { skipOrFail("loop"); return nil }
            let child = WKWebView(frame:webView.frame, configuration:configuration)
            trace("popup:etd")
            openers.append(webView)
            webView.navigationDelegate = nil
            webView.uiDelegate = nil
            ready = false
            busy = false
            generation += 1
            passwords?.detach()
            passwords = nil
            view = child
            child.navigationDelegate = self
            child.uiDelegate = self
            installSchoolView()
            if panel.isVisible { panel.makeFirstResponder(child) }
            return child
        }
        if let url = navigationAction.request.url, Sites.school(url) {
            trace("popup:school")
            if Sites.steps.indices.contains(step), let current = webView.url, Sites.same(url, Sites.origins[step]),
               current.path == url.path, let frag = url.fragment, !frag.isEmpty {
                webView.evaluateJavaScript("location.hash = \(String(reflecting: "#" + frag))", completionHandler: nil)
            } else {
                webView.load(navigationAction.request)
            }
        }
        return nil
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        self.navigation = navigation
        passwords?.navigate()
        sessionChecked = false
        generation += 1
        ready = false
        busy = false
        if phase == "reading" { progress("loading") }
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard navigation === self.navigation else { return }
        trace("didCommit")
        if Sites.authentication(webView.url) {
            ready = true
            authStarted = ProcessInfo.processInfo.systemUptime
        }
        if command.type != "open", !Sites.same(webView.url,Sites.origins[step]), !Sites.authentication(webView.url) {
            skipOrFail("blocked")
            return
        }
        if phase == "login", !Sites.authentication(webView.url) {
            progress("loading")
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard navigation === self.navigation else { return }
        trace("didFinish")
        ready = true
        if let url = webView.url, !Sites.authentication(url) {
            Sites.persistSessionCookies(in: webView.configuration.websiteDataStore)
        }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if navigation === self.navigation { navigationFailed(error) }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if navigation === self.navigation { navigationFailed(error) }
    }
    private func navigationFailed(_ error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        trace("navError:\((error as NSError).code)")
        skipOrFail((error as NSError).code == NSURLErrorTimedOut ? "timeout" : "network")
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        skipOrFail("window")
    }
}
