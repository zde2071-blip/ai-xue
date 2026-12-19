(function examReview(root){
  'use strict';
  const tools=root.PracticeAnswer;
  const {R,kind,labels,tag,attempt,attempts,gradeInfo,titleOf,question,current,summary,formatDate,button,
    original,letter,answer,send,navigate,register,draftFor,run,prep}=root.ExamRoom;
  const sheet=()=>R.attempt.sheet&&R.attempt.material_id;
  const refKey=target=>target?.note_id?`note-${target.course_id}-${target.note_id}`:
    target?.material_id|| (target?.course_id?'source-'+target.course_id:'');
  const context=()=>({attempt_id:R.attempt.id,question_id:R.qid});
  // Keep unsent questions in this window only, including the user's choice
  // of attachments. Different questions and different attempts never share them.
  const prompts=new Map(),pausedCauses=new Map();
  const draftKey=()=>[S.user?.id,R.data.exam_id,R.attempt.id,R.qid].join('/');
  function pause(){
    if(R.reflection)pausedCauses.set(draftKey(),R.reflection);
  }
  function clearQuestions(){prompts.clear();pausedCauses.clear();}
  function rememberPrompt(form){
    const {question,page,original,pictures}=form.elements;
    const key=draftKey();
    if(question.value||page?.checked||pictures?.checked||original?.value!==original?.defaultValue){
      prompts.set(key,{text:question.value,page:page?.checked,original:original?.value,pictures:pictures?.checked});
    }else prompts.delete(key);
  }
  function restorePrompt(){
    const saved=prompts.get(draftKey()),form=$('[data-room-form=explain]');
    if(!saved||!form)return;
    const {question,page,original,pictures}=form.elements;
    form.closest('details').open=true;
    question.value=saved.text;
    if(page){page.checked=!!saved.page;original.value=saved.original;}
    if(pictures)pictures.checked=!!saved.pictures;
  }
  const rows=mode=>root.StudyDesk.scoped(mode).filter(r=>r.available!==false&&(mode==='learning'||(r.unit_id&&r.note_id)));
  function sources(){
    return [...rows('learning'),...rows('review')].map(r=>{
      const target=r.note_id?{course_id:r.unit_id,note_id:r.note_id}:{material_id:r.id,course_id:r.unit_id};
      return {key:refKey(target),title:r.title||r.filename,target,
        pages:!r.note_id&&/\.(pdf|pptx)$/i.test(r.filename)};
    });
  }
  const eventStatus=(a,q)=>{
    const info=gradeInfo(a,q);
    return info?.correct===true?(a.hinted?'hinted':'independent'):info?.correct===false?'wrong':'pending';
  };
  const jumpNumber=(a,q,i)=>{
    const starred=tools?.doubtful(a.review?.[q.id])||a.review?.[q.id]?.starred;
    return `<button type="button" data-room="reviewQuestion" data-id="${q.id}" aria-label="第 ${q.original_number||i+1} 题${starred?'，已存疑':''}，${root.ExamRoom.stages[eventStatus(a,q)]}"
      class="${eventStatus(a,q)} ${starred?'starred':''}" ${R.qid===q.id?'aria-current="step"':''}>${q.original_number||i+1}</button>`;
  };
  // Follow the chain of retries to the exact whole-paper version they came from.
  // The current edition may have inserted, reordered or removed questions.
  function parentRound(){
    let row=R.attempt;
    const seen=new Set();
    while(row?.mode==='retry'&&!seen.has(row.id)){
      seen.add(row.id);row=attempt(row.source_attempt);
    }
    if(row&&row.mode!=='retry')return row;
    return attempts().slice().reverse().find(x=>x.paper_id===R.attempt.paper_id&&x.mode!=='retry'&&
      x.paper_version===R.attempt.paper_version&&x.questions.some(q=>q.id===R.qid));
  }
  const questionNumber=()=>question()?.original_number||((parentRound()?.questions.findIndex(q=>q.id===R.qid)??-1)+1)||current().number;
  const recapText=()=>R.data.review_notes?.[R.attempt.paper_id]?.pending?'更新复盘笔记':R.noteExam?'返回复盘笔记':'复盘笔记';
  const showReference=()=>!!(R.target||sheet())&&!root.matchMedia?.('(max-width: 680px)').matches;
  function toggleReference(show){
    const panel=$('.reference-pane'),button=$('[data-room=references]');
    panel.hidden=!show;
    button.setAttribute('aria-expanded',String(show));
    if(!show)button.focus();
  }
  function top(){
    const history=R.reviewFrom==='history';
    const parent=history?{name:'答卷记录',route:'history'}:{name:'错题复练',route:'mistakes'};
    const refs=button('references','对照与错因','panel-right','quiet-action',`aria-controls="review-reference" aria-expanded="${showReference()}"`);
    return {parts:[parent,{name:''}],actions:refs+button('redo','独立重做','rotate-ccw','quiet-action')+(R.attempt.reviewed_at?
      button('openRecap',recapText(),'notebook-pen','outline-button'):button('endReview','完成复盘','check-check','primary'))};
  }
  function statusDetail(){
    const row=current(),a=R.attempt,q=question(),info=gradeInfo(a,q);
    const scored=info?.correct!==null&&info?.correct!==undefined;
    const status=a.id===row.last?row.status:eventStatus(a,q);
    const judge=q.correct===null?`<div class="review-judge"><span>${scored?'本次自评':'对照原卷自评'}</span>
      ${button('judge','做错了','x','outline-button',`data-correct="no" aria-pressed="${info?.correct===false}"`)}
      ${button('judge',a.hinted?'看提示做对':'独立做对','check','outline-button',`data-correct="yes" aria-pressed="${info?.correct===true}" ${prep.questionState(q.response)||a.review?.[q.id]?.images?.length?'':'disabled'}`)}</div>`:'';
    const explain=q.explanation?`<div class="markdown">${md(q.explanation)}</div>`:'';
    const choice=q.options.length>0&&!sheet();
    const response=Array.isArray(q.response)?q.response:[];
    const reference=!choice&&q.answer?.length?`<div class="review-key"><h3>参考答案</h3><div class="markdown">${md(answer(q,q.answer))}</div></div>`:'';
    return `<div class="review-problem"><div class="question-heading"><h2>Q${questionNumber()}</h2><span>${esc([q.section,kind(q),q.points].filter(Boolean).join(' · '))}</span>
      ${a.review?.[q.id]?.starred?`<span class="marked">${icon('flag')}存疑</span>`:''}${tag(status)}</div>
      ${q.context?`<div class="markdown question-context" data-part="context">${md(q.context)}</div>`:''}
      <div class="markdown question-prompt" data-part="prompt">${md(q.prompt)}</div>
      ${choice?`<div class="review-options">${q.options.map((opt,i)=>`<div class="${q.answer?.includes(i)?'correct':q.answer?.length&&response.includes(i)?'incorrect':''}"><span>${letter(i)}</span><div class="markdown" data-part="${i}">${md(opt)}</div>
        ${response.includes(i)?'<small>我的选择</small>':''}${q.answer?.includes(i)?'<span class="visually-hidden">正确选项</span>':''}</div>`).join('')}</div>`:''}
      ${sheet()?button('seePaper','查看原卷','file-text','outline-button'):''}
      <div class="solution-block">
        ${choice?`${!response.length?'<span class="unanswered">未作答</span>':''}${tools?.photos(a,q)||''}`:
        `<div class="review-response"><h3>本次作答</h3>
        ${q.format==='code'?`<pre class="answer-code"><code>${esc(answer(q,q.response))}</code></pre>`:
          `<div class="markdown">${q.response||!a.review?.[q.id]?.images?.length?md(answer(q,q.response)):''}</div>`}
        ${tools?.photos(a,q)||''}</div>`}
        ${tools?.traces(a.review?.[q.id])||''}
        ${reference}${explain}${judge}
        ${q.source_kind?`<details class="review-basis"><summary>${icon('chevron-right')}${q.source_kind==='classroom'?'课堂原题':'AI 仿题'}依据</summary>
        <p>${esc(q.source_names?.join(' · '))} ${q.page?' · '+esc(q.page):''}</p><p>${esc(q.evidence)}</p></details>`:''}
        ${a.review?.[q.id]?.note?`<blockquote>${esc(a.review[q.id].note)}</blockquote>`:''}
        ${status==='wrong'||status==='pending'?button('understand','我看懂了解析','check-check','text-button'):''}
        ${status==='understood'?'<p class="paper-note">已看懂解析，独立重做后再验证。</p>':''}
      </div></div>`;
  }
  function history(){
    const row=current();
    const totals=[['整卷',row.full_rounds],['重做',row.redos],['独立做对',row.independent]]
      .filter(([,n])=>n>0).map(([label,n])=>label+' '+n+' 次');
    return `<details class="redo-timeline"><summary>${icon('chevron-right')}历轮记录${row.attempts.length>1?`<small>${totals.join(' · ')}</small>`:''}</summary>
      ${row.attempts.slice().reverse().map(entry=>{
        const a=attempt(entry.id),q=a.questions.find(v=>v.id===row.id);
        const understood=row.events.some(e=>e.attempt_id===entry.id&&e.kind==='understood');
        return `<button data-room="prior" data-id="${a.id}" ${a.id===R.attempt.id?'aria-current="true"':''}>
          <span>${esc(titleOf(a))}</span><time>${formatDate(a.submitted_at)}</time>${entry.self_marked?'<small>自评</small>':''}${understood?'<small>看懂解析</small>':''}${tag(eventStatus(a,q))}</button>`;
      }).join('')}</details>`;
  }
  function causeHistory(){
    return current().events.filter(e=>e.kind==='cause').slice().reverse().map(e=>
      `<article class="saved-cause"><header><h3>错因旁注</h3><time>${formatDate(e.at)}</time></header>
      <div class="markdown">${md(e.text)}</div>${e.target?button('locate','对照当时的资料','book-open','text-button',`data-event="${e.id}"`):''}</article>`).join('');
  }
  function reference(){
    const all=sources();
    const options=note=>all.filter(s=>!!s.target.note_id===note).map(s=>
      `<option value="${esc(s.key)}" ${refKey(R.target)===s.key?'selected':''}>${esc(s.title)}</option>`).join('');
    return `<aside class="reference-pane" id="review-reference" aria-label="复盘对照" ${showReference()?'':'hidden'}>
      <header><select id="reference-select" aria-label="选择原课件或笔记"><option value="">选择课件或笔记</option>
        ${sheet()?'<option value="sheet">本次真题原卷</option>':''}
        <optgroup label="原课件">${options(false)}</optgroup><optgroup label="课件笔记">${options(true)}</optgroup></select>
        ${button('bind','关联本题','link','outline-button','disabled')}
        ${button('closeReference','','x','icon-button','aria-label="收起对照" title="收起对照"')}</header>
      <div id="reference-body"></div>
      <form data-room-form="cause" data-desktop-form>
        <textarea name="reason" aria-label="错因" rows="2" maxlength="6000" required placeholder="这次为什么做错？写下容易混淆的地方…">${esc(R.reflection)}</textarea>
        <div class="error-message" role="alert"></div><footer>
          <button type="submit" class="outline-button">${icon('message-square-plus')}保存错因</button></footer></form>
      </aside>`;
  }
  function followup(){
    const talks=current().events.filter(e=>e.kind==='explain'&&e.attempt_id===R.attempt.id);
    return `<details class="review-followup" ${talks.length?'open':''}><summary>${icon('messages-square')}追问这道题${icon('chevron-down')}</summary>
      ${talks.map(t=>`<div class="review-bubble mine">${esc(t.question)}</div><div class="review-bubble theirs"><div class="markdown">${md(t.answer)}</div></div>`).join('')}
      <form data-room-form="explain" data-desktop-form>
      ${sheet()?`<label class="paper-ack"><input type="checkbox" name="page">附上原卷第 <input type="number" name="original" min="1" max="10000" value="${R.attempt.review?.[R.qid]?.marks?.find(t=>t.page)?.page||1}" aria-label="发送的原卷页码"> 页</label>`:''}
      ${R.attempt.review?.[R.qid]?.images?.length?'<label class="paper-ack"><input type="checkbox" name="pictures">将本题手写答案一起交给 AI</label>':''}
      <div><textarea name="question" aria-label="复盘追问" placeholder="这一步为什么不对？" rows="2" maxlength="4000" required></textarea><button class="primary" type="submit">提问</button></div>
      <p class="error-message" role="alert"></p></form></details>`;
  }
  function sequential(){
    const a=R.attempt,index=a.questions.findIndex(q=>q.id===R.qid);
    const step=(i,name)=>button('stepReview',name,'',i>index?'primary':'outline-button',`data-id="${esc(a.questions[i]?.id)}" ${a.questions[i]?'':'disabled'}`);
    if(a.questions.length<2)return '';
    return `<nav class="review-next">${index>0?step(index-1,'上一题'):'<span></span>'}<small>${index+1} / ${a.questions.length}</small>
      ${a.questions[index+1]?step(index+1,'下一题'):'<span></span>'}</nav>`;
  }
  function reviewContent(){
    const a=R.attempt;
    const parent=parentRound();
    return `<div class="review-paper-inner">
      <header><h1>${esc(a.paper_title)}</h1>
        <p>${esc(titleOf(a))} · ${summary(a)}${a.expired?' · 到时交卷':''}</p></header>
      ${parent?`<nav class="review-switch" aria-label="本卷题号" data-parent="${parent.id}">${parent.questions.map((q,i)=>jumpNumber(parent,q,i)).join('')}</nav>`:''}
      ${statusDetail()}${followup()}${sequential()}${history()}${causeHistory()}</div>`;
  }
  function markup(){
    return `<main class="review-paper">${reviewContent()}</main>${reference()}`;
  }
  function picker(){
    const all=sources();
    return `<div class="reference-picker"><h2>对照学习资料</h2>
      ${!all.length?'<p class="paper-note">本场还没有课件或笔记。</p>':''}
      ${!all.length?'<button class="outline-button" data-desk="materials">去学习</button>':''}
      ${all.map(row=>button('source',row.title,row.target.note_id?'notebook-pen':'file-text','reference-option',`data-key="${esc(row.key)}"`)).join('')}
      </div>`;
  }
  let serial=0,loaded=null;
  async function display(key,page=null){
    const id=++serial,body=$('#reference-body'),select=$('#reference-select'),bind=$('[data-room=bind]');
    const all=sources();
    const item=all.find(s=>s.key===key)||all.find(s=>!s.target.note_id&&s.target.course_id&&'source-'+s.target.course_id===key);
    loaded=null;R.target=null;bind.disabled=true;
    select.value=item?.key||key;
    if(key==='sheet'&&sheet()){
      body.innerHTML=original(sheet());
      root.PaperInk?.attach($('iframe',body),{record:R.attempt,qid:R.qid,paint:tools?.paint});
      return;
    }
    if(!item){body.innerHTML=picker();icons();return;}
    const target={...item.target};
    if(target.note_id){
      body.innerHTML='<p class="paper-note">正在打开笔记…</p>';
      try{
        const n=await api(`/api/courses/${encodeURIComponent(target.course_id)}/notes/${encodeURIComponent(target.note_id)}`);
        if(id!==serial||!body.isConnected)return;
        target.etag=n.etag;
        const text=n.content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'');
        body.innerHTML=`<article class="reference-note markdown">${md(text,`课程/${target.course_id}/笔记/${target.note_id}.md`)}</article>`;
        StudyMarkdown.mount(body);
      }catch(e){if(id===serial&&body.isConnected)body.textContent=e.message;return;}
    }else{
      const resource=`/api/library/${encodeURIComponent(target.material_id)}`;
      body.innerHTML='<p class="paper-note">正在打开原课件…</p>';
      try{
        const file=await api(resource);
        if(id!==serial||!body.isConnected)return;
        target.version=file.version;
      }catch(e){if(id===serial)body.textContent=e.message;return;}
      const url=resource+'/preview';
      if(item.pages)target.page=Number(page)||1;
      const fallback=`<iframe title="对照原课件" src="${url}${item.pages?'#page-'+target.page:''}"></iframe>`;
      const file=S.resources.find(row=>row.id===target.material_id);
      if(!root.StudyUnits.previewText(body,file,fallback))body.innerHTML=fallback;
      const frame=$('iframe',body);
      if(item.pages){
        frame.addEventListener('load',()=>{
          if(!frame.isConnected||serial!==id)return;
          const box=frame.contentDocument?.getElementById('page-number');
          // The viewer is the only authority for page selection, including mouse-wheel changes.
          if(!box){item.pages=false;delete target.page;}
          bind.disabled=false;
        });
      }
    }
    R.target=target;loaded=item;bind.disabled=item.pages;body.scrollTop=0;
  }
  function target(){
    if(!loaded||!R.target)return null;
    const data={...R.target};
    if(loaded.pages){
      const input=$('#reference-body iframe')?.contentDocument?.getElementById('page-number');
      if(!input)throw new Error('请等原课件打开后再关联。');
      if(!input.value||!input.checkValidity())throw new Error('请检查原课件页码。');
      data.page=Number(input.value);
    }
    return data;
  }
  function markAnswer(){tools?.paint($('.review-problem'),R.attempt.review?.[R.qid]);}
  function mount(){
    markAnswer();
    restorePrompt();
    const draft=draftKey();
    if(pausedCauses.has(draft)){
      R.reflection=pausedCauses.get(draft);pausedCauses.delete(draft);
      $('[data-room-form=cause] textarea').value=R.reflection;
    }
    const key=refKey(R.target)||(sheet()?'sheet':'');
    display(key,R.target?.page).catch(e=>toast(e.message));
  }
  async function event(kind,fields={}){
    const id=R.attempt.id,key=draftKey(),prompt=prompts.get(key),submitted=R.reflection;
    await send(kind,{...context(),...fields});
    if(kind==='explain'&&prompts.get(key)===prompt)prompts.delete(key);
    // Keep the same preview, scroll offset and any text entered while saving.
    // Reloading the reference here would reopen a large PDF and lose the page.
    const panel=$('.review-paper');
    if(!panel||R.attempt?.id!==id||draftKey()!==key)return;
    const top=panel.scrollTop,open=$('.review-followup',panel).open;
    const focus=document.activeElement,typing=focus?.matches('[data-room-form=explain] textarea');
    R.attempt=attempt(id);
    if(kind==='cause'&&R.reflection===submitted){
      R.reflection='';
      $('[data-room-form=cause] textarea').value='';
    }
    panel.innerHTML=reviewContent();
    restorePrompt();
    if(kind!=='explain')$('.review-followup',panel).open=open;
    if(typing){
      const input=$('[data-room-form=explain] textarea',panel);
      input.focus({preventScroll:true});input.setSelectionRange(focus.selectionStart,focus.selectionEnd);
    }
    const recap=$('[data-room=openRecap]');
    if(recap)recap.outerHTML=button('openRecap',recapText(),'notebook-pen','outline-button');
    icons();StudyMarkdown.mount(panel);markAnswer();
    panel.scrollTop=top;
  }
  const safe=()=>!R.reflection.trim()||confirm('还没有保存错因，放弃这段输入？');
  document.addEventListener('change',e=>{
    if(e.target.id==='reference-select')display(e.target.value).catch(error=>toast(error.message));
  });
  document.addEventListener('input',e=>{
    if(e.target.matches('[data-room-form=cause] textarea'))R.reflection=e.target.value;
    if(e.target.form?.dataset.roomForm==='explain')rememberPrompt(e.target.form);
  });
  function endReview(){
    if(R.busy||!safe())return;
    const a=R.attempt,marks=Object.values(a.review||{}).flatMap(m=>m.marks||[]);
    const translated=marks.filter(m=>m.kind==='translate').length;
    const doubts=Object.values(a.review||{}).filter(m=>tools?.doubtful(m)).length;
    modalContent('完成本次复盘',`<form data-room-form="finishReview" data-desktop-form>
      <p class="paper-name">${esc(a.paper_title)}</p><p class="paper-note">${summary(a)} · 翻译 ${translated} 处 · 存疑 ${doubts} 题</p>
      <p class="modal-description">确认已复盘这次作答后，系统会把考点、错因和读题难点整理进本卷的复盘笔记。原答卷和标记随时可回看。</p>
      <div class="error-message" role="alert"></div><div class="modal-actions">
       <button type="button" class="outline-button" data-action="close-modal">继续复盘</button>
       <button type="submit" class="primary">完成并查看笔记</button></div></form>`);
  }
  async function openRecap(){
    if(R.data.review_notes?.[R.attempt.paper_id]?.pending){
      if(!safe())return;
      await send('finish_review',context());
      R.reflection='';
    }
    const id=R.data.review_notes?.[R.attempt.paper_id]?.id;
    if(!id)throw new Error('复盘笔记暂不可用。');
    await root.StudyDesktop.go('memo',R.noteExam||R.data.exam_id,[id]);
  }
  register('review',{top,markup,mount,pause,clearQuestions},{
    stepReview:btn=>{if(!R.busy&&safe())return root.ExamRoom.openReview(R.attempt.id,btn.dataset.id);},
    endReview,openRecap,
    finishReview:async()=>{
      await send('finish_review',context());R.attempt=attempt(R.attempt.id);
      modal.close();R.reflection='';
      // Route after the shared form guard has released this submission.
      setTimeout(()=>openRecap().catch(e=>{render();toast(e.message);}),0);
    },
    explain:async(form,data)=>{
      if(!S.settings.connected){toast('请先连接本机 AI。');return showSettings();}
      const btn=$('button[type=submit]',form);btn.textContent='回答中…';
      try{await event('explain',{question:data.get('question'),include_images:data.has('pictures'),
          ...(data.has('page')?{original_page:Number(data.get('original'))}:{})});
        $('.review-followup')?.scrollIntoView({block:'nearest'});}
      finally{btn.textContent='提问';}
    },
    reviewQuestion:btn=>{if(!R.busy&&safe())return root.ExamRoom.openReview(btn.closest('nav').dataset.parent,btn.dataset.id);},
    prior:btn=>{if(!R.busy&&safe())return root.ExamRoom.openReview(btn.dataset.id,R.qid);},
    references:()=>toggleReference($('.reference-pane').hidden),
    closeReference:()=>toggleReference(false),
    source:btn=>display(btn.dataset.key),
    seePaper:()=>{toggleReference(true);return display('sheet');},
    locate:btn=>{
      toggleReference(true);
      const t=current().events.find(e=>e.id===btn.dataset.event)?.target;
      return display(refKey(t),t?.page);
    },
    judge:btn=>run(()=>event('judge',{correct:btn.dataset.correct==='yes'})),
    understand:()=>run(()=>event('understood')),
    bind:()=>run(async()=>{await event('link',{target:target()});toast('已关联本题，下次复盘会自动打开。');}),
    cause:async(_,data)=>{
      if($('#reference-select').value&&!loaded&&$('#reference-select').value!=='sheet')throw new Error('请等对照资料打开后再保存。');
      await event('cause',{text:data.get('reason'),target:target()});toast('错因已单独保存为旁注。');
    },
    redo:()=>run(async()=>{
      if(!safe())return;
      const id=R.attempt.paper_id;
      await send('retry',context());navigate('retry',draftFor(id).id);
    })
  });
})(window);
