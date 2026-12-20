function readSchool(job){
  'use strict';
  // Native code checks the top-level origin before every call and again before use.
  // No credential, raw response HTML, arbitrary link or browser state crosses the bridge.
  if(window.top!==window||location.origin!==job.origin)return {state:'unavailable'};
  if(document.readyState==='loading')return {state:'wait'};
  const authenticationHosts=job.authenticationHosts;
  const isAuthentication=url=>url.protocol==='https:'&&!url.port&&
    !url.username&&!url.password&&authenticationHosts.includes(url.hostname);
  if(authenticationHosts&&isAuthentication(new URL(location.href))){
    // An identity provider may briefly render an auto-submit form with hidden inputs.
    const prompt=[...document.querySelectorAll('input')].some(input=>{
      if(!['text','email','password','tel','number'].includes(input.type)||
         !input.getClientRects().length||input.closest('[hidden],[aria-hidden=true]')||
         window.getComputedStyle(input).visibility!=='visible'||
         input.checkVisibility?.({opacityProperty:true,visibilityProperty:true})===false)return false;
      if(input.type==='email'||input.type==='password')return true;
      return ['autocomplete','name','id','placeholder','aria-label'].some(attr=>
        /user(?:name|id)?|login|account|email|otp|code|captcha|verification|学号|工号|账号|用户名|邮箱|验证码/i
          .test(input.getAttribute(attr)||''));
    });
    return {state:prompt?'login':'wait'};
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
      const {partial}=checkpoint({},true);
      return {state:'done',data:partial||{courses:[],partial:true}};
    }
    return checkpoint({state:'working',...(state.learning?{completed:state.completed.size,total:state.learning.courses.length}:{})});
  }
  const all=(el,selector)=>[...el.querySelectorAll(selector)];
  const clean=(value,n=400)=>String(value||'').replace(/\s+/g,' ').trim().slice(0,n);
  const label=node=>clean(node?.innerText||node?.textContent);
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
    fn().then(result=>{state.result={state:'done',data:result};},()=>{state.result={state:'unavailable'};});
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
      const tabs=all(document,'[role=tab]').filter(el=>/^sso login$/i.test(label(el)||el.title));
      const available=all(document,'[role=tabpanel] input[type=button]').filter(el=>{
        const pane=el.closest('[role=tabpanel]');
        return el.getAttribute('value')==='XJTLU Account'&&!el.disabled&&el.getClientRects().length&&
          !pane.querySelector('input[type=password],input[type=email],input[type=text],input[autocomplete=one-time-code]');
      });
      if(tabs.length===1&&available.length===1&&!state.sso&&(job.redirects||0)<9){
        state.sso=Date.now();available[0].click();return {state:'wait'};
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
    if(entry&&!state.sso&&(job.redirects||0)<9){
      state.sso=Date.now();
      entry.click();
      return {state:'wait'};
    }
    if(state.sso&&Date.now()-state.sso<2200)return {state:'wait'};
    if(prompt||entry)return authenticationHosts?waiting():{state:'login'};
    return null;
  }
  function onceClick(el,key='visit'){
    if(!el||state[key]||(job.redirects||0)>12)return false;
    const href=el.getAttribute('href');
    if(href&&!href.startsWith('javascript:')){
      const url=site(href);
      if(!url||(!href.startsWith('#')&&url.href===location.href))return false;
    }
    state[key]=true;el.click();return true;
  }
  function waiting(){
    if(!state.waiting)state.waiting=Date.now();
    return {state:Date.now()-state.waiting>12000
      ? (['ebridge','etd'].includes(job.step)?'assist':'unavailable') : 'wait'};
  }
  const programName=/^program(?:me)? and module(?:s)?$/i;
  const handbookName=/^(?:module handbook(?:\s*[-:：]\s*[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)?|[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?\s*[-:：]?\s*module handbook)$/i;
  function bridgeExtras(doc, result, pageTitle=''){
    const visible=node=>!node.closest('[hidden],[aria-hidden=true]')&&
      (doc!==document&&!doc.defaultView||node.getClientRects().length);
    const headings=all(doc,'h1,h2,h3,h4,caption,[aria-current=page]').filter(visible).map(label);
    const named=pattern=>pattern.test(pageTitle)||headings.some(value=>pattern.test(value));
    if(named(programName)){
      for(const table of all(doc,'table').filter(visible)){
        const lines=[...table.rows];
        const header=lines.findIndex(row=>[...row.cells].some(cell=>exact(label(cell))==='modulecode'));
        if(header<0||[...lines[header].cells].some(cell=>exact(label(cell))==='seatno.'))continue;
        const col=[...lines[header].cells].findIndex(cell=>exact(label(cell))==='modulecode');
        for(const row of lines.slice(header+1)){
          if(!visible(row)||!row.cells[col])continue;
          const module=code(label(row.cells[col]));
          if(module&&result.modules.size<100)result.modules.add(module);
        }
      }
    }
    if(!named(handbookName))return;
    const area=doc.querySelector('main,[role=main],#content');
    if(!area||!visible(area)||area.querySelector('input[type=password],input[autocomplete=one-time-code]'))return;
    const copy=area.cloneNode(true);
    all(copy,'script,style,form,iframe,nav,[hidden],[aria-hidden=true]').forEach(node=>node.remove());
    all(copy,'br,p,li,tr,h1,h2,h3,h4').forEach(node=>node.append('\n'));
    all(copy,'th,td').forEach(node=>node.append('  '));
    const content=(area.innerText||copy.textContent).trim().slice(0,16000);
    if(/\b(?:sesskey|password|cookie|access.token|authorization|bearer)\b\s*[:= ]/i.test(content))return;
    const module=code(content.match(/\bmodule code\s*[:：]?\s*([A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)\b/i)?.[1]||
      [pageTitle,...headings].find(value=>handbookName.test(value)&&/\d/.test(value))?.replace(/^module handbook\s*[-:：]\s*/i,''));
    if(module&&result.handbooks.size<8)result.handbooks.set(module,{course:module,text:content});
  }
  function bridgeResult(docs,table){
    const extras=state.extras??={modules:new Set(),handbooks:new Map()};
    const finish=()=>({...table,...(extras.modules.size?{modules:[...extras.modules]}:{}),
      ...(extras.handbooks.size?{handbooks:[...extras.handbooks.values()]}:{})});
    const links=new Map();
    for(const doc of docs){
      bridgeExtras(doc,extras);
      for(const link of all(doc,'a[href]')){
        const title=label(link);
        if(!link.getClientRects().length||(!programName.test(title)&&!handbookName.test(title)))continue;
        const href=link.getAttribute('href');
        const url=site(href,doc.URL);
        if(url&&href&&!href.startsWith('#')&&url.href!==doc.URL&&!url.hash&&
          !/login|logout|signout|download|delete|submit|password|token|session|\bsid\b/i.test(url.pathname+url.search))
          links.set(url.href,title);
      }
    }
    if(links.size&&!state.bridgeLookup){
      state.bridgeLookup=Promise.all([...links].slice(0,8).map(async ([url,title])=>{
        try{bridgeExtras(await dom(await get(url,{redirect:'error'},4000)),extras,title);}catch{}
      }));
    }
    if(!table)return;
    state.bridgeTable=table;
    if(!state.bridgeLookup)return {state:'done',data:finish()};
    return start(async()=>{
      let timer;
      try{await Promise.race([state.bridgeLookup,new Promise(resolve=>{timer=setTimeout(resolve,4500);})]);}
      finally{clearTimeout(timer);}
      return finish();
    });
  }
  function exams(){
    const fields=['Module Code','Module Title','Date','Day','Admission Time (UTC+8)','Exam Start Time (UTC+8)','Exam Duration','Exam Room/Campus','Seat No.','Area','Entrance'];
    const expected=fields.map(exact);
    const docs=[document];
    for(const frame of all(document,'iframe')){
      try{if(frame.contentDocument&&frame.contentWindow.location.origin===location.origin)docs.push(frame.contentDocument);}catch{}
    }
    for(const doc of docs){
      for(const table of all(doc,'table')){
        const lines=[...table.rows];
        const index=lines.findIndex(tr=>tr.cells.length===11&&expected.every(k=>[...tr.cells].some(cell=>exact(label(cell))===k)));
        if(index<0)continue;
        const headers=[...lines[index].cells].map(label),rows=[];
        const moduleCol=headers.findIndex(h=>exact(h)==='modulecode');
        let partial=false;
        for(const tr of lines.slice(index+1)){
          if(!label(tr)||tr.closest('tfoot')||tr.cells.length===1&&/no (results|examinations|records|data)|暂无(?:考试|数据)/i.test(label(tr)))continue;
          if(rows.length>=300){partial=true;break;}
          if(tr.cells.length!==11){partial=true;continue;}
          const values=[...tr.cells].map(c=>clean(label(c),250));
          if(exact(values[moduleCol])==='modulecode')continue;
          if(!code(values[moduleCol])){partial=true;continue;}
          rows.push(values);
        }
        if(!rows.length&&!/no (results|examinations|records|data)|暂无(?:考试|数据)/i.test(label(table)))continue;
        return bridgeResult(docs,{headers,rows,...(partial?{partial}: {})});
      }
    }
    bridgeResult(docs);
    const controls=docs.flatMap(doc=>all(doc,'a, button, [role=link], [role=button], [role=menuitem],.panel-title,.accordion-toggle,.nav-link'));
    const simplified=el=>label(el).replace(/^[^\p{L}]+|[^\p{L}]+$/gu,'').replace(/\s+/g,' ').trim();
    const item=controls.find(x=>/^(?:my )?(?:exam(?:ination)? timetable|考试时间表|我的考试安排)$/i.test(simplified(x)));
    if(item){
      onceClick(item);
      return waiting();
    }
    for(const pattern of [/^(?:exams?(?: and results)?|examinations?(?: and assessments?)?|assessments?|考试安排|考试)$/i,
                         /^(?:students?(?: home| portal| services)?|my (?:study|studies)|academic (?:services|records)|学生服务)$/i]){
      const parent=controls.find(el=>pattern.test(simplified(el))&&el.getAttribute('aria-expanded')!=='true');
      if(parent&&onceClick(parent,'parent:'+simplified(parent)))break;
    }
    return waiting();
  }
  async function get(raw,options={},timeout=15000){
    const url=site(raw);if(!url)throw Error();
    const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),timeout);
    try{
      const res=await fetch(url,{...options,credentials:'same-origin',mode:'same-origin',cache:'no-store',signal:ctl.signal});
      if(!res.ok||!site(res.url||url.href))throw Error();
      return res;
    }finally{clearTimeout(timer);}
  }
  async function bytes(res,max){
    if(Number(res.headers.get('Content-Length'))>max||!res.body)throw Error();
    const stream=res.body.getReader(),chunks=[];
    let total=0,expired=false;
    const timer=setTimeout(()=>{expired=true;stream.cancel().catch(()=>{});},20000);
    try{
      for(;;){
        const {value,done}=await stream.read();if(done)break;
        total+=value.length;
        if(total>max){await stream.cancel();throw Error();}
        chunks.push(value);
      }
      if(expired)throw Error();
    }finally{clearTimeout(timer);stream.releaseLock();}
    const data=new Uint8Array(total);
    let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
    return data;
  }
  async function dom(res){
    const raw=new TextDecoder().decode(await bytes(res,4*1024*1024));
    const doc=new DOMParser().parseFromString(raw,'text/html');
    if(doc.querySelector('form#login,body.notloggedin,#page-login-index'))throw Error();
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
        const name=decodeURIComponent(new URL(link).pathname.split('/').pop());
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
        catch{row.partial=true;continue;}
        const area=page.querySelector(courseRegion)||page;
        if(area===page&&!page.querySelector('li.activity,[data-activityname]'))row.partial=true;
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
          catch{row.partial=true;continue;}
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
        }catch{row.partial=true;}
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
          }catch{row.partial=true;}
        }));
      }
    }catch{row.partial=true;}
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
      if(packet.error||!Array.isArray(packet.data?.courses))throw Error();
      for(const course of packet.data.courses){
        if(!enroll(course.id,course.shortname,course.fullname))snapshot.partial=true;
      }
      if(packet.data.courses.length&&!available.size)throw Error();
      if(packet.data.nextoffset>packet.data.courses.length)snapshot.partial=true;
    }catch{
      snapshot.partial=true;
      const dashboard=await dom(await get('/my/courses.php'));
      const area=dashboard.querySelector(courseRegion)||dashboard;
      for(const link of all(area,'a[href]')){
        const url=pageLink(dashboard,link);
        if(url?.pathname==='/course/view.php')enroll(url.searchParams.get('id'),name(link),link.title);
      }
      if(!available.size)throw Error();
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
      const menu='a,button,[role=button],[role=menuitem],.el-menu-item,li';
      const matches=el=>el.childElementCount<4&&/^(?:past exam(?:ination)? papers|历年试卷|往年真题)$/i.test(label(el));
      const item=all(document,menu).find(matches)||all(document,'span,div').find(matches);
      if(item)onceClick(item.closest(menu)||item);
      return waiting();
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
      return {state:'done',data:{catalog:route,papers:[...found.values()].slice(0,500),partial:true}};
    const courses=[...new Set([...aliases,...authoritative,...(job.courses||[])].map(code).filter(Boolean))];
    if(!courses.length)return {state:'done',data:{catalog:route,papers:[],partial:true}};
    if(!state.started)state.started=now;
    if(document.querySelector('form#login,input[type=password]'))return {state:'wait'};
    if(state.queryAt&&now-state.queryAt<300)return {state:'wait'};
    if(document.querySelector('[aria-busy=true],.el-loading-mask:not([style*="display: none"])')
      &&now-(state.queryAt||state.started)<8000)return {state:'wait'};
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
      if(now-state.started>=12000&&found.size)return done(true);
      return {state:now-state.started>=12000?'assist':'wait'};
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
    if(!url||!/^\/pluginfile\.php\/\d+\/mod_(resource|folder)\/content\/[^?#]+$/.test(url.pathname))return null;
    url.search='';url.hash='';return url.href;
  }
  async function material(){
    const url=site(job.url);
    if(!url||!/^\/mod\/(resource|folder)\/view\.php$/.test(url.pathname)||!number(url.searchParams.get('id')))throw Error();
    const response=await get(url);
    const max=15*1024*1024;
    const candidates=[],files=[];let used=0,partial=false;
    if((response.headers.get('content-type')||'').includes('text/html')){
      const doc=await dom(response);
      const seen=new Set();
      for(const node of all(doc,'a[href],iframe[src],object[data],embed[src]')){
        const link=plugin(node.getAttribute('href')||node.getAttribute('src')||node.getAttribute('data'),pageURLs.get(doc));
        if(link&&!mediaFile.test(link)&&!seen.has(link)){seen.add(link);candidates.push(link);}
      }
    }else candidates.push(response);
    for(const entry of candidates){
      if(files.length>=100){partial=true;break;}
      try{
        const res=typeof entry==='string'?await get(entry):entry;
        const safe=plugin(res.url);
        if(!safe||/html/i.test(res.headers.get('content-type')||''))throw Error();
        const filename=decodeURIComponent(new URL(safe).pathname.split('/').pop());
        if(mediaFile.test(filename))continue;
        if(!documentFile.test(filename))throw Error();
        const data=await bytes(res,max-used);if(!data.length)throw Error();
        used+=data.length;let binary='';
        for(let i=0;i<data.length;i+=16384)binary+=String.fromCharCode(...data.subarray(i,i+16384));
        files.push({filename,file:btoa(binary)});
      }catch{partial=true;}
    }
    if(!files.length)throw Error();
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
    if(!learningReady)return waiting();
    return start(job.step==='lm'?learning:material);
  }
  return {state:'unavailable'};
}
