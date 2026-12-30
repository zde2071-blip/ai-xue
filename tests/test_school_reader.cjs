const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const reader=fs.readFileSync(require.resolve('../desktop/shared/school-reader.js'),'utf8');
const readers='https://core.xjtlu.edu.cn';

function node(text='',attrs={},matches={}){
  return {
    textContent:text,title:attrs.title,childElementCount:0,isConnected:true,
    getAttribute:key=>attrs[key]??null,getClientRects:()=>attrs.hidden?[]:[{}],
    querySelectorAll:selector=>matches[selector]||[],
    querySelector:selector=>matches[selector]?.[0]||null,
    matches:()=>false,closest:()=>null,cloneNode(){return this;},
  };
}

function page(links,region=false){
  const body=node('',{}, {'a[href]':links});
  const doc=node('',{},{
    'a[href]':links,
    'a[href],iframe[src],object[data],embed[src]':links,
    '#region-main,.course-content,[data-region=course-content]':region?[body]:[],
  });
  doc.readyState='complete';
  return doc;
}

function fixture(origin,document,responses=new Map(),{schedule=setTimeout,storage=new Map(),local=new Map(),script=reader}={}){
  const routes=[];
  const window={};
  window.top=window;
  const location={href:origin+'/',origin,pathname:'/',hash:''};
  let now=100000;
  const context=vm.createContext({
    window,location,document,URL,TextDecoder,TextEncoder,AbortController,Event,
    setTimeout:schedule,clearTimeout,Date:{now:()=>now},btoa,
    sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    localStorage:{getItem:key=>local.get(key),setItem:(key,value)=>local.set(key,value)},
    async fetch(raw,options){
      const url=new URL(raw);
      assert.equal(url.origin,origin);
      assert.equal(options.credentials,'same-origin');
      routes.push(url.pathname+url.search);
      const value=responses.get(url.pathname+url.search)||responses.get(url.pathname);
      if(value?.redirect)assert.equal(options.redirect,value.redirect);
      if(value?.stall)return new Promise((resolve,reject)=>{
        options.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});
      });
      const response=new Response(value?.body||'',{status:value?.status??(value?200:404),
        headers:value?.headers});
      if(value?.type)Object.defineProperty(response,'type',{value:value.type});
      Object.defineProperty(response,'url',{value:value?.final||url.href});
      return response;
    },
    DOMParser:class {
      parseFromString(key){
        return responses.get(key).document;
      }
    },
  });
  const read=vm.runInContext('('+script+')',context);
  const run=(step,extra={})=>read({request:'fixture',origin,step,...extra});
  return {run,window,location,routes,advance:ms=>{now+=ms;}};
}

async function untilRead(run,step){
  for(let i=0;i<50;i++){
    const result=run(step);
    if(result.state!=='working')return JSON.parse(JSON.stringify(result));
    await new Promise(resolve=>setImmediate(resolve));
  }
  assert.fail('reader did not settle');
}

test('Learning Mall visits one visible SSO entry without reading credentials',()=>{
  const hidden=node('SSO',{href:'/auth/saml2/login.php?hidden=1',hidden:true});
  const visible=node('XJTLU Account',{href:'/auth/saml2/login.php'});
  const attempted=[];
  hidden.click=()=>attempted.push('hidden');
  visible.click=()=>attempted.push('visible');
  const {run,routes}=fixture(readers,page([hidden,visible]));
  const job={authenticationHosts:['sso.xjtlu.edu.cn']};
  assert.equal(run('lm',job).state,'wait');
  assert.equal(run('lm',job).state,'wait');
  assert.deepEqual(attempted,['visible']);
  assert.deepEqual(routes,[]);
});

test('a SITS Timetables link with the same path and a new query is followed once across documents',()=>{
  const origin='https://ebridge.xjtlu.edu.cn';
  const path='/urd/sits.urd/run/siw_portal.url';
  const storage=new Map();
  let clicks=0;
  const link=node('Timetables',{href:path+'?menu=timetables'});
  link.click=()=>clicks++;
  const makePage=()=>{
    const doc=node('',{}, {'[role=menubar] a[role=menuitem][href]':[link]});
    doc.readyState='complete';
    const result=fixture(origin,doc,new Map(),{storage});
    result.location.href=origin+path;
    return result;
  };
  assert.equal(makePage().run('ebridge').state,'wait');
  assert.equal(makePage().run('ebridge').state,'wait');
  assert.equal(clicks,1);
});

