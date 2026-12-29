const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {create,limits}=require('../web/school-bridge.js');

function fixture(host=true,now=Date.now){
  let id=0,serial=0;
  const sent=[],stages=[],timers=new Map();
  const channel={postMessage:raw=>sent.push(JSON.parse(raw))};
  const bridge=create({
    transport:()=>host?channel:null,courses:()=>['MAT101'],now,
    progress:(step,phase)=>stages.push([step,phase]),
    uuid:()=>'request-'+(++id),
    schedule:(fn,ms)=>{timers.set(++serial,{fn,ms});return serial;},
    unschedule:key=>timers.delete(key)
  });
  const emit=(type,extra={})=>bridge.receive({type,request:'request-'+id,...extra});
  const timer=()=>{assert.equal(timers.size,1);return timers.values().next().value;};
  return {bridge,channel,emit,timer,sent,stages,timers};
}
test('normal browsers and native transport exceptions settle without retaining a request',async()=>{
  const {bridge}=fixture(false);
  assert.equal(bridge.available(),false);
  await assert.rejects(bridge.invoke('connect'),/桌面客户端/);
  assert.equal(bridge.busy(),false);
  const broken=fixture();
  broken.channel.postMessage=()=>{throw Error('host down');};
  await assert.rejects(broken.bridge.invoke('connect'),/重新打开/);
  assert.equal(broken.timers.size,0);
  assert.equal(broken.bridge.busy(),false);
});
test('one-click check posts connect immediately, handles progress and frees its timer',async()=>{
  const {bridge,emit,timer,sent,stages,timers}=fixture();
  const call=bridge.invoke('connect',{useSaved:true});
  assert.deepEqual(sent,[{type:'connect',request:'request-1',remember:true,courses:['MAT101'],url:'',useSaved:true}]);
  assert.equal(timer().ms,5000);
  await assert.rejects(bridge.invoke('connect'),/先完成或取消/);
  for(const [step,phase] of [['window','loading'],['ebridge','loading'],['ebridge','login'],['lm','reading'],['etd','login']]){
    emit('progress',{step,phase});
    assert.equal(timer().ms,limits[phase]);
    assert.deepEqual(stages.at(-1),[step,phase]);
  }
  const snapshot={lm:{courses:[{shortname:'MAT101',id:1}]}};
  emit('result',{snapshot});
  assert.deepEqual((await call).snapshot,snapshot);
  assert.equal(bridge.busy(),false);assert.equal(timers.size,0);
});
test('no host acknowledgement times out and a stale callback cannot resolve a retry',async()=>{
  const {bridge,timer,sent,timers}=fixture();
  const call=bridge.invoke('connect');
  const first=sent[0];
  const launch=timer();
  launch.fn();
  await assert.rejects(call,/没有打开学校窗口/);
  assert.equal(sent[1].type,'cancel');assert.equal(sent[1].request,first.request);
  assert.equal(timers.size,0);
  const next=bridge.invoke('connect');
  bridge.receive({request:first.request,type:'result',snapshot:{}});
  bridge.receive('not JSON');
  launch.fn();
  assert.equal(bridge.busy(),true);
  bridge.receive(JSON.stringify({request:sent.at(-1).request,type:'result',snapshot:{lm:{courses:[]}}}));
  assert.ok((await next).snapshot.lm);
  assert.equal(timers.size,0);
});
test('repeated callbacks keep their deadline and a second verification resumes the remaining login time',async()=>{
  let now=0;
  const {bridge,emit,timer}=fixture(true,()=>now);
  const call=bridge.invoke('connect');
  emit('progress',{step:'ebridge',phase:'login'});
  const deadline=timer();
  for(let i=0;i<20;i++)emit('progress',{step:'ebridge',phase:'login'});
  emit('progress',{step:'other',phase:'login'});
  emit('progress',{step:'lm',phase:'unknown'});
  assert.equal(timer(),deadline);
  now=38000;
  emit('progress',{step:'ebridge',phase:'loading'});
  const loading=timer();
  now+=5000;
  emit('progress',{step:'ebridge',phase:'login'});
  assert.equal(timer().ms,limits.login-38000);
  deadline.fn();assert.equal(bridge.busy(),true);
  loading.fn();assert.equal(bridge.busy(),true);
  now+=timer().ms;
  emit('progress',{step:'ebridge',phase:'loading'});
  assert.equal(timer().ms,limits.loading-5000);
  emit('progress',{step:'ebridge',phase:'login'});
  assert.equal(timer().ms,0);
  timer().fn();await assert.rejects(call,/登录等待超时/);
  assert.equal(bridge.busy(),false);
});
test('timeouts in preferences, SSO, reading and clear are actionable, failure codes terminate',async()=>{
  for(const [type,stage,message] of [['preferences',null,/重新检测/],['retain',null,/重新检测/],['forget',null,/重新检测/],
    ['connect','login',/完成登录/],['fetch','reading',/超时/],['open','loading',/超时/]]){
    const {bridge,timer,emit}=fixture();
    const call=bridge.invoke(type);
    if(stage)emit('progress',{step:type==='fetch'?'asset':type==='open'?'open':'ebridge',phase:stage});
    assert.equal(timer().ms,limits[type==='open'?'open':stage||type]);
    timer().fn();await assert.rejects(call,message);
  }
  for(const [reason,message] of [['blocked',/核对学校入口/],['network',/网络/],['timeout',/超时/],['reader',/重新检查/],['session',/重新登录/],['keychain',/钥匙串/],['other',/重试/]]){
    const {bridge,emit,timers}=fixture();
    const call=bridge.invoke('connect');
    emit('failed',{reason});await assert.rejects(call,message);
    assert.equal(timers.size,0);
  }
});
test('cancel, close, unexpected replies and release all settle and clean up correctly',async()=>{
  const {bridge,emit,sent,timers}=fixture();
  const call=bridge.invoke('connect');bridge.release();
  await assert.rejects(call,error=>error.cancelled===true);
  assert.deepEqual(sent.map(r=>r.type),['connect','cancel','release']);
  const second=bridge.invoke('connect');emit('cancelled');
  await assert.rejects(second,/窗口已关闭/);
  const third=bridge.invoke('connect');emit('preferences');
  await assert.rejects(third,/无法识别/);
  for(const [method,result] of [['preferences','preferences'],['retain','preferences'],['forget','forgot'],['open','opened'],['fetch','asset']]){
    const job=bridge.invoke(method);emit(result);assert.equal((await job).type,result);
    assert.equal(timers.size,0);
  }
});

