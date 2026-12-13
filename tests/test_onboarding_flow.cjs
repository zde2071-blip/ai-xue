const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../web/onboarding.js'), 'utf8');
const app = fs.readFileSync(require.resolve('../web/app.js'), 'utf8');
function wizard({connected=true, saved, respond, references={}}={}) {
  const events = {}, requests = [], storage = new Map(), elements = new Map();
  if (saved) storage.set('study-onboarding-local',JSON.stringify(saved));
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector,{
      querySelector:element, focus() {}, remove() {}, classList:{toggle() {}}
    });
    return elements.get(selector);
  }
  const dialog = Object.assign(element('dialog'), {
    addEventListener(type,fn) {events[type]=fn;}, showModal() {this.open=true;},
    close() {this.open=false;}, replaceChildren() {this.innerHTML='';}
  });
  const state = {user:{id:'local'},settings:{connected}};
  const window = {AcademicReferences:{matchingSource:()=>null,...references}};
  const ctx = vm.createContext({
    window, document:{querySelector:()=>dialog}, S:state, modal:{open:false}, structuredClone,
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},icons() {},
    api:async (path,data)=>{requests.push([path,data]);return respond ? respond(path,data) : {sources:[]};}
  });
  vm.runInContext(app.match(/^const esc = .*$/m)[0]+'\n'+app.match(/^const icon = .*$/m)[0],ctx);
  vm.runInContext(source,ctx);
  window.StudyOnboarding.install();
  const fire = (type, extra) => events[type]({preventDefault() {},stopPropagation() {},...extra});
  const click = action=>fire('click',{target:{closest:()=>({dataset:{onboardingAction:action}})}});
  return {window,dialog,state,requests,element,fire,click,open:window.StudyOnboarding.open,
    saved:()=>JSON.parse(storage.get('study-onboarding-local')),
    submit:(form={dataset:{onboardingForm:'asset'}})=>fire('submit',{target:form}),
    url:value=>fire('input',{target:{name:'url',value}})};
}

test('first local setup validates AI settings, connects, skips both imports and finishes', async () => {
  const ai={agents:[{id:'codex',installed:true,name:'Codex CLI'}]};
  const w=wizard({connected:false,respond(path) {
    if(path==='/api/ai')return ai;
    if(path==='/api/ai/connect')return {...ai,agent:'codex',connected:true,model:'Codex CLI'};
    if(path==='/api/calendar')return {sources:[]};
    assert.fail(path);
  }});
  await w.open({automatic:true});
  assert.match(w.dialog.innerHTML,/data-onboarding-form="model"/);
  const field=value=>({value,focus(){},checkValidity(){return true;}});
  const form={dataset:{onboardingForm:'model'},querySelector:w.element,elements:{
    agent:field('')}};
  await w.submit(form);
  assert.match(w.element('.onboarding-error').textContent,/Agent/);
  assert.equal(w.requests.length,1);
  form.elements.agent.value='codex';
  await w.submit(form);
  assert.equal(w.requests[1][1].agent,'codex');
  assert.equal(w.state.settings.connected,true);
  assert.match(w.dialog.innerHTML,/跳过校历/);
  await w.click('skip');
  assert.match(w.dialog.innerHTML,/跳过课表/);
  await w.click('skip');
  assert.match(w.dialog.innerHTML,/data-onboarding-action="finish"/);
  await w.click('finish');
  assert.deepEqual(w.saved(),{step:'done',open:false});
  await w.open({automatic:true});
  assert.equal(w.dialog.open,false);
});

test('paused timetable requires manual resume; legacy exam checkpoint opens the finish screen',async()=>{
  const w=wizard();
  await w.open();
  await w.click('skip');
  await w.click('pause');
  await w.open({automatic:true});
  assert.equal(w.dialog.open,false);
  await w.open();
  assert.match(w.dialog.innerHTML,/跳过课表/);
  const legacy=wizard({saved:{step:'exam',open:true}});
  await legacy.open({automatic:true});
  assert.match(legacy.dialog.innerHTML,/data-onboarding-action="finish"/);
  assert.deepEqual(legacy.requests,[]);
});

test('an open finish screen survives a reload',async()=>{
  const w=wizard({saved:{step:'done',open:true}});
  await w.open({automatic:true});
  assert.match(w.dialog.innerHTML,/data-onboarding-action="finish"/);
  assert.deepEqual(w.requests,[]);
});

test('attachments, pasted images and typed links replace one another; empty and multi-file sends are rejected',async()=>{
  const w=wizard();
  await w.open();
  await w.submit();
  assert.match(w.element('.onboarding-error').textContent,/请添加文件/);
  const file={name:'<notes>.pdf',type:'application/pdf'},image={name:'"shot".png',type:'image/png'};
  await w.fire('drop',{dataTransfer:{files:[file,image]}});
  assert.match(w.element('.onboarding-error').textContent,/一次发送一份/);
  w.url('https://old.test');
  await w.fire('change',{target:{id:'onboarding-file',files:[file]}});
  assert.match(w.dialog.innerHTML,/&lt;notes&gt;.pdf/);
  assert.doesNotMatch(w.dialog.innerHTML,/old\.test/);
  await w.fire('paste',{clipboardData:{files:[image]}});
  assert.match(w.dialog.innerHTML,/&quot;shot&quot;.png/);
  await w.click('clear-file');
  assert.doesNotMatch(w.dialog.innerHTML,/&quot;shot&quot;/);
  assert.equal(w.requests.length,1);
});

