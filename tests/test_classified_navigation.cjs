const test=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'),{join}=require('node:path'),vm=require('node:vm');
const root=process.env.STUDY_PROJECT||join(__dirname,'..');
const {entriesFor,classify,toggleOrder,moveOrder,matches,scopeKey,visibleTags,compareRows}=require(join(root,'web/classified-navigation.js'));
const courses=[{id:'l',title:'关系',status:'learning',completed:[],blocks:[{}],tags:{course:'ADS102',weeks:[2,3],class_type:'Lecture',custom:['重点']}},{id:'t',title:'题目',status:'completed',completed:[1],blocks:[{}],tags:{course:'ADS102',weeks:[3],class_type:'Tutorial',custom:[]}}];
const resources=[{id:'source-l',course_id:'l',kind:'originals',title:'关系课件',available:true},{id:'note-l-n1',note_id:'n1',course_id:'l',kind:'notes',title:'关系笔记',available:true},{id:'source-t',course_id:'t',kind:'exercises',title:'概率习题',available:true},{id:'note-t-n2',note_id:'n2',course_id:'t',kind:'notes',title:'题解笔记',available:true}];
test('learning contains originals and exercises, review contains notes with the same course tags',()=>{const a=entriesFor('learning',courses,resources),b=entriesFor('review',courses,resources);assert.equal(a.length,2);assert.equal(b.length,2);assert.deepEqual(a.map(x=>x.unit_id),['l','t']);assert.deepEqual(b.map(x=>x.course),['ADS102','ADS102']);assert.equal(b[0].weeks[0],2);});
test('several imported materials share one course classification rather than becoming several courses',()=>{const tree=classify(entriesFor('learning',courses,resources),['course']);assert.equal(tree.columns[0].options.length,1);assert.equal(tree.rows.length,2);});
test('all enabled levels automatically select their first valid group on entry',()=>{const tree=classify(entriesFor('learning',courses,resources),['course','week','type']);assert.deepEqual(tree.path,['ADS102','2','Lecture']);assert.equal(tree.rows.length,1);});
test('changing the selected week preserves the valid course and recomputes subsequent columns',()=>{const tree=classify(entriesFor('learning',courses,resources),['course','week','type'],['ADS102','3','Tutorial']);assert.deepEqual(tree.path,['ADS102','3','Tutorial']);assert.equal(tree.rows[0].id,'source-t');});
test('course can be removed or placed after classroom type',()=>{let order=toggleOrder(['course','week'],'course');assert.deepEqual(order,['week']);order=toggleOrder(toggleOrder(order,'week'),'type');order=toggleOrder(order,'course');order=moveOrder(order,'type','course');assert.deepEqual(order,['type','course']);const tree=classify(entriesFor('learning',courses,resources),order,['Tutorial']);assert.equal(tree.rows[0].id,'source-t');});
test('cross-week materials appear in either week without duplicate rows',()=>{const rows=entriesFor('learning',courses,resources);assert.equal(classify(rows,['week'],['2']).rows.length,1);assert.equal(classify(rows,['week'],['3']).rows.length,2);assert.equal(classify(rows,[]).rows.length,2);});
test('unassigned course or week remains visible without inventing metadata',()=>{const row=entriesFor('learning',[{id:'x',tags:{course:'',weeks:[],class_type:''}}],[{id:'source-x',course_id:'x',course_title:'not-a-course',title:'未归档',kind:'originals'}])[0];const tree=classify([row],['course','week']);assert.equal(tree.columns[0].options[0].label,'未设置课程');assert.equal(tree.columns[1].options[0].label,'未分周');assert.equal(scopeKey(row.academic),'unassigned');});
test('starting an existing standalone material does not display two copies',()=>{const rows=entriesFor('learning',[{id:'new',origin_material_id:'old',tags:{course:'A',weeks:[]}}],[{id:'old',kind:'originals'},{id:'source-new',course_id:'new',kind:'originals'}]);assert.equal(rows.length,1);assert.equal(rows[0].id,'source-new');});
test('search includes course and week while ignoring retired custom tags',()=>{const row=entriesFor('review',courses,resources)[0];assert.equal(matches(row,'ADS102 Week 3'),true);assert.equal(matches(row,'重点'),false);assert.equal(matches(row,'Tutorial'),false);});
function installed(){const listeners=[];const store=new Map();const context=vm.createContext({document:{querySelector:()=>({addEventListener(){}}),addEventListener:(name,fn)=>listeners.push([name,fn])},window:{addEventListener(){}},localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},clearTimeout(){}});for(const name of ['unit-workspace.js','academic-workspace.js','classified-navigation.js','app.js'])vm.runInContext(readFileSync(join(root,'web',name),'utf8').replace(/\ninit\(\);\s*$/,''),context);vm.runInContext(`S.user={id:'test'};S.profile={};S.view='library';S.courses=${JSON.stringify(courses.map(c=>({...c,notes:[],session_blocks:[]})))};S.resources=${JSON.stringify(resources)};`,context);return {context,listeners,store};}
test('installed production view uses classified columns and two accessible sidebar entries',()=>{const {context}=installed();const html=vm.runInContext('sidebar()+library()',context);assert.match(html,/aria-label="学习"/);assert.match(html,/aria-label="复习"/);assert.match(html,/aria-label="课程分类"/);assert.match(html,/aria-label="周次分类"/);assert.doesNotMatch(html,/unit-list-row|个学习单元|sidebar-import|rail-settings/);});
test('a note is in review navigation and the old inline mode switch is removed',()=>{const {context}=installed();const html=vm.runInContext(`S.course=S.courses[0];S.view='note';S.note={};sidebar()+header()`,context);assert.match(html,/aria-label="复习" aria-current="page"/);assert.doesNotMatch(html,/unit-mode/);});
test('view preferences remain separate for learning and review and are isolated per account',async()=>{const {context,listeners,store}=installed();const click=listeners.find(([name,fn])=>name==='click'&&String(fn).includes("case 'nav-mode'"))[1];const event=key=>({target:{closest:()=>({dataset:{action:'nav-order',key}})},preventDefault(){},stopImmediatePropagation(){}});vm.runInContext('render=()=>{};sidebar()',context);await click(event('type'));const learning=JSON.parse(store.get('study-navigation-v2-test'));assert.deepEqual(learning.learning.order,['course','week','type']);assert.deepEqual(learning.review.order,['course','week']);vm.runInContext(`S.user={id:'other'};sidebar()`,context);await click(event('course'));assert.deepEqual(JSON.parse(store.get('study-navigation-v2-other')).learning.order,['week']);assert.deepEqual(JSON.parse(store.get('study-navigation-v2-test')).learning.order,['course','week','type']);});

