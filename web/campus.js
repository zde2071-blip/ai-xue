/* The extension sends structured classes to the requesting document once. */
(function(root){
 'use strict';
 const dialog=document.getElementById('campus-dialog');
 const schedule=root.StudySchedule;
 let job=null;
 const button=kind=>`<button type="button" class="outline-button" data-campus="${kind}">${kind==='calendar'?'西浦校历':'连接西浦'}</button>`;
 const slot=row=>[row.class_type,'周'+'一二三四五六日'[row.weekday-1],row.time,row.weeks.length?'第 '+AcademicReferences.formatWeeks(row.weeks)+' 周':'每周'].filter(Boolean).join(' · ');
 function courses(){
  const doc=schedule.manager();
  const sources=new Map(doc.sources.map(s=>[s.id,s]));
  const rows=doc.course_choices.map(code=>{
   const classes=doc.timetable.filter(r=>sources.get(r.source_id)?.visible!==false&&r.course.replace(/\s/g,'').toUpperCase()===code.toUpperCase());
   const name=classes.map(r=>sources.get(r.source_id)?.course_titles?.[code]).find(Boolean);
   return `<section><h3>${esc(code)} ${esc(name||'')}</h3>${classes.map(r=>`<p>${esc([r.semester,slot(r)].filter(Boolean).join(' · '))}</p>`).join('')}</section>`;
  }).join('');
  return `<div class="campus-list"><header><h2>课程</h2>${button('courses')}</header>${rows||'<p>连接西浦或导入课表后，这里会列出课程和上课时间。</p>'}</div>`;
 }
 function frame(body){
  dialog.innerHTML=`<header><h2 id="campus-title">西交利物浦大学</h2><button type="button" class="icon-button" data-campus-close aria-label="关闭">${icon('x')}</button></header>${body}<div id="campus-error" role="alert"></div>`;
  icons();
 }
 function error(message){dialog.querySelector('#campus-error').textContent=message;}
 function cancel(){
  clearTimeout(job?.timer);
  document.dispatchEvent(new Event('aixue:cancel-campus'));
  job=null;
 }
 function login(){
  const {options}=job;
  if(!options.term){frame('<p>尚未收录当前学年的西浦校历，请使用「添加」导入课表。</p>');return;}
  if(!document.documentElement.dataset.aixueCampus){
   frame(`<p>首次连接需要安装 AI 学校园助手。扩展只在你点击登录后读取 e-Bridge 课表，不接收密码。</p>
    <ol><li><a href="/api/campus/extension" download>下载校园助手</a>，解压到固定目录。</li>
    <li>在 Chrome 或 Edge 的扩展管理页开启开发者模式，选择「加载已解压的扩展程序」，选中该目录。</li>
    <li>刷新 AI 学，在这里登录西浦。</li></ol>`);
   return;
  }
  frame(`<p>在学校页面完成登录。如果没有自动跳转，请打开 My Timetable。仅导入课表中的课程与时间，同时补齐西浦校历。</p>
   <label>学期 <select id="campus-term">${options.terms.map(t=>`<option value="${t}" ${t===options.term?'selected':''}>2026/27 第 ${t.slice(-1)} 学期</option>`).join('')}</select></label>
   <footer><button type="button" id="campus-connect" data-request="${crypto.randomUUID()}" class="primary">登录 e-Bridge</button></footer>`);
 }
 async function preview(current){
  frame('<p role="status">正在核对安排…</p>');
  try{
   const result=await api('/api/campus/preview',current.data);
   if(job!==current)return;
   const classes=result.classes.length>0;
   const rows=classes?result.classes.map(r=>[r.course,result.titles[r.course],slot(r)].filter(Boolean).join(' · ')):
     result.calendar.map(r=>r.start+' – '+r.end+'　'+r.label);
   frame(`<p>${classes?esc(current.data.term)+' · '+new Set(result.classes.map(r=>r.course)).size+' 门课程，'+rows.length+' 项安排':'2026/27 学年 · 两个学期'} · <a href="${esc(current.options.pdf)}" target="_blank" rel="noopener noreferrer">校历原文</a></p>
    <div class="campus-preview">${rows.map(r=>`<p>${esc(r)}</p>`).join('')}</div>
    <p>${result.existing?'将更新这份西浦来源，包括其中的手动修改。':'将新增西浦来源。'}其他来源保留。</p>
    <footer><button class="outline-button" data-campus-close>取消</button><button class="primary" data-campus-save>确认导入</button></footer>`);
  }catch(e){if(job===current)frame('<p role="alert">'+esc(e.message)+'</p>');}
 }
 document.addEventListener('click',async event=>{
  const target=event.target.closest('[data-campus]');
  if(!target||!schedule.canLeave())return;
  const current=job={data:{etag:schedule.manager().etag}};
  frame('<p>正在读取学期…</p>');dialog.showModal();
  try{
   current.options=await api('/api/campus');
   if(job!==current)return;
   if(target.dataset.campus==='calendar')await preview(current);else login();
  }catch(e){if(job===current)frame('<p role="alert">'+esc(e.message)+'</p>');}
 });
 dialog.addEventListener('cancel',e=>{if(job?.saving)e.preventDefault();});
 dialog.addEventListener('close',cancel);
 dialog.addEventListener('click',async event=>{
  const current=job;
  if(!current||current.saving)return;
  if(event.target.closest('[data-campus-close]')){dialog.close();return;}
  const connect=event.target.closest('#campus-connect');
  if(connect&&event.isTrusted){
   current.request=connect.dataset.request;
   current.data.term=dialog.querySelector('select').value;
   dialog.querySelector('select').disabled=connect.disabled=true;
   connect.textContent='等待学校登录…';
   current.timer=setTimeout(()=>{if(job===current){cancel();job=current;login();error('等待超时，请重新登录。');}},600000);
  }
  if(event.target.closest('[data-campus-save]')){
   current.saving=true;
   dialog.querySelectorAll('button').forEach(b=>b.disabled=true);
   try{
    await api('/api/campus/save',current.data);
    await schedule.prepare();
    root.StudyLearningHome.updateCalendar(schedule.manager());
    if(current.data.term){
     const manager=schedule.manager();
     root.AcademicCalendar.focusImported(manager,'timetable',[],manager.sources.find(s=>s.id==='ebridge-'+current.data.term));
    }
    schedule.paint();dialog.close();toast('已导入西浦安排');
   }catch(e){error(e.message);}
   finally{current.saving=false;dialog.querySelectorAll('button').forEach(b=>b.disabled=false);}
  }
 });
 document.addEventListener('aixue:campus',event=>{
  let msg;
  try{msg=JSON.parse(event.detail);}catch{return;}
  if(!job?.request||msg?.request!==job.request||!dialog.open)return;
  if(msg.type==='waiting')return;
  clearTimeout(job.timer);job.request=null;
  if(msg.type!=='complete'||!Array.isArray(msg.classes)){login();error('未取得课表，请重新连接。');return;}
  job.data.classes=msg.classes;
  preview(job);
 });
 root.Campus={courses,button};
})(window);
