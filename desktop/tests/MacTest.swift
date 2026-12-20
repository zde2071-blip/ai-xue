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
                try await click(".file-order summary")
                try await click("[data-file-order=type]")
                await waitFor("document.querySelector('.file-order[open]') && document.querySelector('.tree-folder .tree-folder') && ExamFiles.order('lessons').join(',')==='week,type'","ordered week and type groups")
                try await click("[data-file-order=week]")
                try await click("[data-file-order=type]")
                await waitFor("document.querySelectorAll('.lesson-item').length===4 && !document.querySelector('.tree-folder')","flat file directory")
                try await click("[data-file-order=week]")
                try await click(".file-order summary")
                print("PASS WebKit nested and ungrouped lesson directory")
                let wasRead = ProcessInfo.processInfo.environment["AIXUE_RESUME_SAMPLE"] == "1"
                await waitFor("StudyDesktop.current().progress.knowledge.done===\(wasRead ? 1 : 0)","sample review receipt")
                try await click(".desk-bar [data-desk=papers]")
                await waitFor("document.querySelectorAll('[data-room=selectPaper]').length===3 && !StudyDesktop.data.pending","sample directory")
                try await click("[data-room=addPaper]")
                try await click("[data-room=category][data-key=simulation]")
                await waitFor("document.querySelectorAll('#sheet-picker [data-room=pickPaper]').length===2","both sample sets in picker")
                try await click("[data-room=generate]")
                try await click("[data-room=moreSets]")
                await waitFor("document.querySelector('#modal[open] [data-connect-ai]') && document.querySelector('[name=quantity]').value==='2'","choose multiple sets before connecting")
                try await click("#modal [data-action=close-modal]")
                try await click("[data-room=addPaper]")
                let reading = (try await view.evaluateJavaScript("!!S.capabilities?.translate")) as? Bool == true
                await waitFor("ExamRoom.R.data.papers.filter(p=>p.category==='simulation').length===2 && ExamRoom.R.data.papers.some(p=>p.questions.length===8 && p.questions.filter(q=>q.source_kind==='classroom').length===1)","sample mixed set")
                try await js("Array.from(document.querySelectorAll('[data-room=selectPaper]')).find(el=>el.innerText.includes('选择题仿真')).click()")
                if reading {
                    if !wasRead {
                        await waitFor("document.querySelector('article>footer [data-room=quick]')","direct answering with practice mode")
                        try await click("article>footer [data-room=quick]")
                        await waitFor("S.view==='mock' && !ExamRoom.R.busy && document.querySelector('[data-part=prompt] p')","sample exam prompt")
                        try await js("""
                          const p = document.querySelector('[data-part=prompt] p'), text=p.firstChild;
                          const start=text.textContent.indexOf('probability'), range=document.createRange();
                          range.setStart(text,start);range.setEnd(text,start+'probability'.length);
                          getSelection().removeAllRanges();getSelection().addRange(range);
                          p.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
                          """)
                        try await click(".question-selection [data-kind=translate]")
                    }
                    await waitFor("document.querySelector('.trace-translate')?.innerText.includes('probability') && !ExamRoom.R.busy && !document.querySelector('.solution-block')","sample offline question translation")
                    try await click(".desk-bar [data-desk=papers]")
                    await waitFor("S.view==='papers' && !StudyDesktop.data.pending","return from translated draft")
                }
                try await click(".desk-bar [data-desk=materials]")
                try await click(".lesson-item:has([data-study=receipt]) .lesson-open")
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
                try await exercise()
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
           document.querySelector('#reference-body iframe')?.contentWindow?.innerHeight].join(' / ')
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
    private func exercise() async throws {
        await waitFor("document.querySelector('.calendar-bar') && window.StudySchool","calendar")
        let schoolOnly = ProcessInfo.processInfo.environment["AI_XUE_SCHOOL_ONLY"] == "1"
        if !schoolOnly {
            await waitFor("document.querySelectorAll('.calendar-segments button').length===5 && document.querySelector('.desktop-status')?.offsetHeight===24","calendar and status")
            for mode in ["day","week","year","month","four"] {
                try await click(".calendar-segments summary")
                try await click(".calendar-segments [data-mode=\(mode)]")
                await waitFor("document.querySelector('.calendar-canvas')?.dataset.calendarMode==='\(mode)'","calendar mode")
                await waitFor("Array.from(document.querySelectorAll('.calendar-period button'),b=>b.dataset.step||b.dataset.desk).join(',')==='-1,today,1'","single calendar control")
                if mode=="four" || mode=="month" {
                    try await js("window.firstWeek=document.querySelector('.exam-month-grid').dataset.start;document.querySelector('.exam-month-grid').scrollBy(0,600)")
                    await waitFor("document.querySelector('.exam-month-grid').dataset.start>window.firstWeek","scroll forward")
                    try await js("document.querySelector('.exam-month-grid').scrollBy(0,-1200)")
                    await waitFor("document.querySelector('.exam-month-grid').dataset.start<window.firstWeek","scroll back")
                    try await click(".today-jump")
                    await waitFor("document.querySelector('.exam-month-grid').dataset.start===window.firstWeek && StudyDesktop.data.anchor===StudyDesktop.day()","return to today")
                }
            }
        }
        try await click(".calendar-bar [data-desk=check]")
        await waitFor("document.querySelector('#school-query') && !document.querySelector('#school-dialog').open","school search")
        if school != nil { bad("unconfigured check opened school window") }
        try await js("let q = document.querySelector('#school-query');q.value='西浦';q.dispatchEvent(new Event('input',{bubbles:true}))")
        try await click("[data-school=select]")
        await waitFor("document.querySelector('#sync-step') && StudyDesktop.data.data.preferred_school","selection continues the requested sync")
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
        await waitFor("document.querySelector('#sync-step')","native acknowledgement pending")
        await waitFor("document.querySelector('[data-school=retry]') && !document.querySelector('#sync-step') && document.querySelector('#school-dialog').innerText.includes('没有打开学校窗口')","no-ack deadline",70)
        guard silent.received.first=="connect", silent.received.contains("cancel"), school == nil else { bad("missing timeout cancellation") }
        guard remember else { bad("school profiles default to persistent") }
        remember = false // Exercise temporary isolation before turning persistence back on in Settings.
        try await recordPreview("timeout")
        messages.removeScriptMessageHandler(forName:"studySchool")
        messages.add(self,name:"studySchool")
        try await click("[data-school=retry]")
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
        await waitFor("document.querySelector('#sync-step')?.innerText.includes('e-Bridge')","retry")
        await waitFor("document.querySelector('#sync-step')?.innerText.includes('等待登录')","recreated login")
        guard let second=school, second !== first, second.panel.isVisible else { bad("retry window") }
        second.webViewWebContentProcessDidTerminate(second.view)
        await waitFor("document.querySelector('[data-school=retry]') && !document.querySelector('#sync-step') && document.querySelector('#school-dialog').innerText.includes('读取窗口已中断')","failed navigation ends progress",250)
        try await recordPreview("network")
        try await click("[data-school=retry]")
        await waitFor("document.querySelector('.school-dates .guide-conflict') && document.querySelectorAll('[data-school-group]').length>=2 && !document.querySelector('input[name=change]')","collapsed diff")
        await waitFor("document.querySelector('.school-group-exam input:checked:not(:indeterminate)')","exam selected by default")
        await waitFor("document.querySelectorAll('.school-dates input').length===3 && !document.querySelector('.school-dates input:checked') && document.querySelector('.school-dates').innerText.includes('2027-01-12') && document.querySelector('.school-dates').innerText.includes('2027-01-13')","no default for conflicting dates")
        await waitFor("StudyDesktop.data.data.exams.length===0 && !document.querySelector('.exam-rail')","preview must not save")
        await waitFor("document.querySelector('.school-check-report').textContent.includes('3 条') && !StudyDesktop.data.data.school_report","preview reports without committing")
        try await recordPreview("preview")
        try await js("for(const details of document.querySelectorAll('[data-school-details]')) details.open=true")
        await waitFor("document.querySelectorAll('input[data-review-only]').length===3 && !document.querySelector('input[data-review-only]:checked')","unassigned notices require review")
        await waitFor("!document.querySelector('.school-dates input:checked,input[data-review-only]:checked')","defaults leave conflicts and ambiguous notices for review")
        try await js("for (const field of document.querySelectorAll('input[data-review-only]')) field.click()")
        try await click(".school-dates > div:first-of-type label:nth-child(2) input")
        await waitFor("document.querySelectorAll('.school-dates input:checked').length===1","handbook date selected")
        try await click("[data-school=merge]")
        await waitFor("!document.querySelector('#school-dialog').open && StudyDesktop.data.data.exams.length===1","merged")
        await waitFor("StudyDesktop.data.data.exams[0].scope==='Limits' && StudyDesktop.data.data.exams[0].requirements==='No calculator' && StudyDesktop.data.data.resources.filter(r=>r.kind==='notice').length===2 && StudyDesktop.data.data.resources.filter(r=>r.kind==='paper').map(r=>r.year).sort().join(',')==='2023,2024,2025' && StudyDesktop.data.data.exams[0].date==='2027-01-13' && StudyDesktop.data.data.exams[0].weight==='60%'","announcements")
        await waitFor("S.resources.filter(r=>r.school_source).length===4 && !S.courses.length","originals")
        guard temporary == nil else { bad("temporary store retained") }
        try await click("[data-desk=school]")
        await waitFor("StudyDesktop.data.data.school_report?.lm.handbook===1 && StudyDesktop.data.data.school_report?.etd.papers===3","last check coverage")
        try await click("#remember-school")
        await waitFor("document.querySelector('#school-settings-message.success-message') && document.querySelector('#remember-school').checked","save preference")
        try await recordPreview("settings")
        try await click("[data-preference=back]")
        try await click(".calendar-bar [data-desk=check]")
        await waitFor("document.querySelector('#sync-step')","persist")
        try await Task.sleep(nanoseconds:180_000_000)
        guard school?.view.configuration.websiteDataStore.identifier == storeID, remember else { bad("isolated persistent store") }
        await waitFor("document.querySelector('.no-change')","idempotent preview")
        try await click("[data-school=merge]")
        await waitFor("!document.querySelector('#school-dialog').open","recheck")
        try await click("[data-desk=school]")
        await waitFor("document.querySelector('#remember-school')?.checked","preferences")
        try await click("[data-school=forget]")
        await waitFor("document.querySelector('#school-settings-message.success-message') && !document.querySelector('#remember-school').checked","forget")
        try await click("[data-school=connect]")
        await waitFor("document.querySelector('#sync-step')","cancel start")
        try await click("[data-school=cancel-sync]")
        try await Task.sleep(nanoseconds:450_000_000)
        if school != nil || temporary != nil || remember { bad("cancel cleanup") }
        if schoolOnly {
            print("PASS WebKit school login, background reads, partial reports, grouped preview and originals")
            return
        }
        try await click("[data-preference=back]")
        try await click("[data-desk=agenda]")
        try await click(".countdown-entry")
        await waitFor("S.view==='materials' && !StudyDesktop.data.pending","exam workspace")
        try await js("window.detailsParent=document.querySelector('.desk-body');window.detailsPath=location.hash")
        try await click(".exam-switch [data-desk=info]")
        await waitFor("document.querySelector('#modal[open] #exam-tab-schedule[aria-selected=true]') && document.querySelectorAll('.desk-tabs button').length===3 && document.querySelectorAll('#modal [role=tab]').length===3","two distinct menu levels")
        try await click("#exam-tab-assessment")
        await waitFor("document.querySelector('#exam-panel-assessment').innerText.includes('Limits') && document.querySelector('#exam-panel-schedule').hidden && !document.querySelector('#exam-panel-assessment').hidden","assessment details")
        try await click("#exam-tab-notices")
        await waitFor("document.querySelector('#modal[open] #exam-panel-notices:not([hidden])') && document.querySelector('#exam-panel-assessment').hidden","notices inside dialog")
        await waitFor("document.querySelectorAll('.teacher-post').length===2 && document.querySelector('.exam-info').textContent.includes('Last paragraph') && !document.querySelector('.exam-info a') && !document.querySelector('.exam-info .exam-step')","in-app notice and requirements")
        try await click("#modal [data-action=close-modal]")
        await waitFor("!document.querySelector('#modal').open && window.detailsPath===location.hash && window.detailsParent===document.querySelector('.desk-body') && document.body.innerText.includes('intro')","same course directory")
        try await click("[data-study=filters]")
        await waitFor("Array.from(document.querySelectorAll('[data-filter]'),b=>b.dataset.filter).join(',')==='week,type,status' && document.querySelectorAll('.lesson-open').length===3 && document.querySelectorAll('[data-desk=import]').length===1","three filters and unique upload")
        try await js("Array.from(document.querySelectorAll('.lesson-open')).find(node=>node.innerText.includes('intro')).click()")
        try await click(".lesson-focus [data-study=source]")
        await waitFor("document.querySelector('.original-document .source-markdown')?.innerText.includes('Lecture 1') && !document.querySelector('.desk-directory')","original")
        try await js("window.originalDocument=document.querySelector('.original-document .source-markdown')")
        try await js("let s=document.querySelector('[data-note-kind]');s.value='solutions';s.dispatchEvent(new Event('change',{bubbles:true}))")
        await waitFor("!StudyDesktop.data.pending && StudyDesk.original()?.note_kind==='solutions' && window.originalDocument===document.querySelector('.original-document .source-markdown') && !document.querySelector('.exam-rail,[data-desk=tree]')","keep original on template switch")
        try await click(".desk-bar [data-desk=materials]")
        print("PASS WebKit five calendars, unconfigured school, quick check, missing acknowledgement timeout, real window, manual close, network error, retry, multipage notices and filters")
        try await practice()
        try await learning()
        try await js("if (!await StudyDesktop.guard()) throw Error()")
    }

    private func learning() async throws {
        try await click(".desk-bar [data-desk=papers]")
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
        try await click("[data-desk=settings]")
        try await click("[data-action=agent-connect][data-id=codex]")
        await waitFor("S.settings.connected && !aiBusy && document.querySelector('[data-action=agent-disconnect]')","test CLI")
        await waitFor("document.querySelector('.desktop-status').innerText.includes('Codex CLI 已连接')","CLI status")
        try await click("[data-preference=templates]")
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
        try await click("[data-preference=back]")
        try await click("[data-desk=agenda]")
        try await click(".countdown-entry")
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
        await waitFor("document.querySelector('.learning-source + .main + .status-panel') && document.querySelector('[data-note-kind]').value===window.templateId","three columns and bound template")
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
        try await click("[data-room=category][data-key=past]")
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
