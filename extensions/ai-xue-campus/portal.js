// The student signs in on the school page. Read only the visible timetable in
// the explicitly paired tab and send structured classes after rendering settles.
(async()=>{
  const send=message=>chrome.runtime.sendMessage(message).catch(()=>false);
  const task=await send({type:'ready'});
  if(!task)return;

  let timer,closed=false,signature='',firstSeen=0;
  const watcher=new MutationObserver(queue);
  const expires=setTimeout(stop,Math.max(0,task.expires-Date.now()));
  function cancel(message,sender){
    if(sender.id===chrome.runtime.id&&message.type==='stop')stop();
  }
  function stop(){
    closed=true;
    watcher.disconnect();
    clearTimeout(timer);
    clearTimeout(expires);
    chrome.runtime.onMessage.removeListener(cancel);
    window.removeEventListener('load',queue,true);
  }
  function queue(){
    if(!timer&&!closed)timer=setTimeout(check,650);
  }
  function visiblePages(){
    const pages=[document];
    for(const frame of document.querySelectorAll('iframe,frame')){
      if(!frame.getClientRects().length||getComputedStyle(frame).visibility!=='visible')continue;
      const nested=frame.contentDocument;
      if(!nested?.body||nested.location.origin!==location.origin)continue;
      watcher.observe(nested.body,{childList:true,subtree:true,characterData:true});
      pages.push(nested);
    }
    return pages;
  }
  function check(){
    timer=undefined;
    if(closed||Date.now()>=task.expires)return;
    const pages=visiblePages();
    if(pages.some(page=>page.querySelector('input[type=password]'))){
      firstSeen=0;signature='';return;
    }
    if(pages.some(page=>campusTimetable.mismatched(page,task.term))){
      stop();void send({type:'unsupported'});return;
    }
    const matches=pages.map(page=>campusTimetable.read(page,task.term)).filter(rows=>rows.length);
    if(matches.length===1){
      const current=JSON.stringify(matches[0]);
      if(current!==signature){signature=current;queue();return;}
      stop();void send({type:'complete',classes:matches[0]});return;
    }
    signature='';
    if(matches.length>1||pages.some(campusTimetable.isSchedule)){
      firstSeen ||= Date.now();
      if(Date.now()-firstSeen<6000){queue();return;}
      stop();void send({type:'unsupported'});return;
    }
    firstSeen=0;
    const link=campusTimetable.nextLink(document);
    if(link){
      stop();
      send({type:'follow'}).then(accepted=>{if(accepted)location.assign(link);});
    }
  }
  chrome.runtime.onMessage.addListener(cancel);
  watcher.observe(document.documentElement,{childList:true,subtree:true,characterData:true});
  window.addEventListener('load',queue,true);
  queue();
})();
