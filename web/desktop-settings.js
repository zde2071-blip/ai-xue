/* A separate settings surface leaves the document, editor and unsent questions mounted. */
(function desktopSettings(root){
  'use strict';
  const tabs={ai:['square-terminal','AI 服务'],school:['graduation-cap','学校连接']};
  let setupSchool=false;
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
  const DEFAULT_SCOPES=[
    {id:'learning',label:'讲课、追问与笔记'},
    {id:'evidence',label:'考纲提取与资料解析'},
    {id:'practice',label:'练习出题与复盘'},
    {id:'translation',label:'翻译与语境释义'}
  ];
  const page=()=>$('#desktop-settings');
  let active='',previous=null,revision=0,adding=false,guide='';
  function sanitizeCloudAI(data){
    if(!data||typeof data!=='object')return null;
    const agents=Array.isArray(data.agents)?data.agents.filter(a=>a&&a.id!=='ollama'):[];
    const isOllama=data.agent==='ollama';
    const configured=Array.isArray(data.configured)&&data.configured.length
      ?data.configured.filter(c=>c&&c.agent!=='ollama')
      :(!isOllama&&data.connected&&data.agent
        ?[{
            id:data.id||(data.agent==='api'?`api:${data.preset||'custom'}:${data.model||''}`:data.agent),
            kind:data.agent==='api'?'api':'cli',
            agent:data.agent,
            preset:Object.hasOwn(API_PRESETS,data.preset)?data.preset:null,
            name:data.agent==='api'?(API_PRESETS[data.preset]?.[0]||'API'):(CLOUD_AGENTS.find(a=>a.id===data.agent)?.name||data.agent),
            model:data.model||'',
            has_key:data.has_key===true,
            is_default:true
          }]
        :[]);
    return {
      id:isOllama?null:(data.id||null),
      preset:Object.hasOwn(API_PRESETS,data.preset)?data.preset:null,
      has_key:data.has_key===true,
      agent:isOllama?null:(data.agent||null),
      model:isOllama?'':(data.model||''),
      connected:isOllama?false:Boolean(data.connected||configured.length),
      translation_connected:!isOllama&&Boolean(data.translation_connected??data.connected),
      default_id:isOllama?null:(data.default_id||configured.find(c=>c.is_default)?.id||configured[0]?.id||null),
      configured,
      routes:data.routes&&typeof data.routes==='object'?{...data.routes}:{},
      scopes:Array.isArray(data.scopes)&&data.scopes.length?data.scopes:DEFAULT_SCOPES,
      agents
    };
  }
  // The service owns selections. Detection is a session snapshot, never a
  // substitute for the list of providers returned by the running service.
  function rememberedAI(){
    const settings=S.settings||{};
    const agents=accountAI?.agents||[];
    return sanitizeCloudAI({...settings,agents});
  }
  let method='cli',detecting=false,detectionError='',detection=0;
  async function detect(){
    const n=++detection;
    detecting=true;detectionError='';guide='';
    showAccount();
    try{
      const data=sanitizeCloudAI(await api('/api/ai'));
      if(n!==detection||active!=='ai')return;
      if(aiBusy){accountAI.agents=data.agents;return;}
      accountAI=data;
      const {agents,...settings}=data;
      S.settings=settings;
      root.StudyDesktop?.updateStatus?.();
    }catch(e){
      if(n===detection)detectionError=e.message;
    }finally{
      if(n===detection){
        detecting=false;
        const list=$('.ai-local');
        if(list&&method==='api'){
          // A slow local probe can finish during an API attempt. Leave the
          // form, focus and any verification error exactly where they are.
          list.innerHTML=localPanel(accountAI.configured);
          icons();
        }else if(active==='ai'&&!aiBusy)showAccount();
      }
    }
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
    active='';revision++;setupSchool=false;detection++;detecting=false;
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
  function providerLabel(item){
    if(!item)return 'AI 服务';
    if(item.kind==='api')return item.model&&item.model.toLowerCase()!==String(item.name||'').toLowerCase()?`${item.name}（${item.model}）`:(item.name||item.model||'API');
    return item.name||item.model||item.agent||'AI 服务';
  }
  function glyph(item){
    return `<span class="service-icon">${icon(item.kind==='api'?'key-round':item.agent==='claude'||item.id==='claude'?'asterisk':'square-terminal')}</span>`;
  }
  function configuredList(configured,defaultItem){
    return configured.map(item=>{
      const def=item.id===defaultItem.id;
      const cli=accountAI.agents.find(a=>a.id===item.agent);
      const login=cli?.installed&&!VERIFY_CLI.has(item.agent)&&cli.logged_in===false;
      const summary=item.kind==='api'?`${item.model} · 仅本次使用`:login?'需重新登录':'本机账号';
      const name=providerLabel(item);
      return `<div class="ai-choice ai-configured-item">
        <div class="ai-service-row">
          ${glyph(item)}
          <span class="service-name"><strong>${esc(item.name)}</strong><small>${esc(summary)}</small></span>
          ${login?`<button class="text-button" data-preference="ai-guide" data-id="${esc(item.agent)}" aria-expanded="${guide===item.agent}">登录指引</button>`:
            def?`<span class="ai-default-tag"><span class="ai-dot"></span>${configured.length>1?'默认':'已连接'}</span>`:
            `<button class="text-button" data-preference="ai-default" data-id="${esc(item.id)}">设为默认</button>`}
          <button class="icon-button service-remove" data-action="agent-disconnect" data-id="${esc(item.id)}" aria-label="移除 ${esc(name)}" title="移除 ${esc(name)}">${icon('trash-2')}</button>
        </div>
        ${login&&guide===item.agent?commandGuide(CLOUD_AGENTS.find(a=>a.id===item.agent)?.login):''}
      </div>`;
    }).join('');
  }
  function assignments(configured,defaultItem,routes,scopes){
    if(configured.length<2)return '';
    const count=scopes.filter(sc=>routes[sc.id]).length;
    return `<details class="ai-routes" ${$('.ai-routes')?.open?'open':''}>
      <summary>${icon('sliders-horizontal')}按功能分配 AI<small>${count?count+' 项单独设置':'跟随默认'}</small>${icon('chevron-right')}</summary>
      <div class="ai-routes-list">${scopes.map(sc=>{
        const chosen=routes[sc.id]||'';
        return `<label class="ai-route-row"><span>${esc(sc.label)}</span>
          <select data-ai-route="${esc(sc.id)}">
            <option value="" ${!chosen?'selected':''}>跟随默认（${esc(providerLabel(defaultItem))}）</option>
            ${configured.map(item=>`<option value="${esc(item.id)}" ${chosen===item.id?'selected':''}>${esc(providerLabel(item))}</option>`).join('')}
          </select></label>`;
      }).join('')}</div>
    </details>`;
  }
  function commandGuide(command){
    if(!command)return '';
    return `<div class="ai-command"><span>在终端运行后，点「重新检测」</span>
      <div><code>${esc(command)}</code><button type="button" class="icon-button" data-action="copy-command" data-cmd="${esc(command)}" aria-label="复制命令" title="复制命令">${icon('copy')}</button></div></div>`;
  }
  function cliChoices(configured){
    if(detecting)return `<p class="ai-probe" role="status">${icon('loader-circle')}正在查找已安装的服务…</p>`;
    if(detectionError)return `<p role="alert" class="error-message">${esc(detectionError)}</p>`;
    const rows=CLOUD_AGENTS.filter(service=>!configured.some(c=>c.agent===service.id)).map(service=>({
      ...service,...accountAI.agents.find(a=>a.id===service.id)
    }));
    const installed=rows.filter(a=>a.installed);
    const others=rows.filter(a=>!a.installed);
    function choice(a){
      const verify=VERIFY_CLI.has(a.id),ready=a.installed&&(verify||a.logged_in);
      const status=a.installed?(verify?'会发送一条测试消息':a.logged_in?'已登录':'需要登录'):'未安装';
      const open=guide===a.id;
      return `<div class="ai-choice"><div class="ai-service-row">
        ${glyph(a)}<span class="service-name"><strong>${esc(a.name)}</strong><small>${status}</small></span>
        ${ready?`<button class="outline-button" data-action="agent-connect" data-method="${verify?'connect':'select'}" data-id="${a.id}"${configured.length?' data-add-only="1"':''}>${verify?'验证并连接':'连接'}</button>`:
          `<button class="text-button" data-preference="ai-guide" data-id="${a.id}" aria-expanded="${open}">${open?'收起':a.installed?'登录指引':'安装指引'}</button>`}
        </div>${open&&!ready?commandGuide(a.installed?a.login:a.install):''}</div>`;
    }
    return `${installed.length?installed.map(choice).join(''):`<p class="ai-empty">${!others.length?'已添加所有支持的本机服务。':configured.length?'没有发现其他已安装的服务。':'没有发现已安装的服务。可查看安装指引，或使用 API Key。'}</p>`}
      ${others.length?`<details class="ai-more" ${others.some(a=>a.id===guide)||$('.ai-more')?.open?'open':''}>
        <summary>${icon('chevron-right')}其他服务与安装指引</summary>${others.map(choice).join('')}</details>`:''}`;
  }
  function localPanel(configured){
    return `<div class="ai-intro"><span>使用本机已登录的命令行工具，无需填写密钥。</span>
      <button class="text-button" data-preference="ai-refresh" ${detecting?'disabled':''}>${icon('refresh-cw')}重新检测</button></div>
      <div class="service-list">${cliChoices(configured)}</div>`;
  }
  function showAccount(finished=false){
    if(finished){adding=false;guide='';method='cli';detection++;detecting=false;detectionError='';}
    const content=$('#settings-content');
    if(!content||active!=='ai')return;
    accountAI=sanitizeCloudAI(accountAI);
    const {configured,default_id,routes,scopes}=accountAI;
    const current=configured.find(c=>c.id===default_id)||configured.find(c=>c.is_default)||configured[0];
    const choose=!current||adding;
    const refresh=`<button class="icon-button" data-preference="ai-refresh" title="重新检测" aria-label="重新检测" ${detecting?'disabled':''}>${icon(detecting?'loader-circle':'refresh-cw')}</button>`;
    // Keep typed secrets in the original input alone across a CLI probe or
    // help toggle. Never interpolate them into markup, caches or URLs.
    const form=choose?$('#ai-key-form'):null;
    const focused=form?.contains(document.activeElement)?document.activeElement:null;
    content.innerHTML=`<section class="ai-settings">
      <div class="preference-title"><h2>${choose?'添加 AI':'AI 服务'}</h2>
        ${adding&&current?'<button class="text-button" data-preference="ai-cancel">取消</button>':''}
        ${!choose?`${refresh}<button class="primary preference-add" data-preference="ai-add" aria-label="添加 AI" title="添加 AI">${icon('plus')}</button>`:''}
      </div>
      ${setupSchool&&!current?'<div class="setup-connect">先连接 AI，用于核对学校的考试安排。</div>':''}
      ${choose?`<section class="ai-add-panel" aria-label="选择连接方式">
        <div class="ai-methods" role="group" aria-label="连接方式">
          <button data-preference="ai-cli" aria-pressed="${method==='cli'}">${icon('square-terminal')}本机账号</button>
          <button data-preference="ai-api" aria-pressed="${method==='api'}">${icon('key-round')}API Key</button>
        </div>
        <div class="ai-local" ${method==='cli'?'':'hidden'}>${localPanel(configured)}</div>
        <div class="ai-key" ${method==='api'?'':'hidden'}>${apiKeyForm()}</div>
      </section>`:
        `<div class="service-list ai-configured-list" aria-label="已添加的 AI 服务">${configuredList(configured,current)}</div>
        ${assignments(configured,current,routes,scopes)}
        ${detectionError?`<p role="alert" class="error-message">${esc(detectionError)}</p>`:''}`}
      ${setupSchool&&!choose?`<div class="setup-connect"><button class="primary" data-preference="school" data-continue-school>${root.StudyDesktop?.data?.data?.preferred_school||root.StudyDesktop?.data?.data?.school?'返回学校连接':'选择学校'}${icon('arrow-right')}</button></div>`:''}
      <div id="modal-error" role="status" class="error-message"></div>
    </section>`;
    if(form){
      $('#ai-key-form').replaceWith(form);
      focused?.focus({preventScroll:true});
    }
    icons();
  }
  function apiKeyForm(){
    const [,url,model]=API_PRESETS.deepseek;
    return `<form id="ai-key-form" data-desktop-form autocomplete="off">
      <label class="field"><span class="field-label">服务商</span><select name="preset">
        ${Object.entries(API_PRESETS).map(([id,[label]])=>`<option value="${id}">${esc(label)}</option>`).join('')}
      </select></label>
      <label class="field"><span class="field-label">API Key</span><input id="ai-key-input" type="password" placeholder="粘贴 API Key" autocomplete="off" spellcheck="false" maxlength="2048" required></label>
      <label class="field ai-endpoint" hidden><span class="field-label">接口地址</span><input name="base_url" type="url" value="${esc(url)}" placeholder="https://example.com/v1" maxlength="2048" required readonly></label>
      <label class="field"><span class="field-label">模型</span><input name="model" value="${esc(model)}" placeholder="填写模型 ID" spellcheck="false" maxlength="200" required></label>
      <div class="ai-submit"><small>密钥仅在本次运行中使用，退出后清除。</small><button class="primary" type="submit">验证并连接</button></div>
    </form>`;
  }
  document.addEventListener('change',async event=>{
    const select=event.target;
    if(select.dataset?.aiRoute){
      if(aiBusy||active!=='ai')return;
      const scope=select.dataset.aiRoute, target=select.value;
      await aiOperation('正在更新功能分配…',async()=>{
        const result=await api('/api/ai/routes',{routes:{[scope]:target}});
        await updateAIState(result);
        showAccount(true);
        if(typeof toast==='function')toast('已更新 AI 功能分配');
      });
      return;
    }
    if(select.form?.id!=='ai-key-form'||select.name!=='preset')return;
    const [,url,model]=API_PRESETS[select.value];
    select.form.elements.base_url.value=url;
    select.form.elements.base_url.readOnly=select.value!=='custom';
    const endpoint=select.form.querySelector?.('.ai-endpoint');
    if(endpoint)endpoint.hidden=select.value!=='custom';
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
    const addOnly=(accountAI?.configured?.length||0)>0;
    await aiOperation('正在连接…',async()=>{
      const payload={
        agent:'api',preset:preset.value,base_url:base_url.value,model:model.value,api_key:key.value
      };
      if(addOnly)payload.add_only=true;
      const result=await api('/api/ai/connect',payload);
      key.value='';
      await updateAIState(result);
      showAccount(true);
      if(typeof toast==='function')toast(addOnly?'已添加 AI 服务':'已连接 AI');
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
    setupSchool=tab==='ai'&&!!options.school;
    adding=false;guide='';method='cli';detection++;detecting=false;detectionError='';
    const n=++revision;
    page().hidden=false;
    page().innerHTML=`<header class="settings-top"><button class="quiet-action" data-preference="back">${icon('chevron-left')}返回</button>
      <span aria-hidden="true">/</span><h1>设置</h1>
      ${root.StudyUpdates?'<button class="quiet-action" data-update="check">检查软件更新</button>':''}</header>
      <div class="settings-layout"><nav class="section-nav" aria-label="设置分类">
        ${Object.entries(tabs).map(([key,[glyph,label]])=>`<button data-preference="${key}" ${tab===key?'aria-current="page"':''}>${icon(glyph)}${label}</button>`).join('')}
      </nav><main id="settings-content" class="settings-content" aria-label="${tabs[tab][1]}">
        ${tab==='ai'?'':'<p class="settings-loading" role="status">加载中…</p>'}
      </main></div>`;
    cover();icons();
    $('.settings-layout [aria-current=page]')?.focus({preventScroll:true});
    const content=$('#settings-content');
    try{
      if(tab==='school'){
        content.innerHTML='<section id="school-settings"></section>';
        await root.StudySchool.settings(!!options.check);
      }else{
        accountAI=rememberedAI();
        if(options.refresh||(!accountAI.connected&&!accountAI.agents.length))await detect();
        else showAccount();
      }
    }catch(e){
      if(n!==revision)return;
      content.innerHTML=`<p role="alert" class="error-message">${esc(e.message)}</p><button data-preference="${tab}" data-reload class="outline-button">重试</button>`;
    }
  }
  document.addEventListener('click',async event=>{
    const btn=event.target.closest('[data-preference]');
    if(!btn)return;
    event.preventDefault();
    if(btn.dataset.preference==='back')hide();
    else if(btn.dataset.preference==='ai-default'){
      if(active!=='ai'||aiBusy||!btn.dataset.id)return;
      await aiOperation('正在切换默认 AI…',async()=>{
        const result=await api('/api/ai/default',{id:btn.dataset.id});
        await updateAIState(result);
        showAccount(true);
        if(typeof toast==='function')toast('已设为默认 AI');
      });
    }else if(btn.dataset.preference==='ai-refresh'){
      if(active==='ai'&&!aiBusy&&!detecting)await detect();
    }else if(btn.dataset.preference==='ai-api'||btn.dataset.preference==='ai-cli'){
      if(active!=='ai'||aiBusy)return;
      method=btn.dataset.preference==='ai-api'?'api':'cli';
      for(const button of $$('.ai-methods button'))button.setAttribute('aria-pressed',String(button===btn));
      const cli=$('.ai-local'),key=$('.ai-key');
      if(cli&&key){cli.hidden=method!=='cli';key.hidden=method!=='api';}
      if($('#modal-error'))$('#modal-error').textContent='';
    }else if(['ai-add','ai-cancel','ai-guide'].includes(btn.dataset.preference)){
      if(active!=='ai'||aiBusy)return;
      if(btn.dataset.preference==='ai-guide')guide=guide===btn.dataset.id?'':btn.dataset.id;
      else{
        adding=btn.dataset.preference!=='ai-cancel';guide='';method='cli';
        if(adding&&!accountAI.agents.length&&!detecting)return detect();
      }
      showAccount();
      if(btn.dataset.id)$(`[data-preference="ai-guide"][data-id="${btn.dataset.id}"]`)?.focus();
      else $(adding?'[data-preference=ai-cli]':'[data-preference=ai-add]')?.focus();
    }else open(btn.dataset.preference,{refresh:btn.hasAttribute('data-reload'),check:btn.hasAttribute('data-continue-school')}).catch(e=>toast(e.message));
  });
  root.DesktopSettings={open,hide,requireAI,allowLeave,cover,showAccount,showTemplates,tab:()=>active};
})(window);
