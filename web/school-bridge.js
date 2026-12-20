/* One outstanding request per native school window. Every request has a terminal state. */
(function(root){
  'use strict';
  const replies={preferences:'preferences',forget:'forgot',retain:'preferences',connect:'result',etd:'result',fetch:'asset',open:'opened'};
  const limits={launch:5000,loading:30000,login:180000,reading:95000,preferences:4500,forget:18000,retain:4500,open:600000};
  const failure={
    network:'学校页面无法加载，请检查网络或校园网连接后重试。',
    timeout:'学校页面响应超时，请检查网络或重新登录后重试。',
    reader:'未能读取学校页面，请重新登录后重试。',
    session:'学校会话已失效，请重新登录。',
    unavailable:'学校暂时无法提供此资料。',
    loop:'学校页面重复跳转，读取已结束。',
    'no-files':'未找到可下载的文档。',
    'file-route':'学校返回的链接不是受支持的课件原件。',
    'file-type':'学校返回的文档格式暂不支持。',
    'file-size':'课件超过 15 MB 的读取上限。',
    blocked:'登录跳转未获允许，请核对学校入口或更换网络后重试。',
    window:'学校窗口暂时不可用，请关闭原窗口后重试。'
  };
  function create({transport,courses,progress,uuid=()=>crypto.randomUUID(),schedule=setTimeout,unschedule=clearTimeout}){
    let pending=null;
    const available=()=>typeof transport()?.postMessage==='function';
    function post(type,request,fields={}){
      if(!available())throw Error('请使用 AI 学桌面客户端连接学校。');
      transport().postMessage(JSON.stringify({type,request,remember:true,courses:courses(),url:'',...fields}));
    }
    function control(type,id=pending?.request){
      if(!id&&type!=='release')return;
      try{post(type,id||uuid());}catch{/* A closed host cannot receive a cancellation. */}
    }
    function finish(job,error,value){
      if(job!==pending)return;
      unschedule(job.timer);
      pending=null;
      if(error)job.reject(error);else job.resolve(value);
    }
    function cancel(){
      const job=pending;
      if(!job)return;
      finish(job,Object.assign(Error('已取消学校连接。'),{cancelled:true}));
      control('cancel',job.request);
    }
    function arm(job,stage){
      unschedule(job.timer);
      job.timer=schedule(()=>{
        if(pending!==job)return;
        const reason=stage==='launch'?'桌面客户端没有打开学校窗口，请重试或重新启动客户端。':
          stage==='login'?'登录等待超时，请重新连接学校并完成登录。':
          ['forget','preferences','retain'].includes(stage)?'客户端未能确认登录设置，请重新检测。':failure.timeout;
        finish(job,Error(reason));
        control('cancel',job.request);
      },limits[stage]);
    }
    function invoke(type,fields={}){
      if(!available())return Promise.reject(Error('请使用 AI 学桌面客户端连接学校。'));
      if(pending)return Promise.reject(Error('已有学校窗口正在处理，请先完成或取消。'));
      return new Promise((resolve,reject)=>{
        const job={request:uuid(),type,resolve,reject,seen:new Set()};
        pending=job;
        arm(job,['preferences','forget','retain'].includes(type)?type:'launch');
        try{post(type,job.request,fields);}catch{finish(job,Error('无法通知桌面客户端，请重试或重新打开 AI 学。'));}
      });
    }
    function receive(event){
      if(typeof event==='string'){try{event=JSON.parse(event);}catch{return;}}
      const job=pending;
      if(!job||event?.request!==job.request)return;
      if(event.type==='progress'){
        if(!['connect','etd','fetch','open'].includes(job.type))return;
        const key=event.step,phase=event.phase||'loading';
        if(!['ebridge','lm','etd','asset','open','window'].includes(key)||!['login','reading','loading'].includes(phase))return;
        // Repeated callbacks or a redirect loop must never extend the same deadline indefinitely.
        const stage=key+'/'+phase;
        if(!job.seen.has(stage)){
          job.seen.add(stage);arm(job,job.type==='open'?'open':phase);
        }
        progress(key,phase,event);
        return;
      }
      if(event.type==='cancelled')finish(job,Error('学校窗口已关闭。可以重新检查。'));
      else if(event.type==='failed')finish(job,Error(Object.hasOwn(failure,event.reason)?failure[event.reason]:failure.window));
      else if(event.type===replies[job.type])finish(job,null,event);
      else finish(job,Error('学校窗口返回了无法识别的结果，请重试。'));
    }
    return {available,invoke,receive,cancel,release:()=>{cancel();control('release');},busy:()=>!!pending};
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={create,limits};
  else root.SchoolBridge={create};
})(typeof window==='undefined'?null:window);
