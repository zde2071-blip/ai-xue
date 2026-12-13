/* Each exam has its own materials, extracted information and quiz attempts. */
(function(root){
 'use strict';
 const code=value=>String(value||'').trim().replace(/^([a-z]{2,6})\s*(\d{2,4}(?:tc|[a-z])?)(?![a-z0-9]).*$/i,(_,a,b)=>(a+b).toUpperCase());
 const when=r=>r.date?(r.date_end?`${r.date} 至 ${r.date_end}`:[r.date,r.start].filter(Boolean).join(' ')):(r.timing||'日期待确认');
 function remaining(exam,today){
  if(!exam.date||exam.date_end)return '';
  // Date-only ISO strings use UTC. A change in daylight saving cannot add a day.
  const days=(Date.parse(exam.date)-Date.parse(today))/86400000;
  if(!Number.isInteger(days)||days<0)return '';
  return days===0?'今天':days===1?'明天':`还有 ${days} 天`;
 }
 function agendaGroups(exams,today){
  const ordered=[...exams].sort((a,b)=>[a.date||'9999',a.start||'24:00',a.course].join().localeCompare([b.date||'9999',b.start||'24:00',b.course].join()));
  const groups=new Map(),past=[];
  for(const exam of ordered){
   if((exam.date_end||exam.date||'9999')<today){past.unshift(exam);continue;}
   const key=exam.date?.slice(0,7)||'';
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(exam);
  }
  return {groups,past};
 }
 if(typeof module!=='undefined'&&module.exports){module.exports={code,when,remaining,agendaGroups};return;}
 let overviewView='list';
 let D=null,loading=false,error='',examId='',semester=null,dialog=null,saving=false,tab='materials',paperSession=null,viewedAttempt='',questionIndex=0,starredOnly=false,reportedDraftError=false;
 const E=v=>esc(v),I=v=>icon(v);
 async function load(){
  if(loading)return;
  loading=true;
  try{D=await api('/api/preparation');error='';}
  catch(e){error=e.message||'暂时无法读取考试安排。';}
  finally{loading=false;render();requestAnimationFrame(focusCalendar);}
 }
 function focusCalendar(){root.ExamCalendar.updateCurrentLine();const box=document.querySelector('.prep-page .exam-grid-scroll');if(!box)return;const day=root.AcademicCalendar.today(),row=[...box.querySelectorAll('[data-exam-week-start]')].find(r=>r.dataset.examWeekStart<=day&&r.dataset.examWeekEnd>=day);if(row)box.scrollTop+=row.getBoundingClientRect().top-box.getBoundingClientRect().top-52;}
 function notes(){const owners=new Map((S.courses||[]).map(c=>[c.id,c]));return (S.resources||[]).filter(r=>r.kind==='notes').map(r=>{const c=owners.get(r.unit_id||r.course_id)||{},tags=r.tags||c.tags;return {...r,code:code(r.tags?.course||c.tags?.course||c.course_label||r.course_title),weeks:[...new Set([...(tags?.weeks||r.weeks||[]),...(r.sessions||c.sessions||[]).map(s=>s.week).filter(Number.isInteger)])]};});}
 function originals(refs){return refs?.length?`<div class="prep-originals">原件：${refs.map(r=>`<a href="/api/academic-references/${E(r.id)}" target="_blank" rel="noopener">${E(r.filename)}</a>`).join('')}</div>`:'';}

 const tabs=[['materials','复习材料'],['exam','考试信息'],['mock','模拟题'],['summary','知识总结']];
 const questionKinds={single:'单选',multiple:'多选',blank:'填空',written:'简答'};
 const currentExam=()=>D?.exams.find(r=>r.id===examId);
 const currentWorkspace=()=>D?.workspaces?.[examId]||{};
 const disabled=()=>saving?'disabled':'';
 const formatOf=filename=>{
  const ext=filename.split('.').pop().toLowerCase();
  return ({docx:'Word',pptx:'PowerPoint',txt:'文字',md:'Markdown'})[ext]||ext.toUpperCase();
 };
 const noteList=exam=>notes().filter(r=>r.code.toLowerCase()===code(exam.course).toLowerCase());
 const markdown=text=>'<div class="markdown">'+md(text)+'</div>';
 const workspaceUpdate=(action,data)=>api('/api/preparation/workspace',{exam_id:examId,etag:D.etag,action,...data});
 async function update(run,done){
  if(saving)return;
  const activeId=examId,activeTab=tab,previousAttempt=viewedAttempt;
  const repaint=keepPosition=>{
   const top=document.querySelector('.prep-workspace')?.scrollTop||0;
   render();
   if(keepPosition)document.querySelector('.prep-workspace')?.scrollTo(0,top);
  };
  saving=true;repaint(true);
  try{D=await run();if(examId===activeId)done?.();}
  catch(e){
   if(e.status===409){try{D=await api('/api/preparation');}catch{}}
   toast(e.message);
  }finally{saving=false;repaint(examId===activeId&&tab===activeTab&&previousAttempt===viewedAttempt);}
 }
 const noteWeeks=note=>note.weeks.length?'第 '+note.weeks.join('、')+' 周':'';
 function materialsPanel(exam,workspace){
  const choices=new Set(workspace.notes||[]),notes=noteList(exam),list=notes.filter(r=>choices.has(r.id)),files=workspace.materials||[];
  const count=notes.filter(row=>row.available!==false).length;
  const available=count?`这门课有 ${count} 篇笔记可选。`:'这门课还没有复习笔记。';
  return '<section class="prep-section prep-material-section"><header><h2>复习笔记</h2><button class="outline-button" data-prep="choose-notes" aria-haspopup="dialog" '+disabled()+'>'+I('list-checks')+'选择笔记</button></header>'+
   (list.length?'<ul class="prep-files">'+list.map(r=>'<li><div>'+E(r.title)+(r.available===false?'<small>文件已移走</small>':r.weeks.length?'<small>'+E(noteWeeks(r))+'</small>':'')+'</div>'+
    (r.available===false?'':'<button class="text-button" data-prep="note" data-id="'+E(r.id)+'">查看笔记</button>')+'</li>').join('')+'</ul>':'<p class="prep-material-hint">'+available+'</p>')+
   '</section><section class="prep-section prep-material-section"><header><h2>外部材料</h2><button class="outline-button" data-prep="materials" '+disabled()+'>'+I('plus')+'添加材料</button></header>'+
   (files.length?'<ul class="prep-files">'+files.map(r=>'<li><a href="/api/preparation/files/'+encodeURIComponent(r.id)+'" target="_blank" rel="noopener">'+E(r.filename)+'</a><small>'+E(formatOf(r.filename))+'</small></li>').join('')+'</ul>':'<p class="prep-material-hint">可添加考试通知、往年试卷或课程手册。</p>')+'</section>';
 }
 function syncNotePicker(d){
  const picker=document.querySelector('.prep-note-picker');
  for(const checkbox of picker.querySelectorAll('[data-prep-note]'))checkbox.checked=d.chosen.has(checkbox.dataset.prepNote);
  for(const checkbox of picker.querySelectorAll('[data-prep-week]')){
   const rows=d.notes.filter(note=>note.weeks.includes(Number(checkbox.dataset.prepWeek)));
   const count=rows.filter(note=>d.chosen.has(note.id)).length;
   checkbox.checked=count===rows.length;
   checkbox.indeterminate=count>0&&count<rows.length;
  }
  const counter=picker.querySelector('[data-prep-picked]');
  if(counter)counter.textContent='已选 '+d.chosen.size+' 篇';
 }
 function drawNotePicker(d){
  if(!d.notes.length){
   modalContent('选择笔记','<p class="muted prep-picker-empty">暂无可选笔记</p>');
   return;
  }
  const weeks=[...new Set(d.notes.flatMap(r=>r.weeks))].sort((a,b)=>a-b);
  const blocked=d.busy?'disabled':'';
  modalContent('选择笔记','<div class="prep-dialog prep-note-picker">'+
   (weeks.length?'<div class="prep-weeks" aria-label="按周选择">'+weeks.map(week=>'<label><input type="checkbox" data-prep-week="'+week+'" '+blocked+'>第 '+week+' 周</label>').join('')+'</div>':'')+
   '<div class="prep-notes">'+d.notes.map(r=>'<div class="prep-note"><label><input type="checkbox" data-prep-note="'+E(r.id)+'" '+blocked+'><span>'+E(r.title)+(r.weeks.length?'<small>'+E(noteWeeks(r))+'</small>':'')+'</span></label></div>').join('')+'</div>'+
   (d.error?'<p role="alert" class="error-message">'+E(d.error)+'</p>':'')+
   '<footer class="prep-picker-footer"><span class="muted" data-prep-picked aria-live="polite"></span><button class="outline-button" data-prep="cancel" '+blocked+'>取消</button><button class="primary" data-prep="save-notes" '+blocked+'>'+(d.busy?'正在保存…':'完成')+'</button></footer></div>');
  syncNotePicker(d);
 }
 function scoreRows(rows){
  return rows.length?'<ul class="prep-scores">'+rows.map(row=>'<li><div><strong>'+E(row.title)+'</strong><span>'+E(row.points||'—')+'</span></div>'+
   (row.evidence?'<small>'+E(row.evidence)+'</small>':'')+scoreRows(row.children||[])+'</li>').join('')+'</ul>':'';
 }
 function generateButton(mode,label,available){
  return '<button class="outline-button" data-prep="generate" data-mode="'+mode+'" '+(saving||!available?'disabled':'')+'>'+I('sparkles')+(saving?'正在整理…':label)+'</button>';
 }
 function examPanel(exam,workspace){
  const a=workspace.analysis||{},extracted=Object.keys(a).length>0,fromCalendar=(value)=>value?value+'（日历）':'未提供';
  const time=when(exam)+(exam.date&&exam.start&&exam.end&&!exam.date_end?'–'+exam.end:'');
  const fields=[
   ['时间',a.time||fromCalendar(time)],['地点',a.location||fromCalendar(exam.location)],
   ['时长',a.duration||fromCalendar(exam.duration)],
   ['要求与提醒',a.requirements||(exam.requirements?fromCalendar(exam.requirements):extracted?'无（外部材料未注明）':'未提供')],
  ];
  return '<section class="prep-section"><header><h2>基本信息</h2>'+generateButton('exam',extracted?'重新提取':'提取信息',workspace.materials?.length)+'</header>'+
   '<dl class="prep-basic">'+fields.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+E(value)+'</dd></div>').join('')+'</dl>'+
   (a.evidence?'<details class="prep-evidence"><summary>查看来源依据</summary><p>'+E(a.evidence)+'</p></details>':'')+'</section>'+
   '<section class="prep-section"><header><h2>分值构成</h2></header><dl class="prep-basic"><div><dt>课程占比</dt><dd>'+E(a.weight||fromCalendar(exam.weight))+'</dd></div><div><dt>卷面总分</dt><dd>'+E(a.total||'未提供')+'</dd></div></dl>'+
   scoreRows(a.scores||[])+'</section>';
 }
 function answerText(question,value){
  return Array.isArray(value)?value.map(index=>question.options[index]).join('、'):value;
 }
 function questionState(value){
  return Array.isArray(value)?value.length>0:typeof value==='string'&&value.trim().length>0;
 }
 function attemptScore(attempt){
  return attempt.graded?'答对 '+attempt.correct+' / '+attempt.graded+' 题':'未自动判分';
 }
 const draftKey=paper=>'study-prep-quiz:'+examId+':'+paper.id+':'+paper.version;
 function readDraft(key){
  try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}
 }
 function availableDraft(paper,attempts){
  const draft=readDraft(draftKey(paper));
  return draft?.attemptId&&draft.answers&&draft.review&&!attempts.some(a=>a.id===draft.attemptId)?draft:null;
 }
 function saveDraft(){
  const session=paperSession;
  if(!session)return;
  try{
   localStorage.setItem(session.key,JSON.stringify({attemptId:session.attemptId,answers:session.answers,review:session.review,index:questionIndex}));
   reportedDraftError=false;
  }catch{
   if(!reportedDraftError)toast('草稿未保存到浏览器，请交卷保存。');
   reportedDraftError=true;
  }
 }
 function clearDraft(session){
  try{if(readDraft(session.key)?.attemptId===session.attemptId)localStorage.removeItem(session.key);}catch{}
 }
 function questionIndices(questions,review={},onlyStarred=false){
  return questions.flatMap((q,i)=>!onlyStarred||review[q.id]?.starred?[i]:[]);
 }
 function questionLabel(index,answered,starred){
  return '第 '+(index+1)+' 题，'+(answered?'已答':'未答')+(starred?'，已标星':'');
 }
 function questionLayout(questions,answerFor,review,indices,body,filter=''){
  const numbers=indices.map(i=>{
   const q=questions[i],answered=questionState(answerFor(q)),starred=!!review[q.id]?.starred;
   return '<button type="button" class="prep-quiz-number'+(answered?' is-answered':'')+(starred?' is-starred':'')+'" data-prep="question" data-index="'+i+'" data-question-number="'+E(q.id)+'" aria-label="'+questionLabel(i,answered,starred)+'" '+(i===questionIndex?'aria-current="step"':'')+' '+disabled()+'>'+ (i+1) +'</button>';
  }).join('');
  const answered=questions.filter(q=>questionState(answerFor(q))).length;
  return '<div class="prep-quiz-layout"><aside class="prep-quiz-side" aria-label="题目导航"><p class="prep-quiz-progress" data-quiz-progress>已答 '+answered+' / '+questions.length+'</p>'+filter+
   '<div class="prep-quiz-numbers">'+numbers+'</div></aside>'+body+'</div>';
 }
 function syncQuestionNumber(question){
  const control=document.querySelector('[data-question-number="'+CSS.escape(question)+'"]');
  if(!control)return;
  const {answers,review}=paperSession;
  const answered=questionState(answers[question]),starred=!!review[question]?.starred;
  control.classList.toggle('is-answered',answered);
  control.classList.toggle('is-starred',starred);
  control.setAttribute('aria-label',questionLabel(Number(control.dataset.index),answered,starred));
  const controls=document.querySelectorAll('[data-question-number]');
  const count=document.querySelectorAll('.prep-quiz-number.is-answered').length;
  document.querySelector('[data-quiz-progress]').textContent='已答 '+count+' / '+controls.length;
 }
 function questionFooter(indices,action=''){
  const position=indices.indexOf(questionIndex);
  const step=(label,target)=>'<button type="button" class="outline-button" data-prep="question" data-index="'+(target??'')+'" '+(target===undefined||saving?'disabled':'')+'>'+label+'</button>';
  return '<footer class="prep-quiz-footer"><div class="prep-actions">'+step('上一题',indices[position-1])+step('下一题',indices[position+1])+'</div>'+action+'</footer>';
 }
 function paperHeader(title,score=''){
  return '<header class="prep-paper-header"><div><h2>'+E(title)+'</h2>'+(score?'<small class="prep-quiz-score">'+E(score)+'</small>':'')+'</div><button type="button" class="text-button" data-prep="paper-list" '+disabled()+'>返回试卷</button></header>';
 }
 function questionHeading(q,action=''){
  return '<header class="prep-question-bar"><h3 class="prep-question-heading" tabindex="-1">第 '+(questionIndex+1)+' 题 <span>'+E(questionKinds[q.type])+'</span></h3>'+action+'</header>';
 }
 function starControl(question,starred){
  return '<button type="button" class="prep-star-button" data-prep="star-question" data-id="'+E(question)+'" aria-label="星标题目" aria-pressed="'+starred+'" '+disabled()+'>'+I('star')+'</button>';
 }
 function thinkingEditor(q,review){
  return '<label class="prep-thinking"><span>思考备注</span><textarea rows="2" maxlength="4000" data-prep-thinking="'+E(q.id)+'" '+disabled()+'>'+E(review.note||'')+'</textarea></label>';
 }
 function practiceQuestion(q){
  const value=paperSession.answers[q.id],label='第 '+(questionIndex+1)+' 题答案';
  const response=q.options.length?'<div class="prep-options" role="group" aria-label="'+label+'">'+q.options.map((option,i)=>
   '<label class="prep-option"><input type="'+(q.type==='single'?'radio':'checkbox')+'" name="'+E(q.id)+'" data-question="'+E(q.id)+'" value="'+i+'" '+(value?.includes(i)?'checked':'')+' '+disabled()+'><span>'+String.fromCharCode(65+i)+'.</span>'+markdown(option)+'</label>').join('')+'</div>':
   q.type==='blank'?'<input type="text" class="prep-answer" data-question="'+E(q.id)+'" aria-label="'+label+'" value="'+E(value||'')+'" maxlength="12000" '+disabled()+'>':
   '<textarea class="prep-answer" rows="5" data-question="'+E(q.id)+'" aria-label="'+label+'" maxlength="12000" '+disabled()+'>'+E(value||'')+'</textarea>';
  const review=paperSession.review[q.id]||{};
  return '<section class="prep-question">'+questionHeading(q,starControl(q.id,!!review.starred))+markdown(q.prompt)+response+thinkingEditor(q,review)+'</section>';
 }
 function quizPanel(paper){
  const {answers,review}=paperSession,indices=questionIndices(paper.questions);
  const q=paper.questions[questionIndex],submit='<button class="primary" type="submit" '+disabled()+'>'+(saving?'正在提交…':'提交试卷')+'</button>';
  const body='<form id="prep-quiz" class="prep-quiz-main">'+practiceQuestion(q)+questionFooter(indices,submit)+'</form>';
  return '<section class="prep-section">'+paperHeader(paper.title)+questionLayout(paper.questions,q=>answers[q.id],review,indices,body)+'</section>';
 }
 function resultPanel(attempt,workspace){
  const paper=workspace.mock_papers?.find(p=>p.id===attempt.paper_id),q=attempt.questions[questionIndex],review=attempt.review||{};
  const {note,starred}=review[q.id]||{};
  const indices=questionIndices(attempt.questions,review,starredOnly),starredCount=questionIndices(attempt.questions,review,true).length;
  const filter=starredCount?'<button type="button" class="prep-star-filter" data-prep="filter-stars" aria-pressed="'+starredOnly+'" aria-label="只看星标题">'+I('star')+'星标 '+starredCount+'</button>':'';
  const status=!questionState(q.response)?'未答':q.correct===true?'正确':q.correct===false?'错误':'未判分';
  const retry=paper?'<button type="button" class="outline-button" data-prep="start-paper" data-id="'+E(paper.id)+'">'+(availableDraft(paper,workspace.attempts||[])?'继续作答':'重新作答')+'</button>':'';
  const resultStatus='<span class="prep-result-status">'+(starred?'<span aria-label="已标星" class="prep-review-star">'+I('star')+'</span>':'')+status+'</span>';
  const body='<section class="prep-quiz-main"><article class="prep-question">'+questionHeading(q,resultStatus)+markdown(q.prompt)+
   '<dl class="prep-result-answers"><div class="prep-result-line"><dt>我的答案</dt><dd>'+markdown(answerText(q,q.response)||'—')+'</dd></div>'+
   (q.answer?.length?'<div class="prep-result-line"><dt>参考答案</dt><dd>'+markdown(answerText(q,q.options.length?q.answer:q.answer.join('、')))+'</dd></div>':'')+
   '</dl>'+(q.explanation?markdown(q.explanation):'')+(note?'<div class="prep-thinking prep-thinking-result"><h4>思考备注</h4><p>'+E(note)+'</p></div>':'')+'</article>'+questionFooter(indices,retry)+'</section>';
  return '<section class="prep-section">'+paperHeader(attempt.paper_title,attemptScore(attempt))+
   questionLayout(attempt.questions,q=>q.response,review,indices,body,filter)+'</section>';
 }
 function showHistory(paper,attempts){
  const rows=attempts.filter(attempt=>attempt.paper_id===paper.id).slice().reverse();
  const body=rows.length?'<ul class="prep-files prep-history">'+rows.map(a=>
   '<li><div><time>'+E(a.submitted_at?.replace('T',' ').slice(0,16)||'')+'</time><small>'+E(attemptScore(a))+'</small></div>'+
   '<button type="button" class="text-button" data-prep="result" data-id="'+E(a.id)+'">查看结果</button></li>').join('')+'</ul>':
   '<p class="muted prep-picker-empty">暂无记录</p>';
  modalContent(E(paper.title)+' · 作答记录',body);
 }
 function mockPanel(workspace){
  const papers=workspace.mock_papers||[],attempts=workspace.attempts||[],paper=papers.find(p=>p.id===paperSession?.paperId);
  const attempt=attempts.find(a=>a.id===viewedAttempt);
  if(attempt)return resultPanel(attempt,workspace);
  if(paper&&paper.version===paperSession.version)return quizPanel(paper);
  const rows=papers.map(p=>{
   const count=attempts.filter(a=>a.paper_id===p.id).length;
   return '<li><div><strong>'+E(p.title)+'</strong><small>'+p.questions.length+' 题</small></div><div class="prep-actions">'+
    '<button type="button" class="outline-button" data-prep="paper-history" data-id="'+E(p.id)+'" aria-haspopup="dialog">'+I('history')+'作答记录'+(count?' <span>'+count+'</span>':'')+'</button>'+
    '<button type="button" class="primary" data-prep="start-paper" data-id="'+E(p.id)+'">'+(availableDraft(p,attempts)?'继续作答':'开始作答')+'</button></div></li>';
  }).join('');
  const previous=(workspace.practice||[]).map(r=>'<details class="prep-result"><summary>'+E(r.question)+'</summary>'+markdown(r.answer||'')+(r.feedback?markdown(r.feedback):'')+(r.next?markdown(r.next):'')+'</details>').join('');
  return '<section class="prep-section"><header><h2>试卷</h2>'+generateButton('mock',workspace.mock_scan?'重新识别':'识别试卷',workspace.materials?.length)+'</header>'+
   (rows?'<ul class="prep-files prep-paper-list">'+rows+'</ul>':workspace.materials?.length?'<p class="muted">暂无试卷</p>':materialsLink('先添加一份试卷，再识别题目。'))+
   (previous?'<details class="prep-legacy"><summary>手动练习记录</summary>'+previous+'</details>':'')+'</section>';
 }
 function materialsLink(text){
  return `<div class="prep-needed"><span>${E(text)}</span><button class="text-button" data-prep="tab" data-tab="materials">查看复习材料 ${I('arrow-right')}</button></div>`;
 }
 function summaryPanel(workspace){
  const summary=workspace.summary?.markdown,available=workspace.notes?.length||workspace.materials?.length;
  return '<section class="prep-section"><header><h2>复习笔记</h2><div class="prep-actions">'+
   (summary?'<button class="outline-button" data-prep="download-summary">下载笔记</button>':'')+
   generateButton('summary',summary?'重新生成笔记':'生成复习笔记',available)+'</div></header>'+
   (summary?markdown(summary):available?'<p class="prep-material-hint">根据已选笔记和外部材料整理知识点，保留原始出处。</p>':materialsLink('选择笔记或添加材料后，就能生成知识总结。'))+'</section>';
 }
 function examLine(exam,today,past,settings){
  const trigger=settings?`data-exam-detail="${E(exam.id)}"`:`data-prep="open-exam" data-exam-id="${E(exam.id)}"`;
  const date=exam.date;
  const weekday=date?'周'+'日一二三四五六'[new Date(date+'T12:00:00Z').getUTCDay()]:'';
  const day=date?Number(date.slice(8)):'';
  const range=exam.date_end?when(exam)+' · 具体日期待确认':!date?(exam.timing||'日期待确认'):'';
  const moment=range||[exam.start,exam.end].filter(Boolean).join(' – ');
  const left=past?(date||''):remaining(exam,today);
  const detail=[code(exam.course),moment,exam.location,exam.weight?'占比 '+exam.weight:''].filter(Boolean);
  return `<button class="exam-line" type="button" ${trigger} data-tone="${root.AcademicCalendar.courseTone?.(exam.course)||''}">
   <span class="exam-day">${range?I('calendar-range'):`<strong>${day}</strong><small>${weekday}</small>`}</span>
   <span class="exam-line-body"><strong>${E(exam.title)}</strong><span>${detail.map(part=>`<small>${E(part)}</small>`).join('')}</span></span>
   ${left?`<span class="exam-remaining ${['今天','明天'].includes(left)?'imminent':''}">${E(left)}</span>`:''}${I(settings?'pencil':'chevron-right')}
  </button>`;
 }
 function agenda(exams,settings=false){
  const today=root.AcademicCalendar.today();
  const {groups,past}=agendaGroups(exams,today);
  const upcoming=[...groups].map(([month,rows])=>{
   const title=month?month.slice(0,4)+' 年 '+Number(month.slice(5))+' 月':'日期待确认';
   return `<section class="exam-month"><h2>${E(title)}</h2>${rows.map(exam=>examLine(exam,today,false,settings)).join('')}</section>`;
  }).join('');
  return `<div class="exam-agenda">${upcoming}${past.length?`<details class="past-exams" ${upcoming?'':'open'}><summary>已结束 ${I('chevron-down')}</summary>${past.map(exam=>examLine(exam,today,true,settings)).join('')}</details>`:''}</div>`;
 }
 function overview(periods){
  const hidden=new Set((D.calendar?.sources||[]).filter(s=>s.visible===false).map(s=>s.id));
  const visible=D.exams.filter(r=>!hidden.has(r.source_id));
  const exams=visible.filter(r=>!semester||r.semester===semester);
  const orphan=visible.some(e=>!periods.some(p=>p.key===e.semester));
  const picker=periods.length?`<div class="prep-term"><select aria-label="备考学期" id="prep-term">
   ${orphan?`<option value="" ${!semester?'selected':''}>全部学期</option>`:''}
   ${periods.map(p=>`<option value="${E(p.key)}" ${p.key===semester?'selected':''}>${E(root.ExamCalendar.label(p.key))}</option>`).join('')}
  </select>${I('chevron-down')}</div>`:'';
  const canGrid=!!semester&&exams.some(r=>!r.legacy);
  const grid=canGrid&&overviewView==='calendar';
  const toggle=canGrid?`<div class="segment-switch" role="group" aria-label="考试视图">
   <button type="button" data-prep="display" data-view="list" aria-pressed="${!grid}" aria-label="考试列表">${I('list')}<span>列表</span></button>
   <button type="button" data-prep="display" data-view="calendar" aria-pressed="${grid}" aria-label="考试周表">${I('calendar-days')}<span>周表</span></button>
  </div>`:'';
  const settings=`<button type="button" class="outline-button" data-prep="settings">${I('sliders-horizontal')}考试设置</button>`;
  const empty=`<div class="quiet-empty">${I('calendar-check')}<strong>${semester?'本学期还没有考试':'还没有考试安排'}</strong><p>在学习设置中添加考试，就可以按科目整理材料和练习。</p>${settings}</div>`;
  const toolbar=picker||toggle?`<div class="prep-overview-tools">${picker}${toggle}</div>`:'';
  return `<section class="prep-page prep-overview ${grid?'is-grid':'is-list'}">
   <header class="page-heading"><h1>备考</h1>${exams.length?settings:''}</header>
   ${toolbar}${!exams.length?empty:grid?root.ExamCalendar.grid(D.calendar,semester,{preparation:true}):agenda(exams)}
  </section>`;
 }
 function markup(){
  if(!D&&!loading&&!error)queueMicrotask(load);
  if(error)return `<section class="prep-page"><div class="quiet-empty" role="alert">${I('cloud-off')}<strong>加载备考资料失败</strong><p>${E(error)}</p><button class="outline-button" type="button" data-prep="reload">重试</button></div></section>`;
  if(!D)return '<section class="prep-page"><p role="status">正在读取…</p></section>';
  const periods=D.semesters||[];
  if(semester!==''&&!periods.some(p=>p.key===semester)){
   const today=root.AcademicCalendar.today();
   semester=periods.find(p=>p.start<=today&&p.end>=today)?.key||D.exams.find(r=>periods.some(p=>p.key===r.semester))?.semester||periods[0]?.key||'';
  }
  const exam=currentExam(),workspace=currentWorkspace();
  if(!exam)return overview(periods);
  const panel={materials:()=>materialsPanel(exam,workspace),exam:()=>examPanel(exam,workspace),mock:()=>mockPanel(workspace),summary:()=>summaryPanel(workspace)}[tab]();
  return '<section class="prep-page prep-workspace"><header class="prep-header"><div><button class="text-button" data-prep="back">'+I('arrow-left')+'返回备考</button><h1>'+E(code(exam.course)+' · '+exam.title)+'</h1>'+
   (tab!=='exam'?'<p class="prep-when">'+I('calendar-days')+E([when(exam),exam.location,remaining(exam,root.AcademicCalendar.today())].filter(Boolean).join(' · '))+'</p>':'')+'</div></header>'+
   '<nav class="prep-tabs" aria-label="备考内容">'+tabs.map(([key,label])=>'<button type="button" data-prep="tab" data-tab="'+key+'" '+(tab===key?'aria-current="page"':'')+'>'+label+'</button>').join('')+
   '</nav><div class="prep-content">'+panel+'</div></section>';
 }
 function openExam(id){
  examId=id;tab='materials';paperSession=null;viewedAttempt='';questionIndex=0;starredOnly=false;render();
  if(id)document.querySelector('.prep-page')?.scrollTo(0,0);
  else requestAnimationFrame(focusCalendar);
 }
 async function workspaceAction(action,button){
  if(action==='settings'){await root.StudyTemplates.open('exam');return true;}
  if(action==='display'){
   overviewView=button.dataset.view;render();
   document.querySelector('.prep-overview [aria-pressed="true"]')?.focus({preventScroll:true});
   if(overviewView==='calendar')requestAnimationFrame(focusCalendar);
   return true;
  }
  if(action==='open-exam'){if(D?.exams.some(r=>r.id===button.dataset.examId))openExam(button.dataset.examId);return true;}
  if(action==='back'){openExam('');return true;}
  const exam=currentExam(),workspace=currentWorkspace();
  if(!exam)return false;
  const id=button.dataset.id;
  if(action==='tab'){tab=button.dataset.tab;render();return true;}
  if(action==='choose-notes'){
   const notes=noteList(exam).filter(r=>r.available!==false);
   const chosen=new Set(notes.filter(r=>workspace.notes?.includes(r.id)).map(r=>r.id));
   dialog={mode:'notes',notes,chosen,examId,etag:D.etag};
   drawDialog();
   return true;
  }
  if(action==='note'){
   const note=noteList(exam).find(r=>r.id===id);
   if(note){const result=await api('/api/library/'+encodeURIComponent(id));if(currentExam()?.id===exam.id)modalContent(E(note.title),'<div class="markdown">'+(result.text===null?'<a href="/api/library/'+encodeURIComponent(id)+'/file" target="_blank" rel="noopener">打开笔记</a>':md(result.text,result.relative_path))+'</div>');}
   return true;
  }
  if(action==='materials'){dialog={mode:'materials',files:[],etag:D.etag,examId};drawDialog();return true;}
  if(action==='generate'){
   const mode=button.dataset.mode;
   await update(()=>api('/api/preparation/generate',{exam_id:exam.id,etag:D.etag,mode}),()=>toast('已保存整理结果'));
   return true;
  }
  if(action==='paper-history'){
   const paper=workspace.mock_papers?.find(p=>p.id===id);
   if(paper)showHistory(paper,workspace.attempts||[]);
   return true;
  }
  if(action==='start-paper'){
   const paper=workspace.mock_papers?.find(p=>p.id===id);
   if(paper){
    const draft=availableDraft(paper,workspace.attempts||[]);
    paperSession={paperId:id,version:paper.version,key:draftKey(paper),attemptId:draft?.attemptId||crypto.randomUUID(),answers:draft?.answers||{},review:draft?.review||{}};
    const remembered=draft?.index;
    questionIndex=Number.isInteger(remembered)&&remembered>=0&&remembered<paper.questions.length?remembered:0;
    viewedAttempt='';starredOnly=false;render();
   }
   return true;
  }
  if(action==='star-question'&&paperSession){
   const review=paperSession.review[id]??={};
   review.starred=!review.starred;
   button.setAttribute('aria-pressed',String(review.starred));
   syncQuestionNumber(id);
   saveDraft();
   return true;
  }
  if(action==='paper-list'||action==='result'){
   if(action==='result')document.querySelector('#modal').close();
   paperSession=null;viewedAttempt=id||'';questionIndex=0;starredOnly=false;render();
   return true;
  }
  if(action==='filter-stars'){
   const attempt=workspace.attempts?.find(a=>a.id===viewedAttempt);
   if(attempt){
    starredOnly=!starredOnly;
    const indices=questionIndices(attempt.questions,attempt.review||{},starredOnly);
    if(!indices.includes(questionIndex))questionIndex=indices[0];
    render();
    document.querySelector('.prep-star-filter')?.focus({preventScroll:true});
   }
   return true;
  }
  if(action==='question'){
   const index=Number(button.dataset.index);
   const entry=viewedAttempt?workspace.attempts?.find(a=>a.id===viewedAttempt):workspace.mock_papers?.find(p=>p.id===paperSession?.paperId);
   if(!saving&&Number.isInteger(index)&&index>=0&&index<(entry?.questions.length||0)&&index!==questionIndex){
    questionIndex=index;saveDraft();render();
    document.querySelector('.prep-question-heading')?.focus({preventScroll:true});
   }
   return true;
  }
  if(action==='download-summary'){
   const text=workspace.summary?.markdown;
   if(text)downloadNote(new Blob([text],{type:'text/markdown;charset=utf-8'}),code(exam.course)+' '+exam.title+' 知识点总结','md');
   return true;
  }
  return false;
 }
 function input(key,label,value,type='text'){return `<label><span>${label}</span><input data-exam-field="${key}" type="${type}" value="${E(value||'')}"></label>`;}
 function drawDialog(){const d=dialog;if(!d)return;
 if(d.mode==='notes'){drawNotePicker(d);return;}
 const files=`<label class="prep-upload">${I('upload')}<strong>选择文件</strong><small>支持图片、PDF 或文档，每次最多 10 份</small><input type="file" aria-label="选择多个文件" data-prep-files multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.docx,.pptx,.md,.txt" ${d.busy?'disabled':''}></label><ul class="reference-file-list">${d.files.map((f,i)=>`<li><span>${i+1}. ${E(f.filename)}</span><button type="button" data-prep="remove-file" data-index="${i}" ${d.busy?'disabled':''}>移除</button></li>`).join('')}</ul>`;
 let body='';
 if(d.mode==='materials')body=`${files}<label class="prep-paste">粘贴文字<textarea id="prep-material-text" rows="4" placeholder="老师通知、邮件或例题正文" ${d.busy?'disabled':''}>${E(d.text||'')}</textarea></label><label class="prep-paste">文字材料名称<input id="prep-material-name" value="${E(d.textName||'')}" placeholder="选填" maxlength="120" ${d.busy?'disabled':''}></label>`;
 else if(!d.rows)body=`<p class="muted">考试安排、老师通知、Module Handbook 可一起上传，连续截图按选择顺序读取。</p>${files}<textarea id="prep-instructions" rows="3" placeholder="补充说明或更正，例如 ISA104 改为第 10 周周二">${E(d.text)}</textarea>`;
 else body=`${!d.manager&&!d.source_id?`<label class="field">所属学期<select id="prep-import-semester">${(D.semesters||[]).map(p=>`<option value="${p.key}" ${p.key===(d.semester||semester)?'selected':''}>${E(root.ExamCalendar.label(p.key))}</option>`).join('')}</select></label>`:''}${d.rows.length===1?originals(d.rows[0].originals):''}<p class="muted">核对后保存。资料未提供的信息可留空。</p><div class="prep-draft">${d.rows.map((r,i)=>`<details class="prep-draft-item" ${i===0?'open':''}><summary>${E(r.course||'新考核')} · ${E(r.title||'考试信息')}<small>${E(when(r))}</small></summary><fieldset data-exam-index="${i}"><div class="prep-fields">${input('course','课程代码',r.course)}${input('title','考试／考核名称',r.title)}${input('date','具体日期／范围开始',r.date,'date')}${input('date_end','范围结束（非范围留空）',r.date_end,'date')}${input('start','开始时间',r.start,'time')}${input('end','结束时间',r.end,'time')}${input('timing','教学周／日期说明',r.timing)}${input('location','地点',r.location)}${input('duration','时长',r.duration)}${input('question_types','题型',r.question_types)}${input('scope','考试范围',r.scope)}${input('requirements','要求与提醒',r.requirements)}${input('weight','占比',r.weight)}</div>${r.evidence?`<details><summary>原文依据</summary><p>${E(r.evidence)}</p></details>`:''}<button type="button" class="text-button" data-prep="remove-exam" data-index="${i}">移除此项</button></fieldset></details>`).join('')}</div>`;
 modalContent(d.mode==='materials'?'添加备考材料':d.rows?'核对考试信息':'AI 导入',`<div class="prep-dialog">${body}<p id="prep-error" role="alert" class="error-message">${E(d.error||'')}</p><footer><button class="outline-button" data-prep="cancel" ${d.busy?'disabled':''}>取消</button><button class="primary" data-prep="${d.mode==='materials'?'save-materials':d.rows?'save-exams':'recognize'}" ${d.busy?'disabled':''}>${d.busy?'正在处理…':d.mode==='materials'||d.rows?'保存':'识别'}</button></footer></div>`);icons();
 }
 async function choose(files){const d=dialog;if(!d||d.busy)return;try{if(files.length+d.files.length>10)throw Error('每次最多 10 份文件。');const additions=await Promise.all(files.map(f=>root.AcademicReferences.attachment(f)));if([...d.files,...additions].reduce((n,f)=>n+f.file.length,0)>18*1024*1024)throw Error('文件总量过大，请分批导入。');if(dialog!==d)return;d.files.push(...additions);d.error='';}catch(e){d.error=e.message;}drawDialog();}
 async function act(action,button){
 if(action==='reload')return load();
 if(await workspaceAction(action,button))return;
 if(action==='edit'){const r=D?.exams.find(r=>r.id===button.dataset.id);if(!r)return;dialog={mode:'manual',files:[],rows:[{...r}],source_id:r.source_id,etag:D.calendar_etag};drawDialog();return;}
 const d=dialog;if(!d||d.busy)return;
 if(action==='cancel'){document.querySelector('#modal').close();dialog=null;return;}
 if(action==='remove-file'){d.files.splice(Number(button.dataset.index),1);drawDialog();return;}
 if(action==='remove-exam'){d.rows.splice(Number(button.dataset.index),1);drawDialog();return;}
 d.busy=true;d.error='';drawDialog();
 try{
 if(action==='recognize'){
  if(!d.files.length&&!d.text?.trim())throw Error('请选择文件或填写考试信息。');
  const r=await api('/api/calendar/import',{kind:'exam',attachments:d.files,text:d.text||''});
  if(!r.assessments?.length)throw Error(r.reply||'未读到课程和考试信息，请补充说明。');
  d.rows=r.assessments;d.semester=r.semester||semester;d.error=r.incomplete?r.reply:'';
 }else if(action==='save-exams'){
  if(!d.rows?.length)throw Error('请至少保留一项考试或考核。');
  if(d.manager){
   const doc=JSON.parse(JSON.stringify(root.StudySchedule.document())),id=crypto.randomUUID(),rows=d.rows.map(r=>({...r,id:r.id||crypto.randomUUID()}));
   const period=root.ExamCalendar.periods(doc).find(p=>p.key===d.manager.calendarView?.semester);doc.sources.push({id,name:'考试信息',kind:'exam',type:'import',assessments:rows,...(period?{semester:period.key,calendar_source_id:period.calendar_source_id}:{})});
   for(const r of rows)if(r.date&&!r.date_end)doc.events.push({id:r.id,title:r.course+' · '+r.title,kind:'exam',date:r.date,start:r.start&&r.end?r.start:'',end:r.start&&r.end?r.end:'',location:r.location||'',source_id:id});
   await api('/api/calendar',doc);await root.StudySchedule.prepare({keepView:true});
  }else D=await api('/api/preparation/exams',{etag:d.etag,assessments:d.rows,source_id:d.source_id,semester:d.rows?.[0]?.semester||d.semester||semester,attachments:d.files});
 }else if(action==='save-notes'){
  D=await api('/api/preparation/workspace',{exam_id:d.examId,etag:d.etag,action:'notes',notes:[...d.chosen]});
 }else if(action==='save-materials'){
  const attachments=[...d.files],text=d.text?.trim();
  if(text){
   const name=(d.textName?.trim()||'文字材料').replace(/[\\/:*?"<>|]/g,'-').replace(/\.txt$/i,'');
   attachments.push(await root.AcademicReferences.attachment(new File([text],(name||'文字材料')+'.txt',{type:'text/plain'})));
  }
  if(!attachments.length)throw Error('请选择文件或粘贴文字。');
  if(attachments.length>10||attachments.reduce((total,file)=>total+file.file.length,0)>18*1024*1024)throw Error('文件总量过大，请分批导入。');
  D=await api('/api/preparation/workspace',{exam_id:d.examId,etag:d.etag,action:'materials',kind:'other',attachments});
 }
 if(action.startsWith('save-')){document.querySelector('#modal').close();dialog=null;render();toast('已保存');return;}
 }catch(e){d.error=e.message;}finally{d.busy=false;if(dialog===d)drawDialog();}
 }
 document.addEventListener('click',event=>{const button=event.target.closest('[data-prep]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();act(button.dataset.prep,button).catch(e=>toast(e.message));},true);
 document.addEventListener('input',event=>{
  const el=event.target,question=el.dataset.question;
  if(question&&paperSession){
   const answers=paperSession.answers;
   if(el.type==='radio')answers[question]=[Number(el.value)];
   else if(el.type==='checkbox'){
    const choices=new Set(answers[question]||[]),value=Number(el.value);
    if(el.checked)choices.add(value);else choices.delete(value);
    answers[question]=[...choices];
   }else answers[question]=el.value;
   syncQuestionNumber(question);
   saveDraft();
  }
  const thinking=el.dataset.prepThinking;
  if(thinking&&paperSession){
   const review=paperSession.review[thinking]??={};
   review.note=el.value;
   saveDraft();
  }
  if(!dialog||dialog.busy)return;
  if(el.id==='prep-instructions'||el.id==='prep-material-text')dialog.text=el.value;
  if(el.id==='prep-material-name')dialog.textName=el.value;
  if(el.id==='prep-import-semester')dialog.semester=el.value;
  const field=el.dataset.examField;
  if(field)dialog.rows[Number(el.closest('[data-exam-index]').dataset.examIndex)][field]=el.value;
 });
 document.addEventListener('change',async event=>{
  const el=event.target;
  if(el.id==='prep-term'){
   semester=el.value;render();
   document.querySelector('#prep-term')?.focus({preventScroll:true});
   requestAnimationFrame(focusCalendar);return;
  }
  if(el.hasAttribute('data-prep-files')){await choose([...el.files]);return;}
  const d=dialog;
  if(d?.mode!=='notes'||d.busy||!el.matches('[data-prep-week],[data-prep-note]'))return;
  const ids=el.dataset.prepNote?[el.dataset.prepNote]:d.notes.filter(r=>r.weeks.includes(Number(el.dataset.prepWeek))).map(r=>r.id);
  for(const id of ids){if(el.checked)d.chosen.add(id);else d.chosen.delete(id);}
  syncNotePicker(d);
 });
 document.addEventListener('paste',event=>{
  if(!dialog||!['materials','ai'].includes(dialog.mode)||dialog.rows||dialog.busy||!event.target.closest('#modal'))return;
  const files=[...(event.clipboardData?.files||[])];
  if(files.length){event.preventDefault();choose(files);}
 });
 document.querySelector('#modal').addEventListener('close',()=>{dialog=null;});
 document.addEventListener('click',async event=>{const button=event.target.closest('[data-exam-detail]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();await load();if(error){toast(error);return;}await act('edit',{dataset:{id:button.dataset.examDetail}});},true);
 document.addEventListener('keydown',event=>{
  if(event.key==='Enter'&&event.target.matches('#prep-quiz input[type=text]'))event.preventDefault();
 });
 document.addEventListener('submit',async event=>{
  if(event.target.id!=='prep-quiz')return;
  event.preventDefault();
  if(!paperSession)return;
  const session=paperSession;
  await update(()=>workspaceUpdate('attempt',{paper_id:session.paperId,paper_version:session.version,attempt_id:session.attemptId,answers:session.answers,review:session.review}),()=>{
   clearDraft(session);
   if(paperSession===session){paperSession=null;viewedAttempt=session.attemptId;questionIndex=0;starredOnly=false;}
  });
 });
 root.addEventListener('resize',()=>root.ExamCalendar.updateCurrentLine());
 setInterval(()=>root.ExamCalendar.updateCurrentLine(),60000);
 root.ExamPreparation={markup,agenda,enter(){semester=root.StudySchedule.manager()?.calendarView?.semester||null;openExam('');return load();},manualInCalendar(manager){dialog={mode:'manual',rows:[{course:'',title:''}],files:[],manager};drawDialog();}};
})(typeof window==='undefined'?{}:window);
