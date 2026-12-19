(function examRoom(root){
  'use strict';
  const desk=root.StudyDesktop,prep=root.ExamPreparation;
  const labels={single:'单选题',multiple:'多选题',blank:'填空题',written:'解答题'};
  const formats={text:'文字',essay:'作文',code:'编程',table:'表格',diagram:'绘图',math:'推导'};
  const kind=q=>formats[q.format]||labels[q.type];
  const stages={pending:'待自评',wrong:'答错',understood:'看懂解析',hinted:'看提示做对',independent:'独立做对'};
  const R={data:null,draft:null,attempt:null,qid:'',reviewFrom:'mistakes',noteExam:'',busy:false,clock:0,focus:false,reflection:'',target:null,hint:null};
  const modules={},commands={};
  const papers=()=>R.data.papers;
  const attempts=()=>R.data.attempts;
  const active=()=>['mock','retry'].includes(S.view);
  const mistakes=()=>R.data.review.filter(row=>row.flagged);
  const attempt=id=>attempts().find(row=>row.id===id);
  const current=()=>R.data.review.find(row=>row.id===R.qid);
  const question=()=>R.attempt?.questions.find(q=>q.id===R.qid);
  const draftFor=id=>R.data.drafts.find(row=>row.paper_id===id);
  const tag=status=>`<span class="stage stage-${status}">${stages[status]}</span>`;
  const letter=index=>String.fromCharCode(65+index);
  const formatDate=stamp=>new Date(stamp).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  const titleOf=a=>a.mode==='subset'?'选题练习':a.mode==='retry'?(a.hinted?'提示重做':'独立重做'):`整卷第 ${a.round||attempts().filter(x=>x.paper_id===a.paper_id&&x.mode!=='retry').indexOf(a)+1} 次`;
  function answer(q,value){
    if(!prep.questionState(value))return '未作答';
    if(Array.isArray(value)&&!q.options.length)return value.join(' 或 ');
    if(Array.isArray(value)&&q.options.every((s,i)=>s===letter(i)))return value.map(letter).join('、');
    if(Array.isArray(value))return value.map(i=>`${letter(i)}. ${q.options[i]}`).join('\n\n');
    return prep.answerText(q,value);
  }
  function button(action,title,glyph='',style='outline-button',attrs=''){
    return `<button type="button" class="${style}" data-room="${action}" ${attrs}>${glyph?icon(glyph):''}${esc(title)}</button>`;
  }
  function original(id,title='真题原卷'){
    return `<iframe src="/api/preparation/files/${encodeURIComponent(id)}/preview" title="${esc(title)}"></iframe>`;
  }
  function gradeInfo(a,q){
    const row=R.data.review.find(item=>item.id===q.id);
    return row?.attempts.find(entry=>entry.id===a.id);
  }
  function summary(a){
    const scores=a.questions.map(q=>gradeInfo(a,q)?.correct);
    const total=scores.filter(v=>typeof v==='boolean').length;
    return total?`答对 ${scores.filter(Boolean).length} / ${total} 题${total<scores.length?' · '+(scores.length-total)+' 题待自评':''}`:'等待自评';
  }
  function receive(data){
    if(data.exam_id!==desk.data.examId)throw new Error('考试已切换，请重新打开。');
    R.data=data;R.clock=data.now_ms-performance.now();
    return data;
  }
  const fetchPractice=()=>api(`/api/exams/${encodeURIComponent(desk.data.examId)}/practice`);
  async function load(){return receive(await fetchPractice());}
  function payload(action,fields={}){
    return {exam_id:R.data.exam_id,etag:R.data.etag,action,...fields};
  }
  async function send(action,fields){
    return receive(await api('/api/practice',payload(action,fields)));
  }
  function route(){
    if(active())return [R.draft.id];
    if(S.view==='papers'&&R.paperId)return [R.paperId];
    if(S.view==='review')return [R.attempt.id,R.qid,R.reviewFrom,...(R.noteExam?[R.noteExam]:[])];
    return [];
  }
  function show(view,args=[]){
    modules.attempt.stop();
    const sourceExam=args[3]||(S.view==='review'&&!args[2]?R.noteExam:'');
    R.noteExam='';
    R.hint=null;R.draft=null;R.attempt=null;R.qid='';R.target=null;R.reflection='';R.focus=false;
    const [id,qid]=args;
    root.PaperDirectory?.reset();
    if(['mock','retry'].includes(view)){
      const draft=R.data.drafts.find(row=>row.id===id);
      if(draft){
        R.paperId=draft.paper_id;R.showCard=false;
        R.draft=structuredClone(draft);view=draft.mode==='retry'?'retry':'mock';
        modules.attempt.reset();
      }else view=attempt(id)?'review':'papers';
    }
    if(view==='review'){
      // Returning from a full paper should restore its history list, even after reloading.
      const from=args[2]||(S.view==='review'?R.reviewFrom:S.view);
      R.reviewFrom=['history','mock','papers'].includes(from)?'history':'mistakes';
      if(sourceExam&&sourceExam!==desk.data.examId&&desk.data.data.exams.some(e=>e.id===sourceExam))R.noteExam=sourceExam;
      R.attempt=attempt(id);
      if(!R.attempt)view='papers';
      else{
        R.paperId=R.attempt.paper_id;
        R.qid=R.attempt.questions.find(q=>q.id===qid)?.id||R.attempt.questions[0].id;
        R.target=current()?.target||null;
      }
    }
    S.view=['mock','retry','history','review','mistakes'].includes(view)?view:'papers';
    if(S.view==='papers')root.PaperDirectory?.enter(view==='papers'?id:'');
  }
  async function open(view,args=[]){
    const [data]=await Promise.all([fetchPractice(),desk.studyData()]);
    if(R.data?.exam_id!==desk.data.examId){R.category='past';R.paperId='';}
    receive(data);
    show(view,args);
  }
  function navigate(view,...args){
    show(view,args);
    render();
  }
  function unavailable(paperId){
    if(S.view==='review')modules.review.pause();
    navigate('papers',paperId);
    toast(draftFor(paperId)?'这套卷正在作答，交卷后可再查看复盘。':'答卷记录已变化，请重新选择。');
  }
  // The server withdraws previous answers while a paper is being redone.
  // An open list (or a review of another round) may predate that change.
  async function openReview(id,qid){
    if(R.busy||desk.data.pending)return;
    const paperId=attempt(id)?.paper_id,reflection=R.reflection;
    await run(async()=>{
      await load();
      if(!attempt(id))return unavailable(paperId);
      if(R.reflection===reflection)navigate('review',id,qid);
    });
  }
  let checking=false;
  async function refreshAccess(){
    const data=R.data,view=S.view,record=R.attempt;
    const valid=()=>!desk.data.pending&&!R.busy&&!modal.open&&data===R.data&&view===S.view&&record===R.attempt;
    if(checking||!data||!['review','papers','mistakes','history'].includes(view)||!valid())return;
    checking=true;
    try{
      const next=await fetchPractice();
      if(!valid()||next.etag===data.etag)return;
      if(view==='review'){
        if(next.attempts.some(a=>a.id===record.id))return;
        receive(next);unavailable(record.paper_id);
      }else if(!$('#sheet-picker:not([hidden])')&&!document.activeElement?.closest('input,textarea,select')){
        const changed=data.drafts.length!==next.drafts.length||data.drafts.some(d=>!next.drafts.some(row=>row.id===d.id));
        if(changed){receive(next);render();}
      }
    }finally{checking=false;}
  }
  root.addEventListener('focus',()=>refreshAccess().catch(()=>{}));
  function section(){
    return active()?modules.attempt:S.view==='review'?modules.review:modules.library;
  }
  async function leave(){
    if(R.busy){toast('正在保存，请稍候。');return false;}
    if(active()&&!await modules.attempt.flush())return false;
    if(R.reflection.trim()&&!confirm('错因还没有保存。放弃这段输入并离开？'))return false;
    return true;
  }
  async function run(fn){
    if(R.busy)return;
    R.busy=true;
    try{await fn();}finally{R.busy=false;}
  }
  function problem(error){
    const target=modal.open?$('.error-message',modal):null;
    if(target)target.textContent=error.message;else toast(error.message);
  }
  document.addEventListener('click',event=>{
    const btn=event.target.closest('[data-room]');
    if(!btn||btn.disabled||desk.data.pending)return;
    const handler=commands[btn.dataset.room];
    if(!handler)return;
    event.preventDefault();Promise.resolve().then(()=>handler(btn)).catch(problem);
  });
  document.addEventListener('submit',event=>{
    const form=event.target;
    if(!form.matches('form[data-room-form]'))return;
    event.preventDefault();
    const button=$('button[type=submit]',form);
    if(button?.disabled||R.busy)return;
    if(button)button.disabled=true;
    run(()=>commands[form.dataset.roomForm](form,new FormData(form))).catch(problem)
      .finally(()=>{if(button)button.disabled=false;});
  });
  function register(name,module,actions){
    modules[name]=module;Object.assign(commands,actions);
  }
  root.ExamRoom={register,open,route,leave,stop:()=>modules.attempt.stop(),top:()=>section().top(),markup:()=>section().markup(),
    mount:()=>section().mount?.(),R,desk,prep,labels,formats,kind,stages,papers,attempts,active,mistakes,attempt,
    current,question,draftFor,tag,letter,formatDate,titleOf,answer,button,original,gradeInfo,summary,
    receive,load,payload,send,navigate,openReview,refreshAccess,clearQuestions:()=>modules.review.clearQuestions(),run,problem};
})(window);
