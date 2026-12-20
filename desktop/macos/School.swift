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
        return !fetch && (matches(#"^https://core\.xjtlu\.edu\.cn/mod/quiz/view\.php\?id=[1-9][0-9]{0,11}$"#) || matches(#"^https://core\.xjtlu\.edu\.cn/mod/forum/discuss\.php\?d=[1-9][0-9]{0,11}$"#) ||
            matches(#"^https://etd\.xjtlu\.edu\.cn/index\.html#/(SearchDetail/[\w-]+|(New)?PaperDetail/[\w-]+/[\w-]+/[\w-]+)$"#))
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
    let useSaved: Bool?, background: Bool?
    static func decode(_ body: Any) -> Command? {
        guard let text = body as? String, text.utf8.count <= 4096,
              let job = try? JSONDecoder().decode(Command.self, from: Data(text.utf8)),
              UUID(uuidString: job.request)?.uuidString.lowercased() == job.request,
              ["preferences","retain","release","cancel","connect","etd","fetch","open","forget"].contains(job.type),
              job.courses.count <= 60, job.courses.allSatisfy({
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
    let view: WKWebView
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
    private var loginStep: Int?
    private var visits: [URL:Int] = [:]
    private var navigation: WKNavigation?
    private var partial: [String:Any]?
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
        panel.contentView = view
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
        if command.type == "open" {
            present()
            deliver?("progress", ["step":"open","phase":"loading"])
            view.load(URLRequest(url:URL(string:command.destination)!))
            return
        }
        let poll = Timer(timeInterval:0.25, repeats:true) { [weak self] _ in
            MainActor.assumeIsolated { self?.check() }
        }
        timer = poll
        RunLoop.main.add(poll, forMode:.common)
        advance()
    }
    private func advance() {
        guard !ended else { return }
        if let partial, command.type != "fetch" { snapshot[kind] = partial }
        partial = nil
        if command.type == "fetch" {
            if step != -1 { end("failed"); return }
            step = 1
        } else if command.type == "etd" && step == -1 { step = 2 }
        else { step += 1 }
        if step >= Sites.steps.count {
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
        let url = URL(string:Sites.origins[step] + Sites.entries[step])!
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
        if phase == "login" { return 170 - elapsed("login", at:now) }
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
        ["timeout","session","cancelled","network","blocked","loop","reader","window","no-exam","no-catalog","bridge-extras",
         "no-search","no-courses","no-files","file-route","file-type","file-size","unavailable"].contains(reason)
            ? reason : "unavailable"
    }
    private func progress(_ state: String) {
        guard !ended, phase != state, command.type != "open", Sites.steps.indices.contains(step) else { return }
        let now = ProcessInfo.processInfo.systemUptime
        if !phase.isEmpty { phaseSpent[phase, default:0] += now - phaseStarted }
        phase = state
        phaseStarted = now
        if state == "login" { present() }
        else if panel.isVisible { panel.orderOut(nil) }
        trace("progress:\(state)")
        deliver?("progress", ["step":kind,"phase":phase])
    }
    private func check() {
        guard !ended else { return }
        if remaining() <= 0 {
            skipOrFail(phase == "login" ? "session" : "timeout")
            return
        }
        let origin = Sites.origins[step]
        guard !busy, ready else { return }
        if let url = view.url, Sites.authentication(url),
           var address = URLComponents(url:url,resolvingAgainstBaseURL:false) {
            address.path = ""; address.query = nil; address.fragment = nil
            if phase != "login" {
                let wait: TimeInterval = url.host?.lowercased() == "trust.xjtlu.edu.cn" ? 5.0 : 1.5
                if elapsed("loading", at: ProcessInfo.processInfo.systemUptime) >= wait {
                    guard command.background != true, kind != "etd",
                          loginStep == nil || loginStep == step else {
                        skipOrFail("session")
                        return
                    }
                    loginStep = step
                    progress("login")
                    return
                }
                if let origin = address.string { checkAuthentication(origin) }
            }
            return
        }
        guard Sites.same(view.url,origin) else { return }
        // Search this term's modules before older exams in the local calendar.
        var courses = Set<String>()
        if let table = snapshot["ebridge"] as? [String:Any], let modules = table["modules"] as? [String] {
            courses.formUnion(modules)
        }
        if let table = snapshot["ebridge"] as? [String:Any],
           let headers = table["headers"] as? [String], let rows = table["rows"] as? [[String]],
           let i = headers.firstIndex(where:{ $0.lowercased().filter { !$0.isWhitespace } == "modulecode" }) {
            for row in rows where row.indices.contains(i) { courses.insert(row[i].uppercased().replacingOccurrences(of:" ",with:"")) }
        }
        if let lm = snapshot["lm"] as? [String:Any], let rows = lm["courses"] as? [[String:Any]] {
            for row in rows {
                guard let name = (row["shortname"] as? String)?.uppercased(),
                      let code = name.range(of:#"^[A-Z]{2,8}\s*[0-9]{2,4}(?:TC|[A-Z])?(?![A-Z0-9])"#,options:.regularExpression)
                else { continue }
                courses.insert(name[code].filter { !$0.isWhitespace })
            }
        }
        let targets = command.type == "etd" ? command.courses : courses.sorted() + command.courses.filter { !courses.contains($0) }
        let job: [String:Any] = ["origin":origin,"step":kind,"request":command.request,
                                 "authenticationHosts":Sites.authenticationHosts,"courses":targets,
                                 "ebridge":snapshot["ebridge"] ?? [:],"url":command.destination]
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
            if state == "wait" { return }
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
            guard self.command.background != true, self.kind != "etd",
                  self.loginStep == nil || self.loginStep == self.step else {
                self.skipOrFail("session")
                return
            }
            self.loginStep = self.step
            self.progress("login")
        }
    }

    func end(_ type: String? = nil, _ data: [String:Any] = [:]) {
        guard !ended else { return }
        ended = true
        Sites.persistSessionCookies(in: view.configuration.websiteDataStore)
        timer?.invalidate()
        view.stopLoading()
        view.navigationDelegate = nil
        view.uiDelegate = nil
        if panel.delegate != nil { panel.delegate = nil; panel.close() }
        if let type { deliver?(type,data) }
        deliver = nil
    }
    func windowWillClose(_ notification: Notification) {
        if ["connect","etd"].contains(command.type) {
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
            if phase != "login" {
                // SITS menu destinations share one path. Their query selects the page.
                var address = URLComponents(url:url,resolvingAgainstBaseURL:false)
                address?.fragment = nil
                let route = address?.url ?? url
                visits[route, default:0] += 1
                guard visits[route, default:0] <= 5, visits.values.reduce(0,+) <= 30 else { reject("loop"); return }
            }
        }
        if action.targetFrame == nil {
            decisionHandler(.cancel)
            if action.sourceFrame.isMainFrame || action.navigationType == .linkActivated { webView.load(action.request) }
        } else { decisionHandler(.allow) }
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        self.navigation = navigation
        generation += 1
        ready = false
        busy = false
        if phase == "reading" { progress("loading") }
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard navigation === self.navigation else { return }
        trace("didCommit")
        if Sites.authentication(webView.url) { ready = true }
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
