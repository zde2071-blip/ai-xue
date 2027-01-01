import Cocoa
import WebKit

// Exercise the real host deadline by withholding just one native response.
private final class SilentHost: NSObject, WKScriptMessageHandler {
    var received: [String] = []
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if let job = Command.decode(message.body) { received.append(job.type) }
    }
}

// Only the separately compiled, background-only runner can address loopback test sites.
extension Desktop {
    #if AIXUE_SAMPLE
    func runSampleTest() {
        Task { @MainActor in
            do {
                await waitFor("window.StudyDesktop && S.view==='calendar' && document.querySelectorAll('.day-exam').length>=2","sample calendar")
                await waitFor("!S.settings.connected && !window.webkit?.messageHandlers?.studySchool && document.querySelector('.desktop-status')?.innerText.includes('示例资料')","sample isolation")
                await waitFor("Array.from(document.querySelectorAll('.calendar-week[data-window] [data-days-left]'),b=>b.dataset.daysLeft).join(',')==='1,3,7' && new Set(Array.from(document.querySelectorAll('.calendar-week[data-window] [data-days-left]'),b=>getComputedStyle(b).backgroundColor)).size===3","three distinct countdown markers")
                try await js("Array.from(document.querySelectorAll('.day-exam')).find(el=>el.innerText.includes('ADS102 期末')).click()")
                await waitFor("S.view==='materials' && !StudyDesktop.data.pending","sample info")
                await waitFor("document.querySelector('#study-chat-question') && !document.querySelector('.lesson-document')","sample learning chat")
                try await click("[data-study-chat=files]")
                await waitFor("document.querySelectorAll('.lesson-item').length===4 && document.querySelector('.lesson-document')","sample learning directory")
                try await js("Array.from(document.querySelectorAll('.lesson-open')).find(n=>n.innerText.includes('Counting')).click()")
                await waitFor("document.querySelector('.lesson-document')?.innerText.includes('How many ways') && document.querySelector('.lesson-focus [data-study=begin]')?.innerText==='开始学习'","inline sample preview")
                print("PASS WebKit school titles and preview without starting study")
                let wasRead = ProcessInfo.processInfo.environment["AIXUE_RESUME_SAMPLE"] == "1"
                await waitFor("StudyDesktop.current().progress.knowledge.done===\(wasRead ? 1 : 0)","sample review receipt")
                try await click(".desk-bar [data-desk=papers]")
                await waitFor("document.querySelector('[data-shelf=custom]') && !StudyDesktop.data.pending","sample directory")
                try await click("[data-shelf=custom]")
                await waitFor("document.querySelectorAll('[data-room=selectPaper]').length>=3","sample sets")
                try await click("[data-room=newPaper]")
                await waitFor("document.querySelector('#compose-text') && !document.querySelector('.compose-thread')","empty composer")
                try await click("[data-room=generate]")
                try await click("[data-room=moreSets]")
                await waitFor("document.querySelector('#modal[open] [data-connect-ai]') && document.querySelector('[name=quantity]').value==='2'","choose multiple sets before connecting")
                try await click("#modal [data-action=close-modal]")
                let reading = (try await view.evaluateJavaScript("!!S.capabilities?.translate")) as? Bool == true
                await waitFor("ExamRoom.R.data.papers.filter(p=>p.category==='simulation').length===2 && ExamRoom.R.data.papers.some(p=>p.questions.length===8 && p.questions.filter(q=>q.source_kind==='classroom').length===1)","sample mixed set")
                try await js("Array.from(document.querySelectorAll('[data-room=selectPaper]')).find(el=>el.innerText.includes('选择题仿真')).click()")
                if reading {
                    if !wasRead {
                        await waitFor("document.querySelector('article>header [data-room=quick]')","direct answering with practice mode")
                        try await click("article>header [data-room=quick]")
                        await waitFor("S.view==='mock' && !ExamRoom.R.busy && document.querySelector('[data-part=prompt] p')","sample exam prompt")
                        try await js("""
                          const p = document.querySelector('[data-part=prompt] p'), text=p.firstChild;
                          const start=text.textContent.indexOf('probability'), range=document.createRange();
                          range.setStart(text,start);range.setEnd(text,start+'probability'.length);
                          getSelection().removeAllRanges();getSelection().addRange(range);
                          p.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
                          """)
                        try await click(".question-selection [data-kind=translate]")
                    } else {
                        try await click(".resume-paper [data-room=resume]")
                    }
                    await waitFor("document.querySelector('.trace-translate')?.innerText.includes('probability') && !ExamRoom.R.busy && !document.querySelector('.solution-block')","sample offline question translation")
                    try await click(".desk-bar [data-desk=papers]")
                    await waitFor("S.view==='papers' && !StudyDesktop.data.pending","return from translated draft")
                }
                try await click(".desk-bar [data-desk=materials]")
                try await click(".lesson-item:has([data-study=receipt]) .lesson-open")
                try await click(".lesson-focus [data-study=file]")
                await waitFor("S.view==='note' && StudyDesktop.current().progress.knowledge.done===1","sample note")
                if reading {
                    try await js("""
                      if (!selectionToolbar().includes('data-action="pronounce"') || !selectionToolbar().includes('data-action="translate"')) throw Error();
                      savedSelection='What is the probability of this event?'; await translateSelection();
                      """)
                    await waitFor("document.querySelector('#reading-translation-source')?.innerText.includes('OPUS-MT') && document.querySelector('#reading-translation-result')?.innerText.length>1","sample offline note translation")
                    try await click("#modal [data-action=close-modal]")
                    print("PASS macOS offline translation on note, word on paper, restored draft, speech action")
                }
                try await click(".desk-bar [data-desk=notebook]")
                await waitFor("document.querySelector('.book-branch:has([data-id=course]) .tree-folder') && !document.querySelector('.book-branch:has([data-id=review]) .tree-folder')","class notes grouped separately from review papers")
                try await click(".book-branch:has([data-id=review]) [data-book=read]")
                try await click(".memo-questions button:first-child")
                await waitFor("S.view==='review' && document.querySelector('.trace-doubt') && document.querySelector('mark[data-trace]')","sample annotated record")
                service.stop()
                print("PASS macOS sample isolation, independent exam receipt, linked annotated record, resume=\(wasRead)")
                exit(0)
            } catch {
                bad("macOS sample navigation")
            }
        }
    }
    #endif

