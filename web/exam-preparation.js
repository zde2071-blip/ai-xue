/* Shared calendar ordering, answers, flag filters and accessible question labels. */
(function(root){
 'use strict';
 const code=value=>String(value||'').trim().replace(/^([a-z]{2,6})\s*(\d{2,4}(?:tc|[a-z])?)(?![a-z0-9]).*$/i,(_,a,b)=>(a+b).toUpperCase());
 const when=r=>r.date?(r.date_end?`${r.date} 至 ${r.date_end}`:[r.date,r.due_time||r.start,r.time_type==='deadline'?'截止':''].filter(Boolean).join(' ')):(r.timing||'日期待确认');
 const resitTitle=/补考|\bre[- ]?(?:sit|assessment)s?\b/i;
 const isResit=exam=>exam.attempt?exam.attempt==='resit':resitTitle.test(exam.title);
 const examTitle=exam=>exam.title+(isResit(exam)&&!resitTitle.test(exam.title)?'（补考）':'');
 function milestone(exam,today){
  if(!exam.date||exam.date_end)return null;
  // ISO date-only arithmetic is independent of timezone and daylight saving.
  const days=(Date.parse(exam.date)-Date.parse(today))/86400000;
  return [1,3,7].includes(days)?days:null;
 }
 function remaining(exam,today){
  if(exam.date===today&&today&&!exam.date_end)return '今天';
  const days=milestone(exam,today);
  return days?`${days} 天`:'';
 }
 function agendaGroups(exams,today){
  const ordered=[...exams].sort((a,b)=>[a.date||'9999',a.due_time||a.start||'24:00',a.course].join().localeCompare([b.date||'9999',b.due_time||b.start||'24:00',b.course].join()));
  const groups=new Map(),past=[];
  for(const exam of ordered){
   if((exam.date_end||exam.date||'9999')<today){past.unshift(exam);continue;}
   const key=exam.date?.slice(0,7)||'';
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(exam);
  }
  return {groups,past};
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
 function questionIndices(questions,review={},onlyStarred=false){
  return questions.flatMap((q,i)=>!onlyStarred||review[q.id]?.starred?[i]:[]);
 }
 function questionLabel(index,answered,starred){
  return '第 '+(index+1)+' 题，'+(answered?'已答':'未答')+(starred?'，已标星':'');
 }
 const api={code,isResit,examTitle,when,remaining,milestone,agendaGroups,answerText,questionState,questionIndices,questionLabel,attemptScore};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 else root.ExamPreparation=api;
})(typeof window==='undefined'?null:window);
