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
    const interactive=input=>!input.disabled&&input.getClientRects().length&&
      !input.closest('[hidden],[inert]')&&window.getComputedStyle(input).visibility==='visible'&&
      input.checkVisibility?.({opacityProperty:true,visibilityProperty:true})!==false;
    const prompt=[...document.querySelectorAll('input')].some(input=>{
      if(input.disabled||!['text','email','password','tel','number'].includes(input.type)||
         !interactive(input))return false;
      if(input.type==='email'||input.type==='password')return true;
      return ['autocomplete','name','id','placeholder','aria-label'].some(attr=>
        /user(?:name|id)?|login|account|email|otp|code|captcha|verification|学号|工号|账号|用户名|邮箱|验证码/i
          .test(input.getAttribute(attr)||''));
    });
    const verification=[...document.querySelectorAll('button,[role=button]')].some(button=>interactive(button)&&
      /^(sign in|send code|verify|approve|登\s*录|发送验证码|验证|确认登录)$/i.test(button.innerText.trim()));
    return {state:prompt||verification?'login':'wait'};
  }
  // A native authentication probe that races a navigation must never run the business reader.
  if(!job.step)return {state:'wait'};
  if(job.sessionProbe){
    // A protected menu or an authenticated dashboard is enough. A missing
    // exam timetable or failed handout download must not undo a valid login.
    if(document.querySelector('form#login,body.notloggedin,#page-login-index,input[type=password]'))return false;
    if(job.step==='lm')return Boolean(window.M?.cfg?.sesskey);
    return [...document.querySelectorAll('a,button,[role=menuitem],[role=link]')].some(el=>{
      if(!el.getClientRects().length||el.closest('[hidden],[inert]'))return false;
      const name=(el.getAttribute('aria-label')||el.innerText||'').trim();
      return /^(log\s*out|sign\s*out|退出登录|注销)$/i.test(name)||
        job.step==='ebridge'&&/^(my examination timetable|我的考试安排)$/i.test(name);
    });
  }
  const key=Symbol.for('ai-xue.school.'+job.request+'.'+job.step);
  const state=window[key]??={visited:false,pending:false};
  function checkpoint(result,force=false){
    const now=Date.now();
    if(!force&&now-(state.savedAt||0)<2000)return result;
    let partial;
    if(state.learning?.courses.length){
      partial={...state.learning,partial:true,courses:state.learning.courses.map(row=>
        state.completed.has(row.id)?row:{...row,partial:true})};
    }else if(state.catalog&&(state.found?.size||Object.keys(state.lookups||{}).length)){
      partial={catalog:state.catalog,papers:[...state.found.values()].slice(0,500),partial:true,lookups:state.lookups};
    }else if(state.bridgeTable||state.extras?.modules.size||state.extras?.handbooks.size){
      partial={...state.bridgeTable,modules:[...state.extras.modules],
        handbooks:[...state.extras.handbooks.values()],assessment_table:state.extras.assessmentTable,
        enrollments:[...state.extras.enrollments.values()].map(({_hasHandbook,...rest})=>rest),partial:true};
    }
    if(partial){state.savedAt=now;return {...result,partial};}
    return result;
  }
  if(state.result){const value=state.result;delete window[key];return value;}
  if(state.pending){
    if(job.step==='asset'&&job.paperDownload&&state.pdfNavigation&&site(job.url)?.href===location.href){
      const download=site(job.paperDownload);
      const route=location.hash.match(/^#\/(?:New)?PaperDetail\/([\w-]+\/[\w-]+\/[\w-]+)$/);
      if(download?.pathname.startsWith('/api/v1/File/')&&route&&download.pathname.includes('/'+route[1]+'/'))
        state.pdfNavigation(download.href);
    }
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
    if(Date.now()-state.waiting<12000)return {state:'wait'};
    return {state:['no-exam','no-catalog','no-search'].includes(reason)?'assist':'unavailable',reason};
  }
  const programName=/^(?:academic\s*[-–—:]\s*)?program(?:me)? and modules?$/i;
  const handbookName=/(?:module\s*(?:hand[\s_-]*book|specification|guide|outline)|course\s*(?:hand[\s_-]*book|syllabus|guide)|^hand[\s_-]*book$)/i;
  const calendarName=/programme assessment calendar/i;
  const termFromText=raw=>{
    const text=clean(raw,120);
    const y=text.match(/\b(?:year|level|stage)\s*(\d)\b|大([一二三四])/i);
    const s=text.match(/\b(?:semester|sem|term)\s*([123]|s[12])\b|第\s*([一二三123])\s*学期/i);
    const year=y?(y[1]?'Year '+y[1]:'Year '+({一:1,二:2,三:3,四:4}[y[2]]||y[2])):'';
    const semVal=s?(s[1]||s[2]||''):'';
    const semester=semVal?'Semester '+({一:1,二:2,三:3}[semVal]||semVal.replace(/^s/i,'')):'';
    return {year,semester,term:[year,semester].filter(Boolean).join(' ')};
  };
  // Separate, optional e-Bridge job. Keep SITS links and the Registration
  // page in this window. Only a programme title and specifications leave it.
  function programmeHistory(){
    const registration=/^(?:my |student )?registrations?$/i;
    const undergraduate=/^undergraduate program(?:me)?(?: specifications?)?$/i;
    const links=doc=>all(doc,'a[href]').map(el=>{
      const base=pageURLs.get(doc)||doc.URL||location.href;
      const url=site(el.getAttribute('href'),base);
      if(!url||url.hash||url.href===base||
        !/^\/urd\/sits\.urd\/run\/siw_(?:portal\.url|(?:pod|ygsl|file_load)\.start_url)$/i.test(url.pathname))return null;
      return {el,title:clean(el.getAttribute('aria-label')||label(el),200),url:url.href};
    }).filter(Boolean);
    const docs=[document];
    for(const frame of all(document,'iframe')){
      try{if(frame.contentDocument&&frame.contentWindow.location.origin===location.origin)docs.push(frame.contentDocument);}catch{}
    }
    const menu=docs.flatMap(links);
    const find=re=>menu.find(l=>re.test(l.title));
    if(!find(programName)&&!find(registration)){
      const expand=document.getElementById?.('sv-sidebar-expand');
      if(expand?.getAttribute('aria-expanded')==='false')onceClick(expand,'programme:expand');
      return waiting('unavailable');
    }
    const open=async link=>link&&dom(await get(link.url,{redirect:'error'},7000));
    function registered(doc){
      if(!doc)return '';
      const headers=all(doc,'th,dt');
      for(const re of [/^xjtlu programme title\s*\(en\)$/i,/^(?:current )?programme (?:title|name)$/i,/^uol programme title$/i]){
        const titles=headers.filter(h=>re.test(label(h))).map(h=>label(h.nextElementSibling))
          .filter(t=>t&&t.length<=180&&!/@|\d{6,}/.test(t));
        if(titles.length)return new Set(titles).size===1?titles[0]:'';
      }
      return '';
    }
    function structure(doc){
      const rows=[];
      let stage='';
      // The same codes also appear in learning outcomes and prerequisites.
      // Require the actual module column in the modular structure.
      for(const el of all(doc,'h1,h2,h3,h4,table')){
        if(el.tagName!=='TABLE'){
          const match=label(el).match(/\bStage\s*([1-9])\b/i);
          if(match)stage='Year '+match[1];
          continue;
        }
        let columns;
        for(const tr of el.rows){
          const cells=[...tr.cells].map(label);
          if(cells.some(c=>/^module code$/i.test(c))){
            columns=['module code','module title','semester','credit'].map(s=>cells.findIndex(c=>c.toLowerCase().startsWith(s)));
            continue;
          }
          if(!columns||columns[0]<0||columns[1]<0||rows.length>=500)continue;
          const [id,title,term,credits]=columns.map(i=>cells[i]||'');
          if(!/^[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?$/i.test(id)||!title)continue;
          rows.push({code:code(id),title:clean(title,240),year:stage,term:clean(term,30),credits:clean(credits,16)});
        }
      }
      return rows;
    }
    return start(async()=>{
      const [reg,modules]=await Promise.all([
        open(find(registration)).catch(()=>undefined),
        open(find(programName)||find(/^academic$/i))
      ]);
      const programme=registered(reg);
      let directory=modules;
      if(directory&&!links(directory).some(l=>undergraduate.test(l.title))){
        directory=await open(links(directory).find(l=>programName.test(l.title)));
      }
      const catalog=directory&&await open(links(directory).find(l=>undergraduate.test(l.title)));
      if(!catalog)return {status:'no-directory',programme};
      const courses=links(catalog).filter(({el})=>el.matches('.course-link')||el.querySelector('.course-code'))
        .map(link=>{
          const prefix=label(link.el.querySelector('.course-code'));
          const name=clean(prefix&&link.title.startsWith(prefix)?link.title.slice(prefix.length):link.title,180);
          return {...link,name};
        }).filter(l=>l.name);
      const choice=clean(job.programmeChoice,180)||programme;
      const matches=courses.filter(l=>choice&&exact(l.name)===exact(choice));
      if(matches.length!==1){
        const options=[...new Set(courses.map(l=>l.name))].filter(name=>courses.filter(l=>l.name===name).length===1);
        return {status:options.length?'choose':'no-directory',programme,options};
      }
      const selected=matches[0],page=await open(selected);
      const versions=links(page).filter(l=>l.el.matches('.version-link')).flatMap(link=>{
        const year=link.title.match(/\b(20\d\d)\s*[-–/]\s*((?:20)?\d\d)\b/);
        if(!year||String(+year[1]+1).slice(-year[2].length)!==year[2])return [];
        return [{...link,label:year[1]+'/'+year[2].slice(-2),current:/current version/i.test(link.title)}];
      });
      const plan={programme:selected.name,versions:[],missing:[]};
      // Bound downloads by academic year, not link order. Never backfill a gap.
      const current=versions.find(v=>v.current);
      if(!current||versions.some(v=>v.current&&v.label!==current.label))return {...plan,status:'no-versions'};
      const todo=[current],start=Number(current.label.slice(0,4));
      for(let offset=1;offset<=3;offset++){
        const prior=versions.find(v=>Number(v.label.slice(0,4))===start-offset);
        if(prior)todo.push(prior);
      }
      let total=0;
      const download=async item=>{
        const res=await get(item.url,{redirect:'follow'},10500);
        const buffer=await bytes(res,6*1024*1024);
        const source={label:item.label,current:item.current};
        if(new TextDecoder().decode(buffer.slice(0,5))==='%PDF-'){
          if(total+buffer.length>15*1024*1024)throw Error('FILE_SIZE');
          total+=buffer.length;
          let binary='';
          for(let i=0;i<buffer.length;i+=32768)binary+=String.fromCharCode(...buffer.subarray(i,i+32768));
          return {...source,file:btoa(binary)};
        }
        const doc=new DOMParser().parseFromString(new TextDecoder().decode(buffer),'text/html');
        if(doc.querySelector('form#login,input[type=password]'))throw Error('SESSION_EXPIRED');
        const rows=structure(doc);
        if(!rows.length)throw Error('NO_FILES');
        return {...source,rows};
      };
      const deadline=Date.now()+40000;
      async function worker(){
        while(todo.length){
          const item=todo.shift();
          if(Date.now()>deadline){plan.missing.push(item.label);continue;}
          try{plan.versions.push(await download(item));}
          catch(error){plan.missing.push(item.label);}
        }
      }
      await Promise.all([worker(),worker(),worker()]);
      plan.versions.sort((a,b)=>b.label.localeCompare(a.label));
      plan.missing.sort().reverse();
      return {...plan,status:plan.versions.length?'ok':'unreadable'};
    });
  }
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
        const headerCells=[...lines[header].cells];
        const col=headerCells.findIndex(moduleColumn);
        const titleCol=headerCells.findIndex(cell=>/^(?:module(?:title|name)|coursetitle|title|name|课程名称)$/.test(exact(label(cell))));
        const yearCol=headerCells.findIndex(cell=>/^(?:year|level|stage|academicyear|yearofstudy|年级|学年)$/.test(exact(label(cell))));
        const semCol=headerCells.findIndex(cell=>/^(?:semester|term|period|periodslot|delivery|session|学期)$/.test(exact(label(cell))));
        const handbookCol=headerCells.findIndex(cell=>/^(?:modulehandbook|handbook|课程手册)$/.test(exact(label(cell))));
        const contextLabel=label(table.caption)||label(table.previousElementSibling)||
          label(table.closest('section,.panel,.card,.ivu-card,.sv-panel')?.querySelector('h1,h2,h3,h4,.panel-heading,.card-header,.sv-panel-heading'))||'';
        const ayMatch=(headings.join(' ')+' '+contextLabel).match(/\b(20\d\d\/\d\d)\s*academic\s*year/i);
        const fallbackTerm=termFromText(contextLabel+' '+pageTitle);
        for(const row of lines.slice(header+1)){
          if(!shown(row)||!row.cells[col])continue;
          const module=code(label(row.cells[col]));
          if(!module)continue;
          if(result.modules.size<100)result.modules.add(module);
          const rowYear=yearCol>=0&&row.cells[yearCol]?clean(label(row.cells[yearCol]),60):'';
          const rowSem=semCol>=0&&row.cells[semCol]?clean(label(row.cells[semCol]),60):'';
          const parsed=termFromText([rowYear,rowSem,contextLabel].filter(Boolean).join(' '));
          const year=parsed.year||(rowYear?(/^\d$/.test(rowYear)?'Year '+rowYear:rowYear):fallbackTerm.year||(ayMatch?ayMatch[1]:''));
          const semester=parsed.semester||(rowSem?(/^[123]$/.test(rowSem)?'Semester '+rowSem:rowSem):fallbackTerm.semester);
          const term=[year,semester].filter(Boolean).join(' ')||fallbackTerm.term;
          const title=titleCol>=0&&row.cells[titleCol]?clean(label(row.cells[titleCol]),200):'';
          const hasHandbook=handbookCol>=0&&row.cells[handbookCol]?/view handbook/i.test(label(row.cells[handbookCol])):false;
          const key=module+'|'+(term||'');
          if(!result.enrollments.has(key)&&result.enrollments.size<100){
            result.enrollments.set(key,{course:module,...(title?{title}:{}),...(year?{year}:{}),...(semester?{semester}:{}),...(term?{term}:{}),...(hasHandbook?{_hasHandbook:true}:{})});
          }
        }
      }
    }
    if(named(calendarName)||all(doc,'table').some(t=>t.rows[0]&&/week\s*\/\s*module\s*code/i.test(label(t.rows[0].cells[0])))){
      for(const table of all(doc,'table').filter(shown)){
        const lines=[...table.rows];
        if(lines.length<2||!/week\s*\/\s*module\s*code/i.test(label(lines[0].cells[0])))continue;
        const headers=[...lines[0].cells].map(c=>clean(label(c),250)),rows=[];
        const out=[pageTitle||'Programme Assessment Calendar', headers.join(' | ')];
        for(const row of lines.slice(1)){
          const cells=[...row.cells].flatMap(c=>Array(Math.min(60,c.colSpan||1)).fill(clean(c.innerText||c.textContent,600)));
          if(cells.some(Boolean))rows.push(headers.map((_,i)=>cells[i]||''));
          if(cells.some(Boolean))out.push(cells.join(' | '));
        }
        const calText=out.join('\n');
        if(calText.length>(result.assessmentCalendar||'').length){
          result.assessmentCalendar=calText;
          result.assessmentTable={headers,rows};
        }
      }
      return;
    }
    if(!named(handbookName))return;
    const area=doc.querySelector('main,[role=main],#content')||doc.body;
    if(!area||!shown(area)||area.querySelector('input[type=password],input[autocomplete=one-time-code]'))return;
    const copy=area.cloneNode(true);
    all(copy,'script,style,form,iframe,nav,[hidden],[aria-hidden=true]').forEach(node=>node.remove());
    all(copy,'br,p,li,tr,h1,h2,h3,h4').forEach(node=>node.append('\n'));
    all(copy,'th,td').forEach(node=>node.append('  '));
    const content=copy.textContent.replace(/[ \t]+/g,' ').replace(/\n\s*\n+/g,'\n').trim();
    if(content.length>400000){state.learningError='bridge-extras';return;}
    const module=code(content.match(/\bmodule code\s*[:：]?\s*([A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)\b/i)?.[1]||
      [pageTitle,...headings].find(value=>handbookName.test(value)&&/\d/.test(value))?.match(/([A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)/i)?.[1]||
      [pageTitle,...headings].map(value=>value.match(/\b([A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)\b/i)?.[1]).find(Boolean));
    if(module&&content&&result.handbooks.size<30){
      result.handbooks.set(module,{course:module,text:content});
      const stage=content.match(/\bStage\s*(\d)\b/i)?.[1];
      if(stage){
        for(const entry of result.enrollments.values()){
          if(entry.course===module&&(!entry.year||/^20\d\d\//.test(entry.year))){
            entry.year='Year '+stage;
            entry.term=[entry.year,entry.semester].filter(Boolean).join(' ');
          }
        }
      }
    }
  }
  function bridgeResult(docs,table,reason){
    const extras=state.extras??={modules:new Set(),enrollments:new Map(),handbooks:new Map(),assessmentCalendar:''};
    const finish=()=>{
      const allEnrollments=[...extras.enrollments.values()];
      const activeSem=new Set(allEnrollments.filter(e=>e._hasHandbook||extras.handbooks.has(e.course)).map(e=>e.semester).filter(Boolean));
      const examCourses=new Set((table?.rows||[]).map(r=>code(r[0])).filter(Boolean));
      for(const e of allEnrollments)if(examCourses.has(e.course)&&e.semester)activeSem.add(e.semester);
      const currentCourses=activeSem.size===1
        ?allEnrollments.filter(e=>activeSem.has(e.semester)).map(e=>e.course)
        :[...extras.modules];
      const cleanEnrollments=allEnrollments.map(({_hasHandbook,...rest})=>rest);
      const modules=[...new Set([...currentCourses,...examCourses])];
      return {...table,...(modules.length?{modules}:{}),
        ...(cleanEnrollments.length?{enrollments:cleanEnrollments}:{}),
        ...(extras.assessmentTable?{assessment_table:extras.assessmentTable}:{}),
        ...(extras.handbooks.size?{handbooks:[...extras.handbooks.values()]}:{})};
    };
    const collect=(doc,links)=>{
      const base=pageURLs.get(doc)||doc.URL||location.href;
      for(const link of all(doc,'a[href]')){
        const title=clean(link.getAttribute('aria-label')||label(link));
        const academic=/^academic$/i.test(title)&&!!link.closest('[role=menubar]');
        const inTable=!!link.closest('table');
        const tableHandbook=inTable&&(/handbook|specification|syllabus|outline|view|detail/i.test(title)||!!code(title));
        const isCalendar=calendarName.test(title);
        if(!academic&&!programName.test(title)&&!handbookName.test(title)&&!tableHandbook&&!isCalendar)continue;
        const href=link.getAttribute('href');
        const url=site(href,base);
        if(url&&href&&!href.startsWith('#')&&url.href!==base&&!url.hash&&
          /^\/urd\/sits\.urd\/run\/siw_(?:portal\.url|ygsl\.start_url|pod\.start_url|[\w.-]*m(?:od|hb)[\w.-]*)$/i.test(url.pathname))
          links.set(url.href,tableHandbook&&!handbookName.test(title)?`Module Handbook - ${title}`:title);
      }
      for(const btn of all(doc,'button[onclick]')){
        if(!/view handbook/i.test(label(btn)))continue;
        const m=btn.getAttribute('onclick')?.match(/window\.open\(\s*['"]([^'"]+)['"]/i);
        if(!m)continue;
        const url=site(m[1],base);
        if(!url||!/^\/urd\/sits\.urd\/run\/siw_(?:portal\.url|ygsl\.start_url|[\w.-]*m(?:od|hb)[\w.-]*)$/i.test(url.pathname))continue;
        const tr=btn.closest('tr');
        const rowCode=tr?[...tr.cells].map(c=>code(label(c))).find(Boolean):'';
        links.set(url.href,rowCode?`Module Handbook - ${rowCode}`:'Module Handbook');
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
      for(let depth=0;depth<3&&links.size&&visited.size<40;depth++){
        const current=[...links].filter(([url])=>!visited.has(url)).slice(0,40-visited.size);
        links.clear();
        await Promise.all(current.map(async ([url,title])=>{
          visited.add(url);
          try{
            const doc=await dom(await get(url,{redirect:'error'},5000));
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
    for(const doc of docs){
      const confirmBtn=all(doc,'button').find(b=>visible(b)&&/^(?:confirmation\s*确定|confirm|确定)$/i.test(label(b))&&
        /tips for students|考试注意事项|exam/i.test(label(b.closest('.modal,.sv-modal,.dialog,[role=dialog],section,div'))||''));
      if(confirmBtn&&onceClick(confirmBtn,'exam:confirm-tips'))return {state:'wait'};
    }
    let fallback;
    const timetable={headers:fields,rows:[],original_tables:[]};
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
        const rows=[],original={headers:[...lines[index].cells].map(label),rows:[]};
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
          original.rows.push(original.headers.map((_,i)=>label(tr.cells[i])));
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
        const data={headers:fields,rows,original_tables:[original],...(partial||columns[2]<0&&rows.length?{partial:true}:{})};
        if(examPage||columns[8]>=0||columns[7]>=0){
          foundTable=true;
          timetable.original_tables.push(original);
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
    try{return await requestPage(raw,options,timeout);}
    catch(error){
      if(state.stopLearning||!['PAGE_UNAVAILABLE','REQUEST_TIMEOUT'].includes(error.message)||options.method)return Promise.reject(error);
      return requestPage(raw,options,timeout);
    }
  }
  async function requestPage(raw,options,timeout){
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
  const sectionLimit=250;
  const materialLimit=2000;
  const documentFile=/^[^\\/:*?"<>|\x00-\x1f]{1,140}\.(pdf|pptx?|docx?)$/i;
  const mediaFile=/\.(mp4|mov|m4v|webm|avi|mkv|mp3|wav|ogg|m4a|flac|wmv)(?:$|[?#])/i;
  function folderMember(link,name){
    const url=new URL(link),path=url.searchParams.get('file')||url.pathname;
    const parts=path.match(/\/mod_(resource|folder)\/content\/(\d+)\/(.+)/);
    const folders=parts?.[1]==='folder'?parts[3].split('/').slice(0,-1).map(v=>url.searchParams.has('file')?v:decodeURIComponent(v)):[];
    return {name,folders,revision:parts?.[2]||''};
  }
  function folderMembers(doc,area=doc){
    const files=new Map();
    for(const node of all(area,'a[href]')){
      const link=plugin(node.getAttribute('href'),pageURLs.get(doc));
      if(!link)continue;
      try{
        const name=pluginFilename(link);
        if(!documentFile.test(name))continue;
        const member=folderMember(link,name);
        files.set(JSON.stringify([member.folders,name]),member);
      }catch{}
    }
    return [...files.values()];
  }
  function setInventory(item,members,row){
    if(!members.length)return;
    item.members=members.slice(0,500);
    item.files=[...new Set(item.members.map(r=>r.name))];
    if(members.length>500)row.partial=true;
  }
  function sectionHeading(el){
    if(!el)return '';
    const candidates=all(el,'.sectionname,.section-title,[data-for=section_title],h2,h3,h4');
    const heading=candidates.find(node=>node.closest?.('li.section,.course-section,[data-for=section],[data-for=subsection]')===el)||candidates[0];
    if(!heading)return '';
    const copy=heading.cloneNode(true);
    all(copy,'.accesshide,.sr-only,.visually-hidden,.badge,button,input,[aria-hidden=true]').forEach(e=>e.remove());
    return clean(label(copy)
      .replace(/\b(?:select section|collapse all|expand all|collapse|expand)\b/gi,' ')
      .replace(/\s+/g,' '),120);
  }
  // A Moodle text/media heading can be a sibling of several activities.
  // Only use a real heading or a short teaching label, never the filename.
  function activityHeading(activity){
    for(let node=activity.previousElementSibling;node;node=node.previousElementSibling){
      if(node.matches?.('li.section,.course-section,[data-for=section],[data-for=subsection],.modtype_subsection'))break;
      if(!node.matches?.('.modtype_label,[data-modtype=label],.activity.label,h2,h3,h4,h5,h6'))continue;
      const heading=node.matches('h2,h3,h4,h5,h6')?node:node.querySelector('.contentwithoutlink :is(h2,h3,h4,h5,h6),.activity-altcontent :is(h2,h3,h4,h5,h6)');
      const text=clean(label(heading||node.querySelector('.contentwithoutlink,.activity-altcontent,.no-overflow')||node),120);
      if(heading||/^(?:lectures?|tutorials?|labs?|seminars?|workshops?|exercises?|practice|solutions?|readings?)\b.{0,48}$/i.test(text))return text;
    }
    return '';
  }
  function sectionPathOf(activity,area){
    const parts=[];
    let cur=activity.closest?.('li.section,.course-section,[data-for=section],[data-for=subsection]');
    while(cur){
      const text=sectionHeading(cur);
      if(text&&!parts.includes(text))parts.push(text);
      cur=cur.parentElement?.closest?.('li.section,.course-section,[data-for=section],[data-for=subsection]');
    }
    if(!parts.length){
      const fallback=area.querySelector('h2.sectionname,h2.section-title');
      if(fallback){
        const text=clean(label(fallback),120);
        if(text)parts.push(text);
      }
    }
    parts.reverse();
    const heading=activityHeading(activity);
    if(heading&&heading!==parts.at(-1))parts.push(heading);
    return parts;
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

          if(kind==='resource'&&(mediaFile.test(title)||activity.querySelector('video,audio')))continue;
          const headings=sectionPathOf(activity,area);
          const description=clean(headings.join(' / '),1200);
          const pathInfo=description?{section:description,section_path:headings}:{};

          const key=kind+':'+id, previous=activities.get(key);
          if(previous){
            if(headings.length>(previous.section_path?.length||0))Object.assign(previous,pathInfo);
            continue;
          }
          const updated=clean(activity.querySelector('time[datetime]')?.getAttribute('datetime')||activity.getAttribute('data-timemodified'),100);
          const item={kind,id,title,updated,...pathInfo};
          if(kind==='quiz'){
            const info=all(activity,'[data-region="activity-dates"],.activity-dates,.availabilityinfo,[data-region="completion-info"]');
            const availability=clean([...new Set(info.map(label).filter(Boolean))].join(' · '),360);
            if(availability)item.availability=availability;
          }
          setInventory(item,folderMembers(page,activity),row);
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
                if(pages.size>=50||posts.size>=500)row.partial=true;
                else pages.add(Number(next));
              }
              continue;
            }
            if(url.pathname!=='/mod/forum/discuss.php')continue;
            const d=url.searchParams.get('d');
            if(!number(d)||!label(link))continue;
            found=true;
            if(posts.has(d))continue;
            if(posts.size>=500){row.partial=true;break;}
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
      for(let i=0;i<entries.length;i+=10){
        if(state.stopLearning)return;
        const batch=await Promise.all(entries.slice(i,i+10).map(readPost));
        row.notices.push(...batch.filter(Boolean));
      }
      const folders=row.materials.filter(item=>item.kind==='folder');
      for(let i=0;i<folders.length;i+=8){
        if(state.stopLearning)return;
        await Promise.all(folders.slice(i,i+8).map(async item=>{
          try{
            const folder=await dom(await get('/mod/folder/view.php?id='+item.id));
            setInventory(item,folderMembers(folder),row);
            const guide=item.files?.find(filename=>handbook.test(filename));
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
    state.learningDeadline=Date.now()+60000;
    state.completed=new Set();
    const available=new Map();
    function enroll(id,...labels){
      const shortname=labels.map(value=>clean(value,200)).find(code);
      if(!number(id)||!shortname)return false;
      const fullname=clean(labels[1],200);
      if(!available.has(String(id)))available.set(String(id),{id:String(id),shortname,
        ...(fullname&&fullname!==shortname?{fullname}:{}),materials:[],notices:[]});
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
    // Open communities also appear under "in progress". Only restrict the
    // reader when Program and Module actually returned enrollment records.
    const roster=new Set(job.ebridge?.roster||[]);
    const allCourses=[...available.values()].filter(row=>!roster.size||
      roster.has(code(row.shortname))||enrolled.has(code(row.shortname)));
    snapshot.courses=allCourses.sort((a,b)=>
      Number(enrolled.has(code(b.shortname)))-Number(enrolled.has(code(a.shortname)))).slice(0,100);
    if(allCourses.length>100)snapshot.partial=true;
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
  function paperButton(area){
    const controls=all(area,'a[href],button,[role=button],[data-download],.download,.download-btn,.ivu-icon-md-download');
    return controls.find(el=>{
      if(!visible(el)||el.closest('form#login,nav,header,footer,[aria-disabled=true]'))return false;
      const title=label(el)||el.getAttribute('aria-label')||el.getAttribute('title')||'';
      const link=el.getAttribute('href')||el.getAttribute('data-download')||'';
      return /^(?:download(?: (?:the )?(?:full text|paper|original|pdf|file|exam paper))?(?:\s*\(?pdf\)?)?|pdf(?: download)?|下载(?:原文|原卷|试卷|全文|文件|PDF)?|全文下载|原文下载|PDF下载)$/i.test(title.trim())||
        /\.pdf(?:$|[?#])/i.test(link)&&!/(?:help|guide|policy|使用说明|帮助)/i.test(title)||
        el.classList?.contains('ivu-icon-md-download');
    });
  }
  function paperOriginal(area){
    state.paperAt??=Date.now();
    const button=paperButton(area);
    if(!button){
      const busy=all(document,'[aria-busy=true],.el-loading-mask,.ivu-spin-show,.ivu-spin-fix').some(visible);
      if(Date.now()-state.paperAt<(busy?12000:4500))return {state:'working'};
      if(busy)return {state:'unavailable',reason:'timeout'};
      const detail=area!==document||all(document,'h1,h2,h3,.paper-detail,.ivu-card,.paper-info,[data-record-id]').some(visible);
      return detail?{state:'done',data:{files:[],catalog:true}}:{state:'unavailable',reason:'no-files'};
    }
    const fields={};
    for(const row of all(area,'tr')){
      if(row.cells?.length!==2)continue;
      const key=label(row.cells[0]).replace(/[:：]$/,'').trim().toLowerCase();
      fields[key]=label(row.cells[1]);
    }
    const semester=fields.semester||'',type=fields.type||'';
    const detail=/^S[1-3]$/.test(semester)&&/^[A-Z]{1,4}$/.test(type)?{semester,type}:undefined;
    async function download(){
      const urlOf=node=>node?.getAttribute('data-download')||node?.getAttribute('data-href')||node?.getAttribute('href')||
        node?.getAttribute('src')||node?.getAttribute('data')||'';
      let href=urlOf(button);
      if(!href||href==='#'||/^javascript:\s*void\(0\);?$/i.test(href)){
        // Some catalogues create a temporary download link after a button click.
        // Observe that one action only. Do not collect or forward page credentials.
        href=await new Promise((resolve,reject)=>{
          let timer,watcher;
          const done=value=>{
            clearTimeout(timer);watcher?.disconnect();document.removeEventListener('click',onLink,true);
            delete state.pdfNavigation;
            if(value)resolve(value);else reject(Error('NO_FILES'));
          };
          const onLink=event=>{
            const node=event.target.closest?.('a[download],a[href^="blob:"],a[href*=".pdf"]');
            if(node&&node!==button){event.preventDefault();done(urlOf(node));}
          };
          document.addEventListener('click',onLink,true);
          watcher=new MutationObserver(()=>{
            const link=all(area,'a[download],a[href*=".pdf"],iframe[src],embed[src],object[data]').find(n=>
              /^(?:blob:)|\.pdf(?:[?#]|$)|\/download(?:[/?]|$)/i.test(urlOf(n)));
            if(link)done(urlOf(link));
          });
          watcher.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['src','href','data']});
          timer=setTimeout(()=>done(''),10000);
          state.pdfNavigation=done;
          button.click();
        });
      }
      const url=site(href);
      if(!url||!['https:','http:','blob:'].includes(url.protocol)||/\/(?:login|logout)(?:[/?]|$)/i.test(url.pathname))throw Error('FILE_ROUTE');
      const response=url.protocol==='blob:'?await fetch(url):await get(url,{redirect:'follow'},45000);
      if(/html|json/i.test(response.headers.get('content-type')||''))throw Error('FILE_TYPE');
      const data=await bytes(response,64*1024*1024);
      if(String.fromCharCode(...data.subarray(0,5))!=='%PDF-')throw Error('FILE_TYPE');
      const suggested=dispositionFilename(response.headers.get('content-disposition'))||decodeURIComponent(url.pathname.split('/').pop());
      const filename=documentFile.test(suggested)&&/\.pdf$/i.test(suggested)?suggested:
        (job.paperTitle||job.courses?.[0]||'Exam paper').replace(/[\\/:*?"<>|\x00-\x1f]/g,' ').slice(0,65).trim()+'.pdf';
      let binary='';
      for(let i=0;i<data.length;i+=16384)binary+=String.fromCharCode(...data.subarray(i,i+16384));
      return {files:[{filename,file:btoa(binary)}],partial:false,...(detail?{detail}:{})};
    }
    return start(download);
  }
  async function stamp(parts){
    const bytes=new TextEncoder().encode(typeof parts==='string'?parts:JSON.stringify(parts));
    const digest=await window.crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  }
  // ETD renders its signed-in account only on the landing page. Carry a
  // one-way identifier into this request's popup, never a name or cookie.
  function identifyReader(){
    if(state.account!==undefined||!window.crypto?.subtle)return;
    const logout=all(document,'.ivu-card .ivu-card-body button.login-btn')
      .find(b=>visible(b)&&/^(?:logout|sign out|退出登录)$/i.test(label(b)));
    const row=logout?.closest('.ivu-card-body')?.querySelector('p');
    if(!visible(row)||!label(row))return;
    state.account=null;
    stamp(['etd-account',label(row)]).then(value=>{state.account=value;},()=>{state.account='';});
  }
  const approvalKey='ai-xue.etd.EXAMXJTLU.v1';
  const pendingKey=approvalKey+'.pending';
  function policy(){
    const assist={state:'assist',reason:'policy'},wait={state:'wait'};
    const policy=document.querySelector('.policy');
    const panel=policy?.querySelector('.policy-content'),buttons=policy?.querySelector('.policy-btn');
    const controls=all(document,'button,a,[role=button]').filter(el=>visible(el)&&
      /^(?:(?:i )?agree|accept|confirm|同意|接受)$/i.test(label(el)));
    if(!controls.length)return waiting('no-catalog');
    const agree=controls[0];
    if(job.step!=='etd'||location.hash!=='#/Policy/EXAMXJTLU'||location.pathname!=='/index.html'||
      !/^[a-f0-9]{64}$/.test(job.etdAccount||'')||!window.crypto?.subtle||
      controls.length!==1||!agree.matches('button.ivu-btn')||label(agree)!=='Agree'||!buttons?.contains(agree)||
      label(policy.querySelector('.policy-title'))!=='User Agreement'||!visible(panel))return assist;
    // Scope the preference to this browser profile, signed-in student, full
    // agreement text and every linked policy. The school still gets a normal
    // Agree click on every visit. Unknown or changed terms need a new choice.
    const content=()=>JSON.stringify([clean(panel.innerText,Infinity),all(panel,'a[href]').map(a=>a.href)]);
    const body=content();
    if(!panel.innerText.trim()||!agree.isConnected)return assist;
    if(state.acceptedAt)return Date.now()-state.acceptedAt<4500?wait:assist;
    if(state.terms?.body!==body||state.terms.button!==agree||state.terms.account!==job.etdAccount){
      state.terms?.dispose?.();
      const review=state.terms={body,button:agree,account:job.etdAccount};
      // The school selector discloses and links the terms reviewed on
      // 2026-12-23. An initial click there does not cover a future revision.
      const published='f23cbad6b6fce6fde30c3cd0b6d03f6c9a609a7e6bb17f1dd443579aa55ce388';
      Promise.all([stamp([job.etdAccount,body]),stamp(body)]).then(([id,version])=>{
        review.id=id;
        review.authorized=job.agreeEtd===true&&version===published;
      },()=>{review.id='';});
      return wait;
    }
    const review=state.terms;
    if(review.id===undefined)return wait;
    if(!review.id)return assist;
    const current=()=>review===state.terms&&location.hash==='#/Policy/EXAMXJTLU'&&agree.isConnected&&
      visible(agree)&&buttons.contains(agree)&&label(agree)==='Agree'&&content()===body;
    function pending(){
      // A full document navigation discards the reader. Keep a transaction
      // scoped to this request until the school actually opens the catalogue.
      state.acceptedAt=Date.now();
      state.approval={request:job.request,account:job.etdAccount,id:review.id};
      try{sessionStorage.setItem(pendingKey,JSON.stringify(state.approval));}catch{}
    }
    let saved;
    try{saved=localStorage.getItem(approvalKey);}catch{}
    const previous=job.etdApproval||saved;
    if(previous===review.id||(!previous&&review.authorized)){
      if(current()&&onceClick(agree,'etd:agreement'))pending();
      return state.acceptedAt?wait:assist;
    }
    if(!review.dispose){
      // Only the school's own Agree button can record a manual choice.
      const note=document.createElement('p');
      note.textContent='点击 Agree 后，AI 学会为此账号自动确认相同条款。清除学校登录可撤销。';
      note.style.cssText='margin:8px auto;font-size:13px;line-height:1.5;text-align:center';
      buttons.append(note);
      const chose=event=>{
        if(event.isTrusted&&note.isConnected&&current())pending();
      };
      agree.addEventListener('click',chose,true);
      review.dispose=()=>{agree.removeEventListener('click',chose,true);note.remove();};
    }
    return assist;
  }
  function past(){
    const route=(location.hash.slice(1)||location.pathname).split('?')[0];
    if(/^\/Policy\/[\w-]+$/i.test(route))return policy();
    if(job.step==='etd'&&route==='/SearchDetail/EXAMXJTLU'&&job.etdAccount&&!state.checkedApproval){
      state.checkedApproval=true;
      let pending=state.approval;
      try{
        pending??=JSON.parse(sessionStorage.getItem(pendingKey)||'null');
        sessionStorage.removeItem(pendingKey);
      }catch{}
      if(pending?.request===job.request&&pending.account===job.etdAccount&&/^[a-f0-9]{64}$/.test(pending.id)){
        try{localStorage.setItem(approvalKey,pending.id);}catch{}
        // Back up only the account-and-terms digest in the active native
        // profile. The ETD login page can clear its own site storage.
        return {state:'wait',etdApproval:pending.id};
      }
    }
    if(route==='/SearchDetail/EXAMXJTLU'&&state.acceptedAt&&document.querySelector('.policy')){
      // A hidden WebView can suspend the SPA's leave transition after Agree.
      // Reload the destination ETD already chose if its old panel is still mounted.
      if(Date.now()-state.acceptedAt>1500&&!state.reloaded){
        state.reloaded=true;
        location.reload();
      }
      return {state:'wait'};
    }
    const findEtdLogin=()=>all(document,'button,a,input[type=button],input[type=submit]').find(el=>{
      const text=label(el)||el.value||'';
      if(!visible(el)||!/^(?:(?:user|sso|xjtlu|student)\s+)?(?:login|sign\s*in)|^(?:用户|学生|统一身份认证)?登录$/i.test(text))return false;
      const form=el.closest('form');
      if(form?.querySelector('input:not([type=hidden]):not([type=button]):not([type=submit])'))return false;
      const href=el.getAttribute('href');
      if(href&&authenticationHosts){
        try{if(isAuthentication(new URL(href,location.href)))return true;}catch{}
      }
      if(!form&&el.matches('.ivu-card .ivu-card-body button.login-btn')){
        const heading=el.closest('.ivu-card')?.querySelector('.ivu-card-head');
        if(/^(?:login|user login|登录|用户登录)$/i.test(label(heading)))return true;
      }
      if(!form&&el.closest('header,nav,.header,.navbar,.top-bar,.ivu-layout-header,.el-header,.user-info,.login-box'))return true;
      for(let container=el.parentElement, i=0;container&&i<5;container=container.parentElement,i++){
        const heading=container.querySelector('h1,h2,h3,h4,legend,.el-card__header,.panel-title')||container.querySelector('.ivu-card-head');
        if(/^(?:user login|login|用户登录|登录)$/i.test(label(heading)))return !form||el.type==='button';
      }
      return /^(?:user login|sso login|xjtlu login|用户登录|统一身份认证登录)$/i.test(text);
    });
    const loginBtn=findEtdLogin();
    if(loginBtn){
      onceClick(loginBtn,'etd:login',{auth:true});
      return waiting('session');
    }
    if(all(document,'.ivu-modal-confirm-body,.ivu-modal-body').some(el=>visible(el)&&
      /please (?:log|sign) in first|请先登录/i.test(label(el))))return {state:'login'};
    if(job.step==='asset'&&/^\/(?:New)?PaperDetail\/[\w-]+\/[\w-]+\/[\w-]+$/.test(route)){
      if(site(job.url)?.hash!==location.hash)return {state:'unavailable',reason:'file-route'};
      return paperOriginal(document);
    }
    if(!/^\/SearchDetail\/[\w-]+$/.test(route)){
      const menu='a,button,[role=button],[role=menuitem],.el-menu-item,.el-card,li';
      const matches=el=>visible(el)&&/^(?:past exam(?:ination)? papers|历年(?:考试)?试卷|往年真题)(?:\s*[›»>])?$/i.test(label(el));
      const tile=all(document,'.paper-item').find(matches);
      const item=tile||all(document,menu).find(matches)||all(document,'span,div,h2,h3,h4').find(matches);
      if(item){
        // The catalogue can render before the SSO callback has settled.
        if(route==='/index'&&job.step==='etd'){
          identifyReader();
          if(state.account===null||(!state.account&&Date.now()-(state.tileAt??=Date.now())<3000))return {state:'wait'};
          if(state.account&&state.account!==job.etdAccount)return {state:'wait',etdAccount:state.account};
        }
        if(route==='/index'&&Date.now()-(state.tileAt??=Date.now())<900)return {state:'wait'};
        if(onceClick(tile||item.closest(menu)||item,'etd:catalog'))state.etdClickedAt=Date.now();
      }
      return waiting(loginBtn?'session':'no-catalog');
    }
    // The catalogue can render cards without permalinks. Give those titles the
    // catalogue link, keeping the year/title in their identity on the server.
    const bridge=job.ebridge||{}, authoritative=bridge.modules||[];
    const aliases=(bridge.handbooks||[]).flatMap(row=>[...row.text.matchAll(
      /\b(?:previous(?:[ _-]+module|[ _-]+course)?[ _-]+codes?|formerly|replaces)\s*[:：=]?\s*((?:[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)(?:\s*[,/;]\s*[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)*)/gi
    )].flatMap(match=>match[1].split(/[,/;]/)));
    const now=Date.now(),found=state.found??=new Map(),lookups=state.lookups??={};
    state.catalog=route;
    if(state.searchStarted&&now-state.searchStarted>=60000)
      return {state:'done',reason:'timeout',data:{catalog:route,papers:[...found.values()].slice(0,500),partial:true,lookups}};
    const courses=[...new Set([...aliases,...authoritative,...(job.courses||[])].map(code).filter(Boolean))];
    if(!courses.length)return {state:'done',reason:'no-courses',data:{catalog:route,papers:[],partial:true}};
    if(!state.started)state.started=now;
    if(all(document,'form#login,input[type=password]').some(visible))return {state:'login'};
    if(state.queryAt&&now-state.queryAt<800)return {state:'wait'};
    if(all(document,'[aria-busy=true],.el-loading-mask,.ivu-spin-show,.ivu-spin-fix').some(visible)){
      if(now-(state.queryAt||state.started)<8000)return {state:'wait'};
      return {state:'done',reason:'timeout',data:{catalog:route,papers:[...found.values()].slice(0,500),partial:true,lookups}};
    }
    function collect(title,path,row){
      if(!state.query)return;
      const structured=row.cells?.length===4&&row.closest('table.paper-search-list')&&path!==route;
      const source=structured?label(row.cells[1]):title;
      const matches=[...source.matchAll(/\b[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?\b/gi)].map(m=>code(m[0]));
      if(!matches.includes(state.query))return;
      const module=state.query;
      const year=(structured?label(row.cells[3]):title).match(/\b(?:19|20)\d{2}(?:[/-]\d{2,4})?\b/)?.[0]||'';
      if(structured)title=label(row.cells[0])||title;
      // Prefer a record-level link when the same title appears on a generic card.
      const k=module+':'+(path===route?path+':'+title:path);
      const generic=module+':'+route+':'+title;
      const byTitle=state.linkedTitles??=new Set();
      if(path!==route){byTitle.add(generic);found.delete(generic);}
      else if(byTitle.has(generic))return;
      const downloadable=!!paperButton(row);
      if(job.step==='asset'&&state.query===module&&job.paperTitle===title)state.paperRow=row;
      found.set(k,{title,course:module,year,route:path,...(downloadable&&path===route?{downloadable:true}:{})});
    }
    const container='tr,.search-result,.result-item,.search-item,[data-record-id],li';
    const rowText=row=>row?.cells?.length?[...row.cells].map(label).filter(Boolean).join(' '):label(row);
    const linked=new Set(),page=[],candidates=[];
    for(const a of all(document,'a[href],[data-route],[data-href]')){
      const href=a.getAttribute('data-route')||a.getAttribute('data-href')||a.getAttribute('href');
      const url=site(href);if(!url)continue;
      const path=(url.hash.slice(1)||url.pathname).split('?')[0];
      if(!/^\/(?:New)?PaperDetail\/[\w-]+\/[\w-]+\/[\w-]+$/.test(path))continue;
      const row=a.closest(container)||a;
      const title=rowText(row);
      linked.add(row);page.push(path+':'+title);candidates.push([title,path,row]);
    }
    for(const row of all(document,'tbody tr,.search-result,.result-item,.search-item,[data-record-id]')){
      if(linked.has(row)||[...linked].some(item=>row.contains(item)))continue;
      const title=rowText(row);
      if(title){page.push(title);candidates.push([title,route,row]);}
    }
    // Search results without a permalink are re-opened by exact course and title.
    // The short-lived PDF URL never leaves the authenticated school view.
    const search=[...all(document,'input.ivu-input'),...all(document,'input[type=search],input[type=text],input:not([type])')].find(input=>
      !input.disabled&&!input.readOnly&&input.getClientRects().length&&
      !/elevator|pagination/.test(input.parentElement?.className||'')&&
      (input.classList?.contains?.('ivu-input')||input.type==='search'||
        /关键词|关键字|题名|课程代码|检索|keyword|module code|search/i.test(
          input.placeholder||input.getAttribute('aria-label')||'')));
    const box=search?.closest?.('[role=search],form,.search-box,.search-bar,.search-form,.el-input-group')||search?.closest?.('.ivu-row')||search?.parentElement;
    const isSearchBtn=el=>visible(el)&&/^(?:search|find|检索|搜索|查询)$/i.test(label(el)||el.getAttribute('aria-label')||el.getAttribute('value')||'');
    const button=(box&&all(box,'button,[role=button],input[type=submit]').find(isSearchBtn))||
      all(document,'button.search-btn').find(el=>isSearchBtn(el)&&!el.closest?.('form#login'));
    const done=(partial=false)=>({state:'done',data:{catalog:route,papers:[...found.values()].slice(0,500),lookups,
      partial:!!partial||!!state.partial||found.size>=500||courses.length>30}});
    if(!search||!button||button.disabled||box?.querySelector('input[type=password]')){
      if(button?.disabled&&state.query)return {state:'working'};
      if(now-state.started>=12000)return {state:'assist',reason:'no-search',partial:done(true).data};
      return {state:'wait'};
    }
    // A person may have edited the search in the school window. Leave their query alone.
    if(search.value.trim()!==(state.query||''))return done(true);
    if(found.size>=500)return done(true);
    const total=label(document.querySelector('.ivu-page-total'));
    const zero=/^Total\s+0\s+items?$/i.test(total)||
      all(document,'.ivu-table-tip,.el-table__empty-text,.no-result,.no-data').some(el=>visible(el)&&
        /^(?:no (?:data|records|results)(?: found)?|暂无数据|未找到结果)[.!。]?$/i.test(label(el)));
    const fingerprint=JSON.stringify([page,total]);
    function beforeRequest(){
      state.before=fingerprint;state.queryAt=now;
      state.requestAt=window.performance?.now();
    }
    // Only advance a search we initiated. A single, visible, inert-until-clicked
    // pager button is allowed. Do not follow arbitrary links or submit a form.
    if(state.query&&search.value.trim()===state.query){
      const pagers=[...all(document,'.ivu-page-next:not(.ivu-page-disabled)'),...all(document,'.el-pagination button.btn-next, .pagination button[aria-label], nav[aria-label] button[aria-label]')]
        .filter(b=>!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&b.getClientRects().length&&
          (!b.form||b.type==='button')&&(b.classList?.contains?.('ivu-page-next')||b.matches?.('.el-pagination button.btn-next')||
          /^(?:next(?: page)?|下一页)$/i.test(b.getAttribute('aria-label')||b.getAttribute('title')||'')));
      // Consecutive searches may both show "Total 0 item". In that case
      // require a fresh, successful same-origin request before counting zero.
      const fresh=fingerprint!==state.before||zero&&window.performance?.getEntriesByType?.('resource').some(entry=>
        ['fetch','xmlhttprequest'].includes(entry.initiatorType)&&entry.startTime>=state.requestAt&&
        (!entry.responseStatus||entry.responseStatus===200)&&site(entry.name));
      const ready=fresh&&(zero||page.length)&&!state.seenPages.has(fingerprint);
      if(!ready&&now-state.queryAt<6000)return {state:'working'};
      if(ready&&!zero)for(const row of candidates)collect(...row);
      if(state.paperRow?.isConnected)return paperOriginal(state.paperRow);
      if(ready&&pagers.length===1&&state.pages<40){
        state.seenPages.add(fingerprint);state.pages++;beforeRequest();
        pagers[0].click();
        return {state:'working'};
      }
      const incomplete=!ready||pagers.length>0||found.size>=500;
      lookups[state.query]=incomplete?'incomplete':'done';
      if(incomplete)state.partial=true;
    }
    const searched=state.searched??=new Set();
    const next=courses.slice(0,30).find(c=>!searched.has(c));
    if(!next)return done();
    if(now-state.started<1200)return {state:'wait'};
    state.searchStarted??=now;
    beforeRequest();state.query=next;searched.add(next);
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
    const response=await get(url,{redirect:'follow'},45000);
    // Keep batches small, but allow a single large PDF or slide deck.
    const max=64*1024*1024,batch=15*1024*1024;
    const candidates=[],files=[];let used=0,partial=false,issue='NO_FILES',next=0,ignored=false;
    const offset=Number.isInteger(job.offset)&&job.offset>0?job.offset:0;
    const isHtml=res=>/(?:text\/html|application\/xhtml\+xml)/i.test(res.headers.get('content-type')||'');
    const seen=new Set();
    async function addCandidates(res){
      if(!isHtml(res)){candidates.push(res);return;}
      const doc=await dom(res);
      for(const node of all(doc,'a[href],iframe[src],object[data],embed[src]')){
        const rawLink=node.getAttribute('href')||node.getAttribute('src')||node.getAttribute('data');
        const link=plugin(rawLink,pageURLs.get(doc));
        if(link&&!seen.has(link)){
          seen.add(link);
          try{
            const name=pluginFilename(link);
            if(documentFile.test(name)||!/[.][a-z0-9]{1,8}$/i.test(name))candidates.push(link);
            else ignored=true;
          }
          catch{partial=true;}
        }
      }
    }
    await addCandidates(response);
    if(!isResource&&job.only?.length){
      const selected=new Set(job.only);
      const documents=candidates.filter(entry=>typeof entry==='string'&&documentFile.test(pluginFilename(entry)));
      candidates.splice(0,candidates.length,...documents.filter((_,i)=>selected.has(i)));
    }
    let canRetry=isResource&&isHtml(response);
    for(let i=offset;i<candidates.length||canRetry;i++){
      if(i===candidates.length){
        if(files.length||issue==='SESSION_EXPIRED')break;
        canRetry=false;
        const direct=new URL(url.href);
        direct.searchParams.set('redirect','1');
        await addCandidates(await get(direct,{redirect:'follow'}));
        if(i===candidates.length)break;
      }
      const entry=candidates[i];
      if(files.length>=50||used>=batch){next=i;break;}
      try{
        const res=typeof entry==='string'?await get(entry,{redirect:'follow'},45000):entry;
        const safe=plugin(res.url)||(!isHtml(res)&&site(res.url)&&/^\/mod\/(resource|folder)\/view\.php$/.test(new URL(res.url).pathname)?res.url:null);
        if(!safe||isHtml(res))throw Error('FILE_ROUTE');
        const filename=pluginFilename(safe,res);
        if(!documentFile.test(filename)){ignored=true;continue;}
        const data=await bytes(res,files.length?batch-used:max);if(!data.length)throw Error('NO_FILES');
        used+=data.length;let binary='';
        for(let i=0;i<data.length;i+=16384)binary+=String.fromCharCode(...data.subarray(i,i+16384));
        const {folders}=folderMember(typeof entry==='string'?entry:safe,filename);
        files.push({filename,file:btoa(binary),...(folders.length?{folders}:{})});
      }catch(error){
        if(error.message==='FILE_SIZE'&&files.length&&i>offset){next=i;break;}
        partial=true;
        if(issue==='NO_FILES'||readReason(error)==='session')issue=error.message;
      }
    }
    if(!files.length&&ignored&&!partial)return {files:[],unsupported:true};
    if(!files.length)throw Error(issue);
    return {files,partial,...(next?{next}:{})};
  }
  const learningReady=window.M?.cfg?.sesskey&&!document.querySelector('body.notloggedin,form#login,#page-login-index');
  if(!learningReady){
    const action=signIn();
    if(action)return action;
  }
  if(job.step==='ebridge')return job.programme?programmeHistory():checkpoint(exams());
  if(job.step==='etd'||job.step==='asset'&&site(job.url)?.hash.match(/^#\/(?:SearchDetail|(?:New)?PaperDetail)\//))return checkpoint(past());
  if(job.step==='lm'||job.step==='asset'){
    if(!learningReady)return waiting('session');
    return start(job.step==='lm'?learning:material);
  }
  return {state:'unavailable'};
}
