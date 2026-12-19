/* A separate settings surface leaves the document, editor and unsent questions mounted. */
(function desktopSettings(root){
  'use strict';
  const tabs={ai:['square-terminal','本机 AI 服务'],school:['graduation-cap','学校连接'],
    templates:['notebook-pen','讲法与笔记模板']};
  const page=()=>$('#desktop-settings');
  let active='',previous=null,revision=0;
  function cover(){
    for(const node of $$('.exam-shell > :not(.desktop-status),#drawer-root,#selection-tools,.pane-resize-handle'))node.inert=!!active;
    if(active)document.title=tabs[active][1]+' / 设置 · AI 学';
  }
  function allowLeave(){
    if(!active)return true;
    if(aiBusy||modal.dataset.working){toast('请等当前操作完成。');return false;}
    if(active==='templates'&&!root.StudyTemplates.allowLeave())return false;
    return true;
  }
  function hide(force=false){
    if(!active||(!force&&!allowLeave()))return;
    if(active==='school')root.StudySchool.leave();
    active='';revision++;
    page().hidden=true;page().replaceChildren();
    document.title=previous.title;
    cover();
    if(previous.trigger?.isConnected)previous.trigger.focus({preventScroll:true});
    else $('.desktop-status [data-desk=settings]')?.focus({preventScroll:true});
    const restore=previous.restore;
    previous=null;
    restore?.();
  }
  // Keep the user's selection in memory while they choose a provider. Returning
  // from settings never submits a form or sends an attachment.
  function requireAI(form){
    if(S.settings.connected)return;
    const submit=$('[type=submit]',form),connect=document.createElement('button');
    connect.type='button';connect.className='primary';connect.textContent='连接本机 AI';
    connect.dataset.connectAi='';
    submit.hidden=true;
    submit.after(connect);
    function intercept(event){
      event.preventDefault();event.stopImmediatePropagation();connect.click();
    }
    form.addEventListener('submit',intercept,true);
    connect.onclick=()=>{
      const label=modal.getAttribute('aria-label'),path=location.hash;
      const panel=$('.room-form-fields',form)||$('.modal-body',modal);
      const offset=panel.scrollTop;
      modal.close();
      const contents=Array.from(modal.childNodes);
      modal.replaceChildren();
      function restore(){
        if(modal.open||path!==location.hash)return;
        if(S.settings.connected){
          connect.remove();submit.hidden=false;
          form.removeEventListener('submit',intercept,true);
        }
        modal.setAttribute('aria-label',label);
        modal.replaceChildren(...contents);
        modal.showModal();
        panel.scrollTop=offset;
        (submit.hidden?connect:submit).focus({preventScroll:true});
      }
      open('ai',{restore}).catch(error=>toast(error.message));
      if(!active)restore();
    };
  }
  function showAccount(){
    const content=$('#settings-content');
    if(!content||active!=='ai')return;
    content.innerHTML=`<div class="account-settings-content">${accountAIHome()}</div>`;
    icons();
  }
  function showTemplates(){
    const body=$('#template-desktop');
    if(!body)return;
    body.innerHTML=root.StudyTemplates.desktopPage();
    icons();
  }
  async function open(tab='ai',options={}){
    if(!Object.hasOwn(tabs,tab))return;
    if(root.ExamRoom.active()||modal.open||$('#school-dialog').open)return;
    if(S.busy||S.threadBusy||root.StudyDesktop.data.pending){toast('请等当前操作完成。');return;}
    if(active===tab&&!options.refresh)return;
    if(!allowLeave())return;
    if(active==='school')root.StudySchool.leave();
    if(!active)previous={title:document.title,trigger:document.activeElement,restore:options.restore};
    active=tab;
    const n=++revision;
    page().hidden=false;
    page().innerHTML=`<header class="settings-top"><button class="quiet-action" data-preference="back">${icon('chevron-left')}返回</button>
      <span aria-hidden="true">/</span><h1>设置</h1></header>
      <div class="settings-layout"><nav class="section-nav" aria-label="设置分类">
        ${Object.entries(tabs).map(([key,[glyph,label]])=>`<button data-preference="${key}" ${tab===key?'aria-current="page"':''}>${icon(glyph)}${label}</button>`).join('')}
      </nav><main id="settings-content" class="settings-content" aria-label="${tabs[tab][1]}">
        <p class="settings-loading" role="status">${tab==='ai'?'正在检测本机 AI 服务…':'正在读取设置…'}</p>
      </main></div>`;
    cover();icons();
    $('.settings-layout [aria-current=page]')?.focus({preventScroll:true});
    const content=$('#settings-content');
    try{
      if(tab==='school'){
        content.innerHTML='<section id="school-settings"></section>';
        await root.StudySchool.settings(!!options.check);
      }else if(tab==='templates'){
        content.innerHTML='<section id="template-desktop"><p class="settings-loading">正在读取模板…</p></section>';
        await root.StudyTemplates.open(options.mode||'prompts');
      }else{
        const data=await api('/api/ai');
        if(n!==revision)return;
        accountAI=data;
        root.StudyDesktop.updateStatus();
        showAccount();
      }
    }catch(e){
      if(n!==revision)return;
      content.innerHTML=`<p role="alert" class="error-message">${esc(e.message)}</p><button data-preference="${tab}" data-reload class="outline-button">重试</button>`;
    }
  }
  document.addEventListener('click',event=>{
    const btn=event.target.closest('[data-preference]');
    if(!btn)return;
    event.preventDefault();
    if(btn.dataset.preference==='back')hide();
    else open(btn.dataset.preference,{refresh:btn.hasAttribute('data-reload')}).catch(e=>toast(e.message));
  });
  root.DesktopSettings={open,hide,requireAI,allowLeave,cover,showAccount,showTemplates,tab:()=>active};
})(window);
