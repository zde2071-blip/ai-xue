/* Only the last opened record ID is remembered on disk. Keep unsent questions
   and selections separate for every student, exam and conversation. */
(function studyChat(root){
  'use strict';
  const desk=root.StudyDesktop,library=root.StudyDesk,files=root.ExamFiles;
  const rooms=new Map();
  const prompts={
    week:'带我学习本周的课程内容。先梳理重点，再用例子逐步讲解。',
    exam:'根据这次考试的范围和要求，帮我梳理考点，安排复习顺序。'
  };
  const noteRequest='请把这次对话中学到的内容整理成一篇笔记。';
  function room(){
    const exam=desk.current().id,key='study-chat-'+JSON.stringify([S.user?.id,exam]);
    if(!rooms.has(key)){
      let id='';
      try{id=localStorage.getItem(key)||'';}catch{}
      rooms.set(key,{key,exam,id,sessions:[],open:null,drafts:new Map()});
    }
    return rooms.get(key);
  }
  function draft(r){
    if(!r.drafts.has(r.id))r.drafts.set(r.id,{text:'',selected:[]});
    return r.drafts.get(r.id);
  }
  function remember(r){
    try{localStorage.setItem(r.key,r.id);}catch{}
  }
  const visible=r=>S.view==='materials'&&desk.current()?.id===r.exam&&room()===r&&library.chatting()&&!desk.data.pending;
  function update(r,focus=false){
    if(!visible(r))return;
    render();
    if(focus&&!modal.open&&!root.DesktopSettings?.tab())$('#study-chat-question')?.focus({preventScroll:true});
  }
  async function request(r,action,data){
    const result=await api('/api/study-chat',{exam_id:r.exam,action,...data});
    if(result.exam_id!==r.exam||!Array.isArray(result.sessions)||
      (action!=='list'&&(!result.open?.id||data.id&&data.id!==result.open.id))){
      throw new Error('学习记录已变化，请重新打开。');
    }
    return result;
  }
  // A redo can temporarily withdraw a previous conversation. Never paint a
  // cached answer or even its title while checking access, including on failure.
  async function enter(r=room(),id=r.id){
    const ticket=r.ticket={};
    Object.assign(r,{id,loading:true,open:null,sessions:[],loadError:''});
    try{
      const result=await request(r,id?'open':'list',id?{id}:{});
      if(ticket!==r.ticket)return;
      r.sessions=result.sessions;r.open=id?result.open:null;
      r.ready=true;remember(r);
    }catch(e){
      if(ticket!==r.ticket)return;
      if(id&&e.status===404){
        r.pending=null;
        return enter(r,'');
      }
      r.loadError=e.message;
    }finally{if(ticket===r.ticket)r.loading=false;}
  }
  async function refreshAccess(){
    if(S.view!=='materials'||!desk.current()||!library.chatting()||desk.data.pending||modal.open)return;
    const r=room(),{ticket,sessions}=r;
    if(r.checking||r.loading||!r.ready||r.loadError)return;
    r.checking=true;
    try{
      const result=await request(r,'list',{});
      if(!visible(r)||ticket!==r.ticket||sessions!==r.sessions)return;
      const fresh=result.sessions;
      if(r.id&&!fresh.some(s=>s.id===r.id)){
        Object.assign(r,{ticket:{},pending:null,id:'',open:null,sessions:fresh});
        remember(r);update(r);
      }else if(JSON.stringify(sessions)!==JSON.stringify(fresh)){
        r.sessions=fresh;
        const list=$('.chat-directory');
        if(list){list.outerHTML=sidebar(r);icons();}
      }
    }finally{r.checking=false;}
  }
  root.addEventListener('focus',()=>refreshAccess().catch(()=>{}));
  function materials(){
    const available=new Set(library.scoped('learning').filter(x=>x.available!==false).map(x=>x.id));
    return library.lessons().filter(row=>row.source&&!row.remote&&(!row.paper_kind||row.paper_kind==='lesson')&&available.has(row.source));
  }
  const path=row=>[...files.directory(row),row.title].filter(Boolean).join(' / ');
  function choose(r){
    const rows=materials(),chosen=draft(r).selected;
    const picked=new Set(rows.filter(x=>chosen.includes(x.source)).map(x=>x.source));
    modalContent('选择课程资料',`<div class="chat-picker">
      ${files.search('study-chat-search','搜索课件或目录','')}
      <div class="tree-scroll"></div>
      <footer><small></small><button type="button" class="outline-button" data-action="close-modal">取消</button>
        <button type="button" class="primary" data-apply>确定</button></footer></div>`);
    const host=$('.chat-picker',modal),list=$('.tree-scroll',host),search=$('input[type=search]',host);
    function count(){
      $('footer small',host).textContent=picked.size?'已选 '+picked.size+' 份'+(picked.size>=24?'（已达上限）':''):'由 AI 查找资料';
      for(const box of $$('input[type=checkbox]',list))box.disabled=picked.size>=24&&!box.checked;
    }
    function show(){
      const q=search.value.trim().toLocaleLowerCase();
      const matches=rows.filter(row=>path(row).toLocaleLowerCase().includes(q));
      list.innerHTML=files.originalLessons(matches,row=>`<label title="${esc(path(row))}">
        <input type="checkbox" value="${esc(row.source)}" ${picked.has(row.source)?'checked':''}>
        <span>${esc(row.title)}</span></label>`,!!q)||
        (q?'<p class="tree-empty">没有匹配的课件</p>':'<p class="tree-empty">暂无已下载的课件。<button class="text-button" data-study-chat="files">打开课程资料</button></p>');
      count();icons();
    }
    search.oninput=show;
    list.onchange=e=>{
      const input=e.target;
      if(input.checked)picked.add(input.value);else picked.delete(input.value);
      count();
    };
    $('[data-apply]',host).onclick=()=>{
      modal.close();
      if(!visible(r))return;
      draft(r).selected=rows.filter(x=>picked.has(x.source)).map(x=>x.source);
      update(r,true);
    };
    show();search.focus();
  }
  const dateFormat=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  function timestamp(value){
    const date=new Date(value);
    return Number.isFinite(date.getTime())?dateFormat.format(date):'';
  }
  function sidebar(r){
    const blocked=r.pending||r.loading?'disabled':'';
    const rows=r.sessions.map(s=>{
      const time=timestamp(s.updated_at),saved=r.drafts.get(s.id);
      const unsent=(saved?.text||saved?.selected.length)&&s.id!==r.id;
      return `<button type="button" data-study-chat="open" data-id="${esc(s.id)}"
        ${s.id===r.id?'aria-current="page"':''} ${blocked} title="${esc([s.title,s.stage,time].filter(Boolean).join(' · '))}">
        <span>${esc(s.title)}</span><small>${unsent?'草稿':esc(time)}</small></button>`;
    }).join('');
    return `<aside class="desk-directory side-directory chat-directory" aria-label="学习记录与课程资料">
      <button type="button" data-study-chat="new" ${r.id?'':'aria-current="page"'} ${blocked}>${icon('plus')}新建学习</button>
      <button type="button" data-study-chat="files">${icon('folder')}课程资料</button>
      <h2>学习记录</h2><div class="chat-sessions">${rows||(!r.loadError?'<p>暂无学习记录</p>':'')}</div>
    </aside>`;
  }
  function plan(r){
    if(!r.open)return '';
    const {stage,outline}=r.open;
    return `<header class="chat-plan">
      <details ${draft(r).expanded?'open':''}><summary>${icon('chevron-right')}本轮提纲${stage?`<span>${esc(stage)}</span>`:''}</summary>
      <ol>${outline.map(item=>`<li>${esc(item)}</li>`).join('')||'<li>还没有提纲，可以先说说你的学习目标。</li>'}</ol></details>
      <button type="button" class="quiet-action" data-study-chat="note" ${r.pending?'disabled':''}>${icon('notebook-pen')}生成笔记</button>
    </header>`;
  }
  function turn({question,answer,sources,note}){
    return `<article class="chat-turn"><div class="study-user">${esc(question)}</div>
      <div class="study-assistant"><div class="markdown">${md(answer)}</div></div>
      ${sources?.length?`<div class="chat-sources">${icon('book-open')}<span>资料来源 · ${esc(sources.join('、'))}</span></div>`:''}
      ${note?.id?`<button type="button" class="chat-note" data-study-chat="read" data-id="${esc(note.id)}">
        ${icon('notebook-text')}<span>${esc(note.title)}</span>查看笔记${icon('arrow-up-right')}</button>`:''}</article>`;
  }
  function composer(r,empty){
    const d=draft(r),waiting=!!r.pending,disabled=waiting?'disabled':'';
    const names=new Map(d.selected.length?materials().map(row=>[row.source,row.title]):[]);
    const chips=d.selected.map(id=>{
      const name=esc(names.get(id)||'课件不可用');
      return `<button type="button" data-study-chat="remove" data-id="${esc(id)}" aria-label="移除 ${name}" title="${name}" ${disabled}>
        ${icon('file-text')}<span>${name}</span>${icon('x')}</button>`;
    }).join('');
    return `<div class="chat-compose">${empty?'<h1>今天想学什么？</h1>':''}
      ${d.error?`<div class="chat-error" role="alert"><span>${esc(d.error)}</span>
      <button class="text-button" data-study-chat="${d.conflict?'reload':'retry'}">${d.conflict?'重新打开':'重试'}</button></div>`:''}
      <form class="study-chat-input" data-desktop-form>
        ${chips?`<div class="chat-attachments">${chips}</div>`:''}
        <textarea id="study-chat-question" aria-label="向 AI 提问" rows="1" ${disabled}
          placeholder="${empty?'说说你的学习目标，AI 会从课程资料里查找相关内容':'继续追问…'}">${esc(waiting&&!r.pending.note?'':d.text)}</textarea>
        <div><button type="button" class="quiet-action" data-study-chat="pick" ${disabled}>${icon('paperclip')}选择课程资料</button>
          <button type="submit" class="send-button" aria-label="发送问题" ${waiting||!d.text.trim()?'disabled':''}>${icon('arrow-up')}</button></div>
      </form>
      ${empty?`<div class="chat-prompts"><button type="button" data-study-chat="week">${icon('calendar-days')}本周学习</button>
        <button type="button" data-study-chat="exam">${icon('list-checks')}考前复习</button></div>`:''}</div>`;
  }
  function markup(){
    const r=room(),empty=!r.open&&!r.pending;
    const pending=r.pending?`<article class="chat-turn"><div class="study-user">${esc(r.pending.question)}</div>
      <div class="study-waiting" role="status">${icon('loader-circle')}${r.pending.note?'正在整理笔记…':'正在思考…'}</div></article>`:'';
    return `${sidebar(r)}<main class="study-chat${empty?' chat-welcome':''}">
      ${r.loadError?`<div class="chat-error" role="alert"><span>${esc(r.loadError)}</span><button class="text-button" data-study-chat="reload">重新读取</button></div>`:''}
      ${r.loading?'<div class="study-waiting" role="status">正在打开学习记录…</div>':
        r.id&&!r.open?'':`${plan(r)}${empty?'':`<div class="chat-scroll"><div class="chat-thread">${r.open?.turns.map(turn).join('')||''}${pending}</div></div>`}
        ${composer(r,empty)}`}</main>`;
  }
  async function send(r,note=false){
    const d=draft(r),question=note?noteRequest:d.text.trim();
    if(!question||r.pending||r.loading||r.id&&!r.open)return;
    if(!S.settings?.connected)return showSettings();
    const data={question,selected:note?[]:d.selected.slice()};
    if(r.open)Object.assign(data,{id:r.id,version:r.open.version});
    if(note)data.note=true;
    const ticket=r.ticket;
    r.pending=data;d.error='';d.top=null;update(r);
    try{
      const result=await request(r,'send',data);
      if(r.pending!==data)return;
      if(!r.id){r.drafts.delete('');r.id=result.open.id;r.drafts.set(r.id,d);}
      if(r.ticket!==ticket)await enter(r);
      else{r.sessions=result.sessions;r.open=result.open;r.ready=true;r.loadError='';remember(r);}
      if(!note){d.text='';d.selected=[];}
      d.top=null;d.conflict=false;
    }catch(e){
      if(r.pending!==data)return;
      if(e.status===404&&r.id)await enter(r,'');
      else{d.error=e.message;d.retryNote=note;d.conflict=e.status===409;}
    }finally{
      if(r.pending===data)r.pending=null;
      if(!r.pending)update(r,true);
    }
  }
  function mount(){
    if(!$('.study-chat'))return;
    const r=room(),d=draft(r),area=$('#study-chat-question');
    if(!r.ready&&!r.loadError&&!r.loading){
      enter(r).then(()=>update(r));
    }
    if(!area)return;
    const scroll=$('.chat-scroll'),plan=$('.chat-plan details');
    if(plan)plan.ontoggle=()=>{d.expanded=plan.open;};
    if(scroll){
      const last=$('.chat-turn:last-child',scroll);
      scroll.scrollTop=d.top??(last?last.getBoundingClientRect().top-scroll.getBoundingClientRect().top-20:0);
      scroll.onscroll=()=>{if(scroll.isConnected)d.top=scroll.scrollTop;};
    }
    const resize=()=>{
      area.style.height='auto';area.style.height=area.scrollHeight+'px';
      area.form.querySelector('[type=submit]').disabled=!area.value.trim()||!!r.pending;
    };
    resize();
    area.oninput=()=>{d.text=area.value;resize();};
    area.onkeydown=e=>{
      if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();area.form.requestSubmit();}
    };
    area.form.onsubmit=e=>{e.preventDefault();send(r).catch(error=>toast(error.message));};
  }
  async function handle(button){
    const r=room(),d=draft(r),{studyChat:action,id}=button.dataset;
    if(action==='files'){
      if(modal.open)modal.close();
      library.showFiles(true);return;
    }
    if(action==='back'||action==='attach'){
      if(action==='attach'){
        if(r.pending||r.loading)return toast('请等本次回答完成后再加入课件。');
        if(!library.original(id))throw new Error('课件已移走，请重新选择。');
        if(!d.selected.includes(id)&&d.selected.length>=24)return toast('最多可选 24 份课程资料，请先移除一份。');
      }
      const check=enter(r);
      library.showFiles(false);await check;
      if(action==='attach'&&!draft(r).selected.includes(id))draft(r).selected.push(id);
      update(r,true);return;
    }
    if(action==='read')return desk.go('memo',r.exam,[id]);
    if(r.pending||r.loading)return;
    if(action==='new'){
      r.id='';r.open=null;r.loadError='';remember(r);update(r,true);return;
    }
    if(action==='open'||action==='reload'){
      const request=enter(r,action==='open'?id:r.id);
      update(r);await request;
      if(!r.loadError)draft(r).error='';
      update(r,true);return;
    }
    if(action==='pick')return choose(r);
    if(action==='note'||action==='retry')return send(r,action==='note'||d.retryNote);
    if(action==='remove')d.selected=d.selected.filter(i=>i!==id);
    if(Object.hasOwn(prompts,action)){
      const text=d.text.trim();
      d.text=(!text||Object.values(prompts).includes(text)?'':text+'\n')+prompts[action];
    }
    update(r,true);
  }
  document.addEventListener('click',e=>{
    const btn=e.target.closest('[data-study-chat]');
    if(!btn||btn.disabled||S.view!=='materials'||desk.data.pending)return;
    e.preventDefault();handle(btn).catch(error=>toast(error.message));
  });
  root.StudyChat={markup,mount,enter,refreshAccess};
})(window);
