const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {remaining,formValues,progress}=require('../web/exam-attempt.js');
const {readEvents}=require('../web/agent-chat.js');
const file=name=>fs.readFileSync(require.resolve('../web/'+name),'utf8');

function fixture(storage={}){
  const root={innerHTML:''},window={addEventListener(){}};
  const document={querySelector:()=>null,addEventListener(){},title:''};
  const S={view:'calendar',resources:[],courses:[],settings:{},user:{id:'test'}};
  const ctx=vm.createContext({window,document,S,localStorage:{getItem:k=>storage[k]??null,setItem:(k,v)=>{storage[k]=v;}},performance,structuredClone,clearTimeout,clearInterval,
    selectionAnchor:null,noteEditor:null,history:{replaceState(){}},$:(s)=>s==='#app'?root:null,
    icons(){},StudyMarkdown:{mount(){}},md:value=>String(value).replaceAll('<','&lt;')});
  vm.runInContext(file('app.js').match(/^const esc = .*$/m)[0]+'\n'+file('app.js').match(/^const icon = .*$/m)[0],ctx);
  for(const path of ['desktop.js','exam-calendar.js','exam-preparation.js','classified-navigation.js','exam-files.js','study-desk.js',
    'exam-room.js','paper-directory.js','practice-answer.js','exam-attempt.js','exam-library.js','exam-review.js'])vm.runInContext(file(path),ctx);
  window.StudyUnits={previewText:()=>false};
  const desk=window.StudyDesktop,cal=window.ExamCalendar,room=window.ExamRoom;
  desk.data.month=desk.day().slice(0,7);
  const entry={id:'first',course:'MAT101',title:'Final <script>',date:desk.day(),start:'09:00',reminders:[7]};
  desk.data.data={exams:[entry],resources:[],etag:'version'};
  function render(view,exam=true){
    desk.data.examId=exam?entry.id:'';
    S.view=view;desk.render();
    return root.innerHTML;
  }
  return {window,S,desk,cal,room,entry,render,ctx,document};
}

test('notices present Moodle and ISO dates consistently in the school time zone',()=>{
  const {cal}=fixture(),date='2026-12-14T18:22:00Z';
  const value=cal.postedAt(date);
  assert.match(value,/12月15日.*02:22/);
  for(const stamp of [Date.parse(date),Date.parse(date)/1000])assert.equal(cal.postedAt(String(stamp)),value);
  assert.equal(cal.postedAt('2026-12-15'),'12 月 15 日');
  assert.equal(cal.postedAt('刚刚'),'刚刚');
});

