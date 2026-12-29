(function sourceViewer(){
  'use strict';
  const key='source-reader-'+document.body.dataset.source;
  const pages=[...document.querySelectorAll('main img')],input=document.querySelector('#page-number');
  const prev=document.querySelector('#page-prev'),next=document.querySelector('#page-next');
  if(new URLSearchParams(location.search).has('flow'))document.body.classList.add('continuous');
  const inset=50;
  let zoom=100,restoring=true,saved={},scheduled=false,point={page:1,offset:0};
  try{saved=JSON.parse(sessionStorage.getItem(key)||'{}')||{};zoom=saved.zoom||100;}catch{}
  function margins(){
    // A short landscape slide at the end can still be placed at the top for an exact citation.
    const last=pages.at(-1);if(!last)return;
    document.querySelector('main').style.paddingBottom=Math.max(12,innerHeight-last.offsetHeight-inset)+'px';
  }
  function position(){
    const index=pages.findIndex(p=>p.getBoundingClientRect().bottom>inset+2);
    const page=pages[Math.max(0,index)];
    return {page:index+1,offset:page?Math.max(0,(inset-page.getBoundingClientRect().top)/Math.max(1,page.offsetHeight)):0};
  }
  function save(){
    if(restoring)return;
    const current=position();
    if(current.page>0){point=current;if(document.activeElement!==input)input.value=current.page;}
    if(prev)prev.disabled=point.page<=1;
    if(next)next.disabled=point.page>=pages.length;
    try{sessionStorage.setItem(key,JSON.stringify({...current,zoom}));}catch{}
  }
  function jump(value,offset=0){
    const number=Math.max(1,Math.min(pages.length,Math.trunc(Number(value))||1));
    const page=pages[number-1];
    input.value=number;
    if(page)scrollTo(0,Math.round(page.getBoundingClientRect().top+scrollY-inset+offset*page.offsetHeight));
    save();
  }
  function resize(value){
    const point=position();
    zoom=Math.max(75,Math.min(250,value));
    document.documentElement.style.setProperty('--zoom',zoom+'%');
    margins();
    if(!restoring)jump(point.page,point.offset);
  }
  function restore(){
    margins();
    const page=/^#page-(\d+)$/.exec(location.hash);
    if(page)jump(page[1]);else if(saved.page)jump(saved.page,saved.offset||0);else scrollTo(0,saved.top||0);
    restoring=false;save();
  }
  resize(zoom);
  function go(value){restoring=false;margins();jump(value);}
  document.querySelector('#zoom-in').onclick=()=>{restoring=false;resize(zoom+25);};
  document.querySelector('#zoom-out').onclick=()=>{restoring=false;resize(zoom-25);};
  document.querySelector('#zoom-reset').onclick=()=>{restoring=false;resize(100);};
  if(prev)prev.onclick=()=>go(point.page-1);
  if(next)next.onclick=()=>go(point.page+1);
  input.onchange=()=>go(input.value);
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go(input.value);input.blur();}};
  addEventListener('hashchange',restore);
  addEventListener('resize',()=>{
    margins();
    if(!restoring)jump(point.page,point.offset);
  });
  // WebKit may apply a fragment scroll to an inactive WebView while suppressing
  // animation frames. Keep the page picker and the actual citation in sync then too.
  function nextLayout(fn){
    let frame,timer;
    const run=()=>{clearTimeout(timer);cancelAnimationFrame(frame);fn();};
    frame=requestAnimationFrame(run);
    timer=setTimeout(run,80);
  }
  addEventListener('scroll',()=>{
    if(scheduled)return;
    scheduled=true;
    nextLayout(()=>{scheduled=false;save();});
  },{passive:true});
  nextLayout(()=>{
    if(restoring)restore();
    document.body.dataset.readerReady='true';
  });
})();