test('Moodle downloads same-origin activity redirects and slash-arguments variants',async()=>{
  const endpoints=new Map([
    ['/mod/resource/view.php?id=11',{redirect:'follow',body:'guide',
      final:readers+'/pluginfile.php/10/mod_resource/content/3/Module%20Handbook.pdf',
      headers:{'Content-Type':'application/pdf'}}],
    ['/mod/folder/view.php?id=12',{redirect:'follow',body:'folder',headers:{'Content-Type':'text/html'}}],
    ['folder',{document:page([node('Slides',{href:'/pluginfile.php?file=%2F11%2Fmod_folder%2Fcontent%2F0%2FSlides.pptx&forcedownload=1'})])}],
    ['/pluginfile.php?file=%2F11%2Fmod_folder%2Fcontent%2F0%2FSlides.pptx',{body:'slides',redirect:'follow'}],
    ['/mod/resource/view.php?id=13',{redirect:'follow',body:'foreign',
      final:'https://example.invalid/pluginfile.php/10/mod_resource/content/3/handbook.pdf'}],
  ]);
  for(const [kind,id,filename] of [['resource',11,'Module Handbook.pdf'],['folder',12,'Slides.pptx'],['resource',13,'']]){
    const {run,window,routes,location}=fixture(readers,page([]),endpoints);
    location.href=readers+'/my';
    window.M={cfg:{sesskey:'fixture'}};
    const result=await untilRead(step=>run(step,{url:readers+'/mod/'+kind+'/view.php?id='+id}),'asset');
    assert.equal(routes[0],'/mod/'+kind+'/view.php?id='+id);
    if(filename){
      assert.equal(result.state,'done',JSON.stringify({kind,result,routes}));
      assert.equal(result.data.files[0].filename,filename);
    }
    else assert.equal(result.state,'unavailable');
  }
});

test('Moodle retries the direct resource route when an embedded file returns HTML',async()=>{
  const activity='/mod/resource/view.php?id=14';
  const embedded='/pluginfile.php/14/mod_resource/content/0/Preview.pdf';
  const endpoints=new Map([
    [activity,{body:'preview',headers:{'Content-Type':'text/html'}}],
    ['preview',{document:page([node('Preview',{src:embedded})])}],
    [embedded,{body:'unavailable preview',headers:{'Content-Type':'text/html'}}],
    [activity+'&redirect=1',{body:'handbook',headers:{'Content-Type':'application/pdf'},
      final:readers+'/pluginfile.php/14/mod_resource/content/0/Module%20Handbook.pdf'}],
  ]);
  const {run,window,routes}=fixture(readers,page([]),endpoints);
  window.M={cfg:{sesskey:'fixture'}};
  const result=await untilRead(step=>run(step,{url:readers+activity}),'asset');
  assert.deepEqual(routes,[activity,embedded,activity+'&redirect=1']);
  assert.equal(result.state,'done');
  assert.equal(result.data.files[0].filename,'Module Handbook.pdf');
});

test('authentication probes require a visible credential input on an exact identity origin',()=>{
  const host='sso.xjtlu.edu.cn';
  const job={authenticationHosts:[host]};
  const hidden=Object.assign(node('',{hidden:true}),{type:'password'});
  const cssHidden=Object.assign(node(),{type:'password',visibility:'hidden'});
  const probeInputs=[hidden,cssHidden];
  const doc=node('',{}, {input:probeInputs});
  doc.readyState='complete';
  const {run,window,routes}=fixture('https://'+host,doc);
  window.getComputedStyle=input=>({visibility:input.visibility||'visible'});
  assert.equal(run(undefined,job).state,'wait');

  const otp=Object.assign(node('',{autocomplete:'one-time-code'}),{type:'tel'});
  Object.defineProperty(otp,'value',{get(){assert.fail('credential value was read');}});
  probeInputs.push(otp);
  assert.equal(run(undefined,job).state,'login');
  for(const origin of [readers,'https://'+host+'.example.org','https://'+host+':8443']){
    assert.equal(fixture(origin,doc).run(undefined,job).state,'wait');
  }
  assert.deepEqual(routes,[]);
});

test('UIM redirect alone does not prompt and an interactive verification can follow a silent redirect',()=>{
  const host='uim.xjtlu.edu.cn', origin='https://'+host;
  const controls=[],doc=node('',{}, {'button,[role=button]':controls});
  doc.readyState='complete';
  const {run,window,location}=fixture(origin,doc);
  window.getComputedStyle=()=>({visibility:'visible'});
  location.pathname='/esc-sso/login/page';location.href=origin+location.pathname;
  const job={authenticationHosts:[host]};
  assert.equal(run(undefined,job).state,'wait');
  controls.push(Object.assign(node(),{innerText:'确认登录'}));
  assert.equal(run(undefined,job).state,'login');
});
test('session proof reads no password and has no dependency on exam or handout extraction',()=>{
  const controls=[],doc=node('',{}, {'a,button,[role=menuitem],[role=link]':controls});
  doc.readyState='complete';
  const {run,window,routes}=fixture(readers,doc);
  const job={sessionProbe:true};
  assert.equal(run('ebridge',job),false);
  assert.equal(run('lm',job),false);
  controls.push(Object.assign(node(),{innerText:'My Examination Timetable'}));
  assert.equal(run('ebridge',job),true);
  assert.equal(run('etd',job),false);
  window.M={cfg:{sesskey:'fixture'}};
  assert.equal(run('lm',job),true);
  doc.querySelector=()=>node();
  assert.equal(run('ebridge',job),false);
  assert.equal(run('lm',job),false);
  assert.deepEqual(routes,[]);
});
test('a business login form quietly reports that the session is unavailable',()=>{
  const doc=node('',{}, {'form#login,input[type=password],input[autocomplete=one-time-code],body.notloggedin,#page-login-index':[node()]});
  doc.readyState='complete';
  const {run,advance}=fixture('https://ebridge.xjtlu.edu.cn',doc);
  const job={authenticationHosts:['sso.xjtlu.edu.cn']};
  assert.equal(run('ebridge',job).state,'wait');
  advance(12100);
  assert.equal(run('ebridge',job).reason,'session');
});

