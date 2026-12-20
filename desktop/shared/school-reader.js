function readSchool(job){
  'use strict';
  // Native code checks the top-level origin before every call and again before use.
  // No credential, raw response HTML, arbitrary link or browser state crosses the bridge.
  if(window.top!==window||location.origin!==job.origin)return {state:'unavailable'};
  if(document.readyState==='loading')return {state:'wait'};
  const authenticationHosts=job.authenticationHosts;
  const isAuthentication=url=>url.protocol==='https:'&&!url.port&&
    !url.username&&!url.password&&authenticationHosts.includes(url.hostname);
  if(job.authenticationProbe||authenticationHosts&&isAuthentication(new URL(location.href))){
    // An identity provider may briefly render an auto-submit form with hidden inputs.
    const prompt=[...document.querySelectorAll('input')].some(input=>{
      if(input.disabled||!['text','email','password','tel','number'].includes(input.type)||
         !input.getClientRects().length||input.closest('[hidden],[aria-hidden=true]')||
         window.getComputedStyle(input).visibility!=='visible'||
         input.checkVisibility?.({opacityProperty:true,visibilityProperty:true})===false)return false;
      if(input.type==='email'||input.type==='password')return true;
      return ['autocomplete','name','id','placeholder','aria-label'].some(attr=>
        /user(?:name|id)?|login|account|email|otp|code|captcha|verification|学号|工号|账号|用户名|邮箱|验证码/i
          .test(input.getAttribute(attr)||''));
    });
    const loginPage=/^\/esc-sso\/login\/page\/?$/.test(location.pathname)&&
      new URL(location.href).hostname==='uim.xjtlu.edu.cn';
    return {state:prompt||loginPage?'login':'wait'};
  }
  // A native authentication probe that races a navigation must never run the business reader.
  if(!job.step)return {state:'wait'};
  const key=Symbol.for('ai-xue.school.'+job.request+'.'+job.step);
  const state=window[key]??={visited:false,pending:false};
  function checkpoint(result,force=false){
    const now=Date.now();
    if(!force&&now-(state.savedAt||0)<2000)return result;
    let partial;
    if(state.learning?.courses.length){
      partial={...state.learning,partial:true,courses:state.learning.courses.map(row=>
        state.completed.has(row.id)?row:{...row,partial:true})};
    }else if(state.catalog&&state.found?.size){
      partial={catalog:state.catalog,papers:[...state.found.values()].slice(0,500),partial:true};
    }else if(state.bridgeTable||state.extras?.modules.size||state.extras?.handbooks.size){
      partial={...state.bridgeTable,modules:[...state.extras.modules],
        handbooks:[...state.extras.handbooks.values()],partial:true};
    }
    if(partial){state.savedAt=now;return {...result,partial};}
    return result;
  }
  if(state.result){const value=state.result;delete window[key];return value;}
  if(state.pending){
    if(state.learning&&Date.now()>=state.learningDeadline){
      state.stopLearning=true;
      return checkpoint({state:'unavailable',reason:state.learningError==='session'?'session':'timeout'},true);
    }
    return checkpoint({state:'working',...(state.learning?{completed:state.completed.size,total:state.learning.courses.length}:{})});
  }
  const all=(el,selector)=>[...el.querySelectorAll(selector)];
  const clean=(value,n=400)=>String(value||'').replace(/\s+/g,' ').trim().slice(0,n);
  const label=node=>clean(node?.innerText||node?.textContent);
  const visible=el=>el&&!el.disabled&&el.getAttribute('aria-disabled')!=='true'&&
    el.getClientRects().length&&!el.closest('[hidden],[aria-hidden=true]');
  const exact=value=>clean(value).replace(/\s+/g,'').toLowerCase();
  const number=value=>/^[1-9]\d{0,11}$/.test(String(value));
  const code=value=>clean(value).toUpperCase().match(/^([A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)(?![A-Z0-9])/)?.[1].replace(/\s/g,'');
  function site(raw,base=location.href){
    try{
      if(!raw)return null;
      const url=new URL(raw,base);
      return url.origin===job.origin&&!url.username&&!url.password?url:null;
    }catch{return null;}
  }
  function start(fn){
    state.pending=true;
    fn().then(data=>{
      state.result={state:'done',data,...(state.learningError?{reason:state.learningError}:{})};
    },error=>{
      state.stopLearning=true;
      const reason=readReason(error);
      state.result=checkpoint({state:'unavailable',reason:reason==='session'?reason:state.learningError||reason},true);
    });
    return {state:'working'};
  }
  // Follow only the school's own sign-in entry. Never read credentials, submit a form,
  // choose an account, accept consent or interact with a second factor.
  function signIn(){
    const prompt=document.querySelector('form#login,input[type=password],input[autocomplete=one-time-code],body.notloggedin,#page-login-index');
    const loginLabel=/^(?:(?:login (?:with|via) |sign in (?:with|via) )?(?:xjtlu|sso|xjtlu sso|single sign[- ]on|统一身份认证|学校统一认证)(?: account| login| sign in|登录)?)$/i;
    // On e-Bridge "SSO LOGIN" is a tab. The actual navigation control is a
    // separate, non-submit button in its pane. The manual form stays untouched.
    if(job.step==='ebridge'){
      const reentry=all(document,'a[href]').find(el=>visible(el)&&
        /^\/urd\/sits\.urd\/run\/siw_lgn$/i.test(site(el.getAttribute('href'))?.pathname||''));
      if(/automatic logout/i.test(document.title||'')&&onceClick(reentry,'ebridge:reentry'))return {state:'wait'};
      const openID=document.querySelector('#OpenIDButton');
      if(visible(openID)&&!openID.closest('form')?.querySelector('input[type=password],input[type=email],input[type=text]')&&
        onceClick(openID,'ebridge:sso'))return {state:'wait'};
      const tabs=all(document,'[role=tab]').filter(el=>/^sso login$/i.test(label(el)||el.title));
      const available=all(document,'[role=tabpanel] input[type=button]').filter(el=>{
        const pane=el.closest('[role=tabpanel]');
        return el.getAttribute('value')==='XJTLU Account'&&!el.disabled&&el.getClientRects().length&&
          !pane.querySelector('input[type=password],input[type=email],input[type=text],input[autocomplete=one-time-code]');
      });
      if(tabs.length===1&&available.length===1&&onceClick(available[0],'ebridge:sso')){
        state.sso=Date.now();return {state:'wait'};
      }
      if(tabs.length===1&&!state.tab&&!state.sso&&(job.redirects||0)<9){
        state.tab=Date.now();
        const tab=tabs[0].querySelector('a[href^="#"]');
        if(tab&&tabs[0].getAttribute('aria-selected')!=='true')tab.click();
        return {state:'wait'};
      }
      if(state.tab&&!state.sso&&Date.now()-state.tab<1500)return {state:'wait'};
    }
    const links=all(document,'a[href]').filter(el=>{
      if(!el.getClientRects().length||el.closest('[role=tab]')||el.getAttribute('href').startsWith('#'))return false;
      const href=el.getAttribute('href'), url=site(href);
      if(url&&/^\/auth\/saml2\/login\.php$/i.test(url.pathname))return true;
      if(!loginLabel.test(label(el)))return false;
      try{
        const link=new URL(href,location.href);
        const knownIdentity=authenticationHosts?isAuthentication(link):link.protocol==='https:'&&
          !link.port&&(/\.xjtlu\.edu\.cn$/.test(link.hostname)||link.hostname==='login.microsoftonline.com');
        return link.href!==location.href&&!link.username&&!link.password&&(!!url||knownIdentity);
      }catch{return false;}
    });
    const buttons=all(document,'button[type=button],[role=button]:not(a)').filter(el=>
      !el.disabled&&el.getClientRects().length&&!el.closest('form')&&loginLabel.test(label(el)));
    const entry=links.find(el=>el.getClientRects().length&&site(el.getAttribute('href'))?.pathname==='/auth/saml2/login.php')||
      (links.length+buttons.length===1?(links[0]||buttons[0]):null);
    if(entry&&!state.sso&&onceClick(entry,'sso',{auth:true})){
      state.sso=Date.now();
      return {state:'wait'};
    }
    if(state.sso&&Date.now()-state.sso<2200)return {state:'wait'};
    if(prompt||entry){
      return waiting('session');
    }
    return null;
  }
  function onceClick(el,key,{auth=false}={}){
    if(!visible(el))return false;
    const persistKey='ai-xue.click.'+job.step;
    if(!state.clicks){
      state.clicks=new Set();
      try{
        const previous=JSON.parse(sessionStorage.getItem(persistKey));
        if(previous?.request===job.request)state.clicks=new Set(previous.keys);
      }catch{}
    }
    if(state.clicks.has(key))return false;
    const href=el.getAttribute('href');
    const scripted=href&&(job.step==='ebridge'?/^javascript:/i.test(href):/^javascript:\s*(?:void\(0\))?;?$/i.test(href));
    if(href&&!scripted){
      let url;
      try{url=new URL(href,el.ownerDocument?.URL||location.href);}catch{return false;}
      if(!site(url)&&!(auth&&authenticationHosts&&isAuthentication(url)))return false;
      if(href!=='#'&&url.href===(el.ownerDocument?.URL||location.href))return false;
    }
    state.clicks.add(key);
    try{sessionStorage.setItem(persistKey,JSON.stringify({request:job.request,keys:[...state.clicks]}));}catch{}
    el.click();return true;
  }
  function waiting(reason='unavailable'){
    state.waiting??=Date.now();
    return Date.now()-state.waiting>=12000?{state:'unavailable',reason}:{state:'wait'};
  }
  const programName=/^(?:academic\s*[-–—:]\s*)?program(?:me)? and modules?$/i;
  const handbookName=/^(?:module handbook(?:\s*[-:：]\s*[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)?|[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?\s*[-:：]?\s*module handbook)$/i;
  function bridgeExtras(doc, result, pageTitle=''){
    const shown=node=>!node.closest('[hidden],[aria-hidden=true]')&&
      (!doc.defaultView||node.getClientRects().length);
    const headings=all(doc,'h1,h2,h3,h4,caption,[aria-current=page]').filter(shown).map(label);
    const named=pattern=>pattern.test(pageTitle)||headings.some(value=>pattern.test(value));
    if(named(programName)){
      for(const table of all(doc,'table').filter(shown)){
        const lines=[...table.rows];
        const moduleColumn=cell=>/^(?:module(?:code)?|coursecode|课程代码)$/.test(exact(label(cell)));
        const header=lines.findIndex(row=>[...row.cells].some(moduleColumn));
        if(header<0||[...lines[header].cells].some(cell=>/^seat/.test(exact(label(cell)))))continue;
        const col=[...lines[header].cells].findIndex(moduleColumn);
        for(const row of lines.slice(header+1)){
          if(!shown(row)||!row.cells[col])continue;
          const module=code(label(row.cells[col]));
          if(module&&result.modules.size<100)result.modules.add(module);
        }
      }
    }
    if(!named(handbookName))return;
    const area=doc.querySelector('main,[role=main],#content');
    if(!area||!shown(area)||area.querySelector('input[type=password],input[autocomplete=one-time-code]'))return;
    const copy=area.cloneNode(true);
    all(copy,'script,style,form,iframe,nav,[hidden],[aria-hidden=true]').forEach(node=>node.remove());
    all(copy,'br,p,li,tr,h1,h2,h3,h4').forEach(node=>node.append('\n'));
    all(copy,'th,td').forEach(node=>node.append('  '));
    const content=copy.textContent.trim().slice(0,16000);
    const module=code(content.match(/\bmodule code\s*[:：]?\s*([A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)\b/i)?.[1]||
      [pageTitle,...headings].find(value=>handbookName.test(value)&&/\d/.test(value))?.replace(/^module handbook\s*[-:：]\s*/i,''));
    if(module&&result.handbooks.size<8)result.handbooks.set(module,{course:module,text:content});
  }
  function bridgeResult(docs,table,reason){
    const extras=state.extras??={modules:new Set(),handbooks:new Map()};
    const finish=()=>({...table,...(extras.modules.size?{modules:[...extras.modules]}:{}),
      ...(extras.handbooks.size?{handbooks:[...extras.handbooks.values()]}:{})});
    const collect=(doc,links)=>{
      for(const link of all(doc,'a[href]')){
        const title=clean(link.getAttribute('aria-label')||label(link));
        const academic=/^academic$/i.test(title)&&!!link.closest('[role=menubar]');
        if(!academic&&!programName.test(title)&&!handbookName.test(title))continue;
        const href=link.getAttribute('href');
        const base=pageURLs.get(doc)||doc.URL||location.href;
        const url=site(href,base);
        if(url&&href&&!href.startsWith('#')&&url.href!==base&&!url.hash&&
          /^\/urd\/sits\.urd\/run\/siw_(?:portal\.url|[\w.-]*m(?:od|hb)[\w.-]*)$/i.test(url.pathname))
          links.set(url.href,title);
      }
    };
    const links=new Map();
    for(const doc of docs){
      bridgeExtras(doc,extras);
      collect(doc,links);
    }
    if(!table&&!reason)return;
    if(table)state.bridgeTable=table;
    if(reason)state.learningError=reason;
    if(!links.size){
      if(!table&&!extras.modules.size&&!extras.handbooks.size)return {state:'unavailable',reason};
      return {state:'done',data:finish(),...(reason?{reason}:{})};
    }
    return start(async()=>{
      const visited=new Set();
      for(let depth=0;depth<3&&links.size&&visited.size<12;depth++){
        const current=[...links].filter(([url])=>!visited.has(url)).slice(0,12-visited.size);
        links.clear();
        await Promise.all(current.map(async ([url,title])=>{
          visited.add(url);
          try{
            const doc=await dom(await get(url,{redirect:'error'},2500));
            bridgeExtras(doc,extras,title);
            collect(doc,links);
          }catch{
            if(!state.learningError)state.learningError='bridge-extras';
          }
        }));
      }
      if(!table&&!extras.modules.size&&!extras.handbooks.size)throw Error('NO_EXAM');
      return {...finish(),...(state.learningError?{partial:true}:{})};
    });
  }
  function exams(){
    const fields=['Module Code','Module Title','Date','Day','Admission Time (UTC+8)','Exam Start Time (UTC+8)','Exam Duration','Exam Room/Campus','Seat No.','Area','Entrance'];
    const aliases=[
      'modulecode coursecode 课程代码 课程编号 模块代码 模块编号',
      'moduletitle modulename coursetitle coursename 课程名称 课程标题 模块名称 模块标题',
      'date examdate examinationdate 日期 考试日期','day weekday 星期',
      'admission admissiontime examadmissiontime 入场 入场时间',
      'starttime examstarttime examinationstarttime 开始时间 考试开始时间 开考时间',
      'duration examduration examinationduration durationhours durationhrs durationminutes durationmins 时长 考试时长',
      'examroomcampus examinationroomcampus examroom examinationroom examvenue examinationvenue venue room 考场 考试地点',
      'seatno seatnumber seat 座位号 座位编号','area examarea 区域 考试区域',
      'entrance entrancegate 入口 入场入口','endtime examendtime examinationendtime 结束时间 考试结束时间'
    ].map(value=>value.split(' '));
    const header=value=>value.normalize('NFKC').toLowerCase()
      .replace(/\(\s*(?:utc|gmt|cst)(?:\s*[+-]\s*\d{1,2}(?::?\d{2})?)?\s*\)/g,'')
      .replace(/[\s\p{P}\p{S}]/gu,'');
    const empty=value=>!/(?:\bif\b|如果|尚未公布|待公布|not yet published)/i.test(value)&&
      /\bno (?:scheduled )?(?:exams?|examinations?)(?:\b|$)|\b(?:no|0|zero) (?:scheduled )?examinations?\b|(?:没有|暂无)\s*(?:已安排的?)?\s*考试|0\s*场\s*(?:已安排的)?考试/i.test(value);
    const minutes=value=>{
      const time=value.match(/^(上午|下午)?\s*(\d{1,2})[:：]([0-5]\d)(?::[0-5]\d)?\s*(am|pm)?$/i);
      if(!time)return null;
      const hour=Number(time[2]),period=time[1]||time[4]?.toLowerCase();
      if(period&&(hour<1||hour>12)||!period&&hour>23)return null;
      return (period?hour%12+(['pm','下午'].includes(period)?12:0):hour)*60+Number(time[3]);
    };
    const docs=[document];
    for(const frame of all(document,'iframe')){
      try{if(frame.contentDocument&&frame.contentWindow.location.origin===location.origin)docs.push(frame.contentDocument);}catch{}
    }
    let fallback;
    const timetable={headers:fields,rows:[]};
    let foundTable=false;
    for(const doc of docs){
      const headings=all(doc,'h1,h2,h3,h4,caption,[aria-current=page]').map(label);
      const examPage=headings.some(title=>/exam(?:ination)? timetable|考试时间表|考试安排/i.test(title));
      const enrollment=headings.some(title=>programName.test(title)||handbookName.test(title));
      for(const table of all(doc,'table')){
        if(table.closest('[hidden],[aria-hidden=true]')||!table.getClientRects().length)continue;
        const lines=[...table.rows];
        let columns;
        const index=lines.findIndex(tr=>{
          const cells=[...tr.cells].map(cell=>header(label(cell)));
          columns=aliases.map(names=>cells.findIndex(value=>names.includes(value)));
          return columns[0]>=0&&(columns[2]>=0||columns[1]>=0);
        });
        if(index<0||(columns[2]<0&&enrollment&&!examPage))continue;
        const rows=[];
        let partial=false,explicitEmpty=false;
        for(const tr of lines.slice(index+1)){
          if(!visible(tr)||!label(tr)||tr.closest('tfoot'))continue;
          if(tr.cells.length===1&&empty(label(tr))){explicitEmpty=true;continue;}
          if(tr.cells.length===1&&/^(?:no (?:results|records|data)|暂无数据)[.!。]?$/i.test(label(tr))){
            explicitEmpty=true;continue;
          }
          if(rows.length>=300){partial=true;break;}
          const module=label(tr.cells[columns[0]]);
          if(aliases[0].includes(header(module)))continue;
          if(!code(module)){partial=true;continue;}
          const values=columns.slice(0,fields.length).map(col=>clean(label(tr.cells[col]),250));
          if(/^\d+(?:\.\d+)?$/.test(values[6])){
            const durationHeader=header(label(lines[index].cells[columns[6]]));
            if(/hours|hrs/.test(durationHeader))values[6]+=' hours';
            if(/minutes|mins/.test(durationHeader))values[6]+=' min';
          }
          if(!values[6]){
            const start=minutes(values[5]),end=minutes(label(tr.cells[columns[11]]));
            if(start!==null&&end!==null&&end!==start)values[6]=((end-start+1440)%1440)+' min';
          }
          rows.push(values);
        }
        if(!rows.length&&!explicitEmpty&&!empty(label(table)))continue;
        const data={headers:fields,rows,...(partial||columns[2]<0&&rows.length?{partial:true}:{})};
        if(examPage||columns[8]>=0||columns[7]>=0){
          foundTable=true;
          timetable.rows.push(...rows.slice(0,300-timetable.rows.length));
          if(data.partial||timetable.rows.length>=300)timetable.partial=true;
          continue;
        }
        if(!enrollment&&(columns[2]>=0||!rows.length))fallback??=data;
      }
      if(!fallback&&examPage&&all(doc,'p,[role=status],.alert,.message,h1,h2,h3,h4')
        .some(el=>el.getClientRects().length&&empty(label(el))))fallback={headers:fields,rows:[]};
    }
    if(foundTable)return bridgeResult(docs,timetable);
    if(fallback&&!fallback.rows.length)return bridgeResult(docs,fallback);
    const controls=docs.flatMap(doc=>all(doc,'a, button, [role=link], [role=button], [role=menuitem],.panel-title,.accordion-toggle,.nav-link')).filter(visible);
    const simplified=el=>clean(el.getAttribute('aria-label')||label(el)).replace(/^[^\p{L}]+|[^\p{L}]+$/gu,'');
    const item=controls.find(x=>/^(?:my )?(?:exam(?:ination)? timetable|考试时间表|我的考试安排)$/i.test(simplified(x)));
    if(item&&onceClick(item,'exam:timetable')){
      bridgeResult(docs);
      return waiting('no-exam');
    }
    const menuTimetable=docs.flatMap(doc=>all(doc,'[role=menubar] a[role=menuitem][href]'))
      .find(x=>visible(x)&&/^(?:timetables?|时间表|時間表)$/i.test(simplified(x)));
    if(menuTimetable){
      bridgeResult(docs);
      const dest=site(menuTimetable.getAttribute('href'),menuTimetable.ownerDocument?.URL);
      if(dest&&/^\/urd\/sits\.urd\/run\/siw_portal\.url$/i.test(dest.pathname)&&
        onceClick(menuTimetable,'menubar:timetables'))return waiting('no-exam');
    }
    const expand=document.getElementById?.('sv-sidebar-expand');
    if(expand&&expand.getAttribute('aria-expanded')==='false'){
      bridgeResult(docs);
      if(onceClick(expand,'sidebar:expand'))return waiting('no-exam');
    }
    if(fallback)return bridgeResult(docs,fallback);
    bridgeResult(docs);
    for(const pattern of [/^(?:exams?(?: and results)?|examinations?(?: and assessments?)?|assessments?|考试安排|考试)$/i,
                         /^(?:timetables?|时间表|時間表)$/i,
                         /^(?:students?(?: home| portal| services)?|my (?:study|studies)|academic (?:services|records)|学生服务)$/i]){
      const parent=controls.find(el=>pattern.test(simplified(el))&&el.getAttribute('aria-expanded')!=='true');
      if(parent&&onceClick(parent,'parent:'+simplified(parent)))break;
    }
    const wait=waiting('no-exam');
    return wait.state==='unavailable'?bridgeResult(docs,undefined,wait.reason):wait;
  }
  const deadlines=new WeakMap();
  function readReason(error){
    return {
      SESSION_EXPIRED:'session',REQUEST_TIMEOUT:'timeout',NO_EXAM:'no-exam',
      NO_FILES:'no-files',FILE_ROUTE:'file-route',FILE_TYPE:'file-type',FILE_SIZE:'file-size'
    }[error?.message]||'unavailable';
  }
  function learningFailure(error,row){
    row.partial=true;
    const reason=readReason(error);
    if(reason==='session'||!state.learningError||state.learningError==='unavailable')
      state.learningError=reason;
    if(reason==='session')throw error;
  }
  async function get(raw,options={},timeout=job.step==='ebridge'?4000:8000){
    const url=site(raw);if(!url)throw Error('PAGE_UNAVAILABLE');
    const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),timeout);
    const deadline=Date.now()+timeout;
    try{
      // Moodle AJAX calls must not follow an SSO redirect. File activities may
      // redirect inside Core from their activity page to pluginfile.php.
      const redirect=options.redirect||(job.step==='lm'&&!options.method?'follow':'manual');
      const res=await fetch(url,{...options,redirect,credentials:'same-origin',mode:'same-origin',cache:'no-store',signal:ctl.signal});
      const final=site(res.url||url.href);
      if(res.type==='opaqueredirect'||res.status===401||res.status===403&&options.method==='POST'||
        /^\/login(?:\/|$)/i.test(final?.pathname||''))throw Error('SESSION_EXPIRED');
      if(!res.ok||!final)throw Error('PAGE_UNAVAILABLE');
      deadlines.set(res,deadline);
      return res;
    }catch(error){
      if(ctl.signal.aborted)throw Error('REQUEST_TIMEOUT');
      if(['SESSION_EXPIRED','PAGE_UNAVAILABLE'].includes(error.message))throw error;
      throw Error('PAGE_UNAVAILABLE');
    }finally{clearTimeout(timer);}
  }
  async function bytes(res,max){
    if(Number(res.headers.get('Content-Length'))>max)throw Error('FILE_SIZE');
    if(!res.body)throw Error('NO_FILES');
    const stream=res.body.getReader(),chunks=[];
    let total=0,expired=false;
    const timer=setTimeout(()=>{expired=true;stream.cancel().catch(()=>{});},Math.max(0,(deadlines.get(res)??Date.now()+8000)-Date.now()));
    try{
      for(;;){
        const {value,done}=await stream.read();if(done)break;
        total+=value.length;
        if(total>max){await stream.cancel();throw Error('FILE_SIZE');}
        chunks.push(value);
      }
      if(expired)throw Error('REQUEST_TIMEOUT');
    }finally{clearTimeout(timer);stream.releaseLock();}
    const data=new Uint8Array(total);
    let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
    return data;
  }
  async function dom(res){
    const raw=new TextDecoder().decode(await bytes(res,4*1024*1024));
    const doc=new DOMParser().parseFromString(raw,'text/html');
    if(doc.querySelector('form#login,body.notloggedin,#page-login-index'))throw Error('SESSION_EXPIRED');
    pageURLs.set(doc,res.url||location.href);
    return doc;
  }
  const pageURLs=new WeakMap();
  const pageLink=(doc,link)=>site(link.getAttribute('href'),pageURLs.get(doc));
  function name(el){
    const copy=(el.querySelector('.instancename,.activityname')||el).cloneNode(true);
    all(copy,'.accesshide,.sr-only,.visually-hidden,.badge,[aria-hidden=true]').forEach(e=>e.remove());
    return label(copy);
  }
  const announce=/announcement|news forum|course news|通知|公告|课程新闻/i;
  const handbook=/module[\s_-]*(?:hand[\s_-]*book|specification)|course[\s_-]*(?:hand[\s_-]*book|syllabus)|syllabus|课程手册|教学大纲/i;
  const courseRegion='#region-main,.course-content,[data-region=course-content]';
  const sectionLimit=60;
  const materialLimit=2000;
  const documentFile=/^[^\\/:*?"<>|\x00-\x1f]{1,140}\.(pdf|pptx?|docx?|png|jpe?g|webp|md|txt)$/i;
  const mediaFile=/\.(mp4|mov|m4v|webm|avi|mkv|mp3|wav|ogg|m4a|flac|wmv)(?:$|[?#])/i;
  function folderFiles(doc,area=doc){
    const files=new Set();
    for(const node of all(area,'a[href]')){
      const link=plugin(node.getAttribute('href'),pageURLs.get(doc));
      if(!link)continue;
      try{
        const name=pluginFilename(link);
        if(documentFile.test(name))files.add(name);
      }catch{}
    }
    return [...files];
  }
  async function readCourse(row){
    const forums=new Set(),activities=new Map();
    const sections=new Set(['/course/view.php?id='+row.id]);
    try{
      for(const path of sections){
        if(state.stopLearning)return;
        let page;
        try{page=await dom(await get(path));}
        catch(error){learningFailure(error,row);continue;}
        const area=page.querySelector(courseRegion)||page;
        if(area===page&&!page.querySelector('li.activity,[data-activityname]'))
          learningFailure(Error('PAGE_UNAVAILABLE'),row);
        for(const link of all(area,'a[href]')){
          const url=pageLink(page,link);if(!url)continue;
          const id=url.searchParams.get('id'), currentSection=url.searchParams.get('section');
          let sectionPath='';
          if(url.pathname==='/course/view.php'&&id===row.id&&/^\d{1,4}$/.test(currentSection||'')){
            sectionPath='/course/view.php?id='+id+'&section='+currentSection;
          }else if(url.pathname==='/course/section.php'&&number(id)){
            sectionPath='/course/section.php?id='+id;
          }
          if(sectionPath&&!sections.has(sectionPath)){
            if(sections.size<sectionLimit)sections.add(sectionPath);else row.partial=true;
          }
          const kind=/^\/mod\/(resource|folder|forum|quiz)\/view\.php$/.exec(url.pathname)?.[1];
          const title=name(link);
          if(!kind||!number(id)||!title)continue;
          if(kind==='forum'){
            const activity=link.closest('.activity,[data-activityname]')||link;
            if(announce.test(title)||announce.test(activity.getAttribute('data-activityname')||''))forums.add(id);
            continue;
          }
          const activity=link.closest('.activity,[data-activityname]')||link;
          if(kind==='quiz'&&!/\b(?:mock|practice|sample)[\s_-]+quiz\b/i.test(title))continue;
          if(kind==='resource'&&(mediaFile.test(title)||activity.querySelector('video,audio')))continue;
          const section=activity.closest('li.section,.course-section,[data-for=section]');
          const heading=section?.querySelector('.sectionname,.section-title,[data-for=section_title],h2,h3,h4')||
            area.querySelector('h2.sectionname,h2.section-title');
          const description=clean(label(heading),250);
          const key=kind+':'+id, previous=activities.get(key);
          if(previous){
            if(!previous.section&&description)previous.section=description;
            continue;
          }
          const updated=clean(activity.querySelector('time[datetime]')?.getAttribute('datetime')||activity.getAttribute('data-timemodified'),100);
          const files=folderFiles(page,activity);
          const item={kind,id,title,updated,...(description?{section:description}: {})};
          if(files.length)item.files=files.slice(0,500);
          if(files.length>500)row.partial=true;
          if(row.materials.length<materialLimit){
            activities.set(key,item);
            row.materials.push(item);
          }else row.partial=true;
        }
      }
      const posts=new Map();
      for(const id of forums){
        // Fetch only numbered pages of the same announcement forum. Never replay
        // arbitrary pagination URLs, which can include login/session parameters.
        const pages=new Set([0]);
        for(const page of pages){
          if(state.stopLearning)return;
          let forum;
          try{forum=await dom(await get('/mod/forum/view.php?id='+id+(page?'&page='+page:'')));}
          catch(error){learningFailure(error,row);continue;}
          let found=false;
          for(const link of all(forum,'a[href]')){
            const url=pageLink(forum,link);
            if(!url)continue;
            if(url.pathname==='/mod/forum/view.php'&&url.searchParams.get('id')===id){
              const next=url.searchParams.get('page');
              if(next&&/^\d+$/.test(next)&&!pages.has(Number(next))){
                if(pages.size>=10||posts.size>=100)row.partial=true;
                else pages.add(Number(next));
              }
              continue;
            }
            if(url.pathname!=='/mod/forum/discuss.php')continue;
            const d=url.searchParams.get('d');
            if(!number(d)||!label(link))continue;
            found=true;
            if(posts.has(d))continue;
            if(posts.size>=100){row.partial=true;break;}
            posts.set(d,label(link));
          }
          if(!found&&!forum.querySelector('[data-region=forum-discussion-list],.forumnodiscuss,.forumheaderlist'))row.partial=true;
        }
      }
      async function readPost([id,title]){
        try{
          const thread=await dom(await get('/mod/forum/discuss.php?d='+id));
          const post=thread.querySelector('article[data-post-id],.forumpost,article')||thread;
          const text=post.querySelector('[data-region=post-content],.post-content-container,.posting.fullpost,.post-content,.posting');
          if(!text){row.partial=true;return;}
          const copy=text.cloneNode(true);
          all(copy,'script,style,form,iframe,.post-actions').forEach(node=>node.remove());
          all(copy,'img[alt]').forEach(node=>node.replaceWith(node.getAttribute('alt')));
          all(copy,'br').forEach(node=>node.replaceWith('\n'));
          all(copy,'p,div,li,h1,h2,h3,h4,h5,h6,tr,blockquote').forEach(node=>node.append('\n'));
          all(copy,'th,td').forEach(node=>node.append('  '));
          const body=copy.textContent.replace(/[ \t]+/g,' ').replace(/\n\s*\n/g,'\n').trim();
          state.noticeBytes??=0;
          const size=new TextEncoder().encode(body).length;
          if(!body||body.length>200000||state.noticeBytes+size>6*1024*1024){row.partial=true;return;}
          state.noticeBytes+=size;
          const updated=clean(post.querySelector('time[datetime]')?.getAttribute('datetime'),100);
          return {id,title,updated,body};
        }catch(error){learningFailure(error,row);}
      }
      // Preserve discussion order even when individual pages finish out of sequence.
      const entries=[...posts];
      for(let i=0;i<entries.length;i+=3){
        if(state.stopLearning)return;
        const batch=await Promise.all(entries.slice(i,i+3).map(readPost));
        row.notices.push(...batch.filter(Boolean));
      }
      const folders=row.materials.filter(item=>item.kind==='folder');
      for(let i=0;i<folders.length;i+=3){
        if(state.stopLearning)return;
        await Promise.all(folders.slice(i,i+3).map(async item=>{
          try{
            const folder=await dom(await get('/mod/folder/view.php?id='+item.id));
            const files=[...new Set([...(item.files||[]),...folderFiles(folder)])];
            if(files.length)item.files=files.slice(0,500);
            if(files.length>500)row.partial=true;
            const guide=files.find(filename=>handbook.test(filename));
            if(guide&&!handbook.test(item.title)){
              // Let the existing same-session handbook pass inspect a guide
              // inside a generically titled folder, retaining its activity name.
              item.activity_title=item.title;
              item.title=clean(item.title,248)+' · '+guide;
            }
          }catch(error){learningFailure(error,row);}
        }));
      }
    }catch(error){learningFailure(error,row);}
    return row;
  }
  async function learning(){
    // The Moodle request is made inside its own authenticated WebView.
    const methodname='core_course_get_enrolled_courses_by_timeline_classification';
    const endpoint=new URL('/lib/ajax/service.php',location.origin);
    endpoint.searchParams.set('sesskey',window.M.cfg.sesskey);
    endpoint.searchParams.set('info',methodname);
    const snapshot=state.learning={courses:[]};
    state.learningDeadline=Date.now()+43000;
    state.completed=new Set();
    const available=new Map();
    function enroll(id,...labels){
      const shortname=labels.map(value=>clean(value,200)).find(code);
      if(!number(id)||!shortname)return false;
      if(!available.has(String(id)))available.set(String(id),{id:String(id),shortname,materials:[],notices:[]});
      return true;
    }
    try{
      const args={classification:'inprogress',limit:0,offset:0,sort:'fullname'};
      const response=await get(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify([{index:0,methodname,args}])});
      const [packet]=JSON.parse(new TextDecoder().decode(await bytes(response,6*1024*1024)));
      if(/invalidsesskey|requirelogin|notloggedin|sessionexpired/i.test(packet?.exception?.errorcode??packet?.errorcode??''))
        throw Error('SESSION_EXPIRED');
      if(packet?.error||!Array.isArray(packet?.data?.courses))throw Error('PAGE_UNAVAILABLE');
      for(const course of packet.data.courses){
        if(!enroll(course.id,course.shortname,course.fullname))snapshot.partial=true;
      }
      if(packet.data.courses.length&&!available.size)throw Error();
      if(packet.data.nextoffset>packet.data.courses.length)snapshot.partial=true;
    }catch(error){
      learningFailure(error,snapshot);
      const dashboard=await dom(await get('/my/courses.php',{redirect:'follow'}));
      const area=dashboard.querySelector(courseRegion)||dashboard;
      for(const link of all(area,'a[href]')){
        const url=pageLink(dashboard,link);
        if(url?.pathname==='/course/view.php')enroll(url.searchParams.get('id'),name(link),link.title);
      }
      if(!available.size)throw error;
    }
    const enrolled=new Set(job.ebridge?.modules||[]);
    snapshot.courses=[...available.values()].sort((a,b)=>
      Number(enrolled.has(code(b.shortname)))-Number(enrolled.has(code(a.shortname)))).slice(0,100);
    if(available.size>100)snapshot.partial=true;
    // Keep the original order in the snapshot while readers take the next
    // course as soon as their current one finishes.
    const queue=snapshot.courses.values();
    const read=async()=>{
      for(const row of queue){
        if(state.stopLearning)return;
        await readCourse(row);
        state.completed.add(row.id);
      }
    };
    await Promise.all(Array.from({length:6},read));
    return snapshot;
  }
  function past(){
    const route=(location.hash.slice(1)||location.pathname).split('?')[0];
    if(!/^\/SearchDetail\/[\w-]+$/.test(route)){
      const menu='a,button,[role=button],[role=menuitem],.el-menu-item,.el-card,li';
      const loginBtn=all(document,'button,a,input[type=button],input[type=submit]').find(el=>{
        if(!visible(el)||!/^(?:login|登录)$/i.test(label(el)||el.value||''))return false;
        const form=el.closest('form');
        if(form?.querySelector('input:not([type=hidden]):not([type=button]):not([type=submit])'))return false;
        const href=el.getAttribute('href');
        if(href&&authenticationHosts){
          try{if(isAuthentication(new URL(href,location.href)))return true;}catch{}
        }
        for(let container=el.parentElement, i=0;container&&i<5;container=container.parentElement,i++){
          const heading=container.querySelector('h1,h2,h3,h4,legend,.el-card__header,.panel-title');
          if(/^(?:user login|用户登录)$/i.test(label(heading)))return !form||el.type==='button';
        }
        return false;
      });
      if(loginBtn&&onceClick(loginBtn,'etd:login',{auth:true}))return waiting('session');
      const matches=el=>visible(el)&&/^(?:past exam(?:ination)? papers|历年(?:考试)?试卷|往年真题)(?:\s*[›»>])?$/i.test(label(el));
      const item=all(document,menu).find(matches)||all(document,'span,div,h2,h3,h4').find(matches);
      if(item)onceClick(item.closest(menu)||item,'etd:catalog');
      return waiting(loginBtn?'session':'no-catalog');
    }
    // The catalogue can render cards without permalinks. Give those titles the
    // catalogue link, keeping the year/title in their identity on the server.
    const bridge=job.ebridge||{}, authoritative=bridge.modules||[];
    const aliases=(bridge.handbooks||[]).flatMap(row=>[...row.text.matchAll(
      /\b(?:previous(?:[ _-]+module|[ _-]+course)?[ _-]+codes?|formerly|replaces)\s*[:：=]?\s*((?:[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)(?:\s*[,/;]\s*[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)*)/gi
    )].flatMap(match=>match[1].split(/[,/;]/)));
    const now=Date.now(),found=state.found??=new Map();
    state.catalog=route;
    if(state.searchStarted&&now-state.searchStarted>=43000)
      return {state:'done',reason:'timeout',data:{catalog:route,papers:[...found.values()].slice(0,500),partial:true}};
    const courses=[...new Set([...aliases,...authoritative,...(job.courses||[])].map(code).filter(Boolean))];
    if(!courses.length)return {state:'done',reason:'no-courses',data:{catalog:route,papers:[],partial:true}};
    if(!state.started)state.started=now;
    if(all(document,'form#login,input[type=password]').some(visible))return waiting('session');
    if(state.queryAt&&now-state.queryAt<650)return {state:'wait'};
    if(all(document,'[aria-busy=true],.el-loading-mask').some(visible)){
      if(now-(state.queryAt||state.started)<8000)return {state:'wait'};
      return {state:'done',reason:'timeout',data:{catalog:route,papers:[...found.values()].slice(0,500),partial:true}};
    }
    function collect(title,path){
      const matches=[...new Set([...title.matchAll(/\b[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?\b/gi)].map(m=>code(m[0])))];
      const related=matches.filter(module=>state.query?module===state.query:courses.includes(module));
      if(related.length!==1)return;
      const module=related[0];
      const year=title.match(/\b(?:19|20)\d{2}(?:[/-]\d{2,4})?\b/)?.[0]||'';
      // Prefer a record-level link when the same title appears on a generic card.
      const k=module+':'+(path===route?path+':'+title:path);
      const generic=module+':'+route+':'+title;
      const byTitle=state.linkedTitles??=new Set();
      if(path!==route){byTitle.add(generic);found.delete(generic);}
      else if(byTitle.has(generic))return;
      found.set(k,{title,course:module,year,route:path});
    }
    const container='tr,.search-result,.result-item,.search-item,[data-record-id],li';
    const linked=new Set(),page=[];
    for(const a of all(document,'a[href],[data-route],[data-href]')){
      const href=a.getAttribute('data-route')||a.getAttribute('data-href')||a.getAttribute('href');
      const url=site(href);if(!url)continue;
      const path=(url.hash.slice(1)||url.pathname).split('?')[0];
      if(!/^\/(?:New)?PaperDetail\/[\w-]+\/[\w-]+\/[\w-]+$/.test(path))continue;
      const row=a.closest(container)||a;
      const title=label(row);
      linked.add(row);page.push(path+':'+title);collect(title,path);
    }
    for(const row of all(document,'tbody tr,.search-result,.result-item,.search-item,[data-record-id]')){
      if(linked.has(row)||[...linked].some(item=>row.contains(item)))continue;
      const title=label(row);
      page.push(title);collect(title,route);
    }
    // Use only a clearly labelled catalogue search control on the detail route.
    // Never inspect a sign-in field, click a paper, or follow a PDF/download URL.
    const search=all(document,'input[type=search],input[type=text],input:not([type])').find(input=>
      !input.disabled&&!input.readOnly&&input.getClientRects().length&&
      (input.type==='search'||/关键词|关键字|题名|课程代码|检索|keyword|module code|search/i.test(
        input.placeholder||input.getAttribute('aria-label')||'')));
    const box=search?.closest('[role=search],form,.search-box,.search-bar,.search-form,.el-input-group')||search?.parentElement;
    const button=box&&all(box,'button,[role=button],input[type=submit]').find(el=>
      /^(?:search|find|检索|搜索|查询)$/i.test(label(el)||el.getAttribute('aria-label')||el.getAttribute('value')||''));
    const done=(partial=false)=>({state:'done',data:{catalog:route,papers:[...found.values()].slice(0,500),
      partial:!!partial||!!state.partial||found.size>=500||courses.length>12}});
    if(!search||!button||button.disabled||box.querySelector('input[type=password]')){
      if(button?.disabled&&state.query)return {state:'working'};
      if(now-state.started>=12000)return {...done(true),reason:'no-search'};
      return {state:'wait'};
    }
    // A person may have edited the search in the school window. Leave their query alone.
    if(search.value.trim()&&search.value.trim()!==state.query)return done(true);
    if(found.size>=500)return done(true);
    // Only advance a search we initiated. A single, visible, inert-until-clicked
    // pager button is allowed. Do not follow arbitrary links or submit a form.
    if(state.query&&search.value.trim()===state.query){
      const pagers=all(document,'.el-pagination button.btn-next, .pagination button[aria-label], nav[aria-label] button[aria-label]')
        .filter(b=>!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&b.getClientRects().length&&
          (!b.form||b.type==='button')&&(b.matches('.el-pagination button.btn-next')||
          /^(?:next(?: page)?|下一页)$/i.test(b.getAttribute('aria-label')||'')));
      const fingerprint=page.join('\n');
      if(pagers.length===1&&!state.seenPages.has(fingerprint)&&state.pages<10){
        state.seenPages.add(fingerprint);state.pages++;state.queryAt=now;
        pagers[0].click();
        return {state:'working'};
      }
      if(pagers.length)state.partial=true;
    }
    const searched=state.searched??=new Set();
    const next=courses.slice(0,12).find(c=>!searched.has(c));
    if(!next)return done();
    if(now-state.started<1200)return {state:'wait'};
    state.searchStarted??=now;
    state.queryAt=now;state.query=next;searched.add(next);
    state.pages=1;state.seenPages=new Set();
    search.value=next;
    search.dispatchEvent(new Event('input',{bubbles:true}));
    search.dispatchEvent(new Event('change',{bubbles:true}));
    if(search.isConnected&&button.isConnected)button.click();
    return {state:'working'};
  }
  function plugin(raw,base){
    const url=site(raw,base);
    if(!url)return null;
    if(!/^\/(?:(?:webservice\/)?pluginfile|tokenpluginfile)\.php(?:\/|$)/.test(url.pathname))return null;
    const path=url.pathname.endsWith('.php')?url.searchParams.get('file'):url.pathname;
    if(!path||!/\/(?:\d+\/)?mod_(?:resource|folder)\/content\/.+/.test(path))return null;
    for(const key of [...url.searchParams.keys()])
      if(key!=='file'||!url.pathname.endsWith('.php'))url.searchParams.delete(key);
    url.hash='';return url.href;
  }
  function dispositionFilename(header){
    if(!header)return '';
    const utf8=/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header);
    if(utf8){try{return decodeURIComponent(utf8[1].trim().replace(/^["']|["']$/g,''));}catch{}}
    const plain=/filename\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\r\n]+))/i.exec(header);
    return (plain?.[1]||plain?.[2]||plain?.[3]||'').trim();
  }
  function pluginFilename(raw,res){
    const fromHeader=res?dispositionFilename(res.headers?.get?.('content-disposition')): '';
    if(fromHeader)return fromHeader.split('/').pop();
    const url=new URL(raw);
    const name=url.pathname.endsWith('.php')?(url.searchParams.get('file')||'').split('/').pop():
      decodeURIComponent(url.pathname.split('/').pop()||'');
    if(name&&/\.[a-z0-9]{2,5}$/i.test(name))return name;
    const ct=(res?.headers?.get?.('content-type')||'').toLowerCase();
    if(ct.includes('pdf'))return 'document.pdf';
    if(ct.includes('presentationml')||ct.includes('powerpoint'))return 'slides.pptx';
    if(ct.includes('wordprocessingml')||ct.includes('msword'))return 'document.docx';
    return name;
  }
  async function material(){
    const url=site(job.url);
    if(!url||!/^\/mod\/(resource|folder)\/view\.php$/.test(url.pathname)||!number(url.searchParams.get('id')))throw Error();
    const isResource=url.pathname==='/mod/resource/view.php';
    let response=await get(url,{redirect:'follow'});
    const max=15*1024*1024;
    const candidates=[],files=[];let used=0,partial=false,issue='NO_FILES';
    const isHtml=res=>/(?:text\/html|application\/xhtml\+xml)/i.test(res.headers.get('content-type')||'');
    if(isHtml(response)){
      const doc=await dom(response);
      const seen=new Set();
      for(const node of all(doc,'a[href],iframe[src],object[data],embed[src]')){
        const rawLink=node.getAttribute('href')||node.getAttribute('src')||node.getAttribute('data');
        const link=plugin(rawLink,pageURLs.get(doc));
        if(link&&!seen.has(link)){
          seen.add(link);
          try{if(!mediaFile.test(pluginFilename(link)))candidates.push(link);}
          catch{partial=true;}
        }
      }
      if(!candidates.length&&isResource){
        const direct=new URL(url.href);
        direct.searchParams.set('redirect','1');
        const retry=await get(direct,{redirect:'follow'});
        if(!isHtml(retry))candidates.push(retry);
        else{
          const retryDoc=await dom(retry);
          for(const node of all(retryDoc,'a[href],iframe[src],object[data],embed[src]')){
            const link=plugin(node.getAttribute('href')||node.getAttribute('src')||node.getAttribute('data'),pageURLs.get(retryDoc));
            if(link&&!seen.has(link)){
              seen.add(link);
              try{if(!mediaFile.test(pluginFilename(link)))candidates.push(link);}
              catch{partial=true;}
            }
          }
        }
      }
    }else candidates.push(response);
    for(const entry of candidates){
      if(files.length>=100){partial=true;break;}
      try{
        const res=typeof entry==='string'?await get(entry,{redirect:'follow'}):entry;
        const safe=plugin(res.url)||(!isHtml(res)&&site(res.url)&&/^\/mod\/(resource|folder)\/view\.php$/.test(new URL(res.url).pathname)?res.url:null);
        if(!safe||isHtml(res))throw Error('FILE_ROUTE');
        const filename=pluginFilename(safe,res);
        if(mediaFile.test(filename))continue;
        if(!documentFile.test(filename))throw Error('FILE_TYPE');
        const data=await bytes(res,max-used);if(!data.length)throw Error('NO_FILES');
        used+=data.length;let binary='';
        for(let i=0;i<data.length;i+=16384)binary+=String.fromCharCode(...data.subarray(i,i+16384));
        files.push({filename,file:btoa(binary)});
      }catch(error){
        partial=true;
        if(issue==='NO_FILES'||readReason(error)==='session')issue=error.message;
      }
    }
    if(!files.length)throw Error(issue);
    return {files,partial};
  }
  const learningReady=window.M?.cfg?.sesskey&&!document.querySelector('body.notloggedin,form#login,#page-login-index');
  if(!learningReady){
    const action=signIn();
    if(action)return action;
  }
  if(job.step==='ebridge')return checkpoint(exams());
  if(job.step==='etd')return checkpoint(past());
  if(job.step==='lm'||job.step==='asset'){
    if(!learningReady)return waiting('session');
    return start(job.step==='lm'?learning:material);
  }
  return {state:'unavailable'};
}
