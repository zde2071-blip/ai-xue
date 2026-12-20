(function examAttempt(root){
  'use strict';
  function remaining(deadline,now){
    const seconds=Math.max(0,Math.ceil((deadline-now)/1000));
    return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
  }
  function formValues(d){
    return {id:d.id,paper_version:d.paper_version,answers:d.answers,review:d.review,index:d.index};
  }
  function progress(d,answered){
    return d.paper.questions.filter(q=>answered(d.answers[q.id])||d.review?.[q.id]?.images?.length).length;
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={remaining,formValues,progress};return;}
  const tools=root.PracticeAnswer;
  const {R,active,prep,labels,kind,button,original,letter,answer,payload,send,load,run,navigate,register}=root.ExamRoom;
  let timer,interval,pending=null,revision=0,persisted=0,failed='',conflict=false,closing=false,expired=false,checkedExpiry=false;
  const draft=()=>R.draft;
  const retry=()=>draft()?.mode==='retry';
  const questions=()=>draft().paper.questions;
  const current=()=>questions()[draft().index];
  const answered=()=>progress(draft(),prep.questionState);
  const marks=id=>draft().review[id]||{starred:false,note:''};
  const doubt=id=>tools?.doubtful(marks(id))||marks(id).starred;
  const visible=()=>questions().flatMap((q,i)=>!R.focus||doubt(q.id)?[i]:[]);
  const clock=()=>draft().deadline_ms?remaining(draft().deadline_ms,R.clock+performance.now()):'';
  function stop(){clearInterval(interval);clearTimeout(timer);}
  function reset(){
    stop();revision=0;persisted=0;failed='';conflict=false;closing=false;expired=false;checkedExpiry=false;pending=null;
  }
  function top(){
    const parts=retry()?[{name:'试卷',route:'papers'},{name:draft().paper.title}]:[{name:draft().paper.title}];
    return {parts,actions:''};
  }
  function toolbar(){
    const d=draft(),q=current();
    const progress=retry()?`<strong>第 ${q.original_number||1} 题</strong>`:
      button('card',`${d.index+1} / ${questions().length}`,'list','quiet-action',
        `aria-label="答题卡，第 ${d.index+1} 题，共 ${questions().length} 题" aria-controls="mock-card" aria-expanded="${!!R.showCard}"`);
    const timing=!retry()&&d.deadline_ms?`<span class="mock-timer" role="timer">${icon('timer')}<time id="mock-time">${clock()}</time></span>`:
      `<span class="retry-mode">${retry()?(d.hinted?'已查看提示':'独立作答'):'不限时'}</span>`;
    const flagged=!!marks(q.id).starred;
    return `<header class="mock-toolbar"><div class="mock-controls">
      ${progress}${timing}<span id="save-label" role="status"></span>
      <button type="button" class="doubt-switch" data-room="star" role="switch" aria-checked="${flagged}">存疑<i aria-hidden="true"></i></button>
      ${button('turnin',retry()?'提交重做':'交卷','','primary')}</div></header>`;
  }
  function choice(q,index,value){
    const chosen=(value||[]).includes(index);
    return `<label class="answer-option ${chosen?'is-chosen':''}"><input type="${q.type==='single'?'radio':'checkbox'}"
        name="choice" value="${index}" ${chosen?'checked':''} aria-label="${letter(index)}">
      <span class="answer-letter">${letter(index)}</span>${draft().paper.sheet||q.source_material_id?'':`<span class="markdown" data-part="${index}">${md(q.options[index])}</span>`}</label>`;
  }
  function card(){
    const marked=questions().filter(q=>doubt(q.id)).length;
    return `<header><h2>答题卡</h2><span class="muted">已答 ${answered()} / ${questions().length}</span></header>
      <div class="mock-numbers">${visible().map(i=>{
        const id=questions()[i].id,filled=prep.questionState(draft().answers[id])||!!marks(id).images?.length,star=doubt(id);
        return `<button type="button" data-room="jump" data-index="${i}" aria-label="${prep.questionLabel((questions()[i].original_number||i+1)-1,filled,star).replace('已标星','已存疑')}"
          ${i===draft().index?'aria-current="step"':''} class="${filled?'answered':''} ${star?'starred':''}">${questions()[i].original_number||i+1}</button>`;
      }).join('')}</div>
      <label class="only-doubts"><input type="checkbox" id="only-doubts" ${R.focus?'checked':''} ${!marked?'disabled':''}>只看存疑题</label>
      <div class="number-legend"><span>未答</span><span>已答</span><span>存疑</span></div>`;
  }
  function question(){
    const d=draft(),q=current(),a=d.answers[q.id],mark=marks(q.id);
    const indices=visible(),at=indices.indexOf(d.index);
    const hint=R.hint?`<section class="hint-box"><h3>${esc(R.hint.source||'已查看提示')}</h3>
      <div class="markdown">${md(R.hint.explanation||(R.hint.answer?.length?answer(q,R.hint.answer):'原卷没有提供标准答案。'))}</div></section>`:'';
    const named=!d.paper.sheet&&!retry();
    const heading=named?`<header class="active-paper-name">
      <strong>${esc(root.PaperDirectory?.title(d.paper)||d.paper.title)}</strong>${d.mode==='subset'?'<small>选题练习</small>':''}</header>`:'';
    return `${toolbar()}<div class="mock-inner">${heading}
      <div class="question-heading"><h1>${retry()?'单题重做':`第 ${q.original_number||d.index+1} 题`}</h1><span>${esc([q.section,kind(q),q.points].filter(Boolean).join(' · '))}</span>
      </div>
      ${q.context?`<div class="question-context markdown" data-part="context">${md(q.context)}</div>`:''}
      <div class="question-prompt markdown" data-part="prompt">${md(q.prompt)}</div>
      ${q.options.length?`<div class="answer-options ${d.paper.sheet||q.source_material_id?'sheet-options':''}">${q.options.map((_,i)=>choice(q,i,a)).join('')}</div>`:
      tools.field(q,a)}
      <div class="answer-extras">
        <div id="answer-photos">${tools?.photos(d,q,true)||''}</div>
        <details class="mock-notes" ${mark.note?'open':''}><summary>${icon('notebook-pen')}草稿${icon('chevron-down')}</summary>
          <textarea name="scratch" aria-label="草稿与疑问" rows="3" placeholder="写下草稿或疑问，交卷后可回看…" maxlength="4000">${esc(mark.note)}</textarea></details>
      </div><div id="trace-list">${tools?.traces(mark,true)||''}</div>
      ${retry()&&d.hint_available!==false?hint||button('hint',d.hinted?'重新查看提示':'查看提示','lightbulb','text-button'):''}
      <div id="save-error" role="alert"></div></div>
      <footer class="mock-bottom">${retry()?`<small>${d.hinted?'这一次归入提示重做。':d.hint_available===false?'本题独立作答，提交后再核对。':'查看提示后，本次会标记为提示重做。'}</small>`:
        button('previous','上一题','chevron-left','quiet-action',at>0?'':'disabled')}
      ${retry()?'':R.focus&&at===indices.length-1?button('all','回到整卷','list','outline-button'):
        button('next','下一题','chevron-right','outline-button',at===indices.length-1?'disabled':'')}</footer>`;
  }
  const originalId=()=>current().source_material_id||(draft().paper.sheet&&draft().paper.material_id)||'';
  function sourcePane(){
    const id=originalId();
    return `<div class="paper-original mock-source" data-source="${esc(id)}" ${id?'':'hidden'}>${id?original(id):''}</div>`;
  }
  function markup(){
    const paper=draft().paper;
    const directory=!paper.sheet&&!paper.questions.some(q=>q.source_material_id)&&!retry()&&R.data?root.PaperDirectory?.directory()||'':'';
    return `${directory}${paper.sheet||paper.questions.some(q=>q.source_material_id)?sourcePane():''}
      <main class="mock-question">${question()}</main>${retry()?'':`<aside id="mock-card" class="mock-card" aria-label="答题卡" ${R.showCard?'':'hidden'}>${card()}</aside>`}`;
  }
  function refreshQuestion(){
    const main=$('.mock-question'),source=$('.mock-source'),id=originalId();
    if(source&&source.dataset.source!==id){
      source.dataset.source=id;source.hidden=!id;source.innerHTML=id?original(id):'';
    }
    main.innerHTML=question();main.scrollTop=0;
    refreshCard();icons();StudyMarkdown.mount(main);bindTools();status();tick();
  }
  function refreshCard(){
    const nav=$('.mock-card');if(!nav)return;
    const top=$('.mock-numbers',nav)?.scrollTop||0;
    nav.innerHTML=card();$('.mock-numbers',nav).scrollTop=top;
    if(!nav.hidden){
      placeCard();
      $('[aria-current=step]',nav)?.scrollIntoView({block:'nearest'});
    }
  }
  function placeCard(){
    const panel=$('.mock-card'),trigger=$('.mock-controls [data-room=card]');
    if(!panel||panel.hidden||!trigger)return;
    const box=trigger.getBoundingClientRect(),host=panel.offsetParent.getBoundingClientRect();
    const top=box.bottom-host.top+8;
    panel.style.left=Math.max(8,Math.min(box.left-host.left,host.width-panel.offsetWidth-8))+'px';
    panel.style.top=top+'px';
    panel.style.maxHeight=Math.min(360,Math.max(0,host.height-top-8))+'px';
  }
  function status(){
    const label=$('#save-label'),error=$('#save-error');
    if(!active()||!label||!error)return;
    label.textContent=failed?'未能保存':revision>persisted?'保存中…':'草稿已保存';
    error.innerHTML=failed?`<p>${esc(failed)}</p>${conflict?button('resolve','查看冲突','','outline-button'):button('resave','重新保存','','outline-button')}`:'';
    if(failed)error.scrollIntoView({block:'nearest'});
  }
  function edit(){
    revision++;clearTimeout(timer);status();
    if(!conflict)timer=setTimeout(flush,350);
  }
  const serverCopy=id=>R.data.drafts.find(d=>d.id===id);
  function archived(id){
    if(serverCopy(id))return false;
    if(modal.open)modal.close();
    navigate('review',id);
    toast('已按服务端保存的作答交卷。');return true;
  }
  async function saveRound(action,body){
    const prior=serverCopy(body.id);
    try{await send(action,body);return true;}
    catch(error){
      if(error.status!==409)throw error;
      await load();
      if(archived(body.id))return false;
      const remote=serverCopy(body.id);
      if(JSON.stringify(prior)!==JSON.stringify(remote)){
        conflict=true;
        failed='另一窗口也改动了同一份草稿，本页输入仍保留。';
        if(modal.open)modal.close();
        status();return false;
      }
      // Other papers share the preparation file's etag. Retry only a matching draft.
      await send(action,body);return true;
    }
  }
  async function persist(){
    // Do not replace keystrokes made since this revision was sent.
    while(active()&&persisted<revision){
      const d=draft(),id=d.id,n=revision;
      if(!await saveRound('draft',structuredClone(formValues(d))))return false;
      if(archived(id))return false;
      persisted=n;failed='';status();
    }
    return true;
  }
  function flush(){
    clearTimeout(timer);
    if(conflict){status();return Promise.resolve(false);}
    if(!pending)pending=persist().catch(error=>{failed=error.message;status();return false;}).finally(()=>{pending=null;});
    return pending;
  }
  function resolve(){
    const remote=serverCopy(draft().id);
    const local=draft();
    function preview(d,q){
      const mark=d.review[q.id]||{};
      const value=d.answers[q.id];
      const text=q.options.length&&value?.length?'选项 '+value.map(letter).join('、'):answer(q,value);
      return [text,mark.starred?'已存疑':'',mark.note,...(mark.marks||[]).map(m=>m.quote+' '+m.text),...(mark.images||[]).map(f=>f.filename)].filter(Boolean).join(' · ');
    }
    const changed=questions().map((q,index)=>{
      const left=preview(local,q),right=preview(remote,q);
      return left===right?'':`<tr><th scope="row">Q${index+1}</th><td>${esc(left)}</td><td>${esc(right)}</td></tr>`;
    }).join('');
    modalContent('保留哪份草稿？',`<p class="modal-description">其他窗口也保存了作答。请选择整份草稿，交卷记录不会改变。</p>
      <p class="small">本页已答 ${answered()} 题 · 服务端已答 ${progress(remote,prep.questionState)} 题</p>
      ${changed?`<div class="draft-comparison"><table><thead><tr><th>题号</th><th>本页</th><th>服务端</th></tr></thead><tbody>${changed}</tbody></table></div>`:''}
      ${remote.hinted&&!local.hinted?'<p class="notice">另一窗口已查看提示，本轮会记为提示重做。</p>':''}
      <div class="modal-actions">${button('remote','载入服务端草稿')}${button('mine','保存本页草稿','','primary')}</div>`);
  }
  async function commit(){
    if(closing||!active())return;
    closing=true;
    const id=draft().id;
    try{
      if(!expired&&!await flush()){modal.close();return;}
      if(pending)await pending;
      if(!active())return;
      if(expired){
        await load();
        if(archived(id))return;
        expired=false;$('.mock-question').inert=false;
        if(!await flush())return;
      }
      if(!await saveRound('submit',structuredClone(formValues(draft()))))return;
      modal.close();navigate('review',id);
    }finally{expired=false;const m=$('.mock-question');if(m)m.inert=false;closing=false;}
  }
  function turnin(){
    const n=questions().length-answered(),doubts=questions().filter(q=>doubt(q.id)).length;
    const title=retry()?'提交本次重做':'确认交卷';
    modalContent(title,`<p class="modal-description">已答 ${answered()} / ${questions().length} 题${n?'，还有 '+n+' 题未答':''}${doubts?'，'+doubts+' 题存疑':''}。本次作答会独立留档。</p>
      <div class="error-message" role="alert"></div><div class="modal-actions">
        <button type="button" class="outline-button" data-action="close-modal">继续作答</button>
        ${button('submit',title,'','primary')}</div>`);
  }
  function tick(){
    const node=$('#mock-time');if(!active()||!node)return;
    node.textContent=clock();
    const left=draft().deadline_ms-(performance.now()+R.clock);
    node.parentNode.classList.toggle('ending',left<=300000);
    if(left<=0&&!closing){
      if(conflict){
        if(checkedExpiry||R.busy||root.StudyDesktop.data.pending)return;
        checkedExpiry=true;
        run(async()=>{await load();archived(draft().id);}).catch(()=>{});
        return;
      }
      expired=true;$('.mock-question').inert=true;
      if(R.busy||root.StudyDesktop.data.pending)return;
      run(commit).catch(error=>{failed='正在重试到时交卷。'+error.message;status();});
    }
  }
  function updateMarks(){
    const d=draft(),indices=visible();
    const move=!indices.includes(d.index);
    if(!indices.length)R.focus=false;
    else if(move)d.index=indices.find(i=>i>d.index)??indices[0];
    edit();
    if(move)refreshQuestion();else refreshCard();
    return move;
  }
  function bindTools(){
    tools?.mount({flush,save:saveRound,refreshCard,change:updateMarks});
  }
  function mount(){status();clearInterval(interval);if(draft().deadline_ms){interval=setInterval(tick,500);tick();}bindTools();}
  document.addEventListener('input',event=>{
    const el=event.target;
    if(!el.closest('.mock-question')||!active()||closing||expired)return;
    const id=current().id;
    if(el.name==='choice'){
      draft().answers[id]=$$('.answer-option input:checked').map(input=>Number(input.value));
      $$('.answer-option').forEach(row=>row.classList.toggle('is-chosen',$('input',row).checked));refreshCard();
    }else if(el.name==='response'){
      const before=prep.questionState(draft().answers[id]);draft().answers[id]=el.value;
      if(before!==prep.questionState(el.value))refreshCard();
    }else if(el.name==='scratch'){
      draft().review[id]={...marks(id),note:el.value};
    }else return;
    edit();
  });
  root.addEventListener?.('resize',placeCard);
  function hideCard(){
    R.showCard=false;
    const pane=$('.mock-card');if(pane)pane.hidden=true;
    $$('[data-room=card]').forEach(btn=>btn.setAttribute('aria-expanded','false'));
  }
  document.addEventListener('pointerdown',e=>{
    if(active()&&R.showCard&&!e.target.closest('.mock-card,[data-room=card]'))hideCard();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&active()&&R.showCard&&!modal.open){hideCard();$('.mock-controls [data-room=card]')?.focus();}
  });
  function jump(index){
    if(R.busy||closing||expired||!visible().includes(index))return;
    draft().index=index;edit();refreshQuestion();
  }
  document.addEventListener('change',e=>{
    if(e.target.id==='only-doubts'){R.focus=e.target.checked;jump(visible().includes(draft().index)?draft().index:visible()[0]);}
  });
  document.addEventListener('visibilitychange',()=>{
    if(!active())return;
    if(document.hidden)flush();else tick();
  });
  root.addEventListener('pagehide',()=>{
    if(!active()||conflict||persisted===revision||closing)return;
    const body=JSON.stringify(payload('draft',formValues(draft())));
    fetch('/api/practice',{method:'POST',headers:{'Content-Type':'application/json','X-Study-App':'1'},body,keepalive:true}).catch(()=>{});
  });
  register('attempt',{top,markup,mount,flush,stop,reset},{
    card:()=>{R.showCard=!R.showCard;$('.mock-card').hidden=!R.showCard;$$('[data-room=card]').forEach(btn=>btn.setAttribute('aria-expanded',String(R.showCard)));refreshCard();if(R.showCard)$('#mock-card [aria-current]')?.focus({preventScroll:true});},
    jump:btn=>{R.showCard=false;$('.mock-card').hidden=true;jump(Number(btn.dataset.index));$('.mock-controls [data-room=card]')?.focus();},
    next:()=>jump(visible()[visible().indexOf(draft().index)+1]),
    previous:()=>jump(visible()[visible().indexOf(draft().index)-1]),
    all:()=>{R.focus=false;refreshQuestion();},
    star:()=>{
      const id=current().id,m=marks(id);
      draft().review[id]={...m,starred:!m.starred};
      if(!updateMarks()){const control=$('[data-room=star]');control.setAttribute('aria-checked',String(!m.starred));icons();}
    },
    hint:()=>run(async()=>{
      if(!retry()||!await flush())return;
      const d=draft(),main=$('.mock-question');
      main.inert=true;
      try{
        if(!await saveRound('hint',{id:d.id,paper_version:d.paper_version}))return;
        d.hinted=true;R.hint=R.data.hint;render();
      }finally{main.inert=false;}
    }),
    resolve,remote:()=>{modal.close();navigate('mock',draft().id);},
    mine:()=>{
      const d=draft();
      if(serverCopy(d.id)?.hinted&&!d.hinted){d.hinted=true;render();}
      modal.close();conflict=false;checkedExpiry=false;failed='';revision++;return flush();
    },
    resave:flush,turnin,submit:()=>run(commit)
  });
})(typeof window==='undefined'?null:window);