test('reader skips an unexpected origin and does not follow a same-page sign-in link',()=>{
  const entry=node('SSO',{href:'/'});
  entry.click=()=>assert.fail('same-page sign-in reload');
  const {run,location}=fixture(readers,page([entry]));
  assert.equal(run('lm',{authenticationHosts:[]}).state,'wait');
  location.origin='https://unexpected.xjtlu.edu.cn';
  assert.equal(run('lm').state,'unavailable');
});

test('ETD keeps paging when a page contains no matching records and prefers record links',()=>{
  const input=node('');Object.assign(input,{value:'',type:'search',dispatchEvent(){}});
  const search=node('Search');const next=node('Next');next.matches=()=>true;
  const box=node('',{}, {'button,[role=button],input[type=submit]':[search]});
  input.closest=()=>box;
  let pageIndex=-1;
  search.click=()=>{assert.equal(input.value,'MAT101');pageIndex=0;};
  next.click=()=>{pageIndex++;};
  const generic=node('MAT101 Final Paper',{});
  const detail=node('MAT101 Final Paper',{href:'#/PaperDetail/1/exams/1'});
  const unrelated=node('BIO102 2024 Final Paper',{href:'#/PaperDetail/1/exams/2'});
  const document=page([]);
  const list=document.querySelectorAll;
  document.querySelectorAll=selector=>{
    if(selector==='input[type=search],input[type=text],input:not([type])')return [input];
    if(selector.startsWith('.el-pagination'))return pageIndex>=0&&pageIndex<=1?[next]:[];
    if(selector==='a[href],[data-route],[data-href]')return pageIndex===0?[unrelated]:pageIndex===2?[detail]:[];
    if(selector.startsWith('tbody tr'))return pageIndex===1?[generic]:[];
    return list(selector);
  };
  const origin='https://etd.xjtlu.edu.cn';
  const {run,location,advance}=fixture(origin,document);
  location.hash='#/SearchDetail/exams';
  const read=()=>run('etd',{courses:['MAT101']});
  assert.equal(read().state,'wait');
  for(let i=0;i<2;i++){advance(1500);assert.equal(read().state,'working');}
  advance(1500);
  const checkpoint=read();
  assert.equal(checkpoint.state,'working');
  assert.equal(checkpoint.partial.partial,true);
  assert.equal(checkpoint.partial.papers[0].course,'MAT101');
  advance(1500);
  const done=JSON.parse(JSON.stringify(read()));
  assert.equal(done.state,'done');
  assert.equal(done.data.partial,false);
  assert.deepEqual(done.data.papers,[{title:'MAT101 Final Paper',course:'MAT101',year:'',route:'/PaperDetail/1/exams/1'}]);
});

test('ETD follows its User Login button once and the paper card after returning',()=>{
  const origin='https://etd.xjtlu.edu.cn';
  const storage=new Map(), attempted=[];
  const login=Object.assign(node('Login'),{type:'button',parentElement:node('',{},{
    'h1,h2,h3,h4,legend,.el-card__header,.panel-title':[node('User Login')],
  })});
  const unrelated=node('Login');
  login.click=()=>attempted.push('login');
  unrelated.click=()=>assert.fail('unrelated login control');
  const card=node('Past Exam Papers',{href:'#/SearchDetail/past'});
  card.click=()=>attempted.push('papers');
  const makePage=loginControls=>{
    const doc=node('',{}, {
      'button,a,input[type=button],input[type=submit]':loginControls,
      'a,button,[role=button],[role=menuitem],.el-menu-item,.el-card,li':[card],
    });
    doc.readyState='complete';
    return fixture(origin,doc,new Map(),{storage});
  };
  makePage([unrelated,login]).run('etd');
  makePage([unrelated]).run('etd');
  assert.deepEqual(attempted,['login','papers']);
});

test('ETD follows the iView login card and opens the exact Past Exam Papers tile',()=>{
  const origin='https://etd.xjtlu.edu.cn';
  const storage=new Map(), attempted=[];
  const login=node('Login');
  const card=node('',{}, {'.ivu-card-head':[node('Login')]});
  login.matches=selector=>selector==='.ivu-card .ivu-card-body button.login-btn';
  login.closest=selector=>selector==='.ivu-card'?card:null;
  login.click=()=>attempted.push('login');
  const tile=node('Past Exam Papers'), wrapper=node('Past Exam Papers');
  tile.closest=selector=>selector.includes('.paper-item')?tile:null;
  tile.click=()=>attempted.push('papers');
  wrapper.click=()=>assert.fail('clicked the decorative wrapper');
  const makePage=controls=>{
    const doc=node('',{}, {
      'button,a,input[type=button],input[type=submit]':controls,
      '.paper-item':[tile],
      'a,button,[role=button],[role=menuitem],.el-menu-item,.el-card,li':[wrapper,tile],
    });
    doc.readyState='complete';
    return fixture(origin,doc,new Map(),{storage});
  };
  const signedOut=makePage([login]);
  signedOut.run('etd');
  const signedIn=makePage([]);
  signedIn.run('etd');
  signedIn.run('etd');
  assert.deepEqual(attempted,['login','papers']);
});

