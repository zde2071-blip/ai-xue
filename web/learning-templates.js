/* Free prompts, custom types, and one assistant for importing or revising them. */
(function(root){
 'use strict';
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const defaults=[{id:'concepts',name:'知识点总结'},{id:'solutions',name:'题目讲解'}];
 const stages={learning_prompt:'学习讲解',notes_prompt:'笔记整理'};
 function draftOf(value){return {name:value.name||'',learning_prompt:value.learning_prompt??value.prompt??'',notes_prompt:value.notes_prompt??value.prompt??''};}
 function changed(template,draft){return JSON.stringify(draftOf(template||{}))!==JSON.stringify(draft);}
 function promptMarkup(draft,isNew=false,stage='learning_prompt'){
  const placeholder=stage==='learning_prompt'?'写下 AI 应怎样总览、讲解和回答追问…':'写下笔记的 Markdown 格式、标题、栏目及内容取舍…';
  const prompt=escape(draft[stage]??draft.prompt);
  return `${isNew?`<input class="template-name" data-template-field="name" aria-label="模板名称" placeholder="模板名称" value="${escape(draft.name)}" maxlength="60" required>`:''}<div class="template-prompt-flow"><div class="template-prompt-size" aria-hidden="true">${prompt}\n</div><textarea class="template-prompt" data-template-field="${stage}" aria-label="${stages[stage]} Prompt" placeholder="${placeholder}" maxlength="40000" spellcheck="false">${prompt}</textarea></div>`;
 }
 function choicesMarkup(choices,selected='',automatic=false){return `${automatic?'<option value="">自动选择</option>':''}${choices.map(row=>`<option value="${escape(row.id)}" ${row.id===selected?'selected':''}>${escape(row.name)}</option>`).join('')}`;}
 function historyFor(messages){return messages.slice(-10).map(message=>({role:message.role,content:message.content}));}
 function defaultTypeFor(name,rules){const key=Object.keys(rules||{}).find(key=>key.toLocaleLowerCase()===String(name||'').trim().toLocaleLowerCase());return key?rules[key]:'';}
 function suggestDefault(form,rules){const field=form?.elements?.learning_kind;if(field&&!field.dataset.userEdited)field.value=defaultTypeFor(form.elements.class_type?.value,rules)||'';}
 function actionMenuMarkup(label,manual,ai,{glyph=()=>'',className='',ariaLabel=label,triggerIcon='plus'}={}){
  return `<details class="settings-action-menu ${className}"><summary class="outline-button" aria-label="${escape(ariaLabel)}">${glyph(triggerIcon)}<span>${escape(label)}</span>${glyph('chevron-down')}</summary><div class="settings-action-options">${[manual,ai].map(item=>`<button type="button" aria-label="${escape(item.label)}" ${item.attributes}>${glyph(item.icon)}<span>${escape(item.label)}</span></button>`).join('')}</div></details>`;
 }
 const settingsCategories=[['calendar','校历'],['timetable','课表'],['courses','课程'],['exam','考试']];
 const categoryForMode=mode=>mode==='calendar'||mode==='exam'||mode==='courses'?mode:'timetable';
 if(typeof module!=='undefined'&&module.exports){module.exports={draftOf,changed,promptMarkup,choicesMarkup,historyFor,navigationMarkup,pageNavigationMarkup,actionMenuMarkup,defaultTypeFor,suggestDefault};return;}
 let installed=false,recognizer=null,inModal=false;
 const editingHere=()=>S.view==='templates'||inModal||root.DesktopSettings?.tab()==='templates';
 const V={mode:'calendar',stage:'learning_prompt',owner:null,data:null,selected:'concepts',draft:null,saving:false,loading:false,error:'',notice:'',aiOpen:false,chats:{},undo:null};
 const typeRules={settings:null,draft:null};
 const selected=()=>V.data?.templates.find(row=>row.id===V.selected);
 const dirty=()=>!!V.draft&&(!V.selected||changed(selected(),V.draft));
 const rulesDirty=()=>!!typeRules.draft&&Object.entries(typeRules.draft).some(([name,kind])=>kind!==(defaultTypeFor(name,typeRules.settings.class_type_defaults)||'concepts'));
 const chatKey=(id,stage)=>`${id||'new'}:${stage}`;
 const chat=()=>V.chats[chatKey(V.selected,V.stage)]||={messages:[],message:'',files:[],proposal:null,busy:false,recording:false,error:''};
 const working=()=>V.saving||V.loading||chat().busy;
 function rememberChoices(doc){S.templates=doc.templates.map(({id,name})=>({id,name}));root.StudyDesk?.updateKindPicker();}
 function rememberSettings(settings){S.classTypeDefaults=settings.class_type_defaults||{};}
 async function prepare(){const owner=S.user?.id;try{const [doc,settings]=await Promise.all([api('/api/templates'),api('/api/learning-settings')]);if(S.user?.id!==owner)return null;rememberChoices(doc);rememberSettings(settings);return doc;}catch{return null;}}
 function suggestImport(form){suggestDefault(form,S.classTypeDefaults);}
 function templateName(classType){const id=defaultTypeFor(classType,S.classTypeDefaults)||'concepts';return S.templates?.find(template=>template.id===id)?.name||'';}
 function options(id='',automatic=false){return choicesMarkup(S.templates?.length?S.templates:defaults,id,automatic);}
 function panelMarkup(){
  const state=chat(),speechSupported=!!(root.SpeechRecognition||root.webkitSpeechRecognition);
  const hint=V.stage==='learning_prompt'?'先用一个例子解释，再给出公式和适用条件。':'按概念和例题分段，最后列出容易出错的地方。';
  const intro=!state.messages.length&&!state.busy?`<p class="template-ai-hint">试试告诉我「${hint}」</p>`:'';
  return `<aside class="template-ai" aria-label="模板 AI 助手"><header><span>${icon('sparkles')}AI 整理</span><button type="button" class="icon-button" data-template-action="ai-toggle" aria-label="收起 AI 整理" title="收起">${icon('x')}</button></header><div class="template-ai-history" aria-live="polite">${intro}${state.messages.map(message=>`<div class="template-ai-message ${message.role}">${escape(message.content)}</div>`).join('')}${state.proposal?`<section class="template-proposal"><details><summary>查看整理结果</summary><pre>${escape(state.proposal.prompt)}</pre></details><button type="button" class="outline-button" data-template-action="apply">应用到 Prompt</button></section>`:''}${state.busy?'<p class="template-ai-working" role="status">正在整理…</p>':''}</div><div class="template-ai-composer"><div class="template-attachments">${state.files.map((file,i)=>`<span>${icon('file-text')}<span>${escape(file.filename)}</span><button type="button" class="icon-button" data-template-action="remove-file" data-index="${i}" aria-label="移除附件 ${escape(file.filename)}">${icon('x')}</button></span>`).join('')}</div><textarea data-template-field="message" aria-label="告诉 AI 你的模板要求" rows="3" maxlength="40000" placeholder="粘贴模板，或说说你想怎么学…" ${state.busy?'disabled':''}>${escape(state.message)}</textarea><div class="template-ai-tools"><button type="button" class="icon-button" data-template-action="attach" aria-label="导入到 AI 整理" title="添加文件" ${state.busy?'disabled':''}>${icon('paperclip')}</button><button type="button" class="icon-button ${state.recording?'recording':''}" data-template-action="voice" aria-label="${state.recording?'结束口述':'口述模板要求'}" title="${speechSupported?'口述，由浏览器转写':'当前浏览器不支持语音转写，可使用系统听写输入'}" ${!speechSupported||state.busy?'disabled':''}>${icon(state.recording?'square':'mic')}</button><span></span><button type="button" class="template-send" data-template-action="send" aria-label="发送给 AI 整理" title="发送" ${state.busy||state.recording?'disabled':''}>${icon('arrow-up')}</button></div><input type="file" id="template-attachments" aria-label="选择模板参考文件" accept=".md,.txt,.json,.yaml,.yml,.pdf,.docx,.pptx,.png,.jpg,.jpeg,.webp" multiple hidden><p class="template-ai-error" role="alert" ${state.error?'':'hidden'}>${escape(state.error)}</p></div></aside>`;
 }
 function navigationMarkup(mode,glyph=typeof icon==='function'?icon:name=>`<i data-lucide="${name}"></i>`){
  const active=categoryForMode(mode);
  return `<aside class="study-settings-nav" id="settings-directory"><h2>学习设置</h2><nav aria-label="二级菜单">
   ${settingsCategories.map(([id,label])=>`<button type="button" data-settings-action="category" data-category="${id}"
    ${active===id?'aria-current="true"':''}>${glyph(({courses:'book-open',calendar:'calendar-days',timetable:'table-2',exam:'file-pen-line',templates:'files',learning:'book-open',notes:'notebook-pen'})[id]||'sliders-horizontal')}<span>${label}</span></button>`).join('')}
  </nav></aside>`;
 }
 function pageNavigationMarkup(mode){
  if(categoryForMode(mode)!=='timetable')return '';
  const items=[['timetable','课表总览'],['rules','课堂分类'],['prompts','讲解与笔记']];
  return `<nav class="timetable-page-navigation" aria-label="课表页面">
   ${items.map(([id,label])=>`<button type="button" data-settings-action="mode" data-mode="${id}" ${mode===id?'aria-current="page"':''}>${label}</button>`).join('')}
  </nav>`;
 }
 function promptPage(){
  if(!V.data||!V.draft)return '';
  const isNew=!V.selected;
  const templatePicker=`<div class="timetable-template-picker">
   <label class="template-picker-label">笔记类型<select aria-label="讲解与笔记方案" data-template-picker ${working()?'disabled':''}>${isNew?`<option value="" selected>${escape(V.draft.name||'新模板')}</option>`:''}${choicesMarkup(V.data.templates,V.selected)}</select></label>
   <button type="button" class="outline-button" data-template-action="new" aria-label="新建模板" title="新建模板">${icon('plus')}新建</button>
  </div>`;
  const stageSwitch=`<div class="template-stage-switch" role="group" aria-label="Prompt 阶段">${Object.entries(stages).map(([key,label])=>`<button type="button" data-template-action="stage" data-stage="${key}" class="${V.stage===key?'selected':''}" aria-pressed="${V.stage===key}" ${working()||chat().recording?'disabled':''}>${label}</button>`).join('')}</div>`;
  return `<div class="template-tabs-row prompt-toolbar">${templatePicker}<button type="button" class="outline-button template-ai-toggle" aria-expanded="${V.aiOpen}" data-template-action="edit-ai">${icon('sparkles')}AI 整理</button></div><div class="template-workspace ${V.aiOpen?'with-ai':''}"><form id="learning-template-form" aria-busy="${V.saving}"><div class="template-editor-header">${stageSwitch}<span>直接编辑，保存后生效</span></div>${V.undo?'<div class="template-editor-tools"><button type="button" class="outline-button" data-template-action="undo">撤销应用</button></div>':''}<fieldset ${V.saving?'disabled':''}>${promptMarkup(V.draft,isNew,V.stage)}</fieldset><div class="template-save-area"><p id="template-error" class="template-error" role="alert" ${V.error?'':'hidden'}>${escape(V.error)}</p><p class="template-notice" role="status" ${V.notice?'':'hidden'}>${escape(V.notice)}</p><footer class="template-actions" ${dirty()?'':'hidden'}><button type="button" class="outline-button" data-template-action="cancel" ${V.saving?'disabled':''}>取消</button><button type="submit" class="primary" ${V.saving?'disabled':''}>${V.saving?'保存中…':'保存'}</button></footer></div></form>${V.aiOpen?panelMarkup():''}</div>`;
 }
 function rulesPage(){
  const rows=Object.entries(typeRules.draft).map(([name,kind],i)=>`<div class="template-rule-row"><label for="classroom-template-${i}">${escape(name)}</label><select id="classroom-template-${i}" class="learning-import-select" name="${escape(name)}">${choicesMarkup(typeRules.settings.note_types,kind)}</select></div>`).join('');
  return `<form id="template-type-rules" aria-busy="${V.saving}">
   <div class="template-rule-head" aria-hidden="true"><span>课堂类型</span><span>讲解与笔记方案</span></div>
   ${rows?`<fieldset aria-label="课堂类型与讲解和笔记方案" ${V.saving?'disabled':''}>${rows}</fieldset>`:'<p class="template-rules-empty">已保存的课表没有明确的课堂类型。可导入标有课堂类型的课表，或手动添加课程安排。</p>'}
   <p id="template-error" class="template-error" role="alert" ${V.error?'':'hidden'}>${escape(V.error)}</p>
   <footer class="template-actions" ${rulesDirty()?'':'hidden'}>
    <button type="button" class="outline-button" data-template-action="cancel-rules" ${V.saving?'disabled':''}>取消</button>
    <button type="submit" class="primary" ${V.saving?'disabled':''}>${V.saving?'保存中…':'保存'}</button>
   </footer>
  </form>`;
 }
 function resetRules(settings){
  typeRules.settings=settings;
  const names=root.StudyDesktop?Object.keys(settings.class_type_defaults):settings.timetable_class_types;
  typeRules.draft=Object.fromEntries(names.map(name=>[
   name,defaultTypeFor(name,settings.class_type_defaults)||'concepts'
  ]));
  rememberSettings(settings);
 }
 const calendarSurface=mode=>settingsCategories.some(([id])=>id===mode);
 function settingsHeading(){
  const label=settingsCategories.find(([key])=>key===categoryForMode(V.mode))[1];
  const campus=['calendar','timetable','courses'].includes(V.mode)?root.Campus?.button(V.mode)||'':'';
  const add=['calendar','timetable','exam'].includes(V.mode)?root.AcademicReferences.addButton(V.mode):'';
  return `<header class="study-settings-heading page-heading">
   <button type="button" class="icon-button settings-directory-button" data-settings-action="directory" aria-label="学习设置目录" aria-expanded="false" aria-controls="settings-directory">${icon('menu')}</button>
   <h1>${label}</h1>
   <div class="settings-heading-actions">${campus}${add}</div>
  </header>`;
 }
 function toggleDirectory(open,restore=true){
  const container=document.querySelector('.study-settings-shell');
  if(!container)return;
  const toggle=container.querySelector('[data-settings-action="directory"]');
  container.classList.toggle('directory-open',open);
  toggle.setAttribute('aria-expanded',String(open));
  container.querySelector('.study-settings-content').inert=open;
  const rail=document.querySelector('.navigation-rail');
  if(rail)rail.inert=open;
  if(open)container.querySelector('.study-settings-nav [aria-current]')?.focus();
  else if(restore)toggle.focus();
 }
 function page(){
  if(!V.data||!V.draft)return '';
  const calendar=calendarSurface(V.mode);
  const tabs=pageNavigationMarkup(V.mode);
  const content=V.mode==='courses'?root.Campus.courses():calendar?root.StudySchedule.markup(V.mode):V.mode==='rules'?rulesPage():promptPage();
  return `<section class="study-settings-shell">
   ${navigationMarkup(V.mode)}
   <button class="settings-mask" type="button" data-settings-action="close-directory" aria-label="关闭设置目录" tabindex="-1"></button>
   <div class="template-page study-settings-content ${calendar?'calendar-settings-content':'timetable-settings-content'} ${tabs?'timetable-category':''}">
    ${settingsHeading()}
    ${tabs?`<header class="timetable-settings-header">${tabs}</header><div class="timetable-settings-body ${calendar?'is-calendar':''}">${content}</div>`:content}
   </div>
  </section>`;
 }
 function paint(){
  const input=document.activeElement?.closest('[data-template-field]');const field=input?.dataset.templateField,start=input?.selectionStart,end=input?.selectionEnd;
  if(inModal){
   const body=document.getElementById('template-modal');
   if(body){body.innerHTML=modalBody();icons();}
  }else if(root.DesktopSettings)root.DesktopSettings.showTemplates();
  else render();
  if(field){const next=document.querySelector(`[data-template-field="${field}"]`);next?.focus({preventScroll:true});if(Number.isInteger(start))next?.setSelectionRange(start,end);}
 }
 function fail(message){V.error=message;const el=document.getElementById('template-error');if(el){el.hidden=!message;el.textContent=message;}else toast(message);}
 function refreshSave(){
  document.querySelector('.template-actions')?.toggleAttribute('hidden',!dirty());
  const notice=document.querySelector('.template-notice');if(notice)notice.hidden=true;
 }
 function stopVoice(){if(recognizer){try{recognizer.stop();}catch{}}}
 function modalBody(){
  const rules=V.mode==='rules';
  return `<div class="template-pages" role="group" aria-label="模板设置">
    <button type="button" data-template-action="desktop-prompts" aria-pressed="${!rules}">编辑模板</button>
    <button type="button" data-template-action="desktop-rules" aria-pressed="${rules}">课堂默认讲法</button>
   </div>
   ${rules?`<p class="school-help">新课件会按课堂类型选用模板。已开始学习的课件保留原来的选择。</p>${rulesPage()}`:promptPage()}`;
 }
 function desktopPage(){
  return `<h2>讲法与笔记模板</h2>${modalBody()}`;
 }
 async function openModal(mode='prompts'){
  if(working()||S.busy||S.threadBusy||root.StudyDesktop?.data?.pending){toast('请等当前操作完成。');return false;}
  if(!inModal&&typeof modal!=='undefined'&&modal?.open)return false;
  const owner=S.user?.id,nextMode=mode==='rules'?'rules':'prompts';
  V.loading=true;
  try{
   const [doc,settings]=await Promise.all([api('/api/templates'),api('/api/learning-settings')]);
   if(S.user?.id!==owner)return false;
   if(V.owner!==owner){V.owner=owner;V.selected='concepts';V.chats={};V.aiOpen=false;}
   V.data=doc;rememberChoices(doc);V.mode=nextMode;resetRules(settings);
   if(!selected())V.selected=doc.templates[0].id;
   V.draft=draftOf(selected());V.stage='learning_prompt';V.aiOpen=false;V.error='';V.notice='';V.undo=null;
  }catch(error){toast(error.message);return false;}
  finally{V.loading=false;}
  inModal=true;
  if(document.getElementById('template-modal')&&typeof modal!=='undefined'&&modal?.open)paint();
  else modalContent('讲法与笔记模板',`<section id="template-modal" class="template-modal">${modalBody()}</section>`);
  return true;
 }
 function allowLeave(){
  if(working()||chat().recording){fail('请等待整理完成，或结束口述。');return false;}
  if(rulesDirty()){fail('请先保存或取消课堂默认讲法的修改。');return false;}
  if(dirty()){fail('请先保存或取消模板修改。');return false;}
  return true;
 }
 async function open(mode='calendar'){
  if(root.DesktopSettings&&!['prompts','rules'].includes(mode))return root.DesktopSettings.open('templates');
  if(working()||S.busy||S.threadBusy||(!root.DesktopSettings&&!canLeave()))return;
  const owner=S.user?.id;
  V.loading=true;
  try{
   const [doc,settings]=await Promise.all([api('/api/templates'),api('/api/learning-settings')]);
   if(calendarSurface(mode))await root.StudySchedule.prepare({keepView:true});
   if(S.user?.id!==owner)return;
   if(V.owner!==owner){V.owner=owner;V.selected='concepts';V.chats={};V.aiOpen=false;}
   V.data=doc;rememberChoices(doc);V.mode=mode;resetRules(settings);
   if(!selected())V.selected=doc.templates[0].id;
   V.draft=draftOf(selected());V.error='';V.notice='';V.undo=null;
  }catch(error){if(root.DesktopSettings)throw error;toast(error.message);return;}
  finally{V.loading=false;}
  if(root.DesktopSettings){V.stage='learning_prompt';V.aiOpen=false;paint();return true;}
  S.view='templates';S.note=null;S.editing=false;closeDrawer();render();resetScroll();return true;
 }
 async function send(){
  const state=chat();if(working()||state.recording)return;
  if(!state.message.trim()&&!state.files.length){state.error='请描述你的想法，或添加文件。';paint();return;}
  const request=state.message,files=state.files.map(file=>({...file})),owner=S.user?.id,key=V.selected,stage=V.stage;
  const draft=V.draft[stage];
  const current=state.proposal&&draft===state.proposal.basePrompt?state.proposal.prompt:draft;
  const payload={name:V.draft.name,stage,current_prompt:current,request,attachments:files,history:historyFor(state.messages)};
  state.busy=true;state.error='';paint();
  try{
   const result=await api('/api/templates/assist',payload);if(S.user?.id!==owner||V.selected!==key)return;
   state.messages.push({role:'user',content:[request,...files.map(file=>'附件：'+file.filename)].filter(Boolean).join('\n')},{role:'assistant',content:result.reply});
   state.message='';state.files=[];state.proposal=result.prompt?{...result,basePrompt:draft}:null;
  }catch(error){state.error=error.message;}
  finally{state.busy=false;paint();document.querySelector('.template-ai-history')?.scrollTo({top:100000,behavior:'smooth'});}
 }
 function voice(){
  const state=chat();if(state.recording){stopVoice();return;}
  const Recognition=root.SpeechRecognition||root.webkitSpeechRecognition;if(!Recognition){state.error='可用系统听写将口述填入输入框。';paint();return;}
  const session=new Recognition(),base=state.message;recognizer=session;
  session.lang='zh-CN';session.continuous=true;session.interimResults=true;
  session.onstart=()=>{state.recording=true;state.error='';paint();};
  session.onresult=event=>{
   let transcript='';for(let i=0;i<event.results.length;i++)transcript+=event.results[i][0].transcript;
   state.message=[base,transcript].filter(Boolean).join('\n');const input=document.querySelector('[data-template-field="message"]');if(input)input.value=state.message;
  };
  session.onerror=event=>{state.error=event.error==='not-allowed'?'请允许麦克风访问，或使用系统听写输入。':'语音转写暂不可用，可使用系统听写或直接输入。';};
  session.onend=()=>{state.recording=false;if(recognizer===session)recognizer=null;paint();};
  state.recording=true;paint();
  try{session.start();}catch{state.recording=false;recognizer=null;state.error='无法开始口述，可使用系统听写输入。';paint();}
 }
 function install(){
  if(installed)return;installed=true;
  const base={notePage,header,statusPanel,canLeave};
  notePage=function(){return S.view==='templates'?page():base.notePage();};header=function(){return S.view==='templates'?'':base.header();};statusPanel=function(){return S.view==='templates'?'':base.statusPanel();};
  canLeave=function(){
   if((inModal||root.DesktopSettings)&&editingHere())return allowLeave();
   if(S.view==='templates'){
    if(calendarSurface(V.mode)&&!root.StudySchedule.canLeave())return false;
    if(working()||chat().recording){fail('请等待整理完成，或结束口述。');return false;}
    if(rulesDirty()){fail('请先保存或取消课程类型设置。');return false;}
    if(dirty()){fail('请先保存或取消模板修改。');return false;}
   }
   return base.canLeave();
  };
  document.addEventListener('click',event=>{
   if(!inModal||!event.target.closest('[data-action="close-modal"]'))return;
   if(!allowLeave()){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  if(typeof modal!=='undefined'&&modal?.addEventListener){
   modal.addEventListener('cancel',event=>{if(inModal&&!allowLeave())event.preventDefault();});
   modal.addEventListener('close',()=>{
    if(!inModal)return;
    inModal=false;stopVoice();V.aiOpen=false;
    root.StudyDesk?.updateKindPicker();
   });
  }
  document.addEventListener('click',async event=>{
   const node=event.target.closest('[data-settings-action]');if(!node||working())return;
   event.preventDefault();event.stopImmediatePropagation();
   const {settingsAction,mode,category}=node.dataset;
   if(settingsAction==='directory'||settingsAction==='close-directory'){toggleDirectory(settingsAction==='directory');return;}
   if(settingsAction==='category'){
    const mobile=node.closest('.directory-open');
    if(mobile)toggleDirectory(false);
    if(category!==V.mode&&!await open(category))return;
    if(mobile){document.querySelector('.settings-directory-button')?.focus();return;}
    document.querySelector(`[data-settings-action="category"][data-category="${category}"]`)?.focus();
   }else if(settingsAction==='mode'&&mode!==V.mode){
    if(await open(mode))document.querySelector(`.timetable-page-navigation [data-mode="${mode}"]`)?.focus();
   }
  },true);
  root.matchMedia?.('(max-width:768px)').addEventListener('change',()=>toggleDirectory(false,false));
  document.addEventListener('keydown',event=>{
   if(event.key==='Escape'&&document.querySelector('.study-settings-shell.directory-open'))toggleDirectory(false);
  });
  document.addEventListener('pointerdown',event=>{document.querySelectorAll('.settings-action-menu[open]').forEach(menu=>{if(!menu.contains(event.target))menu.removeAttribute('open');});},true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape')document.querySelectorAll('.settings-action-menu[open]').forEach(menu=>menu.removeAttribute('open'));});
  document.addEventListener('input',event=>{
   const field=event.target.dataset?.templateField;if(!field||!editingHere())return;
   if(field==='message')chat().message=event.target.value;
   else {
    V.draft[field]=event.target.value;V.notice='';refreshSave();
    if(field==='name'){const choice=document.querySelector('[data-template-picker] option[value=""]');if(choice)choice.textContent=V.draft.name||'新模板';}
    else event.target.previousElementSibling.textContent=event.target.value+'\n';
   }
  });
  document.addEventListener('click',event=>{
   if(!inModal||!event.target.closest('[data-action="close-modal"]'))return;
   if(!allowLeave()){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  if(typeof modal!=='undefined'&&modal?.addEventListener){
   modal.addEventListener('cancel',event=>{if(inModal&&!allowLeave())event.preventDefault();});
   modal.addEventListener('close',()=>{
    if(!inModal)return;
    inModal=false;stopVoice();V.aiOpen=false;
    root.StudyDesk?.updateKindPicker();
   });
  }
  document.addEventListener('click',async event=>{
   const button=event.target.closest('[data-template-action]');if(!button)return;
   event.preventDefault();event.stopImmediatePropagation();const action=button.dataset.templateAction;button.closest('.settings-action-menu')?.removeAttribute('open');
   if(action==='ai-toggle'||(action==='edit-ai'&&V.aiOpen)){
    V.aiOpen=false;stopVoice();paint();
    document.querySelector('[data-template-action="edit-ai"]')?.focus();
    return;
   }
   if(action==='open'){await open();return;}
   if(working())return;
   try{
    if(action==='desktop-prompts'||action==='desktop-rules'){
     if(!allowLeave())return;
     const target=action==='desktop-prompts'?'prompts':'rules';
     return await (inModal?openModal(target):open(target));
    }
    if(action==='manual-edit')document.querySelector('.template-prompt')?.focus();
    else if(action==='edit-ai'){V.aiOpen=true;paint();document.querySelector('[data-template-field="message"]')?.focus();}
    else if(action==='stage'){
     if(chat().recording||V.stage===button.dataset.stage)return;
     V.stage=button.dataset.stage;V.undo=null;V.error='';paint();
     document.querySelector('[data-template-action="stage"][aria-pressed="true"]')?.focus();
    }
    else if(action==='new'){
     if(!canLeave())return;
     V.selected='';V.draft=draftOf({});V.stage='learning_prompt';V.error='';V.notice='';V.undo=null;
     for(const stage of Object.keys(stages))delete V.chats[chatKey('',stage)];
     V.aiOpen=false;paint();document.querySelector('[data-template-field="name"]')?.focus();
    }else if(action==='cancel-rules'){
     resetRules(typeRules.settings);V.error='';paint();
    }else if(action==='cancel'){
     const doc=await api('/api/templates');V.data=doc;rememberChoices(doc);if(!selected())V.selected=doc.templates[0].id;
     V.draft=draftOf(selected());V.error='';V.notice='';V.undo=null;paint();
    }else if(action==='attach')document.getElementById('template-attachments')?.click();
    else if(action==='remove-file'){chat().files.splice(Number(button.dataset.index),1);paint();}
    else if(action==='send')await send();
    else if(action==='voice')voice();
    else if(action==='apply'){
     const proposal=chat().proposal;if(!proposal)return;
     V.undo=draftOf(V.draft);V.draft[V.stage]=proposal.prompt;if(!V.selected&&!V.draft.name.trim())V.draft.name=proposal.name;
     V.error='';V.notice='';paint();
    }else if(action==='undo'&&V.undo){V.draft=V.undo;V.undo=null;paint();}
   }catch(error){fail(error.message);}
  },true);
  document.addEventListener('change',async event=>{
   if(event.target.hasAttribute('data-template-picker')){
    if(!canLeave()){event.target.value=V.selected;return;}
    V.selected=event.target.value;V.draft=draftOf(selected());V.stage='learning_prompt';V.error='';V.notice='';V.undo=null;
    paint();document.querySelector('[data-template-picker]')?.focus();return;
   }
   if(event.target.form?.id==='template-type-rules'){
    typeRules.draft[event.target.name]=event.target.value;
    document.querySelector('#template-type-rules .template-actions')?.toggleAttribute('hidden',!rulesDirty());
    fail('');
    return;
   }
   if(event.target.id!=='template-attachments')return;
   const state=chat(),incoming=[...event.target.files];
   if(state.files.length+incoming.length>3){state.error='每次最多添加 3 份附件。';paint();return;}
   if(incoming.some(file=>file.size>5*1024*1024)){state.error='每份附件最多 5 MB。';paint();return;}
   V.loading=true;
   try{const read=await Promise.all(incoming.map(async file=>({filename:file.name,file:await readUpload(file)})));state.files.push(...read);state.error='';}
   catch(error){state.error=error.message;}
   finally{V.loading=false;paint();}
  });
  document.addEventListener('keydown',event=>{
   if(event.target.dataset?.templateField==='message'&&(event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();event.stopImmediatePropagation();send();}
  },true);
  document.addEventListener('submit',async event=>{
   if(event.target.id==='template-type-rules'){
    event.preventDefault();event.stopImmediatePropagation();
    if(working()||!rulesDirty())return;
    const {etag,templates_etag,timetable_etag,class_type_defaults}=typeRules.settings;
    const rules=Object.create(null);
    for(const [name,kind] of Object.entries(typeRules.draft)){
     if(kind!==(defaultTypeFor(name,class_type_defaults)||'concepts'))rules[name]=kind;
    }
    V.saving=true;V.error='';paint();
    try{resetRules(await api('/api/learning-settings',{etag,templates_etag,timetable_etag,class_type_defaults:rules,...(root.StudyDesktop?{rule_scope:'materials'}:{})}));}
    catch(error){V.error=error.message;}
    finally{V.saving=false;paint();}
    if(!V.error){
     if(root.StudyDesktop&&['original','materials'].includes(S.view)){
      try{await root.StudyDesktop.studyData();root.StudyDesk.updateKindPicker();}
      catch{toast('默认讲法已保存，重新打开课件后生效。');return;}
     }
     toast('已保存');
    }
    return;
   }
   if(event.target.id!=='learning-template-form')return;event.preventDefault();event.stopImmediatePropagation();if(working())return;
   if(!V.draft.name.trim()){fail('请填写模板名称。');return;}
   const missing=Object.keys(stages).find(stage=>!V.draft[stage].trim());
   if(missing){V.stage=missing;V.undo=null;paint();fail('请填写'+stages[missing]+' Prompt。');return;}
   V.saving=true;V.error='';paint();
   try{
    const doc=await api('/api/templates',{id:V.selected,etag:V.data.etag,template:V.draft});const previous=V.selected||'new';V.data=doc;V.selected=doc.saved_id;rememberChoices(doc);V.draft=draftOf(selected());V.undo=null;V.notice='已保存';
    if(previous==='new')for(const stage of Object.keys(stages)){
     V.chats[chatKey(V.selected,stage)]=V.chats[chatKey('',stage)];
     delete V.chats[chatKey('',stage)];
    }
   }catch(error){V.error=error.message;}
   finally{V.saving=false;paint();}
  },true);
  window.addEventListener('beforeunload',event=>{if(editingHere()&&(working()||(calendarSurface(V.mode)&&(root.StudySchedule.dirty()||root.StudySchedule.busy()))||dirty()||rulesDirty()||chat().recording||chat().message.trim()||chat().files.length)){event.preventDefault();event.returnValue='';}});
 }
 root.StudyTemplates={install,open,openModal,prepare,allowLeave,desktopPage,defaultTypeFor,options,suggestImport,templateName,actionMenuMarkup};
})(typeof window==='undefined'?{}:window);