test('subscription links replace selected files, normalize webcal, preview escaped labels and save only on confirmation',async()=>{
  const saved=[],links=[];
  const source={url:'https://school.test/feed',name:'<calendar>'};
  const w=wizard({references:{
    readSubscription(input){links.push(input);return {source,calendar:[{label:'"<term>"',start:'s',end:'e'}],timetable:[],events:[]};},
    stageSubscription(draft,result){draft.sources.push(result.source);}
  },respond(path,data){assert.equal(path,'/api/calendar');if(data)saved.push(data);return data||{etag:'v1',sources:[]};}});
  await w.open();
  w.fire('change',{target:{id:'onboarding-file',files:[{name:'old.pdf'}]}});
  w.url('  webcal://school.test/feed  ');
  await w.submit();
  assert.equal(links[0].url,source.url);
  assert.match(w.dialog.innerHTML,/&lt;calendar&gt;/);
  assert.match(w.dialog.innerHTML,/&quot;&lt;term&gt;&quot;/);
  assert.equal(saved.length,0);
  await w.click('confirm');
  assert.equal(saved[0].etag,'v1');
  assert.equal(saved[0].sources[0].name,source.name);
  assert.match(w.dialog.innerHTML,/跳过课表/);
});

test('failed attachment imports escape the error and preserve the attachment for retry',async()=>{
  const file={name:'<week>.pdf'};
  const w=wizard({references:{attachment:async()=>({filename:file.name})},respond(path,data){
    if(path==='/api/calendar')return {sources:[]};
    assert.equal(path,'/api/calendar/import');
    assert.equal(data.attachments[0].filename,file.name);
    return {rows:[],reply:'<unknown layout>'};
  }});
  await w.open();
  w.fire('change',{target:{id:'onboarding-file',files:[file]}});
  await w.submit();
  assert.match(w.dialog.innerHTML,/role="alert"[^>]*>&lt;unknown layout&gt;/);
  assert.match(w.dialog.innerHTML,/class="onboarding-file"[^]*?&lt;week&gt;\.pdf/);
  assert.equal(w.saved().step,'calendar');
});

test('calendar save conflict keeps the reviewed attachment and retries using the latest version',async()=>{
  const versions=[];
  let version='v1';
  const w=wizard({references:{
    attachment:file=>({filename:file.name}),
    stageImport(draft,step,result,attachments){draft.referenceFiles.push(...attachments);}
  },respond(path,data){
    if(path==='/api/calendar/import')return {rows:[{label:'Teaching',start:'s',end:'e'}]};
    assert.equal(path,'/api/calendar');
    if(!data)return {etag:version,sources:[]};
    versions.push(data.etag);
    assert.equal(data.reference_files[0].filename,'week.pdf');
    if(version==='v1'){version='v2';throw Object.assign(Error('conflict'),{status:409});}
    return data;
  }});
  await w.open();
  w.fire('change',{target:{id:'onboarding-file',files:[{name:'week.pdf'}]}});
  await w.submit();
  await w.click('confirm');
  assert.match(w.dialog.innerHTML,/日历在别处更新过/);
  assert.match(w.dialog.innerHTML,/Teaching/);
  assert.equal(w.saved().step,'calendar');
  await w.click('confirm');
  assert.deepEqual(versions,['v1','v2']);
  assert.match(w.dialog.innerHTML,/跳过课表/);
});

test('empty subscription results leave the link editable and do not offer to save',async()=>{
  const w=wizard({references:{readSubscription:()=>({calendar:[],events:[],timetable:[]})}});
  await w.open();
  w.url('https://school.test/empty');
  await w.submit();
  assert.match(w.dialog.innerHTML,/订阅中没有读到安排/);
  assert.match(w.dialog.innerHTML,/value="https:\/\/school\.test\/empty"/);
  assert.doesNotMatch(w.dialog.innerHTML,/data-onboarding-action="confirm"/);
});

test('onboarding lists installed agents and hands off to the school import without calling an agent',async()=>{
 const w=wizard({connected:false,respond:path=>{
  assert.equal(path,'/api/ai');
  return {agents:[{id:'codex',name:'Codex CLI',installed:true},{id:'claude',name:'Claude Code',installed:false}]};
 }});
 const steps=[];
 w.window.StudyTemplates={open:async mode=>{steps.push('settings-'+mode);return true;}};
 w.window.Campus={open:async mode=>steps.push('campus-'+mode)};
 await w.open();
 assert.match(w.dialog.innerHTML,/type="radio" name="agent" value="codex" checked/);
 assert.doesNotMatch(w.dialog.innerHTML,/value="claude"/);
 assert.match(w.dialog.innerHTML,/data-onboarding-action="campus"/);
 await w.click('campus');
 assert.equal(w.dialog.open,false);
 assert.deepEqual(w.saved(),{step:'calendar',open:false});
 assert.deepEqual(steps,['settings-timetable','campus-timetable']);
 assert.equal(w.requests.length,1);
});
