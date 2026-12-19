function readSchool(job){
  'use strict';
  // Native code checks the top-level origin before every call and again before use.
  // No credential, raw response HTML, arbitrary link or browser state crosses the bridge.
  if(window.top!==window||location.origin!==job.origin||document.readyState==='loading')return {state:'wait'};
  const key=Symbol.for('ai-xue.school.'+job.request+'.'+job.step);
  const state=window[key]??={visited:false,pending:false};
  if(state.result){const value=state.result;delete window[key];return value;}
  if(state.pending)return {state:'working'};
  const all=(el,selector)=>[...el.querySelectorAll(selector)];
  const clean=(value,n=400)=>String(value||'').replace(/\s+/g,' ').trim().slice(0,n);
  const label=node=>clean(node?.innerText||node?.textContent);
  const exact=value=>clean(value).replace(/\s+/g,'').toLowerCase();
  const number=value=>/^[1-9]\d{0,11}$/.test(String(value));
  const code=value=>clean(value).toUpperCase().match(/^([A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)(?![A-Z0-9])/)?.[1].replace(/\s/g,'');
  function site(raw){
    try{
      const url=new URL(raw,location.href);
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
      if(el.closest('[role=tab]')||el.getAttribute('href').startsWith('#'))return false;
      const href=el.getAttribute('href'), url=site(href);
      if(url&&/^\/auth\/saml2\/login\.php$/i.test(url.pathname))return true;
      if(!loginLabel.test(label(el)))return false;
      try{
        const link=new URL(href,location.href);
        return !link.username&&!link.password&&(!!url||(link.protocol==='https:'&&
          !link.port&&(/\.xjtlu\.edu\.cn$/.test(link.hostname)||link.hostname==='login.microsoftonline.com')));
      }catch{return false;}
    });
    const buttons=all(document,'button[type=button],[role=button]:not(a)').filter(el=>
      !el.disabled&&!el.closest('form')&&loginLabel.test(label(el)));
    const entry=links.find(el=>el.getClientRects().length&&site(el.getAttribute('href'))?.pathname==='/auth/saml2/login.php')||
      (links.length+buttons.length===1?(links[0]||buttons[0]):null);
    if(entry&&!state.sso&&(job.redirects||0)<9){
      state.sso=Date.now();
      entry.click();
      return {state:'wait'};
    }
    if(state.sso&&Date.now()-state.sso<2200)return {state:'wait'};
    if(prompt||entry)return {state:'login'};
    return null;
  }
  function onceClick(el,key='visit'){
    if(!el||state[key]||(job.redirects||0)>12)return false;
    const href=el.getAttribute('href');
    if(href&&!href.startsWith('javascript:')&&!site(href))return false;
    state[key]=true;el.click();return true;
  }
  function waiting(){
    if(!state.waiting)state.waiting=Date.now();
    return {state:Date.now()-state.waiting>12000?'unavailable':'wait'};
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
        for(const tr of lines.slice(index+1)){
          if(!label(tr)||tr.closest('tfoot')||tr.cells.length===1&&/no (results|examinations|records|data)/i.test(label(tr)))continue;
          if(tr.cells.length!==11||rows.length>=300)return {state:'unavailable'};
          const values=[...tr.cells].map(c=>clean(label(c),250));
          if(!code(values[headers.findIndex(h=>exact(h)==='modulecode')]))return {state:'unavailable'};
          rows.push(values);
        }
        if(!rows.length&&!/no (results|examinations|records|data)/i.test(label(table)))continue;
        return {state:'done',data:{headers,rows}};
      }
    }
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
  async function get(raw,options={}){
    const url=site(raw);if(!url)throw Error();
    const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),15000);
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
    return doc;
  }
  function name(el){
    const copy=(el.querySelector('.instancename,.activityname')||el).cloneNode(true);
    all(copy,'.accesshide,.sr-only,.visually-hidden,.badge,[aria-hidden=true]').forEach(e=>e.remove());
    return label(copy);
  }
  async function readCourse(course){
    const row={id:String(course.id),shortname:clean(course.shortname,200),materials:[],notices:[]};
    const forums=new Set(),ids=new Set();
    try{
      const page=await dom(await get('/course/view.php?id='+row.id));
      if(!page.querySelector('#region-main,.course-content,li.activity,[data-region=course-content]'))throw Error();
      for(const link of all(page,'a[href]')){
        const url=site(link.getAttribute('href'));if(!url)continue;
        const kind=/^\/mod\/(resource|folder|forum)\/view\.php$/.exec(url.pathname)?.[1];
        const id=url.searchParams.get('id'),title=name(link);
        if(!kind||!number(id)||!title||ids.has(id))continue;
        ids.add(id);
        if(kind==='forum'){
          if(/announcement|news forum|course news|通知|公告|课程新闻/i.test(title))forums.add(id);
          continue;
        }
        const activity=link.closest('.activity,[data-for]')||link;
        const updated=clean(activity.querySelector('time[datetime]')?.getAttribute('datetime')||activity.getAttribute('data-timemodified'),100);
        if(row.materials.length<300)row.materials.push({kind,id,title,updated});else row.partial=true;
      }
      const posts=new Map();
      for(const id of forums){
        // Fetch only numbered pages of the same announcement forum. Never replay
        // arbitrary pagination URLs, which can include login/session parameters.
        const pages=new Set([0]);
        for(const page of pages){
          let forum;
          try{forum=await dom(await get('/mod/forum/view.php?id='+id+(page?'&page='+page:'')));}
          catch{row.partial=true;continue;}
          let found=false;
          for(const link of all(forum,'a[href]')){
            const url=site(link.getAttribute('href'));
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
          if(!body||body.length>200000){row.partial=true;return;}
          const updated=clean(post.querySelector('time[datetime]')?.getAttribute('datetime'),100);
          return {id,title,updated,body};
        }catch{row.partial=true;}
      }
      // Preserve discussion order even when individual pages finish out of sequence.
      const entries=[...posts];
      for(let i=0;i<entries.length;i+=3){
        const batch=await Promise.all(entries.slice(i,i+3).map(readPost));
        row.notices.push(...batch.filter(Boolean));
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
    const args={classification:'inprogress',limit:0,offset:0,sort:'fullname'};
    const response=await get(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify([{index:0,methodname,args}])});
    const [packet]=JSON.parse(new TextDecoder().decode(await bytes(response,6*1024*1024)));
    if(packet.error||!Array.isArray(packet.data?.courses))throw Error();
    const available=packet.data.courses.filter(c=>number(c.id)&&code(c.shortname));
    const courses=[];
    // Bound concurrency and retain the original ordering of course results.
    for(let i=0;i<Math.min(available.length,100);i+=2){
      courses.push(...await Promise.all(available.slice(i,i+2).map(readCourse)));
    }
    if(packet.data.courses.length&&!available.length)throw Error();
    if(available.length>100)for(const course of courses)course.partial=true;
    return {courses};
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
    const now=Date.now(),found=state.found??=new Map(),courses=job.courses.filter(module=>code(module)===module);
    if(!courses.length)return {state:'done',data:{catalog:route,papers:[],partial:true}};
    if(!state.started)state.started=now;
    if(document.querySelector('form#login,input[type=password]'))return {state:'wait'};
    if(state.queryAt&&now-state.queryAt<1400)return {state:'wait'};
    if(document.querySelector('[aria-busy=true],.el-loading-mask:not([style*="display: none"])')
      &&now-(state.queryAt||state.started)<8000)return {state:'wait'};
    function collect(title,path){
      const match=title.match(/\b[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?\b/i);
      const module=match&&code(match[0]);
      if(!module||courses.length&&!courses.includes(module))return;
      const year=title.match(/\b(?:19|20)\d{2}(?:[/-]\d{2,4})?\b/)?.[0]||'';
      if(path===route&&!year)return;
      const k=path===route?path+':'+title:path;
      found.set(k,{title,course:module,year,route:path});
    }
    const container='tr,.search-result,.result-item,.search-item,[data-record-id],li';
    const linked=new Set();
    for(const a of all(document,'a[href],[data-route],[data-href]')){
      const href=a.getAttribute('data-route')||a.getAttribute('data-href')||a.getAttribute('href');
      const url=site(href);if(!url)continue;
      const path=(url.hash.slice(1)||url.pathname).split('?')[0];
      if(!/^\/(?:New)?PaperDetail\/[\w-]+\/[\w-]+\/[\w-]+$/.test(path))continue;
      const row=a.closest(container)||a;
      linked.add(row);collect(label(row),path);
    }
    for(const row of all(document,'tbody tr,.search-result,.result-item,.search-item,[data-record-id]')){
      if(linked.has(row)||[...linked].some(item=>row.contains(item)))continue;
      collect(label(row),route);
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
      if(!found.size&&now-state.started<3000)return {state:'wait'};
      return done(courses.length>0);
    }
    // A person may have edited the search in the school window. Leave their query alone.
    if(search.value.trim()&&search.value.trim()!==state.query)return done(true);
    if(found.size>=500||now-state.started>55000)return done(true);
    // Only advance a search we initiated. A single, visible, inert-until-clicked
    // pager button is allowed. Do not follow arbitrary links or submit a form.
    if(state.query&&search.value.trim()===state.query){
      const pagers=all(document,'.el-pagination button.btn-next, .pagination button[aria-label], nav[aria-label] button[aria-label]')
        .filter(b=>!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&b.getClientRects().length&&
          (!b.form||b.type==='button')&&(b.matches('.el-pagination button.btn-next')||
          /^(?:next(?: page)?|下一页)$/i.test(b.getAttribute('aria-label')||'')));
      if(pagers.length===1&&found.size>state.previousSize&&state.pages<10){
        state.previousSize=found.size;state.pages++;state.queryAt=now;
        pagers[0].click();
        return {state:'working'};
      }
      if(pagers.length)state.partial=true;
    }
    const searched=state.searched??=new Set();
    const next=courses.slice(0,12).find(c=>!searched.has(c));
    if(!next)return done();
    if(now-state.started<1200)return {state:'wait'};
    state.queryAt=now;state.query=next;searched.add(next);
    state.pages=1;state.previousSize=-1;
    search.value=next;
    search.dispatchEvent(new Event('input',{bubbles:true}));
    search.dispatchEvent(new Event('change',{bubbles:true}));
    if(search.isConnected&&button.isConnected)button.click();
    return {state:'working'};
  }
  function plugin(raw){
    const url=site(raw);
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
        const link=plugin(node.getAttribute('href')||node.getAttribute('src')||node.getAttribute('data'));
        if(link&&!seen.has(link)){seen.add(link);candidates.push(link);}
      }
    }else candidates.push(response);
    for(const entry of candidates){
      if(files.length>=10){partial=true;break;}
      try{
        const res=typeof entry==='string'?await get(entry):entry;
        const safe=plugin(res.url);
        if(!safe||/html/i.test(res.headers.get('content-type')||''))throw Error();
        const filename=decodeURIComponent(new URL(safe).pathname.split('/').pop());
        if(!/^[^\\/:*?"<>|\x00-\x1f]{1,140}\.(pdf|pptx|docx|png|jpe?g|webp|md|txt)$/i.test(filename))throw Error();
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
  if(job.step==='ebridge')return exams();
  if(job.step==='etd')return past();
  if(job.step==='lm'||job.step==='asset'){
    if(!learningReady)return waiting();
    return start(job.step==='lm'?learning:material);
  }
  return {state:'unavailable'};
}