    func runTest() {
        guard Sites.origins.allSatisfy({URL(string:$0)?.host == "127.0.0.1"}),
              Set(Sites.origins).count == 3, ProcessInfo.processInfo.environment["AI_XUE_DATA_HOME"] != nil else { exit(4) }
        precondition(!Sites.same(URL(string:"https://core.xjtlu.edu.cn.invalid"),Sites.core))
        precondition(!Sites.route("https://core.xjtlu.edu.cn/mod/resource/view.php?id=1&other=2",fetch:true))
        precondition(!Sites.route("https://core.xjtlu.edu.cn/mod/forum/discuss.php?d=1",fetch:true))
        precondition(Sites.route("https://etd.xjtlu.edu.cn/index.html#/SearchDetail/demo",fetch:false))
        precondition(Command.decode("{}") == nil)
        Task { @MainActor in
            do {
                let env = ProcessInfo.processInfo.environment
                if let mode = env["AIXUE_PASSWORD_TEST"], let profile = UUID(uuidString:env["AIXUE_PASSWORD_PROFILE"] ?? "") {
                    do {
                        try await exercisePassword(mode,profile)
                        if mode == "restore" {
                            // WebKit can keep a closed fixture view alive until a later run loop.
                            for attempt in 0..<10 {
                                try await Task.sleep(nanoseconds:200_000_000)
                                do {
                                    try await WKWebsiteDataStore.remove(forIdentifier:profile)
                                    break
                                } catch let error as NSError where error.domain == "WKWebSiteDataStore" && error.code == 1 && attempt < 9 {
                                    continue
                                }
                            }
                        }
                    } catch {
                        bad("school login fixture \(mode) · \((error as NSError).domain) \((error as NSError).code)")
                    }
                    service.stop()
                    exit(0)
                } else {
                    try await exercise()
                }
                service.stop()
                print("PASS macOS launch, WKWebView, three origins, merge, temporary release, persistent opt-in, clear, cancel, shutdown")
                exit(0)
            } catch {
                bad("script or fixture failed")
            }
        }
    }
    private func bad(_ label: String) -> Never {
        print("FAIL: "+label)
        service.stop()
        exit(1)
    }
    private func waitFor(_ expression: String, _ name: String, _ ticks: Int = 130) async {
        for _ in 0..<ticks {
            if (try? await view.evaluateJavaScript("Boolean("+expression+")")) as? Bool == true { return }
            try? await Task.sleep(nanoseconds:120_000_000)
        }
        let status = (try? await view.evaluateJavaScript("""
          [document.title,window.firstWeek,document.querySelector('.exam-month-grid')?.dataset.start,
           document.querySelector('.exam-month-grid')?.clientHeight,document.querySelector('.exam-month-grid')?.scrollTop,
           document.querySelector('.exam-month-grid')?.scrollHeight,window.StudyDesktop?.data.mode,document.getElementById('school-heading')?.innerText,
           document.getElementById('sync-step')?.innerText,document.getElementById('school-error')?.innerText,
           document.getElementById('toast')?.innerText,document.querySelectorAll('input[name=change]').length,
           window.ExamRoom?.R?.target?.page,
           document.querySelector('#reference-body iframe')?.contentDocument?.location.hash,
           document.querySelector('#reference-body iframe')?.contentDocument?.getElementById('page-number')?.value,
           document.querySelector('#reference-body iframe')?.contentWindow?.scrollY,
           document.querySelector('#reference-body iframe')?.contentWindow?.innerHeight,
           document.querySelector('#school-dialog[open]')?.textContent?.slice(-680),
           document.querySelector('.pick-viewer iframe')?.contentDocument?.getElementById('page-number')?.value,
           document.querySelector('.pick-viewer iframe')?.contentWindow?.scrollY,
           document.querySelector('.pick-viewer iframe')?.contentDocument?.getElementById('page-2')?.getBoundingClientRect().top,
           document.querySelector('.pick-viewer iframe')?.contentDocument?.readyState,
           document.body.innerText.slice(-320)].join(' / ')
          """)) as? String ?? "no document"
        bad(name+" · "+status)
    }
    private func js(_ body: String) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            view.callAsyncJavaScript(body,arguments:[:],in:nil,in:.page) { result in
                continuation.resume(with:result.map { _ in () })
            }
        }
    }
    private func click(_ css: String) async throws {
        await waitFor("!window.StudyDesktop?.data?.pending && document.querySelector('\(css)')",css)
        try await js("document.querySelector('\(css)').click()")
    }
    private func recordPreview(_ name: String) async throws {
        // Only the local, synthetic main view after any child closes. Never snapshot a login page.
        let env = ProcessInfo.processInfo.environment
        guard env["AI_XUE_TEST_CAPTURE"] == "1", let dir = env["AI_XUE_DATA_HOME"],
              Sites.same(view.url, service.origin), school == nil else { return }
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = false
        let image = try await view.takeSnapshot(configuration: config)
        guard let data = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data:data),
              let png = bitmap.representation(using:.png,properties:[:]) else { bad("missing preview") }
        try png.write(to:URL(fileURLWithPath:dir).appendingPathComponent("school-\(name).png"))
    }
    // Launch the same signed test host twice with one random, fixture-only
    // profile. The page never submits a password or contacts a real school.
    private func exercisePassword(_ mode: String, _ profile: UUID) async throws {
        let domain = "uim.xjtlu.edu.cn"
        let item = SchoolPassword(profile:profile,host:domain)
        let example = SchoolPassword.Entry(account:"fixture",password:"test-" + profile.uuidString)
        let alternate = SchoolPassword.Entry(account:"fixture",password:"other-" + profile.uuidString)
        let store = WKWebsiteDataStore(forIdentifier:profile)
        let reader = try String(contentsOf:Bundle.main.url(forResource:"school-reader",withExtension:"js")!,encoding:.utf8)
        func child(_ store: WKWebsiteDataStore, background: Bool = false) -> SchoolWindow {
            let job = Command.decode("""
            {"type":"connect","request":"\(UUID().uuidString.lowercased())","remember":true,
             "background":\(background),"courses":[],"url":""}
            """)!
            return SchoolWindow(job,reader:reader,store:store)
        }
        func wait(_ label: String, _ check: () async throws -> Bool) async throws {
            for _ in 0..<140 {
                if try await check() { return }
                try await Task.sleep(nanoseconds:60_000_000)
            }
            bad("school password · " + label)
        }
        func isSaved(_ expected: SchoolPassword.Entry?) async -> Bool {
            guard case .success(let entry) = await item.read() else { return false }
            return entry == expected
        }
        func openLogin(saved: Bool) async throws -> SchoolWindow {
            let window = child(store)
            guard let form = window.passwords else { bad("missing native password control") }
            window.start()
            try await wait("login form") {
                window.panel.isVisible && !form.bar.isHidden && form.name.isHidden == saved
            }
            let page = window.view
            guard try await page.evaluateJavaScript("!window.webkit?.messageHandlers?.schoolEdit && !window.webkit?.messageHandlers?.studySchool") as? Bool == true else { bad("native channel visible in page") }
            if saved {
                guard try await page.evaluateJavaScript("document.getElementById('secret').matches(':valid') && document.getElementById('user').value==='fixture'") as? Bool == true else { bad("autofill missing") }
            } else {
                window.panel.setContentSize(NSSize(width:650,height:480))
                window.panel.contentView?.layoutSubtreeIfNeeded()
                let fields = [form.name,form.password,form.action] as [NSView]
                guard fields.allSatisfy({ !$0.isHidden && $0.frame.width > 60 && form.bar.bounds.contains($0.frame) }),
                      form.name.frame.maxX <= form.password.frame.minX,
                      form.password.frame.maxX <= form.action.frame.minX else { bad("native sign-in row clipped") }
            }
            return window
        }
        func fill(_ window: SchoolWindow, _ entry: SchoolPassword.Entry) async throws {
            let form = window.passwords!
            form.name.stringValue = entry.account
            form.password.stringValue = entry.password
            form.action.performClick(nil)
            try await wait("waiting for personal sign in") { form.waiting }
            guard form.password.stringValue.isEmpty,
                  try await window.view.evaluateJavaScript("document.getElementById('secret').matches(':valid') && !document.getElementById('code').value") as? Bool == true else { bad("login form not filled") }
        }
        precondition(SchoolPassword.accepts(URL(string:"https://uim.xjtlu.edu.cn/esc-sso/login/page/?service=a")))
        precondition(SchoolPassword.accepts(URL(string:"https://sso.xjtlu.edu.cn/cas/login")))
        for other in ["http://uim.xjtlu.edu.cn/esc-sso/login/page","https://uim.xjtlu.edu.cn:8000/esc-sso/login/page",
                      "https://uim.xjtlu.edu.cn.evil.invalid/esc-sso/login/page","https://uim.xjtlu.edu.cn/reset",
                      "https://someone@sso.xjtlu.edu.cn/login","https://core.xjtlu.edu.cn/login"] {
            precondition(!SchoolPassword.accepts(URL(string:other)))
        }
        for window in [child(store,background:true),child(.nonPersistent())] {
            guard window.passwords == nil else { bad("temporary or background autofill") }
            window.end()
        }
        if mode == "save" {
            guard await isSaved(nil) else { bad("fixture must be new") }
            let cancelled = try await openLogin(saved:false)
            try await fill(cancelled,example)
            guard await isSaved(nil) else { bad("saved before authentication") }
            try await cancelled.view.evaluateJavaScript("document.getElementById('user').dispatchEvent(new Event('input'))")
            try await wait("manual edit cancelled save") { cancelled.passwords?.waiting == false }
            cancelled.end()
            guard await isSaved(nil) else { bad("cancelled login saved") }
            let first = try await openLogin(saved:false)
            try await fill(first,example)
            try await first.view.evaluateJavaScript("document.getElementById('submit').click()")
            try await wait("saved after portal confirmation") { await isSaved(example) }
            first.end()
            print("PASS native opt-in, empty form, safe edit, cancellation and verified school login")
        } else {
            guard await isSaved(example) else { bad("login did not survive relaunch") }
            let isolated = SchoolPassword(profile:UUID(),host:domain)
            let other = SchoolPassword(profile:profile,host:"sso.xjtlu.edu.cn")
            guard case .success(nil) = await isolated.read(), case .success(nil) = await other.read() else { bad("scope isolation") }
            let again = try await openLogin(saved:true)
            again.passwords?.change.performClick(nil)
            try await fill(again,alternate)
            again.end()
            guard await isSaved(example) else { bad("failed update destroyed existing login") }
            let update = try await openLogin(saved:true)
            update.passwords?.change.performClick(nil)
            try await fill(update,alternate)
            try await update.view.evaluateJavaScript("document.getElementById('submit').click()")
            try await wait("updated after login") { await isSaved(alternate) }
            try await wait("Learning Mall may request its own check after e-Bridge") {
                update.view.url?.query == "verify=lm" && update.panel.isVisible && update.passwords?.bar.isHidden == false
            }
            guard try await update.view.evaluateJavaScript("document.getElementById('secret').matches(':valid')") as? Bool == true else {
                bad("second verification wasn't filled")
            }
            update.end()
            guard await SchoolPassword.clear(profile), await isSaved(nil) else { bad("remove failed") }
            print("PASS separate process Keychain autofill, scope isolation, replacement, second-site challenge and removal")
        }
    }

    private func exercise() async throws {
        await waitFor("document.querySelector('.calendar-bar') && window.StudySchool","calendar")
        let schoolOnly = ProcessInfo.processInfo.environment["AI_XUE_SCHOOL_ONLY"] == "1"
        try await click("[data-onboard=skip]")
        try await click(".calendar-bar [data-desk=check]")
        await waitFor("document.querySelector('.setup-connect') && !S.settings.connected && document.querySelector('[data-action=agent-connect][data-id=codex]')","detect installed CLI on first school setup")
        if school != nil { bad("school opened without AI") }
        try await click("[data-action=agent-connect][data-id=codex]")
        await waitFor("S.settings.connected && !aiBusy && document.querySelector('.setup-connect [data-preference=school]')","offline AI connected")
        try await click("[data-preference=ai-add]")
        await waitFor("!document.querySelector('[data-action=agent-connect][data-id=codex]') && document.querySelector('[data-preference=ai-api]')","exclude existing service from add choices")
        try await click("[data-preference=ai-api]")
        await waitFor("document.querySelector('#ai-key-input').offsetWidth && !document.querySelector('.ai-local').offsetWidth","API connection form")
        try await click("[data-preference=ai-cancel]")
        try await click("[data-preference=back]")
        if !schoolOnly {
            await waitFor("document.querySelector('.exam-month-grid') && document.querySelector('.desktop-status')?.offsetHeight>0 && document.querySelector('.today-jump')","calendar and status")
            try await js("window.firstWeek=document.querySelector('.exam-month-grid').dataset.start;document.querySelector('.exam-month-grid').scrollBy(0,600)")
            await waitFor("document.querySelector('.exam-month-grid').dataset.start>window.firstWeek","scroll forward")
            try await js("document.querySelector('.exam-month-grid').scrollBy(0,-1200)")
            await waitFor("document.querySelector('.exam-month-grid').dataset.start<window.firstWeek","scroll back")
            try await click(".today-jump")
            await waitFor("document.querySelector('.exam-month-grid').dataset.start===window.firstWeek && StudyDesktop.data.anchor===StudyDesktop.day()","return to today")
        }
        try await click(".calendar-bar [data-desk=check]")
        await waitFor("document.querySelector('#school-query') && !document.querySelector('#school-dialog').open","school search")
        await waitFor("document.querySelector('[data-school=select][data-agree-etd=true]')?.innerText.includes('同意并同步') && document.querySelector('#school-options .etd-terms a')?.href==='https://etd.xjtlu.edu.cn/index.html#/Policy/EXAMXJTLU'","single disclosed school selection")
        if school != nil { bad("unconfigured check opened school window") }
        try await js("let q = document.querySelector('#school-query');q.value='西浦';q.dispatchEvent(new Event('input',{bubbles:true}))")
        try await click("[data-school=select]")
        await waitFor("!document.querySelector('#school-dialog').open && /正在检查|读取考试|等待登录/.test(StudySchool.status(true)) && StudyDesktop.data.data.preferred_school","selection starts background sync")
        try await click("[data-school=progress]")
        try await click("#school-dialog [data-school=cancel-sync]")
        await waitFor("!document.querySelector('#school-dialog').open && document.querySelector('[data-school=connect]')","cancel initial sync")
        try await click("[data-preference=back]")
        // Exercise the user's home button after reloading a real WKWebView.
        try await js("window.beforeReload=true")
        view.reload()
        await waitFor("!window.beforeReload && document.querySelector('.desktop-status')?.innerText.includes('西浦')","remember school on reload")
        let messages = view.configuration.userContentController
        let silent = SilentHost()
        messages.removeScriptMessageHandler(forName:"studySchool")
        messages.add(silent,name:"studySchool")
        try await click(".calendar-bar [data-desk=check]")
        await waitFor("!document.querySelector('#school-dialog').open && document.querySelector('.desktop-status [data-desk=school]').innerText.includes('正在')","native acknowledgement pending in background")
        try await click(".desktop-status [data-desk=school]")
        await waitFor("document.querySelector('#sync-step')","native acknowledgement pending")
        await waitFor("document.querySelector('[data-school=retry]') && !document.querySelector('#sync-step') && document.querySelector('#school-dialog').innerText.includes('没有打开学校窗口')","no-ack deadline",70)
        guard silent.received.first=="connect", silent.received.contains("cancel"), school == nil else { bad("missing timeout cancellation") }
        guard remember else { bad("school profiles default to persistent") }
        remember = false // Exercise temporary isolation before turning persistence back on in Settings.
        try await recordPreview("timeout")
        messages.removeScriptMessageHandler(forName:"studySchool")
        messages.add(self,name:"studySchool")
        try await click("[data-school=retry]")
        try await click(".desktop-status [data-desk=school]")
        await waitFor("document.querySelector('#sync-step')?.innerText.includes('e-Bridge')","connecting",30)
        await waitFor("document.querySelector('#sync-step')?.innerText.includes('等待登录')","show only the identity step")
        guard let first=school, first.panel.isVisible, first.panel !== main,
              first.panel.collectionBehavior.contains(.fullScreenAuxiliary),
              !first.view.configuration.websiteDataStore.isPersistent,
              first.view.configuration.websiteDataStore !== view.configuration.websiteDataStore else { bad("temporary isolation and visible window") }
        first.panel.performClose(nil)
        await waitFor("document.querySelector('[data-school=retry]') && !document.querySelector('#sync-step') && document.querySelector('#school-dialog').innerText.includes('已跳过')","user close ends progress",250)
        if school != nil || temporary != nil { bad("window close cleanup") }
        try await recordPreview("closed")
        try await click("[data-school=retry]")
        try await click(".desktop-status [data-desk=school]")
        await waitFor("document.querySelector('#sync-step')?.innerText.includes('e-Bridge')","retry")
        await waitFor("document.querySelector('#sync-step')?.innerText.includes('等待登录')","recreated login")
        guard let second=school, second !== first, second.panel.isVisible else { bad("retry window") }
        second.webViewWebContentProcessDidTerminate(second.view)
        await waitFor("document.querySelector('[data-school=retry]') && !document.querySelector('#sync-step') && document.querySelector('#school-dialog').innerText.includes('读取窗口已中断')","failed navigation ends progress",250)
        try await recordPreview("network")
        try await click("[data-school=retry]")
        await waitFor("!StudySchool.syncing() && !document.querySelector('#school-dialog').open && StudySchool.status(true).includes('待确认')","background review waits for explicit open",300)
        await waitFor("StudyDesktop.data.data.school_report?.pending.length===0 && StudyDesktop.data.data.school_report?.lm.courses===1 && !document.querySelector('[data-match]')","ignore unlisted community courses")
        try await click(".desktop-status [data-desk=school]")
        await waitFor("document.querySelector('.review-choice legend') && document.querySelectorAll('[data-school-group]').length>=1 && !document.querySelector('input[name=change]')","collapsed diff",300)
        await waitFor("document.querySelector('[data-school-group]:checked:not(:indeterminate)')","exam selected by default")
        await waitFor("document.querySelectorAll('.review-choice input').length===2 && !document.querySelector('.review-choice input:checked') && document.querySelector('.review-choice').innerText.includes('2027-01-12') && document.querySelector('.review-choice').innerText.includes('2027-01-13')","no default for conflicting dates")
        await waitFor("StudyDesktop.data.data.exams.length===0 && !document.querySelector('.exam-rail')","preview must not save")
        await waitFor("StudyDesktop.data.data.school_report?.downloads?.papers===2 && StudyDesktop.data.data.school_report?.downloads?.materials===4","verified files before calendar confirmation")
        try await recordPreview("preview")
        try await click("[data-school-details]")
        await waitFor("document.querySelector('.sync-detail') && document.querySelector('[data-school=review-back]')","inspect source")
        try await click("[data-school=review-back]")
        await waitFor("document.querySelector('[data-school-group]:checked') && !document.querySelector('.review-choice input:checked')","time requires a choice")
        try await js("Array.from(document.querySelectorAll('.review-choice label')).find(el=>el.textContent.includes('2027-01-13')).querySelector('input').click()")
        await waitFor("document.querySelectorAll('.review-choice input:checked').length===1","handbook date selected")
        try await click("[data-school=merge]")
        await waitFor("!document.querySelector('#school-dialog').open && StudyDesktop.data.data.exams.length===1","merged")
        await waitFor("StudyDesktop.data.data.exams[0].scope==='Limits' && StudyDesktop.data.data.exams[0].requirements==='No calculator' && StudyDesktop.data.data.resources.filter(r=>r.kind==='notice').length===2 && StudyDesktop.data.data.resources.filter(r=>r.kind==='paper').map(r=>r.year).sort().join(',')==='2023,2024,2025' && StudyDesktop.data.data.exams[0].date==='2027-01-13' && StudyDesktop.data.data.exams[0].weight==='60%'","announcements")
        await waitFor("S.resources.filter(r=>r.school_source).length===6 && !S.courses.length","originals")
        guard temporary == nil else { bad("temporary store retained") }
        let approvalKey = SchoolWindow.approvalKey(storeID)
        guard UserDefaults.standard.string(forKey:approvalKey) == nil else { bad("temporary consent persisted") }
        try await click("[data-desk=school]")
        await waitFor("StudyDesktop.data.data.school_report?.lm.handbook===1 && StudyDesktop.data.data.school_report?.etd.papers===3","last check coverage")
        await waitFor("document.querySelector('[data-school=connect]:not([data-agree-etd])')?.innerText.includes('从学校同步')","no repeated first-use consent")
        try await click("#remember-school")
        await waitFor("document.querySelector('#school-settings-message.success-message') && document.querySelector('#remember-school').checked","save preference")
        try await recordPreview("settings")
        try await click("[data-preference=back]")
        try await click(".calendar-bar [data-desk=check]")
        try await click(".desktop-status [data-desk=school]")
        await waitFor("document.querySelector('#sync-step')","persist")
        try await Task.sleep(nanoseconds:180_000_000)
        guard school?.view.configuration.websiteDataStore.identifier == storeID, remember else { bad("isolated persistent store") }
        await waitFor("!StudySchool.syncing() && !document.querySelector('#school-dialog').open && !StudyDesktop.data.data.school_review?.pending","unchanged recheck ends without an extra prompt",300)
        await waitFor("StudyDesktop.data.data.school_report?.pending.length===0 && !document.querySelector('.check-label,[data-alert],[data-match]')","no stale update or unlisted course")
        guard UserDefaults.standard.string(forKey:approvalKey)?.count == 64 else { bad("ETD decision lost on full navigation") }
        try await js("StudyDesktop.go('papers',StudyDesktop.data.data.exams[0].id,['school'])")
        await waitFor("S.view==='papers' && !StudyDesktop.data.pending && document.querySelector('[data-etd=settings]')","course ETD settings")
        try await click("[data-etd=settings]")
        await waitFor("document.querySelector('#school-dialog .etd-terms a')?.href==='https://etd.xjtlu.edu.cn/index.html#/Policy/EXAMXJTLU'","ETD terms alongside the search action")
        await waitFor("document.querySelector('.school-footer #etd-consent').checked && document.querySelector('#etd-policy').hidden","compact ETD agreement defaults to checked")
        try await click("[aria-controls=etd-policy]")
        await waitFor("document.querySelector('.school-footer').innerText.includes('不得外传') && document.querySelector('#etd-consent').checked","review terms without toggling consent")
        try await click("[aria-controls=etd-policy]")
        try await click("#etd-consent")
        await waitFor("document.querySelector('[data-etd=search]').disabled && document.querySelector('[data-etd=retry]').disabled","unchecking consent disables both search paths")
        await waitFor("document.querySelector('[data-etd=accept][data-code=CPT107]') && !document.querySelector('.etd-list').innerText.includes('CPT107')","AI suggestion stays outside ETD until confirmed")
        await waitFor("document.querySelector('[data-etd=save]').hidden && !document.querySelector('.etd-more').open && !document.querySelector('#school-dialog').innerText.includes('从培养方案查找旧课号')","manual entry and unchanged save action start hidden")
        try await click(".programme-option summary")
        await waitFor("document.querySelector('.programme-proof')?.innerText.includes('2025/26') && document.querySelector('.programme-proof').innerText.includes('微积分')","historical course evidence")
        try await click("[data-etd=accept]")
        await waitFor("document.querySelector('.etd-list [data-etd=remove][data-code=CPT107]')","add suggested code to draft")
        await waitFor("!document.querySelector('.programme-option') && !document.querySelector('[data-etd=save]').hidden && document.querySelector('[data-etd=search]').textContent==='保存并检索'","accepted code appears only in the search list")
        await waitFor("!document.querySelector('[data-etd=save]').disabled && !document.querySelector('[data-etd=retry]:enabled,[data-etd=search]:enabled')","editing preserves the opt-out and permits saving")
        try await click("#etd-consent")
        try await click(".etd-code:has([data-code=CPT107])>.etd-heading")
        await waitFor("document.querySelector('.etd-list').innerText.includes('2025/26') && document.querySelector('.etd-list').innerText.includes('移除课号')","confirmed code retains its evidence and can be removed")
        try await click("[data-etd=remove][data-code=CPT107]")
        await waitFor("document.querySelector('[data-etd=accept]')","remove suggestion before save")
        await waitFor("document.querySelector('[data-etd=save]').hidden","undo restores clean state")
        try await click(".etd-more summary")
        try await js("const input=document.querySelector('#etd-code'); input.focus(); input.value='cpt 107, CPT107'; input.dispatchEvent(new Event('input'))")
        await waitFor("document.activeElement.id==='etd-code' && !document.querySelector('[data-etd=save]').hidden","manual input enables save")
        try await click(".etd-more summary")
        await waitFor("document.querySelector('[data-etd=save]').hidden && document.querySelector('#etd-code').value==='cpt 107, CPT107'","collapsed draft is retained but excluded from search")
        try await click(".etd-more summary")
        try await click("[data-etd=add]")
        await waitFor("document.querySelectorAll('.etd-code [data-etd=remove]').length===1","merge alias spellings")
        try await click("[data-etd=search]")
        await waitFor("StudySchool.syncing() && !document.getElementById('school-dialog').open","independent lookup in background")
        guard school?.command.type == "etd", school?.command.agreeEtd == true else { bad("missing ETD search authorization") }
        await waitFor("!StudySchool.syncing() && StudyDesktop.data.data.etd_settings.MAT101.results.CPT107?.state==='done'","course and alternate code checked",210)
        try await click("[data-etd=settings]")
        await waitFor("document.querySelector('.etd-list')?.innerText.includes('未找到真题') && document.querySelector('.etd-list')?.innerText.includes('3 份真题')","distinguish empty and populated results")
        await waitFor("!document.querySelector('[data-etd=accept][data-code=CPT107]') && document.querySelector('[data-etd=save]').hidden && document.querySelector('#school-dialog').innerText.split('CPT107').length===2","saved code is not suggested again on reopen")
        try await click(".etd-code:has([data-code=CPT107])>.etd-heading")
        try await click("[data-etd=retry][data-code=CPT107]")
        await waitFor("StudySchool.syncing()","retry one code")
        await waitFor("!StudySchool.syncing() && StudyDesktop.data.data.etd_settings.MAT101.results.MAT101?.count===3 && document.querySelectorAll('[data-room=selectPaper]').length===3","retained originals on retry",180)
        try await js("StudyDesktop.go('calendar')")
        await waitFor("S.view==='calendar' && !StudyDesktop.data.pending","calendar after ETD")
        try await click("[data-desk=school]")
        await waitFor("document.querySelector('#remember-school')?.checked","preferences")
        let key = SchoolPassword(profile:storeID,host:"uim.xjtlu.edu.cn")
        guard await key.save(.init(account:"fixture",password:UUID().uuidString),replacing:false) else { bad("save fixture") }
        try await click("[data-school=forget]")
        await waitFor("document.querySelector('#school-settings-message.success-message') && !document.querySelector('#remember-school').checked","forget")
        guard case .success(nil) = await key.read() else { bad("clear login retained school credentials") }
        guard UserDefaults.standard.string(forKey:approvalKey) == nil else { bad("ETD decision survived clearing login") }
        try await click("[data-school=connect]")
        try await js("StudySchool.open()")
        await waitFor("document.querySelector('#sync-step')","cancel start")
        try await click("[data-school=cancel-sync]")
        try await Task.sleep(nanoseconds:450_000_000)
        if school != nil || temporary != nil || remember { bad("cancel cleanup") }
        if schoolOnly {
            print("PASS WebKit school login, background reads, partial reports, grouped preview and originals")
            return
        }
        try await click("[data-preference=back]")
        try await click(".sidebar-exam-open")
        await waitFor("S.view==='materials' && !StudyDesktop.data.pending","exam workspace")
        try await click("[data-study-chat=files]")
        try await js("window.detailsParent=document.querySelector('.desk-body');window.detailsPath=location.hash")
        try await click(".exam-switch [data-desk=info]")
        await waitFor("document.querySelector('#modal[open] #exam-tab-assessment[aria-selected=true]') && document.querySelectorAll('.desk-tabs button').length===3 && document.querySelectorAll('#modal [role=tab]').length===2","two distinct menu levels")
        await waitFor("document.querySelector('#exam-panel-assessment').innerText.includes('Limits') && document.querySelector('.exam-schedule').offsetHeight>0 && !document.querySelector('#exam-panel-assessment').hidden","assessment details")
        try await click("#exam-tab-notices")
        await waitFor("document.querySelector('#modal[open] #exam-panel-notices:not([hidden])') && document.querySelector('#exam-panel-assessment').hidden","notices inside dialog")
        await waitFor("document.querySelectorAll('.teacher-post').length===2 && document.querySelector('.exam-info').textContent.includes('Last paragraph') && !document.querySelector('.exam-info a') && !document.querySelector('.exam-info .exam-step')","in-app notice and requirements")
        try await click("#modal [data-action=close-modal]")
        await waitFor("!document.querySelector('#modal').open && window.detailsPath===location.hash && window.detailsParent===document.querySelector('.desk-body') && document.body.innerText.includes('Lecture 1')","same course directory")
        await waitFor("document.querySelectorAll('.lesson-open').length===4 && document.querySelectorAll('[data-desk=import]').length===1 && document.querySelector('.tree-folder')?.innerText.includes('Exercises')","original course folders")
        try await js("Array.from(document.querySelectorAll('.lesson-open')).find(node=>node.innerText.includes('Lecture 1')).click()")
        await waitFor("document.querySelector('.lesson-title h1')?.innerText==='Lecture 1' && document.querySelector('.lesson-title small')?.innerText==='Week 2 / Lecture' && !document.querySelector('.tree-scroll').innerText.includes('intro.pdf') && document.querySelector('.tree-scroll').innerText.includes('Tutorial')","Learning Mall activity name and headings")
        await waitFor("document.querySelector('.lesson-focus header [data-study=begin]') && document.querySelector('.lesson-document iframe')?.contentDocument?.body?.classList.contains('continuous')","inline original before study")
        try await click(".lesson-focus [data-study=source]")
        await waitFor("document.querySelector('.original-document iframe')?.contentDocument?.getElementById('page-number') && !document.querySelector('.desk-directory')","original")
        try await js("window.originalDocument=document.querySelector('.original-document iframe')")
        try await js("let s=document.querySelector('[data-note-kind]');s.value='solutions';s.dispatchEvent(new Event('change',{bubbles:true}))")
        await waitFor("!StudyDesktop.data.pending && StudyDesk.original()?.note_kind==='solutions' && window.originalDocument===document.querySelector('.original-document iframe') && !document.querySelector('.exam-rail,[data-desk=tree]')","keep original on template switch")
        try await click(".desk-bar [data-desk=materials]")
        print("PASS WebKit calendar, unconfigured school, quick check, missing acknowledgement timeout, real window, manual close, network error, retry, multipage notices and original folders")
        try await practice()
        try await learning()
        try await js("if (!await StudyDesktop.guard()) throw Error()")
    }

    private func learning() async throws {
        try await click(".desk-bar [data-desk=papers]")
        await waitFor("S.view==='papers' && !StudyDesktop.data.pending && document.querySelectorAll('.paper-rounds button').length===4","history from current paper")
        try await js("await StudyDesktop.go('history')")
        await waitFor("document.querySelectorAll('.paper-history-row').length===4 && !document.querySelector('.paper-inventory,.mistake-row')","history section")
        try await click(".paper-history-row")
        await waitFor("document.querySelector('.desk-tools [data-desk=papers]') && !document.querySelector('.practice-nav,.exam-rail')","history breadcrumb")
        try await click(".desk-tools [data-desk=papers]")
        await waitFor("S.view==='papers' && !StudyDesktop.data.pending","history return")
        try await js("await StudyDesktop.go('mistakes')")
        await waitFor("document.querySelector('.mistake-row') && !document.querySelector('.paper-inventory,.paper-history-row')","mistakes section")
        try await click(".desk-bar [data-desk=calendar]")
        await waitFor("!StudyDesktop.data.pending && document.querySelector('.calendar-bar')","calendar after practice")
        await waitFor("S.settings.connected && document.querySelector('.desktop-status').innerText.includes('Codex')","CLI still connected")
        try await click(".sidebar-exam-open")
        try await click("[data-study-chat=files]")
        try await click("[data-study=templates]")
        try await click("[data-template-action=new]")
        try await js("""
          const edit=(key,value)=>{let field=document.querySelector('[data-template-field='+key+']');field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}))};
          edit('name','Exam coaching');
          edit('learning_prompt','Use one worked example. STUDY_MARKER');
          document.querySelector('[data-stage=notes_prompt]').click();
          edit('notes_prompt','Use a short checklist. NOTES_MARKER');
          document.querySelector('#learning-template-form').requestSubmit();
          """)
        await waitFor("S.templates.some(t=>t.name==='Exam coaching') && !document.querySelector('#template-error')?.innerText","save custom prompts")
        try await js("if(modal.open)modal.close()")
        await waitFor("S.view==='materials' && !StudyDesktop.data.pending && document.querySelector('.lesson-open')","linked materials")
        try await js("Array.from(document.querySelectorAll('.lesson-open')).find(node=>node.innerText.includes('slides')).click()")
        try await click(".lesson-focus [data-study=source]")
        await waitFor("S.view==='original' && !StudyDesktop.data.pending && StudyDesk.original()?.filename.includes('slides') && document.querySelector('[data-note-kind]')","template control")
        try await js("""
          const choice=document.querySelector('[data-note-kind]');
          window.templateId=S.templates.find(t=>t.name==='Exam coaching').id;
          choice.value=window.templateId;
          choice.dispatchEvent(new Event('change',{bubbles:true}));
          """)
        await waitFor("!StudyDesktop.data.pending && StudyDesk.original()?.note_kind===window.templateId","bind to original")
        try await click("[data-study=begin]")
        await waitFor("S.view==='overview' && !S.busy && !S.importError && S.course.blocks.length===2 && !S.course.completed.length","two blocks")
        await waitFor("!document.querySelector('.exam-rail,.desk-directory,[data-desk=tree],.learning-source') && document.querySelector('[data-desk=source-pane]')","original folded")
        try await click("[data-desk=source-pane]")
        await waitFor("document.querySelector('.learning-source + .main + .status-panel') && document.querySelector('.note-kind-menu button[aria-current=true]')?.value===window.templateId","three columns and bound template")
        try await click("[data-action=start]")
        await waitFor("S.view==='learn' && !S.busy && S.conversation.some(m=>m.content.includes('A lesson on one section.'))","SSE lesson")
        await waitFor("document.querySelector('.learning-source iframe')?.contentDocument?.getElementById('page-number')","learning PDF")
        try await js("""
          window.lessonDocument=document.querySelector('.learning-source iframe').contentDocument;
          const page=window.lessonDocument.getElementById('page-number');
          page.value='2';page.dispatchEvent(new Event('change'));
          const file=new File(['Extra handout'], 'supplement.md', {type:'text/markdown'});
          const transfer=new DataTransfer();transfer.items.add(file);
          document.getElementById('main-question').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
          """)
        try await click("[data-agent=page]")
        await waitFor("document.querySelector('.agent-pages')?.value==='2' && document.querySelector('.agent-files').innerText.includes('supplement.md')","drop and page")
        for (query, answer) in [("Question with attachment","One selected slide"),("Continue this discussion","Second answer")] {
            try await js("""
              const field=document.querySelector('#main-question textarea');
              field.value='\(query)';
              field.dispatchEvent(new Event('input',{bubbles:true}));
              field.form.requestSubmit();
              """)
            await waitFor("!S.threadBusy && S.conversation.some(m=>m.content.includes('\(answer)'))","SSE response")
            await waitFor("!S.studyDraft && !document.querySelector('#main-question textarea').value && !document.querySelector('#main-question [data-agent=remove],#main-question .agent-pages')","sent question clears text, attachment and pages")
        }
        await waitFor("S.course.completed.length===0 && !document.querySelector('[data-action=finish]') && document.querySelector('.learning-source iframe').contentDocument===window.lessonDocument","no implicit progress or PDF reload")
        try await click("[data-action=complete]")
        await waitFor("!S.busy && S.course.completed.length===1 && S.course.session_blocks.length===2","manual confirmation")
        await waitFor("!document.querySelector('#finish-form') && !S.busy && S.course.active===S.course.blocks[1].id","partial sessions cannot produce notes")
        try await click("[data-action=complete]")
        await waitFor("document.querySelectorAll('.finish-blocks>div').length===2","one note after confirmation of every block")
        try await js("document.getElementById('finish-form').requestSubmit()")
        await waitFor("S.view==='note' && S.note.note_kind===window.templateId && S.note.block_ids.length===2 && S.note.discussions[0].messages.length===4 && document.querySelector('#note-body')?.innerText.includes('Limits section.')","note and discussion")
        try await click("[data-action=review-panel]")
        await waitFor("document.querySelector('.review-annotations') && document.querySelector('.book-directory')","reading")
        print("PASS WebKit offline CLI, three-page PDF, attachment drop, SSE follow-ups, explicit confirmation, note and discussion")
    }
    private func practice() async throws {
        try await click(".desk-bar [data-desk=papers]")
        await waitFor("document.querySelectorAll('[data-room=selectPaper]').length===3 && !document.querySelector('[data-room=newPaper],#compose-text') && document.querySelector('.paper-stage iframe')?.contentDocument?.getElementById('page-number')","ETD by year and original")
        try await click("[data-shelf=custom]")
        await waitFor("document.querySelector('[data-room=newPaper]') && document.querySelector('#compose-text') && !document.querySelector('.compose-thread')","custom set prompt")
        try await click("[data-room=chooseSources]")
        await waitFor("document.querySelector('.course-picker') && document.querySelector('.pick-viewer iframe')","learning originals in picker")
        try await js("let q=document.querySelector('#pick-search');q.value='slides';q.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.pick-file button').click()")
        await waitFor("document.querySelector('.pick-viewer iframe')?.contentDocument?.body?.dataset.readerReady==='true' && document.querySelector('.pick-viewer iframe').contentDocument.body.classList.contains('continuous') && document.querySelector('.pick-viewer iframe').contentDocument.querySelectorAll('main img').length===3 && !document.querySelector('[data-pick]:checked')","continuous preview does not select")
        try await js("const view=document.querySelector('.pick-viewer iframe').contentWindow;view.scrollTo(0,view.document.getElementById('page-2').offsetTop-50)")
        await waitFor("document.querySelector('.pick-viewer iframe').contentDocument.getElementById('page-number').value==='2'","scroll to second original page")
        try await click("[data-pick]")
        try await click("[data-continue]")
        await waitFor("document.querySelector('.compose-sources')?.innerText.includes('Exercises')","selection path")
        try await click("[data-shelf=school]")
        await waitFor("!document.querySelector('#compose-text') && document.querySelector('.paper-stage iframe')","browsing without chat")
        try await click("[data-shelf=custom]")
        await waitFor("document.querySelector('.compose-sources')?.innerText.includes('Exercises')","preserved selection")
        try await click(".compose-actions summary")
        try await click("[data-room=manual]")
        try await js("""
          const form=document.querySelector('[data-room-form=transcribe]');
          form.elements.title.value='Demo final';
          const row=form.querySelector('fieldset').elements;
          row.prompt.value='Two plus two?';
          row.options.value='Four\\nFive';
          row.answer.value='A';
          row.explanation.value='Add two equal pairs.';
          form.requestSubmit();
          """)
        await waitFor("!ExamRoom.R.busy && document.querySelector('[data-room=start]')","manual paper")
        try await click("[data-room=start]")
        try await click("[data-room-form=begin] button[type=submit]")
        await waitFor("S.view==='mock' && !ExamRoom.R.busy && !document.querySelector('#main-question,.exam-rail,.practice-nav') && !JSON.stringify(ExamRoom.R.data).includes('Add two equal pairs.')","closed book")
        try await click(".answer-option:nth-child(2) input")
        try await click("[data-room=star]")
        try await js("if (!await StudyDesktop.guard()) throw Error()")
        try await js("window.beforeReload=true")
        view.reload()
        await waitFor("!window.beforeReload && document.querySelector('.is-chosen input')?.value==='1' && document.querySelector('[data-room=star]')?.getAttribute('aria-checked')==='true'","restored draft")
        try await click("[data-room=turnin]")
        try await click("[data-room=submit]")
        await waitFor("S.view==='review' && !ExamRoom.R.busy && !document.querySelector('.exam-rail,.practice-nav') && document.body.innerText.includes('Add two equal pairs.')","grade")
        try await click("[data-room=understand]")
        await waitFor("ExamRoom.R.data.review[0].status==='understood' && !ExamRoom.R.busy","explanation")
        await waitFor("document.querySelector('.reference-pane')?.hidden","unlinked review starts with the answer")
        try await click("[data-room=references]")
        try await js("Array.from(document.querySelectorAll('[data-room=source]')).find(node=>node.innerText.includes('slides.pdf')).click()")
        await waitFor("!document.querySelector('[data-room=bind]').disabled && document.querySelector('#reference-body iframe')?.contentDocument?.getElementById('page-number')","PDF reference")
        try await js("""
          window.reviewDocument=document.querySelector('#reference-body iframe').contentDocument;
          const page=window.reviewDocument.getElementById('page-number');
          page.value='3';page.dispatchEvent(new Event('change'));
          """)
        await waitFor("window.reviewDocument.getElementById('page-number').value==='3'","page navigation")
        try await click("[data-room=bind]")
        await waitFor("!ExamRoom.R.busy && ExamRoom.R.data.review[0].target?.page===3","binding")
        try await js("""
          const el=document.querySelector('[data-room-form=cause] textarea');
          el.value='I counted a pair twice.';
          el.dispatchEvent(new Event('input',{bubbles:true}));
          el.form.requestSubmit();
          """)
        await waitFor("document.querySelector('.saved-cause') && !ExamRoom.R.busy","independent cause")
        await waitFor("document.querySelector('#reference-body iframe')?.contentDocument===window.reviewDocument && window.reviewDocument.getElementById('page-number').value==='3'","keep right-hand PDF")
        for assisted in [true,false] {
            try await click("[data-room=redo]")
            await waitFor("S.view==='retry' && !ExamRoom.R.busy && !document.querySelector('.reference-pane')","retry")
            if assisted {
                try await click("[data-room=hint]")
                await waitFor("document.querySelector('.hint-box')?.innerText.includes('counted a pair twice') && !ExamRoom.R.busy","sidecar hint")
            }
            try await click(".answer-option:first-child input")
            try await click("[data-room=turnin]")
            try await click("[data-room=submit]")
            await waitFor("S.view==='review' && !ExamRoom.R.busy","graded retry")
            await waitFor("document.querySelector('#reference-body iframe')?.contentDocument?.getElementById('page-number')?.value==='3'","restore linked PDF page")
        }
        await waitFor("ExamRoom.R.data.attempts.length===3 && ExamRoom.R.data.review[0].hinted===1 && ExamRoom.R.data.review[0].independent===1","separate rounds")
        try await click(".desk-bar [data-desk=papers]")
        await waitFor("document.querySelector('.paper-completed [data-room=quick]')?.innerText.includes('重做整卷')","paper retake")
        try await click(".paper-completed [data-room=quick]")
        await waitFor("S.view==='mock' && !ExamRoom.R.busy && !ExamRoom.R.data.attempts.length && !document.querySelector('.is-chosen')","fresh second paper")
        try await click(".answer-option:first-child input")
        try await click("[data-room=turnin]")
        try await click("[data-room=submit]")
        await waitFor("S.view==='review' && !ExamRoom.R.busy && ExamRoom.R.data.attempts.length===4 && ExamRoom.R.data.review[0].full_rounds===2 && ExamRoom.R.data.review[0].independent===2","whole paper retake")
        print("PASS WebKit original, mock, reload, PDF link, cause, assisted and independent retries, full retake")
    }
}
