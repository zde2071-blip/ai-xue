(function studyDesk(root){
  'use strict';
  const nav=root.StudyNavigation, desk=root.StudyDesktop,files=root.ExamFiles;
  const blank=()=>({open:false,files:false,selected:'',query:''});
  let state=blank();
  const chatting=()=>!!root.StudyChat&&!state.files;
  function showFiles(show){
    state.files=show;
    desk.drawer(false);
    render();
  }
  const progress=()=>desk.current()?.progress;
  const receipt=()=>progress()?.lessons?.find(r=>r.unit_id===S.course?.id&&r.note===`note-${S.course.id}-${S.note?.id}`);
  const visible=(row,mode)=>{
    if(!progress()?.lessons)return true;
    return progress().lessons.some(r=>mode==='review'?r.notes.some(n=>n.id===row.id):r.source===row.id);
  };
  const recentKey=()=>`desk-recent-${S.user.id}-${desk.current().id}`;
  const courseKey=name=>root.ExamPreparation.code(name).trim().toLocaleUpperCase();
  const title=row=>row.title||row.filename||'未命名';
  const belongsTo=(row,exam)=>courseKey(row.course||row.tags?.course||row.course_label||row.title)===courseKey(exam.course);
  const allRows=mode=>nav.entriesFor(mode,S.courses,S.resources);
  function scoped(mode){
    const owners=new Map(S.courses.map(x=>[x.id,x]));
    const rows=allRows(mode).filter(row=>{
      const owner=owners.get(row.unit_id);
      const label=row.course||owner?.tags?.course||owner?.course_label||owner?.title;
      return visible(row,mode)&&belongsTo({...row,course:label},desk.current());
    });
    if(mode!=='learning')return rows;
    const labels=new Map((progress()?.lessons||[]).filter(l=>l.school_id).map(l=>[l.source,l.title]));
    return rows.map(r=>labels.has(r.id)?{...r,title:labels.get(r.id)}:r);
  }
  const belongs=cid=>scoped('learning').some(r=>r.unit_id===cid)||scoped('review').some(r=>r.unit_id===cid);
  const original=(id=desk.data.selected)=>scoped('learning').find(row=>row.id===id&&row.available!==false);
  function recents(){
    try{
      const value=JSON.parse(localStorage.getItem(recentKey())||'[]');
      return Array.isArray(value)?value:[];
    }catch{return [];}
  }
  function visit(id){
    if(!id)return;
    try{localStorage.setItem(recentKey(),JSON.stringify([id,...recents().filter(k=>k!==id)].slice(0,40)));}catch{}
  }
  function sortRecent(rows){
    const ids=recents();
    const index=r=>ids.includes(r.id)?ids.indexOf(r.id):ids.length;
    const updated=new Map(S.courses.map(c=>[c.id,c.updated_at]));
    return rows.slice().sort((a,b)=>index(a)-index(b)||
      String((!b.note_id&&updated.get(b.unit_id))||b.created_at||'').localeCompare(String((!a.note_id&&updated.get(a.unit_id))||a.created_at||''))||
      nav.compareRows(a,b,'name'));
  }
  function rowsFor(mode){
    const local=scoped(mode);
    if(mode!=='learning')return local;
    const remoteIds=new Set(desk.sources('material').map(r=>r.id));
    const downloaded=new Set(local.filter(r=>r.available!==false||r.unit_id).map(r=>r.school_source?.id).filter(Boolean));
    const visibleLocal=local.filter(r=>r.available!==false||r.unit_id||!remoteIds.has(r.school_source?.id));
    const remote=desk.sources('material').filter(r=>!downloaded.has(r.id)&&visible(r,'learning'))
      .map(r=>({weeks:[],sessions:[],class_type:'',...r,remote:true,total:0,completed:0}));
    return [...visibleLocal,...remote];
  }
  const status=r=>r.reviewed?'已复习':r.note&&(!r.unit_id||r.learned)?'待复习':r.learned?'待整理':r.started?'学习中':'未学习';
  function lessons(){
    if(progress()?.lessons)return progress().lessons;
    return rowsFor('learning').map(row=>({...row,source:row.id,notes:[],type:row.class_type}));
  }
  function filtered(){
    const query=state.query.trim().toLocaleLowerCase();
    return files.annotate(lessons()).filter(row=>nav.matches(row,state.query)||
      files.directory(row).join(' / ').toLocaleLowerCase().includes(query));
  }
  const readable=row=>row.note&&(!row.unit_id||row.learned);
  const cleanTitle=row=>row.original_tree||row.school_id?row.title:String(row.title||'未命名').replace(/\.(md|docx?|pdf|pptx?|jpe?g|png|txt|webp)$/i,'');
  function focused(list=filtered()){
    const recent=sortRecent(list.filter(r=>r.started&&!r.learned).map(r=>({...r,id:r.source})));
    return list.find(r=>state.selected&&(r.id===state.selected||r.source===state.selected))||list.find(r=>r.source===recent[0]?.id&&r.source)||
      list.find(r=>!r.learned&&!readable(r))||list.find(r=>!r.reviewed)||list[0];
  }
  function lessonRow(row,current){
    const note=readable(row);
    const action=row.remote?'获取课件':row.source?'预览课件':'阅读笔记';
    const attr=row.source?`data-study="select" data-id="${esc(row.source)}"`:`data-study="file" data-id="${esc(row.note)}"`;
    return `<div class="lesson-item" ${current?.id===row.id?'data-selected':''}>
      <button class="lesson-open" ${attr} title="${esc(row.title)} · ${action}" ${current?.id===row.id?'aria-current="page"':''}>
        ${icon(row.remote?'cloud-download':note?'notebook-pen':row.started?'book-open':'file-text')}
        <span>${esc(cleanTitle(row))}</span>
        ${note?'':row.started?`<small>${status(row)}</small>`:''}</button>
      ${note?`<button class="lesson-toggle" data-study="receipt" data-note="${esc(row.note)}" aria-pressed="${row.reviewed}"
        aria-label="${esc(row.title)} · ${row.reviewed?'已复习，标为未复习':'已学过，标为已复习'}" title="${row.reviewed?'已复习':'已学过，待复习'}">${icon(row.reviewed?'circle-check':'circle')}</button>`:''}</div>`;
  }
  function top(){
    if(chatting())return '';
    const k=progress()?.knowledge;
    const rows=lessons().filter(readable),allRead=rows.length&&rows.every(r=>r.reviewed);
    const remoteCount=lessons().filter(r=>r.remote).length;
    const menu=`${remoteCount?`<button data-school-fetch-exam="${esc(desk.current()?.id||'')}">下载本考全部课件（${remoteCount}）</button>`:''}
      ${rows.length?`<button data-study="bulk" data-read="${!allRead}">${allRead?'全部标为未复习':'全部标为已复习'}</button>`:''}
      ${progress()?.scope_count?'<button data-study="scope">调整课件范围</button>':''}
      ${allRows('learning').some(r=>r.unit_id&&!belongsTo(r,desk.current()))?'<button data-study="existing">关联已有课件</button>':''}
      ${root.StudyTemplates?'<button data-study="templates">讲法与笔记模板</button>':''}
      <button data-desk="check">同步学校资料</button>`;
    const label=k?.total?`已复习 ${k.done}/${k.total}`:'';
    return `${root.StudyChat?'<button class="quiet-action chat-back" data-study-chat="back">'+icon('arrow-left')+'返回对话</button>':''}
      <details class="desk-menu lesson-options"><summary class="goal-meter" aria-label="${label} 课件设置" title="课件设置">
      ${k?.total?root.ExamCalendar.meter(k.percent,'本次已复习',label):''}${icon('sliders-horizontal')}</summary>
      <div>${menu}</div></details>`;
  }
  function lessonFocus(){
    const row=focused();
    if(!row){
      if(state.query)return `<div class="lesson-blank"><button class="quiet-action" data-study="clear">${icon('rotate-ccw')}清除搜索</button></div>`;
      return `<div class="lesson-blank"><button class="primary" data-desk="import">${icon('plus')}上传课件</button>
        <button class="quiet-action" data-desk="check">${icon('refresh-cw')}同步学校资料</button></div>`;
    }
    const note=readable(row),source=original(row.source);
    const school=source?.school_source?.id||row.school_id;
    const text=row.remote?'获取课件':note?'阅读笔记':row.learned?'整理笔记':row.started||row.unit_id?'继续学习':'开始学习';
    const attr=row.remote?`data-school-fetch="${esc(row.source)}"`:note?`data-study="file" data-id="${esc(row.note)}"`:`data-study="begin" data-id="${esc(row.source)}"`;
    const path=files.directory(row).join(' / ');
    const name=esc(cleanTitle(row));
    const more=school&&(source||row.paper_ref)?`<details class="desk-menu"><summary class="icon-button" aria-label="更多操作" title="更多操作">${icon('ellipsis')}</summary>
      <div>${source?`<button data-school-fetch="${esc(school)}">${icon('cloud-download')}重新获取学校原件</button>`:''}
      ${row.paper_ref?`<button data-etd="category" data-ref="${esc(row.paper_ref)}" data-kind="${esc(row.paper_kind)}">${icon('folder')}更改资料分类</button>`:''}</div></details>`:'';
    const viewer=source?`<div class="lesson-document"><iframe title="课件预览 · ${name}" src="/api/library/${encodeURIComponent(row.source)}/preview?flow=1"></iframe></div>`:
      `<div class="lesson-blank"><p>${row.remote?'获取课件后即可预览':note?'原件不可用，可以阅读已保存的笔记。':'原课件已移走，请检查原路径。'}</p></div>`;
    return `<article class="lesson-focus">
      <header><div class="lesson-title">${path?`<small title="${esc(path)}">${esc(path)}</small>`:''}<h1 title="${name}">${name}</h1></div>
        ${source&&!row.unit_id&&!note?kindPicker():''}
        ${note?receiptControl(row):''}
        ${source?`<button class="icon-button" data-study="source" data-id="${esc(row.source)}" title="查看原课件" aria-label="查看原课件">${icon('maximize-2')}</button>`:''}
        ${more}
        ${source&&root.StudyChat?`<button type="button" class="quiet-action chat-attach" data-study-chat="attach" data-id="${esc(row.source)}" aria-label="将当前课件加入对话" title="将当前课件加入对话">${icon('message-square-plus')}<span>加入对话</span></button>`:''}
        ${source||row.remote||note?`<button class="primary" ${attr}>${text}</button>`:''}
      </header>${viewer}</article>`;
  }
  function library(){
    if(chatting())return root.StudyChat.markup();
    return `${lessons().length?tree():''}<main class="study-library" data-study-drop>${lessonFocus()}</main>`;
  }
  function receiptControl(row){
    return `<button class="lesson-receipt ${row.reviewed?'is-read':''}" data-study="receipt" data-note="${esc(row.note)}" aria-pressed="${row.reviewed}" title="${row.reviewed?'标为未复习':'标为已复习'}">${icon(row.reviewed?'circle-check':'circle')}${row.reviewed?'已复习':'待复习'}</button>`;
  }
  function reviewMenuItems(){
    const row=receipt();
    if(!row||S.editing)return '';
    return `${row.source?`<button type="button" role="menuitem" data-study="source" data-id="${esc(row.source)}">${icon('file-text')}查看原课件</button>`:''}
      <button type="button" role="menuitem" data-study="receipt" data-note="${esc(row.note)}">${icon(row.reviewed?'circle-check':'circle')}${row.reviewed?'标为未复习':'标为已复习'}</button>`;
  }
  async function saveReceipt(notes,reviewed,redraw=true){
    const id=desk.current().id,view=S.view,note=S.note,prior=desk.data.data;
    const here=()=>desk.current()?.id===id&&S.view===view&&(view!=='note'||S.note===note);
    const result=await api('/api/exams/review',{id,etag:desk.data.data.etag,notes,reviewed});
    if(!here()||desk.data.data!==prior)return;
    desk.data.data=result;
    if(view==='note')await root.ExamNotebook.refreshReceipt();
    if(redraw&&here()&&!desk.data.pending&&!S.editing)render();
  }
  async function readImported(id){
    const exam=desk.current()?.id;
    if(!S.resources.some(r=>r.id===id&&r.available&&r.kind==='notes'))throw new Error('笔记已移走，请检查原路径。');
    const resource=S.resources.find(r=>r.id===id);
    if(/\.(?:md|txt)$/i.test(resource.filename||resource.relative_path||'')){
      await desk.go('memo',exam,[id]);
      if(S.view!=='memo'||root.ExamNotebook.route()[0]!==id)return false;
    }else await openResource(id);
    if(!exam||desk.current()?.id!==exam)return false;
    const row=progress()?.lessons?.find(r=>r.note===id);
    if(!row||row.reviewed)return false;
    await saveReceipt([id],true,false);
    return desk.current()?.id===exam;
  }
  async function markOpened(cid,nid,refresh=false){
    if(!desk.current())return;
    try{
      if(refresh)desk.data.data=await api('/api/exams');
      const row=receipt();
      if(row?.unit_id===cid&&row.note===`note-${cid}-${nid}`&&!row.reviewed){
        await saveReceipt([row.note],true,false);
        if(S.view==='note'&&S.course?.id===cid&&S.note?.id===nid&&!S.editing)render();
      }
    }catch(e){toast('笔记已打开，复习状态未更新。'+e.message);}
  }
  function results(){
    const rows=filtered(),current=focused(rows);
    if(!rows.length)return '<p class="tree-empty">没有匹配的课件</p>';
    return files.originalLessons(rows,r=>lessonRow(r,current),!!state.query.trim());
  }
  function refreshTree(){
    const list=$('.lesson-directory .tree-scroll');
    if(list){list.innerHTML=results();icons();}
  }
  function tree(){
    return `<aside class="desk-directory side-directory lesson-directory" aria-label="课件目录" data-study-drop>
      <header><h2>课件</h2>${desk.control('import','上传课件','plus')}${S.view==='note'?desk.control('tree','收起目录','panel-left','aria-expanded="true"'):''}</header>
      ${files.search('directory-search','搜索课件或笔记',state.query)}
      <div class="tree-scroll">${results()}</div></aside>`;
  }
  function mount(){
    if(chatting())return root.StudyChat.mount();
    const host=$('.lesson-document');
    if(host)root.StudyUnits.previewText(host,original(focused()?.source),host.innerHTML);
  }
  function refreshList(){
    const list=$('.study-library');
    if(list){list.innerHTML=lessonFocus();mount();StudyMarkdown.mount(list);}
    icons();
  }
  function repaint(){
    const holder=$('.lesson-directory');
    if(!holder){if(S.view==='materials')render();return;}
    const top=$('.tree-scroll').scrollTop;
    holder.outerHTML=tree();refreshList();$('.tree-scroll').scrollTop=top;
  }
  function kindSource(){
    if(S.view==='materials')return original(focused()?.source||'');
    if(S.view==='original')return original();
    if(!['overview','learn'].includes(S.view)||S.importPending||S.importError)return null;
    const unit=S.units?.find(row=>row.id===S.course.id);
    return {id:unit?.source_id||(S.course.source_ref?S.course.origin_material_id:'source-'+S.course.id),
      note_kind:unit?.note_kind||S.course.learning_kind||'concepts'};
  }
  function kindPicker(){
    const row=kindSource();
    if(!row||!root.StudyTemplates)return '';
    if(['overview','learn'].includes(S.view)){
      const select=document.createElement('select');
      select.innerHTML=root.StudyTemplates.options(row.note_kind);
      const disabled=S.busy||S.threadBusy?'disabled':'';
      const items=Array.from(select.options,option=>{
        const selected=option.value===row.note_kind;
        return `<button type="button" data-study="kind" value="${esc(option.value)}" ${selected?'aria-current="true"':''} ${disabled}><span>${esc(option.textContent)}</span>${selected?icon('check'):''}</button>`;
      });
      return `<details class="desk-menu note-kind-menu"><summary><span>${esc(select.selectedOptions[0]?.textContent||'')}</span>${icon('chevron-down')}</summary>
        <div>${items.join('')}<button type="button" data-study="templates" ${disabled}>${icon('sliders-horizontal')}管理讲法模板…</button></div></details>`;
    }
    return `<div class="note-kind-group"><label class="note-kind" title="应用于后续讲解、追问和笔记">讲法
      <select data-note-kind aria-label="笔记类型与讲法" ${S.busy||S.threadBusy?'disabled':''}>
        ${root.StudyTemplates.options(row.note_kind)}</select></label><button type="button" class="icon-button note-kind-manage" data-study="templates" aria-label="管理讲法与笔记模板" title="讲法与笔记模板" ${S.busy||S.threadBusy?'disabled':''}>${icon('sliders-horizontal')}</button></div>`;
  }
  function updateKindPicker(){
    for(const node of document.querySelectorAll('.desk-bar .note-kind-menu,.desk-bar .note-kind-group,.lesson-focus .note-kind-group,.desk-bar .note-kind,.lesson-focus .note-kind')){
      if(node.matches('.note-kind')&&node.closest('.note-kind-group'))continue;
      node.outerHTML=kindPicker();
    }
    icons();
  }
  async function changeKind(control,label){
    const row=kindSource(),kind=control.value;
    if(!row||!kind||row.note_kind===kind)return;
    if(S.busy||S.threadBusy||desk.data.pending){
      if(control.matches('select'))control.value=row.note_kind;
      toast('请等当前操作完成。');return;
    }
    control.disabled=true;desk.data.pending=true;
    const url='/api/library/'+encodeURIComponent(row.id)+'/details';
    try{
      const before=await api(url);
      if(before.note_kind!==row.note_kind)throw new Error('讲法已被修改，请确认最新选择。');
      await api(url,{etag:before.etag,note_kind:kind,confirm_fields:['note_kind']});
      toast('后续讲解、追问和笔记将使用「'+label+'」。');
    }finally{
      try{await desk.studyData();}
      finally{desk.data.pending=false;render();}
    }
  }
  async function scopeDialog(upload=''){
    const current=desk.current(),id=current.id;
    const data=await api('/api/exams/'+encodeURIComponent(id)+'/scope');
    if(S.view!=='materials'||desk.current()?.id!==id)return;
    const added=data.items.find(r=>r.source===upload);
    if(upload&&!added){toast('原件已归档。手册和考试说明请在考试信息中导入。');return;}
    modalContent('调整课件范围',`<form id="lesson-scope" data-desktop-form>
      <p class="modal-description">${added?'新课件不在本场周次内，已暂选；保存后计入，不影响原笔记。':'仅影响本场复习与组题，不删除原笔记。'}</p>
      <div class="lesson-scope-head"><strong></strong><button type="button" class="text-button">恢复默认</button></div>
      <div class="choose-questions">${data.items.map(r=>`<label><input type="checkbox" name="include" value="${esc(r.id)}" ${r.included||r===added?'checked':''}>
        <span>${esc(r.title)}${r===added?' · 新上传':''}</span><small>${r.weeks.length?'第 '+esc(r.weeks.join('、'))+' 周':'周次待确认'}</small>
        </label>`).join('')}</div>
      <div class="error-message" role="alert"></div>
      <div class="modal-actions"><button type="button" class="outline-button" data-action="close-modal">取消</button>
        <button class="primary" type="submit">保存</button></div></form>`);
    const form=$('#lesson-scope'),fields=$$('input[name=include]',form);
    const count=()=>$('.lesson-scope-head strong',form).textContent=`本场复习 ${fields.filter(f=>f.checked).length} 份${fields.some((f,i)=>f.checked!==data.items[i].automatic)?' · 已调整':''}`;
    $('.lesson-scope-head button',form).onclick=()=>{fields.forEach((f,i)=>f.checked=data.items[i].automatic);count();};
    form.onchange=count;count();
    if(added)fields[data.items.indexOf(added)].scrollIntoView({block:'nearest'});
    form.onsubmit=async event=>{
      event.preventDefault();
      const button=$('[type=submit]',form);
      if(button.disabled)return;
      const included=new FormData(form).getAll('include');
      button.disabled=true;
      try{
        const result=await api('/api/exams/scope',{id,version:data.version,included});
        if(desk.current()?.id!==id)return;
        desk.data.data=result;state={...blank(),files:state.files};
        if(form.isConnected)modal.close();
        await desk.studyData();render();
        if(added&&included.includes(added.id)){state.selected=added.id;render();}
        toast('已保存本场课件范围。');
      }catch(e){$('.error-message',form).textContent=e.message;button.disabled=false;}
    };
  }
  function existing(){
    const rows=allRows('learning').filter(r=>r.unit_id&&!belongsTo(r,desk.current()));
    modalContent('关联已有课件',`<p class="modal-description">将所选课件归入 ${esc(desk.current().course)}，保留原笔记与进度。</p>
      ${rows.length?`<form id="link-existing" data-desktop-form><label class="field"><span>课件</span><select name="id">
        ${rows.map(r=>`<option value="${esc(r.unit_id)}">${esc(r.course||'未归档')} / ${esc(title(r))}</option>`).join('')}</select></label>
        <div class="error-message" role="alert"></div><div class="modal-actions"><button type="button" data-action="close-modal" class="outline-button">取消</button>
        <button type="submit" class="primary">关联课件</button></div></form>`:'<p class="muted">没有可关联的其他课件。</p>'}`);
    $('#link-existing')?.addEventListener('submit',async event=>{
      event.preventDefault();
      const form=event.currentTarget,button=$('button[type=submit]',form);button.disabled=true;
      try{
        const path='/api/units/'+encodeURIComponent(form.elements.id.value),unit=await api(path);
        await api(path+'/tags',{tags:{...unit.tags,course:desk.current().course},etag:unit.tags_etag,note_kind:unit.note_kind});
        await desk.studyData();desk.data.data=await api('/api/exams');modal.close();render();
      }catch(e){$('.error-message',form).textContent=e.message;button.disabled=false;}
    });
  }
  const accept='.pdf,.pptx,.docx,.txt,.md,.png,.jpeg,.jpg,.webp';
  async function ingest(file){
    if(S.view!=='materials'||!file)return;
    if(!file.size||file.size>15*1024*1024)throw new Error('请选择 15 MB 以内的非空课件。');
    if(!accept.split(',').some(ext=>file.name.toLowerCase().endsWith(ext)))throw new Error('请选择支持的课件格式。');
    if(!await desk.guard())return;
    const exam_id=desk.current().id,etag=desk.data.data.etag;
    let item;
    desk.data.pending=true;
    try{
      const attachment={filename:file.name,file:await readUpload(file)};
      item=await api('/api/exams/material',{exam_id,etag,attachment});
    }finally{desk.data.pending=false;}
    if(S.view==='materials'&&exam_id===desk.current()?.id){
      visit(item.id);state={...blank(),files:true};await desk.go('materials',exam_id);
      if(S.view!=='materials'||desk.current()?.id!==exam_id)return;
      const row=lessons().find(r=>r.source===item.id);
      if(!row)return scopeDialog(item.id);
      state.selected=row.id;render();
    }
  }
  function choose(){
    const input=document.createElement('input');input.type='file';input.accept=accept;
    input.onchange=()=>ingest(input.files[0]).catch(e=>toast(e.message));input.click();
  }
  async function handle(btn){
    const action=btn.dataset.study;
    if(action==='receipt'||action==='bulk'){
      const rows=lessons().filter(r=>r.note&&(!r.unit_id||r.learned));
      const selected=action==='bulk'?rows:rows.filter(r=>r.note===btn.dataset.note);
      if(!selected.length)return;
      const reviewed=action==='bulk'?btn.dataset.read==='true':!selected[0].reviewed;
      const notes=selected.filter(r=>r.reviewed!==reviewed).map(r=>r.note);
      if(action==='bulk'&&!confirm(`将本场考试的 ${notes.length} 篇笔记标为${reviewed?'已复习':'未复习'}？其他考试不受影响。`))return;
      btn.disabled=true;
      try{await saveReceipt(notes,reviewed);}finally{btn.disabled=false;}
      return;
    }
    if(action==='select'){
      desk.drawer(false);
      const id=btn.dataset.id;
      if(focused()?.source!==id){state.selected=id;repaint();}
      else state.selected=id;
      return;
    }
    if(action==='source')return desk.go('original',desk.current().id,[btn.dataset.id]);
    if(action==='begin'){
      const row=original(btn.dataset.id||desk.data.selected);
      if(!row)throw new Error('课件已移走，请重新选择。');
      visit(row.id);
      if(row.unit_id)return desk.go('learn',desk.current().id,[row.unit_id]);
      if(!S.settings.connected)return showSettings();
      if(row&&await desk.guard())await root.StudyUnits.importMaterial(row.id);
      return;
    }
    if(action==='scope')return scopeDialog();
    if(action==='existing')return existing();
    if(action==='kind'){
      const summary=btn.closest('details').querySelector('summary');
      summary.focus();
      try{await changeKind(btn,btn.querySelector('span').textContent);}
      finally{if(document.activeElement===document.body)$('.note-kind-menu>summary')?.focus();}
      return;
    }
    if(action==='templates'){
      btn.closest('details')?.removeAttribute('open');
      return root.StudyTemplates?.openModal?.();
    }
    if(action==='file'){
      const row=[...scoped('learning'),...scoped('review')].find(r=>r.id===btn.dataset.id);
      if(!row||row.available===false)throw new Error('文件已被移走，请检查原路径。');
      visit(row.id);
      if(row.note_id)return desk.go('note',desk.current().id,[row.unit_id,row.note_id,'notebook']);
      if(!await desk.guard())return;
      if(row.unit_id)await loadCourse(row.unit_id);
      else if(row.kind==='notes'){if(await readImported(row.id))render();}
      else {desk.data.selected=row.id;desk.data.originalFromNote=false;S.view='original';render();}
      return;
    }
    if(action==='clear'){state.selected='';state.query='';}
    repaint();
  }
  document.addEventListener('click',e=>{
    const btn=e.target.closest('[data-study]');
    if(btn){e.preventDefault();handle(btn).catch(error=>toast(error.message));}
  });
  document.addEventListener('input',e=>{
    if(e.target.id!=='directory-search')return;
    const before=focused()?.id;
    state.query=e.target.value;
    refreshTree();
    if(before!==focused()?.id)refreshList();
  });
  document.addEventListener('change',e=>{
    if(e.target.matches('[data-note-kind]'))changeKind(e.target,e.target.selectedOptions[0].textContent).catch(error=>toast(error.message));
  });
  for(const name of ['dragover','dragleave','drop'])document.addEventListener(name,event=>{
    const target=event.target.closest('[data-study-drop]');if(!target||!event.dataTransfer?.types.includes('Files'))return;
    event.preventDefault();
    target.classList.toggle('is-dragging',name==='dragover');
    if(name==='drop'){
      const files=event.dataTransfer.files;
      if(files.length!==1){toast('请一次导入一份课件。');return;}
      ingest(files[0]).catch(e=>toast(e.message));
    }
  });
  root.StudyDesk={tree,top,mount,library,lessons,chatting,showFiles,refreshTree,choose,ingest,scoped,reviewMenuItems,markOpened,readImported,kindPicker,updateKindPicker,belongs,original,visit,reset:()=>{state=blank();},
    isOpen:()=>state.open,expand:()=>{state.open=true;},collapse:()=>{state.open=false;},toggle:()=>{state.open=!state.open;}};
})(window);
