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
    function codeRows(){
      const {config,extra}=editing;
      const row=(code,source,remove=false)=>`<div class="etd-code">
        <span>${source}</span><strong>${esc(code)}</strong><small>${esc(status(config.results[code]))}</small>
        ${available()?`<button data-etd="retry" data-code="${esc(code)}" class="icon-button" title="单独检索 ${esc(code)}" aria-label="单独检索 ${esc(code)}">${icon('refresh-cw')}</button>`:''}
        ${remove?`<button data-etd="remove" data-code="${esc(code)}" class="icon-button" title="移除 ${esc(code)}" aria-label="移除 ${esc(code)}">${icon('x')}</button>`:''}</div>`;
      return row(config.course,'当前')+config.previous.map(c=>row(c,'曾用')).join('')+extra.map(c=>row(c,'补充',true)).join('');
    }
    function sourceLine(row){
      const sources=(row.sources||[]).map(s=>s.label+(s.page?' 第 '+s.page+' 页':''));
      const facts=[row.year?.replace(/^Year (\d+)$/,'$1 年级'),row.term&&(/^\d$/.test(row.term)?'第 '+row.term+' 学期':row.term),
        row.credits&&row.credits+' 学分'].filter(Boolean).join(' · ');
      return `<p><b>${esc(row.code)}</b> ${esc(row.title)}<br><small>${esc([sources[0]||'选课记录',facts].filter(Boolean).join(' · '))}</small></p>
        ${sources.length>1?`<details class="programme-sources"><summary>其他出处（${sources.length-1}）</summary><small>${esc(sources.slice(1).join('、'))}</small></details>`:''}`;
    }
    function historyRows(){
      const {config,extra,options}=editing,h=config.history;
      const canRead=canReadProgramme?.();
      if(!h&&!canRead)return '';
      const suggestions=(h?.candidates||[]).filter(c=>!config.previous.includes(c.code));
      const message=h?[h.programme,h.versions.length+' 版',h.missing.length?'未读取 '+h.missing.join('、'):'',
        h.status==='offline'?'AI 暂不可用，本次仅匹配同名课程':h.status==='partial'?'部分 AI 建议无法核实，已略过':'',
        !h.current.title?'缺少当前课名':!suggestions.length?'未发现其他旧课号':''].filter(Boolean).join(' · '):
        '从 e-Bridge 读取专业，AI 仅比对课程信息。';
      return `<div class="programme-head"><strong>候选旧课号</strong>
        ${canRead?`<button data-etd="discover" class="text-button">${options?'按所选专业查找':h?'重新查找':'从学校查找'}</button>`:''}</div>
        ${options?`<label class="school-caption" for="programme-choice">未能唯一匹配专业，请选择</label>
          <select id="programme-choice"><option value="">选择本科专业</option>${options.map(t=>`<option>${esc(t)}</option>`).join('')}</select>`:''}
        <p class="school-caption" role="status">${esc(message)}</p>
        ${suggestions.map(c=>`<div class="programme-option">
          <details><summary><strong>${esc(c.code)}</strong> ${esc(c.title)}${c.retained?' · 上次结果':''}</summary>
            <div class="programme-proof">${sourceLine(h.current)}${sourceLine(c)}
              <p>${c.method==='ai'?'AI 建议 · ':''}${esc(c.reason)}</p></div></details>
          ${extra.includes(c.code)?'<small>已加入</small>':`<button data-etd="accept" data-code="${esc(c.code)}" class="outline-button" aria-label="加入检索 ${esc(c.code)}">加入检索</button>`}
        </div>`).join('')}`;
    }
    function updateCodes(){
      $('.etd-list').innerHTML=codeRows();
      $('.programme-history').innerHTML=historyRows();
      icons();
    }
    async function discover(button){
      const {exam_id,etag,course}=editing,n=revision();
      const choice=$('#programme-choice')?.value||'';
      if(editing.options&&!choice)throw Error('请先选择专业。');
      const label=button.textContent;
      const controls=[...dialog().querySelectorAll('[data-etd]:not(:disabled),#programme-choice')];
      for(const control of controls)control.disabled=true;
      try{
        const result=await readProgramme({exam_id,etag},n,choice,msg=>{button.textContent=msg;});
        if(!live(n)||!dialog().open||context().exam_id!==exam_id)return;
        editing.options=result.options;
        if(!result.options){
          editing.etag=desk.data.data.etag=result.etag;
          editing.config=desk.data.data.etd_settings[course]=result.settings[course];
        }
        updateCodes();
        $('#programme-choice')?.focus();
      }finally{
        for(const control of controls)control.disabled=false;
        button.textContent=label;
      }
    }
    function settings(note=''){
      const curr=context();
      if(!curr.config)throw Error('请先核对这门课的课程代码。');
      editing={...curr,extra:[...curr.config.extra]};
      display('ETD 检索设置',`<div class="etd-list">${codeRows()}</div>
        <section class="programme-history">${historyRows()}</section>
        <label class="school-caption" for="etd-code">补充检索代码</label>
        <div class="etd-add"><input id="etd-code" autocomplete="off" spellcheck="false" placeholder="例如 CPT107，多个用逗号分隔" maxlength="450">
        <button class="outline-button" data-etd="add">添加</button></div>
        <p class="school-caption">只影响 ${esc(curr.course)} 的真题检索。保存后，下次同步也会使用这些代码。</p>
        ${available()?agreement('开始检索'):'<p class="school-caption">可先保存代码，再从桌面客户端检索。</p>'}
        ${note?`<p class="school-help" role="status">${esc(note)}</p>`:''}`,
        `<button class="outline-button" data-etd="save">保存</button>${available()?'<button class="primary" data-etd="search">重新检索</button>':''}`);
    }
    function appendCodes(candidate){
      const input=$('#etd-code');
      const items=candidate?[candidate]:input.value.toUpperCase().split(/[,，、;/；\n]+/).map(s=>s.replace(/\s+/g,'')).filter(Boolean);
      if(!items.length||items.some(c=>!/^[A-Z]{2,8}\d{2,4}(?:TC|[A-Z])?$/.test(c)))throw Error('请输入课程代码，例如 CPT107。');
      const next=[...new Set([...editing.extra,...items])].filter(c=>c!==editing.course&&!editing.config.previous.includes(c));
      if(next.length>30)throw Error('每门课最多可补充 30 个代码。');
      if(next.length===editing.extra.length)throw Error('这个代码已在检索列表中。');
      editing.extra=next;
      if(!candidate){input.value='';input.focus();}
    }
    async function edit(action,code){
      if(action==='remove')editing.extra=editing.extra.filter(c=>c!==code);
      if(action==='accept')appendCodes(code);
      else if(action==='add'||action!=='remove'&&$('#etd-code').value.trim())appendCodes();
      if(['add','remove','accept'].includes(action))return updateCodes();
      const n=revision(),{exam_id,etag,extra,course}=editing;
      const saved=await local('/api/schools/etd',{action:'save',exam_id,etag,extra});
      if(!live(n))return;
      editing.etag=desk.data.data.etag=saved.etag;
      editing.config=desk.data.data.etd_settings[course]=saved.settings;
      if(action==='save'){dialog().close();render();toast('已保存 '+course+' 的检索代码');return;}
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
      button.closest('details')?.removeAttribute('open');
      pending=true;button.disabled=true;
      const error=$('#school-error');
      if(error)error.textContent='';
      try{await handle(button);}
      catch(e){
        if(e.status===409)await refreshMaterials(revision()).catch(()=>{});
        if(dialog().open&&$('#school-error'))$('#school-error').textContent=e.message;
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