test('numeric search does not mistake a course code for a teaching week or question number',()=>{const row={title:'Tutorial 01',course:'ADS102',weeks:[1],custom:[]};assert.equal(matches(row,'Tutorial 10'),false);assert.equal(matches(row,'Tutorial 1'),true);assert.equal(matches({...row,title:'Tutorial 10',weeks:[10]},'Tutorial 10'),true);});

test('browser contains no persistent action footer, progress summary or breadcrumb footer',()=>{const {context}=installed();const html=vm.runInContext('library()',context);assert.doesNotMatch(html,/classified-file-actions|classified-footer|已确认学会|nav-open|nav-preview|nav-details|unit-catalog/);assert.match(html,/nav-select/);});
test('one click opens a learning file and no double-click handler remains',async()=>{const {context,listeners}=installed();context.document.querySelectorAll=()=>[];context.opened=[];vm.runInContext(`sidebar();loadCourse=async id=>opened.push(id)`,context);const click=listeners.find(([name,fn])=>name==='click'&&String(fn).includes("case 'nav-mode'"))[1];await click({target:{closest:()=>({dataset:{action:'nav-select',id:'source-t'}})},preventDefault(){},stopImmediatePropagation(){}});assert.deepEqual(context.opened,['t']);assert.ok(!listeners.some(([name,fn])=>name==='dblclick'&&String(fn).includes('nav-select')));});
test('details uses the exact resource ID for per-note or source editing',async()=>{const {context,listeners}=installed();context.detailsIds=[];vm.runInContext(`sidebar();window.StudyDetails={open:async id=>detailsIds.push(id)}`,context);const click=listeners.find(([name,fn])=>name==='click'&&String(fn).includes("case 'nav-mode'"))[1];await click({target:{closest:()=>({dataset:{action:'nav-details',id:'source-t'}})},preventDefault(){},stopImmediatePropagation(){}});assert.deepEqual(context.detailsIds,['source-t']);});

