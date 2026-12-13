const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),{readFileSync}=require('node:fs'),{join}=require('node:path');
function setup(){const context=vm.createContext({document:{querySelector:()=>({addEventListener(){}}),addEventListener(){}},window:{addEventListener(){}},URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){}},localStorage:{getItem:()=>null,setItem(){}},requestAnimationFrame:fn=>fn()});for(const name of ['unit-workspace.js','app.js'])vm.runInContext(readFileSync(join(__dirname,'../web',name),'utf8').replace(/\ninit\(\);\s*$/,''),context);vm.runInContext(`render=()=>{};resetScroll=()=>{};closeDrawer=()=>{};modal.close=()=>{};S.settings.connected=true;readUpload=async()=> 'file-data';`,context);return context;}
test('file import enters the learning screen before the AI request finishes, and errors allow retry',async()=>{const c=setup();vm.runInContext(`var rejectImport;api=()=>new Promise((resolve,reject)=>{rejectImport=reject;});var pending=window.StudyUnits.importFile({name:'课件.pdf',size:100});`,c);assert.equal(vm.runInContext('S.view',c),'overview');assert.equal(vm.runInContext('S.importPending',c),true);assert.equal(vm.runInContext('S.course.source_name',c),'课件.pdf');await Promise.resolve();vm.runInContext(`rejectImport(new Error('暂时连接失败'))`,c);await vm.runInContext('pending',c);assert.equal(vm.runInContext('S.busy',c),false);assert.equal(vm.runInContext('S.importPending',c),false);assert.match(vm.runInContext('learn()',c),/重试|暂时连接失败/);});
test('study composer cannot advance progress and progress pane has the only continue control',()=>{const c=setup();vm.runInContext(`S.course={id:'u',title:'课件',source_name:'课件.pdf',status:'learning',active:'a',blocks:[{id:'a',title:'第一题'},{id:'b',title:'第二题'}],completed:[],session_blocks:['a']};S.courses=[S.course];S.view='learn';`,c);const composer=vm.runInContext('composer()',c),right=vm.runInContext('statusPanel()',c),header=vm.runInContext('header()',c);assert.doesNotMatch(composer,/data-action="(?:start|complete|continue-study|resume-study)"/);assert.match(right,/data-action="complete"/);assert.doesNotMatch(right,/调整分块|学习方式|data-action="block"/);assert.doesNotMatch(header,/data-action="unit-(?:source|notes|questions)"/);});

test('viewing a previous lesson or changing the narrow-screen pane never confirms progress',()=>{
 const ctx=setup();
 const tabs=['source','chat','progress'].map(pane=>({dataset:{pane},setAttribute(_,value){this.selected=value;}}));
 const view={dataset:{},querySelectorAll:()=>tabs};
 ctx.document.querySelector=s=>s==='.workspace.has-status'?view:null;
 vm.runInContext(`S.view='learn';S.course={id:'c',status:'learning',active:'second',blocks:[
   {id:'first',title:'定义'},{id:'second',title:'例子'},{id:'third',title:'练习'}
  ],completed:['first'],session_blocks:['first','second']};
  S.conversation=[{kind:'lesson',block_id:'first'},{kind:'lesson',block_id:'second'}];
  S.studyDraft='还有一个问题';showStudyPane('progress')`,ctx);
 assert.equal(view.dataset.pane,'progress');
 assert.deepEqual(tabs.map(t=>t.selected),['false','false','true']);
 const panel=vm.runInContext('statusPanel()',ctx);
 assert.equal((panel.match(/data-action="locate-lesson"/g)||[]).length,2);
 assert.doesNotMatch(panel,/data-id="third"/);
 vm.runInContext("showStudyPane('invalid');showStudyPane('source');showStudyPane('chat')",ctx);
 assert.equal(view.dataset.pane,'chat');
 assert.equal(vm.runInContext('S.course.active',ctx),'second');
 assert.equal(vm.runInContext('S.course.completed.join()',ctx),'first');
 assert.equal(vm.runInContext('S.studyDraft',ctx),'还有一个问题');
 assert.equal(vm.runInContext("studyIntent('下一步')",ctx),'question');
});