test('an explicit roster skips open communities but a timetable alone cannot hide Learning Mall courses',async()=>{
  const courses=[{id:2,shortname:'EXT008 open community'},{id:1,shortname:'MAT101 Term 1'}];
  const root=page([node('Quiz 10',{href:'/mod/quiz/view.php?id=77'}),
    node('Quiz 2',{href:'/mod/quiz/view.php?id=5'}),node('Quiz 10',{href:'/mod/quiz/view.php?id=77'})],true);
  for(const roster of [['MAT101'],[]]){
    const endpoints=new Map([
      ['/lib/ajax/service.php',{body:JSON.stringify([{data:{courses}}])}],
      ['/course/view.php?id=1',{body:'root'}],['/course/view.php?id=2',{body:'root'}],
      ['root',{document:root}],
    ]);
    const {run,window,routes}=fixture(readers,page([]),endpoints);
    window.M={cfg:{sesskey:'local-test-session'}};
    const result=await untilRead(step=>run(step,{ebridge:{modules:['MAT101'],roster}}),'lm');
    assert.equal(result.state,'done');
    assert.deepEqual(result.data.courses.map(c=>c.id),roster.length?['1']:['1','2']);
    assert.equal(routes.includes('/course/view.php?id=2'),!roster.length);
    assert.deepEqual(result.data.courses[0].materials.map(r=>r.title),['Quiz 10','Quiz 2']);
  }
});

test('Moodle keeps every discovered section item and exposes a nested folder inventory for later download',async()=>{
  const anchor=(title,href)=>node(title,{href});
  const entries=Array.from({length:301},(_,index)=>anchor('Lecture '+(index+1),'/mod/resource/view.php?id='+(100+index)));
  const root=page([...entries,anchor('Week 7','/course/section.php?id=500'),
    anchor('Practice Quiz 1','/mod/quiz/view.php?id=9'),
    anchor('Marked Quiz','/mod/quiz/view.php?id=10'),
    anchor('Lecture recording.mp4','/mod/resource/view.php?id=11'),
    anchor('External','https://example.invalid/mod/resource/view.php?id=1')],true);
  const section=page([anchor('Revision resources','/mod/folder/view.php?id=700'),
    anchor('Next section','/course/section.php?id=501'),
    anchor('Back to week 7','/course/section.php?id=500')],true);
  const folder=page([anchor('Past paper','/pluginfile.php/810/mod_folder/content/0/Mock%20Exam.pdf'),
    anchor('Handbook','/pluginfile.php/810/mod_folder/content/0/Module%20Handbook.docx'),
    anchor('Slides','/pluginfile.php/810/mod_folder/content/0/Slides.ppt'),
    anchor('Slides 2','/pluginfile.php/810/mod_folder/content/2/Workshop/Slides.ppt'),
    anchor('Recording','/pluginfile.php/810/mod_folder/content/0/Week%207.mp4')]);
  const endpoints=new Map([
    ['/lib/ajax/service.php',{body:JSON.stringify([{data:{courses:[{id:1,shortname:'MAT101 Term 1'}]}}])}],
    ['/course/view.php?id=1',{body:'root',document:root}],
    ['root',{document:root}],
    ['/course/section.php?id=500',{body:'section'}],
    ['section',{document:section}],
    ['/mod/folder/view.php?id=700',{body:'folder'}],
    ['folder',{document:folder}],
  ]);
  const {run,window,routes}=fixture(readers,page([]),endpoints);
  window.M={cfg:{sesskey:'local-test-session'}};
  const result=await untilRead(run,'lm');
  assert.equal(result.state,'done');
  const [course]=result.data.courses;
  assert.equal(course.partial,true);
  assert.equal(course.materials.length,304);
  assert.deepEqual(course.materials.filter(row=>row.kind==='quiz').map(row=>row.id),['9','10']);
  const last=course.materials.at(-1);
  assert.deepEqual(last.files,['Mock Exam.pdf','Module Handbook.docx','Slides.ppt']);
  assert.deepEqual(last.members.at(-1),{name:'Slides.ppt',folders:['Workshop'],revision:'2'});
  assert.equal(last.activity_title,'Revision resources');
  assert.match(last.title,/Module Handbook/);
  assert.equal(routes.filter(route=>route.startsWith('/course/section.php?id=500')).length,1);
  assert.ok(routes.includes('/course/section.php?id=501'));
  assert.ok(!routes.some(route=>route.startsWith('/pluginfile.php')));
});


test('school sites offer guided navigation for missing menus after twelve seconds',()=>{
  const bridge=fixture('https://ebridge.xjtlu.edu.cn',page([]));
  assert.equal(bridge.run('ebridge').state,'wait');
  bridge.advance(12100);
  assert.equal(bridge.run('ebridge').state,'assist');
  assert.equal(bridge.run('ebridge').reason,'no-exam');
  const etd=fixture('https://etd.xjtlu.edu.cn',page([]));
  etd.location.hash='#/SearchDetail/exams';
  assert.equal(etd.run('etd',{courses:['MAT101']}).state,'wait');
  etd.advance(12100);
  assert.equal(etd.run('etd',{courses:['MAT101']}).reason,'no-search');
});


