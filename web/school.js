(function schools(root){
  'use strict';
  const desk=root.StudyDesktop;
  const sites={exams:'考试查询',courses:'教学平台',papers:'往年真题'};
  const steps={ebridge:'e-Bridge · 考试时间表',lm:'Learning Mall · 课件与老师通知',etd:'ETD · Past Exam Papers',asset:'Learning Mall · 课件原件'};
  const siteNames={ebridge:'e-Bridge',lm:'Learning Mall',etd:'ETD'};
  const statuses={ebridge:'读取考试',lm:'读取课程',etd:'查询真题',asset:'读取课程手册'};
  const list=value=>Array.isArray(value)?value:[];
  const siteIssue=(step,reason)=>siteNames[step]+' '+({
    session:'需重新登录',timeout:'读取超时',cancelled:'已跳过',network:'页面无法加载，请检查网络',
    blocked:'跳转超出学校入口',loop:'页面重复跳转',reader:'学校页面读取失败',window:'读取窗口已中断',
    'bridge-extras':'选课清单或手册读取失败','no-exam':'未找到考试表','no-catalog':'未找到真题库入口',
    'no-search':'未找到真题检索控件','no-courses':'没有可用于检索的课程代码',
    policy:'使用协议待确认',incomplete:'未能确认全部结果','not-run':'尚未检索',
    unavailable:step==='ebridge'?'未找到考试表':'资料页不可用'
  }[reason]||'资料页不可用');
  const labels={handbook:'课程手册',exam:'新增考试',arrangements:'考核安排',field:'考试信息',notice:'老师通知',material:'课件',quiz:'在线练习',paper:'往年真题',catalog:'真题库入口'};
  const dialog=()=>document.getElementById('school-dialog');
  const panel=()=>document.getElementById('school-settings');
  const xjtlu='03zmrmn05';
  const canonical=id=>id==='xjtlu'?xjtlu:id;
  const requests=new Set();
  let selected=null,remember=true,preview=null,revision=0,searchTimer,checking=false;
  let syncView=null,syncResult=null;
  const sample=()=>root.navigator?.userAgent?.includes('AiXueSample/');
  const native=()=>root.webkit?.messageHandlers?.studySchool||root.chrome?.webview;
  const selection=()=>{
    const data=desk.data.data;
    if(data.preferred_school)return canonical(data.preferred_school);
    try{return canonical(localStorage.getItem('desk-school')||data.school||'');}catch{return canonical(data.school||'');}
  };
  const schoolName=()=>selection()===xjtlu?'西浦':desk.data.data.school_name||selected?.school?.name||'';
  const aliases=value=>(Array.isArray(value)?value:String(value||'').split(/[,;/，；\n]/))
    .map(code=>String(code??'').trim().toUpperCase().replace(/\s+/g,'')).filter(code=>/^[A-Z]{2,8}\d{2,4}(?:TC|[A-Z])?$/.test(code));
  let checkingProgramme=false;
  async function readProgramme(state,n,programmeChoice='',progress=()=>{}){
    if(!bridge.available()||sample())throw Error('请在桌面客户端查找曾用课号。');
    if(navigator.onLine===false)throw Error('当前离线，请联网后重试。');
    const background=!!state.stage;
    let result;
    checkingProgramme=true;
    try{
      progress('正在读取专业和历年培养方案…');
      result=await bridge.invoke('programme',{background,programmeChoice});
    }finally{checkingProgramme=false;}
    if(!live(n))return;
    if(result.errors?.ebridge)throw Error(siteIssue('ebridge',result.errors.ebridge));
    const plan=result.snapshot?.ebridge;
    if(plan?.status==='choose'&&plan.options?.length)return {options:plan.options};
    if(plan?.status!=='ok')throw Error(({
      'no-directory':'未找到本科专业目录，请核对 e-Bridge 的 Programme and Module。',
      'no-versions':'未找到该专业的历年培养方案。',unreadable:'培养方案暂时无法读取，请稍后重试。'
    })[plan?.status]||'没有读到专业信息，请重新连接学校。');
    progress(`正在比对 ${plan.versions.length} 版培养方案…`);
    return local('/api/schools/programme',{...state,plan},300000);
  }
  function paperCodes(selected,matches,rows){
    const courses=Object.keys(selected),codes=new Set(courses);
    const history=[...desk.data.data.exams,...list(desk.data.data.resources).filter(r=>r.kind==='handbook')];
    for(const course of courses){
      const lm=rows.find(row=>String(row.id)===String(selected[course]));
      const sources=[...history.filter(r=>courseCode({shortname:r.course})===course),...list(lm?.handbooks)];
      const settings=desk.data.data.etd_settings?.[course];
      for(const code of [...aliases(matches.previous_codes?.[course]),...sources.flatMap(r=>aliases(r.previous_codes)),
        ...aliases(settings?.previous),...aliases(settings?.extra)])codes.add(code);
    }
    return [...codes];
  }
  async function lookupPapers(snapshot,codes,issues,n){
    const etd={papers:[],lookups:Object.fromEntries(codes.map(code=>[code,'not-run']))};
    for(let i=0;i<codes.length;i+=8){
      const batch=codes.slice(i,i+8);
      updateSync('在 ETD 查询历年真题',batch.join(' · '),'查询真题…');
      try{
        const result=await bridge.invoke('etd',{courses:batch,background:i>0,
          ...(syncView.agreeEtd&&i===0?{agreeEtd:true}:{})});
        if(!live(n))return;
        const part=result.snapshot?.etd,problem=result.errors?.etd;
        if(part?.catalog)etd.catalog=part.catalog;
        etd.papers.push(...list(part?.papers));
        for(const code of batch)etd.lookups[code]=part?.lookups?.[code]||problem||
          (part?.catalog&&!part.partial&&!part.lookups?'done':'incomplete');
        if(problem||!part?.catalog||part.partial||batch.some(c=>etd.lookups[c]!=='done')){
          etd.partial=true;
          issues.push(siteIssue('etd',problem||'incomplete')+' · '+batch.join('、'));
          if(['session','policy','cancelled','no-search','no-catalog'].includes(problem))break;
        }
      }catch(e){
        if(!live(n))return;
        etd.partial=true;
        for(const code of batch)etd.lookups[code]=e.reason||(e.cancelled?'cancelled':'window');
        issues.push('ETD · '+e.message);
        if(e.cancelled||e.reason==='session')break;
      }
    }
    snapshot.etd=etd;
  }
  const bridge=root.SchoolBridge.create({
    transport:native,
    courses:()=>[],
    progress:(step,phase,event)=>{
      if(checkingProgramme)return;
      if(step==='asset'&&syncView?.savingOriginals)return;
      const names={loading:'正在加载',login:'等待登录',reading:'正在读取',assist:'请在学校窗口打开对应页面'};
      const policy=step==='etd'&&phase==='assist'&&event?.reason==='policy';
      const stage=policy?'请核对 ETD 真题使用协议':names[phase]+' · '+(steps[step]||'学校窗口');
      let hint=phase==='assist'?'打开对应页面后会自动继续，关闭学校窗口可跳过。':phase==='login'?'请在学校窗口完成身份验证，成功后会自动继续。':
        phase==='reading'?'正在核对学校资料。确认差异后才会合入。':'正在沿用学校会话，无需手动跳转。';
      if(step==='lm'&&phase==='reading'&&Number.isInteger(event?.completed)&&Number.isInteger(event?.total))
        hint=`已读完 ${event.completed} / ${event.total} 门课，正在汇总课件与通知。`;
      if(policy)hint='请在学校窗口阅读条款，确认后自动继续。';
      const short=policy?'核对真题使用协议':phase==='assist'?'需要核对学校入口':phase==='login'?'等待登录':statuses[step]||'连接学校';
      if(syncView)updateSync(stage,hint,short+'…');
      else updateWorking(stage,hint);
    }
  });
  root.chrome?.webview?.addEventListener?.('message',event=>bridge.receive(event.data));
  const live=n=>n===revision;
  function invalidate(){
    revision++;clearTimeout(searchTimer);
    for(const controller of requests)controller.abort();
    bridge.cancel();
    return revision;
  }
  async function local(path,data,timeout=15000){
    const controller=new AbortController();
    requests.add(controller);
    const timer=setTimeout(()=>controller.abort(),timeout);
    try{return await api(path,data,controller.signal);}
    catch(e){
      if(controller.signal.aborted)throw Error('本机服务响应超时，请重试或重新打开 AI 学。');
      throw e;
    }finally{clearTimeout(timer);requests.delete(controller);}
  }
  function display(title,body,footer=''){
    const el=dialog();
    el.innerHTML=`<div class="modal-head"><h2 id="school-heading">${esc(title)}</h2>
      <button class="icon-button" data-school="close" aria-label="关闭">${icon('x')}</button></div>
      <div class="modal-body">${body}<div id="school-error" class="error-message" role="alert"></div></div>
      ${footer?`<footer class="school-footer">${footer}</footer>`:''}`;
    if(!el.open)el.showModal();
    icons();
  }
  function updateWorking(stage,hint){
    if(!dialog().open)return;
    const title=$('#sync-step'),node=$('#sync-hint');
    if(title)title.textContent=stage;
    if(node)node.textContent=hint;
  }
  function updateSync(stage,hint,short){
    Object.assign(syncView,{stage,hint,short});
    updateWorking(stage,hint);
    const line=$('#school-progress');
    if(line)line.textContent=stage;
    desk.updateStatus?.();
  }
  function working(title,stage){
    if(syncView){
      syncView.title=title;
      updateSync(stage,'正在检查学校会话。学校要求验证时会打开登录窗口。',stage);
      if(dialog().open)showWorking();
      return;
    }
    showWorking({title,stage,hint:'正在检查学校会话。学校要求验证时会打开登录窗口。'});
  }
  function showWorking({title,stage,hint}=syncView){
    display(title,`<div class="school-working" role="status" aria-live="polite">${icon('loader-circle')}<strong id="sync-step">${esc(stage)}</strong></div>
      <p class="school-help" id="sync-hint">${esc(hint)}</p>`,
      (syncView?'<button class="outline-button" data-school="cancel-sync">取消同步</button><button class="primary" data-school="close">后台同步</button>':
        '<button class="outline-button" data-school="close">取消</button>'));
  }
  function browserHelp(){
    display('从学校同步','<p class="school-help">学校登录需要 AI 学桌面客户端。普通浏览器可以手动添加考试。</p>',
      '<button class="text-button" data-school="manage">学校设置</button><button class="outline-button" data-school="close">关闭</button><button class="primary" data-school="manual">添加考试</button>');
  }
  function failure(message,retry='retry'){
    const action=retry==='retry'?'重新检查':'重试';
    display('未完成学校同步',`<p class="school-help" role="alert">${esc(message)}</p>`,
      `<button class="text-button" data-school="manage">学校设置</button>
       <button class="outline-button" data-school="close">取消</button>
       <button class="primary" data-school="${retry}">${action}</button>`);
  }
  function status(compact=false){
    if(sample())return compact?'示例资料':'示例资料 · 独立保存';
    const data=desk.data.data,name=schoolName();
    if(!selection())return '未连接学校';
    if(selection()!==xjtlu)return (name||'已选学校')+' · 手动导入';
    if(syncView)return '西浦 · '+syncView.short;
    if(syncResult)return '西浦 · '+syncResult.short;
    if(!data.last_check||!data.school_report||canonical(data.school)!==xjtlu)return '西浦 · 待同步';
    if(compact)return '西浦 · '+(data.check_partial?'部分同步':'已同步');
    const last=root.ExamCalendar.postedAt(data.last_check);
    return '西浦 · '+(data.check_partial?'部分同步 ':'上次同步 ')+last;
  }
  function settingsBody(body,success=''){
    if(!panel())return;
    panel().innerHTML=body+`<div id="school-settings-message" class="${success?'success-message':'error-message'}" role="status">${esc(success)}</div>`;
    icons();
  }
  function settingsError(e){
    const node=$('#school-settings-message');
    if(node){node.className='error-message';node.textContent=e.message;}
    else toast(e.message);
  }
  const terms='<a href="https://etd.xjtlu.edu.cn/index.html#/Policy/EXAMXJTLU" target="_blank" rel="noreferrer">《ETD 真题使用协议》</a>';
  const agreement=action=>`<p class="school-caption etd-terms">${action}即同意${terms}，允许为此账号自动确认相同条款。真题仅限个人学习，不得外传。</p>`;
  const firstSync=()=>!desk.data.data.last_check||canonical(desk.data.data.school||selection())!==xjtlu;
  function schoolOption(id,name,description){
    const sync=canonical(id)===xjtlu&&checking&&bridge.available()&&aiReady();
    const consent=sync&&firstSync();
    return `<button data-school="select" data-id="${esc(id)}" class="school-option" ${consent?'data-agree-etd="true"':''}>
      <span class="service-icon">${icon('graduation-cap')}</span><span class="service-name"><strong>${esc(name)}</strong><small>${esc(description)}</small></span>
      ${sync?`<b>${consent?'同意并同步':'从学校同步'}</b>`:''}${icon('chevron-right')}</button>
      ${consent?agreement('点击「同意并同步」'):''}${sync?'<p class="school-caption">AI 会核对考试安排，并根据培养方案查找曾用课号。</p>':''}`;
  }
  const featured=()=>schoolOption(xjtlu,'西交利物浦大学','e-Bridge · Learning Mall · ETD');
  function search(){
    invalidate();
    settingsBody(`<div class="preference-title"><h2>${selection()?'切换学校':'选择学校'}</h2>
      ${selection()?'<button class="text-button" data-school="current">取消</button>':''}</div>
      <label class="school-input">${icon('search')}<input type="search" id="school-query" autocomplete="off"
        placeholder="搜索学校名称或域名" aria-label="搜索学校" maxlength="150"></label>
      <div id="school-options">${featured()}</div>`);
    $('#school-query')?.focus();
  }

  async function lookup(query,n){
    try{
      const {schools}=await local('/api/schools?q='+encodeURIComponent(query));
      if(!live(n)||!$('#school-options'))return;
      $('#school-options').innerHTML=schools.map(row=>schoolOption(row.id,row.name,
        [row.city,row.country,row.domain].filter(Boolean).join(' · '))).join('')||'<p class="school-help">未找到学校，请换用英文全名或学校域名。</p>';
      icons();
    }catch(e){
      if(live(n)&&$('#school-options')){
        $('#school-options').innerHTML='<button class="outline-button" data-school="lookup">重新查找</button>';
        settingsError(e);
      }
    }
  }
  function coverage(report){
    if(!report)return '';
    const {ebridge, lm, etd}=report;
    const row=(label,source,detail)=>`<div><span>${esc(label)}</span><span>${!source?'未读取':(source.partial?'部分读取 · ':'')+esc(detail)}</span></div>`;
    let enrollmentRows='';
    if(Array.isArray(ebridge?.enrollments)&&ebridge.enrollments.length){
      const grouped=new Map();
      for(const item of ebridge.enrollments){
        const term=item.term||'其他学期';
        if(!grouped.has(term))grouped.set(term,[]);
        grouped.get(term).push(item.course);
      }
      enrollmentRows=[...grouped].map(([term,courses])=>row(term,ebridge,courses.join(' · '))).join('');
    }
    return `<div class="school-report">
      ${row('考试安排',ebridge,`${ebridge?.exams} 场`)}
      ${row('教学平台',lm,`${lm?.courses} 门课 · ${lm?.material} 份资料 · ${lm?.notice} 条通知`)}
      ${ebridge?.modules?row('选课清单',ebridge,`${ebridge.modules} 门课`):''}
      ${enrollmentRows}
      ${list(report.pending).length?row('暂缓课程',{},report.pending.join(' · ')):''}
      ${row('课程手册',ebridge||lm,`${(ebridge?.handbook||0)+(lm?.handbook||0)} 份`)}
      ${row('真题题录',etd,`${etd?.papers} 条`)}
      ${report.programme?row('曾用课号',report.programme,programmeReport(report.programme)):''}
      ${list(report.courses).map(c=>row(c.course,{},[c.handbook?'手册已读':'手册未取得',c.calendar?'考核表已读':'未取得考核表',c.timetable?'期末安排已读':'期末安排待公布',
        list(report.awaiting_ai).includes(c.course)?'AI 核对未完成':list(c.warnings).length?'下次重查':''].filter(Boolean).join(' · '))).join('')}
      ${report.downloads?row('原件下载',{},`已保存 ${report.downloads.saved} 份 · ${report.downloads.failed} 项待重试`):''}
    </div>`;
  }
  function syncPanel(){
    settingsBody(`<div class="preference-title"><h2>学校连接</h2></div>
      <div class="connection-row">
        <span class="service-icon">${icon('graduation-cap')}</span>
        <span class="service-name"><strong>西交利物浦大学</strong><small role="status" id="school-progress">${esc(syncView.stage||syncView.short||'正在同步…')}</small></span>
        <button class="primary" data-school="progress">查看进度</button>
      </div>`);
  }
  function home(success=''){
    if(!panel())return;
    if(syncView)return syncPanel();
    if(!selected)return settings();
    const supported=selected.connector==='xjtlu',desktop=bridge.available();
    const directoryLinks=Object.entries({students:'学生入口',library:'图书馆'}).map(([key,label])=>{
      const entry=selected.directories?.[key];
      return entry?`<a href="${esc(entry.url)}" target="_blank" rel="noreferrer">${label} ↗</a>`:'';
    }).join('');
    const links=supported?'':Object.entries(sites).map(([id,text])=>{
      const item=selected.sites[id];
      return `<div class="school-site"><span>${text}</span>${item?`<div><a href="${esc(item.url)}" target="_blank" rel="noreferrer">${esc(item.label)} ${icon('arrow-up-right')}</a>
        <a class="school-ref" href="${esc(item.source)}" target="_blank" rel="noreferrer">官网出处</a></div>`:'<small>未找到公开入口</small>'}</div>`;
    }).join('');
    const state=supported?(desktop?status().replace(/^西浦 · /,''):'请在桌面端同步'):'手动导入';
    const consent=firstSync()&&aiReady();
    const report=desk.data.data.school_report;
    const review=syncResult&&!syncResult.error&&preview;
    const syncLabel=review?'核对更新':!aiReady()?'连接 AI':consent?'同意并同步':'从学校同步';
    settingsBody(`<div class="school-connection">
      <div class="preference-title"><h2>学校连接</h2>
        <button class="text-button" data-school="change">切换学校</button></div>
      <div class="connection-row">
        <span class="service-icon">${icon('graduation-cap')}</span>
        <span class="service-name"><strong>${esc(supported?'西交利物浦大学':selected.school.name)}</strong><small>${esc(state)}</small></span>
        ${supported&&desktop?`<button class="primary" data-school="${review?'progress':'connect'}" ${consent&&!review?'data-agree-etd="true"':''}>${syncLabel}</button>`:
          '<button class="outline-button" data-school="manual">添加考试</button>'}
      </div>
      ${supported&&desktop?`${!review&&(consent||!aiReady())?`<div class="school-disclosure">${consent?agreement('点击「同意并同步」'):'<p>先连接 AI，才能核对考试安排。</p>'}</div>`:''}
        <div class="school-scope">
          <details class="school-info"><summary>${icon('book-open')}同步内容${icon('chevron-right')}</summary>
            <div class="school-explanation">
              <p>从 e-Bridge 读取考试安排，从 Learning Mall 获取课程资料和通知，从 ETD 查找历年真题。</p>
              <p>AI 核对手册、考试表和公告，根据培养方案中的课程行查找曾用课号。课件、真题和培养方案原件不发给 AI。</p>
              ${!consent?`<p class="etd-terms">已确认的${terms}仅在账号和条款相同时沿用。真题仅限个人学习。</p>`:''}
            </div>
          </details>
          ${report?`<details class="school-info"><summary>${icon('history')}上次同步${icon('chevron-right')}</summary>${coverage(report)}</details>`:''}
        </div>
        <div class="school-session-settings">
          <label class="remember-school"><span class="service-name"><strong>保持登录</strong><small>${remember?'下次同步时沿用学校登录状态':'仅在本次同步中使用学校账号'}</small></span>
            <input type="checkbox" role="switch" aria-label="保持登录" id="remember-school" ${remember?'checked':''}></label>
          ${remember?'<button class="text-button" data-school="forget">清除登录</button>':''}
        </div>`:''}
      ${supported?'':`<div class="school-sites">${links}</div><div class="school-links">${directoryLinks}
        ${selected.home?`<a href="${esc(selected.home)}" target="_blank" rel="noreferrer">学校官网 ↗</a>`:''}</div>`}
    </div>`,success);
  }

  async function settings(check=false,id=selection(),save=false,agreeEtd=false){
    if(sample())return settingsBody('<p class="school-help">示例资料</p>');
    if(syncView)return syncPanel();
    checking=check;
    if(!id)return search();
    const n=invalidate();
    settingsBody(`<p class="school-help" role="status">加载中…</p>
      <button class="outline-button" data-school="change">取消</button>`);
    try{
      const found=await local('/api/schools/discover',{id},20000);
      if(!live(n)||!panel())return;
      if(save){
        const state=await local('/api/schools/select',{id,etag:desk.data.data.etag});
        if(!live(n)||!panel())return;
        if(canonical(state.preferred_school)!==selection()){syncResult=null;preview=null;}
        desk.data.data=state;
        try{localStorage.removeItem('desk-school');}catch{}
        desk.updateStatus();
      }
      selected=found;
      if(found.connector==='xjtlu'&&bridge.available()){
        const prefs=await bridge.invoke('preferences');
        if(!live(n)||!panel())return;
        remember=prefs.remember!==false;
      }
      home();
      if(save&&check&&found.connector==='xjtlu'&&bridge.available())await connect(agreeEtd);
    }catch(e){
      if(!live(n)||!panel())return;
      settingsBody(`<h2>学校连接</h2><p class="school-help">${esc(e.message)}</p>
        <button data-school="reload" data-id="${esc(id)}" data-save="${save}" data-agree-etd="${agreeEtd}" class="outline-button">重试</button>
        <button data-school="change" class="quiet-action">重新选校</button>`);
    }
  }
  function occupied(){
    if(dialog().open)return true;
    if(!syncView&&!bridge.busy())return false;
    settingsError(Error('学校窗口正在处理。请先关闭已打开的学校窗口，或等当前操作完成。'));
    return true;
  }
  async function open(check=false,agreeEtd=false){
    if(sample()&&check){toast('体验版使用示例资料，请在「AI 学」正式版中同步学校。');return;}
    if(dialog().open)return;
    if(syncView){
      if(syncView.match)return syncView.match.show();
      showWorking();
      return;
    }
    if(syncResult&&(!check||(!syncResult.error&&preview))){
      if(syncResult.error)return failure(syncResult.error);
      return drawChanges();
    }
    if(occupied())return;
    if(check&&!bridge.available())return browserHelp();
    if(check&&!aiReady())return setupAI();
    if(!check||!selection()||selection()!==xjtlu)return root.DesktopSettings.open('school',{check});
    return connect(agreeEtd);
  }
  const aiReady=()=>Boolean((typeof S!=='undefined'?S:root.S)?.settings?.connected);
  function setupAI(){
    return root.DesktopSettings.open('ai',{school:true});
  }
  const courseCode=row=>String(row?.shortname||'').toUpperCase().match(/^[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?(?![A-Z0-9])/)?.[0].replace(/\s/g,'');
  async function compareHandbooks(snapshot,n,selected){
    syncView.guideFiles=new Map();
    let held=0;
    const online=new Set(list(snapshot.ebridge?.handbooks).filter(h=>h?.text?.trim()).map(h=>String(h.course).toUpperCase().replace(/\s+/g,'')));
    const named=value=>/hand[\s_-]*book|module[\s_-]*specification|课程手册/i.test(value||'');
    const failed=[],handled=new Set();
    for(const row of list(snapshot.lm?.courses)){
      const course=Object.keys(selected).find(code=>String(selected[code])===String(row.id));
      if(!course||online.has(course))continue;
      const tasks=list(row.materials).filter(item=>item&&['folder','resource'].includes(item.kind)&&/^[1-9]\d{0,11}$/.test(item.id)&&
        (named(item.title)||list(item.files).some(named)));
      for(const item of tasks){
        if(!live(n)||handled.has(course))break;
        const url=`https://core.xjtlu.edu.cn/mod/${item.kind}/view.php?id=${item.id}`;
        const prior=list(desk.data.data.resources).filter(r=>r.course===course&&r.url===url&&r.module===row.shortname);
        const material=prior.find(r=>r.kind==='material'&&r.download==='saved');
        const guide=prior.find(r=>r.kind==='handbook'&&r.body&&r.source_version&&r.source_version===material?.download_version);
        if(guide&&(item.updated||item.members?.some(r=>Number(r.revision)>0))&&material.updated===(item.updated||'')&&
          JSON.stringify(list(material.members))===JSON.stringify(list(item.members))&&
          JSON.stringify(list(material.files))===JSON.stringify(list(item.files))){
          (row.handbooks??=[]).push({id:item.id,filename:guide.title,body:guide.body,previous_codes:aliases(guide.previous_codes).join(',')});
          handled.add(course);
          continue;
        }
        updateSync('读取课程手册 · '+course,'只提取 Module Handbook 文字，普通课件保存在本机。','读取课程手册…');
        try{
          let offset=0;
          do{
            const response=await bridge.invoke('fetch',{url,background:true,offset});
            if(!live(n))return failed;
            const files=list(response.data?.files);
            for(const attachment of files){
              if(!named(attachment.filename)&&!(item.kind==='resource'&&files.length===1&&named(item.title)))continue;
              const {filename,file}=attachment;
              const result=await local('/api/schools/handbook',{course,attachment:{filename,file}},30000);
              if(!live(n))return failed;
              (row.handbooks??=[]).push({id:item.id,...result});
              // Reuse the validated response for local storage, never attach
              // file bytes to the analysis payload or the persisted snapshot.
              const size=files.reduce((n,f)=>n+f.file.length,0);
              if(!offset&&!response.data.partial&&held+size<=64*1024*1024){
                syncView.guideFiles.set(url,response);
                held+=size;
              }
              handled.add(course);
              break;
            }
            offset=response.data?.next||0;
          }while(offset&&!handled.has(course));
        }catch(e){if(!live(n))return failed;failed.push(course+' · 课程手册读取失败，'+e.message);}
      }
    }
    return failed;
  }
  function matchCourses(matches){
    const {choices,matched,available}=matches;
    if(!choices.length)return Promise.resolve({});
    return new Promise(resolve=>{
      const options=(item)=>{
        const candidates=new Set(item.candidates.map(c=>c.id));
        const free=available.filter(c=>!Object.values(matched).includes(c.id)).sort((a,b)=>Number(candidates.has(b.id))-Number(candidates.has(a.id)));
        return `<option value="">暂缓，继续其他课程</option>${item.bridge?'<option value="bridge">只同步这门课的 e-Bridge 与真题</option>':''}${free.map(c=>
          `<option value="${esc(c.id)}">${esc(c.name)} · #${esc(c.id)}</option>`).join('')}`;
      };
      const show=()=>display('核对本学期课程',`<p class="school-help">${Object.keys(matched).length?'已匹配 '+Object.keys(matched).join('、')+'。':''}请为以下课程选择 Learning Mall 目录。</p>
        <div class="course-matches">${choices.map(r=>`<label><strong>${esc(r.course)} <small>${esc(r.term)}</small></strong>
          <span>${esc(r.reason)}</span><select data-match="${esc(r.course)}">${options(r)}</select></label>`).join('')}</div>`,
        '<button class="outline-button" data-school="cancel-sync">取消同步</button><button class="primary" data-school="confirm-courses">确认并继续</button>');
      syncView.match={show,resolve,matched};
      syncView.short='课程待核对';
      desk.updateStatus?.();show();
    });
  }
  function confirmCourses(){
    if(!syncView?.match)return;
    const {resolve,matched}=syncView.match;
    const selections=Object.fromEntries($$('[data-match]',dialog()).filter(s=>s.value).map(s=>[s.dataset.match,s.value]));
    const ids=Object.values(selections).filter(id=>id!=='bridge');
    if(new Set(ids).size!==ids.length){$('#school-error').textContent='同一个目录只能选一次。';return;}
    if(!Object.keys(matched).length&&!Object.keys(selections).length){$('#school-error').textContent='请选择至少一门课程，或取消本次同步。';return;}
    delete syncView.match;dialog().close();resolve(selections);
  }
  async function connect(agreeEtd=false){
    if(occupied())return;
    if(!aiReady())return setupAI();
    if(selection()!==xjtlu)return root.DesktopSettings.open('school',{check:true});
    if(!bridge.available())return browserHelp();
    if(navigator.onLine===false)return failure('当前处于离线状态。请连接网络后重新检查。');
    const n=invalidate();
    preview=null;syncResult=null;syncView={agreeEtd};
    working('正在连接西浦','正在检查学校会话…');
    if(panel())syncPanel();
    if(!dialog().open)toast('正在后台检查更新…');
    try{
      const result=await bridge.invoke('connect',{useSaved:true});
      if(!live(n))return;
      const snapshot=result.snapshot||{},errors={...result.errors};
      const sites=Object.keys(siteNames);
      const issues=sites.filter(k=>errors[k]||k!=='etd'&&!snapshot[k]).map(k=>siteIssue(k,errors[k]));
      for(const site of sites)if(snapshot[site]==null)delete snapshot[site];
      const {ebridge,lm}=snapshot;
      if(![ebridge?.rows,ebridge?.modules,ebridge?.handbooks,ebridge?.enrollments,lm?.courses].some(rows=>rows?.length)){
        return finishSync({short:issues[0]||'同步失败',error:issues.join(' · ')||'没有读到课程，请检查学校登录状态。'});
      }
      working('核对本学期课程','正在匹配选课名单和课程目录…');
      const matches=await local('/api/schools/matches',{snapshot});
      if(!live(n))return;
      const choices=await matchCourses(matches);
      if(!live(n)||!choices)return;
      const selected={...matches.matched,...choices};
      issues.push(...await compareHandbooks(snapshot,n,selected));
      if(!live(n))return;
      if(!snapshot.etd&&!errors.etd)await lookupPapers(snapshot,paperCodes(selected,matches,list(lm?.courses)),issues,n);
      if(!live(n))return;
      updateSync('保存课程原文','按课程核对手册、两张表和公告。','核对资料…');
      syncView.staging=true;
      const start=await local('/api/schools/stage',{snapshot,choices,etag:desk.data.data.etag},45000);
      if(!live(n))return;
      syncView.run=start.stage;
      const state={stage:start.stage,etag:start.etag};
      const report=start.school_report;
      issues.push(...list(report.issues),...list(start.pending).map(c=>c+' · 课程归属待核对'));
      for(const step of sites){
        if(report[step]?.rejected)issues.push(siteNames[step]+' 有 '+report[step].rejected+' 项格式异常，已略过');
        else if(report[step]?.partial&&!errors[step])issues.push(steps[step]+' · 部分读取');
      }
      const downloads=await saveOriginals(start.downloads,n,state);
      if(!live(n))return;
      syncView.guideFiles.clear();
      issues.push(...list(downloads.errors).map(e=>e.course+' · '+e.title+' · '+e.reason));
      if(list(start.downloads).length)await refreshMaterials(n);
      if(!live(n))return;
      const tasks=list(start.courses).filter(c=>!c.ready&&c.has_sources);
      for(const [i,item] of tasks.entries()){
        if(!live(n))return;
        updateSync(`${item.course} · AI 核对考核 ${i+1} / ${tasks.length}`,'先看手册，再查两张表，最后逐条核对公告。',`AI 核对 ${i+1}/${tasks.length}`);
        for(let retry=0;retry<2;retry++){
          try{
            const result=await local('/api/schools/ai-analyze',{course:item.course,...state},300000);
            state.etag=result.etag;
            issues.push(...list(result.warnings).map(w=>item.course+' · '+w));
            break;
          }catch(e){
            if(!live(n))return;
            if(e.status===409)throw e;
            if(!retry&&e.status===502)continue;
            issues.push(item.course+' · AI 未完成，'+e.message);break;
          }
        }
      }
      if(!live(n))return;
      if(list(ebridge?.enrollments).some(row=>selected[row.course])){
        try{
          const result=await readProgramme(state,n,'',msg=>updateSync(msg,'旧课号经你确认后才用于检索真题。','查找旧课号…'));
          if(!live(n))return;
          if(result.options)report.programme={issue:'需要在真题检索设置中选择专业'};
          else{state.etag=result.etag;report.programme=result.report;}
        }catch(e){
          if(!live(n))return;
          if(e.status===409)throw e;
          report.programme={issue:e.message};
        }
      }
      updateSync('核对来源和日期','手动修改默认保留。','生成预览…');
      const changes=await local('/api/schools/preview',state,30000);
      if(!live(n))return;
      if(report.programme&&changes.school_report)changes.school_report.programme=report.programme;
      issues.push(...list(changes.warnings));
      // Directory classification runs after originals have been downloaded.
      // Reload the open course so new paper labels and answer links show up too.
      if(tasks.length&&['papers','materials'].includes((typeof S!=='undefined'?S:root.S)?.view))await refreshMaterials(n);
      else{
        const latest=await local('/api/exams');
        if(!live(n))return;
        desk.data.data=latest;render();
      }
      if(!live(n))return;
      changes.changes=changes.changes.filter(c=>c.kind!=='field'||!['area','entrance'].includes(c.field));
      preview={...changes,downloads,partial:[...new Set(issues)]};
      if(!changes.changes.length&&!issues.length&&!list(changes.uncertain).length){
        const saved=await local('/api/schools/merge',{...state,revision:changes.revision,selected:[]});
        if(!live(n))return;
        desk.data.data=saved;render();
        syncView=null;syncResult=null;preview=null;
        desk.updateStatus?.();
        if(dialog().open)dialog().close();
        const info=downloads.saved?`已保存 ${downloads.materials} 份课件、${downloads.papers} 份真题，考核没有变化。`:'已是最新，没有发现新变化。';
        if(panel())home(info);else toast(info);
        return;
      }
      finishSync({short:changes.changes.length?'有更新 · 待核对':'部分同步 · 待核对'});
    }catch(e){
      if(!live(n))return;
      if(syncView?.staging){
        await reloadAfterCheck(n);
        if(!live(n))return;
      }
      finishSync({short:'同步失败',error:e.message});
    }
  }
  async function reloadAfterCheck(n){
    try{
      const latest=await local('/api/exams');
      if(live(n)){desk.data.data=latest;render();}
    }catch{if(live(n))toast('本机资料暂时无法刷新，请稍后重新检查。');}
  }
  function finishSync(result){
    syncResult={...result,agreeEtd:syncView?.agreeEtd===true};syncView=null;
    if(result.error)bridge.release();
    desk.updateStatus?.();
    if(panel())home();
    if(result.error)failure(result.error);
    else if(dialog().open||preview.changes.length||preview.partial.length||list(preview.uncertain).length)drawChanges();
    else toast('已是最新，没有发现新变化。');
  }
  function changeTitle(change){
    const field=change.field==='date'&&change.slot_key?'安排日期':root.ExamCalendar.fields[change.field];
    return [change.course,change.title,field].filter(Boolean).join(' · ');
  }
  function scheduleText(slot){
    const due=slot.time_type==='deadline';
    return [slot.label,slot.date||slot.timing||'日期待定',
      due?[slot.due_time,'截止'].filter(Boolean).join(' '):[slot.start,slot.end].filter(Boolean).join(' – '),
      (slot.release_date||slot.release_time)&&[slot.release_date,slot.release_time,'发布'].filter(Boolean).join(' '),slot.release_note,slot.period_days&&'期限 '+slot.period_days+' 天',
      slot.location,slot.seat&&slot.seat!=='-'&&'座位 '+slot.seat,slot.submission,slot.online_url,
      slot.duration,slot.admission&&'入场 '+slot.admission].filter(Boolean).join(' · ');
  }
  function excerpt(change,value){
    if(!value)return '未填写';
    if(change.kind==='field')return value;
    if(change.kind==='handbook')return value.entries.map(e=>e.evidence).join('\n\n');
    if(change.kind==='arrangements')return value.map(scheduleText).join('\n');
    if(change.kind==='exam')return [
      [value.assessment_type,value.component,value.component_weight&&'项目合计 '+value.component_weight,
        value.component_rule,value.weight&&'本次 '+value.weight].filter(Boolean).join(' · '),
      ...(value.arrangements||[value]).map(scheduleText),
      value.question_types,value.scope,value.requirements,value.scoring].filter(Boolean).join('\n');
    if(change.kind==='notice'&&value.status==='unrelated')return '更新后与本场考核无关，移出老师提醒，保留原文。';
    if(change.kind==='notice')return [list(change.targets).join('、'),value.zh||value.body].filter(Boolean).join('\n');
    return [value.module,value.year,value.updated,value.activity==='folder'?'文件夹':'',value.access==='personal'?'仅供个人学习':''].filter(Boolean).join(' · ');
  }
  function changeItem(change){
    return `<label class="school-change ${change.locked?'locked':''}"><input type="checkbox" name="change" value="${change.id}" ${change.review_only?'data-review-only':''} ${preview.selected.has(change.id)?'checked':''}>
      <span class="change-description"><strong><span>${labels[change.kind]}</span>${esc(changeTitle(change))}</strong>
        ${change.before&&(change.kind!=='arrangements'||change.before.length)?`<del>${esc(excerpt(change,change.before))}</del>`:''}
        <span>${esc(excerpt(change,change.after))}</span>
        ${change.alternative?`<strong class="guide-conflict">来源有差异 · ${esc(change.alternative.source)} 显示 ${esc(change.alternative.value)}</strong>`:''}
        ${change.evidence?`<details class="guide-quote"><summary>核对原文</summary><p>${esc(change.evidence)}</p></details>`:''}
        <small>${esc(change.source)}${change.review_only?' · 场次待确认':''}${change.locked?(change.kind==='arrangements'?' · 勾选后将用以上安排替换原时间和地点':' · 默认保留手动修改，勾选可改用学校值'):''}</small></span></label>`;
  }
  function conflict(change){
    return change.kind==='schedule'||!!change.alternative_id||change.kind==='field'&&change.before&&
      ['date','due_time','start','admission','end','release_date','release_time','period_days',
       'location','submission','online_url','duration','seat'].includes(change.field);
  }
  function conflictChoice(c){
    if(c.options){
      const option=o=>`<label><input type="radio" name="time-${c.id}" value="${o.id}" ${preview.selected.has(o.id)?'checked':''}>
        <span><small>${esc(o.source)}</small><strong>${esc(o.value)}</strong><q>${esc(o.evidence)}</q></span></label>`;
      return `<fieldset class="school-dates" data-exam="${esc(c.exam_id)}">
        <legend class="guide-conflict">${esc(c.course+' · '+c.title)}${c.locked?' · 已手动修改':''}</legend>
        <div>${c.options.length===1&&c.before?`<label><input type="radio" name="time-${c.id}" value=""><span><small>保留已保存的时间</small><strong>${esc(c.before)}</strong></span></label>`:''}${c.options.map(option).join('')}</div>
        <div class="date-hint"><span>${c.before?'当前 '+esc(c.before):'暂缓则日期待定'}</span>
        <label><input type="radio" name="time-${c.id}" value="">暂缓</label></div></fieldset>`;
    }
    const item=(id,name,value)=>`<label><input type="radio" name="date-${c.id}" value="${id}" ${preview.selected.has(id)?'checked':''}>
      <span><small>${esc(name)}</small><strong>${esc(value)}</strong></span></label>`;
    const earlier=c.alternative;
    return `<fieldset class="school-dates" data-exam="${esc(c.exam_id)}">
      <legend class="guide-conflict">${esc(changeTitle(c))}</legend>
      <div>${earlier?item(c.alternative_id,earlier.source,earlier.value):item('', '保留已保存值',c.before)}
      ${item(c.id,c.source,c.after)}</div>
      ${earlier?`<div class="date-hint"><span>${c.before?'当前 '+esc(c.before):'跳过则日期待定'}</span>
        ${item('','跳过','')}</div>`:''}
      ${c.evidence?`<details class="guide-quote"><summary>核对原文</summary><p>${esc(c.evidence)}</p></details>`:''}
    </fieldset>`;
  }
  function previewGroups(entries){
    const exams=new Map(),courses=new Map();
    for(const change of entries){
      if(conflict(change))continue;
      const map=change.exam_id?exams:courses;
      const key=change.exam_id||change.course||'图书馆';
      if(!map.has(key))map.set(key,[]);
      map.get(key).push(change);
    }
    return [
      ...[...exams].map(([key,items])=>{
        const parent=items.find(c=>c.kind==='exam');
        const saved=desk.data.data.exams.find(e=>e.id===key);
        const changes=Object.fromEntries(items.filter(c=>c.kind==='field'&&!c.slot_key&&!c.review_only&&!c.locked).map(c=>[c.field,c.after]));
        const exam={...saved,...parent?.after,...changes};
        const title=[items[0].course,exam.title||items[0].title].filter(Boolean).join(' · ');
        const added=items.find(c=>c.kind==='arrangements');
        const count=list(exam.arrangements).length+list(added?.after).length;
        const note=count?count+' 次安排'+(added?.locked?' · 待确认':''):scheduleText(exam);
        return {title,note,items,exam:true};
      }),
      ...[...courses].map(([title,items])=>{
        const counts=Object.entries({material:'份课件',notice:'条通知',handbook:'份手册',quiz:'个在线练习',paper:'份真题',catalog:'个真题库入口'})
          .map(([kind,label])=>{const count=items.filter(c=>c.kind===kind).length;return count?count+' '+label:'';});
        return {title,note:counts.filter(Boolean).join(' · '),items};
      })
    ];
  }
  function groupRow(group,index){
    const selected=group.items.some(c=>preview.selected.has(c.id));
    return `<div class="school-group ${group.exam?'school-group-exam':''}">
      <details data-school-details="${index}">
        <summary><strong>${esc(group.title)}</strong><span>${esc(group.note)}</span></summary>
        <div class="school-group-items"></div>
      </details>
      <input type="checkbox" data-school-group="${index}" aria-label="${esc('选择 '+group.title)}"
        ${selected?'checked':''}>
    </div>`;
  }
  function refreshGroupChecks(){
    for(const box of $$('[data-school-group]',dialog())){
      const allItems=preview.groups[box.dataset.schoolGroup].items;
      const nonReview=allItems.filter(c=>!c.review_only);
      const items=nonReview.length?nonReview:allItems;
      const count=items.filter(c=>preview.selected.has(c.id)).length;
      box.checked=count>0;
      box.indeterminate=count>0&&count<items.length;
    }
    for(const input of $$('input[name=change],.school-dates input',dialog())){
      if(input.value)input.checked=preview.selected.has(input.value);
    }
  }
  function drawChanges(){
    const entries=preview.changes;
    const conflicts=entries.filter(conflict);
    preview.groups=previewGroups(entries);
    preview.selected??=new Set(entries.filter(c=>!c.locked&&!c.review_only&&!conflict(c)).map(c=>c.id));
    const rows=preview.groups.map(groupRow);
    const split=preview.groups.filter(group=>group.exam).length;
    const report=preview.school_report;
    const downloads=preview.downloads||{};
    const totals=`课件 ${downloads.materials||0} 份 · 真题 ${downloads.papers||0} 份${downloads.failed?' · '+downloads.failed+' 项待补下载':''}`;
    const pending=list(preview.uncertain);
    const uncertain=pending.length?`<section class="school-review school-uncertain"><h3>公告待核对 · ${pending.length} 条</h3>
      <p class="school-help">暂时无法确定涉及哪场考核，未添加到老师提醒。</p>
      ${pending.map(r=>`<details><summary>${esc(r.course)} · ${esc(r.title)} <small>${esc(r.updated)}</small></summary>
        <p>${esc(r.body)}</p></details>`).join('')}</section>`:'';
    const partial=preview.partial;
    const areas=[...new Set(partial.map(issue=>issue.includes('课程手册')?'课程手册':
      ['e-Bridge','Learning Mall','ETD'].find(site=>issue.startsWith(site))||'课程资料'))];
    const incomplete=partial.length?`<details class="school-check-report"><summary>部分内容未完整读取（${esc(areas.join(' / '))}）</summary>
      <ul>${partial.map(issue=>`<li>${esc(issue)}</li>`).join('')}</ul>
      ${report?.unmatched?`<p>${report.unmatched} 门课程暂缓，其他课程正常同步。</p>`:''}${coverage(report)}</details>`:
      report?`<details class="school-check-report"><summary>本次读取情况</summary>${coverage(report)}</details>`:'';
    display('核对学校资料',`${conflicts.length?`<section class="school-review school-conflicts"><h3>时间与地点冲突</h3>${conflicts.map(conflictChoice).join('')}</section>`:''}
      ${split?`<section class="school-review"><h3>考试安排</h3>${rows.slice(0,split).join('')}</section>`:''}
      ${rows.length>split?`<section class="school-review"><h3>课程资料与通知</h3>${rows.slice(split).join('')}</section>`:''}
      ${!entries.length?`<div class="no-change">${icon('circle-check')}本次读到的资料没有新变化。</div>`:''}
      ${uncertain}${incomplete}
      <p class="school-help">本次已存到本机 · ${esc(totals)}</p>`,
      `<button class="outline-button" data-school="discard-preview">取消</button>
       <button class="primary" data-school="merge">${entries.length?'确认导入':'确认已核对'}</button>`);
    for(const details of $$('[data-school-details]',dialog())){
      const current=preview;
      details.addEventListener('toggle',()=>{
        const body=details.querySelector('.school-group-items');
        if(preview!==current||!details.open||body.childElementCount)return;
        body.innerHTML=preview.groups[details.dataset.schoolDetails].items.map(changeItem).join('');
      });
    }
    refreshGroupChecks();
  }
  async function fetchOriginal(row,n,background=false,etag=desk.data.data.etag){
    const paper=row.kind==='paper',items=[];
    let count=0,partial=false,offset=0,index=0,reason='',detail;
    do{
      const cached=!row.only&&offset===0&&syncView?.guideFiles?.get(row.url);
      if(cached)syncView.guideFiles.delete(row.url);
      const result=cached||await bridge.invoke('fetch',{url:row.url,background,offset,only:row.only,
        ...(paper?{courses:[row.matched_code||row.course],paperTitle:row.title}:{})});
      if(!live(n))throw Object.assign(Error('已取消'),{cancelled:true});
      const data=result.data||{};
      if(paper)detail=data.detail;
      if(data.catalog||data.unsupported)return {count,items,state:data.catalog?'catalog':'unsupported'};
      if(!data.files?.length)throw Error('未能取得原件，请稍后重试或打开学校原文。');
      for(const {filename,file,folders} of data.files){
        if(!live(n))throw Object.assign(Error('已取消'),{cancelled:true});
        try{
          const saved=await local('/api/schools/material',{id:row.id,etag,attachment:{filename,file},folders:folders||[],order:index++},45000);
          items.push(saved.item);
          if(saved.added)count++;
        }catch(e){
          if(e.status===409||!live(n))throw e;
          partial=true;
          reason||=e.message;
        }
      }
      partial||=!!data.partial;
      if(data.next&&(!Number.isInteger(data.next)||data.next<=offset||data.next>5000))throw Error('学校文件夹分页无效。');
      offset=data.next||0;
    }while(offset);
    return {count,items,detail,partial,state:partial?'failed':'saved',reason:partial?(reason||'部分文件未保存，可重新同步补齐。').slice(0,240):''};
  }
  async function saveOriginals(rows,n,state){
    const receipts=[];
    if(!list(rows).length)return {saved:0,papers:0,materials:0,errors:[]};
    syncView.savingOriginals=true;
    for(const [i,row] of rows.entries()){
      if(!live(n))return {};
      const stage=`保存${row.kind==='paper'?'真题':'课件'} ${i+1} / ${rows.length}`;
      updateSync(stage,row.course+' · '+row.title,stage);
      let receipt;
      for(let attempt=0;attempt<2;attempt++){
        try{
          const {items,state:result,reason,detail}=await fetchOriginal(row,n,true,state.etag);
          receipt={id:row.id,items,state:result,reason:reason||'',...(detail?{detail}:{})};
          if(result!=='failed')break;
        }catch(e){
          if(!live(n))return {};
          if(e.status===409&&!/外部修改/.test(e.message))throw e;
          receipt??={id:row.id,items:[],state:'failed',reason:e.message};
          if(['session','policy','file-size','file-type','blocked'].includes(e.reason)||e.status===409)break;
        }
      }
      receipts.push(receipt);
    }
    if(!live(n))return {};
    syncView.savingOriginals=false;
    updateSync('核对本地原件','逐份核对文件内容和 PDF 可读性。','校验原件…');
    const verified=await local('/api/schools/downloads',{...state,receipts},90000);
    state.etag=verified.etag;
    return verified;
  }
  async function refreshMaterials(n){
    const [data,exams]=await Promise.all([local('/api/study'),local('/api/exams')]);
    if(!live(n))return;
    desk.data.data=exams;
    await desk.studyData(data);
    if(S.view==='papers'&&root.ExamRoom){
      await root.ExamRoom.load();
      if(!live(n))return;
    }
    render();
  }
  // An ETD-only search has its own receipts and never starts an assessment review.
  async function searchCourse(examId,config,etag,only){
    if(sample()||!bridge.available())throw Error('请在 AI 学桌面客户端中检索 ETD。');
    if(navigator.onLine===false)throw Error('当前处于离线状态，请联网后重试。');
    const n=invalidate(),issues=[],snapshot={};
    const codes=only?[only]:[config.course,...config.previous,...config.extra];
    syncView={targeted:true,agreeEtd:true};
    dialog().close();
    working(config.course+' · 历年真题','正在连接 ETD…');
    try{
      await lookupPapers(snapshot,codes,issues,n);
      if(!live(n))return;
      syncView.staging=true;
      const result=await local('/api/schools/etd',{action:'results',exam_id:examId,etag,etd:snapshot.etd,only});
      if(!live(n))return;
      const downloads=await saveOriginals(result.downloads,n,{stage:result.stage,etag:result.etag});
      if(!live(n))return;
      await refreshMaterials(n);
      if(!live(n))return;
      const report=result.partial?'部分检索未完成':result.papers?`找到 ${result.papers} 份真题`:'未找到真题';
      const note=downloads.failed?`，${downloads.failed} 份待补下载`:downloads.papers?`，已保存 ${downloads.papers} 份`:'';
      const message=config.course+' · '+report+note;
      if((issues.length||result.partial||downloads.failed||dialog().open)&&desk.data.examId===examId)
        paperTools.settings([message,...new Set([...issues,...list(downloads.errors).map(x=>x.reason)])].join('。'));
      else{if(dialog().open)dialog().close();toast(message);}
    }catch(e){
      if(!live(n))return;
      if(syncView.staging||e.status===409)await reloadAfterCheck(n);
      if(!live(n))return;
      if(desk.data.examId===examId)paperTools.settings(e.message);
      else{if(dialog().open)dialog().close();toast(e.message);}
    }finally{
      if(live(n)){syncView=null;bridge.release();desk.updateStatus?.();if(panel())home();}
    }
  }
  function programmeReport(report){
    if(report.issue)return report.issue;
    return [report.programme,report.versions.length+' 版',report.count+' 个候选',
      report.missing.length?'未读到 '+report.missing.join('、'):'',
      report.status==='offline'?'仅按同名匹配':report.status==='partial'?'AI 部分结果未通过核对':''].filter(Boolean).join(' · ');
  }
  const paperTools=root.SchoolPapers?.create({desk,dialog,display,local,siteIssue,agreement,searchCourse,refreshMaterials,
    readProgramme,canReadProgramme:()=>selection()===xjtlu&&bridge.available()&&!sample(),
    revision:()=>revision,live,available:()=>bridge.available()&&!sample(),
    busy:()=>!!(syncView||bridge.busy()||syncResult&&!syncResult.error)});
  async function merge(){
    if(!preview)return;
    const n=revision,current=preview;
    const selected=[...preview.selected];
    const lockedIds=new Set(preview.changes.filter(c=>c.locked).flatMap(c=>c.options?c.options.map(o=>o.id):[c.id]));
    const override_locked=selected.filter(id=>lockedIds.has(id));
    const {stage,etag,revision:version,downloads}=preview;
    const action=$('[data-school=merge]');
    if(action)action.textContent='正在合入…';
    const saved=await local('/api/schools/merge',{stage,etag,revision:version,selected,override_locked},30000);
    if(!live(n)||current!==preview)return;
    desk.data.data=saved;syncResult=null;preview=null;render();desk.updateStatus?.();
    dialog().close();
    const info=`已确认 ${saved.applied} 项考核变更${downloads?.saved?'，保存 '+downloads.saved+' 份原件':''}${downloads?.failed?'，'+downloads.failed+' 项待补下载':''}。`;
    if(panel())home(info);else toast(info);
  }
  async function resource(id,download=false){
    if(sample()){toast('示例题录不连接学校，试试题库里的本地练习。');return;}
    const row=desk.data.data.resources.find(r=>r.id===id);
    if(!row){toast('未找到这份学校资料，请重新检查更新。');return;}
    if(row.kind==='notice'||bridge.busy())return;
    if(download&&(!bridge.available()||navigator.onLine===false)){
      const reason=bridge.available()?'当前处于离线状态，请联网后重试。':'请在 AI 学桌面客户端中保存学校原件。';
      display('未能保存课件',`<p class="school-help" role="alert">${reason}</p>`,
        `<button class="outline-button" data-school="close">取消</button><button class="primary" data-school-fetch="${esc(id)}">重试</button>`);
      return;
    }
    if(!bridge.available()){
      const link=document.createElement('a');link.href=row.url;link.target='_blank';link.rel='noreferrer';link.click();
      return;
    }
    const n=invalidate();
    if(!download){
      try{await bridge.invoke('open',{url:row.url});}
      catch(e){if(live(n))toast(e.message);}
      return;
    }
    working('正在保存课件',row.title);
    try{
      const {count,partial}=await fetchOriginal(row,n);
      if(!live(n))return;
      await refreshMaterials(n);
      if(!live(n))return;
      dialog().close();
      toast(partial?'部分原件未能保存，可稍后重试。':count?`已保存 ${count} 份原件`:'原件已在本机。');
    }catch(e){
      if(!live(n))return;
      bridge.release();
      display('未能保存课件',`<p class="school-help" role="alert">${esc(e.message)}</p>`,
        `<button class="outline-button" data-school="close">取消</button><button class="primary" data-school-fetch="${esc(id)}">重试</button>`);
    }
  }
  async function preference(keep){
    if(occupied())return;
    const n=revision;
    if(!keep&&!confirm('清除本机的学校登录状态、已保存的密码和 ETD 同意记录？已导入的资料会保留。')){home();return;}
    const checkbox=$('#remember-school');
    if(checkbox)checkbox.disabled=true;
    for(const button of $$('.school-connection button'))button.disabled=true;
    try{
      const response=await bridge.invoke(keep?'retain':'forget');
      if(!live(n))return;
      remember=keep&&response.remember===true;
      home(remember?'已保持登录':'已清除登录');
    }catch(e){if(live(n)){
      if(e.reason==='keychain')remember=false;
      home();settingsError(e);
    }}
  }
  async function handle(btn){
    const action=btn.dataset.school;
    if(action==='close'){dialog().close();return;}
    if(action==='discard-preview'){
      syncResult=null;
      desk.updateStatus?.();
      if(panel())home();
      dialog().close();
      return;
    }
    if(action==='progress')return open();
    if(action==='confirm-courses')return confirmCourses();
    if(action==='cancel-sync'&&syncView){
      if(syncView.cancelling)return;
      const {run,staging}=syncView;
      syncView.match?.resolve(null);syncResult=null;
      const n=invalidate();
      bridge.release();
      syncView.cancelling=true;
      dialog().close();
      if(staging){
        updateSync('正在取消同步','保留已保存的原件。','正在取消…');
        if(run){
          try{await local('/api/schools/cancel',{stage:run});}
          catch{toast('已停止后续读取，本次分析可能仍在结束。');}
        }
        if(live(n))await reloadAfterCheck(n);
      }
      if(live(n)){syncView=null;desk.updateStatus?.();if(panel())home();}
      return;
    }
    if(syncView&&action!=='connect')return;
    if(action==='manual'){
      if(dialog().open)dialog().close();
      if(root.DesktopSettings?.tab())root.DesktopSettings.hide();
      return root.ExamCalendar.edit(null);
    }
    if(action==='manage'||action==='retry'){
      const retry=action==='retry',agreeEtd=retry&&syncResult?.agreeEtd===true;
      syncResult=null;desk.updateStatus?.();
      dialog().addEventListener('close',()=>open(retry,agreeEtd).catch(e=>toast(e.message)),{once:true});
      dialog().close();return;
    }
    if(action==='change')return search();
    if(action==='current')return settings();
    if(action==='reload')return settings(checking,btn.dataset.id,btn.dataset.save==='true',btn.dataset.agreeEtd==='true');
    if(action==='lookup')return lookup($('#school-query').value.trim(),invalidate());
    if(action==='select')return settings(checking,btn.dataset.id,true,btn.dataset.agreeEtd==='true');
    if(action==='forget')return preference(false);
    if(action==='connect')return connect(btn.dataset.agreeEtd==='true');
    if(action==='merge')return merge();
    if(btn.dataset.schoolRead)return resource(btn.dataset.schoolRead);
    if(btn.dataset.schoolFetch)return resource(btn.dataset.schoolFetch,true);
    if(btn.dataset.schoolFetchExam)return fetchExam(btn.dataset.schoolFetchExam);
  }
  async function fetchExam(examId){
    if(sample()||bridge.busy())return;
    const exam=desk.data.data.exams.find(e=>e.id===examId);
    const ids=(exam?.progress?.lessons||[]).filter(l=>l.remote).map(l=>l.source);
    const rows=ids.map(id=>desk.data.data.resources.find(r=>r.id===id)).filter(Boolean);
    if(!rows.length){toast('本场考试的课件已全部在本机。');return;}
    if(!bridge.available()||navigator.onLine===false){
      toast(bridge.available()?'当前处于离线状态，请联网后重试。':'请在 AI 学桌面客户端中保存学校原件。');
      return;
    }
    const n=invalidate();
    let count=0,skipped=0;
    for(const [i,row] of rows.entries()){
      if(!live(n))break;
      working('正在保存本考课件',`${i+1} / ${rows.length} · ${row.title}`);
      try{
        const res=await fetchOriginal(row,n,i>0);
        count+=res.count;skipped+=Number(res.partial);
        if((i+1)%5===0)await refreshMaterials(n);
      }catch(e){
        if(!live(n)||e.cancelled)break;
        skipped++;
      }
    }
    if(!live(n))return;
    await refreshMaterials(n);
    if(!live(n))return;
    dialog().close();
    toast(`已保存 ${count} 份课件原件${skipped?`，${skipped} 项未完整下载`:''}`);
  }
  document.addEventListener('change',event=>{
    if(event.target.id==='remember-school')preference(event.target.checked);
    if(!preview?.selected)return;
    const input=event.target, groups=preview.groups, selected=preview.selected;
    function choose(change,checked){
      if(checked)selected.add(change.id);else selected.delete(change.id);
    }
    const dateGroup=input.closest('.school-dates');
    if(dateGroup&&input.checked){
      for(const radio of $$('input',dateGroup))selected.delete(radio.value);
      if(input.value){
        selected.add(input.value);
        const related=preview.changes.filter(c=>c.exam_id===dateGroup.dataset.exam);
        const child=related.find(c=>c.options?.some(o=>o.id===input.value));
        const parent=related.find(c=>c.kind==='exam'||(c.kind==='arrangements'&&
          c.after.some(s=>s.key===child?.slot_key)));
        if(parent?.locked&&!selected.has(parent.id)){
          selected.delete(input.value);
          toast('请先核对并勾选该任务的新安排。');
        }else if(parent)choose(parent,true);
      }
    }else if(input.dataset.schoolGroup!==undefined){
      const group=groups[input.dataset.schoolGroup];
      const unlocked=group.items.filter(c=>!c.locked&&!c.review_only);
      if(input.checked&&!unlocked.length&&group.items.some(c=>c.kind==='arrangements'&&c.locked)){
        const details=input.parentElement.querySelector('details');
        details.open=true;
        refreshGroupChecks();
        toast('原安排已有时间或地点，请先核对替换内容。');
        return;
      }
      const pool=input.checked&&unlocked.length?unlocked:group.items.filter(c=>!c.review_only);
      for(const change of (pool.length?pool:group.items))choose(change,input.checked);
      if(group.exam&&!input.checked){
        const id=group.items[0].exam_id;
        for(const change of preview.changes.filter(c=>c.exam_id===id&&conflict(c))){
          selected.delete(change.id);
          selected.delete(change.alternative_id);
          for(const option of list(change.options))selected.delete(option.id);
        }
      }
    }else if(input.name==='change'){
      const change=preview.changes.find(c=>c.id===input.value);
      if(!change)return;
      choose(change,input.checked);
      if(change.exam_id){
        const related=preview.changes.filter(c=>c.exam_id===change.exam_id);
        if(change.kind==='exam'||change.kind==='arrangements'){
          const affected=c=>change.kind==='exam'||change.after.some(s=>s.key===c.slot_key);
          for(const row of related.filter(c=>affected(c)&&(c.kind==='field'||c.kind==='schedule'))){
            if(!input.checked){choose(row,false);selected.delete(row.alternative_id);for(const option of list(row.options))selected.delete(option.id);}
            else if(!row.locked&&!row.review_only&&!conflict(row))choose(row,true);
          }
        }else if(input.checked){
          const parent=related.find(c=>c.kind==='exam');
          if(parent)choose(parent,true);
        }
      }
    }else return;
    refreshGroupChecks();
  });
  document.addEventListener('input',event=>{
    if(event.target.id!=='school-query'||syncView)return;
    const query=event.target.value.trim(),n=invalidate();
    $('#school-options').innerHTML=query.length>=2?'<p class="school-help">正在查找…</p>':
      !query||'西交利物浦大学'.includes(query)?featured():'<p class="school-help">再输入一个字即可搜索。</p>';
    $('#school-settings-message').textContent='';
    if(query.length>=2)searchTimer=setTimeout(()=>lookup(query,n),160);
  });
  document.addEventListener('click',event=>{
    const btn=event.target.closest('[data-school],[data-school-read],[data-school-fetch],[data-school-fetch-exam]');if(!btn||btn.disabled)return;
    event.preventDefault();btn.disabled=true;
    const n=revision;
    handle(btn).catch(e=>{
      if(e.cancelled||!live(n))return;
      if(dialog().open){
        if($('#sync-step')||btn.dataset.school==='merge'||e.status===409)failure(e.message);
        else $('#school-error').textContent=e.message;
      }else settingsError(e);
    }).finally(()=>{btn.disabled=false;});
  });
  dialog().addEventListener('close',()=>{
    if(dialog().open)return;
    dialog().replaceChildren();
    if(syncView||syncResult)return;
    invalidate();preview=null;bridge.release();
  });
  root.StudySchool={open,settings,status,syncing:()=>!!syncView,leave:()=>{if(!syncView)invalidate();},receive:bridge.receive};
})(window);
