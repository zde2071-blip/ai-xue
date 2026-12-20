(function schools(root){
  'use strict';
  const desk=root.StudyDesktop;
  const sites={exams:'考试查询',courses:'教学平台',papers:'往年真题'};
  const steps={ebridge:'e-Bridge · 考试时间表',lm:'Learning Mall · 课件与老师通知',etd:'ETD · Past Exam Papers',asset:'Learning Mall · 课件原件'};
  const siteNames={ebridge:'e-Bridge',lm:'Learning Mall',etd:'ETD'};
  const statuses={ebridge:'读取考试',lm:'读取课程',etd:'查询真题',asset:'读取课程手册'};
  const siteIssue=(step,reason)=>siteNames[step]+' '+({
    session:'需重新登录',timeout:'读取超时',cancelled:'已跳过',
    unavailable:step==='ebridge'?'未找到考试表':'资料页不可用'
  }[reason]||'资料页不可用');
  const labels={handbook:'课程手册',exam:'新增考试',field:'考试信息',notice:'老师通知',material:'课件',quiz:'在线练习',paper:'往年真题',catalog:'真题库入口'};
  const dialog=()=>document.getElementById('school-dialog');
  const panel=()=>document.getElementById('school-settings');
  const xjtlu='03zmrmn05';
  const canonical=id=>id==='xjtlu'?xjtlu:id;
  let selected=null,remember=true,preview=null,revision=0,searchTimer,request,checking=false;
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
    .map(code=>code.trim().toUpperCase().replace(/\s+/g,'')).filter(code=>/^[A-Z]{2,8}\d{2,4}(?:TC|[A-Z])?$/.test(code));
  const localAliases=()=>[
    ...desk.data.data.exams.flatMap(e=>aliases(e.previous_codes)),
    ...(desk.data.data.resources||[]).filter(row=>row.kind==='handbook').flatMap(row=>aliases(row.previous_codes))
  ];
  const bridge=root.SchoolBridge.create({
    transport:native,
    courses:()=>[...new Set([...localAliases(),...desk.data.data.exams.flatMap(e=>aliases(root.ExamPreparation.code(e.course)))])].slice(0,60),
    progress:(step,phase,event)=>{
      const names={loading:'正在加载',login:'等待登录',assist:'等待打开资料页',reading:'正在读取'};
      const stage=names[phase]+' · '+(steps[step]||'学校窗口');
      let hint=phase==='login'?'请在学校窗口完成身份验证，成功后会自动继续。':
        phase==='assist'?'请在学校窗口打开考试时间表或真题检索页，资料出现后会自动继续。':
        phase==='reading'?'正在核对学校资料。确认差异后才会合入。':'正在沿用学校会话，无需手动跳转。';
      if(step==='lm'&&phase==='reading'&&Number.isInteger(event?.completed)&&Number.isInteger(event?.total))
        hint=`已读完 ${event.completed} / ${event.total} 门课，正在汇总课件与通知。`;
      const short=phase==='login'?'等待登录':phase==='assist'?'等待打开资料页':statuses[step]||'连接学校';
      if(syncView)updateSync(stage,hint,short+'…',!!steps[step]);
      else updateWorking(stage,hint,!!steps[step]);
    }
  });
  root.chrome?.webview?.addEventListener?.('message',event=>bridge.receive(event.data));
  const live=n=>n===revision;
  function invalidate(){
    revision++;clearTimeout(searchTimer);request?.abort();bridge.cancel();
    return revision;
  }
  async function local(path,data,timeout=15000){
    const controller=new AbortController();
    request=controller;
    const timer=setTimeout(()=>controller.abort(),timeout);
    try{return await api(path,data,controller.signal);}
    catch(e){
      if(controller.signal.aborted)throw Error('本机服务响应超时，请重试或重新打开 AI 学。');
      throw e;
    }finally{clearTimeout(timer);if(request===controller)request=null;}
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
  function updateWorking(stage,hint,canSkip){
    if(!dialog().open)return;
    const title=$('#sync-step'),node=$('#sync-hint'),skip=$('[data-school=skip]');
    if(title)title.textContent=stage;
    if(node)node.textContent=hint;
    if(skip)skip.disabled=!canSkip;
  }
  function updateSync(stage,hint,short,canSkip=false){
    Object.assign(syncView,{stage,hint,canSkip,short});
    updateWorking(stage,hint,canSkip);
    desk.updateStatus?.();
  }
  function working(title,stage,skip=false){
    if(syncView){
      Object.assign(syncView,{title,skip});
      updateSync(stage,'正在检查学校会话。学校要求验证时会打开登录窗口。',stage);
      if(dialog().open)showWorking();
      return;
    }
    showWorking({title,stage,skip,hint:'正在检查学校会话。学校要求验证时会打开登录窗口。'});
  }
  function showWorking({title,stage,skip,hint,canSkip}=syncView){
    display(title,`<div class="school-working" role="status" aria-live="polite">${icon('loader-circle')}<strong id="sync-step">${esc(stage)}</strong></div>
      <p class="school-help" id="sync-hint">${esc(hint)}</p>`,
      (syncView?'<button class="outline-button" data-school="cancel-sync">取消同步</button><button class="primary" data-school="close">后台同步</button>':
        '<button class="outline-button" data-school="close">取消</button>')+
      (skip?`<button class="outline-button" data-school="skip" ${canSkip?'':'disabled'}>跳过此站</button>`:''));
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
    if(!data.last_check||canonical(data.school)!==xjtlu)return '西浦 · 待同步';
    if(compact)return '西浦 · '+(!data.school_report?'已导入':data.check_partial?'部分同步':'已同步');
    const last=root.ExamCalendar.postedAt(data.last_check);
    if(!data.school_report)return '西浦 · 历史记录 '+last;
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
  function search(){
    invalidate();
    settingsBody(`<h2>学校连接</h2>
      <label class="school-input">${icon('search')}<input type="search" id="school-query" autocomplete="off"
        placeholder="搜索学校" aria-label="搜索学校" maxlength="150"></label>
      <div id="school-options"></div>${selection()?'<button class="text-button" data-school="current">取消更换</button>':''}`);
    $('#school-query')?.focus();
  }
  async function lookup(query,n){
    try{
      const {schools}=await local('/api/schools?q='+encodeURIComponent(query));
      if(!live(n)||!$('#school-options'))return;
      $('#school-options').innerHTML=schools.map(row=>`<button data-school="select" data-id="${esc(row.id)}" class="school-option">
        ${icon('graduation-cap')}<span><strong>${esc(row.name)}</strong><small>${esc([row.city,row.country,row.domain].filter(Boolean).join(' · '))}</small></span>
        ${icon('chevron-right')}</button>`).join('')||'<p class="school-help">未找到学校，请换用英文全名或学校域名。</p>';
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
    const row=(label,source,detail)=>`<div><span>${label}</span><span>${!source?'未读取':(source.partial?'部分读取 · ':'')+esc(detail)}</span></div>`;
    return `<div class="school-report">
      ${row('考试安排',ebridge,`${ebridge?.exams} 场`)}
      ${row('教学平台',lm,`${lm?.courses} 门课 · ${lm?.material} 份资料 · ${lm?.notice} 条通知`)}
      ${ebridge?.modules?row('选课清单',ebridge,`${ebridge.modules} 门课`):''}
      ${row('课程手册',ebridge||lm,`${(ebridge?.handbook||0)+(lm?.handbook||0)} 份`)}
      ${row('真题题录',etd,`${etd?.papers} 条`)}
    </div>`;
  }
  function home(success=''){
    if(!selected||!panel())return;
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
    const state=supported?(desktop?status(true).replace(/^西浦 · /,''):'需桌面端'):'手动导入';
    settingsBody(`<div class="school-connection">
      <div class="connection-row">${icon('graduation-cap')}
        <strong>${esc(supported?'西交利物浦大学':selected.school.name)}</strong><small>${esc(state)}</small></div>
      <div class="school-connection-actions">
        ${supported&&desktop?`<button class="primary" data-school="connect">同步</button>
          <button class="text-button" data-school="forget">清除登录</button>`:
          '<button class="outline-button" data-school="manual">添加考试</button>'}
        <button class="text-button" data-school="change">切换学校</button>
      </div>
      ${supported&&desktop&&!remember?'<label class="remember-school"><input type="checkbox" id="remember-school">保持登录</label>':''}
      ${supported?'':`<div class="school-sites">${links}</div><div class="school-links">${directoryLinks}
        ${selected.home?`<a href="${esc(selected.home)}" target="_blank" rel="noreferrer">学校官网 ↗</a>`:''}</div>`}
    </div>`,success);
  }
  async function settings(check=false,id=selection(),save=false){
    if(sample())return settingsBody('<p class="school-help">示例资料</p>');
    if(syncView)return settingsBody('<p class="school-help">西浦正在同步。点击底栏可查看进度。</p>');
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
      if(save&&check&&found.connector==='xjtlu'&&bridge.available())await connect();
    }catch(e){
      if(!live(n)||!panel())return;
      settingsBody(`<h2>学校连接</h2><p class="school-help">${esc(e.message)}</p>
        <button data-school="reload" data-id="${esc(id)}" data-save="${save}" class="outline-button">重试</button>
        <button data-school="change" class="quiet-action">重新选校</button>`);
    }
  }
  function occupied(){
    if(dialog().open)return true;
    if(!syncView&&!bridge.busy())return false;
    settingsError(Error('学校窗口正在处理。请先关闭已打开的学校窗口，或等当前操作完成。'));
    return true;
  }
  async function open(check=false){
    if(sample()&&check){toast('体验版使用示例资料，请在「AI 学」正式版中同步学校。');return;}
    if(dialog().open)return;
    if(syncView)return showWorking();
    if(!check&&syncResult){
      if(syncResult.error)return failure(syncResult.error);
      return drawChanges();
    }
    if(occupied())return;
    if(check&&!bridge.available())return browserHelp();
    if(!check||!selection()||selection()!==xjtlu)return root.DesktopSettings.open('school',{check});
    return connect();
  }
  async function compareHandbooks(snapshot,n){
    const guide=/module[\s_-]*(?:hand[\s_-]*book|specification)|course[\s_-]*(?:hand[\s_-]*book|syllabus)|syllabus|课程手册|教学大纲/i;
    const tasks=(snapshot.lm?.courses||[]).flatMap(row=>(row.materials||[]).filter(item=>
      guide.test(item.title)||(item.kind==='folder'&&/module information|module documents|课程信息/i.test(item.title))
    ).map(item=>({row,item})));
    if(!tasks.length)return [];
    working('核对课程手册','正在提取考试安排…');
    const failed=[];
    const deadline=performance.now()+45000;
    for(const [i,{row,item}] of tasks.entries()){
      if(!live(n))break;
      const course=row.shortname.toUpperCase().match(/^[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?/)?.[0]?.replace(/\s/g,'');
      if(!course||!['folder','resource'].includes(item.kind)||!/^[1-9]\d{0,11}$/.test(item.id))continue;
      const remaining=deadline-performance.now();
      if(remaining<=0){
        row.partial=true;
        failed.push(course+' 课程手册');
        continue;
      }
      const url=`https://core.xjtlu.edu.cn/mod/${item.kind}/view.php?id=${item.id}`;
      let missing=guide.test(item.title);
      const timer=setTimeout(()=>bridge.cancel(),remaining);
      try{
        updateSync(`${i+1} / ${tasks.length} · ${course}`,
          '正在本机读取手册中的考核原文，原件不会交给 AI。','读取课程手册…');
        const response=await bridge.invoke('fetch',{url});
        const files=response.data?.files||[];
        for(const attachment of files){
          if(!live(n))return failed;
          if(!guide.test(attachment.filename)&&!(files.length===1&&guide.test(item.title)))continue;
          if((row.handbooks?.length||0)>=12){missing=true;break;}
          const timeLeft=deadline-performance.now();
          if(timeLeft<=0){missing=true;break;}
          const result=await local('/api/schools/handbook',{course,attachment},Math.min(timeLeft,30000));
          (row.handbooks??=[]).push({id:item.id,...result});
          missing=false;
        }
      }catch(e){if(!live(n))return failed;missing=true;}
      finally{clearTimeout(timer);}
      if(missing){failed.push(course+' 课程手册');row.partial=true;}
    }
    return failed;
  }
  async function connect(){
    if(occupied())return;
    if(selection()!==xjtlu)return root.DesktopSettings.open('school',{check:true});
    if(!bridge.available())return browserHelp();
    if(navigator.onLine===false)return failure('当前处于离线状态。请连接网络后重新检查。');
    const n=invalidate();
    preview=null;syncResult=null;syncView={};
    working('正在连接西浦','正在检查学校会话…',true);
    showWorking();
    try{
      // Quick checks use the host's saved preference. No network lookup or preference round trip blocks the window.
      const result=await bridge.invoke('connect',{useSaved:true});
      if(!live(n))return;
      const snapshot=result.snapshot||{};
      const errors={...result.errors};
      const sites=Object.keys(siteNames);
      const issues=sites.filter(k=>errors[k]||!snapshot[k]).map(k=>siteIssue(k,errors[k]));
      const {ebridge,lm,etd}=snapshot;
      const hasData={
        ebridge:[ebridge?.rows,ebridge?.modules,ebridge?.handbooks].some(rows=>rows?.length),
        lm:lm?.courses?.some(row=>!row.partial||row.materials?.length||row.notices?.length),
        etd:etd?.papers?.length
      };
      if(!sites.some(k=>snapshot[k]&&(!errors[k]||hasData[k]))){
        const message=issues.join(' · ')||'学校资料页不可用，请重试。';
        finishSync({short:issues[0]||'同步失败',error:message});
        return;
      }
      const guideIssues=await compareHandbooks(snapshot,n);
      if(!live(n))return;
      const oldCodes=[...new Set((snapshot.lm?.courses||[]).flatMap(row=>(row.handbooks||[])
        .flatMap(guide=>aliases(guide.previous_codes))))].slice(0,12);
      if(oldCodes.length){
        working('正在查询曾用课程代码','ETD · Past Exam Papers',true);
        try{
          const extra=await bridge.invoke('etd',{courses:oldCodes,useSaved:true});
          const previous=extra.snapshot?.etd;
          if(extra.errors?.etd)guideIssues.push(siteIssue('etd',extra.errors.etd));
          if(!live(n))return;
          if(previous){
            const initial=snapshot.etd;
            const found=new Map([...(initial?.papers||[]),...previous.papers].map(row=>
              [JSON.stringify([row.course,row.route,row.year,row.title]),row]));
            snapshot.etd={...previous,papers:[...found.values()].slice(0,500),
              partial:!!(initial?.partial||previous.partial||found.size>500)};
          }else guideIssues.push('ETD 曾用课程代码');
        }catch(e){if(!live(n))return;guideIssues.push('ETD 曾用课程代码');}
      }
      working('核对考试与课程','正在比对本机资料…');
      updateSync('正在比对本机资料…','稍后可以选择要合入的内容。','核对资料…');
      const changes=await local('/api/schools/preview',{snapshot});
      if(!live(n))return;
      const partial=[...issues];
      if(snapshot.lm?.partial&&!errors.lm)partial.push(steps.lm);
      if(snapshot.etd?.partial&&!errors.etd)partial.push(steps.etd);
      if(snapshot.ebridge?.partial&&!errors.ebridge)partial.push(steps.ebridge);
      for(const row of snapshot.lm?.courses||[])if(row.partial)partial.push(row.shortname);
      preview={...changes,snapshot,partial:[...new Set([...guideIssues,...partial])]};
      finishSync({short:changes.changes.length?'有更新 · 待核对':partial.length?'部分读取 · 待核对':'读取完成 · 待核对'});
    }catch(e){
      if(!live(n))return;
      finishSync({short:'同步失败',error:e.message});
    }
  }
  function finishSync(result){
    syncView=null;syncResult=result;
    bridge.release();
    desk.updateStatus?.();
    if(!dialog().open)return;
    if(result.error)failure(result.error);else drawChanges();
  }
  function changeTitle(change){
    const field=root.ExamCalendar.fields[change.field];
    return [change.course,change.title,field].filter(Boolean).join(' · ');
  }
  function excerpt(change,value){
    if(!value)return '未填写';
    if(change.kind==='field')return value;
    if(change.kind==='handbook')return value.entries.map(e=>e.evidence).join('\n\n');
    if(change.kind==='exam')return [value.module_title,value.date||value.timing,value.start,value.location,value.duration,value.weight,value.scope,value.question_types,
      value.admission&&'入场 '+value.admission,value.seat&&'座位 '+value.seat,value.area,value.entrance].filter(Boolean).join(' · ');
    if(change.kind==='notice')return value.body||'正文未完整同步，请重新检查。';
    return [value.module,value.year,value.updated,value.activity==='folder'?'文件夹':'',value.access==='personal'?'仅供个人学习':''].filter(Boolean).join(' · ');
  }
  function changeItem(change){
    return `<label class="school-change ${change.locked?'locked':''}"><input type="checkbox" name="change" value="${change.id}" ${change.locked?'disabled':change.review_only?'data-review-only':'checked'}>
      <span class="change-description"><strong><span>${labels[change.kind]}</span>${esc(changeTitle(change))}</strong>
        ${change.before?`<del>${esc(excerpt(change,change.before))}</del>`:''}
        <span>${esc(excerpt(change,change.after))}</span>
        ${change.alternative?`<strong class="guide-conflict">来源有差异 · ${esc(change.alternative.source)} 显示 ${esc(change.alternative.value)}</strong>`:''}
        ${change.evidence?`<details class="guide-quote"><summary>核对原文</summary><p>${esc(change.evidence)}</p></details>`:''}
        <small>${esc(change.source)}${change.review_only?' · 场次待确认':''}${change.locked?' · 保留手动修改，学校值仅供核对':''}</small></span></label>`;
  }
  function dateChoice(c){
    const item=(id,name,date)=>`<label><input type="radio" name="date-${c.id}" value="${id}">
      <span><small>${esc(name)}</small><strong>${esc(date)}</strong></span></label>`;
    return `<fieldset class="school-dates" data-exam="${esc(c.exam_id)}" ${c.locked?'disabled':''}>
      <legend class="guide-conflict">${esc(changeTitle(c))}</legend>
      <div>${item(c.alternative_id,c.alternative.source,c.alternative.value)}${item(c.id,'课程手册',c.after)}</div>
      <div class="date-hint"><span>${c.locked?'已手动设置，保留原值。':c.before?'跳过则保留 '+esc(c.before):'跳过则日期待定'}</span>
        ${c.locked?'':`<label><input type="radio" name="date-${c.id}" value="">跳过</label>`}</div>
      ${c.evidence?`<details class="guide-quote"><summary>核对原文</summary><p>${esc(c.source)}
${esc(c.evidence)}</p></details>`:''}
    </fieldset>`;
  }
  function drawChanges(){
    const entries=preview.changes,selectable=entries.filter(c=>!c.locked);
    const files=entries.some(c=>c.kind==='material');
    const dates=entries.filter(c=>c.alternative_id),others=entries.filter(c=>!c.alternative_id);
    const alert=preview.partial.length?`<p class="notice">以下内容未完整读取。考试安排或对应的课程通知缺失时，会保留提醒。${esc(preview.partial.join('、'))}</p>`:'';
    const report=preview.school_report;
    const missing=report?.unmatched?`<p class="school-caption">${report.unmatched} 场考试缺少完整的课程资料，保留核对提醒。</p>`:'';
    display('核对学校资料',`${dates.map(dateChoice).join('')}${alert}${missing}
      <details class="school-check-report" ${preview.partial.length||!entries.length?'open':''}><summary>本次读取情况</summary>${coverage(report)}</details>
      ${others.length?`<div class="change-intro"><span>${dates.length?'其他更新':'更新'} · ${others.length} 项</span>
        <button data-school="all" class="text-button">全选 / 取消</button></div>${others.map(changeItem).join('')}`:dates.length?'':
        `<div class="no-change">${icon('circle-check')}本次读到的资料没有新变化。</div>`}
      ${files?`<label class="remember-school"><input type="checkbox" id="cache-materials" checked>同时保存选中的 Learning Mall 课件原件</label>
        <p class="school-caption">每项最多 15 MB。保存后可在课件目录开始学习，不会自动生成笔记。</p>`:''}
      <p class="school-caption">合入只改动已勾选的项目。ETD 只保存检索入口和题录。</p>`,
      `<button class="outline-button" data-school="close">取消</button>
       <button class="primary" data-school="merge">${selectable.length?'确认合入':'确认已核对'}</button>`);
  }
  async function fetchOriginal(row,n){
    const result=await bridge.invoke('fetch',{url:row.url});
    if(!result.data?.files?.length)throw Error('未能取得课件，请重新登录后重试。');
    let count=0;
    for(const attachment of result.data.files){
      if(!live(n))break;
      const response=await local('/api/schools/material',{id:row.id,etag:desk.data.data.etag,attachment},30000);
      if(response.added)count++;
    }
    return {count,partial:result.data.partial};
  }
  async function refreshMaterials(n){
    const [data,exams]=await Promise.all([local('/api/study'),local('/api/exams')]);
    if(!live(n))return;
    desk.data.data=exams;
    await desk.studyData(data);
    render();
  }
  async function merge(){
    if(!preview)return;
    const n=revision;
    const choice=$$('input[name=change]:checked:enabled,.school-dates input:checked:enabled',dialog()).map(el=>el.value).filter(Boolean);
    const download=$('#cache-materials')?.checked;
    const targets=preview.changes.filter(c=>choice.includes(c.id)&&c.kind==='material');
    const {snapshot,etag,revision:version}=preview;
    const action=$('[data-school=merge]');
    if(action)action.textContent='正在合入…';
    const result=syncResult;
    syncResult=null;
    let saved;
    try{saved=await local('/api/schools/merge',{snapshot,etag,revision:version,selected:choice},30000);}
    catch(error){if(live(n))syncResult=result;throw error;}
    if(!live(n))return;
    desk.data.data=saved;render();
    let count=0,skipped=0;
    if(download&&targets.length){
      for(const [i,change] of targets.entries()){
        if(!live(n))break;
        working('正在保存课件',`${i+1} / ${targets.length} · ${change.title}`);
        try{const result=await fetchOriginal(change.after,n);count+=result.count;skipped+=Number(result.partial);}
        catch{skipped++;}
      }
      if(!live(n))return;
      await refreshMaterials(n);
    }
    if(!live(n))return;
    dialog().close();
    const info=`已核对学校资料，合入 ${saved.applied} 项${count?'，保存 '+count+' 份原件':''}${skipped?'。'+skipped+' 项未完整下载，可在原课件中重试。':''}`;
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
    if(!keep&&!confirm('清除桌面客户端中保留的学校登录态？已导入的资料会保留。')){home();return;}
    const checkbox=$('#remember-school');
    if(checkbox)checkbox.disabled=true;
    for(const button of $$('.school-connection-actions button'))button.disabled=true;
    try{
      const response=await bridge.invoke(keep?'retain':'forget');
      if(!live(n))return;
      remember=keep&&response.remember===true;
      home(remember?'已保持登录':'已清除登录');
    }catch(e){if(live(n)){home();settingsError(e);}}
  }
  async function handle(btn){
    const action=btn.dataset.school;
    if(action==='close'){dialog().close();return;}
    if(action==='cancel-sync'&&syncView){
      syncView=null;syncResult=null;
      invalidate();bridge.release();desk.updateStatus?.();
      dialog().close();return;
    }
    if(syncView&&!['skip','connect'].includes(action))return;
    if(action==='manual'){
      if(dialog().open)dialog().close();
      if(root.DesktopSettings?.tab())root.DesktopSettings.hide();
      return root.ExamCalendar.edit(null);
    }
    if(action==='skip'){bridge.skip();return;}
    if(action==='manage'||action==='retry'){
      syncResult=null;desk.updateStatus?.();
      dialog().addEventListener('close',()=>open(action==='retry').catch(e=>toast(e.message)),{once:true});
      dialog().close();return;
    }
    if(action==='change')return search();
    if(action==='current')return settings();
    if(action==='reload')return settings(checking,btn.dataset.id,btn.dataset.save==='true');
    if(action==='lookup')return lookup($('#school-query').value.trim(),invalidate());
    if(action==='all'){
      const checks=$$('input[name=change]:enabled:not([data-review-only])',dialog()),next=checks.some(c=>!c.checked);
      checks.forEach(c=>{c.checked=next;});
      if(!next)for(const box of $$('input[data-review-only],.school-dates input',dialog()))box.checked=false;
      return;
    }
    if(action==='select')return settings(checking,btn.dataset.id,true);
    if(action==='forget')return preference(false);
    if(action==='connect')return connect();
    if(action==='merge')return merge();
    if(btn.dataset.schoolRead)return resource(btn.dataset.schoolRead);
    if(btn.dataset.schoolFetch)return resource(btn.dataset.schoolFetch,true);
  }
  document.addEventListener('change',event=>{
    if(event.target.id==='remember-school')preference(event.target.checked);
    const dateGroup=event.target.closest('.school-dates');
    if(dateGroup&&preview&&event.target.checked&&event.target.value){
      const parent=preview.changes.find(c=>c.exam_id===dateGroup.dataset.exam&&c.kind==='exam');
      if(parent)dialog().querySelector(`input[name=change][value="${parent.id}"]`).checked=true;
    }
    if(event.target.name==='change'&&preview){
      const changed=preview.changes.find(c=>c.id===event.target.value);
      if(!changed?.exam_id)return;
      if(changed.kind==='exam'&&!event.target.checked){
        for(const group of $$('.school-dates',dialog()))if(group.dataset.exam===changed.exam_id)
          for(const radio of $$('input',group))radio.checked=false;
      }
      for(const box of $$('input[name=change]:enabled',dialog())){
        const c=preview.changes.find(r=>r.id===box.value);
        if(c?.exam_id!==changed.exam_id)continue;
        if(changed.kind==='exam'&&c.kind==='field'&&(!c.review_only||!event.target.checked))box.checked=event.target.checked;
        if(changed.kind==='field'&&event.target.checked&&c.kind==='exam')box.checked=true;
      }
    }
  });
  document.addEventListener('input',event=>{
    if(event.target.id!=='school-query'||syncView)return;
    const query=event.target.value.trim(),n=invalidate();
    $('#school-options').innerHTML=query.length>=2?'<p class="school-help">正在查找…</p>':'';
    $('#school-settings-message').textContent='';
    if(query.length>=2)searchTimer=setTimeout(()=>lookup(query,n),160);
  });
  document.addEventListener('click',event=>{
    const btn=event.target.closest('[data-school],[data-school-read],[data-school-fetch]');if(!btn||btn.disabled)return;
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
  root.StudySchool={open,settings,status,leave:()=>{if(!syncView)invalidate();},receive:bridge.receive};
})(window);