test('e-Bridge keeps a visible enrollment list and handbook with the timetable',()=>{
  const line=(...values)=>Object.assign(node(values.join(' ')),{cells:values.map(value=>node(value))});
  const headers=['Module Code','Module Title','Date','Day','Admission Time (UTC+8)',
    'Exam Start Time (UTC+8)','Exam Duration','Exam Room/Campus','Seat No.','Area','Entrance'];
  const exams=Object.assign(node(),{rows:[line(...headers),line('MAT101','Vectors','12 Jan 2027','Tuesday',
    '08:30','09:00','2 hours','Hall','12','East','North')]});
  const enrollment=Object.assign(node(),{rows:[line('Module Code','Module Title'),line('MAT101','Vectors'),
    line('BIO102','Biology')]});
  const main=node('Module Code: MAT101\nFinal exam 60%\nFormerly MAT099');
  const doc=node('',{},{
    table:[enrollment,exams],
    'h1,h2,h3,h4,caption,[aria-current=page]':[node('Programme and Module'),node('Module Handbook')],
    'main,[role=main],#content':[main],
  });
  doc.readyState='complete';
  const {run}=fixture('https://ebridge.xjtlu.edu.cn',doc);
  const result=JSON.parse(JSON.stringify(run('ebridge')));
  assert.equal(result.state,'done');
  assert.deepEqual(result.data.modules,['MAT101','BIO102']);
  assert.equal(result.data.rows[0][8],'12');
  assert.match(result.data.handbooks[0].text,/Formerly MAT099/);
});


test('e-Bridge maps reordered Chinese and English aliases and extra columns to the legacy schema',()=>{
  const line=(...values)=>Object.assign(node(values.join(' ')),{cells:values.map(value=>node(value))});
  const table=Object.assign(node(),{rows:[
    line('座位号','COURSE CODE','ignore','考试日期','Exam Start-Time （ GMT+8 ）','结束时间 (UTC+08:00)','课程名称','Venue'),
    line('12','MAT101','unused','2027年1月12日','上午 9:00','上午 11:00','Vectors','Hall')
  ]});
  const doc=node('',{}, {table:[table]});
  doc.readyState='complete';
  const {run}=fixture('https://ebridge.xjtlu.edu.cn',doc);
  const {state,data}=JSON.parse(JSON.stringify(run('ebridge')));
  assert.equal(state,'done');
  assert.equal(data.headers.length,11);
  assert.deepEqual(data.rows,[['MAT101','Vectors','2027年1月12日','','','上午 9:00','120 min','Hall','12','','']]);
});

test('e-Bridge handles title-only rows and explicit empty schedules in either language',()=>{
  const line=(...values)=>Object.assign(node(values.join(' ')),{cells:values.map(value=>node(value))});
  const headers=line('Module Name','Module Code');
  for(const [rows,expected] of [
    [[headers,line('Vectors','MAT101')],[['MAT101','Vectors','','','','','','','','','']]],
    [[headers,line('You currently have a total of 0 examinations')],[]],
    [[headers,line('暂无考试安排')],[]]
  ]){
    const doc=node('',{}, {table:[Object.assign(node(),{rows})],
      'h1,h2,h3,h4,caption,[aria-current=page]':[node('My Examination Timetable')]});
    doc.readyState='complete';
    const {run}=fixture('https://ebridge.xjtlu.edu.cn',doc);
    const {state,data}=JSON.parse(JSON.stringify(run('ebridge')));
    assert.equal(state,'done');
    assert.deepEqual(data.rows,expected);
    if(expected.length)assert.equal(data.partial,true);
  }
});

test('Learning Mall distinguishes authentication, request timeout and other page errors',async()=>{
  for(const [response,reason] of [
    [{type:'opaqueredirect'},'session'],[{status:401},'session'],[{status:403},'session'],
    [{body:JSON.stringify([{error:true,exception:{errorcode:'invalidsesskey'}}])},'session'],
    [{status:500},'unavailable'],[{stall:true},'timeout']
  ]){
    const responses=new Map([['/lib/ajax/service.php',response],['/my/courses.php',response]]);
    const {run,window,routes}=fixture(readers,page([]),responses,{schedule:(fn,ms)=>{
      assert.ok(ms<=8000);
      return response.stall?setTimeout(fn,0):setTimeout(fn,ms);
    }});
    window.M={cfg:{sesskey:'synthetic'}};
    const result=run('lm');
    assert.equal(result.state,'working');
    if(response.stall)await new Promise(resolve=>setTimeout(resolve,40));
    const finished=await untilRead(run,'lm');
    assert.equal(finished.state,'unavailable');
    assert.equal(finished.reason,reason);
    if(reason==='session')assert.equal(routes.length,1);
  }
});

