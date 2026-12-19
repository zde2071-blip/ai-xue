const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const file = name=>fs.readFileSync(require.resolve('../web/'+name),'utf8');
const examCalendar = require('../web/legacy/semester-calendar.js');
const waitForClick = ()=>new Promise(resolve=>setImmediate(resolve));
const questions = ['single','multiple','blank','written'].map((type,i)=>({
  type,id:'q'+i,prompt:'Prompt '+i+' <script>unsafe</script>',options:i<2?['A','B','C']:[]
}));
async function workspace() {
  const paper={id:'p',version:'v2',title:'Paper <one>',questions};
  const exam={id:'e',course:'ads 102',title:'Final <term>',date:'2026-09-14',date_end:'2026-09-27',semester:'2026-1'};
  const calendar={sources:[{id:'school'},{kind:'exam',semester:exam.semester,assessments:[exam]}],
    calendar:[{source_id:'school',kind:'teaching',week:1,start:exam.date,end:'2026-09-20'}]};
  const ws={notes:[],materials:[{id:'m',filename:'A "<slides>".pdf'}],mock_papers:[paper],attempts:[]};
  const result={etag:'v1',exams:[exam],calendar,semesters:examCalendar.periods(calendar),workspaces:{e:ws}};
  const calls=[],messages=[],storage=new Map(),events=new Map();
  const modal={addEventListener(){},close(){},html:''};
  const picker={querySelectorAll:()=>[],querySelector:()=>null};
  const document={
    addEventListener(type,fn){if(!events.has(type))events.set(type,[]);events.get(type).push(fn);},
    querySelector:s=>s==='#modal'?modal:s==='.prep-note-picker'?picker:null
  };
  const window={StudySchedule:{manager:()=>null},AcademicCalendar:{today:()=>exam.date},
    ExamCalendar:examCalendar,addEventListener(){}};
  const h={calls,storage,messages,modal,html:'',reject:false};
  const ctx=vm.createContext({document,window,queueMicrotask,requestAnimationFrame(){},setInterval(){},
    CSS:{escape:s=>s},crypto:{randomUUID:()=>'attempt-1'},icons(){},toast:text=>messages.push(text),
    modalContent:(title,body)=>{modal.html=body;},render:()=>{h.html=window.ExamPreparation.markup();},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    S:{courses:[],resources:[
      {id:'a',kind:'notes',title:'Notes <one>',tags:{course:'ADS102 Math',weeks:[3]}},
      {id:'b',kind:'notes',title:'Second note',tags:{course:'ADS 102',weeks:[3]}},
      {id:'other',kind:'notes',title:'Other course',tags:{course:'CHE101'}},
      {id:'missing',kind:'notes',title:'Missing note',available:false,tags:{course:'ADS102'}}
    ]},
    async api(path,data){
      if(path==='/api/preparation')return structuredClone(result);
      assert.equal(path,'/api/preparation/workspace');
      calls.push(structuredClone(data));
      if(h.reject)throw Error('offline');
      if(data.action==='notes')ws.notes=data.notes;
      else if(data.action==='attempt')ws.attempts.push({id:data.attempt_id,paper_id:paper.id,paper_title:paper.title,
        review:data.review,questions:questions.map(q=>({...q,response:data.answers[q.id]}))});
      else assert.fail(data.action);
      return structuredClone(result);
    }
  });
  // Exercise the preparation renderer's Markdown boundary with an identifiable safe result.
  vm.runInContext(file('app.js').match(/^const esc = .*$/m)[0]+
    '\nconst icon=()=>"";const md=text=>"<p>"+esc(text)+"</p>";',ctx);
  vm.runInContext(file('exam-preparation.js'),ctx);
  vm.runInContext(file('legacy/preparation.js'),ctx);
  h.fire=async(type,target)=>{
    const event={target,preventDefault(){},stopImmediatePropagation(){this.stopped=true;}};
    for(const fn of events.get(type)){await fn(event);if(event.stopped)break;}
  };
  h.click=async(prep,fields={})=>{
    const button={dataset:{prep,...fields},closest:s=>s==='[data-prep]'?button:null,setAttribute(){}};
    await h.fire('click',button);
    await waitForClick();
  };
  h.input=(dataset,value,type='text',checked=true)=>h.fire('input',{dataset,value,type,checked});
  h.choose=(dataset,checked)=>h.fire('change',{dataset,checked,hasAttribute:()=>false,matches:()=>true});
  h.start=async()=>{await h.click('tab',{tab:'mock'});await h.click('start-paper',{id:'p'});};
  await window.ExamPreparation.enter();
  return h;
}

