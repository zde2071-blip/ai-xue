/* Reserve the center of the desk before assigning widths to resizable side panes. */
(function paneResize(root){
  'use strict';
  const keys=['directory','source','progress'];
  const selectors={directory:'.desk-directory',source:'.learning-source',progress:'.status-panel'};
  const names={directory:'目录',source:'原课件',progress:'学习进度'};
  const limits={directory:[202,500],source:[240,800],progress:[175,440]};
  const clamp=(v,min,max)=>Math.min(max,Math.max(min,Math.round(v)));
  function fit(width,visible,saved={},dragging=''){
    const {directory,source,progress,reading,chat,annotations}=visible;
    const sides=keys.filter(k=>visible[k]);
    const center=source?354:reading?340+(annotations?200:0)+(chat?240:0):560;
    const defaults={
      directory:source?222:clamp(width*.197,234,298),
      source:width*(directory ? .32 : progress ? .44 : .50),
      progress:directory?190:clamp((width+58)*.167,205,292),
    };
    const result={};
    for(const key of sides)result[key]=clamp(Number.isFinite(saved[key])?saved[key]:defaults[key],...limits[key]);
    let excess=sides.reduce((total,k)=>total+result[k],center-width);
    // When the window narrows keep the user's preferred sizes on disk. Decrease
    // siblings first while dragging, then the active pane if it reaches the limit.
    const order=[...sides.filter(k=>k!==dragging),...sides.filter(k=>k===dragging)];
    for(const k of order){
      if(excess<=0)break;
      const cut=Math.min(excess,result[k]-limits[k][0]);
      result[k]-=cut;excess-=cut;
    }
    return result;
  }
  // Compute from the requested directory width even when it is temporarily
  // hidden. Measuring the expanded document instead would toggle every frame.
  function fitNote(width,directory,prefs,keepDirectory=false,held){
    // Match the compact annotation column until the student chooses a width.
    const left=directory && prefs.left===340 && !prefs.customLeft ? 205 : prefs.left;
    const right=prefs.right;
    // Moving the directory also moves the grip. Defer that decision while dragging.
    const hide=!!directory && !keepDirectory && (held ?? (width-directory-left-right<560));
    const available=width-(hide?0:directory);
    const center=hide?560:340;
    let excess=Math.max(0,left+right+center-available);
    const cut=Math.min(excess,right-240);
    return {hide,left:Math.max(200,left-excess+cut),right:right-cut};
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={fit,fitNote};return;}
  root.StudyPanes={fitNote,queue};
  let widths={},drag=null,queued=false,priority='';
  const handles=new Map();
  try{
    const values=JSON.parse(localStorage.getItem('study-pane-widths')||'{}');
    for(const key of keys)if(Number.isFinite(values[key]))widths[key]=clamp(values[key],...limits[key]);
  }catch{}
  function persist(){
    try{localStorage.setItem('study-pane-widths',JSON.stringify(widths));}catch{}
  }
  function queue(){
    if(!queued){queued=true;requestAnimationFrame(sync);}
  }
  function handle(key){
    if(handles.has(key))return handles.get(key);
    const grip=document.createElement('div');
    grip.className='pane-resize-handle';
    grip.tabIndex=0;
    grip.setAttribute('role','separator');
    grip.setAttribute('aria-orientation','vertical');
    grip.setAttribute('aria-label','调整'+names[key]+'宽度');
    grip.setAttribute('aria-valuemin',limits[key][0]);
    grip.setAttribute('aria-valuemax',limits[key][1]);
    const sign=key==='progress'?-1:1;
    grip.addEventListener('pointerdown',event=>{
      if(event.button!==0)return;
      event.preventDefault();
      if(key==='directory')root.StudyReview?.keepDirectory?.();
      drag={key,sign,x:event.clientX,width:grip.pane.offsetWidth};
      priority=key;
      grip.setPointerCapture(event.pointerId);
      document.body.classList.add('pane-resizing');
    });
    grip.addEventListener('keydown',event=>{
      if(!['ArrowLeft','ArrowRight','Home'].includes(event.key))return;
      event.preventDefault();
      if(key==='directory')root.StudyReview?.keepDirectory?.();
      if(event.key==='Home'){delete widths[key];priority='';}
      else{
        priority=key;
        widths[key]=clamp(grip.pane.offsetWidth+(event.key==='ArrowRight'?16:-16)*sign,...limits[key]);
      }
      persist();queue();
    });
    grip.addEventListener('dblclick',()=>{delete widths[key];priority='';persist();queue();});
    document.body.append(grip);handles.set(key,grip);
    return grip;
  }
  function sync(){
    queued=false;
    const host=document.querySelector('.desk-body');
    const panes={};
    for(const key of keys){
      const pane=host?.querySelector(':scope > '+selectors[key]);
      if(pane)panes[key]=pane;
      else if(handles.has(key)){handles.get(key).hidden=true;handles.get(key).pane=null;}
    }
    if(!host)return;
    const reading=host.classList.contains('view-note');
    if(root.matchMedia?.('(max-width: 820px)').matches){
      if(drag)end();
      for(const grip of handles.values()){grip.hidden=true;grip.pane=null;}
      for(const pane of Object.values(panes))pane.style.flex='';
      if(reading)root.StudyReview?.fit?.();
      return;
    }
    const sizes=fit(host.clientWidth,{...panes,reading,chat:!!host.querySelector('.discussion-drawer'),
      annotations:!!host.querySelector('.review-annotations')},widths,priority);
    for(const [key,pane] of Object.entries(panes)){
      pane.style.flex='0 0 '+sizes[key]+'px';
    }
    if(reading)root.StudyReview?.fit?.();
    for(const [key,pane] of Object.entries(panes)){
      const grip=handle(key),rect=pane.getBoundingClientRect(),style=root.getComputedStyle?.(pane);
      if(!rect.width||style?.display==='none'||style?.position==='absolute'){
        grip.hidden=true;grip.pane=null;continue;
      }
      grip.hidden=false;grip.pane=pane;
      grip.style.cssText='left:'+((key==='progress'?rect.left:rect.right)-4)+'px;top:'+rect.top+'px;height:'+rect.height+'px';
      grip.setAttribute('aria-valuenow',Math.round(rect.width));
    }
  }
  document.addEventListener('pointermove',event=>{
    if(!drag)return;
    widths[drag.key]=clamp(drag.width+(event.clientX-drag.x)*drag.sign,...limits[drag.key]);
    queue();
  });
  function end(){
    if(!drag)return;
    drag=null;document.body.classList.remove('pane-resizing');persist();queue();
  }
  document.addEventListener('pointerup',end);
  document.addEventListener('pointercancel',end);
  root.addEventListener('blur',end);
  root.addEventListener('resize',queue);
  new MutationObserver(queue).observe(document.getElementById('app'),{childList:true,subtree:true});
  queue();
})(typeof window==='undefined'?null:window);
