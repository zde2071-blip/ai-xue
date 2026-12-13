/* Shared boundaries for learning, review and settings; no document data is changed. */
(()=>{
 const specs=[['.study-settings-nav','settings-nav',152,260,1,769],['.review-file-tree','directory',224,500,1,769],['.learning-source','source',255,800,1,961],['.workspace:is(.view-learn,.view-overview) .status-panel','progress',202,440,-1,961],['.template-ai','template-ai',240,600,-1,961]];
 let widths={};try{widths=JSON.parse(localStorage.getItem('study-pane-widths')||'{}')}catch{}let drag=null,scheduled=false;const handles=new Map();
 const persist=()=>{try{localStorage.setItem('study-pane-widths',JSON.stringify(widths))}catch{}};
 function size(el,spec,value,remember=true){
  const role=spec[1],parent=el.parentElement;
  let available=parent.clientWidth-320;
  if(role==='source'||role==='progress'){
   const sibling=parent.querySelector(role==='source'?'.status-panel':'.learning-source');
   available-=64+(sibling?.offsetWidth||0);
  }
  const max=Math.max(spec[2],Math.min(spec[3],available));
  const n=Math.round(Math.max(spec[2],Math.min(max,value)));
  el.style.width=n+'px';el.style.flexBasis=n+'px';el.style.flexShrink='0';
  if(remember)widths[role]=n;
  return n;
 }
 function sync(){scheduled=false;for(const spec of specs){const el=document.querySelector(spec[0]);let h=handles.get(spec[1]);if(!el||!el.getClientRects().length||(spec[5]&&innerWidth<spec[5])){if(h)h.hidden=true;continue}if(widths[spec[1]])size(el,spec,widths[spec[1]],false);if(!h){h=document.createElement('div');h.className='pane-resize-handle';h.tabIndex=0;h.setAttribute('role','separator');h.setAttribute('aria-orientation','vertical');h.setAttribute('aria-label','调整分栏宽度');document.body.append(h);handles.set(spec[1],h);h.addEventListener('pointerdown',e=>{e.preventDefault();drag={el:h.pane,spec,start:e.clientX,width:h.pane.getBoundingClientRect().width};h.setPointerCapture(e.pointerId);document.body.classList.add('pane-resizing')});h.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();size(h.pane,spec,h.pane.getBoundingClientRect().width+(e.key==='ArrowRight'?16:-16)*spec[4]);persist();queue()});}h.pane=el;h.hidden=false;const r=el.getBoundingClientRect();h.style.cssText=`left:${(spec[4]===1?r.right:r.left)-4}px;top:${r.top}px;height:${r.height}px`;h.setAttribute('aria-valuenow',Math.round(r.width));}}
 function queue(){if(!scheduled){scheduled=true;requestAnimationFrame(sync)}}
 document.addEventListener('pointermove',e=>{if(!drag)return;size(drag.el,drag.spec,drag.width+(e.clientX-drag.start)*drag.spec[4]);queue()});function end(){if(!drag)return;drag=null;document.body.classList.remove('pane-resizing');persist();queue()}document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);window.addEventListener('blur',end);window.addEventListener('resize',queue);document.addEventListener('scroll',queue,true);new MutationObserver(queue).observe(document.getElementById('app'),{childList:true,subtree:true});queue();
})();