test('ETD downloads only a same-site PDF on the selected detail, retaining no access link',async()=>{
  const origin='https://etd.xjtlu.edu.cn', detail='#/PaperDetail/1/exams/2';
  for(const [href,body,expected] of [
    ['/file/2024.pdf','%PDF-1.7 example','done'],
    ['/file/2024.pdf','<html>login</html>','unavailable'],
    ['https://example.invalid/doc.pdf','%PDF-1.7 example','unavailable']
  ]){
    const document=page([]), link=node('Download PDF',{href}),all=document.querySelectorAll;
    document.querySelectorAll=selector=>selector.startsWith('a[href],button,')?[link]:all(selector);
    const f=fixture(origin,document,new Map([['/file/2024.pdf',{body,headers:{'Content-Type':'application/pdf'}}]]));
    f.location.hash=detail;
    const result=await untilRead(()=>f.run('asset',{url:origin+'/index.html'+detail}),'asset');
    assert.equal(result.state,expected);
    if(expected==='done')assert.deepEqual(result.data.files,[{filename:'2024.pdf',file:btoa(body)}]);
    else if(href.startsWith('https:'))assert.deepEqual(f.routes,[]);
  }
});

test('folder originals keep two identical filenames under their own subfolders',async()=>{
  const endpoints=new Map(),links=[];
  for(const part of ['Alpha','Beta']){
    const href='/pluginfile.php/400/mod_folder/content/7/'+part+'/A.pdf';
    links.push(node('A',{href}));endpoints.set(href,{body:'pdf'});
  }
  links.push(node('Code',{href:'/pluginfile.php/400/mod_folder/content/7/source.py'}));
  endpoints.set('/mod/folder/view.php?id=5',{body:'folder',headers:{'Content-Type':'text/html'}});
  endpoints.set('folder',{document:page(links)});
  const f=fixture(readers,page([]),endpoints);
  f.window.M={cfg:{sesskey:'fixture'}};
  const result=await untilRead(()=>f.run('asset',{url:readers+'/mod/folder/view.php?id=5'}),'asset');
  assert.deepEqual(result.data.files.map(x=>[x.filename,x.folders]),[['A.pdf',['Alpha']],['A.pdf',['Beta']]]);
  assert.ok(f.routes.every(path=>!path.endsWith('.py')));
  const retry=fixture(readers,page([]),endpoints);
  retry.window.M={cfg:{sesskey:'fixture'}};
  const patch=await untilRead(()=>retry.run('asset',{url:readers+'/mod/folder/view.php?id=5',only:[1]}),'asset');
  assert.deepEqual(patch.data.files.map(x=>x.folders),[['Beta']]);
  assert.equal(retry.routes.some(r=>r.includes('/Alpha/')),false);
});

