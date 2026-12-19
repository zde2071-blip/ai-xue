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
    '#region-main,.course-content,[data-region=course-content]':region?[body]:[],
  });
  doc.readyState='complete';
  return doc;
}

function fixture(origin,document,responses=new Map()){
  const routes=[];
  const window={};
  window.top=window;
  const location={href:origin+'/',origin,pathname:'/',hash:''};
  let now=100000;
  const context=vm.createContext({
    window,location,document,URL,TextDecoder,TextEncoder,AbortController,Event,
    setTimeout,clearTimeout,Date:{now:()=>now},
    async fetch(raw,options){
      const url=new URL(raw);
      assert.equal(url.origin,origin);
      assert.equal(options.credentials,'same-origin');
      routes.push(url.pathname+url.search);
      const value=responses.get(url.pathname+url.search)||responses.get(url.pathname);
      const response=new Response(value?.body||'',{status:value?200:404});
      Object.defineProperty(response,'url',{value:url.href});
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
  assert.equal(run('lm').state,'wait');
  assert.equal(run('lm').state,'wait');
  assert.deepEqual(attempted,['visible']);
  assert.deepEqual(routes,[]);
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
  for(let i=0;i<3;i++){advance(1500);assert.equal(read().state,'working');}
  advance(1500);
  const done=JSON.parse(JSON.stringify(read()));
  assert.equal(done.state,'done');
  assert.equal(done.data.partial,false);
  assert.deepEqual(done.data.papers,[{title:'MAT101 Final Paper',course:'MAT101',year:'',route:'/PaperDetail/1/exams/1'}]);
});

test('Moodle keeps every discovered section item and exposes a nested folder inventory for later download',async()=>{
  const anchor=(title,href)=>node(title,{href});
  const entries=Array.from({length:301},(_,index)=>anchor('Lecture '+(index+1),'/mod/resource/view.php?id='+(100+index)));
  const root=page([...entries,anchor('Week 7','/course/section.php?id=500'),
    anchor('External','https://example.invalid/mod/resource/view.php?id=1')],true);
  const section=page([anchor('Revision resources','/mod/folder/view.php?id=700'),
    anchor('Next section','/course/section.php?id=501'),
    anchor('Back to week 7','/course/section.php?id=500')],true);
  const folder=page([anchor('Past paper','/pluginfile.php/810/mod_folder/content/0/Mock%20Exam.pdf'),
    anchor('Handbook','/pluginfile.php/810/mod_folder/content/0/Module%20Handbook.md')]);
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
  assert.equal(course.materials.length,302);
  const last=course.materials.at(-1);
  assert.deepEqual(last.files,['Mock Exam.pdf','Module Handbook.md']);
  assert.equal(last.activity_title,'Revision resources');
  assert.match(last.title,/Module Handbook/);
  assert.equal(routes.filter(route=>route.startsWith('/course/section.php?id=500')).length,1);
  assert.ok(routes.includes('/course/section.php?id=501'));
  assert.ok(!routes.some(route=>route.startsWith('/pluginfile.php')));
});
