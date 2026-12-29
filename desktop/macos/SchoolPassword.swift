import Cocoa
import Security
import WebKit

// Only the native school window handles passwords. Each saved item belongs to
// one AI 学 school profile and one exact login origin, independent of TimeMate.
struct SchoolPassword {
    struct Entry: Codable, Equatable {
        let account: String
        let password: String
    }
    let profile: UUID
    let host: String

    static let sites = [
        "uim.xjtlu.edu.cn": ["/esc-sso/login/page"],
        "sso.xjtlu.edu.cn": ["/login", "/cas/login", "/esc-sso/login/page"]
    ]
    static func accepts(_ url: URL?) -> Bool {
        guard let url, let host = url.host?.lowercased(), let paths = sites[host],
              Sites.same(url, "https://" + host) else { return false }
        return paths.contains(url.path)
    }

    private var key: [String:Any] {
        [kSecClass as String:kSecClassGenericPassword,
         kSecAttrService as String:(Bundle.main.bundleIdentifier ?? "local.ai-xue.desktop") + ".school." + host,
         kSecAttrAccount as String:profile.uuidString,
         kSecAttrSynchronizable as String:false]
    }
    // Serialize writes with "Clear login", even if a sync window has just closed.
    private static let queue = DispatchQueue(label:"local.ai-xue.school.keychain")
    private static func perform<T>(_ work: @escaping () -> T) async -> T {
        await withCheckedContinuation { continuation in
            queue.async { continuation.resume(returning:work()) }
        }
    }
    enum Failure: Error { case access }
    func read() async -> Result<Entry?,Failure> {
        await Self.perform {
            var query = key
            query[kSecReturnData as String] = true
            var raw: CFTypeRef?
            let result = SecItemCopyMatching(query as CFDictionary, &raw)
            if result == errSecItemNotFound { return .success(nil) }
            guard result == errSecSuccess, let bytes = raw as? Data,
                  let entry = try? JSONDecoder().decode(Entry.self,from:bytes) else { return .failure(.access) }
            return .success(entry)
        }
    }
    func save(_ entry: Entry, replacing: Bool) async -> Bool {
        await Self.perform {
            guard !entry.account.isEmpty, !entry.password.isEmpty,
                  let value = try? JSONEncoder().encode(entry) else { return false }
            var item = key
            item[kSecValueData as String] = value
            item[kSecAttrLabel as String] = "AI 学 · " + host
            let status = SecItemAdd(item as CFDictionary,nil)
            if status == errSecDuplicateItem && replacing {
                return SecItemUpdate(key as CFDictionary,[kSecValueData as String:value] as CFDictionary) == errSecSuccess
            }
            return status == errSecSuccess
        }
    }
    static func clear(_ profile: UUID) async -> Bool {
        await perform {
            sites.keys.map { host in
                let status = SecItemDelete(SchoolPassword(profile:profile,host:host).key as CFDictionary)
                return status == errSecSuccess || status == errSecItemNotFound
            }.allSatisfy { $0 }
        }
    }
}

