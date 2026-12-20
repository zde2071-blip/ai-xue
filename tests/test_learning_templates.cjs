const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vm=require('node:vm');
const {draftOf,changed,promptMarkup,choicesMarkup,historyFor,navigationMarkup,pageNavigationMarkup,actionMenuMarkup,defaultTypeFor,suggestDefault}=require('../web/learning-templates.js');
const sample={id:'concepts',name:'知识点总结',prompt:'自由写下我的要求\n不要分字段。'};
test('old prompts open in two independent drafts and only the active prompt is shown',()=>{
 const draft=draftOf(sample);
 assert.deepEqual(draft,{name:sample.name,learning_prompt:sample.prompt,notes_prompt:sample.prompt});
 assert.equal(changed(sample,draft),false);
 draft.notes_prompt='使用表格整理';
 assert.equal(changed(sample,draft),true);
 assert.doesNotMatch(promptMarkup(draft),/使用表格整理/);
 assert.match(promptMarkup(draft,false,'notes_prompt'),/使用表格整理/);
});
test('new types accept a name without duplicating saved template labels',()=>{assert.match(promptMarkup({name:'错题复盘',prompt:'反例'},true),/aria-label="模板名称"/);assert.doesNotMatch(promptMarkup(sample,false),/template-name/);assert.match(choicesMarkup([{id:'tpl_example',name:'错题复盘'}],'tpl_example'),/value="tpl_example" selected/);});
test('free text and imported proposal names remain inert',()=>{const html=promptMarkup({name:'<img src=x>',prompt:'</textarea><script>bad</script>'},true);assert.doesNotMatch(html,/<script>|<img/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(choicesMarkup([{id:'tpl_a',name:'<img src=x>'}]),/<img/);});
test('one assistant carries recent conversation without mutating it',()=>{const messages=Array.from({length:15},(_,i)=>({role:i%2?'assistant':'user',content:String(i)}));assert.equal(historyFor(messages).length,10);assert.equal(messages.length,15);assert.equal(historyFor(messages)[0].content,'5');});
test('imports speech and prompt revisions share one assistant endpoint and require explicit apply',()=>{const source=fs.readFileSync(path.join(__dirname,'../web/learning-templates.js'),'utf8');assert.match(source,/\/api\/templates\/assist/);assert.match(source,/data-template-action="apply"/);assert.match(source,/data-template-action="voice"/);assert.match(source,/data-template-action="attach"/);assert.match(source,/webkitSpeechRecognition/);assert.match(source,/V\.undo=draftOf\(V\.draft\)/);assert.doesNotMatch(source,/outlineMarkup|editorMarkup|逐块讲解<\/h/);});
test('exam-first desktop has no schedule or settings destination in its rail',()=>{const root=path.resolve(__dirname,'..');const page=fs.readFileSync(path.join(root,'web/index.html'),'utf8');assert.match(page,/desktop\.js/);assert.match(page,/learning-templates\.js/);assert.match(page,/desktop-settings\.js/);assert.doesNotMatch(page,/academic-calendar\.js|study-schedule\.js|onboarding\.js/);});

test('addition method menus name the target and separate manual entry from AI recognition',()=>{const html=actionMenuMarkup('添加',{label:'手动添加',icon:'plus',attributes:'data-settings-action="add"'},{label:'用 AI 识别',icon:'sparkles',attributes:'data-settings-action="add-ai"'},{ariaLabel:'添加课程类型'});assert.match(html,/aria-label="添加课程类型"/);assert.match(html,/<summary/);assert.match(html,/手动添加/);assert.match(html,/用 AI 识别/);assert.equal((html.match(/<button/g)||[]).length,2);});
test('import selects the configured template and preserves an explicit manual choice',()=>{const form={elements:{class_type:{value:' Tutorial '},learning_kind:{value:'',dataset:{}}}};suggestDefault(form,{Tutorial:'solutions',Studio:'tpl_custom'});assert.equal(form.elements.learning_kind.value,'solutions');form.elements.class_type.value='Studio';suggestDefault(form,{Studio:'tpl_custom'});assert.equal(form.elements.learning_kind.value,'tpl_custom');form.elements.learning_kind.value='concepts';form.elements.learning_kind.dataset.userEdited='true';suggestDefault(form,{Studio:'tpl_custom'});assert.equal(form.elements.learning_kind.value,'concepts');});

test('learning menu changes the template with the current version and rejects a stale selection',async()=>{
 const calls=[],messages=[],listeners={};
 const data={pending:false};
 let savedKind='concepts',refreshes=0;
 const menu={querySelector:()=>({focus(){}})};
 const document={body:{},addEventListener(name,fn){listeners[name]=fn;}};
 const window={StudyDesktop:{data,async studyData(){refreshes++;}},ExamFiles:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/study-desk.js'),'utf8'),{
  window,document,S:{view:'learn',course:{id:'lecture',learning_kind:'concepts'}},
  render(){},toast:message=>messages.push(message),
  api:async (url,body)=>{
   calls.push([url,body&&JSON.stringify(body)]);
   return {etag:'version-1',note_kind:savedKind};
  }
 });
 const choose=async ()=>{
  const button={dataset:{study:'kind'},value:'solutions',closest:()=>menu,querySelector:()=>({textContent:'题目讲解'})};
  listeners.click({target:{closest:()=>button},preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
 };
 await choose();
 const url='/api/library/source-lecture/details';
 assert.deepEqual(calls,[[url,undefined],[url,JSON.stringify({etag:'version-1',note_kind:'solutions',confirm_fields:['note_kind']})]]);
 assert.match(messages[0],/题目讲解/);
 savedKind='custom';
 calls.length=0;
 await choose();
 assert.deepEqual(calls,[[url,undefined]]);
 assert.match(messages[1],/讲法已被修改/);
 assert.equal(refreshes,2);
 assert.equal(data.pending,false);
});

test('calendar categories control separate timetable, school and exam sidebars',()=>{
 const categories=navigationMarkup('rules');
 assert.match(categories,/aria-label="二级菜单"/);
 assert.match(categories,/data-category="timetable"\s+aria-current="true">.*<span>课表/);
 assert.match(categories,/data-category="calendar"\s*>.*<span>校历/);
 assert.doesNotMatch(categories,/日历|课堂分类|来源|aria-expanded|<svg/);
 const timetable=pageNavigationMarkup('rules');
 assert.match(timetable,/class="timetable-page-navigation"/);
 assert.match(timetable,/data-mode="rules" aria-current="page">课堂分类/);
 assert.match(timetable,/>课表总览<.*课堂分类.*讲解与笔记/);
 assert.doesNotMatch(timetable,/aside|周课表|data-mode="courses"|来源/);
 assert.equal(pageNavigationMarkup('calendar'),'');
 assert.match(navigationMarkup('exam'),/data-category="exam"\s+aria-current="true"/);
 assert.equal(pageNavigationMarkup('exam'),'');
});