function schoolUI({school='',host='browser',online=true,connected=true,api=()=>{throw Error('unexpected local request');}}={}){
  const opened=[],messages=[],timers=new Map(),listeners={},nodes={},toasts=[];
  let key=0;
  const dialog={open:false,innerHTML:'',showModal(){this.open=true;},replaceChildren(){this.innerHTML='';},
    close(){this.open=false;listeners.close?.();},addEventListener(name,fn){listeners[name]=fn;}};
  const document={getElementById:id=>id==='school-dialog'?dialog:null,addEventListener(name,fn){listeners[name]=fn;}};
  const channel={postMessage:raw=>messages.push(JSON.parse(raw)),addEventListener(name,fn){listeners[name]=fn;}};
  const window={S:{settings:{connected}},StudyDesktop:{data:{data:{exams:[],preferred_school:school,etag:'t0'}}},DesktopSettings:{open:(...args)=>opened.push(args)},
    addEventListener:(type,fn)=>{listeners[type]=fn;}};
  if(host==='mac')window.webkit={messageHandlers:{studySchool:channel}};
  if(host==='windows')window.chrome={webview:channel};
  const ctx=vm.createContext({window,document,navigator:{onLine:online},crypto,AbortController,
    setTimeout:(fn,ms)=>{timers.set(++key,{fn,ms});return key;},clearTimeout:id=>timers.delete(id),
    icons(){},esc:String,icon:()=>'',$:id=>nodes[id]??={textContent:''},$$:()=>[],
    api:async(path,data,signal)=>{
      if(path==='/api/schools/matches')return {matched:{MAT101:'1'},choices:[]};
      if(path==='/api/schools/stage')return {stage:'s1',etag:'t1',courses:[],downloads:[],school_report:{}};
      if(path==='/api/exams')return window.StudyDesktop.data.data;
      return api(path,data,signal);
    },toast:msg=>toasts.push(msg),render(){}});
  for(const name of ['school-bridge','school']){
    vm.runInContext(fs.readFileSync(require.resolve('../web/'+name+'.js'),'utf8'),ctx);
  }
  window.ExamCalendar={postedAt:date=>date.slice(0,10),fields:{}};
  return {ui:window.StudySchool,dialog,opened,messages,listeners,timers,nodes,toasts,data:window.StudyDesktop.data.data};
}
test('legacy school IDs without a report are pending synchronization',()=>{
  const {data,ui}=schoolUI({school:'xjtlu',host:'mac'});
  Object.assign(data,{school:'xjtlu',last_check:'2026-12-16T12:48:47+08:00'});
  assert.equal(ui.status(),'西浦 · 待同步');
  assert.equal(ui.status(true),'西浦 · 待同步');
  Object.assign(data,{preferred_school:'03zmrmn05',school_report:{},check_partial:true});
  assert.equal(ui.status(),'西浦 · 部分同步 2026-12-16');
  Object.assign(data,{preferred_school:'other',school_name:'Other University'});
  assert.equal(ui.status(),'Other University · 手动导入');
});
test('an unconfigured school starts selection and no window or spinner',async()=>{
  const {ui,opened,messages,dialog}=schoolUI({host:'mac'});
  await ui.open(true);
  assert.equal(opened[0][0],'school');assert.equal(opened[0][1].check,true);
  assert.equal(dialog.open,false);assert.equal(messages.length,0);
});
test('browsers offer manual entry and offline native clients offer retry',async()=>{
  for(const [host,online,message] of [['browser',true,/普通浏览器/],['mac',false,/离线/]]){
    const {ui,dialog,messages,timers}=schoolUI({school:'03zmrmn05',host,online});
    await ui.open(true);
    assert.match(dialog.innerHTML,message);
    for(const action of ['manage','close',host==='browser'?'manual':'retry'])assert.ok(dialog.innerHTML.includes('data-school="'+action+'"'));
    assert.equal(dialog.innerHTML.includes('data-school="retry"'),host!=='browser');
    assert.doesNotMatch(dialog.innerHTML,/sync-step/);
    assert.equal(messages.length,0);assert.equal(timers.size,0);
  }
});
test('both desktop message transports start in the background and show actionable errors or allow cancellation',async()=>{
  for(const host of ['mac','windows']){
    const {ui,dialog,messages,timers,listeners,nodes,toasts}=schoolUI({school:'03zmrmn05',host});
    const check=ui.open(true);
    assert.equal(messages[0].type,'connect');assert.equal(messages[0].useSaved,true);
    assert.equal(dialog.open,false);
    assert.equal(ui.syncing(),true);
    assert.equal(toasts.at(-1),'正在后台检查更新…');
    assert.equal(ui.status(true),'西浦 · 正在检查学校会话…');
    await ui.open(true);
    assert.equal(dialog.open,true);assert.equal(messages.length,1);
    click(listeners,'close');
    assert.equal(dialog.open,false);
    const receive=data=>host==='mac'?ui.receive(data):listeners.message({data});
    const {request}=messages[0];
    receive({request,type:'progress',step:'ebridge',phase:'login'});
    assert.equal(ui.status(true),'西浦 · 等待登录…');
    assert.equal(dialog.open,false);
    await ui.open();
    assert.match(dialog.innerHTML,/等待登录/);
    receive({request,type:'progress',step:'lm',phase:'reading'});
    assert.match(nodes['#sync-step'].textContent,/正在读取 · Learning Mall/);
    receive({request,type:'failed',reason:'network'});
    await check;
    assert.ok(dialog.open);assert.match(dialog.innerHTML,/检查网络/);
    assert.doesNotMatch(dialog.innerHTML,/sync-step|loader/);assert.match(dialog.innerHTML,/重新检查/);
    assert.equal(timers.size,0);
    dialog.close();
    const retry=ui.open(true);
    timers.values().next().value.fn();await retry;
    assert.match(dialog.innerHTML,/没有打开学校窗口/);assert.doesNotMatch(dialog.innerHTML,/sync-step/);
    dialog.close();
    const cancel=ui.open(true);
    await ui.open();
    assert.match(dialog.innerHTML,/data-school="cancel-sync"/);
    click(listeners,'cancel-sync');
    await cancel;
    assert.ok(messages.some(message=>message.type==='cancel'));
    assert.equal(dialog.open,false);assert.equal(dialog.innerHTML,'');assert.equal(timers.size,0);
  }
});

