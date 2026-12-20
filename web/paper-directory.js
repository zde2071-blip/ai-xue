/* A source is a filter on available papers. Only selected paper IDs live in the directory. */
(function paperDirectory(root){
  'use strict';
  const {R,desk,draftFor,attempts,active,button,kind,letter,summary,formatDate,send,run,navigate,register}=root.ExamRoom;
  const labels={past:'历年真题',sample:'老师样卷',classroom:'课堂习题',simulation:'AI 仿真',mistakes:'错题卷'};
  const attr=id=>`data-id="${esc(id)}"`;
  const catalog=()=>R.data?.papers||[];
  // The server replaces the catalog on each accepted change. Resolve IDs and
  // same-name ordinals once, including when filtering a long list of years.
  let indexed;
  function index(){
    const items=catalog();
    if(indexed?.items===items)return indexed;
    const byId=new Map(),counts=new Map(),ordinal=new Map();
    for(const item of items){
      byId.set(item.id,item);
      const n=(counts.get(item.title)||0)+1;
      counts.set(item.title,n);ordinal.set(item.id,n);
    }
    return indexed={items,byId,counts,ordinal};
  }
  const paper=id=>index().byId.get(id);
  const group=p=>{
    if(p.category==='mistakes'||p.category==='sample'||p.category==='classroom'||p.category==='simulation')return p.category;
    if(p.category==='past'&&['manual','upload'].includes(p.origin))return 'past';
    // Older editions stored actual past papers and teacher samples together.
    const ref=R.data.materials?.find(m=>m.id===p.material_id);
    return ref?.kind==='mock'||/样[卷题]|模拟[卷题]|\b(?:mock|sample|specimen)\b/i.test([p.title,p.source].join(' '))?'sample':'past';
  };
  const shelf=()=>[...new Set([...(R.data.shelf??(R.data.attempts||[]).map(a=>a.paper_id)),...(R.data.drafts||[]).map(d=>d.paper_id)])]
    .map(id=>paper(id)||draftFor(id)?.paper).filter(Boolean).reverse();
  const selected=(list=shelf())=>list.find(p=>p.id===R.paperId)||list[0];
  const selections=new Map();
  let pick=new Set();
  let category='',search='',filter='',open=false;
  function reset(){
    open=false;category='';search='';
    const exam=R.data?.exam_id;
    pick=selections.get(exam)||new Set();
    selections.set(exam,pick);
    if(pick.size){
      const locked=lockedIds();
      for(const id of pick)if(locked.has(id)||!paper(id))pick.delete(id);
    }
  }
  function enter(id){
    reset();filter='';
    R.paperId=id||R.paperId;
    R.paperId=selected()?.id||'';
  }
  function title(p){
    const {counts,ordinal}=index();
    return counts.get(p.title)>1&&ordinal.has(p.id)?`${p.title} · ${String(ordinal.get(p.id)).padStart(2,'0')}`:p.title;
  }
  const available=key=>catalog().filter(p=>group(p)===key);
  const matches=(s,q)=>s.toLowerCase().includes(q.toLowerCase().trim());
  const shown=()=>available(category).filter(p=>matches(title(p),search));
  const lockedIds=()=>new Set(shelf().map(p=>p.id));
  const glyph=(action,label,name,extra='')=>button(action,'',name,'icon-button',`title="${esc(label)}" aria-label="${esc(label)}" ${extra}`);
  function paperRows(list=shelf()){
    const currentId=active()?R.draft?.paper_id:S.view==='papers'?selected(list)?.id:null;
    const drafts=new Map((R.data.drafts||[]).map(d=>[d.paper_id,d]));
    if(active()&&R.draft)drafts.set(R.draft.paper_id,R.draft);
    const completed=new Set(attempts().map(a=>a.paper_id));
    return list.filter(p=>matches(title(p),filter)).map(p=>{
      const draft=drafts.get(p.id),label=title(p);
      const submitted=draft?.has_attempt||completed.has(p.id);
      const [state,description,shape]=draft?(submitted?['redo','重做中','rotate-ccw']:['started','正在做','']):
        submitted?['done','已做完','check']:['new','未开始',''];
      const current=p.id===currentId;
      return `<button data-room="selectPaper" ${attr(p.id)} title="${esc(label)}" ${current?'aria-current="page"':''}>
        ${icon('file-text')}<span>${esc(label)}</span>
        <span class="paper-state is-${state}" role="img" title="${description}" aria-label="${description}">${shape?icon(shape):''}</span></button>`;
    }).join('')||'<p class="tree-empty">没有匹配的试卷</p>';
  }
  function directory(){
    const list=shelf();
    if(!list.length&&(S.view==='papers'||active()))return '';
    return `<aside class="paper-tree side-directory" aria-label="试卷目录" data-paper-drop>
      <header><h2>试卷</h2>${glyph('addPaper','添加试卷','plus',`aria-expanded="${open}"`)}</header>
      <div id="sheet-picker" hidden></div>
      ${list.length>6?`<input type="search" aria-label="查找试卷" id="find-paper" placeholder="查找试卷" value="${esc(filter)}">`:''}
      <div class="paper-tree-list">${list.length?paperRows(list):''}</div>
      </aside>`;
  }
  function basket(){
    if(!pick.size)return '';
    const others=category?[...pick].filter(id=>group(paper(id))!==category).length:0;
    return `<footer>${others?button('sources','其他已选 '+others+' 套','chevron-left','quiet-action'):button('clearPapers','清空','','quiet-action')}
      ${button('applyPapers',(others?'共':'')+'添加 '+pick.size+' 套','','primary')}</footer>`;
  }
  function sourceLabel(key){
    if(key!=='simulation')return labels[key];
    const refs=catalog().some(p=>['past','sample'].includes(group(p)))||R.data.materials?.some(m=>['past','mock'].includes(m.kind));
    return refs?labels[key]:'AI 练习';
  }
  function choices(){
    return Object.keys(labels).filter(key=>key!=='mistakes').map(key=>{
      const groupPapers=available(key),n=groupPapers.filter(p=>pick.has(p.id)).length;
      const hint=n?'已选 '+n+' 套':groupPapers.length?groupPapers.length+' 套':key==='simulation'?'生成':key==='classroom'?'组卷':'导入';
      return `<button data-room="category" data-key="${key}" class="source-choice">${sourceLabel(key)}
        <small>${hint}</small>${icon('chevron-right')}</button>`;
    }).join('')+`<button data-room="compileMistakes" class="source-choice">错题组卷<small>错题与存疑题</small>${icon('chevron-right')}</button>`+basket();
  }
  function addedPapers(){
    const locked=lockedIds(),visible=shown(),eligible=visible.filter(p=>!locked.has(p.id));
    const all=eligible.length&&eligible.every(p=>pick.has(p.id));
    const source=category==='classroom'?button('classroom','从课件组卷','book-open','source-choice'):
      category==='simulation'?button('generate','生成新卷','sparkles','source-choice'):
      button('upload','从文件导入','upload','source-choice');
    const originals=R.data.materials?.filter(m=>m.kind===(category==='sample'?'mock':'past'))||[];
    const library=category==='past'&&(desk.sources('paper').length||desk.data.data.resources.some(r=>r.kind==='catalog'));
    const quizzes=category==='sample'&&desk.sources('quiz').length;
    return `<header>${button('sources',sourceLabel(category),'chevron-left','source-back')}${eligible.length?button('allPapers',all?'取消全选':'全选','','quiet-action'):''}</header>
      ${available(category).length>6?`<input type="search" id="find-candidate" value="${esc(search)}" placeholder="查找试卷" aria-label="查找可添加的试卷">`:''}
      <div class="sheet-options-list">${visible.map(p=>{
        const done=locked.has(p.id),checked=pick.has(p.id);
        return `<button data-room="pickPaper" ${attr(p.id)} role="checkbox" aria-checked="${done||checked}" ${done?'disabled':''}>
          <i>${done||checked?icon('check'):''}</i><span>${esc(title(p))}</span><small>${done?'已添加':p.questions.length+' 题'}</small></button>`;
      }).join('')||(search?'<p class="tree-empty">没有匹配的试卷</p>':'')}</div>
      <section class="sheet-actions">${source}
      ${['past','sample'].includes(category)&&(library||quizzes||originals.length)?button('paperFiles',library?(originals.length?'原卷与学校题库':'学校真题库'):quizzes?'样卷与在线练习':category==='sample'?'样卷原件':'真题原件','files','source-choice'):''}
      ${category!=='simulation'?button('manual','手动录入','pencil-line','source-choice'):''}</section>${basket()}`;
  }
  function panel(){
    return category?addedPapers():choices();
  }
  function redraw(focus){
    const el=$('#sheet-picker');if(!el)return;
    const inline=el.classList.contains('inline-picker');
    const scroll=$('.sheet-options-list',el)?.scrollTop||0;
    el.hidden=!inline&&!open;
    const trigger=$('[data-room=addPaper]');
    trigger?.setAttribute('aria-expanded',String(open));
    el.innerHTML=el.hidden?'':(inline&&!category?'<h1>添加试卷</h1>':'')+panel();
    icons();
    const list=$('.sheet-options-list',el);if(list)list.scrollTop=scroll;
    const node=focus&&$(focus,el);
    if(node){node.focus({preventScroll:true});if(node.type==='search')node.setSelectionRange(search.length,search.length);}
  }
  function close(){
    reset();redraw();
  }
  function showCategory(key){
    category=key;R.category=key||'past';search='';
    redraw(key?'.source-back':'.source-choice');
  }
  async function showPicker(){
    if(active()||S.view!=='papers'){
      await desk.go('papers');
      if(S.view!=='papers')return;
    }
    if(open){close();return;}
    reset();open=true;desk.drawer(true);redraw('.source-choice');
  }
  async function apply(){
    const ids=[...pick];
    if(!ids.length)return;
    await send('shelf',{paper_ids:[...ids].reverse()});
    for(const id of ids)pick.delete(id);
    navigate('papers',ids[0]);
  }
  function info(btn){
    const p=paper(btn.dataset.id),d=draftFor(p.id);
    const included=p.questions.filter(q=>q.source_kind==='classroom').length;
    const label=p.has_reference===false?'AI 练习':labels[group(p)];
    const meta=[label,p.questions.length+' 题',included&&p.category==='simulation'?included+' 道课堂原题':''].filter(Boolean);
    modalContent(title(p),`<div class="paper-facts"><p>${esc(meta.join(' · '))}</p>
      ${!d&&p.sources?.length?`<p>${esc(p.sources.join(' · '))}</p>`:''}
      ${!d&&p.basis?`<p>${esc(p.basis)}</p>`:''}
      <div class="modal-actions">
      ${!d&&p.material_id?button('original','查看原卷','file-text','quiet-action',attr(p.material_id)):''}
      ${d?'':button('removePaper','移出目录','archive','outline-button',attr(p.id))}</div></div>`);
  }
  function mistakeIds(p){
    const flagged=new Set(R.data.review.filter(row=>row.wrong_count||row.doubtful).map(row=>row.id));
    return p.questions.filter(q=>flagged.has(q.id)).map(q=>q.id);
  }
  function preview(p){
    const q=p.questions[0],key=attr(p.id);
    return `<div class="paper-preview">
      ${p.sheet?`<div class="paper-original">${root.ExamRoom.original(p.material_id)}</div>`:`<div class="question-heading"><h2>第 1 题</h2><span>${esc([q.section,kind(q),q.points].filter(Boolean).join(' · '))}</span></div>
        ${q.context?`<div class="question-context markdown">${md(q.context)}</div>`:''}
        <div class="question-prompt markdown">${md(q.prompt)}</div>
        ${q.source_material_id?button('original','查看原卷','file-text','quiet-action',attr(q.source_material_id)):''}
        ${q.options?.length?`<div class="answer-options">${q.options.map((option,i)=>`<div class="answer-option"><span class="answer-letter">${letter(i)}</span><span class="markdown">${md(option)}</span></div>`).join('')}</div>`:''}`}
      </div><footer><span>${p.questions.length} 题</span><div class="paper-actions">
        ${button('start','限时','timer','quiet-action',key)}
        ${button('quick','开始作答','arrow-right','primary',key)}</div></footer>`;
  }
  function history(p,records,memo){
    const latest=records[0],key=attr(p.id);
    return `<div class="paper-completed">
      <p>${summary(latest)}</p><div class="paper-actions">
      ${memo?button('memo','复盘笔记','notebook-pen','quiet-action',attr(memo.id)):button('attempt','复盘答卷','file-check-2','quiet-action',attr(latest.id))}
      ${mistakeIds(p).length?button('redoMistakes','重做错题','','outline-button',key):''}
      ${button('quick','重做整卷','','primary',key)}</div>
      <details class="paper-rounds"><summary>历次答卷 <span>${records.length} 次</span>${icon('chevron-down')}</summary>
        ${records.map((a,i)=>`<button data-room="attempt" ${attr(a.id)}><strong>第 ${records.length-i} 次</strong>
          <span>${a.mode==='retry'?'单题重做':a.mode==='subset'?'选题':'整卷'}</span><time>${formatDate(a.submitted_at)}</time>${icon('chevron-right')}</button>`).join('')}
      </details></div>`;
  }
  function markup(){
    const p=selected();
    if(!p)return `<main class="paper-blank" data-paper-drop><div id="sheet-picker" class="inline-picker"><h1>添加试卷</h1>${panel()}</div></main>`;
    const d=draftFor(p.id),records=attempts().filter(a=>a.paper_id===p.id).reverse();
    const memo=R.data.review_notes?.[p.id];
    const type=d?'resume':records.length?'history':'new';
    return `${directory()}<main class="paper-stage" data-paper-drop><article data-stage="${type}">
      <header><h1>${esc(title(p))}</h1>${glyph('paperInfo','试卷信息','info',attr(p.id))}</header>
      ${d?`<div class="resume-paper"><p>第 ${d.index+1} 题 · 共 ${d.paper.questions.length} 题</p>${button('resume','继续作答','arrow-right','primary',attr(d.id))}</div>`:
        records.length?history(p,records,memo):preview(p)}
    </article></main>`;
  }
  async function quick(btn,subset=false){
    const p=paper(btn.dataset.id);
    if(!p||draftFor(p.id))return;
    const ids=subset?mistakeIds(p):[];
    if(subset&&!ids.length)return;
    await send('start',{paper_id:p.id,paper_version:p.version,untimed:true,...(subset?{question_ids:ids}:{})});
    navigate('mock',draftFor(p.id).id);
  }
  document.addEventListener('input',e=>{
    if(e.target.id==='find-paper'){filter=e.target.value;$('.paper-tree-list').innerHTML=paperRows();icons();}
    if(e.target.id==='find-candidate'){search=e.target.value;redraw('#find-candidate');}
  });
  document.addEventListener('pointerdown',e=>{
    if(open&&!modal.open&&!e.target.closest('#sheet-picker,[data-room=addPaper]'))close();
  });
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||modal.open||S.view!=='papers')return;
    if(category){e.preventDefault();showCategory('');}
    else if(open){e.preventDefault();close();$('[data-room=addPaper]')?.focus();}
  });
  register('directory',{markup},{
    addPaper:showPicker,sources:()=>showCategory(''),category:b=>showCategory(b.dataset.key),
    pickPaper:b=>{
      const id=b.dataset.id;
      if(!lockedIds().has(id)){if(pick.has(id))pick.delete(id);else pick.add(id);}
      redraw(`[data-room="pickPaper"][data-id="${id}"]`);
    },
    allPapers:()=>{
      const locked=lockedIds(),eligible=shown().filter(p=>!locked.has(p.id));
      const all=eligible.every(p=>pick.has(p.id));
      for(const p of eligible)if(all)pick.delete(p.id);else pick.add(p.id);
      redraw('[data-room=allPapers]');
    },
    clearPapers:()=>{pick.clear();redraw();},
    applyPapers:()=>run(apply),
    removePaper:b=>run(async()=>{
      await send('shelf',{paper_ids:[b.dataset.id],remove:true});
      modal.close();navigate('papers');toast('已移出目录，原卷和答卷仍保留');
    }),
    selectPaper:b=>{
      const id=b.dataset.id;
      if(active()&&R.draft.paper_id===id)return;
      if(active()||S.view!=='papers')return desk.go('papers',desk.data.examId,[id]);
      navigate('papers',id);
    },
    compileMistakes:()=>run(async()=>{
      const result=await send('mistake_paper');
      navigate('papers',result.created);
    }),
    quick:b=>run(()=>quick(b)),redoMistakes:b=>run(()=>quick(b,true)),paperInfo:info
  });
  root.PaperDirectory={directory,markup,enter,reset,group,close,title};
})(window);
