/* Exam-scoped projections of the same class metadata used by the library.
   Changing a branch never moves a file or changes a reading receipt. */
(function examFiles(root){
  'use strict';
  const nav=root.StudyNavigation,desk=root.StudyDesktop;
  const defaults={lessons:['week'],notes:['folder','week']};
  const labels={folder:'文件夹',week:nav.dimensions.week,type:nav.dimensions.type};
  const options=area=>[...defaults[area],'type'];
  const preferences=new Map(),closed=new Set();
  const preferenceKey=area=>`exam-directory-v1-${S.user?.id||'guest'}-${area}`;
  function order(area){
    const key=preferenceKey(area);
    if(!preferences.has(key)){
      let saved;
      try{saved=JSON.parse(localStorage.getItem(key));}catch{}
      const valid=Array.isArray(saved)&&saved.every(k=>options(area).includes(k));
      preferences.set(key,valid?[...new Set(saved)]:defaults[area]);
    }
    return preferences.get(key);
  }
  function buttons(area){
    const active=order(area);
    return [...active,...options(area).filter(k=>!active.includes(k))].map((key,i)=>{
      const label=labels[key],on=i<active.length;
      return `<button type="button" data-file-order="${key}" aria-pressed="${on}"
        aria-label="${on?'第 '+(i+1)+' 级，'+label:'添加'+label+'分类'}" draggable="${on}"
        title="${on?'点击取消，拖动或按 Alt 和方向键调整顺序':'添加'+label+'分类'}">
        <span aria-hidden="true">${on?i+1:icon('plus')}</span>${label}</button>`;
    }).join('');
  }
  function menu(area,options={}){
    const glyph=options.icon||'list-filter';
    const label=options.label||'目录分类';
    const extra=options.extra||'';
    return `<details class="file-order" data-directory="${area}">
      <summary class="icon-button" aria-label="${esc(label)}" title="${esc(label)}">${icon(glyph)}</summary>
      <div role="group" aria-label="目录层级">${buttons(area)}${extra}</div></details>`;
  }
  function search(id,hint,query){
    return `<label class="directory-search">${icon('search')}<input id="${id}" type="search" autocomplete="off"
      placeholder="${hint}" value="${esc(query)}" aria-label="${hint}"></label>`;
  }
  function change(control,next,key){
    const area=control.dataset.directory,pref=preferenceKey(area);
    preferences.set(pref,next);
    try{localStorage.setItem(pref,JSON.stringify(next));}catch{}
    const list=control.querySelector('div');
    const extras=[...list.querySelectorAll('[data-order-extra]')];
    list.innerHTML=buttons(area);
    for(const node of extras)list.append(node);
    // Preserve the reading position, active editor and unsaved text on the right.
    if(area==='lessons')root.StudyDesk.refreshTree();
    else root.ExamNotebook.refreshTree();
    control.querySelector(`[data-file-order="${key}"]`)?.focus({preventScroll:true});
  }
  document.addEventListener('click',event=>{
    const control=event.target.closest('details.file-order');
    for(const other of document.querySelectorAll('details.file-order[open]'))if(other!==control)other.open=false;
    // The native toggle event is queued. Searching immediately after a click can
    // remove that <details> before it fires, so remember the change synchronously.
    const branch=event.target.closest('.tree-folder[data-branch]>summary')?.parentElement;
    if(branch){
      event.preventDefault();
      branch.open=!branch.open;
      if(branch.open)closed.delete(branch.dataset.branch);else closed.add(branch.dataset.branch);
      return;
    }
    const action=event.target.closest('[data-book]');
    if(action&&control)control.open=false;
    const button=event.target.closest('[data-file-order]');
    if(!button||!control)return;
    const key=button.dataset.fileOrder,active=order(control.dataset.directory);
    change(control,active.includes(key)?active.filter(k=>k!==key):[...active,key],key);
  });
  document.addEventListener('keydown',event=>{
    const button=event.target.closest?.('[data-file-order]');
    if(!button||!event.altKey||!['ArrowUp','ArrowLeft','ArrowDown','ArrowRight'].includes(event.key))return;
    event.preventDefault();
    const control=button.closest('.file-order'),active=order(control.dataset.directory);
    const key=button.dataset.fileOrder,index=active.indexOf(key);
    const down=['ArrowDown','ArrowRight'].includes(event.key),target=active[index+(down?1:-1)];
    if(index>=0&&target)change(control,nav.moveOrder(active,key,target,down),key);
  });
  let dragged=null;
  document.addEventListener('dragstart',event=>{
    dragged=event.target.closest('[data-file-order][draggable=true]');
    if(!dragged)return;
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData('text/plain',dragged.textContent.trim());
  });
  document.addEventListener('dragend',()=>{dragged=null;});
  for(const name of ['dragover','drop'])document.addEventListener(name,event=>{
    const target=event.target.closest('[data-file-order][draggable=true]');
    if(!dragged||!target||dragged.parentElement!==target.parentElement)return;
    event.preventDefault();
    if(name==='drop'&&dragged!==target){
      const control=target.closest('.file-order'),active=order(control.dataset.directory);
      const key=dragged.dataset.fileOrder,to=target.dataset.fileOrder;
      dragged=null;
      change(control,nav.moveOrder(active,key,to,active.indexOf(key)<active.indexOf(to)),key);
    }
  });
  function annotate(rows){
    const progress=desk.current()?.progress,scope=progress?.weeks||[];
    const sources=new Map(S.resources.map(r=>[r.id,r])),units=new Map(S.courses.map(c=>[c.id,c]));
    const lessonByNote=new Map();
    for(const lesson of progress?.lessons||[])for(const note of lesson.notes||[])lessonByNote.set(note.id,lesson);
    return rows.map(row=>{
      // Whole-paper reviews and personal notes do not represent individual classes.
      if(row.kind&&row.kind!=='course'&&row.folder)return {...row,weeks:row.weeks||[],independent:true};
      const item=lessonByNote.get(row.id)||row;
      const source=sources.get(item.source)||sources.get(row.id),unit=units.get(item.unit_id||row.course_id);
      const weeks=item.weeks||[],inScope=weeks.filter(w=>scope.includes(w));
      // Preserve manually included files even if none of their weeks are in the automatic range.
      const shown=inScope.length?inScope:weeks;
      const all=source?.sessions?.length?source.sessions:unit?.sessions||item.sessions||[];
      const sessions=all.filter(s=>!shown.length||s.week==null||shown.includes(s.week));
      const class_type=item.type||item.class_type||source?.class_type||'';
      const filename=[row.filename,source?.filename,source?.title,...(item.notes||[]).map(n=>n.title),...sessions.map(s=>s.class_type)].filter(Boolean).join(' ');
      return {...row,weeks:shown,class_type,sessions,filename};
    });
  }
  function tree(area,rows,{query='',filters={},entry,folders=[],folder,reveal}){
    const keys=query.trim()?[]:order(area);
    function branch(items,depth,path,context){
      const key=keys[depth];
      if(!key)return items.map(entry).join('');
      const groups=new Map(),independent=[];
      if(key==='folder'&&!depth)for(const [id] of folders)groups.set(id,[]);
      for(const row of items){
        if(key!=='folder'&&row.independent){independent.push(row);continue;}
        const values=key==='folder'?[row.folder]:nav.valuesFor(row,key,context);
        for(const value of new Set(values)){
          if(filters[key]&&filters[key]!==value)continue;
          if(!groups.has(value))groups.set(value,[]);
          groups.get(value).push(row);
        }
      }
      function nested(value,group){
        return branch(group,depth+1,[...path,key,value],{...context,[key]:value});
      }
      if(key==='folder')return folders.filter(([id])=>groups.has(id)).map(([id,label])=>{
        const group=groups.get(id);
        return folder(id,label,nested(id,group),path);
      }).join('');
      const sorted=[...groups].sort(([a],[b])=>a===''?1:b===''?-1:a.localeCompare(b,'zh-CN',{numeric:true}));
      const content=sorted.map(([value,group])=>{
        const id=JSON.stringify([S.user?.id,desk.current()?.id,area,...path,key,value]);
        if(reveal&&group.some(r=>r.id===reveal))closed.delete(id);
        return `<details class="tree-folder" data-branch="${esc(id)}" ${closed.has(id)?'':'open'}>
          <summary>${icon('chevron-right')}<span>${esc(nav.groupLabel(key,value))}</span></summary>
          <div class="tree-children">${nested(value,group)}</div></details>`;
      }).join('');
      return content+(independent.length?branch(independent,depth+1,path,context):'');
    }
    const compare=(a,b)=>{
      const ao=typeof a.order==='number'?a.order:null, bo=typeof b.order==='number'?b.order:null;
      if(ao!==null||bo!==null)return (ao??1e9)-(bo??1e9)||nav.compareRows(a,b,'name');
      return nav.compareRows(a,b,'name');
    };
    return branch(rows.slice().sort(compare),0,[],filters);
  }
  // Learning and the course picker share the same ordered path components.
  // A directory is identified by its full path, never by its display label.
  function directory(row){
    if(Array.isArray(row.directory))return row.directory;
    return (row.section||'').split(' / ').map(part=>part.trim()).filter(Boolean);
  }
  function originalTree(rows,entry,folder){
    const node=()=>({groups:new Map(),children:[],items:[]}),top=node();
    for(const row of rows){
      let parent=top;
      for(const name of directory(row)){
        if(!parent.groups.has(name)){
          const child={...node(),name};
          parent.groups.set(name,child);
          parent.children.push(child);
        }
        parent=parent.groups.get(name);
        parent.items.push(row);
      }
      parent.children.push({row});
    }
    function markup(current,path){
      return current.children.map(child=>{
        if(child.row)return entry(child.row);
        const parts=[...path,child.name];
        return folder(child.name,parts,child.items,markup(child,parts));
      }).join('');
    }
    return markup(top,[]);
  }
  function originalLessons(rows,entry,searching){
    return originalTree(rows,entry,(name,path,items,content)=>{
      const id=JSON.stringify([S.user?.id,desk.current()?.id,'lessons-lm',...path]);
      return `<details class="tree-folder" data-branch="${esc(id)}" ${searching||!closed.has(id)?'open':''}>
        <summary title="${esc(name)}">${icon('chevron-right')}<span>${esc(name)}</span></summary>
        <div class="tree-children">${content}</div></details>`;
    });
  }
  root.ExamFiles={menu,search,order,annotate,tree,directory,originalTree,originalLessons};
})(window);