test('classification numbers follow click order while quantity counters stay hidden',async()=>{const {context,listeners}=installed();vm.runInContext('render=()=>{};sidebar()',context);const click=listeners.find(([name,fn])=>name==='click'&&String(fn).includes("case 'nav-mode'"))[1];const press=key=>click({target:{closest:()=>({dataset:{action:'nav-order',key}})},preventDefault(){},stopImmediatePropagation(){}});await press('week');await press('course');await press('course');await press('chapter');await press('week');const html=vm.runInContext('library()',context);assert.ok(html.indexOf('data-key="course"')<html.indexOf('data-key="chapter"'));assert.ok(html.indexOf('data-key="chapter"')<html.indexOf('data-key="week"'));for(const n of [1,2,3])assert.ok(html.includes('<b>'+n+'</b>'));assert.doesNotMatch(html,/<small>\d+<\/small>/);await press('chapter');const reduced=vm.runInContext('library()',context);assert.ok(reduced.includes('第 2 级：周次'));assert.ok(!reduced.includes('<b>3</b>'));});

test('drag reordering can move a category before or after another without adding duplicates',()=>{assert.deepEqual(moveOrder(['chapter','course','week'],'week','chapter'),['week','chapter','course']);assert.deepEqual(moveOrder(['chapter','course','week'],'chapter','week',true),['course','week','chapter']);});

test('review classification labels show the actual parent-to-child order',()=>{
 const {context,store}=installed();
 store.set('study-navigation-v2-test',JSON.stringify({mode:'review',review:{order:['course','type','week']}}));
 const html=vm.runInContext('library()',context);
 const levels=[...html.matchAll(/aria-label="第 (\d) 级，([^"]+)"/g)].map(match=>match.slice(1));
 assert.deepEqual(levels,[['1','课程'],['2','课堂类型'],['3','周次']]);
 assert.ok(html.indexOf('>Lecture<')<html.indexOf('>Week 2<'));
});

test('enabling a second and third category appends to the user click sequence',()=>{let order=[];for(const key of ['course','chapter','week'])order=toggleOrder(order,key);assert.deepEqual(order,['course','chapter','week']);});

test('one click opens a review note',async()=>{const {context,listeners,store}=installed();store.set('study-navigation-v2-test',JSON.stringify({mode:'review'}));context.document.querySelectorAll=()=>[];context.opened=[];vm.runInContext('openResource=async id=>opened.push(id)',context);const click=listeners.find(([name,fn])=>name==='click'&&String(fn).includes("case 'nav-mode'"))[1];await click({target:{closest:()=>({dataset:{action:'nav-select',id:'note-l-n1'}})},preventDefault(){},stopImmediatePropagation(){}});assert.deepEqual(context.opened,['note-l-n1']);});