test('ETD needs a disclosed first sync or matching saved approval for this student and these terms',async()=>{
  const local=new Map(),origin='https://etd.xjtlu.edu.cn',account='e'.repeat(64);
  // Pin the test agreement in this VM. Production only knows the school's text.
  const version=require('node:crypto').createHash('sha256').update(JSON.stringify(['Original terms',['/note']])).digest('hex');
  const script=reader.replace(/const published='[0-9a-f]{64}'/,"const published='"+version+"'");
  async function visit({id=account,words='Original terms',link='/note',path='#/Policy/EXAMXJTLU',agreeEtd=false,etdApproval,storage=new Map()}={}){
    const approve=node('Agree');
    let count=0, option;
    approve.matches=s=>s==='button.ivu-btn';
    approve.click=()=>{count++;};
    approve.addEventListener=(type,handler)=>{assert.equal(type,'click');approve.trigger=handler;};
    approve.removeEventListener=()=>{delete approve.trigger;};
    const buttons=node();
    buttons.contains=b=>b===approve;
    buttons.append=b=>{option=b;};
    const body=Object.assign(node('',{}, {'a[href]':[{href:link}]}),{innerText:words});
    const policy=node('',{}, {'.policy-content':[body],'.policy-title':[node('User Agreement')],'.policy-btn':[buttons]});
    const doc=node('',{}, {'.policy':[policy],'button,a,[role=button]':[approve]});
    doc.createElement=tag=>{assert.equal(tag,'p','no second consent button');return {style:{},isConnected:true,remove(){}};};
    const f=fixture(origin,doc,new Map(),{local,storage,script});
    f.window.crypto=require('node:crypto').webcrypto;
    Object.assign(f.location,{hash:path,pathname:'/index.html'});
    const read=()=>f.run('etd',{etdAccount:id,courses:['XYZ101'],agreeEtd,etdApproval});
    let seen=read();
    for(let i=0;i<30&&!option&&!count&&seen.state==='wait';i++){
      await new Promise(resolve=>setTimeout(resolve,1));seen=read();
    }
    return {f,doc,body,read,approve,option,seen,storage,clicked:()=>count};
  }
  const first=await visit();
  assert.equal(first.seen.reason,'policy');
  assert.equal(first.clicked(),0);
  assert.match(first.option.textContent,/点击 Agree/);
  first.approve.trigger({isTrusted:false});
  assert.equal(first.storage.size,0);
  assert.equal(first.clicked(),0);
  first.approve.trigger({isTrusted:true});
  assert.equal(first.clicked(),0,'the school handles its own click exactly once');
  assert.equal(local.size,0);
  const nextDoc=fixture(origin,node(),new Map(),{local,storage:first.storage,script});
  nextDoc.location.hash='#/SearchDetail/EXAMXJTLU';
  const {etdApproval}=nextDoc.run('etd',{etdAccount:account});
  assert.equal(first.storage.size,0);
  assert.equal(local.size,1);
  assert.match(etdApproval,/^[a-f0-9]{64}$/);
  assert.equal([...local.values()][0],etdApproval);
  const second=await visit();
  assert.equal(second.clicked(),1);
  second.read();
  assert.equal(second.clicked(),1);
  for(const diff of [{words:'New agreement'},{link:'/revised'},{id:'d'.repeat(64)},{id:''},{path:'#/Policy/OTHER'}]){
    const next=await visit(diff);
    assert.equal(next.seen.reason,'policy');
    assert.equal(next.clicked(),0);
  }
  local.clear();
  assert.equal((await visit({etdApproval})).clicked(),1,'SSO cleared site storage, profile retained the decision');
  for(const diff of [{id:'d'.repeat(64)},{id:''},{words:'Amended'},{link:'/revised'}]){
    assert.equal((await visit({...diff,etdApproval,agreeEtd:true})).clicked(),0,'a new account or changed agreement needs review');
  }
  const changed=await visit();
  changed.body.innerText='Changed after display';
  changed.approve.trigger({isTrusted:true});
  assert.equal(changed.storage.size,0);
  const stale=await visit();
  stale.approve.trigger({isTrusted:true});
  stale.f.location.hash='#/SearchDetail/EXAMXJTLU';
  stale.f.run('etd',{etdAccount:account,request:'another-request'});
  assert.equal(local.size,0);
  assert.equal((await visit()).clicked(),0);
  for(const diff of [{words:'Amended'},{link:'/revised'},{id:''},{path:'#/Policy/OTHER'}]){
    assert.equal((await visit({agreeEtd:true,...diff})).clicked(),0);
  }
  const consent=await visit({agreeEtd:true});
  assert.equal(consent.clicked(),1);
  assert.equal(local.size,0);
  consent.f.location.hash='#/SearchDetail/EXAMXJTLU';
  consent.doc.querySelector=()=>null;
  consent.read();
  assert.equal(local.size,1);
  assert.equal((await visit()).clicked(),1);
  assert.equal((await visit({id:'d'.repeat(64)})).clicked(),0);
});

test('ETD distinguishes an explicit zero, a stale response, and two papers with the same title and year',()=>{
  const origin='https://etd.xjtlu.edu.cn';
  const input=Object.assign(node(),{value:'',type:'search',dispatchEvent(){}});
  const button=node('Search');button.click=()=>{};
  const box=node('',{}, {'button,[role=button],input[type=submit]':[button]});
  input.closest=()=>box;
  const total=node('Total 0 item');
  const doc=node('',{}, {'.ivu-page-total':[total],'input[type=search],input[type=text],input:not([type])':[input]});
  const f=fixture(origin,doc);
  f.location.hash='#/SearchDetail/EXAMXJTLU';
  function row(id,code){
    const link=node('Discrete Mathematics',{href:'#/PaperDetail/3/EXAMXJTLU/'+id});
    const tr=node();
    tr.cells=['Discrete Mathematics',code,'Department','2024-2025'].map(t=>node(t));
    tr.closest=s=>s==='table.paper-search-list'?{}:null;
    link.closest=()=>tr;
    return link;
  }
  let rows=[row(33,'BIO101')];
  const all=doc.querySelectorAll;
  doc.querySelectorAll=s=>s==='a[href],[data-route],[data-href]'?rows:all(s);
  total.textContent='Total 1 item';
  const read=(ms=0)=>{f.advance(ms);return f.run('etd',{courses:['ADS102','CPT107','MAT100']});};
  read();read(1500);
  assert.equal(input.value,'ADS102');
  assert.equal(read(1400).state,'working');
  assert.equal(input.value,'ADS102');
  rows=[];total.textContent='Total 0 item';
  read(1000);assert.equal(input.value,'CPT107');
  rows=[row(1,'CPT107'),row(2,'CPT107')];total.textContent='Total 2 items';
  read(1400);assert.equal(input.value,'MAT100');
  const result=JSON.parse(JSON.stringify(read(6500)));
  assert.equal(result.data.partial,true);
  assert.deepEqual(result.data.lookups,{ADS102:'done',CPT107:'done',MAT100:'incomplete'});
  assert.equal(result.data.papers.length,2);
  assert.ok(result.data.papers.every(r=>r.title==='Discrete Mathematics'&&r.year==='2024-2025'&&r.course==='CPT107'));
});

