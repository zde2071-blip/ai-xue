/* Folders are a student-defined view. Lesson and attempt links keep their IDs. */
(function notebook(root){
  'use strict';
  const desk=root.StudyDesktop,files=root.ExamFiles;
  let book=null,folder='',query='',editing=false,draft='',busy=false,conflict=false;
  const current=()=>book?.open;
  const collapsed=new Set();
  let reveal='';
  const courseReading=()=>S.view==='note'?book?.notes.find(n=>n.course_id===S.course?.id&&n.note_id===S.note?.id):null;
  const selected=()=>courseReading()||current();
  // Store only an identity and a position. Validate them against the latest
  // exam index before opening a note, including the pause during a new attempt.
  const positions=new Map();
  const placeKey=exam=>`study-notebook-${S.user?.id||'guest'}-${exam}`;
  let memoPosition=null,automatic=false;
  function position(exam){
    const key=placeKey(exam);
    if(positions.has(key))return positions.get(key);
    try{
      const saved=JSON.parse(localStorage.getItem(key));
      if(typeof saved?.id==='string'&&Number.isFinite(saved.top)&&saved.top>=0)return saved;
    }catch{}
  }
  function memoPane(){
    const body=$('.memo-columns');
    return body&&body.scrollHeight>body.clientHeight?body:$('.memo-scroll');
  }
  function remember(){
    if(!['note','memo'].includes(S.view)||!book||book.exam_id!==desk.current()?.id)return;
    const row=selected(),pane=S.view==='note'?$('.content-scroll'):memoPane();
    if(!row||!pane||(S.view==='memo'&&automatic))return;
    const key=placeKey(book.exam_id),saved={id:row.id,top:Math.max(0,pane.scrollTop)};
    positions.set(key,saved);
    try{localStorage.setItem(key,JSON.stringify(saved));}catch{}
  }
  root.addEventListener('pagehide',remember);
  const folderName=id=>book.folders[id]||'全部笔记';
  const find=id=>book.notes.find(n=>n.id===id);
  const textOrder=(a,b)=>a.localeCompare(b,'zh-CN',{numeric:true});
  const folderOrder=key=>key==='course'?0:key==='review'?1:2;
  function weekLabel(weeks){
    const ranges=[];
    for(const w of [...new Set(weeks)].sort((a,b)=>a-b)){
      const last=ranges.at(-1);
      if(last&&last[1]+1===w)last[1]=w;
      else ranges.push([w,w]);
    }
    return ranges.length?'第 '+ranges.map(([a,b])=>a===b?a:a+'–'+b).join('、')+' 周':'';
  }
  const matches=n=>root.StudyNavigation.matches({...n,filename:[n.filename,folderName(n.folder)].join(' ')},query);
  const rows=()=>files.annotate(book.notes).filter(matches);
  const fromExam=n=>n.exam_id&&n.exam_id!==book.exam_id?desk.data.data.exams.find(e=>e.id===n.exam_id)?.title||'其他考试':'';
  const types={course:'课程笔记',review:'复盘笔记',memo:'自建笔记'};
  const symbols={course:'notebook-pen',review:'clipboard-check',memo:'file-text'};
  const endpoint=(id='')=>`/api/exams/${encodeURIComponent(desk.current().id)}/notebook`+(id?'/'+encodeURIComponent(id):'');
  const post=(action,data)=>api('/api/notebook',{action,exam_id:book.exam_id,etag:book.etag,...data});
  const btn=(key,label,glyph,style='quiet-action',attrs='')=>`<button type="button" data-book="${key}" class="${style}" title="${esc(label)}" aria-label="${esc(label)}" ${attrs}>${glyph?icon(glyph):''}${style==='icon-button'?'':esc(label)}</button>`;
  const idAttr=id=>`data-id="${esc(id)}"`;
  function loadIndex(result){
    if(result.exam_id!==book?.exam_id){folder='';query='';collapsed.clear();}
    book=result;editing=false;draft='';conflict=false;
    if(!book.folders[folder])folder='';
    reveal=current()?.id||'';
    if(current())collapsed.delete(current().folder);
  }
  async function prepare(course,note,index){
    const id=desk.current()?.id;
    if(!id)return;
    const next=index||await api(endpoint());
    if(next.exam_id!==desk.current()?.id)return;
    loadIndex(next);
    const row=next.notes.find(n=>n.course_id===course&&n.note_id===note);
    if(row){reveal=row.id;collapsed.delete(row.folder);if(!rows().some(n=>n.id===row.id))query='';}
    desk.data.noteFrom='notebook';
  }
  // A receipt refresh must never reopen a note or reset a different editor.
  async function refreshReceipt(){
    const before=book,note=S.note;
    const next=await api(endpoint());
    if(book!==before||S.view!=='note'||S.note!==note||editing||busy||next.exam_id!==desk.current()?.id)return;
    book=next;
  }
  async function open(view,args,{restore=false}={}){
    let result=await api(endpoint(view==='memo'?args[0]:''));
    memoPosition=null;automatic=false;
    const saved=position(result.exam_id);
    if(restore&&view==='memo'&&saved?.id===args[0])memoPosition=saved;
    if(view==='notebook'){
      const last=saved?result.notes.find(n=>n.id===saved.id):
        result.notes.filter(n=>n.kind!=='course').sort((a,b)=>b.updated_at.localeCompare(a.updated_at))[0];
      if(last?.note_id&&last.course_id){
        S.view='notebook';
        return openNote(last.course_id,last.note_id,{restore:true,index:result,
          position:{courseId:last.course_id,noteId:last.note_id,top:saved.top}});
      }
      if(last){
        result=await api(endpoint(last.id));
        memoPosition=saved||null;automatic=!saved;
      }
    }
    loadIndex(result);
    if(current()&&!rows().some(n=>n.id===current().id))query='';
    S.view=current()?'memo':'notebook';
  }
  async function leave(){
    if(busy){toast('正在保存笔记，请稍候。');return false;}
    remember();
    if(editing&&draft!==current()?.content){
      try{await save();}catch(e){toast(e.message);return false;}
      if(editing)return false;
    }
    return true;
  }
  async function refresh(){
    if(!book||busy||modal.open||desk.data.pending||!['note','memo','notebook'].includes(S.view))return;
    const old=book,view=S.view;
    let next;
    try{next=await api(endpoint(current()?.id));}
    catch(e){
      if(e.status!==404||busy||book!==old||S.view!==view||desk.data.pending)throw e;
      if(editing){showConflict();return;}
      next=await api(endpoint());
    }
    if(busy||book!==old||S.view!==view||modal.open||desk.data.pending)return;
    if(old.etag===next.etag&&old.open?.version===next.open?.version)return;
    if(view==='note'&&S.editing)return;
    if(editing){showConflict();return;}
    if(document.activeElement?.id==='notebook-search')return;
    const top=memoPane()?.scrollTop||0;
    book=next;if(view==='memo'&&!current())S.view='notebook';render();
    const panel=memoPane();if(panel)panel.scrollTop=top;
  }
  function top(){
    const note=current();
    const actions=!note?'':editing?btn('cancel','取消编辑','')+btn('save','保存','check','primary'):
      btn('move','移动或改名','folder-input','icon-button',idAttr(note.id))+
      (note.kind==='course'?'':btn('edit','编辑','square-pen','icon-button'))+btn('export','导出 Markdown','download','icon-button');
    return {parts:[],actions};
  }
  function entry(n){
    const title=n.title.replace(/\s*·\s*(学习笔记|复盘)$/,'')||n.title;
    const active=selected()?.id===n.id;
    const hint=[n.title,fromExam(n),weekLabel(n.weeks),n.partial?'历史分段笔记':''].filter(Boolean).join(' · ');
    return `<div class="book-leaf ${active?'selected':''}">
      <button data-book="read" ${idAttr(n.id)} title="${esc(hint)}" ${active?'aria-current="page"':''}>
        ${icon('file-text')}<span>${esc(title)}</span></button>
      ${btn('move','移动或改名','folder-input','icon-button',idAttr(n.id))}</div>`;
  }
  function renderFolder(key,label,children,path){
    const branch=path.length?JSON.stringify([...path,'folder',key]):key;
    const expanded=!collapsed.has(branch);
    return `<section class="book-branch"><div class="book-folder">
      <button data-book="folder" data-id="${esc(key)}" data-folder-path="${esc(branch)}" aria-expanded="${expanded}">
        ${icon('chevron-right')}${icon('folder')}<span>${esc(label)}</span></button>
      ${btn('folderRename','重命名文件夹','pencil','icon-button',idAttr(key))}</div>
      ${expanded?`<div class="book-children">${children||`<button data-book="new" ${idAttr(key)} class="empty-folder">${icon('plus')}新建笔记</button>`}</div>`:''}</section>`;
  }
  function treeRows(){
    const folders=Object.entries(book.folders).sort(([a],[b])=>folderOrder(a)-folderOrder(b)||textOrder(folderName(a),folderName(b)));
    const held=(book.paused||[]).map(r=>({...r,weeks:[],independent:true})).filter(matches);
    const html=files.tree('notes',[...rows(),...held],{query,folders,folder:renderFolder,reveal,
      entry:r=>r.draft?`<button class="book-held" data-book="resume" ${idAttr(r.draft)} title="正在作答，交卷后可看笔记">${icon('lock-keyhole')}<span>${esc(r.title)}</span></button>`:entry(r)});
    reveal='';
    return html||`<p class="tree-empty">${query?'没有匹配的笔记':'暂无笔记'}</p>`;
  }
  function refreshTree(){
    const list=$('#notebook-files');
    if(list){list.innerHTML=treeRows();icons();}
  }
  function directory(){
    if(!book||book.exam_id!==desk.current()?.id)return '';
    return `<aside class="book-directory desk-directory side-directory" aria-label="笔记目录">
      <header><h2>笔记</h2><details class="file-order book-add"><summary class="icon-button" aria-label="新建" title="新建">${icon('plus')}</summary><div role="menu" aria-label="新建笔记或文件夹">${btn('new','新建笔记','file-plus','text-button')}${btn('folderAdd','新建文件夹','folder-plus','text-button')}</div></details>${files.menu('notes',{icon:'ellipsis',label:'更多选项',extra:`<button type="button" data-order-extra data-book="organize">${icon('sparkles')}AI 整理</button>`})}${S.view==='note'?desk.control('tree','收起目录','panel-left','aria-expanded="true"'):''}</header>
      ${files.search('notebook-search','搜索笔记',query)}
      <div class="book-folders" id="notebook-files">${treeRows()}</div>
      </aside>`;
  }
  function links(n){
    if(n.kind==='review'){
      return `<aside class="memo-links"><h2>答卷记录</h2>${fromExam(n)?`<p>${esc(fromExam(n))}</p>`:''}
        ${[...n.attempts].reverse().map(a=>`<details ${a.id===n.attempts.at(-1)?.id?'open':''}><summary>${icon('chevron-right')}
          ${a.mode==='full'?'整卷第 '+a.round+' 次':a.mode==='retry'?'单题重做':'选题练习'}<small>${esc(a.at.slice(0,10))}</small></summary>
          <div class="memo-questions">${a.questions.map(q=>`<button data-book="attempt" data-attempt="${a.id}" data-question="${q.id}">Q${esc(q.number)}</button>`).join('')}</div>
          <button class="text-button" data-book="attempt" data-attempt="${a.id}">打开答卷 ${icon('arrow-up-right')}</button>
        </details>`).join('')}</aside>`;
    }
    const refs=(n.sources||[]).map(find).filter(Boolean);
    if(!refs.length)return '';
    return `<aside class="memo-links"><h2>来源笔记</h2>${refs.map(r=>btn('read',r.title,symbols[r.kind],'quiet-action',idAttr(r.id))).join('')}</aside>`;
  }
  function markup(){
    const n=current();
    if(n)return `${directory()}<div class="memo-columns"><main class="memo-scroll"><article class="memo-body">
      ${editing?`<div id="memo-notice" class="inline-notice" role="alert" ${conflict?'':'hidden'}>
          文件或目录已更新，当前编辑已保留。
          ${btn('copy','复制我的编辑','','text-button')}${btn('backup','另存草稿','','text-button')}${btn('reload','读取最新文件','','text-button')}</div>
        <textarea aria-label="Markdown 笔记正文" id="memo-content" maxlength="1000000" spellcheck="false">${esc(draft)}</textarea>
        <p class="paper-note">Markdown · ⌘ / Ctrl + S 保存</p>`:`<div class="markdown">${/^#\s/.test(n.content.trim())?'':`<h1>${esc(n.title)}</h1>`}${md(n.content)}</div>`}</article></main>${editing?'':links(n)}</div>`;
    const first=book.notes.find(n=>n.kind==='course'&&!n.reviewed)||book.notes[0],held=book.paused?.[0];
    return `${directory()}<main class="book-landing">${first?`<h1>${esc(first.title)}</h1>${btn('read','阅读笔记','book-open','primary',idAttr(first.id))}`:
      held?btn('resume','继续作答','arrow-right','primary',idAttr(held.draft)):btn('new','新建笔记','plus','outline-button')}</main>`;
  }
  function mountQuestions(){
    const course=S.view==='note',row=course?courseReading():current();
    if(!row||book.exam_id!==desk.current()?.id||editing||course&&S.editing)return;
    const body=$(course?'#note-body':'.memo-body>.markdown');
    const version=course?S.note.etag:row.version;
    async function update(mark,fields){
      const before=book;
      const next=await post('mark',{id:row.id,version,mark_id:mark.id,...fields});
      if(book!==before||next.exam_id!==desk.current()?.id||selected()?.id!==row.id)return;
      book=next;
      if(course)delete book.open;
      mountQuestions();
    }
    root.NoteQuestions?.mount(body,row,{
      source:m=>(find(m.source_id)?.title.replace(/ · 复盘$/,'')||'原题')+' · Q'+m.number,
      open:m=>desk.go('review',find(m.source_id).exam_id,[m.attempt_id,m.question_id,'history',book.exam_id]),
      edit:m=>promptForm('更正标记','<label class="field"><span>想记住的地方</span>'+
        '<textarea name="reason" rows="4" maxlength="320" required>'+esc(m.reason)+'</textarea></label>',
        '保存',async data=>{await update(m,{reason:data.get('reason')});modal.close();}),
      dismiss:async m=>{
        if(busy)return;
        busy=true;
        try{await update(m,{dismiss:true});}
        finally{busy=false;}
      }
    });
  }
  function mount(){
    mountQuestions();
    if(editing)$('#memo-content')?.focus();
    const saved=memoPosition;
    if(saved&&current()?.id===saved.id){
      memoPosition=null;
      requestAnimationFrame(()=>{
        if(S.view==='memo'&&current()?.id===saved.id)memoPane()?.scrollTo({top:saved.top,behavior:'instant'});
      });
    }
  }
  function promptForm(title,body,submit,callback){
    modalContent(title,`<form id="book-form" data-desktop-form>${body}<p class="error-message" role="alert"></p>
      <div class="modal-actions"><button type="button" data-action="close-modal" class="outline-button">取消</button>
      <button type="submit" class="primary">${esc(submit)}</button></div></form>`);
    const f=$('#book-form');
    f.onsubmit=async e=>{
      e.preventDefault();if(busy)return;
      const submit=$('[type=submit]',f),values=new FormData(f);
      busy=true;submit.disabled=true;submit.textContent='处理中…';modal.dataset.working='1';
      try{await callback(values,f);}
      catch(error){$('.error-message',f).textContent=error.message;}
      finally{busy=false;submit.disabled=false;submit.textContent=submit.dataset.label||title;delete modal.dataset.working;}
    };
    $('[type=submit]',f).dataset.label=submit;
    $('input[type=text],textarea',f)?.focus();
  }
  function editFolder(id=''){
    promptForm(id?'重命名文件夹':'新建文件夹',`<label class="field"><span>文件夹名称</span>
      <input type="text" name="name" value="${id?esc(folderName(id)):''}" maxlength="160" placeholder="如 词汇、概念或 复习/方法" required></label>`,'保存',async data=>{
      const label=data.get('name'),opened=current()?.id;
      const updated=await post('folder',{id,name:label});book=opened?await api(endpoint(opened)):updated;
      folder=Object.keys(book.folders).find(key=>book.folders[key]===label.trim())||'';modal.close();render();
    });
  }
  function moveOrNew(id){
    const n=id?find(id):null;
    const target=n?.folder||folder||'course';
    promptForm(n?'移动或改名':'新建笔记',`<label class="field"><span>笔记标题</span>
      <input type="text" name="title" maxlength="160" value="${esc(n?.title)}" required></label>
      <label class="field"><span>放入文件夹</span><input name="folder" value="${esc(folderName(target))}" list="folder-list" required maxlength="160">
        <datalist id="folder-list">${Object.values(book.folders).map(label=>`<option value="${esc(label)}"></option>`).join('')}</datalist></label>
      ${n?'<p class="paper-note">只更改笔记目录中的名称和位置。原课件、答卷和笔记正文都会保留。</p>':
        '<label class="field"><span>正文</span><textarea name="content" rows="9" placeholder="支持 Markdown…" required maxlength="1000000"></textarea></label>'}`,
      n?'保存':'创建',async data=>{
        const note=Object.fromEntries(data);
        const plan=n?{moves:[{id,...note}]}:{create:[note]};
        const result=await post('apply',{plan});
        modal.close();
        if(n&&current()){book=await api(endpoint(current().id));collapsed.delete(find(id)?.folder);render();return;}
        book=result;folder=Object.keys(book.folders).find(key=>book.folders[key]===note.folder.trim())||'';
        collapsed.delete(folder);query='';
        if(result.open){
          if(S.view==='note'){closeDrawer();stopPronunciation();S.editing=false;}
          S.view='memo';editing=false;draft='';automatic=false;
        }
        render();
      });
  }
  function organize(){
    if(!book.notes.length){toast('先在本场考试中添加笔记。');return;}
    const selected=new Set(rows().map(n=>n.id));
    promptForm('AI 整理笔记',`<label class="field"><span>你想如何整理</span>
      <textarea rows="3" name="request" maxlength="3000" required placeholder="比如，把复盘里的英文词汇整理成一篇笔记，放在「词汇」里。再把错因按考点分类。"></textarea></label>
      <h3 class="compose-title">交给本机 AI 的笔记</h3>
      <div class="choose-questions">${book.notes.map(n=>`<label><input type="checkbox" name="notes" value="${esc(n.id)}" ${selected.has(n.id)?'checked':''}><span>${esc(n.title)}</span><small>${esc(folderName(n.folder))}</small></label>`).join('')}</div>
      <p class="paper-note">先预览建议，确认后再调整。保留原文、学习记录和原答卷。</p>`,'生成预览',async data=>{
      const preview=await post('plan',{request:data.get('request'),notes:data.getAll('notes')});
      if(!modal.open)return;
      const {moves,create}=preview.plan;
      promptForm('预览整理方案',`<p class="modal-description">移动或改名 ${moves.length} 篇 · 新建 ${create.length} 篇</p>
        <div class="organize-preview">${moves.map(m=>`<section>${esc(find(m.id).title)} ${icon('arrow-right')} <strong>${esc(m.folder)} / ${esc(m.title)}</strong></section>`).join('')}
          ${create.map(n=>`<details open><summary>新建 · ${esc(n.folder)} / ${esc(n.title)}</summary>
            <small>${esc(n.sources.map(id=>find(id)?.title).filter(Boolean).join('、'))}</small><div class="markdown">${md(n.content)}</div></details>`).join('')}</div>`,'确认整理',async()=>{
          const result=await post('apply',preview);
          const opened=current()?.id;
          book=opened?await api(endpoint(opened)):result;
          if(S.view==='note')delete book.open;
          if(S.view==='notebook'&&book.open)S.view='memo';
          query='';folder='';collapsed.clear();modal.close();render();toast('笔记已整理。');
        });
    });
    root.DesktopSettings.requireAI($('#book-form'));
  }
  function showConflict(){
    conflict=true;
    const notice=$('#memo-notice');
    if(notice?.hidden){notice.hidden=false;notice.scrollIntoView({block:'nearest'});}
  }
  async function reload(){
    busy=true;
    try{
      const next=await api(endpoint(current().id));
      if(next.open.version!==current().version){
        if(draft!==current().content&&!confirm('读取最新文件会放弃本页未保存的编辑。请先复制需要保留的内容。继续读取？'))return;
        draft=next.open.content;
      }
      book=next;conflict=false;render();
    }finally{busy=false;}
  }
  async function save(){
    if(busy||!editing)return;
    const id=current().id;
    busy=true;
    try{
      // The textarea stays writable during a save. Chain a newer edit against
      // the returned version before replacing the editor or leaving the page.
      let sent;
      do{
        sent=draft;
        const before=book;
        const result=await post('save',{id,content:sent,version:before.open.version});
        if(book!==before||result.exam_id!==desk.current()?.id||result.open?.id!==id||S.view!=='memo')return;
        book=result;
      }while(draft!==sent);
      editing=false;draft='';conflict=false;render();toast('笔记已保存。');
    }catch(error){
      if(error.status===409)showConflict();
      throw error;
    }finally{busy=false;}
  }
  async function handle(b){
    if(busy)return;
    const {book:key,id}=b.dataset;
    if(key==='folder'){
      folder=id;
      const path=b.dataset.folderPath;
      if(collapsed.has(path))collapsed.delete(path);else collapsed.add(path);
      refreshTree();return;
    }
    if(['folderAdd','folderRename','move','new','organize'].includes(key)){
      if(S.busy||S.threadBusy||desk.data.pending){toast('请等当前操作完成。');return;}
      if(S.view==='note'&&S.editing&&!await saveEditingNote())return;
      if(S.view==='note'&&key==='new')remember();
      if(editing&&!await leave())return;
      if(editing){editing=false;render();}
    }
    if(key==='folderAdd')return editFolder();
    if(key==='folderRename')return editFolder(id);
    if(key==='move')return moveOrNew(id);
    if(key==='new'){folder=id||folder;return moveOrNew();}
    if(key==='organize')return organize();
    if(key==='read'){
      const n=find(id);
      if(n.kind==='course'&&n.note_id)return desk.go('note',book.exam_id,[n.course_id,n.note_id,'notebook']);
      if(n.kind==='course'){
        return root.StudyDesk.readImported(n.id);
      }
      return desk.go('memo',book.exam_id,[id]);
    }
    if(key==='resume'){
      const row=book.paused.find(d=>d.draft===id);
      return desk.go('mock',row.exam,[row.draft]);
    }
    if(key==='attempt')return desk.go('review',current().exam_id,[b.dataset.attempt,b.dataset.question||'','history',book.exam_id]);
    if(key==='edit'){editing=true;conflict=false;draft=current().content;render();return;}
    if(key==='copy'&&editing){
      try{await navigator.clipboard.writeText(draft);toast('编辑内容已复制。');}
      catch{$('#memo-content').select();toast('已选中全部编辑，请按 ⌘ / Ctrl + C 复制。');}
      return;
    }
    if(key==='backup'&&editing)return downloadNote(new Blob([draft],{type:'text/markdown'}),current().title+'-草稿','md');
    if(key==='reload'&&editing)return reload();
    if(key==='save')return save();
    if(key==='cancel'){
      if(draft===current().content||confirm('放弃本次编辑？')){editing=false;draft='';render();}
      return;
    }
    if(key==='export')downloadNote(new Blob([current().content],{type:'text/markdown'}),current().title,'md');
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-book]');
    if(b){e.preventDefault();handle(b).catch(error=>toast(error.message));}
  });
  document.addEventListener('input',e=>{
    if(e.target.id==='notebook-search'){query=e.target.value;refreshTree();}
    if(e.target.id==='memo-content')draft=e.target.value;
  });
  document.addEventListener('keydown',e=>{
    if(!(e.metaKey||e.ctrlKey)||document.querySelector('dialog[open]'))return;
    if(S.view==='memo'&&editing&&e.key.toLowerCase()==='s'){e.preventDefault();save().catch(err=>toast(err.message));}
    if(S.view==='notebook'&&e.key.toLowerCase()==='k'){e.preventDefault();$('#notebook-search')?.focus();}
  });
  root.addEventListener('beforeunload',e=>{
    if(editing&&(busy||draft!==current()?.content)){e.preventDefault();e.returnValue='';}
  });
  root.ExamNotebook={open,prepare,refreshReceipt,top,directory,refreshTree,route:()=>[current().id],markup,mount,mountQuestions,leave,refresh};
})(window);
