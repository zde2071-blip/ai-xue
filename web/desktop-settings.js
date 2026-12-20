/* A separate settings surface leaves the document, editor and unsent questions mounted. */
(function desktopSettings(root){
  'use strict';
  const tabs={ai:['square-terminal','AI 服务'],school:['graduation-cap','学校连接']};
  const AI_CACHE_KEY='ai-study-cloud-ai-v1';
  const CLOUD_AGENTS=[
    {id:'codex',name:'Codex CLI',install:'npm install -g @openai/codex',login:'codex login'},
    {id:'claude',name:'Claude Code',install:'npm install -g @anthropic-ai/claude-code',login:'claude auth login'},
    {id:'copilot',name:'GitHub Copilot CLI',install:'npm install -g @github/copilot'},
    {id:'gemini',name:'Gemini CLI',install:'npm install -g @google/gemini-cli'},
    {id:'qwen',name:'Qwen Code',install:'npm install -g @qwen-code/qwen-code'},
    {id:'kimi',name:'Kimi CLI',install:'uv tool install --python 3.13 kimi-cli'}
  ];
  const VERIFY_CLI=new Set(['copilot','gemini','qwen','kimi']);
  const API_PRESETS={
    deepseek:['DeepSeek','https://api.deepseek.com/v1','deepseek-chat'],
    doubao:['豆包','https://ark.cn-beijing.volces.com/api/v3','doubao-1-5-pro-32k-250115'],
    qwen:['通义千问','https://dashscope.aliyuncs.com/compatible-mode/v1','qwen-plus'],
    kimi:['Kimi','https://api.moonshot.cn/v1','moonshot-v1-8k'],
    glm:['智谱 GLM','https://open.bigmodel.cn/api/paas/v4','glm-4-flash'],
    custom:['自定义','','']
  };
  const page=()=>$('#desktop-settings');
  let active='',previous=null,revision=0,switching='',guide='';
  function sanitizeCloudAI(data){
    if(!data||typeof data!=='object')return null;
    const agents=Array.isArray(data.agents)?data.agents.filter(a=>a&&a.id!=='ollama'):[];
    const isOllama=data.agent==='ollama';
    return {
      preset:Object.hasOwn(API_PRESETS,data.preset)?data.preset:null,
      has_key:data.has_key===true,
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
      const state=sanitizeCloudAI(data);
      const {agents,agent,model,connected}=state;
      const cache=agent==='api'?{agents}:{agents,agent,model,connected};
      localStorage.setItem(AI_CACHE_KEY,JSON.stringify(cache));
    }catch{}
  }
  function rememberedAI(){
    const settings=S.settings||{};
    const cloudConnected=Boolean(settings.connected&&settings.agent&&settings.agent!=='ollama');
    const existing=typeof accountAI!=='undefined'&&accountAI?.agents?.length?sanitizeCloudAI(accountAI):readCachedAI();
    if(existing&&existing.agents.length){
      const synced={
        ...existing,
        preset:settings.preset||null,
        has_key:settings.has_key===true,
        agent:cloudConnected?settings.agent:(settings.agent==='ollama'||existing.agent==='api'?null:(settings.agent??existing.agent)),
        model:cloudConnected?(settings.model||existing.model):(settings.agent==='ollama'?'':(settings.model??existing.model)),
        connected:cloudConnected?true:(settings.agent==='ollama'?false:Boolean(settings.connected))
      };
      if(cloudConnected){
        synced.agents=synced.agents.map(a=>a.id===settings.agent?{...a,installed:true,logged_in:VERIFY_CLI.has(a.id)?a.logged_in:true,verified:VERIFY_CLI.has(a.id)?true:a.verified}:a);
      }
      return synced;
    }
    if(cloudConnected){
      return {
        agent:settings.agent,
        preset:settings.preset,
        has_key:settings.has_key===true,
        model:settings.model||CLOUD_AGENTS.find(a=>a.id===settings.agent)?.name||'',
        connected:true,
        agents:CLOUD_AGENTS.map(a=>a.id===settings.agent
          ?{...a,installed:true,logged_in:!VERIFY_CLI.has(a.id),verified:VERIFY_CLI.has(a.id)}
          :a)
      };
    }
    return {agent:null,model:'',connected:false,agents:[]};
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
    connect.type='button';connect.className='primary';connect.textContent='连接 AI';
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
    const {agent,connected,agents,preset}=accountAI;
    const name=agent==='api'?API_PRESETS[preset]?.[0]:CLOUD_AGENTS.find(a=>a.id===agent)?.name;
    const refresh='<button class="text-button" data-action="account-refresh">刷新检测</button>';
    const choices=CLOUD_AGENTS.map(service=>{
      const a=agents.find(row=>row.id===service.id)||service;
      const chosen=connected&&agent===a.id;
      const verify=VERIFY_CLI.has(a.id);
      const ready=a.installed&&(verify||a.logged_in);
      const status=chosen?'已连接':ready?(verify?'待验证':'可用'):a.installed?'待登录':a.installed===false?'未安装':'未检测';
      const open=guide===a.id;
      const command=a.installed?service.login:service.install;
      const action=chosen?'<button class="text-button" disabled>已选</button>':ready
        ?`<button class="outline-button" data-action="agent-connect" data-method="${verify?'connect':'select'}" data-id="${a.id}">${verify?'验证并使用':'使用'}</button>`
        :`<button class="text-button" data-preference="ai-guide" data-id="${a.id}" aria-expanded="${open}">${open?'收起':a.installed?'登录':'安装'}</button>`;
      return `<div class="ai-choice"><div class="ai-service-row">${icon(a.id==='claude'?'asterisk':'square-terminal')}
        <strong>${esc(a.name)}</strong><span class="ai-dot" data-ready="${Boolean(ready||chosen)}" role="img" aria-label="${status}" title="${status}"></span>${action}</div>
        ${open&&!ready&&!chosen&&command?`<div class="ai-command"><code>${esc(command)}</code></div>`:''}</div>`;
    }).join('');
    content.innerHTML=`<div class="ai-settings">
      <div class="ai-service-row ai-summary">
        <span class="ai-dot" data-ready="${connected}" aria-hidden="true"></span>
        <strong>${connected?`${esc(name||'AI 服务')} · 已连接`:'未连接'}</strong>
        ${connected?`<button class="text-button" data-preference="ai-switch" aria-expanded="${switching===agent}">切换</button>`:''}
        ${connected&&agent==='api'?'<button class="text-button" data-action="agent-disconnect">断开</button>':''}
        ${refresh}
      </div>
      ${!connected||switching===agent?`<div aria-label="云端 CLI">${choices}</div>
        ${apiKeyForm()}`:''}
      <div id="modal-error" role="status" class="error-message"></div>
    </div>`;
    icons();
  }
  function apiKeyForm(){
    const [,url,model]=API_PRESETS.deepseek;
    return `<details class="ai-key"><summary>使用 API Key…</summary>
      <form id="ai-key-form" data-desktop-form autocomplete="off">
        <label class="field"><span class="field-label">服务</span><select name="preset">
          ${Object.entries(API_PRESETS).map(([id,[label]])=>`<option value="${id}">${esc(label)}</option>`).join('')}
        </select></label>
        <label class="field"><span class="field-label">接口地址</span><input name="base_url" type="url" value="${esc(url)}" maxlength="2048" required readonly></label>
        <label class="field"><span class="field-label">模型</span><input name="model" value="${esc(model)}" maxlength="200" required></label>
        <label class="field"><span class="field-label">API Key</span><input id="ai-key-input" type="password" autocomplete="off" maxlength="2048" required></label>
        <button class="primary" type="submit">连接</button>
      </form></details>`;
  }
  document.addEventListener('change',event=>{
    const select=event.target;
    if(select.form?.id!=='ai-key-form'||select.name!=='preset')return;
    const [,url,model]=API_PRESETS[select.value];
    select.form.elements.base_url.value=url;
    select.form.elements.base_url.readOnly=select.value!=='custom';
    select.form.elements.model.value=model;
    select.form.elements['ai-key-input'].value='';
  });
  document.addEventListener('submit',async event=>{
    const form=event.target;
    if(form.id!=='ai-key-form')return;
    event.preventDefault();
    if(aiBusy||active!=='ai')return;
    const {preset,base_url,model}=form.elements;
    const key=form.elements['ai-key-input'];
    await aiOperation('正在连接…',async()=>{
      const result=await api('/api/ai/connect',{
        agent:'api',preset:preset.value,base_url:base_url.value,model:model.value,api_key:key.value
      });
      key.value='';
      await updateAIState(result);
      switching='';guide='';
      showAccount();
    });
  });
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
    switching='';guide='';
    const n=++revision;
    const cachedAI=tab==='ai'&&!options.refresh?rememberedAI():null;
    page().hidden=false;
    page().innerHTML=`<header class="settings-top"><button class="quiet-action" data-preference="back">${icon('chevron-left')}返回</button>
      <span aria-hidden="true">/</span><h1>设置</h1></header>
      <div class="settings-layout"><nav class="section-nav" aria-label="设置分类">
        ${Object.entries(tabs).map(([key,[glyph,label]])=>`<button data-preference="${key}" ${tab===key?'aria-current="page"':''}>${icon(glyph)}${label}</button>`).join('')}
      </nav><main id="settings-content" class="settings-content" aria-label="${tabs[tab][1]}">
        ${cachedAI?'':`<p class="settings-loading" role="status">${tab==='ai'?'检测中…':'加载中…'}</p>`}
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
        const {agents,...settings}=data;
        S.settings=settings;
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
    else if(btn.dataset.preference==='ai-switch'||btn.dataset.preference==='ai-guide'){
      if(active!=='ai'||aiBusy)return;
      if(btn.dataset.preference==='ai-switch'){
        switching=switching===accountAI.agent?'':accountAI.agent;guide='';
      }else guide=guide===btn.dataset.id?'':btn.dataset.id;
      showAccount();
      const id=btn.dataset.id;
      $(`[data-preference="${btn.dataset.preference}"]${id?`[data-id="${id}"]`:''}`)?.focus();
    }else open(btn.dataset.preference,{refresh:btn.hasAttribute('data-reload')}).catch(e=>toast(e.message));
  });
  root.DesktopSettings={open,hide,requireAI,allowLeave,cover,showAccount,showTemplates,tab:()=>active};
})(window);
