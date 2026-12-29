/* School originals and student-created sets share the existing IDs, attempts
   and review history. Browsing an original never creates a paper. */
(function paperDirectory(root){
  'use strict';
  const {R,desk,draftFor,attempts,active,button,kind,letter,summary,formatDate,send,run,navigate,register}=root.ExamRoom;
  const labels={past:'历年真题',sample:'老师样卷',classroom:'课堂原题',simulation:'AI 仿真卷',mistakes:'错题卷',quiz:'在线测验'};
  const attr=id=>`data-id="${esc(id)}"`;
  const catalog=()=>R.data?.papers||[];
  const glyph=(action,label,name,extra='')=>button(action,'',name,'icon-button',`title="${esc(label)}" aria-label="${esc(label)}" ${extra}`);
  const matches=(s,q)=>s.toLocaleLowerCase().includes(q.toLocaleLowerCase().trim());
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
  function title(p){
    const {counts,ordinal}=index();
    return counts.get(p.title)>1&&ordinal.has(p.id)?`${p.title} · ${String(ordinal.get(p.id)).padStart(2,'0')}`:p.title;
  }
  function group(p){
    if(['mistakes','sample','classroom','simulation'].includes(p.category))return p.category;
    if(p.category==='past'&&['manual','upload','etd'].includes(p.origin))return 'past';
    const ref=R.data.materials?.find(m=>m.id===p.material_id);
    return ref?.kind==='mock'?'sample':'past';
  }
  function owner(p){
    if(['manual','upload'].includes(p.origin)||!['past','sample'].includes(group(p)))return 'custom';
    return 'school';
  }
  const shelf=()=>[...new Set([...(R.data.shelf??(R.data.attempts||[]).map(a=>a.paper_id)),...(R.data.drafts||[]).map(d=>d.paper_id)])]
    .map(id=>paper(id)||draftFor(id)?.paper).filter(Boolean).reverse();
  function entries(){
    const sets=shelf(),linked=new Set(sets.map(p=>p.material_id));
    const saved=new Set(),files=new Map();
    const rows=[];
    for(const m of R.data.materials||[]){
      if(!['past','mock'].includes(m.kind))continue;
      files.set(m.id,m);
      if(m.school_id)saved.add(m.school_ref||m.school_id);
      for(const other of m.also||[])saved.add(other.ref||other.id);
      if(linked.has(m.id))continue;
      rows.push({key:'file-'+m.id,material:m,area:m.school_id?'school':'custom',
        type:m.kind==='past'?'past':'sample',name:m.title||m.filename,year:m.year});
    }
    for(const p of sets){
      const m=files.get(p.material_id);
      rows.push({key:p.id,p,material:m,area:owner(p),type:group(p),name:title(p),year:m?.year});
    }
    for(const [kind,type] of [['paper','past'],['quiz','quiz']]){
      for(const link of desk.sources(kind)){
        if(saved.has(link.id))continue;
        rows.push({key:'school-'+link.id,area:'school',link,name:link.title,year:link.year,type});
      }
    }
    for(const link of desk.sources('material')){
      for(const file of link.paper_files||[]){
        if(saved.has(file.ref))continue;
        rows.push({key:'school-'+file.ref,area:'school',link,ref:file.ref,name:file.title,type:file.kind});
      }
    }
    return rows;
  }

  // Store navigation independently per exam. The actual papers, ongoing
  // attempts and the unsent composition draft have separate lifetimes.
  const storageKey=()=>`paper-location:${S.user?.id||''}:${desk.data.examId}`;
  function saved(){
    try{return JSON.parse(localStorage.getItem(storageKey())||'{}')||{};}catch{return {};}
  }
  let area='school',filter='',currentExam='',selectedKey='';
  const selectedTab=()=>area;
  function tabRows(rows=entries()){
    const list=rows.filter(r=>r.area===area);
    if(area==='custom')return [...list.filter(r=>r.p),...list.filter(r=>!r.p)];
    const rank={past:0,sample:1,quiz:2};
    // A refreshed activity keeps its old storage key even if a teacher
    // moved it. Use the position in Learning Mall, never the activity title.
    const position=r=>Number.isInteger(r.link?.order)?r.link.order:Number.MAX_SAFE_INTEGER;
    return list.sort((a,b)=>rank[a.type]-rank[b.type]||(a.type==='quiz'
      ?position(a)-position(b):(parseInt(b.year)||0)-(parseInt(a.year)||0)));
  }
  const quizSection=r=>r.type==='quiz'?(r.link?.section_path?.[0]||r.link?.section?.split(' / ')[0]||''):'';
  function reset(){filter='';}
  function enter(id){
    const rows=entries(),last=saved(),changed=currentExam!==desk.data.examId;
    const key=id||(!changed&&R.paperId)||last.active;
    const match=rows.find(r=>r.key===key);
    const target=match?.area||(['custom','new'].includes(key)?'custom':key==='school'?'school':null);
    const next=target||(!changed?area:rows.some(r=>r.area==='school')||desk.sources('material').length?'school':'custom');
    if(changed||area!==next||id==='new')filter='';
    currentExam=desk.data.examId;
    area=next;
    const list=tabRows(rows);
    const row=match||list.find(r=>r.key===last[area])||list[0];
    selectedKey=key==='new'||(!row&&area==='custom')?'new':row?.key||'school';
    R.paperId=selectedKey;
    if(selectedKey!=='new')last[area]=selectedKey;
    last.active=selectedKey;
    try{localStorage.setItem(storageKey(),JSON.stringify(last));}catch{}
  }
  function tabs(){
    return `<nav class="paper-sections" aria-label="练习分类">${[['school','学校试卷'],['custom','自建试卷']].map(([key,label])=>
      button('switchShelf',label,'','paper-tab',`data-shelf="${key}" ${area===key?'aria-current="page"':''}`)).join('')}
      ${area==='custom'?glyph('newPaper','新建试卷','plus'):''}</nav>`;
  }
  const sitting=r=>[r?.year,r?.semester,({F:'正考',R:'补考'})[r?.paper_type]||r?.paper_type].filter(Boolean).join(' · ');
  function sectionTitle(type){
    const settings=type==='past'&&desk.data.data.etd_settings?.[root.ExamPreparation.code(desk.current()?.course)];
    const directory=type==='sample'&&desk.sources('material').length;
    const action=settings?'settings':directory?'directory':'';
    const label=settings?'检索设置':'从课程目录识别试卷';
    const count=settings?.history?.candidates?.filter(c=>!settings.extra.includes(c.code)&&!settings.previous.includes(c.code)).length;
    if(count)return `<h3>${labels[type]}<button class="text-button programme-link" data-etd="settings" title="${label}">${count} 个旧课号待核对 ${icon('settings')}</button></h3>`;
    return `<h3>${labels[type]}${action?`<button data-etd="${action}" class="icon-button" title="${label}" aria-label="${label}">${icon(settings?'settings':'scan-search')}</button>`:''}</h3>`;
  }
  function paperRows(list,focused){
    const drafts=new Map((R.data.drafts||[]).map(d=>[d.paper_id,d]));
    if(active()&&R.draft)drafts.set(R.draft.paper_id,R.draft);
    const completed=new Set(attempts().map(a=>a.paper_id));
    const filtered=list.filter(r=>matches([r.name,quizSection(r),sitting(r.material||r.link),(r.material||r.link)?.matched_code].join(' '),filter));
    function item(row){
      const {p,name,year,key,link}=row;
      const draft=drafts.get(key),submitted=draft?.has_attempt||completed.has(key);
      const [state,description,shape]=draft?(submitted?['redo','重做中','rotate-ccw']:['started','正在做','']):
        submitted?['done','已做完','check']:['new','未开始',''];
      const source=row.material||link;
      const label=!p&&source?.paper_type?sitting(source):year&&!name.includes(String(year))?year+' · '+name:name;
      const mark=p?`<span class="paper-state is-${state}" role="img" title="${description}" aria-label="${description}">${shape?icon(shape):''}</span>`:'';
      return `<button data-room="selectPaper" ${attr(key)} title="${esc(source?.paper_type?label+' · '+name:label)}" ${focused===key?'aria-current="page"':''}>
        ${icon(link?'arrow-up-right':'file-text')}<span>${esc(label)}</span>${mark}</button>`;
    }
    if(!filtered.length&&filter)return '<p class="tree-empty">没有匹配的试卷</p>';
    if(area!=='school'||S.view!=='papers')return filtered.map(item).join('')||'<p class="tree-empty">暂无自建试卷</p>';
    return ['past','sample','quiz'].map(type=>{
      const group=filtered.filter(r=>r.type===type);
      if(!group.length&&(filter||type==='quiz'||type==='sample'&&!desk.sources('material').length))return '';
      if(type==='quiz'){
        // Mark consecutive sections in place. Combining repeated headings
        // into one bucket would change the school's order.
        let last='';
        return sectionTitle(type)+group.map(row=>{
          const section=quizSection(row);
          const heading=section&&section!==last?`<h4 class="quiz-section" title="${esc(section)}">${esc(section)}</h4>`:'';
          last=section;
          return heading+item(row);
        }).join('');
      }
      return sectionTitle(type)+(group.map(item).join('')||`<p class="tree-empty">暂无${labels[type]}</p>`);
    }).join('');
  }
  function hiddenSets(){
    const shown=new Set(shelf().map(p=>p.id));
    return catalog().filter(p=>!shown.has(p.id)&&owner(p)===area);
  }
  function directory(){
    const main=S.view==='papers';
    const list=main?tabRows():shelf().map(p=>({p,key:p.id,name:title(p)}));
    if(!list.length&&!main)return '';
    const focused=main?selectedKey:active()?R.draft?.paper_id:null;
    return `${main?tabs():''}<aside class="paper-tree side-directory" aria-label="试卷目录" ${main&&area==='custom'?'data-paper-drop':''}>
      ${!main?'<header><h2>试卷</h2></header>':''}
      ${list.length||filter?root.ExamFiles.search('find-paper','查找试卷',filter):''}
      <div class="paper-tree-list">${paperRows(list,focused)}</div>
      ${main&&area==='custom'&&selectedKey!=='new'&&root.PaperComposer.hasDraft()?button('newPaper','继续组卷','pencil-line','quiet-action return-to-draft'):''}
      ${main&&hiddenSets().length?button('restoreSets','其他已保存试卷','archive','quiet-action restore-sets'):''}
    </aside>`;
  }
  function restoreSets(){
    modalContent('其他已保存试卷',`<form data-desktop-form data-room-form="restorePapers">
      <div class="choose-questions">${hiddenSets().map(p=>`<label><input type="checkbox" name="paper" value="${esc(p.id)}"><span>${esc(title(p))}</span><small>${p.questions.length} 题</small></label>`).join('')}</div>
      <div class="error-message" role="alert"></div><div class="modal-actions"><button class="primary" type="submit">放回目录</button></div></form>`);
  }
  async function restorePapers(_,data){
    const ids=data.getAll('paper');
    if(!ids.length)throw Error('请选择试卷。');
    await send('shelf',{paper_ids:ids});
    modal.close();navigate('papers',ids[0]);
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
    if(p.sheet)return `<div class="paper-original">${root.ExamRoom.original(p.material_id,title(p))}</div>`;
    return `<div class="paper-preview">${p.questions.map((q,i)=>`<section>
      <div class="question-heading"><h2>第 ${i+1} 题</h2><span>${esc([q.section,kind(q),q.points].filter(Boolean).join(' · '))}</span></div>
      ${q.context?`<div class="question-context markdown">${md(q.context)}</div>`:''}
      <div class="question-prompt markdown">${md(q.prompt)}</div>
      ${q.source_material_id?button('original','查看原卷','file-text','quiet-action',attr(q.source_material_id)):''}
      ${q.options?.length?`<div class="answer-options">${q.options.map((option,j)=>`<div class="answer-option"><span class="answer-letter">${letter(j)}</span><span class="markdown">${md(option)}</span></div>`).join('')}</div>`:''}
      </section>`).join('')}</div>`;
  }
  function nextReviewQuestion(record){
    // The history includes older grades and retries. Only this answer sheet
    // can tell us which question still needs attention.
    return record.questions.find(q=>{
      const row=R.data.review.find(item=>item.id===q.id);
      const grade=row?.attempts.find(entry=>entry.id===record.id);
      if(!grade)return false;
      // A note (even a finished one) doesn't grade an unanswered self-check.
      if(grade.correct==null)return true;
      if(grade.correct || record.reviewed_at)return false;
      return !row.events?.some(event=>event.attempt_id===record.id &&
        (event.kind==='understood' || event.kind==='cause' && !event.missing));
    });
  }
  function history(p,records,memo){
    const latest=records[0],key=attr(p.id);
    const next=nextReviewQuestion(latest);
    return `<div class="paper-completed">
      <p>${summary(latest)}</p><div class="paper-actions">
      ${next?button('attempt','继续复盘','file-check-2','primary',`${attr(latest.id)} data-question="${esc(next.id)}"`):''}
      ${memo?button('memo','复盘笔记','notebook-pen','quiet-action',attr(memo.id)):next?'':button('attempt','复盘答卷','file-check-2','quiet-action',attr(latest.id))}
      ${mistakeIds(p).length?button('redoMistakes','重做错题','','outline-button',key):''}
      ${button('quick','重做整卷','',next?'outline-button':'primary',key)}</div>
      <details class="paper-rounds"><summary>历次答卷 <span>${records.length} 次</span>${icon('chevron-down')}</summary>
        ${records.map((a,i)=>`<button data-room="attempt" ${attr(a.id)}><strong>第 ${records.length-i} 次</strong>
          <span>${a.mode==='retry'?'单题重做':a.mode==='subset'?'选题':'整卷'}</span><time>${formatDate(a.submitted_at)}</time>${icon('chevron-right')}</button>`).join('')}
      </details></div>`;
  }
  function stage(name,actions,content,state,details=''){
    return `<main class="paper-stage" ${area==='custom'?'data-paper-drop':''}><article data-stage="${state}">
      <header><div class="paper-heading"><h1 title="${esc(name)}">${esc(name)}</h1>${details}</div>
        ${actions?`<div class="paper-actions">${actions}</div>`:''}</header>${content}</article></main>`;
  }
  function sourceMenu(row){
    const m=row.material,r=row.link;
    const sources=m?.school_id?[{id:m.school_id,ref:m.school_ref,origin:m.origin},...(m.also||[])]:r?[{id:r.id,ref:row.ref,origin:r.origin}]:[];
    if(!sources.length)return '';
    const material=sources.find(x=>x.ref&&x.origin!=='etd');
    return `<details class="desk-menu paper-sources"><summary class="icon-button" title="试卷来源与分类" aria-label="试卷来源与分类">${icon('ellipsis')}</summary>
      <div>${sources.map(x=>`<button data-school-read="${esc(x.id)}">${icon('arrow-up-right')}${x.origin==='etd'?'查看 ETD 题录':'打开 Learning Mall 原件'}</button>`).join('')}
      ${material?`<button data-etd="category" data-ref="${esc(material.ref)}" data-kind="${esc(row.type)}">${icon('folder')}更改资料分类</button>`:''}</div></details>`;
  }
  const answers=m=>m?.answers?.length?`<button class="quiet-action" data-etd="answers" data-id="${esc(m.id)}">${icon('file-check-2')}配套答案</button>`:'';
  function schoolOriginal(row){
    if(!row)return `<main class="paper-blank"><p>还没有学校试卷</p>
      <button class="outline-button" data-desk="check">${icon('refresh-cw')}同步学校资料</button></main>`;
    const {material:m,name,link:r,type}=row;
    if(r){
      const quiz=type==='quiz',fetch=r.kind==='material';
      return stage(name,fetch?sourceMenu(row):'',`<div class="paper-blank">
        ${quiz&&r.availability?`<p>${esc(r.availability)}</p>`:''}
        <p>${esc(quiz?'在 Learning Mall 上完成在线测验':r.download_reason||(fetch?'本机暂时没有这份原件。':'学校仅提供题录，原卷暂不可用。'))}</p>
        <button class="primary" data-school-${fetch?'fetch':'read'}="${esc(r.id)}">${icon(fetch?'cloud-download':'arrow-up-right')}${fetch?'获取原件':quiz?'打开在线测验':'查看学校题录'}</button></div>`,'link',
        r.matched_code?`<small>检索代码 ${esc(r.matched_code)}</small>`:'');
    }
    const actions=answers(m)+sourceMenu(row)+button('sheet','建立答题卡','list-ordered','quiet-action',attr(m.id))+button('scan','识别题目','','primary',attr(m.id));
    const detail=[m.matched_code,sitting(m)].filter(Boolean).join(' · ');
    return stage(name,actions,`<div class="paper-original">${root.ExamRoom.original(m.id,name)}</div>`,'original',
      detail?`<small>${esc(detail)}</small>`:'');
  }
  function markup(){
    if(currentExam!==desk.data.examId||!selectedKey)enter(R.paperId);
    const list=tabRows();
    if(selectedKey!=='new'&&!list.some(r=>r.key===selectedKey))enter(area);
    const aside=directory();
    if(selectedKey==='new')return aside+root.PaperComposer.markup();
    const row=list.find(r=>r.key===selectedKey),p=row?.p;
    if(!p)return aside+schoolOriginal(row);
    const d=draftFor(p.id),records=attempts().filter(a=>a.paper_id===p.id).reverse();
    const memo=R.data.review_notes?.[p.id],key=attr(p.id),details=glyph('paperInfo','试卷信息','info',key);
    if(d)return aside+stage(title(p),'',`<div class="resume-paper"><p>第 ${d.index+1} 题 · 共 ${d.paper.questions.length} 题</p>${button('resume','继续作答','arrow-right','primary',attr(d.id))}</div>`,'resume',details);
    if(records.length)return aside+stage(title(p),answers(row.material)+sourceMenu(row),history(p,records,memo),'history',details);
    const actions=answers(row.material)+sourceMenu(row)+button('start',p.suggested_minutes?`限时 ${p.suggested_minutes} 分钟`:'限时','timer','quiet-action',key)+button('quick','开始作答','','primary',key);
    return aside+stage(title(p),actions,preview(p),p.sheet?'original':'new',details+`<small>${p.questions.length} 题</small>`);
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
    if(e.target.id!=='find-paper')return;
    filter=e.target.value;
    const main=S.view==='papers';
    const list=main?tabRows():shelf().map(p=>({p,key:p.id,name:title(p)}));
    $('.paper-tree-list').innerHTML=paperRows(list,main?selectedKey:R.draft?.paper_id);icons();
  });
  register('directory',{markup},{
    switchShelf:b=>{
      const key=b.dataset.shelf;
      if(!R.busy&&key!==area)navigate('papers',key);
    },
    newPaper:()=>{
      if(R.busy||area!=='custom')return;
      navigate('papers','new');
      $('#compose-text')?.focus();
    },
    restoreSets,restorePapers,
    removePaper:b=>run(async()=>{
      await send('shelf',{paper_ids:[b.dataset.id],remove:true});
      modal.close();navigate('papers',area);toast('已移出目录，原卷和答卷仍保留');
    }),
    selectPaper:b=>{
      const id=b.dataset.id;
      if(R.busy||active()&&R.draft.paper_id===id)return;
      if(S.view!=='papers')return desk.go('papers',desk.data.examId,[id]);
      if(id===selectedKey){desk.drawer(false);return;}
      navigate('papers',id);
    },
    quick:b=>run(()=>quick(b)),redoMistakes:b=>run(()=>quick(b,true)),paperInfo:info
  });
  root.PaperDirectory={directory,markup,enter,reset,group,title,selectedTab};
})(window);
