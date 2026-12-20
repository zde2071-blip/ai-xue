/* A separate settings surface leaves the document, editor and unsent questions mounted. */
(function desktopSettings(root){
  'use strict';
  const tabs={ai:['square-terminal','AI 服务'],school:['graduation-cap','学校连接']};
  const AI_CACHE_KEY='ai-study-cloud-ai-v1';
  const CLOUD_AGENTS=[
    {id:'codex',name:'Codex CLI'},
    {id:'claude',name:'Claude Code'},
    {id:'copilot',name:'GitHub Copilot CLI'}
  ];
  const page=()=>$('#desktop-settings');
  let active='',previous=null,revision=0;
  function sanitizeCloudAI(data){
    if(!data||typeof data!=='object')return null;
    const agents=Array.isArray(data.agents)?data.agents.filter(a=>a&&a.id!=='ollama'):[];
    const isOllama=data.agent==='ollama';
    return {
      ...data,
      agent:isOllama?null:(data.agent||null),
      model:isOllama?'':(data.model||''),
      connected:isOllama?false:Boolean(data.connected),
      agents
    };
  }
  function readCachedAI(){
    try{
      const raw=typeof localStorage!=='undefined'?localStorage.getItem(AI_CACHE_KEY):null;
      return raw?sanitizeCloudAI(JSON.parse(raw)):null;
    }catch{return null;}
  }
  function writeCachedAI(data){
    try{
      if(typeof localStorage==='undefined'||!data)return;
      localStorage.setItem(AI_CACHE_KEY,JSON.stringify(sanitizeCloudAI(data)));
    }catch{}
  }
  function rememberedAI(){
    const settings=S.settings||{};
    const cloudConnected=Boolean(settings.connected&&settings.agent&&settings.agent!=='ollama');
    const existing=typeof accountAI!=='undefined'&&accountAI?.agents?.length?sanitizeCloudAI(accountAI):readCachedAI();
    if(existing&&existing.agents.length){
      const synced={
        ...existing,
        agent:cloudConnected?settings.agent:(settings.agent==='ollama'?null:(settings.agent??existing.agent)),
        model:cloudConnected?(settings.model||existing.model):(settings.agent==='ollama'?'':(settings.model??existing.model)),
        connected:cloudConnected?true:(settings.agent==='ollama'?false:Boolean(settings.connected))
      };
      if(cloudConnected){
        synced.agents=synced.agents.map(a=>a.id===settings.agent?{...a,installed:true,logged_in:a.id==='copilot'?a.logged_in:true,verified:a.id==='copilot'?true:a.verified}:a);
      }
      return synced;
    }
    if(cloudConnected){
      return {
        agent:settings.agent,
        model:settings.model||CLOUD_AGENTS.find(a=>a.id===settings.agent)?.name||'',
        connected:true,
        agents:CLOUD_AGENTS.map(a=>a.id===settings.agent
          ?{...a,installed:true,logged_in:a.id!=='copilot',verified:a.id==='copilot'}
          :{...a,installed:false,logged_in:false})
      };
    }
    return null;
  }
  function cover(){
    for(const node of $$('.exam-shell > :not(.desktop-status),#drawer-root,#selection-tools,.pane-resize-handle'))node.inert=!!active;
    if(active)document.title=tabs[active][1]+' / 设置 · AI 学';
  }
  function allowLeave(){
    if(!active)return true;
    if(aiBusy||modal.dataset.working){toast('请等当前操作完成。');return false;}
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
    if(typeof accountAI!=='undefined'&&accountAI){
      accountAI=sanitizeCloudAI(accountAI);
      writeCachedAI(accountAI);
      root.StudyDesktop?.updateStatus?.();
    }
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
    const cachedAI=tab==='ai'&&!options.refresh?rememberedAI():null;
    page().hidden=false;
    page().innerHTML=`<header class="settings-top"><button class="quiet-action" data-preference="back">${icon('chevron-left')}返回</button>
      <span aria-hidden="true">/</span><h1>设置</h1></header>
      <div class="settings-layout"><nav class="section-nav" aria-label="设置分类">
        ${Object.entries(tabs).map(([key,[glyph,label]])=>`<button data-preference="${key}" ${tab===key?'aria-current="page"':''}>${icon(glyph)}${label}</button>`).join('')}
      </nav><main id="settings-content" class="settings-content" aria-label="${tabs[tab][1]}">
        ${cachedAI?'':`<p class="settings-loading" role="status">${tab==='ai'?'正在检测云端 AI 服务…':'正在读取设置…'}</p>`}
      </main></div>`;
    cover();icons();
    $('.settings-layout [aria-current=page]')?.focus({preventScroll:true});
    const content=$('#settings-content');
    try{
      if(tab==='school'){
        content.innerHTML='<section id="school-settings"></section>';
        await root.StudySchool.settings(!!options.check);
      }else if(cachedAI){
        accountAI=cachedAI;
        showAccount();
      }else{
        const data=sanitizeCloudAI(await api('/api/ai'));
        if(n!==revision)return;
        accountAI=data;
        writeCachedAI(data);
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
