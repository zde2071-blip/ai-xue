/* The extension sends structured classes to the requesting document once. */
(function(root){
 'use strict';
 const dialog=document.getElementById('campus-dialog');
 const schedule=root.StudySchedule;
 let job=null;
 const button=kind=>`<button type="button" class="outline-button" data-campus="${kind}">${icon('graduation-cap')}${kind==='calendar'?'西浦校历':'连接西浦'}</button>`;
 const slot=row=>row.date?[row.date,row.time].filter(Boolean).join(' · '):[row.class_type,'周'+'一二三四五六日'[row.weekday-1],row.time,row.weeks?.length?'第 '+AcademicReferences.formatWeeks(row.weeks)+' 周':'每周'].filter(Boolean).join(' · ');
 function courses(){
  const doc=schedule.manager(),sources=new Map(doc.sources.map(s=>[s.id,s]));
  const semesters=new Map();
  const dated=(doc.events||[]).filter(r=>r.kind!=='exam'&&sources.get(r.source_id)?.kind==='timetable')
   .map(r=>({...r,course:r.title,time:[r.start,r.end].filter(Boolean).join('–')}));
  for(const row of [...(doc.timetable||[]),...dated]){
   const origin=sources.get(row.source_id);
   if(origin?origin.visible===false:doc.visible?.timetable===false)continue;
   const code=root.AcademicCalendar.courseCode(row.course),term=origin?.semester||row.semester||'';
   if(!semesters.has(term))semesters.set(term,new Map());
   const byCode=semesters.get(term);
   if(!byCode.has(code))byCode.set(code,{name:'',classes:[]});
   const subject=byCode.get(code);
   const title=row.course.trim().replace(/^[a-z]{2,6}\s*\d{2,4}(?:tc|[a-z])?(?![a-z0-9])[\s:–—-]*/i,'');
   subject.name=origin?.course_titles?.[code]||subject.name||(title!==row.course.trim()?title:'');
   subject.classes.push(row);
  }
  const terms=[...semesters].sort(([a],[b])=>b.localeCompare(a));
  const body=terms.map(([term,subjects])=>{
   const rows=[...subjects].sort(([a],[b])=>a.localeCompare(b)).map(([code,{name,classes}])=>{
    const sorted=classes.sort((a,b)=>(a.date||'').localeCompare(b.date||'')||
     (a.weekday||0)-(b.weekday||0)||(a.time||'').localeCompare(b.time||''));
    return `<section class="campus-course" data-tone="${root.AcademicCalendar.courseTone(code)}">
     <span class="course-symbol">${icon('book-open')}</span>
     <div class="campus-subject"><h3>${esc(code)}</h3>${name?`<p>${esc(name)}</p>`:''}</div>
     <div class="campus-meetings">${[...new Set(sorted.map(slot))].map(text=>`<p>${esc(text)}</p>`).join('')}</div>
    </section>`;
   }).join('');
   const label=/^\d{4}-[12]$/.test(term)?root.ExamCalendar.label(term):'未设置学期';
   return `<section class="campus-term"><header><h2>${esc(label)}</h2><span>${subjects.size} 门课程</span></header>${rows}</section>`;
  }).join('');
  return `<div class="campus-list">${body||`<div class="quiet-empty">${icon('book-open')}<strong>还没有课程</strong><p>连接西浦或导入课表后，课程会自动出现在这里。</p><button class="outline-button" data-settings-action="category" data-category="timetable">设置课表</button></div>`}</div>`;
 }
 function frame(body){
  const calendar=job?.kind==='calendar';
  dialog.innerHTML=`<header><h2 id="campus-title">${icon(calendar?'calendar-days':'graduation-cap')}${calendar?'西浦校历':'连接西浦'}</h2><button type="button" class="icon-button" data-campus-close aria-label="关闭">${icon('x')}</button></header>${body}<div id="campus-error" role="alert"></div>`;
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
   frame(`<p>登录一次 e-Bridge，导入本学期的课表、课程和校历。首次使用请在电脑上安装浏览器扩展。</p>
    <a href="/api/campus/extension" download class="campus-download">${icon('download')}下载 AI 学校园助手</a>
    <ol><li>解压下载的文件，保留解压后的文件夹。</li>
    <li>打开 Chrome 或 Edge 的扩展管理页，开启「开发者模式」，点击「加载已解压的扩展程序」，选中该文件夹。</li>
    <li>刷新 AI 学，再点「连接西浦」登录。</li></ol>
    <p class="campus-privacy">${icon('lock-keyhole')}<span>只在学校页面输入密码。校园助手仅在你发起连接后读取课表。</span></p>`);
   return;
  }
  frame(`<p>请在学校页面登录。若没有自动跳转，请打开 My Timetable。课表、课程和校历经你确认后才会保存。</p>
   <label class="campus-term-select">导入学期 <select id="campus-term">${options.terms.map(t=>`<option value="${t}" ${t===(job.data.term||options.term)?'selected':''}>2026/27 第 ${t.slice(-1)} 学期</option>`).join('')}</select></label>
   <footer><button type="button" id="campus-connect" data-request="${crypto.randomUUID()}" class="primary">登录 e-Bridge</button></footer>`);
 }
 async function preview(current){
  frame('<p role="status">正在核对安排…</p>');
  try{
   const result=await api('/api/campus/preview',current.data);
   if(job!==current)return;
   const classes=result.classes.length>0;
   const row=(title,details)=>`<div><strong>${esc(title)}</strong><span>${esc(details)}</span></div>`;
   const rows=classes?[...result.classes].sort((a,b)=>a.weekday-b.weekday||a.time.localeCompare(b.time)||a.course.localeCompare(b.course)).map(r=>row([r.course,result.titles[r.course]].filter(Boolean).join(' · '),slot(r))):
     result.calendar.map(r=>row(r.label,r.start===r.end?r.start:r.start+' – '+r.end));
   const summary=classes?root.ExamCalendar.label(current.data.term)+' · '+new Set(result.classes.map(r=>r.course)).size+' 门课程，'+rows.length+' 项安排':'2026/27 学年 · 两个学期';
   frame(`<p class="campus-summary">${esc(summary)}<a href="${esc(current.options.pdf)}" target="_blank" rel="noopener noreferrer">校历原文 ${icon('arrow-up-right')}</a></p>
    <div class="campus-preview ${classes?'campus-preview-classes':''}" role="region" tabindex="0" aria-label="核对导入内容">${rows.join('')}</div>
    <p class="campus-warning">${result.existing?'导入会覆盖此西浦来源中手动修改的安排，其他来源保留。':'确认后将新增西浦来源，其他来源保留。'}</p>
    <footer><button class="outline-button" data-campus-close>取消</button><button class="primary" data-campus-save>确认导入</button></footer>`);
  }catch(e){if(job===current)frame('<p role="alert">'+esc(e.message)+'</p>');}
 }
 async function open(kind){
  if(dialog.open||!schedule.canLeave())return;
  const current=job={kind,data:{etag:schedule.manager().etag}};
  frame('<p>正在读取学期…</p>');dialog.showModal();
  try{
   current.options=await api('/api/campus');
   if(job!==current)return;
   if(kind==='calendar')await preview(current);else login();
  }catch(e){if(job===current)frame('<p role="alert">'+esc(e.message)+'</p>');}
 }
 document.addEventListener('click',event=>{
  const target=event.target.closest('[data-campus]');
  if(target)open(target.dataset.campus);
 });
 dialog.addEventListener('cancel',e=>{if(job?.saving)e.preventDefault();});
 dialog.addEventListener('close',()=>{if(!dialog.open)cancel();});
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
  if(msg.type!=='complete'||!Array.isArray(msg.classes)){
   login();
   error(msg.type==='unsupported'?'未找到与所选学期一致的完整课表。请核对学期，或在「添加」中导入课表文件。':'未取得课表，请重新连接。');
   return;
  }
  job.data.classes=msg.classes;
  preview(job);
 });
 root.Campus={courses,button,open};
})(window);