test('calendar is the entire home with a single top-level header row and a right exam sidebar',()=>{
  const {render}=fixture();
  const html=render('calendar',false);
  const [pane,sidebar]=html.split('<aside class="exam-sidebar"');
  assert.match(html,/考试日历/);
  assert.equal((html.match(/<header\b/g)||[]).length,1);
  assert.match(pane,/data-calendar-mode="four"/);
  assert.match(pane,/data-desk="today"/);
  assert.doesNotMatch(html,/calendar-segments|calendar-period|data-desk="agenda"/);
  assert.equal((pane.match(/class="month-cell /g)||[]).length,28);
  assert.equal((pane.match(/role="progressbar"/g)||[]).length,1);
  assert.match(sidebar,/考试列表/);
  assert.match(sidebar,/data-desk="open" data-exam="first"/);
  assert.match(sidebar,/data-desk="info" data-exam="first"/);
  assert.equal((sidebar.match(/role="progressbar"/g)||[]).length,1);
  assert.doesNotMatch(html,/考试倒计时|class="countdowns"|class="exam-now"/);
  assert.match(pane,/aria-current="date"/);
  assert.match(html,/data-alert="true"/);
  assert.match(html,/data-desk="school"/);
  assert.match(pane,/<button class="quiet-action" data-desk="add" aria-label="添加考试">[^]*?添加<\/button>/);
  assert.match(html,/Final &lt;script&gt;/);
  assert.doesNotMatch(html,/exam-rail|课表|周表|教学周|API Key|手机|<script>/);
  assert.doesNotMatch(file('index.html'),/campus\.js|learning-home|academic-workspace|onboarding|mobile|schedule\.js/);
});

test('an empty calendar keeps the full add exam label',()=>{
  const {desk,render}=fixture();
  desk.data.data.exams=[];
  assert.match(render('calendar',false),/<button class="primary" data-desk="add">[^]*?添加考试<\/button>/);
});

test('vertical calendar keeps a Monday window across New Year and ignores an obsolete anchor',()=>{
  const {entry,desk,render}=fixture();
  Object.assign(entry,{date:'2026-12-22',date_end:'2027-01-04'});
  const saved={mode:'month',anchor:'2027-01-18',start:'2026-12-28',rows:5,fraction:0.3};
  Object.assign(desk.data,{anchor:saved.anchor,month:'2027-01',mode:'month',calendarWindow:saved});
  const html=render('calendar',false);
  const pane=html.split('<aside class="exam-sidebar"')[0];
  assert.deepEqual([...pane.matchAll(/data-monday="([^"]+)"/g)].map(r=>r[1]),
    ['2026-12-28','2027-01-04','2027-01-11','2027-01-18','2027-01-25']);
  assert.equal((pane.match(/class="day-exam"/g)||[]).length,1);
  assert.equal((pane.match(/role="progressbar"/g)||[]).length,1);
  Object.assign(desk.data,{anchor:'2027-02-10',month:'2027-02'});
  assert.match(render('calendar',false),/data-start="2027-02-01"/);
  assert.match(file('index.html'),/exam-calendar\.js[\s\S]+calendar-scroll\.js/);
});

test('calendar uses complete Monday-first months and accurate cross-year dates',()=>{
  const {cal,desk}=fixture();
  const days=cal.monthDays('2026-08');
  assert.equal(days.length,42);
  assert.equal(days[0],'2026-07-27');
  assert.equal(days.at(-1),'2026-09-06');
  assert.ok(cal.monthDays('2028-02').includes('2028-02-29'));
  assert.equal(desk.distance('2027-01-02','2026-12-29'),4);
  assert.equal(cal.counts({date:'2027-01-01'},'2026-12-31')[1],1);
  assert.equal(cal.counts({date:'2027-01-01',date_end:'2027-01-07'},'2027-01-02')[0],'考试期内');
  assert.equal(cal.counts({},'2026-12-31')[0],'待定');
});

test('the calendar shows only exact 1, 3 and 7 day labels once per date and never for tentative periods',()=>{
  const {desk,entry,cal,render}=fixture();
  const today=desk.day(),when=n=>cal.moveDate(today,n);
  const exams=Array.from({length:15},(_,n)=>({...entry,id:String(n),date:when(n)}));
  desk.data.data.exams=[...exams,{...entry,id:'duplicate',date:when(3)}];
  const grid=render('calendar',false).split('<aside class="exam-sidebar"')[0];
  assert.deepEqual([...grid.matchAll(/data-days-left="(\d+)"/g)].map(m=>m[1]),['1','3','7']);
  assert.doesNotMatch(grid,/明天|天后|<strong>今天|<strong>已结束/);
  for(const e of exams.slice(1)){
    const d=Number(e.id);
    assert.equal(cal.counts(e,today)[0],[1,3,7].includes(d)?d+' 天':'');
  }
  desk.data.data.exams=[{...entry,date:when(1),date_end:when(7)},{...entry,date:''}];
  assert.doesNotMatch(render('calendar',false),/data-days-left/);
});

test('same-day exams are sorted by time, ranges span each day, overflow opens the day',()=>{
  const {cal,desk,entry,render}=fixture();
  // Anchor midweek to keep an ongoing exam period separate from actual same-day overflow.
  entry.date=desk.data.anchor='2026-12-16';
  const earlier={...entry,id:'early',start:'08:00'};
  const week={...entry,id:'range',date:'2026-12-11',date_end:entry.date,start:''};
  const records=[entry,week,earlier];
  assert.equal(cal.onDate(records,entry.date).map(r=>r.id).join(','),'early,first,range');
  desk.data.data.exams=records;
  const two=render('calendar',false).split('<aside class="exam-sidebar"')[0];
  assert.equal((two.match(/data-exam="range"/g)||[]).length,1);
  assert.doesNotMatch(two,/class="day-more"/);
  records.push({...entry,id:'late',start:'17:00'});
  const home=render('calendar',false).split('<aside class="exam-sidebar"')[0];
  assert.match(home,/class="day-more".*aria-label="查看 [^"]+ 全部考试">\+1/);
  assert.equal((home.match(/data-exam="range"/g)||[]).length,1);
});

test('exam workspace has three short tabs, calendar back and one contextual info action',()=>{
  const {render}=fixture();
  const html=render('materials');
  const tabs=html.match(/<nav class="desk-tabs"[\s\S]*?<\/nav>/)[0];
  assert.deepEqual([...tabs.matchAll(/data-desk="(.*?)"/g)].map(m=>m[1]),['materials','papers','notebook']);
  assert.deepEqual([...tabs.matchAll(/>(学习|练习|笔记)<\/button>/g)].map(m=>m[1]),['学习','练习','笔记']);
  assert.equal((tabs.match(/aria-current="page"/g)||[]).length,1);
  assert.match(html,/data-desk="calendar"[\s\S]*?data-desk="info"/);
  assert.doesNotMatch(html,/exam-rail|exam-path|exam-step/);
});

test('exam details have local tabs without adding a fourth work area',()=>{
  const {render,cal,entry,desk}=fixture();
  const html=render('materials');
  assert.match(html,/<div class="exam-switch">[\s\S]*?data-desk="info"/);
  assert.doesNotMatch(html,/data-detail-tab=|exam-panel-/);
  Object.assign(entry,{end:'11:00',duration:'120 分钟',admission:'08:30',timing:'提前 30 分钟入场',
    location:'FB 123',seat:'B14',area:'Zone A',entrance:'South Gate',
    weight:'60%',scope:'Lecture 1–6',requirements:'No books'});
  desk.data.data.resources=[{id:'m',kind:'notice',course:entry.course,title:'Final reminder',body:'Bring your ID'}];
  const details=cal.info(entry);
  assert.deepEqual([...details.matchAll(/role="tab"[^>]+>([^<]+)<\/button>/g)].map(m=>m[1]),['时间地点','考纲要求','老师提醒']);
  assert.equal((details.match(/aria-selected="true"/g)||[]).length,1);
  const panels=[...details.matchAll(/<section id="exam-panel-(\w+)"([^>]*)>([\s\S]*?)<\/section>/g)];
  assert.deepEqual(panels.map(p=>p[1]),['schedule','assessment','notices']);
  assert.deepEqual(panels.map(p=>p[2].includes('hidden')),[false,true,true]);
  for(const [,key,attrs] of panels){
    assert.ok(details.includes('aria-controls="exam-panel-'+key+'"'));
    assert.ok(attrs.includes('aria-labelledby="exam-tab-'+key+'"'));
  }
  const timeCard=panels[0][3].match(/data-schedule-section="time"[\s\S]*?(?=data-schedule-section="place")/)[0];
  const placeCard=panels[0][3].match(/data-schedule-section="place"[\s\S]*$/)[0];
  assert.match(timeCard,/09:00 – 11:00[\s\S]*120 分钟[\s\S]*08:30[\s\S]*提前 30 分钟入场/);
  assert.doesNotMatch(timeCard,/FB 123|B14|Zone A|South Gate/);
  assert.match(placeCard,/FB 123[\s\S]*B14[\s\S]*Zone A[\s\S]*South Gate/);
  assert.doesNotMatch(placeCard,/120 分钟|提前 30 分钟入场/);
  assert.doesNotMatch(panels[0][3],/Lecture 1–6|60%|Final reminder/);
  assert.match(panels[1][3],/Lecture 1–6[\s\S]*60%[\s\S]*No books/);
  assert.doesNotMatch(panels[1][3],/B14|Final reminder/);
  assert.match(panels[2][3],/Final reminder[\s\S]*Bring your ID/);
  assert.doesNotMatch(panels[2][3],/B14|Lecture 1–6/);
  assert.doesNotMatch(details,/data-desk="(?:info|materials|papers|notebook)"/);
  desk.data.data.resources=[];
  assert.match(cal.info(entry),/暂无老师通知/);
});

test('teacher tips highlight structured tips first and fall back to local extraction for related notices',()=>{
  const {cal,entry,desk,render}=fixture();
  desk.data.data.resources=[
    {id:'n-rel',exam_id:entry.id,kind:'notice',course:entry.course,title:'Exam tips',
      body:'Welcome everyone.\n请务必携带学生证和无编程功能计算器。\nFocus on Lecture 3 to 6 for revision.\nFocus on Lecture 3 to 6 for revision.'},
    {id:'n-other',exam_id:'other-exam',kind:'notice',course:entry.course,title:'Midterm note',
      body:'Bring a red pen for midterm.'}
  ];
  render('materials');
  const fallbackPanel=cal.info(entry).match(/<section id="exam-panel-notices"[^>]*>([\s\S]*?)<\/section>/)[1];
  const tipsCard=fallbackPanel.match(/class="teacher-tips-card"[\s\S]*?<\/ul>\s*<\/div>/)[0];
  assert.match(tipsCard,/老师重点提醒与建议/);
  assert.match(tipsCard,/请务必携带学生证和无编程功能计算器/);
  assert.equal((tipsCard.match(/Focus on Lecture 3 to 6 for revision\./g)||[]).length,1);
  assert.doesNotMatch(tipsCard,/red pen/);
  assert.ok(fallbackPanel.indexOf('teacher-tips-card')<fallbackPanel.indexOf('class="teacher-post"'));

  entry.teacher_tips=['带官方非编程计算器','闭卷考试，禁止携带词典'];
  const structuredPanel=cal.info(entry).match(/<section id="exam-panel-notices"[^>]*>([\s\S]*?)<\/section>/)[1];
  const structuredCard=structuredPanel.match(/class="teacher-tips-card"[\s\S]*?<\/ul>\s*<\/div>/)[0];
  assert.match(structuredCard,/带官方非编程计算器[\s\S]*闭卷考试，禁止携带词典/);
  assert.doesNotMatch(structuredCard,/Focus on Lecture 3 to 6/);

  delete entry.teacher_tips;
  desk.data.data.resources[0].teacher_tips=[{text:'请提前 20 分钟到场签到',kind:'logistics',url:'https://core.xjtlu.edu.cn/mod/forum/discuss.php?d=6'}];
  const noticeTipsPanel=cal.info(entry).match(/<section id="exam-panel-notices"[^>]*>([\s\S]*?)<\/section>/)[1];
  const noticeTipsCard=noticeTipsPanel.match(/class="teacher-tips-card"[\s\S]*?<\/ul>\s*<\/div>/)[0];
  assert.match(noticeTipsCard,/请提前 20 分钟到场签到/);
  assert.doesNotMatch(noticeTipsCard,/Focus on Lecture 3 to 6/);
});

test('learning toolbar places source and progress at opposite ends and groups secondary actions',()=>{
  const {render,window,S,desk,ctx,document}=fixture();
  Object.assign(S,{course:{id:'lecture/5',title:'Lecture 5',learning_kind:'custom'}});
  const choices=[{value:'concepts',textContent:'知识点总结'},{value:'custom',textContent:'标准 & 讲法'}];
  document.createElement=()=>({options:choices,selectedOptions:[choices[1]]});
  window.StudyTemplates={options:kind=>{
    assert.equal(kind,'custom');
    return '<option value="concepts">知识点总结</option><option value="custom" selected>标准 &amp; 讲法</option>';
  }};
  window.AgentChat={mount(){},resumeQuestion(){}};
  Object.assign(window.StudyUnits,{sourceKey:()=>S.course.id,mountSource(){}});
  const select=ctx.$;
  ctx.$=selector=>selector==='.content-scroll'?{}:select(selector);
  Object.assign(ctx,{learn:()=>'',composer:()=>'',statusPanel:()=>'',mountEditor(){},applyMarks(){},syncReadingTools(){}});
  const header=html=>html.match(/<div class="desk-tools study-toolbar">([\s\S]*?)<\/header>/)[1];
  const bar=header(render('learn'));
  assert.match(bar,/^<button[^>]*data-desk="source-pane" aria-label="展开原课件" title="展开原课件" aria-expanded="false"><i data-lucide="panel-left"><\/i><\/button>/);
  assert.match(bar,/<strong[^>]*>Lecture 5<\/strong><a[^>]*href="\/api\/courses\/lecture%2F5\/source" target="_blank" rel="noopener" aria-label="打开原文件"[^>]*><i data-lucide="arrow-up-right"/);
  assert.match(bar,/<details class="desk-menu note-kind-menu"><summary><span>标准 &amp; 讲法<\/span><i data-lucide="chevron-down"/);
  assert.match(bar,/value="custom" aria-current="true"[^>]*>.*标准 &amp; 讲法.*data-lucide="check"/);
  assert.match(bar,/data-study="templates"[^>]*>.*管理讲法模板…<\/button><\/div><\/details>/);
  assert.match(bar,/<details class="desk-menu study-more">[\s\S]*data-action="unit-tags"[\s\S]*href="\/api\/courses\/lecture%2F5\/study-pack"[\s\S]*<\/details><button[^>]*data-desk="progress" aria-label="收起学习进度" title="收起学习进度" aria-expanded="true"><i data-lucide="panel-right"><\/i><\/button><\/div>\s*<\/div>\s*$/);
  assert.doesNotMatch(bar,/<select|note-kind-manage/);
  desk.data.showSource=true;
  desk.data.hideProgress=true;
  const opened=header(render('overview'));
  assert.match(opened,/aria-label="收起原课件" title="收起原课件" aria-expanded="true"/);
  assert.match(opened,/aria-label="展开学习进度" title="展开学习进度" aria-expanded="false"/);
  assert.doesNotMatch(file('unit-workspace.js').split('root.StudyUnits.mountSource=function')[1].split('slot.replaceWith(aside)')[0],/<header|打开原文件/);
});

test('course library groups by week without redundant filters, exposes template settings, and omits rails in an original',()=>{
  const {entry,S,render,desk,window}=fixture();
  const record={id:'asset-1',kind:'originals',course_id:'',available:true,filename:'Lecture.pdf',
    tags:{course:'MAT101',weeks:[4]},title:'Limits',weeks:[4]};
  S.resources=[record,{...record,id:'asset-2',tags:{course:'BIO111'},title:'Other course'}];
  desk.data.data.resources=[{id:'r',kind:'material',course:entry.course,title:'Official lecture'}];
  window.StudyTemplates={options:()=>'<option value="concepts">知识点总结</option>',openModal:async()=>true};
  const list=render('materials');
  assert.match(list,/课件目录/);assert.match(list,/搜索课件或笔记/);assert.match(list,/aria-label="目录分类"/);
  assert.doesNotMatch(list,/最近笔记|最近学习|total-count|desk-drop|导入课件|data-study="filters"|aria-label="筛选"|directory-filters/);
  assert.equal(list.match(/data-desk="import"/g).length,1);
  assert.doesNotMatch(file('study-desk.js'),/data-study="filters"|function filters\(/);
  assert.match(list,/data-study="templates"/);
  assert.match(list,/查看原课件/);
  assert.match(list,/data-study-drop/);
  assert.match(list,/Official lecture/);assert.match(list,/Limits/);assert.doesNotMatch(list,/Other course/);
  desk.data.selected='asset-1';
  const opened=render('original');
  assert.match(opened,/data-desk="materials"/);
  assert.match(opened,/data-study="templates"/);
  assert.match(opened,/\/api\/library\/asset-1\/preview/);
  assert.doesNotMatch(opened,/class="review-file-tree/);
  window.StudyDesk.expand();
  assert.doesNotMatch(render('original'),/class="review-file-tree|exam-rail|data-desk="tree"/);
});

test('note directory toggle lives with left navigation and reports open and closed states',()=>{
  const {render,window,S,ctx,document}=fixture();
  const headerActions='<div class="review-header-actions">note tools</div>';
  document.createElement=()=>({content:{querySelector:selector=>selector==='.review-header-actions'?{outerHTML:headerActions}:null}});
  const select=ctx.$;
  ctx.$=selector=>selector==='.content-scroll'?{}:select(selector);
  Object.assign(ctx,{header:()=>headerActions,readingToolbar:()=>'',notePage:()=>'',mountEditor(){},applyMarks(){},syncReadingTools(){}});
  Object.assign(window,{ExamNotebook:{directory:()=>'<aside>note directory</aside>'},AgentChat:{mount(){}}});
  Object.assign(S,{course:{id:'a'},note:{id:'b'}});
  const closed=render('note');
  assert.match(closed,/<div class="exam-switch">[^]*?data-desk="tree" aria-label="展开目录"[^>]*aria-expanded="false"[^]*?<\/div>/);
  assert.match(closed,/<div class="desk-actions"><div class="review-header-actions">note tools/);
  assert.doesNotMatch(closed,/note directory/);
  window.StudyDesk.expand();
  const open=render('note');
  assert.match(open,/data-desk="tree" aria-label="收起目录"[^>]*aria-expanded="true"/);
  assert.match(open,/note directory/);
});

test('practice clock rounds upward and never becomes negative',()=>{
  assert.equal(remaining(10001,10000),'00:00:01');
  assert.equal(remaining(0,5),'00:00:00');
  assert.equal(remaining(9001000,0),'02:30:01');
});

test('draft requests contain only independent answer data and the bound version',()=>{
  const {window}=fixture();
  const d={id:'d',paper_version:'v',index:2,answers:{a:[0],b:'  ',c:'0'},review:{b:{starred:true}},
           paper:{questions:['a','b','c'].map(id=>({id}))},hinted:true,deadline_ms:1900};
  assert.equal(progress(d,window.ExamPreparation.questionState),2);
  assert.deepEqual(Object.keys(formValues(d)),['id','paper_version','answers','review','index']);
});

test('wide exam renders a timer, uncertainty control and answer card, without AI or reference fields',()=>{
  const {room,render}=fixture();
  const draft={id:'d',index:0,mode:'full',deadline_ms:Date.now()+60000,answers:{},review:{},
    paper:{id:'p',title:'2025 Final',questions:[{id:'q',type:'single',options:['a','b'],prompt:'Which?',answer:[1],explanation:'secret solution'}]}};
  room.R.draft=draft;room.R.clock=Date.now()-performance.now();
  // Render without starting the tick loop in this DOM-free unit test.
  room.mount=()=>{};
  const html=render('mock');
  assert.match(html,/2025 Final/);
  assert.match(html,/data-desk="papers"/);
  assert.match(html,/<header class="mock-toolbar">[^]*?data-room="card"[^]*?role="timer"[^]*?role="switch"[^]*?data-room="turnin"/);
  assert.match(html,/答题卡/);assert.match(html,/存疑/);
  assert.doesNotMatch(html,/secret solution|正确答案|提示|参考答案|AI 追问|main-question|学习进度/);
  draft.mode='retry';
  const retry=render('retry');
  assert.match(retry,/data-desk="papers"/);
  assert.equal((retry.match(/data-room="turnin"/g)||[]).length,1);
  assert.match(retry,/查看提示/);
  assert.doesNotMatch(retry,/secret solution|role="timer"/);
  draft.hint_available=false;
  assert.doesNotMatch(render('retry'),/data-room="hint"|查看提示/);
});

test('historical retries use the order of the original paper even after a new edition',()=>{
  const {room,render}=fixture();
  const q={id:'q',type:'written',options:[],prompt:'Why?',answer:[],response:'revised',correct:false};
  const old={id:'old',paper_title:'Final',paper_id:'p',paper_version:'v1',mode:'full',questions:[q],round:1,submitted_at:'2026-12-16'};
  const retry={...old,id:'retry',mode:'retry',source_attempt:'old'};
  const later={...old,id:'new',paper_version:'v2',questions:[{...q,id:'extra'},q],round:2};
  room.R.qid='q';room.R.attempt=retry;room.mount=()=>{};
  room.R.data={drafts:[],attempts:[old,retry,later],review:[{id:'q',number:2,
    attempts:[old,retry,later].map(a=>({id:a.id,correct:false})),last:'new',status:'wrong',
    full_rounds:2,redos:1,independent:0,events:[]}]};
  const html=render('review');
  assert.match(html,/data-parent="old"/);
  assert.match(html,/<h2>Q1<\/h2>/);
  assert.doesNotMatch(html,/<h2>Q2<\/h2>/);
});

test('review distinguishes explanation, assisted and independent success and draws a clickable path',()=>{
  const {room,render}=fixture();
  const q={id:'q',type:'written',options:[],prompt:'Why?',answer:[],response:'Because',correct:null};
  const a={id:'a',paper_title:'2025 Final',paper_id:'p',mode:'full',questions:[q],round:1,submitted_at:'2026-12-16'};
  room.R.qid='q';room.R.attempt=a;room.mount=()=>{};
  room.R.data={drafts:[],attempts:[a],review:[{id:'q',number:1,attempts:[{id:'a',correct:null}],
    last:'a',status:'understood',full_rounds:1,redos:0,independent:0,events:[]}]};
  const html=render('review');
  assert.match(html,/data-desk="info"[\s\S]+data-desk="papers"[\s\S]+class="quiet-action review-back" data-desk="papers"[\s\S]+Q1/);
  for(const text of ['看懂解析','历轮记录','独立重做','错因','对照学习资料'.slice(0,2)])assert.ok(html.includes(text));
  assert.equal(room.stages.hinted,'看提示做对');
  assert.equal(room.stages.independent,'独立做对');
});

function chunks(text){
  const bytes=new TextEncoder().encode(text);
  return new ReadableStream({start(controller){
    for(const byte of bytes)controller.enqueue(Uint8Array.of(byte));
    controller.close();
  }});
}

test('SSE client accepts split UTF-8, CRLF, multiple events and an authoritative final state',async()=>{
  const all=[];
  const output=await readEvents(chunks(': keepalive\r\n\r\nevent: agent\ndata: {"resumed":true}\n\n'+
    'event: delta\r\ndata: {"text":"讲解"}\r\n\r\nevent: done\ndata: {"ok":true}\n\n'),(k,d)=>all.push([k,d]));
  assert.deepEqual(all,[['agent',{resumed:true}],['delta',{text:'讲解'}]]);
  assert.deepEqual(output,{ok:true});
});

test('SSE error conditions preserve the status and never accept truncated answers',async()=>{
  await assert.rejects(readEvents(chunks('event: error\ndata: {"error":"conflict","status":409}\n\n'),()=>{}),
                       e=>e.message==='conflict'&&e.status===409);
  await assert.rejects(readEvents(chunks('event: delta\ndata: {"text":"first"}\n\n'),()=>{}),/连接中断/);
});
test('user pane preferences never push the progress panel off the desktop',()=>{
  const {fit}=require('../web/pane-resize.js');
  const saved={directory:500,source:800,progress:440};
  for(const width of [966,1002,1222,1382,1800]){
    for(const direction of ['directory','progress','source','']){
      const visible={directory:true,source:true,progress:true};
      const w=fit(width,visible,saved,direction);
      assert.ok(w.directory>=202&&w.progress>=175&&w.source>=240);
      assert.ok(w.directory+w.source+w.progress+332<=width);
      const note=fit(width,{directory:true,reading:true,annotations:true,chat:true},saved,direction);
      assert.ok(note.directory+200+240+320<=width);
    }
  }
  assert.deepEqual(fit(2200,{directory:true,source:true,progress:true},saved),saved);
});

test('all calendar modes preserve their anchor and every exam links to its record',()=>{
  const {desk,cal,render}=fixture();
  desk.data.anchor=desk.day();
  for(const mode of ['four','day','week','month','year']){
    desk.data.mode=mode;
    const html=render('calendar',false);
    const canvas=html.split('<footer class="desktop-status"')[0];
    assert.match(canvas,/data-desk="open" data-exam="first"/);
    assert.match(canvas,/aria-current="date"/);
    assert.match(canvas,/data-desk="today"/);
    assert.doesNotMatch(canvas,/calendar-segments|calendar-period/);
    assert.doesNotMatch(canvas,/data-desk="(?:school|settings|ai)"|weekend/);
    if(mode==='year')assert.equal((canvas.match(/class="year-month"/g)||[]).length,12);
    if(mode==='week'||mode==='day'){
      assert.equal((canvas.match(/class="time-lane"/g)||[]).length,mode==='week'?7:1);
      assert.match(canvas,/class="now-line"/);
    }
  }
  assert.equal(cal.movePeriod('2026-12-28','four',1),'2027-01-04');
  assert.match(cal.titleFor('2026-12-28','four'),/2026 年.*2027 年/);
  assert.equal(cal.movePeriod('2027-01-01','day',-1),'2026-12-31');
  assert.equal(cal.movePeriod('2026-12-28','week',1),'2027-01-04');
  assert.equal(cal.movePeriod('2028-02-29','year',1),'2029-02-28');
  assert.equal(cal.movePeriod('2028-01-31','month',1),'2028-02-29');
  assert.equal(cal.firstDay('2027-01-03'),'2026-12-28');
  assert.match(cal.titleFor('2027-01-03','week'),/2026 年.*2027 年/);
  assert.doesNotMatch(file('exam-calendar.css'),/weekend|nth-child\(7n/);
});
test('overlapping events occupy independent lanes and exams without a time stay out of the hourly grid',()=>{
  const {desk,cal,entry,render}=fixture();
  const rows=[{start:'08:00',duration:'1 hour 30 min'},{start:'09:00',duration:'120'},{start:'10:30',end:'11:15'},{start:'12:30',duration:'90 分钟'}];
  const slots=cal.timeSlots(rows);
  assert.deepEqual(Array.from(slots,r=>[r.start,r.end,r.width,r.lane]),
    [[480,570,2,0],[540,660,2,1],[630,675,2,0],[750,840,1,0]]);
  desk.data.mode='day';
  desk.data.data.exams.push({...entry,id:'untimed',start:''});
  const html=render('calendar',false);
  assert.match(html,/time-floating[\s\S]*data-exam="untimed"/);
  assert.equal((html.match(/class="timeline-event"/g)||[]).length,1);
});
test('settings and statuses have a dedicated compact footer with no duplicates at the top',()=>{
  const {S,window,render}=fixture();
  S.settings={connected:true,model:'Codex CLI'};
  window.StudySchool={status:()=>'西浦 · 待同步'};
  for(const view of ['calendar','materials']){
    const html=render(view,view!=='calendar');
    const [body,footer]=html.split('<footer class="desktop-status"');
    assert.doesNotMatch(body,/data-desk="(?:school|settings|ai)"/);
    assert.match(footer,/西浦 · 待同步[\s\S]*Codex CLI 已连接[\s\S]*设置/);
    assert.match(footer,/data-desk="school"[\s\S]+data-desk="ai"[\s\S]+data-desk="settings"/);
  }
  assert.match(file('desktop.css'),/grid-template: auto minmax\(0,1fr\) 24px/);
});
test('exam details keep evidence, long messages, editing and field sources in the current workspace',()=>{
  const {entry,desk,cal,render}=fixture();
  Object.assign(entry,{evidence:'Legacy evidence',scope:'Units 1–4',field_sources:{scope:'Learning Mall · Revision'}});
  desk.data.data.resources=[{id:'n1',kind:'notice',course:entry.course,module:'MAT101',title:'Notice',
    body:'<script>hello</script>\n'+'长'.repeat(24000)+' Last line',url:'https://example.invalid/'}];
  render('materials');const info=cal.info(entry);
  assert.match(info,/Legacy evidence/);
  assert.match(info,/依据 · Learning Mall · Revision/);
  assert.match(info,/&lt;script&gt;hello&lt;\/script&gt;\n长{24000} Last line/);
  assert.doesNotMatch(info,/href=|data-school-read|校方原文|打开学校|<script>/);
  assert.match(info,/data-desk="edit"/);
  assert.match(info,/data-desk="evidence"/);
  assert.doesNotMatch(info,/exam-step|exam-next/);
});
test('completed and pending materials share one row per lecture, suppressing downloaded duplicates',()=>{
  const {S,render,desk}=fixture();
  S.courses=[{id:'done',status:'completed',completed:['b'],blocks:[{id:'b'}]},{id:'pending',completed:[],blocks:[{id:'c'}],status:'active'}];
  const base={kind:'originals',tags:{course:'MAT101',weeks:[2],class_type:'Lecture'},available:true};
  S.resources=[{...base,id:'done',unit_id:'done',title:'Completed'},{...base,id:'p',unit_id:'pending',title:'To learn'},
    {...base,id:'n',kind:'notes',note_id:'n',unit_id:'done',title:'Saved note'},
    {...base,id:'school',school_source:{id:'s'},title:'Downloaded lecture'}];
  desk.data.data.resources=[{id:'s',kind:'material',course:'MAT101',title:'School copy'}];
  const pending=render('materials').split('class="tree-scroll"')[1].split('</aside>')[0];
  assert.match(pending,/Completed/);
  assert.match(pending,/Downloaded lecture/);
  assert.match(pending,/To learn/);
  assert.doesNotMatch(pending,/School copy/);
  assert.equal((pending.match(/class="lesson-item"/g)||[]).length,3);
});
test('the original review dimensions remain paired when a sheet covers two session types',()=>{
  const nav=require('../web/classified-navigation.js');
  assert.deepEqual(nav.reviewDimensions,['course','week','type']);
  const row={course:'MAT101',sessions:[{week:2,class_type:'Tutorial'},{week:3,class_type:'Lecture'}]};
  assert.deepEqual(nav.valuesFor(row,'week',{type:'Lecture'}),['3']);
  assert.deepEqual(nav.valuesFor(row,'type',{week:'2'}),['Tutorial']);
});
test('exam file tree follows saved rank, flattens on search and never invents week and type pairs',()=>{
  const storage={'exam-directory-v1-test-lessons':'["type","week"]'};
  const {S,desk,window,entry}=fixture(storage);
  desk.data.examId=entry.id;
  const row={id:'m',source:'s',title:'Logic',weeks:[2,3,8],notes:[{id:'n',title:'Logic note'}]};
  entry.progress={weeks:[2,3],lessons:[row]};
  S.resources=[{id:'s',filename:'original-handout.pdf',sessions:[{week:2,class_type:'Tutorial'},{week:3,class_type:'Lecture'},
    {week:3,class_type:'Lecture'},{week:8,class_type:'Lab'}]}];
  const files=window.ExamFiles,items=files.annotate([row]);
  assert.deepEqual(Array.from(items[0].weeks),[2,3]);
  assert.deepEqual(row.weeks,[2,3,8]);
  const build=overrides=>files.tree('lessons',items,{entry:r=>'FILE('+r.title+')',...overrides});
  const tree=build();
  assert.match(tree,/Lecture[\s\S]+Week 3[\s\S]+Tutorial[\s\S]+Week 2/);
  assert.doesNotMatch(tree,/Lab|Week 8/);
  assert.equal((tree.match(/FILE\(Logic\)/g)||[]).length,2);
  assert.equal(build({query:'Logic'}),'FILE(Logic)');
  assert.doesNotMatch(build({filters:{week:'3'}}),/Tutorial|Week 2/);
  assert.deepEqual(Array.from(files.order('notes')),['folder','week']);
  const note=files.annotate([{id:'n',kind:'course',folder:'vocabulary',title:'New name'}])[0];
  assert.equal(note.title,'New name');
  assert.equal(window.StudyNavigation.matches(note,'original-handout'),true);
  assert.deepEqual(Array.from(note.sessions,s=>s.week),[2,3,3]);
  assert.deepEqual(Array.from(files.annotate([{id:'x',weeks:[9],title:'Manually included'}])[0].weeks),[9]);
});

test('clearing every group stays flat, uses natural file order and keeps review records independent',()=>{
  const {desk,window,entry}=fixture({'exam-directory-v1-test-lessons':'[]','exam-directory-v1-test-notes':'["folder","type","week"]'});
  desk.data.examId=entry.id;
  const files=window.ExamFiles;
  assert.equal(files.tree('lessons',[{title:'L10'},{title:'L2'}],{entry:r=>r.title}),'L2L10');
  const input=files.annotate([{kind:'course',folder:'course',weeks:[1],title:'C',type:'Lecture'},
    {kind:'review',folder:'review',weeks:[1,2,3],title:'P'}]);
  const html=files.tree('notes',input,{folders:[['course','Course'],['review','Review'],['other','New']],
    folder:(k,label,nested)=>'['+label+':'+nested+']',entry:r=>'FILE('+r.title+')'});
  assert.match(html,/Lecture[\s\S]+Week 1[\s\S]+FILE\(C\)[\s\S]+\[Review:FILE\(P\)\]\[New:\]/);
  assert.doesNotMatch(html,/Week [23]|未设置类型/);
  const stale=fixture({'exam-directory-v1-test-lessons':'["course","week"]'}).window.ExamFiles;
  assert.deepEqual(Array.from(stale.order('lessons')),['week']);
});

test('paper directory stays unified while direct record links still render',()=>{
  const {room,render}=fixture();
  const question={id:'q',prompt:'What is a vector?',type:'written',options:[],answer:[]};
  const paper={id:'p',title:'2025 Final',questions:[question],source:'Demo'};
  const a={id:'a',paper_title:paper.title,paper_id:'p',mode:'full',questions:[question],round:1,submitted_at:'2026-12-01'};
  room.R.data={drafts:[],attempts:[a,{...a,id:'single-retry',mode:'retry',paper_title:'A single retry'}],papers:[paper],materials:[{id:'f',kind:'past',filename:'Original.pdf'}],
    review:[{id:'q',title:'Vectors',status:'wrong',redos:0,number:1,last:'a',flagged:true,wrong_count:1,attempts:[{id:'a',correct:false}]}]};
  const views=['papers','history','mistakes'];
  for(const view of views){
    const html=render(view);
    const nav=html.match(/<aside class="paper-tree[\s\S]*?<\/aside>/)[0];
    assert.doesNotMatch(nav,/data-desk="(?:history|mistakes)"|答卷记录|错题复练/);
    assert.equal((nav.match(/aria-current="page"/g)||[]).length,Number(view==='papers'));
    assert.match(nav,/paper-state is-done[^>]*title="已做完"[^>]*aria-label="已做完"/);
    assert.doesNotMatch(nav,/>已做完</);
    assert.equal((nav.match(/data-room="selectPaper"/g)||[]).length,1);
    assert.doesNotMatch(html,/Original.pdf|bank-switch|practice-nav/);
    assert.equal(html.includes('历次答卷'),view==='papers');
    assert.equal(html.includes('重做错题'),view==='papers');
    assert.equal(html.includes('重做整卷'),view==='papers');
    assert.doesNotMatch(html,/practice-range|aria-label="复盘状态"/);
    assert.equal(html.includes('A single retry'),view==='history');
    assert.equal(html.includes('class="paper-history-row"'),view==='history');
    assert.equal(html.includes('class="mistake-row"'),view==='mistakes');
    assert.doesNotMatch(html,/total-count|review-index|paper-drop"|0 次重做/);
  }
});

test('agenda has a single combined meter per exam, including repeat assessments for one course',()=>{
  const {render,desk,entry}=fixture();
  entry.progress={percent:38};
  desk.data.data.exams.push({...entry,id:'second',title:'Quiz 2',progress:{percent:65}});
  const html=render('calendar',false);
  const [pane,sidebar]=html.split('<aside class="exam-sidebar"');
  assert.equal((pane.match(/role="progressbar"/g)||[]).length,2);
  assert.equal((sidebar.match(/role="progressbar"/g)||[]).length,2);
  assert.match(sidebar,/aria-valuenow="38"/);
  assert.match(sidebar,/aria-valuenow="65"/);
  assert.match(sidebar,/MAT101 Quiz 2/);
});
test('a note becomes the default destination of a finished lecture and a receipt can be undone',()=>{
  const {render,entry,S,window}=fixture();
  S.resources=[{kind:'originals',id:'source-a',unit_id:'a',title:'Lecture',tags:{course:entry.course,weeks:[1]},available:true}];
  entry.progress={weeks:[1],knowledge:{done:1,total:1,percent:100},lessons:[
    {id:'a',unit_id:'a',source:'source-a',weeks:[1],learned:true,reviewed:true,type:'Lecture',title:'Continuity',notes:[{id:'note-a-b'}],note:'note-a-b'}]};
  const html=render('materials');
  assert.equal((html.match(/class="lesson-item"/g)||[]).length,1);
  assert.match(html,/data-study="file" data-id="note-a-b"/);
  assert.match(html,/标为未复习/);
  assert.match(html,/查看原课件/);
  assert.match(html,/Lecture · 已学过/);
  assert.doesNotMatch(html,/data-filter="course"/);
  Object.assign(S,{view:'note',course:{id:'a'},note:{id:'b'}});
  const menu=window.StudyDesk.reviewMenuItems();
  assert.match(menu,/role="menuitem" data-study="source" data-id="source-a"[^>]*>.*查看原课件/);
  assert.match(menu,/role="menuitem" data-study="receipt" data-note="note-a-b"[^>]*>.*标为未复习/);
});
test('untimed practice shows question tools and handwritten answers count',()=>{
  const {room,render}=fixture();
  const q={id:'s',type:'written',format:'code',prompt:'Implement sum',options:[],language:'Python'};
  const draft={id:'d',index:0,mode:'subset',deadline_ms:null,answers:{},review:{s:{images:[{id:'i',filename:'a.png'}]}},
    paper:{id:'p',title:'Tutorial',questions:[q]}};
  room.R.draft=draft;room.R.data={exam_id:'first'};room.mount=()=>{};
  const html=render('mock');
  assert.match(html,/不限时/);assert.doesNotMatch(html,/role="timer"/);
  assert.match(html,/is-code/);assert.match(html,/添加手写答案/);assert.match(html,/已答 1 \/ 1/);
  assert.match(html,/data-part="prompt"/);
});

test('the chooser filters by source while the directory keys papers by ID',()=>{
  const {room,window,render}=fixture();
  room.R.data={drafts:[],attempts:[],review:[],materials:[],shelf:[],
    papers:['past','past','sample','sample','classroom','classroom','simulation','simulation'].map((category,i)=>({
      id:'p'+i,category,title:'同名卷',questions:[{id:'q'+i,type:'single',options:['A','B'],prompt:'question',answer:[1]}]}))};
  const blank=render('papers');
  assert.equal((blank.match(/class="source-choice"/g)||[]).length,5);
  assert.equal((blank.match(/<small>2 套/g)||[]).length,4);
  assert.doesNotMatch(blank,/selectPaper|data-room="manual"|data-room="generate"/);
  room.R.data.shelf=['p0','p3','p5','p2','p1','p4','p6','p7'];
  window.PaperDirectory.enter('p3');
  const full=render('papers');
  assert.equal((full.match(/data-room="selectPaper"/g)||[]).length,8);
  assert.equal((full.match(/data-room="addPaper"/g)||[]).length,1);
  assert.match(full,/data-room="selectPaper" data-id="p3"[^>]+aria-current="page"/);
  assert.match(full,/data-room="quick"[^>]*>[^]*?开始作答<\/button>/);
  assert.match(full,/data-room="start"[^>]*>[^]*?限时<\/button>/);
  assert.match(full,/paper-state is-new/);
  for(const [has_attempt,state] of [[false,'started'],[true,'redo']]){
    room.R.data.drafts=[{id:'d',paper_id:'p3',paper:room.R.data.papers[3],index:0,has_attempt}];
    const resume=render('papers');
    assert.match(resume,new RegExp('paper-state is-'+state));
    assert.match(resume,/继续作答/);
    assert.match(resume,/第 1 题 · 共 1 题/);
    assert.doesNotMatch(resume,/开始作答|重做整卷/);
  }
  room.R.data.drafts=[];
  assert.doesNotMatch(full,/bank-switch|练习题库|正确答案/);
  assert.equal(window.PaperDirectory.group({title:'2024 Sample Paper',category:'past'}),'sample');
  assert.equal(window.PaperDirectory.group({title:'2024 Sample Paper',category:'past',origin:'manual'}),'past');
  room.R.data.shelf=[];
  room.R.data.attempts=[{paper_id:'p3',id:'a'}];
  const archived=render('papers');
  assert.match(archived,/data-room="compileMistakes"[^>]*>错题组卷/);
  assert.doesNotMatch(archived,/empty-history|data-desk="(?:history|mistakes)"/);
  assert.doesNotMatch(archived,/data-room="selectPaper"/);
});

test('choice review marks the actual options only and keeps the explanation',()=>{
  const {room,render}=fixture();
  const q={id:'q',type:'multiple',options:['Alpha','Beta','Gamma'],prompt:'Choose',answer:[1,2],response:[0,2],correct:false,explanation:'Reasoning'};
  const a={id:'a',paper_title:'Final',paper_id:'p',mode:'full',questions:[q],round:1,submitted_at:'2026-12-16'};
  room.R.qid='q';room.R.attempt=a;room.mount=()=>{};
  room.R.data={drafts:[],attempts:[a],review:[{id:'q',number:1,attempts:[{id:'a',correct:false}],
    last:'a',status:'wrong',full_rounds:1,redos:0,independent:0,events:[]}]};
  const html=render('review');
  assert.equal((html.match(/我的选择/g)||[]).length,2);
  assert.equal((html.match(/正确选项/g)||[]).length,2);
  assert.match(html,/Reasoning/);
  assert.doesNotMatch(html,/本次作答|参考答案/);
  assert.match(html,/id="review-reference"[^>]*hidden/);
  q.response=[];
  assert.match(render('review'),/未作答/);
});

test('desktop settings excludes profile and templates, remembers connected cloud AI without redetecting, and filters out ollama',async()=>{
  let aiCalls=0;
  const storage={};
  const page={hidden:true,innerHTML:'',replaceChildren(){this.innerHTML='';}};
  const content={innerHTML:''};
  const modal={open:false,dataset:{}};
  const win={addEventListener(){},
    StudySchool:{settings:async()=>{},leave(){}},ExamRoom:{active:()=>false},
    StudyDesktop:{data:{pending:false},updateStatus(){}}};
  let click;
  const doc={title:'AI 学',activeElement:{isConnected:false,focus(){}},addEventListener(_event,handler){click=handler;},
    querySelector:s=>s==='#desktop-settings'?page:s==='#settings-content'?content:s==='#school-dialog'?{open:false}:null,
    querySelectorAll:()=>[]};
  const S={busy:false,threadBusy:false,settings:{connected:true,agent:'codex',model:'Codex CLI'}};
  const ctx=vm.createContext({window:win,document:doc,S,
    localStorage:{getItem:k=>storage[k]??null,setItem:(k,v)=>{storage[k]=v;}},
    modal,aiBusy:false,accountAI:null,
    $:doc.querySelector,$$:doc.querySelectorAll,icon:n=>`[${n}]`,esc:s=>String(s),icons(){},toast(){},
    api:async path=>{
      if(path==='/api/ai'){
        aiCalls++;
        return {agent:'codex',model:'Codex CLI',connected:true,agents:[
          {id:'codex',name:'Codex CLI',installed:true,logged_in:true},
          {id:'claude',name:'Claude Code',installed:false,logged_in:false},
          {id:'ollama',name:'Ollama',installed:true,running:true,models:['qwen2.5'],logged_in:true}
        ]};
      }
      return {};
    },
    accountAIHome:()=>`<div>${(ctx.accountAI?.agents||[]).map(a=>a.id).join(',')}</div>`});
  vm.runInContext(file('desktop-settings.js'),ctx);
  await win.DesktopSettings.open('profile');
  assert.equal(win.DesktopSettings.tab(),'');
  await win.DesktopSettings.open('templates');
  assert.equal(win.DesktopSettings.tab(),'');

  // Already connected cloud AI renders immediately without calling /api/ai
  await win.DesktopSettings.open('ai');
  assert.equal(win.DesktopSettings.tab(),'ai');
  assert.equal(aiCalls,0);
  assert.doesNotMatch(page.innerHTML,/个人资料|data-preference="profile"|讲法与笔记模板|data-preference="templates"|正在检测/);
  assert.match(page.innerHTML,/data-preference="ai"[\s\S]*data-preference="school"/);
  assert.match(content.innerHTML,/Codex CLI · 已连接/);
  assert.doesNotMatch(content.innerHTML,/Claude Code|使用 API Key/);
  assert.doesNotMatch(content.innerHTML,/ollama/);

  // Explicit refresh calls /api/ai, filters out ollama, and caches the cloud-only list
  await win.DesktopSettings.open('ai',{refresh:true});
  assert.equal(aiCalls,1);
  assert.doesNotMatch(content.innerHTML,/ollama/);
  assert.equal(ctx.accountAI.agents.some(a=>a.id==='ollama'),false);

  const press=(preference,id)=>click({target:{closest:()=>({dataset:{preference,id}})},preventDefault(){}});
  press('ai-switch');
  assert.match(content.innerHTML,/Claude Code/);
  assert.match(content.innerHTML,/使用 API Key…/);
  assert.doesNotMatch(content.innerHTML,/npm install/);
  press('ai-guide','claude');
  assert.match(content.innerHTML,/npm install -g @anthropic-ai\/claude-code/);
  assert.equal(aiCalls,1);

  // Reopening AI settings uses cached cloud AI and does not re-detect
  win.DesktopSettings.hide(true);
  assert.equal(win.DesktopSettings.tab(),'');
  await win.DesktopSettings.open('ai');
  assert.equal(aiCalls,1);
  assert.doesNotMatch(content.innerHTML,/ollama/);

  win.DesktopSettings.hide(true);
  S.settings={agent:null,connected:false};
  await win.DesktopSettings.open('ai');
  assert.match(content.innerHTML,/未连接/);
  assert.match(content.innerHTML,/GitHub Copilot CLI/);
  assert.equal(aiCalls,1);
});

test('malformed location hash falls back to calendar instead of aborting boot',async()=>{
  const root={innerHTML:''};
  let replaced='';
  const window={addEventListener(){},location:{hash:'#/%E0%A4%A'},
    history:{replaceState(_s,_t,u){replaced=u;}}};
  const document={querySelector:()=>null,addEventListener(){},title:''};
  const S={view:'calendar',resources:[],courses:[],settings:{},user:{id:'test'}};
  const ctx=vm.createContext({window,document,S,location:window.location,history:window.history,
    localStorage:{getItem:()=>null,setItem(){}},performance,structuredClone,clearTimeout,clearInterval,setInterval:()=>0,
    selectionAnchor:null,noteEditor:null,$:(s)=>s==='#app'?root:null,
    icons(){},render(){},toast(){},StudyMarkdown:{mount(){}},md:v=>String(v),api:async()=>({exams:[],resources:[],etag:'e',agents:[]})});
  vm.runInContext(file('app.js').match(/^const esc = .*$/m)[0]+'\n'+file('app.js').match(/^const icon = .*$/m)[0],ctx);
  for(const path of ['desktop.js','exam-calendar.js','exam-preparation.js','classified-navigation.js','exam-files.js','study-desk.js',
    'exam-room.js','paper-directory.js','practice-answer.js','exam-attempt.js','exam-library.js','exam-review.js'])vm.runInContext(file(path),ctx);
  window.StudyUnits={previewText:()=>false};
  await window.StudyDesktop.init();
  assert.equal(S.view,'calendar');
  assert.equal(replaced,'#/');
});

test('modalContent escapes heading text while preserving plain aria-label',()=>{
  const attrs={};
  const modal={open:true,innerHTML:'',classList:{remove(){},toggle(){}},setAttribute(k,v){attrs[k]=v;},showModal(){}};
  const ctx=vm.createContext({modal,icons(){},StudyMarkdown:{mount(){}}});
  vm.runInContext(file('app.js').match(/^const esc = .*$/m)[0]+'\n'+file('app.js').match(/^const icon = .*$/m)[0]+'\n'+file('app.js').match(/^function modalContent.*$/m)[0],ctx);
  vm.runInContext(`modalContent('C & C++ <1>','<p>ok</p>')`,ctx);
  assert.equal(attrs['aria-label'],'C & C++ <1>');
  assert.match(modal.innerHTML,/<h2>C &amp; C\+\+ &lt;1&gt;<\/h2>/);
});

test('StudyTemplates.openModal opens templates in modal and refreshes StudyDesk kind picker on close',async()=>{
  let openedTitle='',openedHtml='',pickerRefreshed=0;
  const listeners={};
  const modal={open:false,addEventListener(name,fn){listeners[name]=fn;}};
  const window={addEventListener(){},StudyDesk:{updateKindPicker(){pickerRefreshed++;}},StudyDesktop:{data:{pending:false}}};
  const document={addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],getElementById:()=>null};
  const S={view:'materials',user:{id:'u1'},busy:false,threadBusy:false};
  const ctx=vm.createContext({
    window,document,S,modal,notePage:()=>'',header:()=>'',statusPanel:()=>'',canLeave:()=>true,
    icons(){},render(){},toast(){},icon:n=>`[${n}]`,
    modalContent(t,b){openedTitle=t;openedHtml=b;modal.open=true;},
    api:async path=>path==='/api/templates'
      ?{etag:'t1',templates:[{id:'concepts',name:'知识点总结',learning_prompt:'L',notes_prompt:'N'}]}
      :{etag:'s1',templates_etag:'t1',timetable_etag:'tt1',class_type_defaults:{Lecture:'concepts'},note_types:[{id:'concepts',name:'知识点总结'}],timetable_class_types:['Lecture']}
  });
  vm.runInContext(file('learning-templates.js'),ctx);
  window.StudyTemplates.install();
  const ok=await window.StudyTemplates.openModal();
  assert.equal(ok,true);
  assert.equal(openedTitle,'讲法与笔记模板');
  assert.match(openedHtml,/id="template-modal"/);
  assert.match(openedHtml,/编辑模板/);
  assert.match(openedHtml,/课堂默认讲法/);
  assert.equal(pickerRefreshed,1);
  modal.open=false;
  listeners.close();
  assert.equal(pickerRefreshed,2);
});

test('desktop AI lists six cloud CLIs and connects with an editable API model preset',async()=>{
  const events={};
  const cache={};
  const page={hidden:true,innerHTML:''};
  const content={innerHTML:''};
  const agents=[
    {id:'gemini',name:'Gemini CLI',installed:true},
    {id:'qwen',name:'Qwen Code',installed:false},
    {id:'kimi',name:'Kimi CLI',installed:false},
    {id:'ollama',name:'Ollama',installed:true}
  ];
  const S={settings:{}};
  const doc={
    querySelector:s=>({'#desktop-settings':page,'#settings-content':content,'#school-dialog':{open:false}})[s]||null,
    addEventListener:(name,fn)=>{events[name]=fn;}
  };
  const win={ExamRoom:{active:()=>false},StudyDesktop:{data:{},updateStatus(){}}};
  const ctx=vm.createContext({
    window:win,document:doc,S,modal:{open:false,dataset:{}},aiBusy:false,accountAI:null,
    $:doc.querySelector,$$:()=>[],icon:n=>n,esc:String,icons(){},
    localStorage:{setItem:(k,v)=>{cache[k]=v;},getItem:()=>null},
    aiOperation:async(_label,callback)=>callback(),
    updateAIState:async result=>{ctx.accountAI=result;S.settings=result;},
    api:async(path,data)=>{
      if(path==='/api/ai')return {agent:null,connected:false,agents};
      assert.equal(path,'/api/ai/connect');
      assert.deepEqual(JSON.parse(JSON.stringify(data)),{
        agent:'api',preset:'deepseek',base_url:'https://api.deepseek.com/v1',
        model:'deepseek-chat',api_key:'test-only-credential'
      });
      return {agent:'api',preset:'deepseek',model:'deepseek-chat',connected:true,has_key:true,agents};
    }
  });
  vm.runInContext(file('desktop-settings.js'),ctx);
  await win.DesktopSettings.open('ai',{refresh:true});
  for(const name of ['Codex CLI','Claude Code','GitHub Copilot CLI','Gemini CLI','Qwen Code','Kimi CLI']){
    assert.ok(content.innerHTML.includes(name));
  }
  for(const name of ['DeepSeek','豆包','通义千问','Kimi','智谱 GLM','自定义']){
    assert.ok(content.innerHTML.includes('>'+name+'</option>'));
  }
  assert.doesNotMatch(content.innerHTML,/Ollama|暂未开放|npm install|uv tool install/);
  assert.match(content.innerHTML,/data-method="connect" data-id="gemini">验证并使用/);
  events.click({target:{closest:()=>({dataset:{preference:'ai-guide',id:'kimi'}})},preventDefault(){}});
  assert.equal((content.innerHTML.match(/class="ai-command"/g)||[]).length,1);
  assert.match(content.innerHTML,/uv tool install --python 3.13 kimi-cli/);

  const key={value:''};
  const form={id:'ai-key-form',elements:{base_url:{},model:{},'ai-key-input':key}};
  const select={form,name:'preset',value:'glm'};
  form.elements.preset=select;
  events.change({target:select});
  assert.equal(form.elements.base_url.value,'https://open.bigmodel.cn/api/paas/v4');
  assert.equal(form.elements.model.value,'glm-4-flash');
  assert.equal(form.elements.base_url.readOnly,true);
  select.value='custom';
  events.change({target:select});
  assert.equal(form.elements.base_url.value,'');
  assert.equal(form.elements.base_url.readOnly,false);
  assert.equal(form.elements.model.value,'');
  select.value='deepseek';
  events.change({target:select});
  key.value='test-only-credential';
  await events.submit({target:form,preventDefault(){}});
  assert.equal(key.value,'');
  assert.match(content.innerHTML,/DeepSeek · 已连接/);
  assert.match(content.innerHTML,/data-action="agent-disconnect">断开/);
  assert.doesNotMatch(content.innerHTML,/test-only-credential|使用 API Key/);
  assert.doesNotMatch(JSON.stringify(cache),/test-only-credential|deepseek-chat/);
});
