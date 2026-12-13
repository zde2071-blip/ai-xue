/* Local workspace setup conversation. Import results use the same calendar rules as Settings. */
(function(root){
 'use strict';
 const steps=['model','calendar','timetable','done'];
 const labels={model:'AI 服务',calendar:'校历',timetable:'课表'};
 const titles={model:'连接本机 Agent',calendar:'导入校历',timetable:'导入课表',done:'可以开始学习了'};
 const prompts={
  model:'选择已在终端登录的 Agent。验证只发送一条测试消息，学习时会使用该账户处理课件和问题。',
  calendar:'可以上传校历截图、PDF，或粘贴学校提供的日历订阅链接。',
  timetable:'可以上传课表截图、PDF，或粘贴学校提供的课表订阅链接。',
  done:'从本周课表选一节课，或直接导入手边的课件。'
 };
 const key=id=>'study-onboarding-'+id;
 const read=id=>{try{return JSON.parse(localStorage.getItem(key(id))||'null');}catch{return null;}};
 const remember=(id,step,open)=>localStorage.setItem(key(id),JSON.stringify({step,open}));
 const dialog=()=>document.querySelector('#study-onboarding');
 const refs=()=>root.AcademicReferences;
 let flow=null;
 const live=f=>flow===f&&S.user?.id===f.owner;
 const attr=disabled=>disabled?'disabled':'';
 function go(f,step){
  Object.assign(f,{step,file:null,url:'',review:null,error:'',promptSent:false});
  remember(f.owner,step,true);
 }
 function next(f){go(f,steps[steps.indexOf(f.step)+1]);}
 function say(f,author,text){f.messages.push({author,text});}
 function pause(f){
  if(f.busy)return;
  remember(f.owner,f.step==='model'?f.afterModel:f.step,false);
  flow=null;
  dialog().close();
  dialog().replaceChildren();
 }
 function modelFields(f){
  const agents=f.ai.agents.filter(a=>a.installed);
  const selected=agents.find(a=>a.id===f.ai.agent)||agents[0];
  return `<form data-onboarding-form="model" class="onboarding-model"><fieldset ${attr(f.busy)}>
    ${agents.length?agents.map(a=>`<label>
     <span class="agent-icon">${icon(a.id==='claude'?'asterisk':'square-terminal')}</span>
     <span class="agent-description"><strong>${esc(a.name)}</strong><small>${a.id==='claude'?'仅文字':'文字与图片'}</small></span>
     <input type="radio" name="agent" value="${esc(a.id)}" ${a===selected?'checked':''}>
    </label>`).join(''):'<p>未检测到 Agent。请安装并登录 Codex CLI 或 Claude Code。</p>'}
    <div class="onboarding-buttons">
     <button type="button" class="text-button" data-onboarding-action="reload">${icon('refresh-cw')}重新检测</button>
     ${agents.length?'<button type="submit" class="primary">验证并使用</button>':''}
    </div></fieldset></form>`;
 }
 function campusEntry(f){
  if(f.step==='done'||f.review||f.file||f.busy||f.promptSent)return '';
  return `<div class="onboarding-campus" ${f.url?'hidden':''}>
   <span>${icon('graduation-cap')}<span>西浦学生可以一次导入校历、课表和课程</span></span>
   <button type="button" class="outline-button" data-onboarding-action="campus">连接西浦</button>
  </div>`;
 }
 function assetForm(f){
  const accept='.png,.jpg,.jpeg,.webp,.gif,.pdf,.docx,.pptx,.md,.txt';
  return `<form data-onboarding-form="asset" class="onboarding-composer">
   ${f.file?`<div class="onboarding-file">${icon('paperclip')}<span>${esc(f.file.name)}</span><button class="icon-button" type="button" data-onboarding-action="clear-file" aria-label="移除附件" ${attr(f.busy)}>${icon('x')}</button></div>`:''}
   <div class="onboarding-input-row">
    <input type="file" id="onboarding-file" accept="${accept}" hidden ${attr(f.busy)}>
    <button type="button" class="outline-button" data-onboarding-action="attach" ${attr(f.busy)}>${icon('paperclip')}添加附件</button>
    <input name="url" aria-label="${labels[f.step]}订阅链接" placeholder="粘贴${labels[f.step]}订阅链接" value="${esc(f.url)}" ${attr(f.busy)}>
    <button type="submit" class="primary" ${attr(f.busy)}>发送 ${icon('arrow-up')}</button>
   </div>
   <button type="button" class="text-button onboarding-skip" data-onboarding-action="skip" ${attr(f.busy)}>跳过${labels[f.step]}</button>
  </form>`;
 }
 function rowText(row){
  if(row.course)return [row.course,row.class_type,['','周一','周二','周三','周四','周五','周六','周日'][row.weekday],row.time,row.weeks?.length?'Week '+refs().formatWeeks(row.weeks):''].filter(Boolean).join(' · ');
  if(row.title)return [row.title,row.date,row.end?row.start+'–'+row.end:row.start,row.location].filter(Boolean).join(' · ');
  return [row.label||(row.week!=null?'Week '+row.week:({break:'假期',exam:'考试期',nonteaching:'非教学安排'}[row.kind]||'日期安排')),row.start+' 至 '+row.end].join(' · ');
 }
 function reviewRows(rows){
  if(!rows.length)return '';
  const list=values=>`<ul class="onboarding-result-list">${values.map(row=>`<li>${esc(rowText(row))}</li>`).join('')}</ul>`;
  return list(rows.slice(0,5))+(rows.length>5?`<details><summary>查看其余 ${rows.length-5} 项</summary>${list(rows.slice(5))}</details>`:'');
 }
 function reviewMarkup(f){
  const {result,subscription,filename,attachment}=f.review;
  const rows=subscription?[...result.calendar,...result.timetable,...result.events]:result.rows;
  const source=subscription?f.calendar.sources.find(s=>s.type==='subscription'&&s.kind===f.step&&s.url===result.source.url):refs().matchingSource(f.calendar,f.step,result);
  return `<section class="onboarding-review" aria-label="核对导入结果">
   <strong>${esc(subscription?result.source.name:labels[f.step])}</strong>
   ${f.step==='timetable'&&!subscription?`<p>${esc(refs().timetablePlacement(result.semester||source?.semester))}</p>`:''}
   ${source?'<p>保存后会更新同一来源的安排。</p>':''}
   ${result.incomplete?'<p>有部分内容未能确认，请对照原件。</p>':''}
   ${result.reply||result.notice?`<p>${esc(result.reply||result.notice)}</p>`:''}
   ${/^image\/(png|jpeg|webp|gif)$/.test(attachment?.mime)?`<details class="onboarding-original"><summary>查看刚发送的图片</summary><img src="data:${attachment.mime};base64,${attachment.file}" alt="${esc(filename)}"></details>`:''}
   ${reviewRows(rows)}
   <div class="onboarding-review-actions"><button class="outline-button" data-onboarding-action="retry" ${attr(f.busy)}>重新发送</button>
    <button class="primary" data-onboarding-action="confirm" ${attr(f.busy)}>确认并保存</button></div>
  </section>`;
 }
 function draw(f){
  const el=dialog();
  el.innerHTML=`<header class="onboarding-header"><h2 id="onboarding-title">${titles[f.step]}</h2>
    <button class="text-button" data-onboarding-action="pause" ${attr(f.busy)}>${f.step==='done'?'关闭':'稍后设置'}</button></header>
   <ol class="onboarding-steps" aria-label="设置步骤">${steps.slice(0,-1).map((step,i)=>`<li class="${i<steps.indexOf(f.step)?'is-done':''}" ${step===f.step?'aria-current="step"':''}><span>${i<steps.indexOf(f.step)?icon('check'):i+1}</span>${labels[step]}</li>`).join('')}</ol>
   <div class="onboarding-chat" aria-label="引导对话">
    ${f.messages.map(m=>`<div class="onboarding-turn ${m.author==='user'?'onboarding-user':''}">${m.author==='user'?'':icon('sparkles')}<p>${esc(m.text)}</p></div>`).join('')}
    ${f.promptSent?'':`<p class="onboarding-copy">${esc(prompts[f.step])}</p>`}
    ${f.review?reviewMarkup(f):''}
    ${f.busy?`<p class="onboarding-status" role="status">${icon('loader-circle')}${esc(f.busy)}</p>`:''}
    <p class="onboarding-error" role="alert" ${f.error?'':'hidden'}>${esc(f.error)}</p>
   </div>
   ${f.step==='model'?(f.ai?modelFields(f):f.error?'<button class="outline-button onboarding-retry" data-onboarding-action="reload">重试</button>':''):
    f.step==='done'?'<footer class="onboarding-finish"><button class="primary" data-onboarding-action="finish">开始学习</button></footer>':
    f.review?'':f.calendar?assetForm(f):f.error?'<button class="outline-button onboarding-retry" data-onboarding-action="reload">重试</button>':''}
   ${campusEntry(f)}`;
  if(!el.open)el.showModal();
  icons();
  const chat=el.querySelector('.onboarding-chat');
  chat.scrollTop=f.review?chat.querySelector('.onboarding-review').offsetTop-chat.offsetTop:chat.scrollHeight;
  if(!f.busy&&!f.review){
   const focus=f.step==='model'?'input[name="agent"]:checked,[data-onboarding-action="reload"]':'[data-onboarding-action="attach"],[data-onboarding-action="finish"]';
   el.querySelector(focus)?.focus({preventScroll:true});
  }
 }
 function report(f,message,hint=false){
  if(!live(f))return;
  const box=dialog().querySelector('.onboarding-error');
  f.error=hint?'':message;box.hidden=!message;box.textContent=message;box.classList.toggle('onboarding-hint',hint);
 }
 async function load(f){
  f.error='';f.busy='正在读取设置…';draw(f);
  try{
   if(f.step==='model'){f.ai=await api('/api/ai');}
   else if(f.step!=='done')f.calendar=await api('/api/calendar');
  }catch(error){f.error=error.message;}
  finally{if(live(f)){f.busy='';draw(f);}}
 }
 async function open({automatic=false}={}){
  if(!S.user||S.demonstration||dialog().open||modal.open||S.busy||S.threadBusy)return;
  const owner=S.user.id,saved=read(owner);
  if(automatic&&(saved?!saved.open:owner!=='local'||S.settings.connected))return;
  let step=saved?.step==='exam'?'done':steps.includes(saved?.step)&&(saved.step!=='done'||saved.open)?saved.step:'model';
  const afterModel=step==='model'?'calendar':step;
  if(!S.settings.connected)step='model';
  else if(step==='model')step='calendar';
  flow={owner,step,afterModel,messages:[],busy:'',error:'',file:null,url:'',review:null};
  remember(owner,afterModel,true);
  await load(flow);
 }
 async function connect(f,form){
  const agent=form.elements.agent?.value;
  if(!agent){report(f,'请选择本机 Agent。');return;}
  f.busy='正在验证连接…';
  const fieldset=form.querySelector('fieldset'),pause=dialog().querySelector('[data-onboarding-action="pause"]');
  const campus=dialog().querySelector('[data-onboarding-action="campus"]');
  if(campus)campus.disabled=true;
  fieldset.disabled=pause.disabled=true;report(f,f.busy,true);
  try{
   const result=await api('/api/ai/connect',{agent});
   if(!live(f))return;
   S.settings={...S.settings,...result};
   say(f,'assistant','已连接 '+result.model+'。');
   go(f,f.afterModel);await load(f);
  }catch(error){report(f,error.message);}
  finally{if(live(f)){f.busy='';fieldset.disabled=pause.disabled=false;if(campus)campus.disabled=false;}}
 }
 function selectFile(f,files){
  if(f.busy||f.review||!f.calendar||f.step==='done'||!files.length)return;
  if(files.length!==1){report(f,'请一次发送一份文件。');return;}
  f.file=files[0];f.url='';f.error='';draw(f);
 }
 async function send(f){
  if(!f.file&&!f.url){report(f,'请添加文件或粘贴订阅链接。');return;}
  f.busy=f.file?'正在识别附件…':'正在读取订阅…';
  f.error='';
  if(!f.promptSent){say(f,'assistant',prompts[f.step]);f.promptSent=true;}
  say(f,'user',f.file?f.file.name:labels[f.step]+'订阅链接');draw(f);
  try{
   if(f.file){
    const attachment=await refs().attachment(f.file);
    const result=await api('/api/calendar/import',{kind:f.step,attachments:[attachment]});
    if(!result.rows.length)throw new Error(result.reply||'没有识别到安排，请换一张清晰的图片或文件。');
    f.review={result,attachment,filename:attachment.filename};
   }else{
    const url=f.url.replace(/^webcal:\/\//i,'https://');
    const existing=f.calendar.sources.find(row=>row.type==='subscription'&&row.kind===f.step&&row.url===url);
    const result=await refs().readSubscription(existing||{url,kind:f.step});
    if(!result.calendar.length&&!result.timetable.length&&!result.events.length)throw new Error('订阅中没有读到安排，请核对链接。');
    f.review={result,subscription:true};
   }
  }catch(error){f.error=error.message;}
  finally{if(live(f)){f.busy='';draw(f);}}
 }
 async function confirm(f){
  f.busy='正在保存…';f.error='';draw(f);
  try{
   const {result,subscription,attachment,filename}=f.review;
   const draft={...structuredClone(f.calendar),referenceFiles:[]};
   if(subscription)refs().stageSubscription(draft,result,draft.sources.find(s=>s.type==='subscription'&&s.kind===f.step&&s.url===result.source.url));
   else refs().stageImport(draft,f.step,result,[attachment],filename);
   const {referenceFiles,...document}=draft;
   f.calendar=await api('/api/calendar',{...document,reference_files:referenceFiles});
   say(f,'assistant','已保存'+labels[f.step]+'。');
   next(f);
   root.StudyLearningHome?.updateCalendar(f.calendar);
  }catch(error){
   f.error=error.message;
   if(error.status===409){
    try{const latest=await api('/api/calendar');if(latest.etag!==f.calendar.etag){f.calendar=latest;f.error='日历在别处更新过。已读取最新版，请重新核对，再确认保存。';}}
    catch{/* Keep the reviewed import available for retry. */}
   }
  }finally{if(live(f)){f.busy='';draw(f);}}
 }
 function install(){
  const el=dialog();
  el.addEventListener('cancel',event=>{event.preventDefault();if(flow)pause(flow);});
  el.addEventListener('submit',async event=>{
   event.preventDefault();event.stopPropagation();
   const f=flow;if(!f||f.busy)return;
   if(event.target.dataset.onboardingForm==='model')await connect(f,event.target);
   else await send(f);
  });
  el.addEventListener('click',async event=>{
   const action=event.target.closest('[data-onboarding-action]')?.dataset.onboardingAction;
   const f=flow;if(!action||!f||f.busy)return;
   if(action==='attach'){el.querySelector('#onboarding-file').click();return;}
   if(action==='confirm'){await confirm(f);return;}
   if(action==='pause'||action==='finish'){pause(f);return;}
   if(action==='reload'){await load(f);return;}
   if(action==='campus'){
    pause(f);
    if(await root.StudyTemplates.open('timetable'))await root.Campus.open('timetable');
    return;
   }
   if(action==='skip'){if(!f.promptSent)say(f,'assistant',prompts[f.step]);say(f,'assistant','已跳过'+labels[f.step]+'，之后可以在学习设置里补上。');next(f);}
   if(action==='clear-file'){f.file=null;f.error='';}
   if(action==='retry'){f.review=null;f.error='';}
   draw(f);
  });
  el.addEventListener('change',event=>{
   const f=flow;if(!f||f.busy)return;
   const input=event.target;
   if(input.id==='onboarding-file')selectFile(f,[...input.files]);
  });
  el.addEventListener('input',event=>{
   if(!flow||event.target.name!=='url')return;
   flow.url=event.target.value.trim();
   const school=el.querySelector('.onboarding-campus');
   if(school)school.hidden=!!flow.url;
   if(flow.url&&flow.file){flow.file=null;el.querySelector('.onboarding-file')?.remove();}
  });
  el.addEventListener('paste',event=>{
   if(!el.querySelector('[data-onboarding-form="asset"]'))return;
   const files=[...(event.clipboardData?.files||[])].filter(file=>file.type.startsWith('image/'));
   if(files.length){event.preventDefault();selectFile(flow,files);}
  });
  el.addEventListener('dragover',event=>{if(el.querySelector('[data-onboarding-form="asset"]'))event.preventDefault();});
  el.addEventListener('drop',event=>{
   if(!el.querySelector('[data-onboarding-form="asset"]'))return;
   event.preventDefault();selectFile(flow,[...(event.dataTransfer?.files||[])]);
  });
 }
 root.StudyOnboarding={install,open,isOpen:()=>dialog().open};
})(window);
