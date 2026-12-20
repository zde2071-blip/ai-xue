(function examLibrary(root){
  'use strict';
  const {R,desk,labels,formats,kind,attempts,papers,attempt,mistakes,draftFor,tag,button,summary,titleOf,
    formatDate,original,send,navigate,run,problem,register}=root.ExamRoom;
  const accept='.pdf,.docx,.pptx,.png,.jpeg,.jpg,.webp,.txt,.md';
  const exam=()=>desk.current();
  const materials=()=>R.data.materials.filter(r=>['past','mock'].includes(r.kind));
  const material=id=>materials().find(x=>x.id===id);
  const rounds=id=>attempts().filter(a=>a.paper_id===id&&a.mode!=='retry');
  const getPaper=id=>papers().find(p=>p.id===id);
  const idAttr=id=>`data-id="${esc(id)}"`;
  const selected=()=>R.category||'past';
  const source=p=>root.PaperDirectory.group(p);
  const showTitle=()=>S.view==='mistakes'?'错题复练':'答卷记录';
  function top(){
    const p=exam().progress?.practice;
    const label=p?.mode==='skip'?'无需练习':p?.mode==='done'?'已手动完成':
      p?`已复盘 ${p.done}/${p.total} ${Object.keys(p.targets||{}).length?'题':'套'}`:'';
    const actions=p?`<button class="goal-meter" data-room="goal" aria-label="${label} · 练习目标" title="${esc(root.ExamCalendar.targetLabel(p))} · 调整目标">
      ${p.mode==='skip'?label:root.ExamCalendar.meter(p.percent,'练习完成度',label)}${icon('sliders-horizontal')}</button>`:'';
    return {parts:[],actions};
  }
  function localPapers(){
    return materials().filter(m=>m.kind===(selected()==='sample'?'mock':'past')).map(row=>`<div class="paper-source">
      <button data-room="original" ${idAttr(row.id)} title="${esc(row.filename)}">${icon('file-text')}<span>${esc(row.filename)}</span></button>
      ${button('sheet','建立答题卡','','text-button',idAttr(row.id))}
      ${button('scan','识别题目','scan-text','outline-button',idAttr(row.id))}</div>`).join('');
  }
  function schoolPapers(){
    const remote=[...desk.sources('paper'),...desk.data.data.resources.filter(row=>row.kind==='catalog')];
    if(!remote.length)return '';
    return `<section class="paper-group"><header><h2>学校真题库</h2><small>ETD · 仅供个人学习</small></header>
      ${remote.map(row=>`<button class="paper-source etd-paper" data-school-read="${esc(row.id)}">
        ${icon('library')}<span>${esc(row.title)}</span><small>${esc(row.year)}</small>查看题录${icon('arrow-up-right')}</button>`).join('')}</section>`;
  }
  function onlineQuizzes(){
    const quizzes=desk.sources('quiz');
    if(!quizzes.length)return '';
    return `<section class="paper-group"><header><h2>在线练习</h2><small>Learning Mall</small></header>
      ${quizzes.map(row=>`<button class="paper-source" data-school-read="${esc(row.id)}">
        ${icon('arrow-up-right')}<span>${esc(row.title)}</span></button>`).join('')}</section>`;
  }
  function paperFiles(){
    const sample=selected()==='sample';
    modalContent(sample?'样卷原件':'历年真题',`<div class="paper-files">${localPapers()}${sample?onlineQuizzes():schoolPapers()}</div>`);
  }
  function historyRow(a){
    return `<button class="paper-history-row" data-room="attempt" ${idAttr(a.id)}>
      ${icon(a.reviewed_at?'file-check-2':'file-clock')}
      <span><strong>${esc(a.paper_title)}</strong><small>${esc(titleOf(a))} · ${formatDate(a.submitted_at)}${a.expired?' · 到时交卷':''} · ${a.reviewed_at?'已复盘':'待复盘'}</small></span>
      <span class="history-grade">${summary(a)}</span>${icon('chevron-right')}</button>`;
  }
  function mistakeRow(row){
    const q=attempt(row.last).questions.find(x=>x.id===row.id);
    return `<button class="mistake-row" data-room="mistake" ${idAttr(row.id)}>
      <span class="question-number">Q${row.number}</span>
      <span class="paper-title"><strong class="question-excerpt markdown">${md(q.prompt)}</strong>
        <small>${esc(row.title)}${row.redos?' · 已重做 '+row.redos+' 次':''}</small></span>
      ${tag(row.status)}${icon('chevron-right')}</button>`;
  }
  function list(){
    const review=S.view==='mistakes';
    const items=review?mistakes():[...attempts()].reverse();
    return `<main class="paper-listing"><div class="paper-list-inner">
      <header><h1>${showTitle()}</h1></header>
      ${review&&items.length?`<div class="toggle-group" aria-label="复盘状态">${[['all','全部'],['due','待练习'],['repeat','反复做错'],['doubt','存疑'],['translate','翻译过'],['done','独立做对']].map(([value,label])=>
        button('filter',label,'','',`data-value="${value}" aria-pressed="${value==='all'}"`)).join('')}</div>`:''}
      <div id="record-list">${items.map(review?mistakeRow:historyRow).join('')||`<p class="paper-note">${review?'错题、存疑和待自评的题目会出现在这里。':'尚无交卷记录。'}${R.data.drafts.length?'同一试卷的历史和答案会在交卷后重新显示。':''}</p>`}</div></div></main>`;
  }
  function goal(){
    const p=exam().progress.practice;
    modalContent('练习目标',form('setGoal',`
      <label class="field"><span>计算方式</span>
       <select name="mode">${[['auto','自动计算'],['done','已完成练习'],['skip','无需练习，只算知识']].map(([v,t])=>`<option value="${v}" ${p.mode===v?'selected':''}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>目标题量</span>
        <input name="target" value="${esc(exam().practice_target)}" maxlength="300" placeholder="留空按考试题量，如 15 道选择 + 1 篇作文"></label>`,'保存'));
    const f=$('[data-room-form=setGoal]',modal),els=f.elements;
    const sync=()=>{els.target.closest('label').hidden=els.mode.value!=='auto';};
    els.mode.onchange=sync;sync();
  }
  async function setGoal(_,data){
    const id=exam().id;
    const result=await api('/api/exams',{id,etag:desk.data.data.etag,practice_mode:data.get('mode'),fields:{practice_target:data.get('target')}});
    desk.data.data=result;modal.close();render();
  }
  function markup(){
    if(S.view==='papers')return root.PaperDirectory.markup();
    return root.PaperDirectory.directory()+list();
  }
  function form(name,body,submit){
    return `<form data-room-form="${name}" data-desktop-form><div class="room-form-fields">${body}</div><div class="error-message" role="alert"></div>
      <div class="modal-actions"><button type="button" data-action="close-modal" class="outline-button">取消</button>
      <button class="primary" type="submit">${submit}</button></div></form>`;
  }
  function start(btn){
    const p=getPaper(btn.dataset.id);
    const duration=exam().duration||'';
    const parsed=duration.match(/(\d+(?:\.\d+)?)\s*(小时|h(?:our|r)?s?|分钟|min(?:ute)?s?)/ig);
    const minutes=parsed?.reduce((n,str)=>n+parseFloat(str)*(/小时|h/i.test(str)?60:1),0)||Number(duration)||120;
    const modeOptions=[['full','整套练习'],['pick','按题练习']];
    const groups=[...new Set(p.questions.map(q=>q.section).filter(Boolean))];
    const topics=[...new Set(p.questions.map(q=>q.topic).filter(Boolean))];
    const kinds=[...new Set(p.questions.map(kind))];
    const rowFor=q=>R.data.review.find(r=>r.id===q.id);
    const presets=new Map();
    const add=(label,fn,mode)=>{
      const list=p.questions.filter(fn).map(q=>q.id);
      if(!list.length)return;
      const key=mode||'set'+presets.size;presets.set(key,list);
      modeOptions.push([key,label+' · '+list.length+' 题']);
    };
    for(const [mode,name] of [['wrong','做错过的题'],['repeat','错了至少两次'],['doubt','存疑题'],['translate','翻译过的题']]){
      add(name,q=>root.PaperDirectory.marked(q,mode),mode);
    }
    if(rounds(p.id).length)add('未作答的题',q=>!rowFor(q)||!rowFor(q).attempts.some(a=>{
      const record=attempt(a.id),old=record?.questions.find(x=>x.id===q.id);
      return root.ExamPreparation.questionState(old?.response)||record?.review?.[q.id]?.images?.length;
    }));
    groups.forEach(name=>add('部分 · '+name,q=>q.section===name));
    if(kinds.length>1)kinds.forEach(name=>add(name,q=>kind(q)===name));
    topics.forEach(name=>add('考点 · '+name,q=>q.topic===name));
    modalContent('开始练习',form('begin',
      `<input type="hidden" name="paper" value="${esc(p.id)}">
        <p class="paper-name">${esc(p.title)} · ${p.questions.length} 题</p>
        <label class="field"><span>练习范围</span><select name="mode">${modeOptions.map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
        <div class="choose-questions" hidden>${p.questions.map((q,i)=>`<label><input type="checkbox" name="qid" value="${esc(q.id)}"><b>Q${i+1}</b>${esc(kind(q))} ${esc(q.topic||'')}</label>`).join('')}</div>
        <label class="paper-ack"><input type="checkbox" name="timed" ${btn.dataset.mode==='timed'?'checked':''}>限时作答</label>
        <label class="field"><span>限时（分钟）</span><input type="number" name="minutes" min="1" max="600" required value="${Math.max(1,Math.min(600,Math.round(minutes)))}"></label>
        <p class="modal-description">交卷后显示答案与解析；计时练习退出后不暂停。</p>`,'开始作答'));
    const f=$('[data-room-form=begin]'),els=f.elements;
    function timing(){els.minutes.disabled=!els.timed.checked;els.minutes.closest('label').hidden=els.minutes.disabled;}
    els.timed.onchange=timing;timing();
    els.mode.onchange=()=>{
      const key=els.mode.value;
      $('.choose-questions',f).hidden=key==='full';
      $$('input[name=qid]',f).forEach(input=>input.checked=presets.get(key)?.includes(input.value)||false);
      if(key!=='full'){els.timed.checked=false;timing();}
    };
    if(btn.dataset.mode&&btn.dataset.mode!=='timed'){
      els.mode.value=btn.dataset.mode;els.mode.onchange();
    }
  }
  async function begin(_,data){
    const p=getPaper(data.get('paper'));
    const subset=data.get('mode')!=='full',ids=data.getAll('qid');
    if(subset&&!ids.length)throw new Error('请选择至少一道题。');
    await send('start',{paper_id:p.id,paper_version:p.version,untimed:!data.has('timed'),minutes:Number(data.get('minutes')),...(subset?{question_ids:ids}:{})});
    modal.close();navigate('mock',draftFor(p.id).id);
  }
  function builder(extracting){
    const progress=exam().progress;
    const samples=papers().filter(p=>['past','sample'].includes(source(p))&&!p.sheet&&!draftFor(p.id));
    const activeFiles=new Set(R.data.drafts.map(d=>d.paper?.material_id).filter(Boolean));
    const originals=materials().filter(m=>!activeFiles.has(m.id));
    const classroom=papers().filter(p=>source(p)==='classroom'&&!p.sheet&&!draftFor(p.id));
    const chosen=progress.lessons.filter(l=>!l.remote&&(extracting?l.source:l.note||l.source));
    const selectable=chosen.map(l=>{
      const entry=l.source?S.resources.find(r=>r.id===l.source&&r.available!==false):null;
      const id=extracting?entry?.id:l.note||entry?.id;
      if(!id)return '';
      return `<label><input type="checkbox" value="${esc(id)}" name="material" ${extracting||!l.note?'data-original':''}><span>${esc(l.title)}</span><small>${extracting||!l.note?'课件':'笔记'}</small></label>`;
    }).join('');
    const labels={choice:'选择题',essay:'作文',written:'书面作答',blank:'填空题',code:'编程题',any:'其他题目'};
    const target=Object.entries(progress.practice.targets);
    const scope=[exam().scope,exam().question_types,exam().instructions].filter(Boolean).join(' · ');
    const setRow=(name,id,title,meta)=>`<label><input type="checkbox" name="${name}" value="${esc(id)}"><span>${esc(title)}</span><small>${meta}</small></label>`;
    const choices=(name,items)=>items.map(p=>setRow(name,p.id,root.PaperDirectory.title(p),p.questions.length+' 题')).join('');
    const references=choices('sample',samples)+originals.map(m=>setRow('sample-file',m.id,m.filename,'原卷')).join('');
    const group=(key,name,list,open=false)=>list?`<details class="basis-group" data-options="${key}" ${open?'open':''}>
      <summary>${icon('chevron-right')}${name}<small></small></summary><div class="choose-questions">${list}</div></details>`:'';
    const scopePicker=target.length?`<label class="field"><span>练习范围</span><select name="section"><option value="">整卷 · ${progress.practice.total} 题</option>
      ${target.map(([k,v])=>`<option value="${k}">${labels[k]} · ${v} 题</option>`).join('')}</select></label>`:
      '<label class="field"><span>每套题量</span><input name="count" type="number" min="1" max="150" value="10" required></label>';
    modalContent(extracting?'课堂习题组卷':'AI 生成新卷',form('compose',
      `<input type="hidden" name="action" value="${extracting?'classroom':'simulate'}">
       ${scope?`<p class="compose-scope">${esc(scope)}</p>`:''}
       ${extracting?`${group('material','选择课件',selectable,true)}
       ${!selectable?'<p class="paper-note">请先在「学习」中添加含有原题的课件。</p>':''}
       <label class="field"><span>组卷方式</span><select name="split"><option value="one">合成一套</option><option value="each">每份课件各一套</option></select></label>`:
       `${group('reference','参考试卷',references,true)}
        ${group('material','课程资料',selectable,!references)}
        ${group('classroom','混入课堂原题',choices('classroom',classroom))}
        <div class="compose-setup">${scopePicker}
        <div class="paper-quantity">套数<span>${button('lessSets','','minus','icon-button','aria-label="减少一套"')}<input type="number" name="quantity" value="1" min="1" max="10" required aria-label="生成套数">${button('moreSets','','plus','icon-button','aria-label="增加一套"')}</span></div></div>
        <details class="basis-group"><summary>${icon('chevron-right')}补充要求</summary>
          <textarea name="focus" aria-label="补充要求" maxlength="1500" rows="2" placeholder="选填，如保留英文题干、侧重某章节"></textarea></details>`}
       <p class="paper-note compose-notice"></p>`,extracting?'组卷':'生成练习'));
    const formNode=$('[data-room-form=compose]',modal);
    function update(){
      const checked=sel=>formNode.querySelectorAll(sel+':checked').length;
      for(const section of formNode.querySelectorAll('details[data-options]')){
        const n=section.querySelectorAll('input:checked').length;
        $('summary small',section).textContent=n?'已选 '+n:'';
      }
      const use=checked('[name=sample]')||checked('[name=sample-file]');
      const count=extracting?(formNode.elements.split.value==='each'?checked('[name=material]'):1):Number(formNode.elements.quantity.value)||1;
      const submit=$('button[type=submit]',formNode);
      submit.disabled=extracting&&!checked('[name=material]');
      submit.textContent=extracting?(count>1?`组 ${count} 套`:'组卷'):`生成 ${count} 套${use?'仿真卷':'练习'}`;
      if(!extracting){
        $('[data-room=lessSets]',formNode).disabled=count<=1;
        $('[data-room=moreSets]',formNode).disabled=count>=10;
      }
      const file=checked('[name=sample-file]')||formNode.querySelector('[name=material][data-original]:checked');
      $('.compose-notice',formNode).textContent=file?(extracting?'将发送所选课件原件，仅提取原题。':'将发送所选原件全文，请确认有权使用。'):'';
    }
    formNode.addEventListener('input',update);update();
    root.DesktopSettings.requireAI(formNode);
  }
  async function compose(form,data){
    const button=$('button[type=submit]',form),title=button.textContent;
    const params={exam_etag:desk.data.data.etag,material_ids:data.getAll('material'),sample_ids:data.getAll('sample'),sample_files:data.getAll('sample-file'),classroom_ids:data.getAll('classroom'),
      count:Number(data.get('count')),mode:data.has('classroom')?'mix':'fresh',section:data.get('section')||'',focus:data.get('focus')||''};
    const extracting=data.get('action')==='classroom';
    if(extracting&&!params.material_ids.length)throw new Error('请选择含有习题的课件。');
    const jobs=extracting?(data.get('split')==='each'?params.material_ids.map(id=>[id]):[params.material_ids]):
      Array.from({length:Math.min(10,Number(data.get('quantity'))||1)},()=>params.material_ids);
    const ids=[];modal.dataset.working='1';
    const fields=$('.room-form-fields',form);
    fields.inert=true;
    const closeButtons=$$('button[data-action="close-modal"]',modal);
    closeButtons.forEach(b=>b.disabled=true);
    try{
      for(const [i,materials] of jobs.entries()){
        button.textContent=`正在组卷 ${i+1} / ${jobs.length}…`;
        const result=await send(data.get('action'),{...params,material_ids:materials,add_to_shelf:true,
          numbered:!extracting,batch_index:i+1,batch_size:jobs.length,previous_ids:ids});
        ids.push(result.created);
      }
      modal.close();navigate('papers',ids[0]);
    }catch(e){
      if(!ids.length)throw e;
      modal.close();navigate('papers',ids[0]);
      toast(`已完成 ${ids.length} 套。${e.message}`);
    }finally{
      delete modal.dataset.working;button.textContent=title;fields.inert=false;
      closeButtons.forEach(b=>b.disabled=false);
    }
  }
  function quantity(delta){
    const input=$('[name=quantity]',modal);
    input.value=String(Math.min(10,Math.max(1,Number(input.value)+delta)));
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  async function upload(files){
    if(!files.length||S.view!=='papers'||R.busy)return;
    if(files.length>15||files.reduce((n,f)=>n+f.size,0)>15*1024*1024)throw new Error('每次最多 15 份原卷，合计不超过 15 MB。');
    if(files.some(f=>!f.size||!accept.split(',').some(ext=>f.name.toLowerCase().endsWith(ext))))throw new Error('请选择 PDF、图片、PPTX、DOCX、Markdown 或 TXT 原卷。');
    await run(async()=>{
      const attachments=await Promise.all(files.map(async f=>({filename:f.name,file:await readUpload(f)})));
      await send('upload',{attachments,category:selected()});root.PaperDirectory.close();paperFiles();
    });
  }
  function choose(){
    const input=document.createElement('input');
    input.type='file';input.multiple=true;input.accept=accept;
    input.onchange=()=>upload([...input.files]).catch(problem);input.click();
  }
  function scan(btn){
    const row=material(btn.dataset.id);
    modalContent('识别原卷题目',form('extract',`<input type="hidden" name="id" value="${row.id}">
        <p class="paper-name">${esc(row.filename)}</p>
        <p class="modal-description">将原卷发给本机 AI 识别题目，请确认有权使用；无标准答案的题目交卷后自评。</p>`,'确认识别'));
    root.DesktopSettings.requireAI($('[data-room-form=extract]',modal));
  }
  async function extract(form,data){
    const button=$('button[type=submit]',form);
    button.textContent='正在识别…';
    try{
      const id=data.get('id');
      const result=await send('scan',{material_id:id,add_to_shelf:true});
      if(form.isConnected)modal.close();
      navigate('papers',result.created);
      if(result.scanned_ids?.length>1)toast(`已识别 ${result.scanned_ids.length} 套试卷`);
    }finally{button.textContent='确认识别';}
  }
  function sheet(btn){
    const m=material(btn.dataset.id);
    const targets=Object.entries(exam().progress?.practice?.targets||{});
    const prefill=targets.length&&targets.reduce((n,[,count])=>n+count,0)<=150;
    modalContent('建立原卷答题卡',form('createSheet',`<input type="hidden" name="id" value="${m.id}">
      <p class="modal-description">对照原卷分题作答，原卷不上传 AI。</p>
      <label class="field"><span>试卷名称</span><input name="title" value="${esc(m.filename.replace(/\.\w+$/,''))}" maxlength="160" required></label>
      <div class="sheet-head"><strong>按原卷顺序设置</strong><span id="sheet-total" aria-live="polite"></span></div>
      ${prefill?'<p class="paper-note">已按本场题量预填，请核对顺序与选项数。</p>':''}
      <div id="sheet-parts"></div>
      ${button('addPart','添加一部分','plus','text-button')}
      <label class="paper-ack"><input type="checkbox" required>已确认这份原卷没有附带答案或解析</label>`,'建立答题卡'));
    if(prefill)for(const [key,count] of targets)part(({choice:'single',any:'written'})[key]||key,count);
    else part('written',10);
  }
  function part(kind='written',size=1){
    const list=$('#sheet-parts');
    if(list.children.length>=150)throw new Error('答题卡最多 150 题。');
    const types=Object.entries({...labels,...formats}).filter(([key])=>key!=='text');
    list.insertAdjacentHTML('beforeend',`<fieldset class="sheet-part"><legend class="sr-only">答题卡分段</legend>
      <strong></strong>
      <label><select name="type" aria-label="作答方式">${types.map(([key,label])=>`<option value="${key}" ${kind===key?'selected':''}>${label}</option>`).join('')}</select></label>
      <label><input name="count" aria-label="题目数量" type="number" value="${size}" min="1" max="150" required> 题</label>
      <label class="sheet-option-count"><input name="choices" aria-label="每题选项数" type="number" value="4" min="2" max="12" required> 选项</label>
      ${button('removePart','移除此部分','x','icon-button')}</fieldset>`);
    const field=list.lastElementChild;
    field.oninput=field.onchange=updateSheet;
    updateSheet();icons();
  }
  function updateSheet(){
    let total=0;
    $$('#sheet-parts fieldset').forEach((row,i,all)=>{
      const els=row.elements;
      const size=Number(els.count.value);
      $('strong',row).textContent=size>0?'Q'+(total+1)+(size===1?'':'–'+(total+size)):'—';
      $('.sheet-option-count',row).hidden=els.choices.disabled=!['single','multiple'].includes(els.type.value);
      $('[data-room=removePart]',row).disabled=all.length===1;
      total+=size;
    });
    $('#sheet-total').textContent='共 '+total+' 题';
  }
  async function createSheet(form,data){
    const sections=$$('.sheet-part',form).map(row=>{
      const fields=row.elements;
      return {type:fields.type.value,count:Number(fields.count.value),...(fields.choices.disabled?{}:{choices:Number(fields.choices.value)})};
    });
    const sheet=sections.reduce((total,group)=>total+group.count,0);
    if(sheet<1||sheet>150)throw new Error('答题卡合计应为 1 至 150 题。');
    const result=await send('paper',{add_to_shelf:true,as_new:true,material_id:data.get('id'),paper:{sheet,sections,title:data.get('title')}});
    modal.close();navigate('papers',result.created);
  }
  function manual(){
    modalContent('手动录题',form('transcribe',
      `<label class="field"><span>题目来源</span><select name="category"><option value="past">历年真题</option><option value="sample" ${selected()==='sample'?'selected':''}>老师样卷</option><option value="classroom" ${selected()==='classroom'?'selected':''}>课堂习题</option></select></label>
      <label class="field"><span>试卷名称</span><input name="title" placeholder="如 2025 Final" maxlength="160" required></label>
      <label class="paper-ack" hidden><input type="checkbox" name="update">更新原同名卷，已交答卷和草稿保留原版</label>
      <div id="transcript"></div>${button('plusQuestion','添加题目','plus','text-button')}`,'保存试卷'));
    const fields=$('[data-room-form=transcribe]',modal).elements;
    const checkTitle=()=>{
      const target=fields.title.value.trim().toLocaleLowerCase();
      const matches=papers().filter(p=>p.origin==='manual'&&p.category===fields.category.value&&p.title.toLocaleLowerCase()===target);
      fields.update.checked=false;
      fields.update.closest('label').hidden=matches.length!==1;
    };
    fields.title.oninput=fields.category.onchange=checkTitle;
    plusQuestion();
  }
  function plusQuestion(){
    const list=$('#transcript');
    if(list.children.length>=150)throw new Error('每份试卷最多 150 题。');
    list.insertAdjacentHTML('beforeend',`<fieldset><header><strong></strong>
      <select aria-label="题型" name="kind">${Object.entries({...labels,...formats}).filter(([key])=>key!=='text').map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select>
      ${button('removeQuestion','移除','','text-button')}</header>
      <label class="field"><span>题干</span><textarea name="prompt" maxlength="12000" rows="2" required></textarea></label>
      <details class="question-meta"><summary>部分、考点与共享材料</summary>
        <div class="form-grid two"><label class="field"><span>部分</span><input name="section" maxlength="200" placeholder="Section A"></label>
          <label class="field"><span>考点</span><input name="topic" maxlength="150"></label></div>
        <label class="field"><span>案例或背景材料</span><textarea name="context" rows="2" maxlength="12000"></textarea></label>
        <label class="field"><span>答题框架（可选）</span><textarea name="template" rows="2" maxlength="4000"></textarea></label></details>
      <label class="field options"><span>选项 · 每行一项</span><textarea name="options" rows="3" placeholder="按顺序填写，无需输入 A、B、C"></textarea></label>
      <label class="field reference"><span>参考答案 · 选项字母，可留空</span><input name="answer" maxlength="1000" placeholder="A"></label>
      <label class="field"><span>解析或评分要点</span><textarea name="explanation" rows="2" maxlength="4000" placeholder="交卷后显示，可留空"></textarea></label>
      </fieldset>`);
    renumber();$('textarea',list.lastElementChild).focus();
  }
  function renumber(){
    $$('#transcript fieldset').forEach((row,i,all)=>{
      $('strong',row).textContent=`第 ${i+1} 题`;$('[data-room=removeQuestion]',row).hidden=all.length===1;
    });
  }
  document.addEventListener('change',e=>{
    if(!e.target.matches('#transcript select'))return;
    const row=e.target.closest('fieldset'),kind=e.target.value;
    $('.options',row).hidden=!['single','multiple'].includes(kind);
    $('.reference',row).hidden=!['single','multiple','blank'].includes(kind);
    $('.reference span',row).textContent=kind==='blank'?'参考答案 · 多个可接受答案用 | 分隔':'参考答案 · 选项字母，可留空';
    row.elements.answer.placeholder=kind==='multiple'?'如 A,C':kind==='blank'?'选填':'A';
    row.elements.answer.value='';
  });
  async function transcribe(form,data){
    const questions=$$('fieldset',form).map((row,index)=>{
      const fields=row.elements,type=fields.kind.value;
      const options=['single','multiple'].includes(type)?fields.options.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):[];
      const value=fields.answer.value.trim();
      if(['single','multiple'].includes(type)&&(options.length<2||options.length>12||options.some(opt=>opt.length>3000)))throw new Error(`请检查第 ${index+1} 题的选项，需 2 至 12 项。`);
      const answer=type==='written'?[]:type==='blank'?value.split('|').map(v=>v.trim()).filter(Boolean):
        [...value.toUpperCase().replace(/[\s,，、]/g,'')].map(letter=>letter.charCodeAt(0)-65);
      return {type,prompt:fields.prompt.value,options,answer,explanation:fields.explanation.value,
        topic:fields.topic.value,context:fields.context.value,section:fields.section.value,template:fields.template.value};
    });
    const result=await send('paper',{add_to_shelf:true,as_new:!data.has('update'),paper:{category:data.get('category'),title:data.get('title'),questions}});
    modal.close();navigate('papers',result.created);
  }
  for(const type of ['dragover','dragleave','drop'])document.addEventListener(type,e=>{
    const host=e.target.closest('[data-paper-drop]');if(!host)return;
    if(type==='dragleave'){host.classList.remove('is-dragging');return;}
    if(!e.dataTransfer?.types?.includes('Files'))return;
    e.preventDefault();host.classList.toggle('is-dragging',type==='dragover');
    if(type==='drop')upload([...e.dataTransfer.files]).catch(problem);
  });
  register('library',{top,markup},{
    start,begin,manual,scan,sheet,plusQuestion,transcribe,createSheet,extract,upload:choose,
    addPart:()=>part(),removePart:btn=>{btn.closest('.sheet-part').remove();updateSheet();},
    goal,setGoal,generate:()=>builder(false),classroom:()=>builder(true),compose,
    memo:btn=>desk.go('memo',exam().id,[btn.dataset.id]),
    paperFiles,lessSets:()=>quantity(-1),moreSets:()=>quantity(1),
    original:btn=>modalContent(material(btn.dataset.id).filename,`<div class="paper-original">${original(btn.dataset.id)}</div>`),
    removeQuestion:btn=>{btn.closest('fieldset').remove();renumber();},
    resume:btn=>desk.go('mock',desk.data.examId,[btn.dataset.id]),
    attempt:btn=>root.ExamRoom.openReview(btn.dataset.id),
    mistake:btn=>{
      const row=R.data.review.find(r=>r.id===btn.dataset.id);
      if(row)return root.ExamRoom.openReview(row.last,row.id);
    },
    filter:btn=>{
      const key=btn.dataset.value;
      $$('[data-room=filter]').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
      $('#record-list').innerHTML=mistakes().filter(r=>key==='all'||(key==='repeat'?r.wrong_count>=2:key==='doubt'?r.doubtful:key==='translate'?r.translated:(r.status==='independent')===(key==='done'))).map(mistakeRow).join('')||'<p class="paper-note">当前没有符合条件的题目。</p>';icons();StudyMarkdown.mount($('#record-list'));
    }
  });
})(window);