function click(listeners,action){
  const button={dataset:{school:action}};
  listeners.click({target:{closest:()=>button},preventDefault(){}});
}

test('closing progress keeps the native request alive and changes open the completed preview',async()=>{
  const snapshot={lm:{courses:[{shortname:'MAT101',id:1}]}};
  const calls=[];
  const {ui,dialog,messages,listeners,timers}=schoolUI({
    school:'03zmrmn05',host:'mac',api:async(path,data)=>{
      calls.push([path,data]);
      return {changes:[{id:'material',kind:'material',course:'MAT101',title:'Lecture',
        source:'Learning Mall',after:{module:'MAT101'}}]};
    }
  });
  const check=ui.open(true);
  const {request}=messages[0];
  ui.leave();
  ui.receive({request,type:'progress',step:'lm',phase:'reading',completed:1,total:2});
  assert.equal(ui.status(true),'西浦 · 读取课程…');
  assert.deepEqual(messages.map(message=>message.type),['connect']);
  assert.equal(dialog.open,false);
  await ui.open();
  assert.match(dialog.innerHTML,/已读完 1 \/ 2 门课/);
  assert.match(dialog.innerHTML,/后台同步/);
  click(listeners,'close');
  assert.equal(dialog.open,false);
  ui.receive({request,type:'result',snapshot,errors:{ebridge:'unavailable',etd:'timeout'}});
  await check;
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['/api/schools/preview',{stage:'s1',etag:'t1'}]]);
  assert.ok(!messages.some(message=>message.type==='cancel'));
  assert.ok(!messages.some(message=>message.type==='release'));
  assert.equal(timers.size,0);
  assert.equal(dialog.open,true);
  assert.equal(ui.status(true),'西浦 · 有更新 · 待核对');
  assert.match(dialog.innerHTML,/核对学校资料/);
  assert.match(dialog.innerHTML,/e-Bridge 未找到考试表/);
  assert.match(dialog.innerHTML,/ETD 读取超时/);
  click(listeners,'close');
  await ui.open(true);
  assert.match(dialog.innerHTML,/核对学校资料/);
  assert.equal(messages.filter(m=>m.type==='connect').length,1,'checking again must not overwrite a pending review');
});

