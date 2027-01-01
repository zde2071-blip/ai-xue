(function desktop(root){
  'use strict';
  const D = {data:{exams:[],resources:[]}, examId:'', selected:'', month:'', anchor:'', mode:'four', pending:false, lastRoute:'', tick:0};
  const sections = [['materials','学习'],['papers','练习'],['notebook','笔记']];
  const current = () => D.data.exams.find(e=>e.id===D.examId);
  const sources = kind => D.data.resources.filter(r=>r.kind===kind && root.ExamPreparation.code(r.course)===root.ExamPreparation.code(current()?.course));
  const pathLabel = exam => `${exam.course} ${root.ExamPreparation.examTitle(exam)}`;
  const day = (value = new Date()) => {
    const offset = value.getTimezoneOffset();
    return new Date(value.valueOf()-offset*60000).toISOString().slice(0,10);
  };
  const distance=(date,today=day())=>date?Math.round((Date.parse(date)-Date.parse(today))/86400000):null;
  const studying=()=>['learn','overview'].includes(S.view);
  const reading=()=>S.view==='note';
  const papers=()=>['papers','mock','history','review','retry','mistakes'].includes(S.view);
  const inDocument=()=>studying()||reading()||S.view==='original';
  const area=()=>reading()||S.view==='memo'||(S.view==='original'&&D.originalFromNote)?'notebook':inDocument()?'materials':papers()?'papers':S.view;
  const sectionName=key=>sections.find(r=>r[0]===key)?.[1]||'考试日历';
  function control(action,label,glyph,attrs=''){
    return `<button type="button" class="icon-button" data-desk="${action}" aria-label="${esc(label)}" title="${esc(label)}" ${attrs}>${icon(glyph)}</button>`;
  }
  const compact=()=>root.matchMedia?.('(max-width: 820px)').matches;
  function drawer(show){
    const body=$('.desk-body'),trigger=$('[data-desk=directory]');
    if(!body||!trigger)return;
    body.classList.toggle('drawer-open',!!(show&&compact()&&$('.side-directory',body)));
    trigger.setAttribute('aria-expanded',String(body.classList.contains('drawer-open')));
  }
  function navigation(){
    const label=esc(pathLabel(current()));
    return `<div class="exam-switch">${control('calendar','返回考试日历','calendar-days')}
      <button data-desk="info" title="考试信息 · ${label}" aria-label="${label} 考试信息"><strong>${label}</strong>${icon('info')}</button>
      ${reading()?`<button class="quiet-action restore-note-tree" data-desk="restore-tree" aria-label="展开笔记目录" aria-expanded="false">${icon('panel-left')}目录</button>`:''}</div>
      ${control('directory',({materials:root.StudyDesk.chatting()?'学习记录与课程资料':'课件目录',papers:'试卷目录',notebook:'笔记目录'})[area()]||'目录','panel-left','aria-expanded="false"')}
      <nav class="desk-tabs" aria-label="考试导航">${sections.map(([key,name])=>
        `<button data-desk="${key}" ${area()===key?'aria-current="page"':''}>${name}</button>`).join('')}</nav>`;
  }
  function agentLabel(){
    const settings=S.settings||{};
    if(!settings.connected||settings.agent==='ollama')return 'AI 未连接';
    const name=({codex:'Codex',claude:'Claude',copilot:'Copilot'})[settings.agent]||settings.model||'AI';
    return name+' 已连接';
  }
  function status(){
    const locked=root.ExamRoom?.active()?'disabled':'';
    const school=root.StudySchool?.status(true)||'未连接学校';
    return `<footer class="desktop-status" aria-label="工作区状态">
      ${root.StudyUpdates?.status()||''}
      <button data-desk="school" ${locked} title="学校连接与同步">${icon('graduation-cap')}<span>${esc(school)}</span></button>
      <button data-desk="ai" ${locked} title="AI 服务">${icon('square-terminal')}<span>${esc(agentLabel())}</span></button>
      <button data-desk="settings" ${locked}>${icon('settings-2')}设置</button>
    </footer>`;
  }
  function updateStatus(){
    const el=$('.desktop-status');
    if(el){el.outerHTML=status();icons();}
    const busy=!!root.StudySchool?.syncing?.();
    for(const btn of $$('[data-desk="check"]')){
      if(busy)btn.setAttribute('aria-busy','true');
      else btn.removeAttribute('aria-busy');
      if(btn.classList.contains('icon-button'))btn.title=busy?'正在检查更新，点击查看进度':'检查更新';
    }
  }
  function top(){
    if(!current())return '';
    let context='',back='';
    let actions='',sourceLink='';
    if(S.view==='materials')actions=root.StudyDesk.top();
    else if(S.view==='original'){
      const file=root.StudyDesk.original();
      context=file.title||file.filename;
      actions=`${root.StudyDesk.kindPicker()}<a class="icon-button" href="/api/library/${encodeURIComponent(file.id)}/file" download="${esc(file.filename)}" aria-label="下载原课件">${icon('download')}</a>
        ${D.originalFromNote?`<button class="primary" data-desk="return-note">${icon('arrow-left')}返回笔记</button>`:
          `<button class="primary" data-study="begin">${icon('book-open')}${file.unit_id?'返回学习':'开始学习'}</button>`}`;
    }else if(studying()||reading()){
      const lesson=current().progress?.lessons?.find(r=>r.school_id&&r.unit_id===S.course.id);
      context=reading()?'':lesson?.title||S.course.title;
      if(reading()){
        const node=document.createElement('template');
        node.innerHTML=header();
        actions=node.content.querySelector('.review-header-actions')?.outerHTML||'';
      }else if(!S.importPending&&!S.importError){
        const courseUrl='/api/courses/'+encodeURIComponent(S.course.id);
        back=control('source-pane',D.showSource?'收起原课件':'展开原课件','panel-left',`aria-expanded="${!!D.showSource}"`);
        sourceLink=`<a class="icon-button study-source-link" href="${courseUrl}/source" target="_blank" rel="noopener" aria-label="打开原文件" title="打开原文件">${icon('arrow-up-right')}</a>`;
        actions=`${root.StudyDesk.kindPicker()}
          <details class="desk-menu study-more"><summary class="icon-button" aria-label="更多操作" title="更多操作">${icon('ellipsis')}</summary>
            <div><button type="button" data-action="unit-tags">${icon('tag')}标签与详细信息</button>
              <a download href="${courseUrl}/study-pack">${icon('download')}导出课程学习包</a></div>
          </details>${control('progress',D.hideProgress?'展开学习进度':'收起学习进度','panel-right',`aria-expanded="${!D.hideProgress}"`)}`;
      }
    }else if(['notebook','memo'].includes(S.view)){
      actions=root.ExamNotebook.top().actions;
    }else if(papers()){
      const bar=root.ExamRoom.top();context=bar.parts.at(-1)?.name||'';actions=bar.actions;
      const parent=bar.parts.find(p=>p.route);
      if(parent)back=S.view==='review'?
        `<button class="quiet-action review-back" data-desk="${esc(parent.route)}" aria-label="返回${esc(parent.name)}">${icon('chevron-left')}<span>${esc(parent.name)}</span></button>`:
        control(parent.route,'返回'+parent.name,'chevron-left');
    }
    const expanded=studying()||['original','retry','review'].includes(S.view)||(S.view==='mock'&&root.ExamRoom.R.draft?.paper.sheet);
    const tools=`<div class="desk-actions">${actions}</div>`;
    const title=`<strong title="${esc(context)}">${esc(context)}</strong>`;
    return `<header class="desk-bar desk-workspace">
      <div class="desk-nav">${navigation()}${expanded?'':tools}</div>
      ${expanded?`<div class="desk-tools${studying()?' study-toolbar':''}">${back}${studying()?`<div class="study-title">${title}${sourceLink}</div>`:title}${tools}</div>`:''}
      </header>`;
  }
  function content(){
    if(S.view==='calendar')return root.ExamCalendar.home(D);
    if(['notebook','memo'].includes(S.view))return root.ExamNotebook.markup();
    if(S.view==='materials')return root.StudyDesk.library();
    if(S.view==='original'){
      const file=root.StudyDesk.original();
      const preview=/[.](md|txt)$/i.test(file.filename)?'':
        `<iframe title="原课件预览" src="/api/library/${encodeURIComponent(file.id)}/preview?flow=1"></iframe>`;
      return `<main class="original-document" data-material="${esc(file.id)}">${preview}</main>`;
    }
    if(papers())return root.ExamRoom.markup();
    if(reading()||studying()){
      const directory=reading()
        ?(root.StudyDesk.isOpen()?root.ExamNotebook.directory():`<div class="tree-expand">${control('tree','展开目录','panel-left','aria-expanded="false"')}</div>`)
        :'';
      const source=studying()&&D.showSource?'<div id="learning-source-slot"></div>':'';
      const busy=S.busy&&S.busyText?`<div class="desk-busy" role="status">${icon('loader-circle')}${esc(S.busyText)}</div>`:'';
      return `${directory}${source}<main class="main">
        ${reading()&&!S.editing?readingToolbar():''}
        ${busy}<div class="content-scroll">${studying()?learn():notePage()}</div>
        ${studying()?composer():''}</main>${studying()&&!D.hideProgress?statusPanel():''}`;
    }
    return '';
  }
  function keepDocument(element,heading,body,viewClass){
    // Re-inserting an iframe, even the same node, destroys its document in WebKit.
    // A reply, progress change or directory toggle should never reload the source.
    if(!element)return false;
    const fragment=document.createElement('template');
    fragment.innerHTML=body;
    const slot=fragment.content.querySelector('#learning-source-slot,.original-document');
    if(!slot)return false;
    const host=element.parentElement;
    $('.desk-bar').outerHTML=heading;
    host.className=viewClass;
    for(const child of [...host.children])if(child!==element)child.remove();
    while(slot.previousElementSibling)element.before(fragment.content.firstElementChild);
    while(slot.nextElementSibling)host.append(slot.nextElementSibling);
    return true;
  }
  function renderDesktop(){
    root.CalendarScroll?.dispose();
    selectionAnchor=null;
    if(S.view==='original'&&!root.StudyDesk.original()){
      D.selected='';D.originalFromNote=false;
      root.StudyDesk.reset();S.view='materials';
    }
    if(studying())root.AgentChat.resumeQuestion(S.course?.id);
    const oldSource=$('.learning-source'),raw=$('.original-document');
    const oldTop=$('.content-scroll')?.scrollTop||0;
    const treeTop=$('.tree-scroll,.book-folders,.paper-tree-list')?.scrollTop||0;
    if(noteEditor){
      editorSnapshot={id:noteEditor.noteId,state:noteEditor.view.state};
      noteEditor.destroy();noteEditor=null;
    }
    const home=S.view==='calendar';
    const rootEl=$('#app');
    const heading=top();
    const body=content();
    const viewClass=`desk-body workspace view-${S.view} ${studying()?'has-status':''}`;
    const keep=studying()&&oldSource?.dataset.sourceKey===root.StudyUnits.sourceKey()?oldSource:
      S.view==='original'&&raw?.dataset.material===D.selected?raw:null;
    if(!keepDocument(keep,heading,body,viewClass)){
      rootEl.innerHTML=`<div class="exam-shell">
        ${heading}<div class="${viewClass}">${body}</div>${status()}</div>`;
      if(studying()&&D.showSource)root.StudyUnits.mountSource();
      else if(S.view==='original')root.StudyUnits.previewText($('.original-document'),root.StudyDesk.original(),
        `<iframe title="原课件预览" src="/api/library/${encodeURIComponent(D.selected)}/preview?flow=1"></iframe>`);
    }else updateStatus();
    if(studying()||reading()){
      $('.content-scroll').scrollTop=oldTop;
      mountEditor();applyMarks();syncReadingTools();
      if($('#note-body'))$('#note-body').style.setProperty('--reading-size',readingSize+'px');
      root.AgentChat.mount();
    }
    const tree=$('.tree-scroll,.book-folders,.paper-tree-list');if(tree)tree.scrollTop=treeTop;
    if(home){root.ExamCalendar.tick();root.CalendarScroll?.mount(D);}
    if(papers())root.ExamRoom.mount();
    if(S.view==='materials')root.StudyDesk.mount();
    if(['notebook','memo'].includes(S.view))root.ExamNotebook.mount();
    icons();StudyMarkdown.mount(rootEl);
    if(reading()&&!S.editing)root.ExamNotebook?.mountQuestions?.();
    const url=route();
    if(!D.pending&&url!==D.lastRoute){
      history.replaceState(null,'',url);
      D.lastRoute=url;
    }
    document.title=home?'AI 学 · 考试日历':`${pathLabel(current())} / ${sectionName(area())} · AI 学`;
    root.DesktopSettings?.cover();
  }
  function route(){
    let segments=[];
    if(current()){
      segments=[D.examId,S.view];
      if(S.view==='original')segments.push(D.selected,D.originalFromNote?'notebook':'');
      else if(studying()||reading())segments.push(S.course?.id,reading()?S.note.id:'');
      if(reading()&&D.noteFrom==='notebook')segments.push('notebook');
      if(S.view==='memo')segments.push(...root.ExamNotebook.route());
      if(papers())segments.push(...root.ExamRoom.route());
    }
    return '#/'+segments.filter(Boolean).map(encodeURIComponent).join('/');
  }
  async function guard(){
    if(root.DesktopSettings?.tab()&&!root.DesktopSettings.allowLeave())return false;
    if(S.busy||S.threadBusy||D.pending){toast('请等当前操作完成。');return false;}
    if(S.editing&&!await saveEditingNote())return false;
    if(['note','notebook','memo'].includes(S.view)&&!await root.ExamNotebook.leave())return false;
    if(papers()&&!await root.ExamRoom.leave())return false;
    if(!canLeave())return false;
    if(document.body.classList.contains('discussion-open'))closeDrawer();
    stopPronunciation();
    if(studying())root.AgentChat.parkQuestion(S.course?.id);
    root.AgentChat.reset();
    return true;
  }
  async function studyData(data=null){
    data??=await api('/api/study');
    Object.assign(S,data);
    S.settings=S.settings||{};
  }
  function clearQuestions(){
    root.AgentChat.clearQuestions();
    root.ExamRoom.clearQuestions();
  }
  async function go(view, examId=D.examId, args=[], {restore=false}={}){
    const wasEditing=S.editing;
    if(!await guard()||D.pending)return;
    if(root.DesktopSettings?.tab())root.DesktopSettings.hide(true);
    D.pending=true;
    const prior={id:D.examId,view:S.view,showSource:D.showSource,noteFrom:D.noteFrom,data:D.data,note:S.note};
    const leavingAttempt=root.ExamRoom.active();
    const body=$('.exam-shell');
    if(body)body.inert=true;
    const details=view==='info';
    if(details)view='materials';
    try{
      const exam=D.data.exams.find(e=>e.id===examId);
      if(view==='calendar'||!exam){
        D.data=await api('/api/exams');D.examId='';S.view='calendar';
      }else{
        const changed=exam.id!==D.examId;
        if(changed){root.StudyDesk.reset();D.hideProgress=!!compact();}
        D.examId=exam.id;
        if(changed||!['learn','overview'].includes(view))D.showSource=false;
        D.noteFrom=view==='note'?'notebook':'materials';
        D.data=await api('/api/exams');
        if(!current())throw new Error('这场考试已变化，请回到日历。');
        if(['notebook','memo'].includes(view)){
          await studyData();await root.ExamNotebook.open(view,args,{restore});
        }
        else if(['materials','note','learn','overview','original'].includes(view)){
          await studyData();
          S.view='materials';root.StudyDesk.collapse();
          if(view==='original'&&root.StudyDesk.original(args[0])){
            D.originalFromNote=args[1]==='notebook'||(!changed&&prior.view==='note');
            D.selected=args[0];S.view='original';
          }else if(args[0]&&root.StudyDesk.belongs(args[0])){
            if(view==='note'&&args[1])await openNote(args[0],args[1],{restore});
            else if(view==='learn'||view==='overview')await loadCourse(args[0]);
          }
          if(S.view==='materials'&&root.StudyDesk.chatting())await root.StudyChat.enter();
        }else{
          await root.ExamRoom.open(view,args);
        }
      }
    }catch(error){
      D.examId=prior.id;S.view=prior.view;D.showSource=prior.showSource;D.noteFrom=prior.noteFrom;D.data=prior.data;
      if(wasEditing&&S.note===prior.note)S.editing=true;
      if(studying())root.AgentChat.resumeQuestion(S.course?.id);
      throw error;
    }finally{D.pending=false;if(body)body.inert=false;}
    // A failed navigation leaves the same live answer sheet and timer in place.
    if(leavingAttempt&&!root.ExamRoom.active())root.ExamRoom.stop();
    if(D.examId!==prior.id)clearQuestions();
    render();
    if(details&&current())root.ExamCalendar.details(current());
  }
  function handleKey(e){
    if(modal.open||$('#school-dialog')?.open){
      if((e.metaKey||e.ctrlKey)&&['k','s','e'].includes(e.key.toLowerCase()))e.preventDefault();
      return true;
    }
    const menu=$('details.desk-menu[open],details.file-order[open]');
    if(menu&&e.key==='Escape'){menu.open=false;$('summary',menu)?.focus();return true;}
    if(root.DesktopSettings?.tab()){
      if(e.key==='Escape'){e.preventDefault();root.DesktopSettings.hide();}
      return true;
    }
    if(e.key==='Escape'&&S.view==='review'&&$('.reference-pane:not([hidden])')){
      $('[data-room=closeReference]')?.click();return true;
    }
    if(e.key==='Escape'&&$('.desk-body.drawer-open')){
      drawer(false);$('[data-desk=directory]')?.focus();return true;
    }
    if(e.key==='Escape'&&reading()&&root.StudyDesk.isOpen()&&!$('.note-tree-folded')&&!S.editing){
      root.StudyDesk.collapse();render();return true;
    }
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){
      e.preventDefault();
      if(reading()&&!S.editing){
        root.StudyReview?.keepDirectory?.();
        if(!root.StudyDesk.isOpen()){root.StudyDesk.expand();render();}
      }
      if(compact())drawer(true);
      $('#directory-search,#notebook-search,#find-paper')?.focus();
      return true;
    }
    return false;
  }
  async function handle(button){
    const key=button.dataset.desk;
    if(key==='open'){
      const task=D.data.exams.find(e=>e.id===button.dataset.exam);
      const exam=task&&root.ExamCalendar.slotView(task,button.dataset.slot);
      if(exam?.slotKey)D.activeSlot={id:exam.id,key:exam.slotKey};
      if(exam?.date&&button.closest('[data-agenda]')){D.calendarWindow=null;D.anchor=exam.date;D.month=exam.date.slice(0,7);}
      if(modal.open)modal.close();
      return go(task?.arrangements?.length>1&&!button.closest('[data-agenda]')?'info':'materials',button.dataset.exam);
    }
    const targetExam=button.dataset.exam?D.data.exams.find(e=>e.id===button.dataset.exam):current();
    if(key==='info'&&targetExam)return root.ExamCalendar.details(targetExam,null,button.dataset.slot);
    if(key==='return-note')return go('notebook');
    if(key==='agenda')return root.ExamCalendar.agenda(D);
    if(key==='resits')return root.ExamCalendar.toggleResits(D,button);
    if(key==='notebook'&&(reading()||S.view==='memo'||S.view==='notebook')){
      if(reading()&&!S.editing){
        root.StudyReview?.keepDirectory?.();
        if(!root.StudyDesk.isOpen()){root.StudyDesk.expand();render();}
      }
      if(compact())drawer(true);
      return;
    }
    if(['calendar','materials','papers','mistakes','history','notebook'].includes(key))return go(key);
    if(key==='settings'||key==='ai')return showSettings();
    if(key==='formula'){
      modalContent('复习完成度',`<div class="progress-explainer">
        <p>每场考试单独计算。课程复习和练习复盘各占 50%。</p>
        <h3>课程复习</h3><p>本次已复习的笔记 ÷ 考试范围内的课件总数。上次学过的内容会保留，打开笔记或手动标记后才计入本次。</p>
        <h3>练习复盘</h3><p>按考试题量和题型计算，交卷并完成复盘后计入。同一道题多次重做只算一次，正确率另记。题量不明时，以完整复盘一套为准。</p>
        <p>在「练习」可手动标为完成。选择「无需练习」后，只按课程复习计算。</p>
        <div class="modal-actions"><button class="primary" data-action="close-modal">知道了</button></div></div>`);
      return;
    }
    if(key==='evidence'&&targetExam){
      const code=root.ExamPreparation.code(targetExam.course);
      const notice=D.data.resources.find(r=>r.kind==='notice'&&root.ExamPreparation.code(r.course)===code&&r.id===button.dataset.id);
      return root.ExamEvidence.collect(targetExam,notice);
    }
    if(key==='ai-extract'&&targetExam)return root.ExamEvidence.extractFromSources(targetExam,button);
    if(key==='checked'){
      const slotKey=button.dataset.slot||(D.activeSlot?.id===targetExam?.id?D.activeSlot?.key:null);
      const exam=targetExam&&root.ExamCalendar.slotView(targetExam,slotKey),windowDays=exam?.reminders?.[0];
      if(!windowDays||!confirm('已自行核对学校考试安排和老师通知？确认后收起本场考试的本次提醒。'))return;
      button.disabled=true;
      try{
        D.data=await api('/api/exams/checked',{id:exam.id,slot_key:exam.slotKey,etag:D.data.etag,window:windowDays});
        render();
        const updated=D.data.exams.find(e=>e.id===exam.id);
        if(modal.open&&updated)root.ExamCalendar.details(updated);
        toast('已记录本次核对。');
      }finally{button.disabled=false;}
      return;
    }
    if(key==='school'||key==='check'){if(modal.open)modal.close();return root.StudySchool.open(key==='check');}
    if(key==='add'||key==='edit')return root.ExamCalendar.edit(key==='edit'?targetExam:null,button.dataset.date);
    if(key==='directory'){
      if(reading()&&!root.StudyDesk.isOpen()){root.StudyDesk.expand();render();}
      drawer(!$('.desk-body.drawer-open'));
      return;
    }
    if(key==='restore-tree'&&reading()){
      root.StudyReview.keepDirectory();
      $('.desk-directory [data-desk=tree]')?.focus({preventScroll:true});
      return;
    }
    if(key==='tree'&&reading()){
      if(!root.StudyDesk.isOpen())root.StudyReview?.keepDirectory?.();
      root.StudyDesk.toggle();render();return;
    }
    if(key==='source-pane'){D.showSource=!D.showSource;if(compact()&&D.showSource)D.hideProgress=true;render();return;}
    if(key==='progress'){D.hideProgress=!D.hideProgress;if(compact()&&!D.hideProgress)D.showSource=false;render();return;}
    if(key==='import')return root.StudyDesk.choose();
    if(['period','today','calendar-mode'].includes(key))return root.ExamCalendar.navigate(D,button);
    if(key==='day')return root.ExamCalendar.dayMenu(D,button.dataset.date);
  }
  async function refresh(){
    if(['note','notebook','memo'].includes(S.view)&&!root.DesktopSettings?.tab())return root.ExamNotebook.refresh();
    if(!root.DesktopSettings?.tab()&&(S.view==='review'||(S.view==='papers'&&root.ExamRoom.R.data?.drafts.length))){
      return root.ExamRoom.refreshAccess();
    }
    if(root.DesktopSettings?.tab()||D.pending||!['calendar','info','materials'].includes(S.view)||$('#school-dialog')?.open||modal.open)return;
    const view=S.view,id=D.examId,resits=D.data.show_resits;
    const writing=()=>view==='materials'&&document.activeElement?.closest('.lesson-directory,.study-chat-input');
    if(view==='materials')await root.StudyChat?.refreshAccess();
    if(writing())return;
    const data=await api('/api/exams');
    if(D.pending||D.savingResits||resits!==D.data.show_resits||view!==S.view||id!==D.examId||modal.open||writing())return;
    if(data.etag!==D.data.etag||data.progress_tag!==D.data.progress_tag||data.show_resits!==D.data.show_resits){
      D.data=data;
      if(D.examId&&!current()){S.view='calendar';D.examId='';clearQuestions();}
      render();
    }
    if(view==='materials'){
      const list=await api('/api/study');
      if(!D.pending&&S.view===view&&D.examId===id&&!modal.open&&!writing()
          &&JSON.stringify([list.resources,list.courses])!==JSON.stringify([S.resources,S.courses])){
        Object.assign(S,list);render();
      }
    }
  }
  async function init(){
    D.anchor=day();D.month=D.anchor.slice(0,7);
    [D.data]=await Promise.all([api('/api/exams'),studyData()]);
    S.view='calendar';
    root.matchMedia?.('(max-width: 820px)').addEventListener('change',()=>drawer(false));
    document.addEventListener('click',event=>{
      const body=$('.desk-body.drawer-open');
      if(body&&(event.target===body||event.target.closest('.lesson-open,[data-book=read],[data-room=selectPaper]')))drawer(false);
      for(const menu of document.querySelectorAll('details.desk-menu[open]')){
        if(!menu.contains(event.target)||event.target.closest('button,.study-more a[download]'))menu.open=false;
      }
      const button=event.target.closest('[data-desk]');
      if(!button||button.disabled)return;
      event.preventDefault();
      handle(button).catch(e=>toast(e.message));
    });
    window.addEventListener('hashchange',()=>restore().catch(e=>toast(e.message)));
    await restore();
    if(S.view==='calendar'&&!current())root.StudyOnboarding?.maybeShow?.();
    let today=day();
    setInterval(()=>{
      if(S.view==='calendar')root.ExamCalendar.tick();
      if(day()!==today){if(D.anchor===today){D.anchor=day();D.month=D.anchor.slice(0,7);}today=day();D.data.etag='';refresh().catch(()=>{});}
    },15000);
  }
  async function restore(){
    let parts;
    try{parts=location.hash.slice(2).split('/').map(x=>decodeURIComponent(x));}
    catch{history.replaceState(null,'','#/');parts=[];}
    const [id,view,...args]=parts;
    const target=id&&D.data.exams.find(e=>e.id===id||e.merged_from===id);
    if(target){
      try{await go(view||'materials',target.id,args,{restore:true});return;}catch(error){toast(error.message);}
    }
    if(current()){await go('calendar');return;}
    S.view='calendar';render();
  }
  root.StudyDesktop={init,drawer,render:renderDesktop,refresh,handleKey,go,guard,current,sources,day,distance,
                     pathLabel,control,data:D,updateStatus,studyData,sectionName,area};
})(window);