// This code runs only in an isolated WebKit content world on the main frame.
// The page never supplies a password. Only a status is returned to native code.
extension SchoolPassword {
    static let form = #"""
    if (window !== top || !isSecureContext || location.origin !== origin ||
        !paths.includes(location.pathname.replace(/\/$/, ''))) return 'absent';
    const visible = el => {
        if (el.disabled || el.readOnly || el.closest('[hidden],[inert]') ||
            getComputedStyle(el).visibility !== 'visible' ||
            el.checkVisibility?.({opacityProperty:true,visibilityProperty:true}) === false) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === el;
    };
    const passwords = [...document.querySelectorAll('input[type=password]')].filter(visible);
    if (passwords.length !== 1) return 'absent';
    const pass = passwords[0];
    if (pass.autocomplete === 'one-time-code' || pass.form &&
        new URL(pass.form.action,location.href).origin !== origin) return 'absent';
    // UIM's ordinary bilingual login card can be marked aria-hidden and
    // new-password even when both fields are visible and interactive.
    if (pass.autocomplete === 'new-password' && !(uim && [...document.querySelectorAll('button,[role=button],input[type=submit]')]
        .some(b => visible(b) && /^(sign\s*in|log\s*in|登\s*录)$/i.test((b.innerText || b.value || '').trim())))) return 'absent';
    const inputs = [...document.querySelectorAll('input')].filter(el => el.form === pass.form &&
        ['text','email','tel'].includes(el.type) && el.autocomplete !== 'one-time-code' &&
        !/otp|captcha|verification|验证码|动态码/i.test([el.id,el.name,el.placeholder].join(' ')) &&
        (el.compareDocumentPosition(pass) & Node.DOCUMENT_POSITION_FOLLOWING) && visible(el));
    const named = inputs.filter(el => el.autocomplete === 'username' ||
        /username|userid|loginname|account|学号|账号|用户名/i.test([el.id,el.name,el.placeholder].join(' ')));
    const candidates = named.length ? named : inputs;
    if (candidates.length !== 1) return 'absent';
    const user = candidates[0];
    const required = pass.required;
    if (!required) pass.required = true;
    const empty = pass.validity.valueMissing;
    if (!required) pass.required = false;
    const ours = globalThis.schoolFill?.password === pass && globalThis.schoolFill?.user === user;
    if (!entry) return empty ? 'empty' : ours ? 'filled' : 'occupied';
    if (!empty && !(replace && ours) || !replace && user.value && user.value !== entry.account) return 'occupied';
    if (empty && user.value && user.value !== entry.account && !ours) return 'occupied';
    globalThis.schoolFill?.observer.abort();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    for (const [field,value] of [[user,entry.account],[pass,entry.password]]) {
        if (!field.isConnected || !visible(field) || location.origin !== origin) return 'absent';
        set.call(field,value);
        field.dispatchEvent(new Event('input',{bubbles:true}));
        field.dispatchEvent(new Event('change',{bubbles:true}));
    }
    const observer = new AbortController();
    globalThis.schoolFill = {password:pass,user,observer};
    for (const el of [user,pass]) el.addEventListener('input', () => {
        observer.abort();
        delete globalThis.schoolFill;
        window.webkit.messageHandlers.schoolEdit.postMessage('edited');
    },{signal:observer.signal});
    return 'filled';
    """#
}

@MainActor
final class SchoolAutoFill: NSObject, WKScriptMessageHandler {
    private weak var view: WKWebView?
    private let profile: UUID
    private let world = WKContentWorld.world(name:"AI Xue · School sign-in")
    private var revision = 0
    private var busy = false
    private var probing = false
    private var checked = false
    private var saved = false
    private var pending: (item: SchoolPassword, entry: SchoolPassword.Entry, replacing: Bool)?
    var waiting: Bool { pending != nil }
    let bar = NSStackView()
    let name = NSTextField()
    let password = NSSecureTextField()
    let action = NSButton()
    let change = NSButton()
    let hint = NSTextField(labelWithString:"")

    init(_ view: WKWebView, panel: NSWindow, profile: UUID) {
        self.profile = profile
        self.view = view
        super.init()
        // Keep the optional native row outside school web content.
        let container = NSView(frame:panel.contentView!.bounds)
        panel.contentView = container
        view.frame = container.bounds
        view.autoresizingMask = [.width,.height]
        container.addSubview(view)
        bar.orientation = .horizontal
        bar.spacing = 9
        bar.edgeInsets = NSEdgeInsets(top:0,left:14,bottom:0,right:14)
        bar.autoresizingMask = [.width,.minYMargin]
        bar.isHidden = true
        container.addSubview(bar)
        name.placeholderString = "学校账号"
        password.placeholderString = "密码"
        for field in [name,password] {
            field.bezelStyle = .roundedBezel
            field.setAccessibilityLabel(field.placeholderString)
            field.widthAnchor.constraint(greaterThanOrEqualToConstant:112).isActive = true
            field.setContentCompressionResistancePriority(.defaultLow,for:.horizontal)
            field.setContentHuggingPriority(.defaultLow,for:.horizontal)
            field.cell?.isScrollable = true
        }
        name.nextKeyView = password
        password.nextKeyView = action
        password.target = self
        password.action = #selector(fill)
        hint.font = .systemFont(ofSize:12)
        hint.textColor = .secondaryLabelColor
        hint.lineBreakMode = .byTruncatingTail
        hint.setContentCompressionResistancePriority(.init(500),for:.horizontal)
        hint.setContentHuggingPriority(.init(255),for:.horizontal)
        for button in [action,change] {
            button.bezelStyle = .rounded
            button.target = self
            button.setContentCompressionResistancePriority(.required,for:.horizontal)
        }
        action.action = #selector(fill)
        change.action = #selector(edit)
        change.title = "更新密码"
        for control:NSView in [name,password,hint,action,change] { bar.addArrangedSubview(control) }
        let equal = name.widthAnchor.constraint(equalTo:password.widthAnchor)
        equal.priority = .defaultHigh
        equal.isActive = true
        view.configuration.userContentController.add(self,contentWorld:world,name:"schoolEdit")
    }

    private var active: Bool {
        #if AIXUE_TEST
        return view?.window?.isVisible == true
        #else
        return view?.window?.isVisible == true && view?.window?.isKeyWindow == true && NSApp.isActive
        #endif
    }
    private var item: SchoolPassword? {
        guard let url = view?.url else { return nil }
        #if AIXUE_TEST && !AIXUE_SAMPLE
        guard Sites.same(url,Sites.origins[0]), url.path == "/university-login" else { return nil }
        return SchoolPassword(profile:profile,host:"uim.xjtlu.edu.cn")
        #else
        guard SchoolPassword.accepts(url), let host = url.host?.lowercased() else { return nil }
        return SchoolPassword(profile:profile,host:host)
        #endif
    }

    private func hide() {
        bar.isHidden = true
        name.stringValue = ""
        password.stringValue = ""
        if let view, let bounds = view.superview?.bounds { view.frame = bounds }
    }
    func navigate() {
        revision += 1
        busy = false
        probing = false
        checked = false
        saved = false
        hide()
    }
    func reset() {
        pending = nil
        navigate()
    }
    func detach() {
        reset()
        view?.configuration.userContentController.removeScriptMessageHandler(forName:"schoolEdit",contentWorld:world)
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === view, message.frameInfo.isMainFrame, message.body as? String == "edited" else { return }
        // No field values leave the page. Editing the filled form cancels the pending write.
        pending = nil
        checked = true
        hide()
    }
    private func display(_ note: String, editing: Bool = false, retry: Bool = false) {
        guard let view, let bounds = view.superview?.bounds else { return }
        hint.stringValue = note
        hint.toolTip = note
        name.isHidden = !editing
        password.isHidden = !editing
        action.isHidden = !editing && !retry
        action.title = editing ? (saved ? "填入并更新" : "填入并记住") : "重新填入"
        change.isHidden = !saved || editing
        bar.frame = NSRect(x:0,y:bounds.height-48,width:bounds.width,height:48)
        bar.isHidden = false
        view.frame = NSRect(x:0,y:0,width:bounds.width,height:bounds.height-48)
    }
    @objc private func edit() {
        pending = nil
        display("登录成功后保存到本机钥匙串",editing:true)
        view?.window?.makeFirstResponder(name)
    }

    private func form(_ item: SchoolPassword, entry: SchoolPassword.Entry? = nil, replace: Bool = false) async -> String {
        guard let view, self.item?.host == item.host else { return "absent" }
        #if AIXUE_TEST && !AIXUE_SAMPLE
        let origin = Sites.origins[0], paths = ["/university-login"]
        #else
        let origin = "https://" + item.host, paths = SchoolPassword.sites[item.host] ?? []
        #endif
        let args: [String:Any] = ["origin":origin, "paths":paths, "uim":item.host == "uim.xjtlu.edu.cn",
            "entry":entry.map { ["account":$0.account,"password":$0.password] } as Any? ?? NSNull(), "replace":replace]
        return await withCheckedContinuation { continuation in
            view.callAsyncJavaScript(SchoolPassword.form,arguments:args,in:nil,in:world) { result in
                continuation.resume(returning:(try? result.get()) as? String ?? "absent")
            }
        }
    }

    // After a redirect the verification step may be a different authentication
    // host. Wait for an actual sign-in form before looking up a local entry.
    func refresh() {
        guard active, !busy, !probing, let item else { return }
        let current = revision
        probing = true
        Task { [weak self] in
            guard let self else { return }
            defer { if self.revision == current { self.probing = false } }
            let state = await self.form(item)
            guard current == self.revision, self.active, !self.busy else { return }
            if state == "absent" {
                if !self.bar.isHidden { self.hide() }
                return
            }
            if state == "filled" { return }
            self.pending = nil
            if state == "occupied" { self.hide(); return }
            if self.checked {
                if self.bar.isHidden || self.action.isHidden {
                    self.display(self.saved ? "请核对密码后重试" : "登录成功后保存到本机钥匙串", editing:!self.saved, retry:self.saved)
                }
                return
            }
            self.checked = true
            await self.load(item,current)
        }
    }
    private func load(_ item: SchoolPassword, _ current: Int) async {
        let result = await item.read()
        guard current == revision, self.item?.host == item.host else { return }
        switch result {
        case .success(nil): display("登录成功后保存到本机钥匙串",editing:true)
        case .success(let entry?):
            guard active else { checked = false; return }
            saved = true
            await apply(entry,item,current,save:false)
        case .failure: display("未获钥匙串授权，仍可在学校页面登录",retry:true)
        }
    }
    @objc private func fill() {
        guard active, !busy, !bar.isHidden, let item else { return }
        let current = revision
        let retry = name.isHidden
        let entry = SchoolPassword.Entry(account:name.stringValue.trimmingCharacters(in:.whitespacesAndNewlines),
                                         password:password.stringValue)
        if !retry && (entry.account.isEmpty || entry.password.isEmpty) {
            view?.window?.makeFirstResponder(entry.account.isEmpty ? name : password)
            return
        }
        busy = true
        Task { [weak self] in
            guard let self, current == self.revision else { return }
            defer { if current == self.revision { self.busy = false } }
            if retry { await self.load(item,current) }
            else { await self.apply(entry,item,current,save:true) }
        }
    }
    private func apply(_ entry: SchoolPassword.Entry, _ item: SchoolPassword, _ current: Int, save: Bool) async {
        guard active, current == revision else { return }
        let state = await form(item,entry:entry,replace:save && saved)
        guard current == revision, self.item?.host == item.host else { return }
        if state != "filled" {
            display("请先清空学校登录框或直接在下方登录",editing:save,retry:!save)
            return
        }
        if save { pending = (item,entry,saved) }
        name.stringValue = ""
        password.stringValue = ""
        display(save ? "请在下方登录，成功后会在此 Mac 记住密码" : "已填入账号和密码，请在下方登录")
    }
    func authenticated(onFailure: (() -> Void)?) {
        guard let choice = pending else { return }
        pending = nil
        Task {
            if !(await choice.item.save(choice.entry,replacing:choice.replacing)) { onFailure?() }
        }
    }
}