test('semester calendar and exam workspace render the same date range and escaped exam name',async()=>{
  const h=await workspace();
  assert.match(h.html,/exam-agenda/);
  assert.match(h.html,/Final &lt;term&gt;/);
  assert.match(h.html,/具体日期待确认/);
  assert.doesNotMatch(h.html,/还有 \d+ 天/);
  await h.click('display',{view:'calendar'});
  assert.match(h.html,/rowspan="2"/);
  assert.match(h.html,/data-exam-id="e"><strong>Final &lt;term&gt;/);
  await h.click('open-exam',{examId:'e'});
  assert.match(h.html,/<h1>ADS102 · Final &lt;term&gt;<\/h1>/);
  assert.match(h.html,/A &quot;&lt;slides&gt;&quot;\.pdf/);
  await h.click('tab',{tab:'exam'});
  assert.match(h.html,/2026-09-14 至 2026-09-27/);
  await h.click('back');
  assert.match(h.html,/prep-overview/);
});

test('picker groups equivalent course codes but commits only explicitly selected notes',async()=>{
  const h=await workspace();
  await h.click('open-exam',{examId:'e'});
  assert.doesNotMatch(h.html,/Notes &lt;one&gt;|Second note/);
  await h.click('choose-notes');
  assert.match(h.modal.html,/Notes &lt;one&gt;/);
  assert.match(h.modal.html,/Second note/);
  assert.doesNotMatch(h.modal.html,/Other course|Missing note/);
  await h.choose({prepWeek:'3'},true);
  await h.click('cancel');
  assert.deepEqual(h.calls,[]);
  await h.click('choose-notes');
  await h.choose({prepWeek:'3'},true);
  await h.choose({prepNote:'a'},false);
  await h.click('save-notes');
  assert.deepEqual(h.calls,[{exam_id:'e',etag:'v1',action:'notes',notes:['b']}]);
  assert.match(h.html,/Second note/);
  assert.doesNotMatch(h.html,/Notes &lt;one&gt;/);
});

test('one question per page, restored answers, notes and stars survive navigation, retry and grading',async()=>{
  const h=await workspace();
  await h.click('open-exam',{examId:'e'});
  await h.start();
  assert.match(h.html,/Prompt 0 &lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.doesNotMatch(h.html,/Prompt 1|<script>/);
  await h.input({question:'q0'},'2','radio');
  await h.input({question:'q0'},'1','radio');
  await h.input({prepThinking:'q0'},'</textarea><unsafe>');
  await h.click('star-question',{id:'q0'});
  await h.click('question',{index:'1'});
  for(const [value,checked] of [['0',true],['1',true],['2',true],['1',false]])
    await h.input({question:'q1'},value,'checkbox',checked);
  await h.click('question',{index:'0'});
  assert.match(h.html,/value="1" checked/);
  assert.match(h.html,/aria-pressed="true"/);
  assert.match(h.html,/&lt;\/textarea&gt;&lt;unsafe&gt;/);
  await h.click('question',{index:'2'});
  await h.input({question:'q2'},'42');
  await h.click('question',{index:'3'});
  await h.input({question:'q3'},'written answer');
  await h.click('paper-list');
  assert.match(h.html,/继续作答/);
  await h.click('start-paper',{id:'p'});
  assert.match(h.html,/Prompt 3/);
  assert.match(h.html,/written answer<\/textarea>/);
  assert.match(h.html,/已答 4 \/ 4/);
  h.reject=true;
  await h.fire('submit',{id:'prep-quiz'});
  assert.equal(h.storage.size,1);
  assert.deepEqual(h.messages,['offline']);
  h.reject=false;
  await h.fire('submit',{id:'prep-quiz'});
  const expected={exam_id:'e',etag:'v1',action:'attempt',paper_id:'p',paper_version:'v2',attempt_id:'attempt-1',
    answers:{q0:[1],q1:[0,2],q2:'42',q3:'written answer'},review:{q0:{note:'</textarea><unsafe>',starred:true}}};
  assert.deepEqual(h.calls,[expected,expected]);
  assert.equal(h.storage.size,0);
  assert.match(h.html,/我的答案/);
  assert.match(h.html,/&lt;\/textarea&gt;&lt;unsafe&gt;/);
  await h.click('question',{index:'3'});
  await h.click('filter-stars');
  assert.match(h.html,/Prompt 0/);
  assert.doesNotMatch(h.html,/data-question-number="q[123]"|<unsafe>/);
});
