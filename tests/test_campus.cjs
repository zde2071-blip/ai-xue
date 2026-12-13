const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../extensions/ai-xue-campus/timetable.js'),'utf8');
const parser=vm.runInNewContext(source+';campusTimetable',{getComputedStyle:()=>({visibility:'visible'})});
const element=innerText=>({innerText,closest:()=>null,querySelector:()=>null,getClientRects:()=>[{}]});
function read(text,login=false){
 const doc={querySelector:()=>login,querySelectorAll:q=>q==='table'?[]:[element(text)]};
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
