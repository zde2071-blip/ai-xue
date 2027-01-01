/* One draft per exam. Only proposals use the dialogue. A saved paper always
   opens in the regular preview, attempt or review flow. */
(function paperComposer(root){
  'use strict';
  const {R,desk,button,register,send,payload,navigate,run}=root.ExamRoom;
  const types={classroom:'提取课堂原题',simulate:'AI 仿真卷',mistake_paper:'错题组卷'};
  const counts={choice:'选择题',written:'解答题',essay:'作文',blank:'填空题',code:'编程题',any:'题目'};
  const kinds={wrong:'错题',doubtful:'存疑题'};
  const drafts=new Map();
  const key=()=>`compose-draft-v1:${S.user?.id||''}:${desk.data.examId}`;
  const blank=()=>({messages:[],text:'',sources:[],plan:null,local:false,split:'one'});
  function draft(){
    const name=key();
    if(!drafts.has(name)){
      let stored;
      try{stored=JSON.parse(sessionStorage.getItem(name));}catch{}
      drafts.set(name,stored?.messages&&Array.isArray(stored.sources)?stored:blank());
    }
    return drafts.get(name);
  }
  function persist(d=draft()){
    // Only the dialogue, catalogue references and the plan are saved. Files,
    // answers, errors from providers and pending requests stay out of storage.
    const {messages,text,sources,plan,local,split,selection,flags}=d;
    try{sessionStorage.setItem(key(),JSON.stringify({messages,text,sources,plan,local,split,selection,flags}));}catch{}
  }
  function hasDraft(){
    const d=draft();
    return !!(d.text||d.messages.length||d.plan||d.sources.length||d.local);
  }
  function clear(){
    drafts.delete(key());
    try{sessionStorage.removeItem(key());}catch{}
  }
  function refresh(focus=false){
    const host=$('.paper-composer');
    if(!host||S.view!=='papers'||R.paperId!=='new')return;
    host.outerHTML=markup();
    mount();
    icons();
    if(focus)$('#compose-text')?.focus();
  }
  function mount(){
    const thread=$('.compose-thread');
    if(thread){
      const plan=$('.composition-plan',thread);
      thread.scrollTop=plan?Math.min(thread.scrollHeight,plan.offsetTop-64):thread.scrollHeight;
    }
    const text=$('#compose-text');
    if(text)resize(text);
  }
  function resize(text){
    text.style.height='auto';
    text.style.height=Math.min(150,text.scrollHeight)+'px';
  }
  function selectSources(){
    const d=draft();
    if(d.pending||R.busy)return;
    const mode=d.plan?.action;
    return run(()=>root.CoursePicker.open(d.sources,(selection,extract)=>{
      d.sources=selection;
      if(extract){
        d.plan={action:'classroom',focus:'按目录顺序提取所选课件的原题，保留原文并去重。',title:'',minutes:0};
        d.split='one';
      }
      d.error='';persist();refresh(!d.plan);
    },mode));
  }
  function sourceList(d){
    return `<div class="compose-sources">${d.sources.map((s,i)=>`<div>${icon('file-text')}
      <span title="${esc(root.CoursePicker.label(s))}">${esc(root.CoursePicker.label(s))}</span>
      ${button('removeSource','','x','icon-button',`aria-label="移除 ${esc(s.name)}" data-index="${i}"`)}</div>`).join('')}</div>`;
  }
  function planView(d){
    const p=d.plan,local=p.action==='mistake_paper';
    const notice=local?'确认后在本机从已交卷记录中提取原题。':p.action==='classroom'?
      '确认后将考试要求和所选课件发送给 AI 提取原题。':
      `确认后将本场大纲、老师提醒、易错标注摘要${d.sources.length?'和所选资料正文':''}发送给 AI 出题。`;
    const meta=[...Object.entries(p.requested||{}).map(([k,n])=>counts[k]+' × '+n),
      ...(local?p.kinds.map(k=>kinds[k]):[]),p.minutes?p.minutes+' 分钟':''].filter(Boolean);
    const split=p.action==='classroom'&&d.sources.length>1;
    const disabled=(d.pending||d.text.trim()||(!d.sources.length&&p.action!=='simulate'))?'disabled':'';
    return `<section class="composition-plan">
      <header><h2>${esc(p.title||types[p.action])}</h2>${button('chooseSources','调整资料','','quiet-action')}</header>
      ${meta.length?`<p class="plan-meta">${esc(meta.join(' · '))}</p>`:''}
      ${p.focus?`<p>${esc(p.focus)}</p>`:''}
      ${sourceList(d)}
      ${split?`<label class="plan-split">组卷方式<select id="paper-split"><option value="one">合成一套</option>
        <option value="each" ${d.split==='each'?'selected':''}>每份课件各一套</option></select></label>`:''}
      <footer><small>${notice}</small>
      ${button('makePaper',d.progress||'确认生成','','primary',disabled)}</footer>
      </section>`;
  }
  function mistakeChoices(){
    const papers=new Map();
    for(const row of R.data.review||[]){
      if(!row.wrong_count&&!row.doubtful)continue;
      const item=papers.get(row.paper_id)||{name:row.title,wrong:0,doubtful:0};
      if(row.wrong_count)item.wrong++;
      if(row.doubtful)item.doubtful++;
      papers.set(row.paper_id,item);
    }
    return papers;
  }
  function mistakes(d){
    const choices=mistakeChoices();
    const check=(group,k,name,selected)=>`<label><input type="checkbox" name="${group}" value="${esc(k)}" ${selected.includes(k)?'checked':''}><span>${esc(name)}</span></label>`;
    return `<div class="compose-local">
      ${button('closeMistakes','返回新建试卷','chevron-left','quiet-action')}
      <h1>错题组卷</h1>${choices.size?`<p>从已交卷的题目中选取原题，重复的题目只保留一次。</p>
      <form data-room-form="buildMistakes" data-desktop-form>
        <div class="mistake-types">${Object.entries(kinds).map(([k,v])=>check('kinds',k,v,d.flags)).join('')}</div>
        <div class="mistake-list">${[...choices].map(([id,p])=>`<div>${check('papers',id,p.name,d.selection)}
        <small>${[p.wrong?'错题 '+p.wrong:'',p.doubtful?'存疑 '+p.doubtful:''].filter(Boolean).join(' · ')}</small></div>`).join('')}</div>
        <footer><small>本地组卷，无需连接 AI</small><button type="submit" class="primary">生成错题卷</button></footer>
      </form>`:'<p>暂无可用的错题或存疑题。交卷后可在这里选择。</p>'}
    </div>`;
  }
  function markup(){
    const d=draft(),conversation=!!(d.messages.length||d.plan||d.pending);
    if(d.local)return `<main class="paper-composer local-mode">${mistakes(d)}</main>`;
    const typing=d.pending==='plan';
    const thread=d.messages.map(m=>`<div class="compose-turn ${m.role==='user'?'user':'assistant'}">${esc(m.content)}</div>`).join('');
    const placeholder=conversation?'继续调整组卷要求…':'例如，把 Week 10 到 Week 12 的 Tutorial 原题合成一套试卷';
    const quick=`<div class="compose-shortcuts">${button('generate','AI 仿真卷','sparkles','outline-button')}
      ${button('compileMistakes','错题组卷','list-checks','outline-button')}</div>`;
    return `<main class="paper-composer ${conversation?'in-dialogue':'empty-dialogue'}" data-paper-drop>
      ${conversation?`<header class="compose-head"><h1>新建试卷</h1>${button('clearComposition','清空草稿','','quiet-action',d.pending?'disabled':'')}</header>
        <div class="compose-thread" aria-live="polite"><div>${thread}
          ${typing?`<div class="compose-wait" role="status">${icon('loader-circle')}正在核对资料目录…</div>`:d.plan?planView(d):''}</div></div>`:''}
      <div class="compose-main">
        ${conversation?'':`<h1>今天想练习什么？</h1>${quick}`}
        ${d.error?`<p class="compose-error" role="alert">${esc(d.error)}</p>`:''}
        <form id="compose-prompt" data-desktop-form>
          ${!d.plan&&d.sources.length?sourceList(d):''}
          <textarea id="compose-text" placeholder="${placeholder}" aria-label="组卷需求" maxlength="1500" rows="2" ${d.pending?'disabled':''}>${esc(d.text)}</textarea>
          <div class="compose-actions">
            ${!d.plan?button('chooseSources','选择资料','paperclip','quiet-action',d.pending?'disabled':''):''}
            ${!conversation?`<details class="desk-menu"><summary class="icon-button" aria-label="其他方式" title="其他方式">${icon('ellipsis')}</summary>
              <div>${button('upload','导入试卷','upload','')+button('manual','手动录题','pencil-line','')}</div></details>`:''}
            <button type="submit" class="compose-send" aria-label="发送组卷需求" title="发送组卷需求" ${d.pending||!d.text.trim()?'disabled':''}>${icon('arrow-up')}</button>
          </div>
        </form>
        <small>AI 根据需求、资料目录、本场大纲、老师提醒和易错标注摘要拟方案。确认生成后才发送所选正文。</small>
      </div></main>`;
  }
  async function propose(){
    const d=draft(),question=d.text.trim();
    if(!question||d.pending||R.busy)return;
    if(!S.settings.connected){showSettings();return;}
    const name=key(),examId=desk.data.examId;
    const msg={role:'user',content:question};
    const messages=[...d.messages.slice(-14),msg];
    const request=payload('propose',{messages,selected:d.sources.map(root.CoursePicker.key),exam_etag:desk.data.data.etag});
    d.pending='plan';d.error='';d.messages.push(msg);d.text='';
    refresh();
    try{
      const result=await api('/api/practice',request);
      if(result.exam_id!==examId)throw Error('考试已切换，请重新核对。');
      d.plan=null;
      if(result.ready){
        const {sources,reply,exam_id,ready,...plan}=result;
        d.plan=plan;d.sources=sources;d.split='one';
      }
      d.messages.push({role:'assistant',content:result.reply||'请核对以下组卷方案。'});
    }catch(e){
      d.messages.pop();d.text=question;d.error=e.message;
    }finally{
      d.pending='';d.messages=d.messages.slice(-32);
      if(name===key()&&draft()===d){persist();refresh(true);}
    }
  }
  async function makePaper(){
    const d=draft(),p=d.plan;
    if(!p||d.pending||d.text.trim())return;
    if(p.action!=='mistake_paper'&&!S.settings.connected){showSettings();return;}
    const ids=kind=>d.sources.filter(r=>r.kind===kind).map(r=>r.id);
    const params={exam_etag:desk.data.data.etag,custom_title:p.title,suggested_minutes:p.minutes,
      focus:p.focus,kinds:p.kinds,add_to_shelf:true};
    if(p.action==='simulate')Object.assign(params,{sample_ids:ids('sample'),sample_files:ids('file'),
      review_ids:ids('review'),requested:p.requested,mode:'fresh'});
    if(p.action==='mistake_paper')params.paper_ids=ids('review');
    const files=[...ids('lesson'),...ids('note')];
    const split=d.split==='each'&&p.action==='classroom'&&files.length>1;
    const jobs=split?files.map(id=>[id]):[files];
    const created=[];
    d.pending='make';d.error='';
    try{
      for(const [i,materials] of jobs.entries()){
        d.progress=jobs.length===1?'正在生成…':`正在生成 ${i+1}/${jobs.length}`;
        refresh();
        const result=await send(p.action,{...params,material_ids:materials,...(split?{custom_title:''}:{})});
        created.push(result.created);
      }
      clear();navigate('papers',created[0]);
    }catch(e){
      d.pending='';d.progress='';d.error=e.message;
      if(created.length){
        d.sources=d.sources.slice(created.length);persist();navigate('papers',created[0]);
        toast(`已生成 ${created.length} 套，其余资料已保留在组卷草稿中。${e.message}`);
      }else refresh();
    }
  }
  function compileMistakes(){
    if(R.busy||draft().pending)return;
    const d=draft();
    const picked=d.sources.filter(r=>r.kind==='review').map(r=>r.id);
    d.local=true;d.selection??=picked.length?picked:[...mistakeChoices().keys()];d.flags??=Object.keys(kinds);
    persist();refresh();
  }
  async function buildMistakes(_,form){
    const paper_ids=form.getAll('papers'),selected=form.getAll('kinds');
    if(!paper_ids.length||!selected.length)throw Error('请选择试卷和需要重做的题目类型。');
    const result=await send('mistake_paper',{paper_ids,kinds:selected});
    const d=draft();d.local=false;delete d.selection;delete d.flags;
    if(!d.text.trim()&&d.sources.every(r=>r.kind==='review'))clear();else persist();
    navigate('papers',result.created);
  }
  document.addEventListener('submit',event=>{
    if(event.target.id!=='compose-prompt')return;
    event.preventDefault();propose().catch(root.ExamRoom.problem);
  });
  document.addEventListener('keydown',event=>{
    if(event.target.id!=='compose-text'||event.isComposing||event.key!=='Enter'||event.shiftKey)return;
    event.preventDefault();event.target.form.requestSubmit();
  });
  document.addEventListener('input',event=>{
    const node=event.target;
    if(node.id==='compose-text'){
      const d=draft();
      d.text=node.value;persist();resize(node);
      $('.compose-send').disabled=!d.text.trim();
      const confirm=$('[data-room=makePaper]');
      if(confirm)confirm.disabled=!!d.text.trim()||(!d.sources.length&&d.plan.action!=='simulate');
    }else if(node.id==='paper-split'){draft().split=node.value;persist();}
    else if(node.form?.dataset.roomForm==='buildMistakes'){
      const form=new FormData(node.form),d=draft();
      d.selection=form.getAll('papers');d.flags=form.getAll('kinds');persist();
    }
  });
  register('composer',{},{
    chooseSources:selectSources,compileMistakes,buildMistakes,
    makePaper:()=>run(makePaper),
    closeMistakes:()=>{if(!R.busy){draft().local=false;persist();refresh();}},
    removeSource:b=>{
      const d=draft();if(d.pending)return;
      d.sources.splice(Number(b.dataset.index),1);persist();refresh();
    },
    clearComposition:()=>{
      if(draft().pending||!confirm('清空这份组卷草稿？已生成的试卷不会受到影响。'))return;
      clear();refresh(true);
    }
  });
  function inputs(){
    const d=draft();
    return {text:d.text,selected:new Set(d.sources.map(root.CoursePicker.key))};
  }
  root.PaperComposer={markup,mount,hasDraft,inputs,clear};
})(window);