test('note-specific tags override inherited tags even when deliberately empty',()=>{const row=entriesFor('review',courses,[{...resources[1],tags:{course:'Other',weeks:[],class_type:'',custom:[]},sessions:[]}])[0];assert.equal(row.course,'Other');assert.deepEqual(row.weeks,[]);assert.equal(row.class_type,'');});
test('a referenced source asset remains visible without a duplicated source file',()=>{const rows=entriesFor('learning',[{id:'unit',origin_material_id:'asset',tags:{course:'A',weeks:[]}}],[{id:'asset',unit_id:'unit',kind:'originals',title:'原件'}]);assert.equal(rows.length,1);assert.equal(rows[0].unit_id,'unit');});
test('session classification retains explicit week and session pairs in either order',()=>{const row={title:'Combined',weeks:[3,4],class_type:'Lecture',sessions:[{week:3,class_type:'Lecture',number:3},{week:4,class_type:'Lecture',number:4}]};let tree=classify([row],['week','session'],['3']);assert.deepEqual(tree.columns[1].options.map(x=>x.value),['Lecture 3']);tree=classify([row],['session','week'],['Lecture 4']);assert.deepEqual(tree.columns[1].options.map(x=>x.value),['4']);});
test('display preferences can show only week, only type, or no tags',()=>{const row={weeks:[3],class_type:'Tutorial',kind:'originals',custom:[]};assert.deepEqual(visibleTags(row,['week']),[{key:'week',label:'Week 3'}]);assert.deepEqual(visibleTags(row,['type']),[{key:'type',label:'Tutorial'}]);assert.deepEqual(visibleTags(row,[]),[]);});
test('tag sorting compares numbers naturally and keeps unknown values last',()=>{const rows=[{title:'Unknown',weeks:[]},{title:'Ten',weeks:[10]},{title:'Two',weeks:[2]}];assert.deepEqual(rows.sort((a,b)=>compareRows(a,b,'week')).map(x=>x.title),['Two','Ten','Unknown']);});
test('right-click menu has no redundant note-opening actions',()=>{const source=readFileSync(join(root,'web/classified-navigation.js'),'utf8');assert.doesNotMatch(source,/打开笔记|查看笔记文件|action\('nav-open'/);assert.match(source,/nav-details/);assert.match(source,/nav-rename/);assert.match(source,/nav-trash/);});
test('display choices persist without changing classification order',async()=>{const {context,listeners,store}=installed();context.document.querySelectorAll=()=>[];vm.runInContext('sidebar()',context);const change=listeners.find(([name,fn])=>name==='change'&&String(fn).includes('displayTag'))[1];change({target:{dataset:{displayTag:'type'},checked:false}});change({target:{dataset:{displayTag:'week'},checked:true}});const saved=JSON.parse(store.get('study-navigation-v2-test'));assert.deepEqual(saved.learning.display,['week']);assert.deepEqual(saved.learning.order,['course','week']);assert.deepEqual(saved.review.display,['week','type']);});

test('unknown session-week mapping stays unassigned rather than borrowing other weeks',()=>{const row={title:'Combined',weeks:[3,4],class_type:'Lecture',sessions:[{week:3,class_type:'Lecture',number:3},{week:null,class_type:'Lecture',number:4}]};let tree=classify([row],['session','week'],['Lecture 4']);assert.deepEqual(tree.columns[1].options.map(x=>x.value),['']);tree=classify([row],['week','session'],['3']);assert.deepEqual(tree.columns[1].options.map(x=>x.value),['Lecture 3']);tree=classify([row],['week','session'],['']);assert.deepEqual(tree.columns[1].options.map(x=>x.value),['Lecture 4']);});
test('explicit session weeks are available for grouping without duplicated week tags',()=>{const row={title:'Lecture',weeks:[],class_type:'Lecture',sessions:[{week:5,class_type:'Lecture',number:3}]};assert.deepEqual(classify([row],['week']).path,['5']);});

test('retired custom grouping is removed while remaining saved category paths stay aligned',()=>{
 const {normalizeView,dimensions}=require('../web/classified-navigation.js');
 const old={order:['course','custom','week'],path:['ADS102','重点','3'],display:['custom','week'],sort:'custom'};
 const current=normalizeView(old);assert.deepEqual(current.order,['course','week']);assert.deepEqual(current.path,['ADS102','3']);assert.deepEqual(current.display,['week']);assert.equal(current.sort,'name');assert.equal('custom' in dimensions,false);assert.deepEqual(old.path,['ADS102','重点','3']);assert.deepEqual(visibleTags({custom:['重点'],weeks:[3]},['custom','week']),[{key:'week',label:'Week 3'}]);
});

test('automatic list labels hide grouping fields while explicit display choices remain available',()=>{const {context}=installed();const initial=vm.runInContext('library()',context);assert.match(initial,/title="课堂类型"/);assert.doesNotMatch(initial,/class="classified-tag" title="周次"/);const scope=vm.runInContext('sidebar()+library()',context);assert.doesNotMatch(scope,/切换学期|学业范围/);});

test('a completed learning entry opens its most recent review note instead of restarting study',async()=>{const {context}=installed();context.opened=[];vm.runInContext(`S.courses[0].status='completed';S.courses[0].notes=[{id:'older',created_at:'2026-10-01'},{id:'latest',created_at:'2026-10-25'}];openNote=async(cid,nid)=>opened.push([cid,nid]);`,context);await vm.runInContext('loadCourse(S.courses[0].id)',context);assert.equal(context.opened.length,1);assert.equal(context.opened[0][1],'latest');});

test('finishing a session reveals the new note in the tree even after an unrelated search',async()=>{
 const {context,store,listeners}=installed();
 store.set('study-navigation-v2-test',JSON.stringify({mode:'review',review:{order:['course','week']}}));
 vm.runInContext('library()',context);
 const change=listeners.find(([type,fn])=>type==='input'&&String(fn).includes('classified-search'))[1];
 change({target:{id:'classified-search',value:'旧笔记',selectionStart:3,selectionEnd:3}});
 assert.match(vm.runInContext('library()',context),/没有匹配的笔记/);
 await vm.runInContext(`render=resetScroll=modal.close=toast=()=>{};
   api=async path=>{
    if(path!=='/api/library')throw Error(path);
    return {items:[...S.resources,{id:'note-l-new',title:'本次学习',note_id:'new',course_id:'l',kind:'notes'}]};
   };
   showFinishedNote({course:S.courses[0],note:{id:'new',title:'本次学习'}})`,context);
 const html=vm.runInContext('window.StudyNavigation.reviewTreeMarkup()',context);
 assert.match(html,/review-tree-file selected[^>]+data-id="note-l-new"/);
 assert.match(html,/本次学习/);
 const saved=JSON.parse(store.get('study-navigation-v2-test'));
 assert.equal(saved.mode,'review');
 assert.equal(saved.review.query,'');
 assert.equal(saved.review.scope,'all');
 assert.deepEqual(saved.review.order,['course','week']);
});

test('an index failure after saving still opens the finished note',async()=>{
 const {context}=installed();
 await vm.runInContext(`render=resetScroll=modal.close=()=>{};toast=message=>window.notice=message;
  api=async()=>{throw Error('Read failed')};
  showFinishedNote({course:S.courses[0],note:{id:'saved',title:'保存成功'}})`,context);
 assert.equal(vm.runInContext('S.view',context),'note');
 assert.equal(vm.runInContext('S.note.id',context),'saved');
 assert.match(context.window.notice,/已保存/);
});

test('a new student can leave an empty review page without searching an empty directory',()=>{
 const {context,store}=installed();
 store.set('study-navigation-v2-test',JSON.stringify({mode:'review'}));
 const html=vm.runInContext('S.resources=[];library()',context);
 assert.match(html,/还没有笔记/);
 assert.match(html,/data-mode="learning">去学习/);
 assert.doesNotMatch(html,/搜索笔记|recent-notes|review-tree-settings/);
});
