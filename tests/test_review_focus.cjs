const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function installed(){const listeners=[];const ctx=vm.createContext({document:{querySelector:()=>({addEventListener(){}}),addEventListener:(n,f)=>listeners.push([n,f])},window:{addEventListener:(n,f)=>listeners.push(['window:'+n,f])},localStorage:{getItem:()=>null,setItem(){}},clearTimeout(){},marked:{parse:s=>s},DOMPurify:{sanitize:s=>s}});for(const n of ['unit-workspace.js','classified-navigation.js','review-focus.js','app.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../web',n),'utf8').replace(/\ninit\(\);\s*$/,''),ctx);vm.runInContext(`S.user={id:'test'};S.view='note';S.course={id:'c',title:'课件',notes:[{id:'n'}],blocks:[],highlights:[{id:'m',target:'n',style:'comment',quote:'原文',comment:'我的批注'}],tags:{}};S.resources=[{id:'source-c'}];S.note={id:'n',title:'测试笔记',content:'# 正文',discussions:[{id:'q',title:'我的追问'}]};render=()=>{};stopPronunciation=()=>{};`,ctx);return {ctx,listeners};}
test('review shows only the current mode outside the menu',()=>{const {ctx}=installed();const html=vm.runInContext('header()',ctx);assert.match(vm.runInContext('readingToolbar()',ctx),/reading-toolbar/);assert.doesNotMatch(html,/aria-label="编辑"/);assert.equal((html.match(/data-action="review-mode"/g)||[]).length,1);assert.match(html,/aria-label="阅读"/);assert.match(html,/data-lucide="book-open"/);assert.doesNotMatch(html,/data-command="edit"|data-command="tools"/);assert(html.indexOf('aria-label="AI 对话"')<html.indexOf('data-action="review-mode"'));});
test('desktop notes share the mode toggle and keep secondary tools in the menu',()=>{
 const {ctx}=installed();
 const run=code=>vm.runInContext(code,ctx);
 run(`window.StudyDesktop={};window.StudyDesk={reviewMenuItems:()=>'<button role="menuitem" data-study="receipt">标为已复习</button>'}`);
 const markup=run('header()');
 const [primary,menu]=markup.split('<details class="review-menu">');
 assert.deepEqual([...primary.matchAll(/data-action="(review-[^"]+)"/g)].map(m=>m[1]),['review-panel','review-ai','review-mode']);
 assert.match(primary,/data-mode="edit" aria-label="阅读"[^>]*>.*data-lucide="book-open"/);
 assert.doesNotMatch(primary,/data-command|data-study|download/);
 assert.match(menu,/aria-label="更多工具"/);
 assert.deepEqual([...menu.matchAll(/data-command="([^"]+)"/g)].map(m=>m[1]),['find','tags','export']);
 assert.match(menu,/data-command="export"[^>]*>.*导出…/);
 assert.match(menu,/study-pack.*导出课程学习包/);
 assert.match(menu,/data-study="receipt"/);
 assert.equal(run('readingToolbar()'),'');
 assert.equal(run('window.StudyReview.toolsVisible()'),false);
 assert.match(run('selectionToolbar()'),/data-review-tool="highlight"/);
 assert.match(run('selectionToolbar()'),/data-action="translate"/);
 run('S.editing=true');
 assert.match(run('header()'),/data-mode="read" aria-label="编辑"[^>]*>.*data-lucide="square-pen"/);
});
test('mode switching hides tools and preserves failed-save drafts',async()=>{
 const {ctx,listeners}=installed();vm.runInContext('header();beginEditing=()=>{S.editing=true};saveEditingNote=async()=>false;',ctx);ctx.document.querySelector=()=>null;ctx.window.getSelection=()=>null;
 const fn=listeners.find(([n,f])=>n==='click'&&String(f).includes("action==='review-mode'"))[1];
 const event=mode=>({target:{closest:()=>({dataset:{action:'review-mode',mode}})},preventDefault(){},stopImmediatePropagation(){}});
 await fn(event('edit'));assert.equal(vm.runInContext('S.editing',ctx),true);assert.equal(vm.runInContext('readingToolbar()',ctx),'');const editingHeader=vm.runInContext('header()',ctx);assert.match(editingHeader,/aria-label="编辑"/);assert.doesNotMatch(editingHeader,/aria-label="阅读"/);
 await fn(event('read'));assert.equal(vm.runInContext('S.editing',ctx),true);assert.equal(vm.runInContext('readingToolbar()',ctx),'');
 vm.runInContext('saveEditingNote=async()=>true',ctx);await fn(event('read'));assert.equal(vm.runInContext('S.editing',ctx),false);assert.match(vm.runInContext('readingToolbar()',ctx),/reading-toolbar/);
});
test('quoting a note in the AI drawer keeps its block and draft, manual comments retain the same selection',async()=>{
 const {ctx,listeners}=installed(),input={};
 ctx.document.body={classList:{contains:()=>true}};
 ctx.document.querySelector=()=>input;
 ctx.window.getSelection=()=>({removeAllRanges(){}});
 input.focus=()=>{};
 vm.runInContext("header();S.selectedNoteBlock='first';selectionAnchor={quote:'定义',start:3};threadQuestionDraft='为什么';openDiscussion=quote=>{window.quoted=quote;threadQuestionDraft=''}",ctx);
 const handle=listeners.find(([n,f])=>n==='click'&&String(f).includes("action==='review-mode'"))[1];
 const fire=action=>handle({target:{closest:()=>({dataset:{action}})},preventDefault(){},stopImmediatePropagation(){}});
 await fire('review-ai');
 assert.equal(ctx.window.quoted,'定义');assert.equal(input.value,'为什么');
 assert.equal(vm.runInContext("S.selectedNoteBlock",ctx),'first');
 await fire('review-panel');
 const panel=vm.runInContext('window.StudyReview.annotationPanel()',ctx);
 assert.match(panel,/review-comment-form/);assert.match(panel,/定义/);
});
test('selection keeps marks pronunciation and translation without duplicate comment or question buttons',()=>{
 const {ctx}=installed(),html=vm.runInContext('selectionToolbar()',ctx);
 for(const tool of ['highlight','underline']){
  const group=html.match(new RegExp('data-review-tool="'+tool+'"(.*?)</div></div>'));
  assert.ok(group,tool);
  assert.match(group[1],/data-review-palette/);
  assert.match(group[1],/data-review-color="[^"]+"/);
 }
 for(const action of ['strike','clear-mark','pronounce','translate'])assert.ok(html.includes('data-action="'+action+'"'),action);
 assert.doesNotMatch(html,/reading-display|reading-find|reading-comment|ask-selection/);
});
test('questions list includes manual comments and AI questions',()=>{const {ctx}=installed();vm.runInContext('modalContent=(title,html)=>{window.result=html};showNoteThreads()',ctx);assert.match(ctx.window.result,/我的批注/);assert.match(ctx.window.result,/我的追问/);});
test('opening a new note starts in reading mode with tools',()=>{const {ctx}=installed();vm.runInContext("header();S.view='library';header();S.view='note';header()",ctx);assert.match(vm.runInContext('readingToolbar()',ctx),/reading-toolbar/);});
test('annotation panel contains manual comments and AI history separately from the right composer',()=>{const {ctx}=installed();const html=vm.runInContext('window.StudyReview.annotationPanel()',ctx);assert.match(html,/aria-label="笔记批注"/);assert.match(html,/我的批注/);assert.match(html,/我的追问/);assert.doesNotMatch(html,/thread-form|thread-question/);});
test('review header exposes an independently collapsed annotation toggle',()=>{const {ctx}=installed();const html=vm.runInContext('header()',ctx);assert.match(html,/data-action="review-panel" aria-label="批注" aria-expanded="false"/);assert.match(html,/data-action="review-ai"/);});
test('opening saved discussion in review opens the left annotations rather than AI',async()=>{const {ctx}=installed();ctx.document.querySelector=()=>null;await vm.runInContext("openThread('q')",ctx);const header=vm.runInContext('header()',ctx),panel=vm.runInContext('window.StudyReview.annotationPanel()',ctx);assert.match(header,/aria-label="批注" aria-expanded="true"/);assert.match(panel,/data-action="review-continue"/);assert.match(panel,/对话/);});

test('learning continues to open its original question drawer',async()=>{const {ctx}=installed();vm.runInContext("S.view='learn';openDiscussion=(quote,thread)=>{window.learningThread=thread.id}",ctx);await vm.runInContext("openThread('q')",ctx);assert.equal(ctx.window.learningThread,'q');});

test('review removes duplicate destinations and reading size controls',()=>{const {ctx}=installed();const html=vm.runInContext('header()',ctx);assert.match(html,/data-lucide="message-square-text"/);assert.match(html,/data-lucide="sparkles"/);assert.doesNotMatch(html,/>批注<\/button>|>AI 对话<\/button>/);assert.match(html,/title="批注"/);assert.doesNotMatch(html,/阅读显示|正文字号|正文宽度|笔记历史|追问与批注|panel-left|messages-square/);});
test('left panel offers an accessible draggable separator',()=>{const {ctx}=installed();const html=vm.runInContext('window.StudyReview.annotationPanel()',ctx);assert.match(html,/role="separator"/);assert.match(html,/aria-label="调整批注栏宽度"/);assert.match(html,/tabindex="0"/);});

test('desktop review fits both panes alongside the directory without forgetting their preferred widths',async()=>{
 const {ctx,listeners}=installed(),widths={},toggles={};
 let available=1100,chat=false;
 ctx.document.body={classList:{contains:()=>chat},style:{setProperty:(k,v)=>{widths[k]=v;}}};
 ctx.document.querySelectorAll=()=>[];
 ctx.document.querySelector=selector=>{
  if(selector==='.review-document-pane')return {clientWidth:available};
  if(selector.startsWith('[data-action='))return {setAttribute:(_,v)=>{toggles[selector]=v;},classList:{toggle(){}}};
  return null;
 };
 ctx.window.innerWidth=1420;
 vm.runInContext('header()',ctx);
 const resize=listeners.find(([n,f])=>n==='window:resize'&&String(f).includes('applyPrefs'))[1];
 const click=listeners.find(([n,f])=>n==='click'&&String(f).includes("action==='review-mode'"))[1];
 const panel=action=>click({target:{closest:()=>({dataset:{action}})},preventDefault(){},stopImmediatePropagation(){}});
 await panel('review-panel');
 chat=true;resize();
 assert.equal(widths['--review-left'],'340px');
 assert.equal(widths['--review-right'],'340px');
 available=836;ctx.window.innerWidth=1280;resize();
 assert.equal(widths['--review-right'],'240px');
 assert.equal(widths['--review-left'],'256px');
 assert.equal(toggles['[data-action="review-ai"]'],'true');
 assert.equal(toggles['[data-action="review-panel"]'],'true');
 available=1100;ctx.window.innerWidth=1420;resize();
 assert.equal(widths['--review-left'],'340px');
 assert.equal(widths['--review-right'],'340px');
});

test('follow-up answers in the review chat remain visible when a saved summary exists',()=>{
 const {ctx}=installed();
 const html=vm.runInContext(`md=s=>s;discussionMessages({summary:'旧摘要',messages:[
  {role:'user',content:'<讲义>'},{role:'assistant',content:'第一条解释'},
  {role:'user',content:'继续问'},{role:'assistant',content:'最新回答'}
 ]})`,ctx);
 assert.match(html,/&lt;讲义&gt;/);
 assert.match(html,/第一条解释.*继续问.*最新回答/);
 assert.doesNotMatch(html,/旧摘要|<details/);
});
test('a lightweight package only offers installed language tools and formats',()=>{
 const {ctx}=installed();
 const run=code=>vm.runInContext(code,ctx);
 run("S.capabilities={translate:false,pronounce:false,export:['md']}");
 for(const mode of ['readingToolbar()','selectionToolbar()']){
   assert.doesNotMatch(run(mode),/pronounce|translate/);
   assert.match(run(mode),/highlight/);
 }
 run("S.capabilities.translate=true");
 assert.match(run("readingToolbar()"),/translate/);
 assert.doesNotMatch(run("selectionToolbar()"),/pronounce/);
 run("modal.querySelector=()=>({addEventListener(){}});modalContent=(name,html)=>{window.choices=html};showNoteExport()");
 assert.match(ctx.window.choices,/data-export-format="md"/);
 assert.doesNotMatch(ctx.window.choices,/docx|pdf/);
});

test('reading can use a local system voice when the neural voice is absent and never chooses a cloud voice',()=>{
 const {ctx}=installed(), run=code=>vm.runInContext(code,ctx);
 const local={lang:'en-US',localService:true};
 let spoken=null;
 ctx.window.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
 ctx.window.speechSynthesis={getVoices:()=>[{lang:'zh-CN',localService:false}],speak:v=>{spoken=v;}};
 run("S.capabilities={pronounce:false,translate:false}");
 assert.doesNotMatch(run('selectionToolbar()'),/data-action="pronounce"/);
 ctx.window.speechSynthesis.getVoices=()=>[{lang:'en-US',localService:false},local];
 assert.match(run('selectionToolbar()'),/data-action="pronounce"/);
 run("speakLocally('reflexive',1)");
 assert.equal(spoken.voice,local);
 assert.equal(spoken.text,'reflexive');
 spoken=null;
 assert.throws(()=>run("speakLocally('中文',2)"),/没有可用的本机/);
 assert.equal(spoken,null);
});

test('Cmd/Ctrl+E invokes review-focus cleanup and respects S.busy',()=>{
 const {ctx,listeners}=installed();
 let stopped=0,toolsHidden=false,cleared=0,began=0;
 ctx.document.querySelector=s=>s==='#selection-tools'?{setAttribute(k,v){if(k==='hidden')toolsHidden=true;}}:null;
 ctx.window.getSelection=()=>({removeAllRanges(){cleared++;}});
 vm.runInContext(`stopPronunciation=()=>{};beginEditing=()=>{};`,ctx);
 ctx.stopPronunciation=()=>{stopped++;};
 ctx.beginEditing=()=>{began++;};
 const keydown=listeners.find(([n])=>n==='keydown')[1];
 const event={metaKey:true,ctrlKey:false,key:'e',target:{id:'',matches:()=>false},preventDefault(){}};
 vm.runInContext('S.busy=true',ctx);
 keydown(event);
 assert.equal(began,0);
 vm.runInContext('S.busy=false',ctx);
 keydown(event);
 assert.equal(began,1);
 assert.equal(stopped,1);
 assert.equal(toolsHidden,true);
 assert.equal(cleared,1);
});
