/* School papers are selected, never composed. Course codes here affect only ETD. */
(function(root){
  'use strict';
  function create({desk,dialog,display,local,siteIssue,agreement,searchCourse,refreshMaterials,revision,live,available,busy,
                   readProgramme,canReadProgramme}){
    let editing;
    function context(){
      const course=root.ExamPreparation.code(desk.current()?.course);
      const {etag,etd_settings}=desk.data.data;
      return {course,exam_id:desk.data.examId,etag,config:etd_settings?.[course]};
    }
    function status(result){
      if(!result)return '未检索';
      const {state,count}=result;
      if(state==='done')return count?`${count} 份真题`:'未找到真题';
      return (count?`已找到 ${count} 份 · `:'')+siteIssue('etd',state).replace(/^ETD /,'');
    }
    function proof(candidate){
      const history=editing.config.history;
      return `<div class="programme-proof">${sourceLine(history.current)}${sourceLine(candidate)}
        <p>${candidate.retained?'上次结果 · ':''}${candidate.method==='ai'?'AI 建议 · ':''}${esc(candidate.reason)}</p></div>`;
    }
    function codeRows(){
      const {config,extra}=editing;
      function row(code,source,remove=false){
        const candidate=config.history?.candidates.find(c=>c.code===code);
        const result=config.results[code],detail=available()||remove||candidate;
        const summary=`<strong>${esc(code)}</strong><span>${source}</span>
          <small class="${result?.count?'etd-hit':''}">${esc(status(result))}</small>`;
        if(!detail)return `<div class="etd-code"><div class="etd-heading">${summary}</div></div>`;
        return `<details class="etd-code"><summary class="etd-heading">${summary}${icon('chevron-down')}</summary>
          ${candidate?proof(candidate):''}
          <div class="etd-actions">
            ${available()?`<button data-etd="retry" data-code="${esc(code)}" class="text-button">${icon('refresh-cw')}<span>仅查此课号</span></button>`:''}
            ${remove?`<button data-etd="remove" data-code="${esc(code)}" class="text-button" aria-label="移除 ${esc(code)}">${icon('minus')}移除课号</button>`:''}
          </div></details>`;
      }
      return row(config.course,'当前课号')+config.previous.map(c=>row(c,'曾用课号')).join('')+extra.map(c=>row(c,'补充课号',true)).join('');
    }
    function sourceLine(row){
      const sources=(row.sources||[]).map(s=>s.label+(s.page?' 第 '+s.page+' 页':''));
      const facts=[row.year?.replace(/^Year (\d+)$/,'$1 年级'),row.term&&(/^\d$/.test(row.term)?'第 '+row.term+' 学期':row.term),
        row.credits&&row.credits+' 学分'].filter(Boolean).join(' · ');
      return `<p><b>${esc(row.code)}</b> ${esc(row.title)}<br><small>${esc([sources[0]||'选课记录',facts].filter(Boolean).join(' · '))}</small></p>
        ${sources.length>1?`<details class="programme-sources"><summary>其他出处（${sources.length-1}）</summary><small>${esc(sources.slice(1).join('、'))}</small></details>`:''}`;
    }
    function historyRows(){
      const {config,extra}=editing,h=config.history;
      const suggestions=h?.candidates.filter(c=>!config.previous.includes(c.code)&&!extra.includes(c.code))||[];
      if(!suggestions.length)return '';
      return `<h3>可能的旧课号</h3>${suggestions.map(c=>`<div class="programme-option">
        <details><summary>${icon('chevron-right')}<strong>${esc(c.code)}</strong> ${esc(c.title)}${c.retained?' · 上次结果':''}</summary>
          ${proof(c)}</details>
        <button data-etd="accept" data-code="${esc(c.code)}" class="outline-button" aria-label="加入检索 ${esc(c.code)}">加入检索</button>
      </div>`).join('')}`;
    }
    function programmeInfo(){
      const {config,options}=editing,h=config.history;
      const canRead=canReadProgramme?.();
      if(!h&&!canRead)return '';
      const info=h?[h.programme,h.versions.join('、'),h.missing.length?'未读取 '+h.missing.join('、'):'',
        h.status==='offline'?'AI 暂不可用，仅匹配同名课程':h.status==='partial'?'已略过无法核实的 AI 建议':'',
        !h.current.title?'缺少当前课名':!h.candidates.length?'未发现旧课号':''].filter(Boolean):
        ['从 e-Bridge 读取专业和培养方案，AI 仅比对课程信息。'];
      return `${options?`<label for="programme-choice">请选择本科专业</label>
          <select id="programme-choice"><option value="">选择专业</option>${options.map(t=>`<option>${esc(t)}</option>`).join('')}</select>`:
        `<p class="school-caption" role="status">${info.map(esc).join('<br>')}</p>`}
        ${canRead?`<button data-etd="discover" class="text-button">${options?'按所选专业查找旧课号':'从培养方案查找旧课号'}</button>`:''}`;
    }
    function draftInput(){
      return $('.etd-more').open?$('#etd-code').value.trim():'';
    }
    function syncConsent(){
      const consent=$('#etd-consent');
      if(!consent)return;
      for(const button of dialog().querySelectorAll('[data-etd=search],[data-etd=retry]')){
        button.disabled=!consent.checked;
      }
    }
    function updateActions(){
      const {extra,config}=editing;
      const dirty=!!draftInput()||extra.length!==config.extra.length||extra.some(c=>!config.extra.includes(c));
      const search=$('[data-etd=search]'),save=$('[data-etd=save]');
      save.hidden=!dirty;
      if(search)search.textContent=dirty?'保存并检索':'检索真题';
      for(const label of dialog().querySelectorAll('[data-etd=retry] span'))label.textContent=dirty?'保存并仅查此课号':'仅查此课号';
      $('.etd-settings').classList.toggle('etd-changed',dirty);
    }
    function updateCodes(){
      $('.etd-list').innerHTML=codeRows();
      $('.programme-history').innerHTML=historyRows();
      updateActions();
      syncConsent();
      icons();
    }
    async function discover(button){
      const {exam_id,etag,course}=editing,n=revision();
      const choice=$('#programme-choice')?.value||'';
      if(editing.options&&!choice)throw Error('请先选择专业。');
      const label=button.textContent;
      const controls=[...dialog().querySelectorAll('[data-etd]:not(:disabled),#programme-choice,#etd-consent')];
      for(const control of controls)control.disabled=true;
      try{
        const result=await readProgramme({exam_id,etag},n,choice,msg=>{button.textContent=msg;});
        if(!live(n)||!dialog().open||context().exam_id!==exam_id)return;
        editing.options=result.options;
        if(!result.options){
          editing.etag=desk.data.data.etag=result.etag;
          editing.config=desk.data.data.etd_settings[course]=result.settings[course];
        }
        $('.programme-info').innerHTML=programmeInfo();
        updateCodes();
        ($('#programme-choice')||$('.programme-option summary')||$('[data-etd=discover]')).focus();
      }finally{
        for(const control of controls)control.disabled=false;
        button.textContent=label;
      }
    }
    function settings(note=''){
      const curr=context();
      if(!curr.config)throw Error('请先核对这门课的课程代码。');
      editing={...curr,extra:[...curr.config.extra]};
      const desktop=available();
      const footer=desktop?`<div class="etd-consent">
          <label><input type="checkbox" id="etd-consent" checked aria-label="同意 ETD 真题使用协议">同意</label>
          <button type="button" aria-expanded="false" aria-controls="etd-policy">《ETD 真题使用协议》</button>
        </div>
        <div class="etd-submit">
          <button hidden class="outline-button" data-etd="save">仅保存</button>
          <button class="primary" data-etd="search">检索真题</button>
        </div>
        <div id="etd-policy" hidden>${agreement('开始检索')}</div>`:
        '<button hidden class="primary" data-etd="save">保存</button>';
      display('查找历年真题',`<section class="etd-settings">
        ${note?`<p class="school-help" role="status">${esc(note)}</p>`:''}
        <div class="etd-list">${codeRows()}</div>
        <section class="programme-history">${historyRows()}</section>
        <details class="etd-more">
          <summary>${icon('plus')}添加课号</summary>
          <div class="etd-add"><input id="etd-code" aria-label="补充课号" autocomplete="off" spellcheck="false" placeholder="输入课号，多个用逗号分隔" maxlength="450">
          <button class="outline-button" data-etd="add">添加</button></div>
          <div class="programme-info">${programmeInfo()}</div>
        </details>
        <p class="school-caption etd-scope">保存后，下次同步也会用这些课号查找本课真题。</p>
        ${desktop?'':'<p class="school-caption">可先保存课号，再从桌面客户端检索。</p>'}
        </section>`,footer);
      $('#etd-consent')?.addEventListener('change',syncConsent);
      $('[aria-controls=etd-policy]')?.addEventListener('click',event=>{
        const policy=$('#etd-policy');
        policy.hidden=!policy.hidden;
        event.currentTarget.setAttribute('aria-expanded',String(!policy.hidden));
      });
      $('#etd-code').addEventListener('input',updateActions);
      $('.etd-more').addEventListener('toggle',event=>{
        if(event.currentTarget.isConnected)updateActions();
      });
    }
    function withCodes(candidate){
      const items=candidate?[candidate]:draftInput().toUpperCase().split(/[,，、;/；\n]+/).map(s=>s.replace(/\s+/g,'')).filter(Boolean);
      if(!items.length||items.some(c=>!/^[A-Z]{2,8}\d{2,4}(?:TC|[A-Z])?$/.test(c)))throw Error('请输入课程代码，例如 CPT107。');
      const next=[...new Set([...editing.extra,...items])].filter(c=>c!==editing.course&&!editing.config.previous.includes(c));
      if(next.length>30)throw Error('每门课最多可补充 30 个代码。');
      if(next.length===editing.extra.length)throw Error('这个代码已在检索列表中。');
      return next;
    }
    async function edit(action,code){
      const input=$('#etd-code');
      if(['add','remove','accept'].includes(action)){
        if(action==='remove')editing.extra=editing.extra.filter(c=>c!==code);
        else editing.extra=withCodes(code);
        if(action==='add')input.value='';
        if(!input.value.trim())$('.etd-more').open=false;
        updateCodes();
        const target=action==='remove'
          ?$('.programme-option:has([data-code="'+code+'"]) summary')
          :$('.etd-code:last-child summary');
        (target||$('.etd-more summary')).focus();
        return;
      }
      const n=revision(),{exam_id,etag,course}=editing;
      const consent=$('#etd-consent');
      if(action!=='save'&&!consent?.checked)return;
      const extra=draftInput()?withCodes():editing.extra;
      input.disabled=true;
      if(consent)consent.disabled=true;
      let saved;
      try{
        saved=await local('/api/schools/etd',{action:'save',exam_id,etag,extra});
      }finally{
        input.disabled=false;
        if(consent)consent.disabled=false;
      }
      if(!live(n)||!dialog().open||context().exam_id!==exam_id)return;
      editing.etag=desk.data.data.etag=saved.etag;
      editing.config=desk.data.data.etd_settings[course]=saved.settings;
      if(action==='save'){dialog().close();render();toast('已保存 '+course+' 的检索课号');return;}
      editing.extra=[...saved.settings.extra];
      input.value='';
      updateCodes();
      return searchCourse(exam_id,saved.settings,saved.etag,action==='retry'?code:undefined);
    }
    function correction(button){
      const {ref,kind}=button.dataset;
      const choices=[['past','历年真题'],['sample','老师样卷'],['lesson','仅在学习目录显示'],['auto','跟随 AI 分类']];
      display('更改资料分类',`<p class="school-caption">手动选择在下次同步后保留。原件仍在学习目录。</p>
        <div class="school-categories">${choices.map(([key,label])=>`<button data-etd="correct" data-ref="${esc(ref)}" data-kind="${key}">
          ${label}${key===kind?icon('check'):''}</button>`).join('')}</div>`);
    }
    async function classify(button){
      const n=revision(),{exam_id,etag}=context();
      const {etd:action,kind,ref}=button.dataset;
      const manual=action==='correct';
      if(!manual){
        button.textContent='正在识别…';
        $('#school-error').textContent='';
      }
      try{
        const result=await local('/api/schools/papers',{exam_id,etag,action,kind,ref},manual?15000:300000);
        if(!live(n))return;
        await refreshMaterials(n);
        if(!live(n))return;
        dialog().close();
        toast(manual?'已更新资料分类':result.reused?'目录未变化，已沿用上次分类':`已从目录识别 ${result.count} 份试卷`);
      }finally{if(!manual)button.textContent='识别试卷';}
    }
    function answers(id,chosen=0){
      const files=root.ExamRoom.R.data.materials.find(m=>m.id===id)?.answers||[];
      const file=files[chosen];
      if(!file||S.view!=='papers')return;
      display('配套答案',`<div class="paper-reference">${files.length>1?`<nav>${files.map((a,i)=>
        `<button class="quiet-action" data-etd="answers" data-id="${esc(id)}" data-index="${i}" aria-pressed="${i===chosen}">${esc(a.title)}</button>`).join('')}</nav>`:''}
        <iframe title="${esc(file.title)}" src="/api/library/${encodeURIComponent(file.id)}/preview?flow=1"></iframe></div>`);
    }
    let pending=false;
    async function handle(button){
      const {etd:action,code,id,index}=button.dataset;
      if(action==='answers')return answers(id,Number(index||0));
      if(busy())throw Error('请先完成或关闭当前的学校同步。');
      if(action==='settings')return settings();
      if(action==='discover')return discover(button);
      if(action==='category')return correction(button);
      if(action==='directory')return display('从课程目录识别试卷',
        '<p class="school-help">AI 将根据这门课的 Learning Mall 栏目、活动标题和文件名识别真题、样卷和配套答案。只发送目录，保留手动分类。</p>',
        '<button class="outline-button" data-school="close">取消</button><button class="primary" data-etd="classify">识别试卷</button>');
      if(['classify','correct'].includes(action))return classify(button);
      return edit(action,code);
    }
    document.addEventListener('click',async event=>{
      const button=event.target.closest('[data-etd]');
      if(!button||button.disabled||pending)return;
      event.preventDefault();
      if(!button.closest('.etd-settings'))button.closest('details')?.removeAttribute('open');
      pending=true;
      // Disabling the launcher before showModal() loses the keyboard return target.
      const launcher=button.dataset.etd==='settings';
      if(!launcher)button.disabled=true;
      const error=$('#school-error');
      if(error)error.textContent='';
      try{await handle(button);}
      catch(e){
        if(e.status===409)await refreshMaterials(revision()).catch(()=>{});
        if(dialog().open&&$('#school-error')){
          $('#school-error').textContent=e.message;
          $('#school-error').scrollIntoView({block:'nearest'});
        }
        else toast(e.message);
      }finally{pending=false;button.disabled=false;}
    });
    document.addEventListener('keydown',event=>{
      if(event.target.id==='etd-code'&&event.key==='Enter'&&!event.isComposing){
        event.preventDefault();$('[data-etd=add]').click();
      }
    });
    return {settings};
  }
  root.SchoolPapers={create};
})(window);
