/* Previews and checkboxes are local. The composer asks for confirmation
   separately, with the exact list of sources for the requested action. */
(function coursePicker(root){
  'use strict';
  const {R,desk,original,draftFor,payload}=root.ExamRoom;
  const tree=root.ExamFiles;
  const key=row=>row.kind+':'+row.id;
  const categories={lesson:'课程课件',note:'课程笔记',file:'参考原卷',sample:'参考试卷',review:'错题与存疑题'};
  const noteType=r=>r.stage?'阶段笔记':({course:'课程笔记',memo:'自建笔记',review:'复盘笔记'})[r.category];
  const notePath=r=>r.folder&&r.folder!==noteType(r)&&r.folder!=='课程笔记'?r.folder.split('/'):(r.directory||[]);
  const paperInfo=r=>[r.matched_code,r.year,r.semester,({F:'正考',R:'补考'})[r.paper_type]||r.paper_type].filter(Boolean).join(' · ');
  function label(row){
    if(row.kind==='note'&&row.category)return [noteType(row),...notePath(row),row.name].join(' / ');
    return [paperInfo(row),row.name].filter(Boolean).join(' / ');
  }
  const fullName=row=>[...row.directory,row.name].join(' / ');
  function sources(refs){
    const available=new Map(S.resources.filter(f=>f.available).map(f=>[f.id,f]));
    const files=[],blocked=new Set(R.data.drafts.map(d=>d.paper?.material_id).filter(Boolean));
    for(const l of desk.current().progress?.lessons||[]){
      const file=available.get(l.source);
      const path=tree.directory(l);
      if(file&&!l.remote&&(!l.paper_kind||l.paper_kind==='lesson')&&!blocked.has(file.school_source?.digest))
        files.push({id:l.source,kind:'lesson',name:l.title||file.title,directory:path,filename:file.filename});
    }
    for(const n of refs||[]){
      if(n.kind!=='note')continue;
      files.push({...n,directory:notePath(n)});
    }
    for(const m of R.data.materials||[]){
      if(!['past','mock'].includes(m.kind)||blocked.has(m.id))continue;
      files.push({id:m.id,kind:'file',name:m.title||m.filename,directory:[paperInfo(m)].filter(Boolean),filename:m.filename});
    }
    for(const p of R.data.papers){
      if(!draftFor(p.id)&&!p.sheet&&['past','sample'].includes(p.category||'past')){
        const m=R.data.materials?.find(r=>r.id===p.material_id);
        files.push({id:p.id,kind:'sample',name:root.PaperDirectory.title(p),directory:[paperInfo(m||p)].filter(Boolean)});
      }
    }
    const seen=new Set();
    for(const q of R.data.review||[]){
      if(seen.has(q.paper_id)||(!q.wrong_count&&!q.doubtful)||draftFor(q.paper_id))continue;
      seen.add(q.paper_id);
      files.push({kind:'review',id:q.paper_id,name:q.title,directory:[]});
    }
    for(const row of files)row.directory=[row.kind==='note'?noteType(row):categories[row.kind],...row.directory];
    if(!refs)return files;
    const allowed=new Set(refs.map(key));
    return files.filter(r=>allowed.has(key(r)));
  }
  async function catalogue(){
    const data=R.data;
    const result=await api('/api/practice',payload('catalogue',{exam_etag:desk.data.data.etag}));
    if(data!==R.data||result.exam_id!==desk.current()?.id||S.view!=='papers'||R.paperId!=='new')return;
    return {rows:sources(result.sources),classroom:new Set(result.classroom_ids)};
  }
  async function open(selected,onSave,mode=''){
    const index=await catalogue();
    if(!index)return;
    const rows=index.rows.filter(r=>!mode||mode==='simulate'||(mode==='classroom'?r.kind==='lesson':r.kind==='review'));
    const byId=new Map(rows.map(r=>[key(r),r]));
    const picked=new Set(selected.map(key).filter(id=>byId.has(id))),expanded=new Set();
    let active=byId.get([...picked][0])||rows[0],query='',top=0;
    if(active)for(let n=1;n<=active.directory.length;n++)expanded.add(JSON.stringify(active.directory.slice(0,n)));
    function file(row,flat=false){
      const id=esc(key(row)),path=esc(fullName(row));
      const glyph=/\.pptx?$/i.test(row.filename)?'presentation':'file-text';
      return `<div class="pick-file" data-file="${id}" data-active="${row===active}">
        <input type="checkbox" data-pick="${id}" aria-label="选择 ${path}" ${picked.has(key(row))?'checked':''}>
        <button type="button" data-preview="${id}" title="预览 ${path}">${icon(glyph)}
          <span>${esc(row.name)}${flat?`<small>${esc(row.directory.join(' / '))}</small>`:''}</span></button></div>`;
    }
    function folder(name,parts,items,content){
      const path=JSON.stringify(parts),on=expanded.has(path),n=items.filter(r=>picked.has(key(r))).length;
      return `<button type="button" class="pick-folder" data-dir="${esc(path)}" aria-expanded="${on}" title="${esc(name)}">
        ${icon('chevron-right')}${icon(on?'folder-open':'folder')}<span>${esc(name)}</span>
        <small>${n?'已选 '+n:items.length}</small></button>
        ${on?`<div class="pick-branch">${content}</div>`:''}`;
    }
    function list(){
      const el=$('.pick-tree',modal),q=query.trim().toLocaleLowerCase();
      const matches=q?rows.filter(r=>fullName(r).toLocaleLowerCase().includes(q)):rows;
      el.innerHTML=(q?matches.map(r=>file(r,true)).join(''):tree.originalTree(rows,file,folder))||
        `<p class="tree-empty">${q?'没有匹配的资料':'本场考试还没有可用的资料'}</p>`;
      el.scrollTop=top;
      icons();
    }
    function update(){
      for(const node of $$('.pick-file',modal))node.dataset.active=String(node.dataset.file===key(active));
      const canExtract=!mode&&picked.size&&[...picked].every(id=>byId.get(id).kind==='lesson');
      $('.pick-footer',modal).innerHTML=`<span>已选 ${picked.size} 份</span>
        ${canExtract?'<button type="button" class="outline-button" data-extract>直接提取原题</button>':''}
        <button type="button" class="primary" data-continue>确定</button>`;
      icons();
    }
    async function preview(){
      const viewer=$('.pick-viewer',modal);
      if(!active){viewer.innerHTML='<p class="pick-empty">从目录选择资料预览</p>';return;}
      const name=esc(active.name),path=esc(active.directory.join(' / '));
      const header=`<header><strong title="${name}">${name}</strong><small title="${path}">${path}</small></header>`;
      if(active.kind==='note'&&active.category!=='course'){
        const note=active;
        const current=()=>active===note&&viewer.isConnected&&modal.open&&exam.id===desk.current()?.id;
        viewer.innerHTML=header+'<p class="pick-empty">正在打开笔记…</p>';
        try{
          const result=await api('/api/exams/'+encodeURIComponent(exam.id)+'/notebook/'+encodeURIComponent(note.id));
          if(!current()||result.exam_id!==exam.id||result.open?.id!==note.id)return;
          viewer.innerHTML=header+`<div class="pick-questions"><section class="markdown">${md(result.open.content)}</section></div>`;
          StudyMarkdown.mount(viewer);
        }catch(e){
          if(current())viewer.innerHTML=header+`<p class="pick-empty" role="alert">${esc(e.message)}</p>`;
        }
      }else if(active.kind==='file')viewer.innerHTML=header+original(active.id,active.name);
      else if(['sample','review'].includes(active.kind)){
        const paper=R.data.papers.find(p=>p.id===active.id);
        const flagged=R.data.review.filter(q=>q.paper_id===active.id&&(q.wrong_count||q.doubtful));
        const questions=active.kind==='sample'?paper.questions:flagged.map(r=>R.data.attempts.find(a=>a.id===r.last)?.questions.find(q=>q.id===r.id)).filter(Boolean);
        viewer.innerHTML=header+`<div class="pick-questions">${questions.map((q,i)=>`<section class="markdown"><small>第 ${i+1} 题</small>${md(q.prompt)}</section>`).join('')}</div>`;
        StudyMarkdown.mount(viewer);
      }else{
        viewer.innerHTML=header+`<iframe title="课件预览 · ${name}" src="/api/library/${encodeURIComponent(active.id)}/preview?flow=1"></iframe>`;
      }
    }
    const exam=desk.current();
    modalContent('选择资料',`<div class="course-picker"><div class="pick-body"><aside>
      ${tree.search('pick-search','搜索资料或目录',query)}<div class="pick-tree"></div></aside>
      <section class="pick-viewer"></section></div><footer class="pick-footer"></footer></div>`);
    $('.modal-head h2',modal).insertAdjacentHTML('beforeend',`<span class="pick-context">${esc([exam.course,exam.title].join(' · '))}</span>`);
    const el=$('.course-picker',modal),listNode=$('.pick-tree',el);
    // Discard the local preview and its iframe as soon as the dialog closes.
    modal.addEventListener('beforetoggle',()=>el.remove(),{once:true});
    const search=$('#pick-search',el);
    search.oninput=()=>{query=search.value;top=0;list();};
    el.onclick=event=>{
      const node=event.target.closest('button');
      if(!node||R.busy)return;
      const {dir,preview:id}=node.dataset;
      top=listNode.scrollTop;
      if(dir){
        if(expanded.has(dir))expanded.delete(dir);else expanded.add(dir);
        list();
        $$('[data-dir]',el).find(b=>b.dataset.dir===dir)?.focus({preventScroll:true});
      }else if(id){
        if(active!==byId.get(id)){active=byId.get(id);preview();update();}
      }else if(node.matches('[data-continue],[data-extract]')){
        if(exam.id!==desk.current()?.id)return modal.close();
        const selection=rows.filter(r=>picked.has(key(r))).map(r=>({id:r.id,kind:r.kind,name:fullName(r)}));
        modal.close();onSave(selection,node.hasAttribute('data-extract'));
      }
    };
    el.onchange=event=>{
      const input=event.target,id=input.dataset.pick;if(!id)return;
      if(input.checked)picked.add(id);else picked.delete(id);
      top=listNode.scrollTop;list();update();
      $$('[data-pick]',el).find(b=>b.dataset.pick===id)?.focus({preventScroll:true});
    };
    list();preview();update();
  }
  root.CoursePicker={open,sources,key,catalogue,label};
})(window);
