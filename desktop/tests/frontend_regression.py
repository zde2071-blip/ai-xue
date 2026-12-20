"""Repeat data-loss, multi-window and layout regressions using synthetic local data.

Set BROWSER_BIN to the standalone agent-browser launcher. Run this script directly
or pass unittest test names, e.g. Frontend.test_table. The timed case takes one minute.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from preview import Browser

PREVIEW = Path(__file__).with_name('preview.py').resolve()
HELPERS = r"""
const q=s=>document.querySelector(s);
const delay=n=>new Promise(resolve=>setTimeout(resolve,n));
const ready=()=>!StudyDesktop.data.pending&&!S.busy&&!S.threadBusy&&!ExamRoom.R.busy;
const until=async(fn,label)=>{for(let i=0;i<350;i++){if(fn())return;await delay(15)}throw Error(label||String(fn))};
const click=s=>{const el=q(s);if(!el||el.disabled)throw Error('控件不可用 '+s);el.click()};
const fill=(s,text)=>{
  const el=q(s);if(!el||el.disabled||el.readOnly)throw Error('输入框不可用 '+s);
  el.value=text;el.dispatchEvent(new InputEvent('input',{bubbles:true}));
};
const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
const expect=(value,label)=>{if(!value)throw Error(label)};
const submit=s=>q(s).requestSubmit();
const memoKey=()=>location.hash.split('/').at(-1);
const readMemo=async key=>(await api('/api/exams/'+StudyDesktop.data.examId+'/notebook/'+key)).open.content;
const noteFile=()=>api('/api/courses/'+S.course.id+'/notes/'+S.note.id);
const leaveGuard=()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true}));
async function createMemo(title,content){
  click('.book-directory header [data-book=new]');await until(()=>q('#book-form [name=title]'));
  fill('#book-form [name=title]',title);fill('#book-form [name=content]',content);
  submit('#book-form');await until(()=>!modal.open&&S.view==='memo'&&ready());
}
async function editExam(field,value){
  click('[data-desk=info]');await until(()=>q('.exam-info'));
  click('.exam-detail-bar [data-desk=edit]');await until(()=>q('#exam-form'));
  fill('#exam-form [name='+field+']',value);submit('#exam-form');
  await until(()=>modal.open&&q('.exam-info')&&StudyDesktop.current()[field]===value);
  click('#modal .modal-head [data-action=close-modal]');await until(()=>!modal.open);
}
function hold(match){
  const native=window.fetch;let release=null;
  window.fetch=async (url,...args)=>{
    const result=await native(url,...args);
    if(!release&&match(String(url),...args)){
      if(!result.ok)throw Error('测试请求失败 '+url);
      await new Promise(resolve=>{release=resolve});
    }
    return result;
  };
  return {wait:()=>until(()=>!!release,'未遇到目标响应'),resume:()=>{window.fetch=native;release?.()}};
}
"""


def js(b,body):
    return json.loads(b.evaluate('(async()=>{'+HELPERS+'\n'+body+'\n})()'))


def check(b, body):
    result = js(b, body)
    if not result['ok']:
        raise AssertionError(result)


def course(b):
    b.click('[data-book=read][data-id^=note-]',
            'S.view==="note" && !StudyDesktop.data.pending && !!document.querySelector("#note-body")')


class Frontend(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory(prefix='aixue-preview-flow-')))
        server = self.enterContext(subprocess.Popen(
            [sys.executable, '-B', '-E', '-P', str(PREVIEW), '--serve-demo'],
            cwd=self.folder, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))
        self.addCleanup(server.stdin.close)
        port = int(server.stdout.readline())
        server.stdin.write('seed\n')
        server.stdin.flush()
        exam = json.loads(server.stdout.readline())[0]
        self.url = f'http://127.0.0.1:{port}/#/{exam}/'

    def browser(self, section='notebook', size=(1280,800)):
        b = Browser(os.environ['BROWSER_BIN'], self.folder, size)
        self.addCleanup(b.run, 'close')
        b.run('open', self.url+section)
        b.run('set', 'viewport', *size)
        view = 'memo' if section=='notebook' else section.split('/')[0]
        b.wait(f'S.view==="{view}" && !StudyDesktop.data.pending && !S.busy && !ExamRoom.R.busy')
        self.addCleanup(self.assert_no_errors, b)
        return b

    def assert_no_errors(self, b):
        self.assertFalse(json.loads(b.run('errors','--json'))['data']['errors'])

    def test_cancel_create(self):
        b = self.browser()
        course(b)
        b.click('[data-action=review-mode][data-mode=edit]','S.editing && !!noteEditor')
        for escape, text in [(False,'自动保存'),(True,'快捷键保存')]:
            b.click('.book-directory header [data-book=new]','!!document.querySelector("#modal[open] #book-form")')
            if escape:
                b.run('press','Escape')
            else:
                b.click('#book-form [data-action=close-modal]')
            b.wait('!modal.open && S.editing && !!noteEditor')
            js(b,"noteEditor.view.focus();return true")
            b.run('press','Meta+ArrowUp')
            b.run('keyboard','type',text)
            if escape:
                b.run('press','Meta+s')
            b.wait('!S.dirty && document.querySelector("#draft-status").innerText==="已保存"')
            self.assertIn(text, js(b,"return (await noteFile()).content"))
        check(b, """
        const content=(await noteFile()).content;
        await createMemo('从编辑器新建','新笔记');
        return {ok:content.includes('快捷键保存')&&content.includes('自动保存')&&!S.editing&&!noteEditor};
        """)

    def test_table(self):
        b=self.browser('papers')
        check(b,r"""
        click('[data-room=addPaper]');
        await until(()=>q('[data-room=category][data-key=past]'));
        click('[data-room=category][data-key=past]');
        await until(()=>q('[data-room=manual]'));
        click('[data-room=manual]');
        const base='[data-room-form=transcribe] ';
        await until(()=>q(base+'input[name=title]'));
        fill(base+'input[name=title]','P1-02 表格题');
        const kind=q(base+'select[name=kind]');
        kind.value='table';kind.dispatchEvent(new Event('change',{bubbles:true}));
        fill(base+'textarea[name=prompt]','填写表格');q(base).requestSubmit();
        await until(()=>!modal.open&&ready()&&q('.paper-stage h1')?.innerText==='P1-02 表格题');
        click('[data-room=quick].primary');
        await until(()=>q('.table-cells input')&&ready());
        const raw='textarea[name=response]',toggle='[data-room=rawTable]',more='[data-room=addRow]';
        fill('.table-cells input','第一版');
        const saved=()=>q('#save-label').innerText==='草稿已保存';
        await until(saved);click(toggle);await until(()=>!q(raw).hidden);
        fill(raw,'| 属性 | 数量 |\n| --- | --- |\n| 矩阵 | 42 |');
        await until(saved);
        const d=ExamRoom.R.draft,id=d.paper.questions[0].id;
        const disk=async()=>{
          const practice=await api('/api/exams/'+StudyDesktop.data.examId+'/practice');
          return practice.drafts.find(row=>row.id===d.id).answers[id]||'';
        };
        if(!(await disk()).includes('42'))throw Error('Markdown 未成功写入');
        click(more);await until(()=>q(raw).hidden);
        fill('.table-cells tr:last-child input','新增行');
        await until(saved);
        const value=await disk();
        expect(value.includes('42')&&value.includes('新增行'),'加行时覆盖了 Markdown');
        click(toggle);await until(()=>!q(raw).hidden);
        fill(raw,value.replace('42','64'));
        click('[data-room=addColumn]');
        await until(()=>q(raw).hidden);
        expect(q(raw).hidden&&q(toggle).innerText==='编辑 Markdown','表格模式状态未同步');
        expect(q('.table-cells tr:first-child').cells.length===3,'没有新增列');
        fill('.table-cells tr:first-child td:last-child input','新增列');
        await until(saved);
        const final=await disk();
        expect(final===q(raw).value&&final.includes('64')&&final.includes('新增行')&&final.includes('新增列'),'草稿与页面不一致');
        await StudyDesktop.go('mock',StudyDesktop.data.examId,[d.id]);
        return {ok:q(raw).value===final&&q('.table-cells tr:nth-child(2) td:nth-child(2) input').value==='64',stored:final};
        """)

    def test_save_while_typing(self):
        b = self.browser()
        check(b, r"""
        const write=(url,o)=>url.endsWith('/api/notebook')&&JSON.parse(o.body).action==='save';
        for(const action of ['save','shortcut','switch']){
          if(action==='shortcut')await createMemo('连续保存','第一版');
          const key=memoKey(),exam=StudyDesktop.data.examId;
          click('[data-book=edit]');await until(()=>q('#memo-content'));
          const area=q('#memo-content'),first=area.value+'\n'+action+' 第一段',second=first+'\n第二段',last=second+'\n第三段';
          fill('#memo-content',first);
          const pause=hold(write);
          if(action==='shortcut')area.dispatchEvent(new KeyboardEvent('keydown',{key:'s',metaKey:true,bubbles:true,cancelable:true}));
          else click(action==='switch'?'[data-desk=materials]':'[data-book=save]');
          await pause.wait();
          expect(!area.closest('[inert]')&&leaveGuard(),'保存期间编辑器被提前撤销');
          fill('#memo-content',second);
          pause.resume();
          const next=hold(write);await next.wait();
          fill('#memo-content',last);next.resume();
          await until(()=>ready()&&!q('#memo-content')&&(action!=='switch'||S.view==='materials'));
          const stored=await readMemo(key);
          expect(stored.trimEnd()===last.trimEnd()&&!leaveGuard(),'有未写入的修改 '+action);
          await StudyDesktop.go('memo',exam,[key]);click('[data-book=edit]');
          expect(q('#memo-content').value===stored,'重新打开与文件不一致');
          click('[data-book=cancel]');
        }
        return {ok:true};
        """)

    def test_late_receipt(self):
        b=self.browser()
        course(b)
        check(b,"""
        let done=false;
        const pause=hold(url=>{if(url.endsWith('/review'))done=true;return done&&url.endsWith('/notebook')});
        click('.desk-actions [data-study=receipt]');
        await pause.wait();
        click('[data-book=read][data-id^=review-]');
        await until(()=>S.view==='memo'&&ready());
        click('[data-book=edit]');await until(()=>q('#memo-content'));
        const text='P1-04 新草稿',key=memoKey();
        fill('#memo-content',text);if(!leaveGuard())throw Error('编辑保护未生效');
        const area=q('#memo-content');area.setSelectionRange(2,4);
        pause.resume();await frame();
        expect(q('#memo-content')===area&&area.value===text&&leaveGuard()&&memoKey()===key,'新笔记被迟到的响应覆盖');
        expect(area.selectionStart===2&&area.selectionEnd===4,'光标位置变动');
        click('[data-book=save]');await until(()=>!q('#memo-content'));
        return {ok:(await readMemo(key)).trimEnd()===text};
        """)

    def test_clock(self):
        b = self.browser('papers')
        b.evaluate('''(() => {
          const data=ExamRoom.R.data;
          const key=data.shelf.find(id=>!data.attempts.some(a=>a.paper_id===id));
          document.querySelector('[data-room=selectPaper][data-id="'+key+'"]').click();
        })()''')
        b.click('[data-room=start]','!!document.querySelector("[data-room-form=begin]")')
        check(b, """
        fill('[data-room-form=begin] input[name=minutes]','1');submit('[data-room-form=begin]');
        await until(()=>S.view==='mock'&&ready()&&q('#mock-time'));
        const original=window.fetch,clock=()=>q('#mock-time').innerText,times=[clock()];
        click('.answer-option input[value="1"]');
        const id=ExamRoom.R.draft.id;
        for(const [tab,suffix] of [['calendar','/api/exams'],['materials','/api/study'],['notebook','/notebook']]){
          let intercepted=false;
          window.fetch=(url,...args)=>{
            if(!intercepted&&String(url).endsWith(suffix)){
              intercepted=true;
              return Promise.reject(new TypeError('模拟一次导航请求失败'));
            }
            return original(url,...args);
          };
          click('[data-desk='+tab+']');
          await until(()=>intercepted&&ready()&&S.view==='mock');
          window.fetch=original;
          await until(()=>clock()<times.at(-1),'导航失败后倒计时停住 '+tab);
          times.push(clock());
          expect(!q('.desk-body').inert&&q('.answer-option input[value="1"]').checked,'作答没有恢复');
        }
        return {ok:id===ExamRoom.R.draft.id,times};
        """)
        # Wait for the real deadline. A single browser call has a shorter timeout.
        for _ in range(18):
            if js(b, "return S.view!=='mock'"):break
            b.run('wait',4000)
        check(b, """
        const a=ExamRoom.R.attempt;
        const data=await api('/api/exams/'+StudyDesktop.data.examId+'/practice');
        return {ok:S.view==='review'&&a?.expired&&data.attempts.filter(x=>x.id===a.id).length===1&&
          !data.drafts.some(x=>x.id===a.id)&&String(a.questions[0].response)==='1'&&!q('.answer-option'),
          page:S.view,expired:a?.expired,recorded:a?.questions[0].response};
        """)

    def test_late_highlight(self):
        b=self.browser()
        course(b)
        check(b,"""
        const initial=S.course.id;
        const w=document.createTreeWalker(q('#note-body p'),NodeFilter.SHOW_TEXT);
        let n;
        while((n=w.nextNode())&&n.data.trim().length<4){}
        if(!n)throw Error('找不到可划线的文字');
        const range=document.createRange(),sel=window.getSelection();
        range.setStart(n,0);range.setEnd(n,4);
        sel.removeAllRanges();sel.addRange(range);
        await until(()=>selectionAnchor&&q('[data-action=strike]'));
        const pause=hold(url=>url.endsWith('/highlight'));
        click('[data-action=strike]');await pause.wait();
        if(StudyDesktop.data.pending||S.busy){pause.resume();return {ok:true,guarded:true}}
        click('[data-desk=materials]');await until(()=>S.view==='materials'&&ready());
        click('[data-study=select][title*="Tutorial 03"]');
        await until(()=>q('.lesson-focus [data-study=begin]'));
        click('.lesson-focus [data-study=begin]');
        await until(()=>ready()&&S.view==='overview'&&S.course.id!==initial);
        const expected=S.course.id,before=S.course.title;
        pause.resume();await delay(350);
        return {ok:S.course.id===expected&&location.hash.includes(expected),before,after:S.course.title,hash:location.hash};
        """)

    def test_modal_shortcuts(self):
        b = self.browser()
        b.click('[data-book=edit]','!!document.querySelector("#memo-content")')
        self.assertTrue(js(b,"fill('#memo-content','快捷键测试，仍在编辑');return leaveGuard()"))
        b.click('[data-desk=info]','!!document.querySelector("#modal[open] .exam-info")')
        for form in ('.exam-info','#exam-form','#exam-evidence-form'):
            if form=='#exam-form':
                b.click('.exam-detail-bar [data-desk=edit]')
            elif form=='#exam-evidence-form':
                b.click('#exam-tab-notices')
                b.click('.exam-detail-bar [data-desk=evidence]')
            b.wait(f'!!document.querySelector("#modal[open] {form}")')
            for key in ('Meta+k','Control+k','Meta+s','Meta+e'):
                b.run('press',key)
            b.check('S.view==="memo" && modal.open && document.querySelector("#memo-content")?.value.includes("仍在编辑")')
            if form!='.exam-info':
                b.run('press','Escape')
                b.wait('!!document.querySelector("#modal[open] .exam-info")')
        b.run('press','Escape')
        b.wait('!modal.open')
        check(b, """
        expect(leaveGuard()&&S.view==='memo','弹窗快捷键清除了编辑状态');
        click('[data-book=save]');await until(()=>!q('#memo-content'));
        return {ok:(await readMemo(memoKey())).includes('仍在编辑')};
        """)
        b.run('set','viewport',390,844)
        b.click('.memo-questions button:first-child','S.view==="review" && !StudyDesktop.data.pending')
        b.run('press','Meta+k')
        b.check('S.view==="review" && !document.querySelector(".desk-body.drawer-open")')

    def test_other_window_redo(self):
        a = self.browser('papers')
        b = self.browser('papers')
        a.wait('!!document.querySelector("[data-room=attempt]")')
        b.click('.paper-completed [data-room=quick]', 'S.view==="mock" && !ExamRoom.R.busy')
        check(a, """
        const remote=await api('/api/exams/'+StudyDesktop.data.examId+'/practice');
        expect(remote.drafts.length===1&&!remote.attempts.length,'未进入同卷重做');
        if(q('[data-room=attempt]'))click('[data-room=attempt]');
        await until(()=>ready()&&(q('.review-problem')||q('.resume-paper')));
        return {ok:!!q('.resume-paper')&&!q('.review-problem')&&!ExamRoom.R.attempt,view:S.view};
        """)
        b.click('[data-room=turnin]')
        b.click('[data-room=submit]', 'S.view==="review" && !ExamRoom.R.busy')
        check(a, """
        await StudyDesktop.refresh();
        await until(()=>q('[data-room=attempt]'));
        click('.paper-rounds [data-room=attempt]:last-child');
        await until(()=>S.view==='review'&&ready()&&q('.review-problem'));
        return {ok:!!q('.review-options .correct')&&ExamRoom.R.attempt.round===1};
        """)
        b.click('[data-room=redo]', 'S.view==="retry" && !ExamRoom.R.busy')
        check(a, """
        await StudyDesktop.refresh();
        await until(()=>S.view==='papers'&&q('.resume-paper'));
        return {ok:!q('.review-problem')&&!q('[data-room=attempt]')};
        """)

    def test_study_draft(self):
        b = self.browser('materials')
        check(b, """
        const exam=StudyDesktop.data.examId;
        const open=async id=>{await StudyDesktop.go('learn',exam,[id]);await until(()=>ready()&&q('#main-question .agent-picker'))};
        const tutorial=S.courses.find(c=>c.title.includes('Tutorial 03')).id;
        const other=S.courses.find(c=>c.id!==tutorial&&StudyDesk.belongs(c.id)).id;
        await open(tutorial);
        const prompt='#main-question textarea',chip='#main-question [data-agent=remove]';
        fill(prompt,'我的问题');
        const files=new DataTransfer(),picker=q('#main-question .agent-picker');
        files.items.add(new File(['我的解题思路'],'草稿.md',{type:'text/markdown'}));
        picker.files=files.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
        expect(q(chip),'附件尚未添加');
        await StudyDesktop.go('papers');
        await open(other);
        expect(!q(prompt).value&&!q(chip),'另一课件不应看到问题或附件');
        fill(prompt,'另一课的问题');
        await StudyDesktop.go('notebook');
        await open(tutorial);
        expect(q(prompt).value==='我的问题'&&q(chip)?.innerText==='草稿.md','未恢复问题或附件');
        await open(other);
        expect(q(prompt).value==='另一课的问题'&&!q(chip),'课件间草稿混用');
        await StudyDesktop.go('calendar');await open(tutorial);
        return {ok:!q(prompt).value&&!q(chip)};
        """)

    def test_recap_label_and_manual_edits(self):
        b = self.browser()
        check(b, """
        const key=memoKey();
        click('[data-book=edit]');
        const area='#memo-content';
        fill(area,q(area).value+'\\n手写补充，请保留');
        click('[data-book=save]');await until(()=>!q(area));
        click('.memo-questions button');await until(()=>ready()&&S.view==='review');
        const label=()=>q('[data-room=openRecap]').innerText.trim();
        expect(label()==='复盘笔记','原有笔记打开入口有误');
        await until(()=>!q('[data-room=bind]').disabled);
        fill('[data-room-form=cause] textarea','新增错因');
        submit('[data-room-form=cause]');
        await until(()=>ready()&&!q('[data-room-form=cause] textarea').value);
        expect(label()==='更新复盘笔记','写入前按钮未提示更新');
        expect(!(await readMemo(key)).includes('新增错因'),'在点击更新之前提前改写了笔记');
        click('[data-room=openRecap]');await until(()=>ready()&&S.view==='memo');
        const result=await readMemo(key);
        return {ok:memoKey()===key&&result.includes('手写补充，请保留')&&result.includes('新增错因')};
        """)

    def test_followup_and_recap(self):
        b = self.browser('papers')
        b.click('[data-room=attempt]', 'S.view==="review" && !ExamRoom.R.busy')
        check(b, """
        const ask='[data-room-form=explain] textarea',cause='[data-room-form=cause]';
        const recap=()=>q('[data-room=openRecap]').innerText.trim();
        const kept=()=>q('.review-followup').open&&q(ask).value==='为什么要检查最后一个元素？';
        const jump=async n=>{
          const id=ExamRoom.R.attempt.questions[n-1].id;
          click('[data-room=reviewQuestion]:nth-child('+n+')');
          await until(()=>ready()&&ExamRoom.R.qid===id);
        };
        expect(recap()==='复盘笔记','复盘笔记初始状态有误');
        await until(()=>!q('[data-room=bind]').disabled);
        click('.review-followup summary');fill(ask,'为什么要检查最后一个元素？');
        fill(cause+' textarea','需要逐个核对');
        submit(cause);
        await until(()=>ready()&&!q(cause+' textarea').value);
        expect(kept(),'保存错因清除了追问');
        expect(recap()==='更新复盘笔记','待更新状态没有在按钮上显示');
        const pause=hold((url,o)=>url.endsWith('/api/practice')&&JSON.parse(o.body).action==='link');
        click('[data-room=bind]');await pause.wait();pause.resume();
        await until(ready);
        expect(kept(),'关联课件清除了追问');
        await jump(4);
        expect(q(ask).value==='','不同题目不应共享追问');
        click('.review-followup summary');fill(ask,'第 4 题追问');
        click('[data-room=judge][data-correct=no]');
        await until(()=>ready()&&q('[data-room=judge][data-correct=no]').getAttribute('aria-pressed')==='true');
        expect(q(ask).value==='第 4 题追问','保存自评清除了追问');
        await jump(1);expect(kept(),'返回题目后追问丢失');
        click('[data-room=openRecap]');
        await until(()=>ready()&&S.view==='memo');
        expect((await readMemo(memoKey())).includes('需要逐个核对'),'已保存的错因未写入复盘笔记');
        click('.memo-questions button');await until(()=>S.view==='review'&&ready());
        return {ok:recap()==='复盘笔记'&&kept(),label:recap()};
        """)


    def test_original_scope(self):
        b = self.browser('materials')
        check(b, """
        const id=StudyDesktop.data.examId;
        const source=StudyDesktop.current().progress.lessons.find(r=>r.weeks.includes(4)&&r.source).source;
        await StudyDesktop.go('original',id,[source]);
        await until(()=>q('.original-document .source-markdown'));
        const preview=q('.original-document');
        await editExam('seat','B21');
        expect(q('.original-document')===preview&&StudyDesktop.current().seat==='B21','只改座位不应重开原件');
        await editExam('scope','Weeks 1-3');
        expect(S.view==='materials'&&!q('.original-document')&&!StudyDesk.original(source),'原件已不在范围内');
        const next=StudyDesk.scoped('learning').find(r=>r.available!==false);
        await StudyDesktop.go('original',id,[next.id]);
        await until(()=>S.view==='original'&&q('.original-document'));
        await editExam('course','CPT222');
        return {ok:S.view==='materials'&&!q('.original-document')&&location.hash.endsWith('/materials')&&
          q('.exam-switch').innerText.includes('CPT222')&&!StudyDesktop.data.selected,
          view:S.view,hash:location.hash};
        """)

    def test_long_memo_directory(self):
        b = self.browser()
        js(b, r"""
        await createMemo('长笔记',Array.from({length:90},(_,i)=>'## 第 '+(i+1)+' 节\n\n一段正文').join('\n\n'));
        return true;
        """)
        for width in (390,680,768):
            with self.subTest(width=width):
                b.run('set','viewport',width,844)
                check(b, """
                await frame();
                const pane=['.view-memo','.memo-columns','.memo-scroll'].map(q)
                  .find(el=>el&&el.scrollHeight>el.clientHeight+100);
                const trigger='[data-desk=directory]';
                for(const y of [0,2400,pane.scrollHeight]){
                  pane.scrollTop=y;await frame();
                  const top=pane.scrollTop;
                  click(trigger);await frame();
                  const tree=q('.side-directory').getBoundingClientRect();
                  expect(tree.height>0&&tree.top>=0&&tree.bottom<=innerHeight,'目录超出屏幕 '+JSON.stringify(tree));
                  const search=q('#notebook-search'),rect=search.getBoundingClientRect();
                  expect(document.elementFromPoint(rect.x+12,rect.y+12)===search,'无法点到目录搜索');
                  click(trigger);await frame();
                  expect(q(trigger).getAttribute('aria-expanded')==='false'&&pane.scrollTop===top,'关目录丢失阅读位置');
                }
                return {ok:pane.scrollTop>2400,width:innerWidth};
                """)

    def test_calendar_position(self):
        b = self.browser('materials')
        for mode in ('four','month'):
            with self.subTest(mode=mode):
                b.click('[data-desk=calendar]', 'S.view==="calendar" && !StudyDesktop.data.pending')
                js(b, f"""click('[data-desk=calendar-mode][data-mode={mode}]');await frame();return true""")
                b.run('mouse','move',640,400)
                b.run('mouse','wheel',55)
                b.wait('Math.abs(StudyDesktop.data.calendarWindow.fraction)>0.01')
                check(b, """
                await frame();
                const D=StudyDesktop.data;
                const position=()=>({...D.calendarWindow,title:q('.calendar-canvas h2').innerText});
                const before=position(),id=D.data.exams.find(e=>e.course==='CPT111').id;
                await StudyDesktop.go('materials',id);
                await editExam('seat',before.mode==='four'?'A13':'B21');
                await StudyDesktop.go('calendar');await frame();
                const after=position();
                expect(before.start===after.start&&before.title===after.title&&before.anchor===after.anchor&&
                  Math.abs(before.fraction-after.fraction)<0.012,'日历跳动 '+JSON.stringify({before,after}));
                await StudyDesktop.go('materials',id);
                return {ok:StudyDesktop.current().seat===(before.mode==='four'?'A13':'B21')};
                """)
        check(b, """
        const changed=ExamCalendar.moveDate(StudyDesktop.current().date,35);
        await editExam('date',changed);
        return {ok:StudyDesktop.data.anchor===changed&&!StudyDesktop.data.calendarWindow};
        """)

    def test_memo_conflict(self):
        a = self.browser()
        key = js(a,"await createMemo('冲突恢复','初稿');return memoKey()")
        b = self.browser('memo/'+key)
        a.click('[data-book=edit]')
        a.run('fill','#memo-content','甲的草稿')
        b.click('[data-book=edit]')
        b.run('fill','#memo-content','乙已保存')
        b.click('[data-book=save]','!document.querySelector("#memo-content")')
        check(a, """
        const key=memoKey(),saved=async()=>(await readMemo(key)).trimEnd(),text=()=>q('#memo-content').value;
        click('[data-book=save]');
        await until(()=>q('#memo-notice:not([hidden])')&&/更新|变化/.test(q('#toast').innerText));
        expect(text()==='甲的草稿'&&leaveGuard()&&await saved()==='乙已保存','发生覆盖或丢稿');
        let copied='',confirmed=0,backup,filename;
        // Capture the blob and clipboard request without writing to the user's Downloads or clipboard.
        const clickLink=HTMLAnchorElement.prototype.click,createUrl=URL.createObjectURL;
        HTMLAnchorElement.prototype.click=function(){filename=this.download};
        URL.createObjectURL=blob=>{backup=blob;return createUrl(blob)};
        try{click('[data-book=backup]');}
        finally{HTMLAnchorElement.prototype.click=clickLink;URL.createObjectURL=createUrl;}
        expect(filename.endsWith('-草稿.md')&&await backup.text()===text(),'另存的草稿不完整');
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{copied=value}}});
        click('[data-book=copy]');await until(()=>copied==='甲的草稿');
        window.confirm=()=>++confirmed>1;
        click('[data-book=reload]');await until(()=>confirmed===1);
        expect(text()===copied,'撤销读取时应保留草稿');
        click('[data-book=reload]');await until(()=>text().trimEnd()==='乙已保存');
        fill('#memo-content',text().trimEnd()+' / '+copied);click('[data-book=save]');
        await until(()=>!q('#memo-content'));
        return {ok:await saved()==='乙已保存 / 甲的草稿'&&!leaveGuard()};
        """)
        a.click('[data-book=edit]')
        a.run('fill','#memo-content','目录变化时的草稿')
        check(b, """
        await ExamNotebook.refresh();
        click('[data-book=folderAdd]');await until(()=>q('#book-form'));
        fill('#book-form [name=name]','新建目录');submit('#book-form');
        await until(()=>!modal.open);
        return {ok:q('#notebook-files').innerText.includes('新建目录')};
        """)
        check(a, """
        await ExamNotebook.refresh();
        expect(q('#memo-notice:not([hidden])'),'没有检测到外部变更');
        click('[data-book=reload]');await until(()=>q('#memo-notice[hidden]'));
        expect(q('#memo-content').value==='目录变化时的草稿','只改目录不应丢弃正文');
        click('[data-book=save]');await until(()=>!q('#memo-content'));
        return {ok:(await readMemo(memoKey())).trimEnd()==='目录变化时的草稿'};
        """)

    def test_closed_book_evidence(self):
        b = self.browser('papers')
        b.click('.paper-completed [data-room=quick]', 'S.view==="mock" && !ExamRoom.R.busy')
        check(b, """
        expect(S.settings.connected,'需要本机模拟 Agent');
        click('[data-desk=info]');click('#exam-tab-notices');click('.teacher-post [data-desk=evidence]');
        await until(()=>q('#exam-evidence-form'));
        expect(!q('#exam-evidence-form [name=ai]'),'作答中仍有 AI 摘录入口');
        let sent=null;
        const pause=hold((url,o)=>{
          if(!url.endsWith('/api/exams/evidence'))return false;
          sent=JSON.parse(o.body);return true;
        });
        submit('#exam-evidence-form');await pause.wait();pause.resume();
        await until(()=>q('#exam-evidence-choices'));
        return {ok:sent.use_ai===false&&ExamRoom.active()};
        """)


if __name__ == '__main__':
    unittest.main(verbosity=2)