function programmeFixture({registration='BSc Example',choice='',missing=false,ambiguous=false,years}={}){
  const origin='https://ebridge.xjtlu.edu.cn';
  const portal='/urd/sits.urd/run/siw_portal.url?';
  function link(title,route,kind='',prefix=''){
    const href=route.startsWith('https:')?route:portal+route;
    const el=node(prefix+title,{href},prefix?{'.course-code':[node(prefix)]}:{});
    el.matches=s=>s==='.'+kind;
    return el;
  }
  const doc=page([link('Registration','register'),link('Programme and Module','programme')]);
  const field=node('XJTLU Programme Title(EN)');
  field.nextElementSibling=node(registration);
  const registered=node('Private student detail',{}, {'th,dt':[field]});
  const directory=page([link('BSc Example','versions','course-link','UEXM'),
    link('BSc Other','never','course-link'),link('Wrong','https://wrong.example/never','course-link'),
    ...(ambiguous?[link('BSc Example','never2','course-link')]:[])]);
  const versions=page(years?years.map(([title,key])=>link(title,key,'version-link')):[link('Current Version (2026/27)','current','version-link'),
    link('2025/26','earlier','version-link'),link('2024/25','https://wrong.example/never','version-link'),
    link('Logout','never','version-link'),link('2022/23','never')]);
  function tr(...cells){return {cells:cells.map(s=>node(s))};}
  const table={tagName:'TABLE',rows:[tr('Module Code','Module Title','Semester','Pre-Requisites','Credit'),
    tr('MAT101','Introductory Calculus','1','BIO111','5'),tr('MAT200 / MAT201','Alternatives','2','','5')]};
  const current=node('',{}, {'h1,h2,h3,h4,table':[node('Level 1 – Stage 2 (FHEQ Level 4)'),table]});
  const responses=new Map([[portal+'earlier',missing?{status:404}:{body:'%PDF-1.4'}]]);
  for(const [,key] of years||[])if(key!=='earlier')responses.set(portal+key,{body:'%PDF-1.4'});
  for(const [key,document] of Object.entries({register:registered,programme:page([link('Undergraduate Programme','catalog')]),catalog:directory,versions,current})){
    responses.set(portal+key,{body:key}); responses.set(key,{document});
  }
  const f=fixture(origin,doc,responses);
  return {read:()=>untilRead(step=>f.run(step,{programme:true,programmeChoice:choice}),'ebridge'),routes:f.routes};
}

test('programme downloads use the marked year and previous three academic years, never backfill a gap',async()=>{
  for(const gap of [false,true]){
    const f=programmeFixture({missing:gap,years:[
      ['2019/20','never-old'],['2022/23','never-fourth'],['2023–2024','third'],
      ['Current Version (2026/27)','current'],['2025/26','earlier'],['2027/28','never-future'],
      ...(!gap?[['2024/25','second']]:[]),['2023/24','third']
    ]});
    const {data}=await f.read();
    assert.deepEqual(data.versions.map(v=>v.label),gap?['2026/27','2023/24']:['2026/27','2025/26','2024/25','2023/24']);
    assert.deepEqual(data.missing,gap?['2025/26']:[]);
    assert.equal(f.routes.filter(path=>path.endsWith('?third')).length,1);
    assert.ok(f.routes.every(path=>!path.includes('never')));
  }
});

test('programme boundary follows the school year and requires an unambiguous current year',async()=>{
  const years=[['2026/27','recent'],['2023/24','never-fourth'],['2024/25','third']];
  const current=['Current Version (2027/28)','current'];
  const {data}=await programmeFixture({years:[...years,current]}).read();
  assert.deepEqual(data.versions.map(v=>v.label),['2027/28','2026/27','2024/25']);
  for(const links of [years,[...years,current,['Current Version (2028/29)','other']]]){
    const f=programmeFixture({years:links});
    assert.equal((await f.read()).data.status,'no-versions');
    assert.ok(f.routes.every(path=>!/(?:recent|third|fourth|current|other)$/.test(path)));
  }
});

test('Registration selects the exact programme, only school version links and module columns leave e-Bridge',async()=>{
  const f=programmeFixture(),result=await f.read();
  assert.equal(result.state,'done');
  assert.equal(result.data.programme,'BSc Example');
  assert.equal(result.data.status,'ok');
  assert.deepEqual(result.data.versions.map(v=>v.label),['2026/27','2025/26']);
  assert.deepEqual(result.data.versions[0].rows,[{code:'MAT101',title:'Introductory Calculus',year:'Year 2',term:'1',credits:'5'}]);
  assert.equal(result.data.versions[1].file,btoa('%PDF-1.4'));
  assert.doesNotMatch(JSON.stringify(result),/Private|BIO111|https:|siw_portal/);
  assert.ok(f.routes.every(path=>!path.includes('never')));
});

test('no implicit first major on failed/ambiguous match, explicit choice is limited to the campus catalogue',async()=>{
  for(const params of [{registration:''},{registration:'BSc Ex'},{ambiguous:true},{choice:'https://wrong.example/'}]){
    const f=programmeFixture(params),result=await f.read();
    assert.equal(result.data.status,'choose');
    assert.ok(!f.routes.some(path=>path.endsWith('versions')));
    assert.ok(!result.data.options.includes('Wrong'));
  }
  const f=programmeFixture({registration:'',choice:'BSc Example',missing:true});
  const result=await f.read();
  assert.equal(result.data.versions.length,1);
  assert.deepEqual(result.data.missing,['2025/26']);
});
