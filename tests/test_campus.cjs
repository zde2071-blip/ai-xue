const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../extensions/ai-xue-campus/timetable.js'),'utf8');
const parser=vm.runInNewContext(source+';campusTimetable',{getComputedStyle:()=>({visibility:'visible'})});
const element=innerText=>({innerText,closest:()=>null,querySelector:()=>null,getClientRects:()=>[{}]});
function read(text,login=false){
 const doc={body:{},querySelector:q=>login&&q==='input[type=password]',querySelectorAll:q=>q.startsWith('.timetable')?[element(text)]:[]};
 return JSON.parse(JSON.stringify(parser.read(doc)));
}
test('e-Bridge only returns structured classes from visible schedules',()=>{
 const card='ABC101\nLecture\nMonday 09:00–10:00\nWeeks 1-3, 5\nRoom: AB123';
 assert.deepEqual(read(card),[{code:'ABC101',kind:'Lecture',weekday:1,start:'09:00',end:'10:00',weeks:[1,2,3,5]}]);
 assert.deepEqual(read(card,true),[]);
 for(const extra of [' Exam',' student ID',' second@school.edu',' ABC102',' 15:00-16:00'])
  assert.deepEqual(read(card+extra),[]);
 assert.deepEqual(read(card.replace('1-3, 5','1-14')),[]);
});

test('campus room codes, staff lines and group labels are excluded from class metadata',()=>{
 const card='ABC101TC-\nComp.Lab-D1/3\nExample Staff\nSIP-EB300\nWeek: 2, 4, 6, 8,\n10, 12\n11:00 – 12:50\nTHU';
 assert.deepEqual(read(card),[{code:'ABC101TC',kind:'Lab',weekday:4,start:'11:00',end:'12:50',weeks:[2,4,6,8,10,12]}]);
 assert.deepEqual(read(card.replace('10, 12','10, 14')),[]);
 assert.deepEqual(read(card.replace('10, 12','10, ')),[]);
});
test('a timetable from a different term or an examination page is not accepted',()=>{
 const doc=label=>({querySelectorAll:()=>[element(label)]});
 assert.equal(parser.mismatched(doc('My Timetable 2026/27 Semester 1'),'2026-1'),false);
 for(const heading of ['My timetable 2025/26','My Timetable 2026/27 Semester 2','第二学期课表','Examination Timetable']){
  assert.ok(parser.mismatched(doc(heading),'2026-1'));
 }
});
test('two activities within the same wide weekday column map to that day only',()=>{
 const cell=(text,x,width,y)=>({...element(text),getBoundingClientRect:()=>({left:x,right:x+width,top:y})});
 const row=cells=>({...element(cells.map(c=>c.innerText).join(' ')),cells});
 const header=row([cell('Time',0,80,0),cell('WED',80,100,0),cell('THU',180,200,0),cell('FRI',380,100,0)]);
 const classes=row([cell('09:00',0,80,30),cell('ADS102\nLab\nWeek: 2, 4\n09:00-10:50',182,96,30),
  cell('ADS102\nTutorial\nWeek: 1, 3\n09:00-10:50',282,96,30)]);
 const table={...element(''),rows:[header,classes]};
 const doc={body:{},querySelector:()=>null,querySelectorAll:selector=>selector==='table'?[table]:[]};
 const rows=JSON.parse(JSON.stringify(parser.read(doc,'2026-1')));
 assert.deepEqual(rows.map(r=>[r.kind,r.weekday,r.weeks]),[['Lab',4,[2,4]],['Tutorial',4,[1,3]]]);
});

test('courses group visible recurring and dated lessons and never turn exams into classes',()=>{
 const doc={
  timetable:[
   {course:'ABC101TC',source_id:'s',weekday:4,time:'10:00–11:00',class_type:'Lecture',weeks:[1,2]},
   {course:'OLD112',source_id:'hidden',weekday:3,time:'11:00–12:00'}
  ],
  events:[
   {kind:'lesson',source_id:'s',date:'2026-09-09',start:'08:00',end:'09:00',title:'ABC 101TC'},
   {kind:'exam',source_id:'s',date:'2026-12-04',title:'EXAM114'},
   {kind:'other',date:'2026-09-30',title:'PRIVATE'}
  ],
  sources:[{id:'s',semester:'2026-1',kind:'timetable',course_titles:{ABC101TC:'<Algebra>'}},
           {id:'hidden',kind:'timetable',visible:false}]
 };
 const snapshot=structuredClone(doc);
 const window={AcademicCalendar:require('../web/academic-calendar.js'),StudySchedule:{manager:()=>doc},
  ExamCalendar:require('../web/legacy/semester-calendar.js')};
 const inert={addEventListener(){}};
 const ctx=vm.createContext({window,AcademicReferences:require('../web/academic-references.js'),
  document:{...inert,getElementById:()=>inert},icon:()=>''});
 const file=name=>fs.readFileSync(require.resolve('../web/'+name),'utf8');
 vm.runInContext(file('app.js').match(/^const esc = .*$/m)[0]+'\n'+file('campus.js'),ctx);
 const page=window.Campus.courses();
 assert.match(page,/ABC101TC/);
 assert.match(page,/&lt;Algebra&gt;/);
 assert.match(page,/2026-09-09 · 08:00–09:00/);
 assert.match(page,/Lecture · 周四/);
 assert.equal((page.match(/class="campus-course"/g)||[]).length,1);
 assert.doesNotMatch(page,/OLD112|EXAM114|PRIVATE|<Algebra>/);
 assert.deepEqual(doc,snapshot);
});
