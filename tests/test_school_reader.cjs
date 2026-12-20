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
    closest:()=>null,cloneNode(){return this;},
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

function fixture(origin,document,responses=new Map(),{schedule=setTimeout,storage=new Map()}={}){
  const routes=[];
  const window={};
  window.top=window;
  const location={href:origin+'/',origin,pathname:'/',hash:''};
  let now=100000;
  const context=vm.createContext({
    window,location,document,URL,TextDecoder,TextEncoder,AbortController,Event,
    setTimeout:schedule,clearTimeout,Date:{now:()=>now},btoa,
    sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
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
  const read=vm.runInContext('('+reader+')',context);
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
    anchor('Handbook','/pluginfile.php/810/mod_folder/content/0/Module%20Handbook.md'),
    anchor('Slides','/pluginfile.php/810/mod_folder/content/0/Slides.ppt'),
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
  assert.equal(course.materials.length,303);
  assert.deepEqual(course.materials.filter(row=>row.kind==='quiz').map(row=>row.id),['9']);
  const last=course.materials.at(-1);
  assert.deepEqual(last.files,['Mock Exam.pdf','Module Handbook.md','Slides.ppt']);
  assert.equal(last.activity_title,'Revision resources');
  assert.match(last.title,/Module Handbook/);
  assert.equal(routes.filter(route=>route.startsWith('/course/section.php?id=500')).length,1);
  assert.ok(routes.includes('/course/section.php?id=501'));
  assert.ok(!routes.some(route=>route.startsWith('/pluginfile.php')));
});


test('school sites report missing controls without asking for manual navigation',()=>{
  const bridge=fixture('https://ebridge.xjtlu.edu.cn',page([]));
  assert.equal(bridge.run('ebridge').state,'wait');
  bridge.advance(12100);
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