test('all-site failure opens details and retry after the background request',async()=>{
  const {ui,dialog,messages}=schoolUI({school:'03zmrmn05',host:'mac'});
  const check=ui.open(true);
  assert.equal(dialog.open,false);
  ui.receive({request:messages[0].request,type:'result',snapshot:{},
    errors:{ebridge:'no-exam',lm:'session',etd:'no-search'}});
  await check;
  assert.equal(dialog.open,true);
  assert.equal(ui.status(true),'西浦 · e-Bridge 未找到考试表');
  assert.match(dialog.innerHTML,/e-Bridge 未找到考试表 · Learning Mall 需重新登录 · ETD 未找到真题检索控件/);
  assert.match(dialog.innerHTML,/data-school="retry"/);
});

test('the settings sync button stays in the background when there are no changes or failures',async()=>{
  const {ui,dialog,messages,listeners,toasts}=schoolUI({
    school:'03zmrmn05',host:'mac',api:async()=>({changes:[]})
  });
  click(listeners,'connect');
  assert.equal(dialog.open,false);
  assert.equal(ui.syncing(),true);
  assert.equal(toasts.at(-1),'正在后台检查更新…');
  assert.equal(messages[0].type,'connect');
  ui.receive({request:messages[0].request,type:'result',
    snapshot:{ebridge:{modules:['MAT101'],rows:[]},lm:{courses:[]},etd:{papers:[]}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(dialog.open,false);
  assert.equal(ui.syncing(),false);
  assert.equal(toasts.at(-1),'已是最新，没有发现新变化。');
  await ui.open();
  assert.equal(dialog.open,false);
});

test('381 updates render as four exams and eight collapsed course groups',async()=>{
  const exams=Array.from({length:4},(_,i)=>({id:'exam-'+i,exam_id:'new-'+i,kind:'exam',course:'MAT10'+(i+1),
    title:'期末',after:{module_title:'Calculus',date:'2027-01-12',start:'09:00',location:'Hall A',duration:'120 min'}}));
  const resources=Array.from({length:377},(_,i)=>({id:'item-'+i,kind:i<282?'material':i<358?'notice':'paper',
    course:'MAT10'+(i%8+1),title:'Detail '+i,after:{}}));
  const {ui,dialog,messages}=schoolUI({school:'03zmrmn05',host:'mac',api:async()=>({
    changes:[...exams,...resources],school_report:{lm:{courses:8,material:282,notice:76,partial:true}}
  })});
  const check=ui.open(true);
  ui.receive({request:messages[0].request,type:'result',
    snapshot:{lm:{courses:[{shortname:'MAT101',id:1}]}},errors:{ebridge:'no-exam',etd:'no-search'}});
  await check;
  assert.equal([...dialog.innerHTML.matchAll(/data-school-group=/g)].length,12);
  assert.equal([...dialog.innerHTML.matchAll(/data-school-details=/g)].length,12);
  assert.doesNotMatch(dialog.innerHTML,/name="change"|Detail 282|<details[^>]*\bopen\b/);
  assert.match(dialog.innerHTML,/MAT101.*2027-01-12 · 09:00 · Hall A · 120 min/s);
  assert.match(dialog.innerHTML,/部分内容未完整读取/);
  assert.match(dialog.innerHTML,/确认导入/);
});

test('locked changes remain clickable and merge passes override_locked',async()=>{
  const calls=[];
  const lockedChange={id:'lock-1',exam_id:'e1',kind:'field',course:'SOE104',title:'期末',
    field:'weight',before:'40%',after:'35%',source:'课程手册 · Module Handbook',locked:true};
  const {ui,dialog,messages,listeners}=schoolUI({
    school:'03zmrmn05',host:'mac',
    api:async(path,body)=>{
      calls.push([path,body]);
      if(path==='/api/schools/preview')return {changes:[lockedChange],etag:'t1',revision:'r1',school_report:{}};
      return {exams:[],resources:[],etag:'t2',applied:body.selected.length};
    }
  });
  const check=ui.open(true);
  ui.receive({request:messages[0].request,type:'result',
    snapshot:{ebridge:{modules:['MAT101'],rows:[]},lm:{courses:[]},etd:{papers:[]}}});
  await check;
  // Group checkbox is NOT disabled even though all items are locked
  const groupMatch=dialog.innerHTML.match(/<input[^>]*data-school-group="0"[^>]*>/);
  assert.ok(groupMatch,'group checkbox rendered');
  assert.doesNotMatch(groupMatch[0],/\bdisabled\b/);
  // Toggle locked item via change event and expand group to confirm item checkbox isn't disabled
  listeners.change({target:{id:'',name:'change',value:'lock-1',checked:true,dataset:{},closest:()=>null}});
  const btn={dataset:{school:'merge'},disabled:false};
  listeners.click({target:{closest:()=>btn},preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  const mergeCall=calls.find(([p])=>p==='/api/schools/merge');
  assert.ok(mergeCall,'merge called');
  assert.deepEqual([...mergeCall[1].selected],['lock-1']);
  assert.deepEqual([...mergeCall[1].override_locked],['lock-1']);
});

test('without AI neither school transport can open a login window',async()=>{
  for(const host of ['mac','windows']){
    const {ui,messages,opened}=schoolUI({host,school:'03zmrmn05',connected:false});
    await ui.open(true);
    assert.equal(messages.length,0);
    assert.equal(opened[0][0],'ai');
    assert.equal(opened[0][1].school,true);
  }
});

test('ETD only receives confirmed courses and their previous codes after matching',async()=>{
  for(const host of ['mac','windows']){
    const {ui,messages,data}=schoolUI({school:'03zmrmn05',host,api:async()=>({changes:[]})});
    data.exams=[{course:'MAT101',previous_codes:'MAT099, MAT098'},{course:'OLD103',previous_codes:'OLD102'}];
    data.resources=[{kind:'handbook',course:'MAT101',previous_codes:'MAT098, MAT097'}];
    data.etd_settings={MAT101:{extra:['CPT107','MAT097']},OLD103:{extra:['BIO300']}};
    const check=ui.open(true);
    assert.deepEqual(messages[0].courses,[]);
    ui.receive({request:messages[0].request,type:'result',
      snapshot:{ebridge:{modules:['MAT101','OLD103']},lm:{courses:[{id:1,shortname:'MAT101-2627-S1'},{id:9,shortname:'OLD103'}]}}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(messages[1].type,'etd');
    assert.deepEqual(messages[1].courses,['MAT101','MAT099','MAT098','MAT097','CPT107']);
    assert.equal(messages[1].agreeEtd,undefined);
    ui.receive({request:messages[1].request,type:'result',snapshot:{etd:{papers:[]}}});
    await check;
    assert.equal(ui.syncing(),false);
  }
});

test('a disclosed first sync grants approval only to the ETD lookup',async()=>{
  for(const host of ['mac','windows']){
    const {ui,messages,listeners}=schoolUI({school:'03zmrmn05',host,api:async()=>({changes:[]})});
    const btn={dataset:{school:'connect',agreeEtd:'true'}};
    listeners.click({target:{closest:()=>btn},preventDefault(){}});
    assert.equal(messages[0].type,'connect');
    assert.equal(messages[0].agreeEtd,undefined);
    ui.receive({request:messages[0].request,type:'result',
      snapshot:{ebridge:{modules:['MAT101']},lm:{courses:[{id:1,shortname:'MAT101'}]}}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(messages[1].type,'etd');
    assert.equal(messages[1].agreeEtd,true);
    ui.receive({request:messages[1].request,type:'result',snapshot:{etd:{papers:[]}}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(ui.syncing(),false);
  }
});

test('optional programme lookup is silent, does not feed ETD and carries a new revision to preview',async()=>{
  for(const host of ['mac','windows'])for(const success of [true,false]){
    const calls=[];
    const {ui,messages,dialog}=schoolUI({school:'03zmrmn05',host,api:async(path,data)=>{
      calls.push([path,data]);
      if(path.endsWith('/programme'))return {etag:'t2',report:{programme:'BSc Demo',status:'ai',versions:['2025/26'],missing:[],count:1}};
      if(path.endsWith('/preview'))return {changes:[],uncertain:[],revision:'r',school_report:{}};
      return {exams:[],resources:[]};
    }});
    const run=ui.open(true);
    ui.receive({request:messages[0].request,type:'result',snapshot:{
      ebridge:{modules:['MAT101'],enrollments:[{course:'MAT101'}]},lm:{courses:[]}}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(messages[1].type,'etd');
    assert.deepEqual(messages[1].courses,['MAT101']);
    ui.receive({request:messages[1].request,type:'result',snapshot:{etd:{papers:[],catalog:'/SearchDetail/DEMO'}}});
    await new Promise(resolve=>setImmediate(resolve));
    const job=messages[2];
    assert.equal(job.type,'programme');
    assert.equal(job.background,true);
    assert.equal(job.agreeEtd,undefined);
    assert.equal(dialog.open,false);
    ui.receive({request:job.request,...(success?{type:'result',snapshot:{ebridge:{
      status:'ok',versions:[{label:'2025/26'}]}}}:{type:'failed',reason:'session'})});
    await run;
    assert.equal(calls.find(([path])=>path.endsWith('/preview'))[1].etag,success?'t2':'t1');
    assert.equal(calls.some(([path])=>path.endsWith('/programme')),success);
    assert.equal(messages.filter(m=>m.type==='etd').length,1);
  }
});
