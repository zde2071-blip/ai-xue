/* Keep the weekday header still. The scrollbar is a native surface so trackpad
   momentum and touch movement follow the device, including across New Year. */
(function calendarScroll(root){
  'use strict';
  const {moveDate,movePeriod,titleFor,weekMarkup}=root.ExamCalendar;
  const {day}=root.StudyDesktop;
  let dispose=()=>{};
  const narrow=root.matchMedia('(max-width: 680px)');
  function weeks(grid,D,signal){
    const track=grid.querySelector('.calendar-track');
    const today=day(),mode=D.mode,rows=Number(grid.dataset.rows);
    const title=grid.closest('.calendar-canvas').querySelector('h2');
    const first=grid.dataset.start,anchor=D.anchor||today;
    const exams=root.ExamCalendar.visibleExams(D);
    const hasPeriods=exams.some(e=>e.date_end);
    const cached=D.calendarWindow;
    let fraction=cached?.anchor===anchor&&cached.mode===mode&&cached.start===first?cached.fraction:0;
    // Reserve space in either direction. Only the visible weeks and their
    // immediate neighbours have live date cells, even after years of scrolling.
    const buffer=5200;
    const elements=new Map();
    let stride=0,base=0,offset=0;
    let lastLow=null,lastHigh=null;
    track.replaceChildren();
    track.classList.add('virtual');
    function draw(force=false){
      const raw=base+grid.scrollTop/stride-buffer;
      const next=Math.round(raw),low=Math.floor(raw)-2,high=Math.ceil(raw)+rows+1;
      fraction=raw-next;
      if(!force&&next===offset&&low===lastLow&&high===lastHigh){
        if(D.calendarWindow)D.calendarWindow.fraction=fraction;
        return;
      }
      const before=offset;
      offset=next;lastLow=low;lastHigh=high;
      const start=moveDate(first,offset*7);
      const mid=moveDate(start,Math.floor(rows*7/2));
      D.anchor=mode==='four'?movePeriod(anchor,mode,offset):
        mid.slice(0,7)===anchor.slice(0,7)?anchor:mid;
      D.month=D.anchor.slice(0,7);
      grid.dataset.start=start;
      D.calendarWindow={mode,start,anchor:D.anchor,rows,fraction};
      const caption=titleFor(D.anchor,mode);
      if(title.textContent!==caption)title.textContent=caption;
      for(const [index,node] of elements){
        if(force||index<low||index>high||(hasPeriods&&before!==offset&&(index===before||index===offset))){
          elements.delete(index);node.remove();
        }
      }
      // Keep DOM order chronological for keyboard navigation. Do not replace a
      // focused exam whenever another week crosses a viewport boundary.
      let after=null;
      for(let i=high;i>=low;i--){
        let node=elements.get(i);
        if(!node){
          const template=document.createElement('template');
          template.innerHTML=weekMarkup(D,today,moveDate(first,i*7),start,exams);
          node=template.content.firstElementChild;
          elements.set(i,node);
          track.insertBefore(node,after);
        }
        after=node;
        node.style.top=`${(buffer+i-base)*stride}px`;
        const visible=i>=offset&&i<offset+rows;
        node.toggleAttribute('data-window',visible);
        node.inert=i<Math.floor(raw)||i>=Math.ceil(raw)+rows;
        if(mode==='month')for(const cell of node.children){
          cell.classList.toggle('is-outside',cell.firstElementChild.dataset.date.slice(0,7)!==D.month);
        }
      }
    }
    // Compact layout removes the spacer before the media-change callback. Its
    // reset to scrollTop=0 is a layout change, never a trip to the first week.
    const active=()=>!signal.aborted&&grid.isConnected&&!narrow.matches&&grid.clientHeight>0;
    function measure(){
      if(!active())return;
      const step=Math.max(88,grid.clientHeight/rows);
      if(step===stride)return;
      stride=step;
      track.style.height=`${(buffer*2+rows)*stride}px`;
      track.style.setProperty('--stride',`${stride}px`);
      grid.scrollTop=(buffer+offset-base+fraction)*stride;
      draw(true);
    }
    function scroll(){
      if(!active()||!stride||!track.offsetHeight)return;
      if(Math.abs(grid.scrollTop/stride-buffer)>buffer-50){
        const delta=Math.round(grid.scrollTop/stride)-buffer;
        base+=delta;grid.scrollTop-=delta*stride;
        draw(true);
      }else draw();
    }
    measure();
    // Native scroll events are already coalesced. Waiting for another frame can
    // lose the final position when a WebKit window is occluded or is about to close.
    grid.addEventListener('scroll',scroll,{passive:true,signal});
    const resize=new ResizeObserver(measure);
    resize.observe(grid);
    signal.addEventListener('abort',()=>resize.disconnect(),{once:true});
  }
  // On a compact agenda or a daily timeline, read the current content first.
  // At either end a deliberate further gesture travels to the adjacent period.
  let lastWheel=-Infinity,blockedDirection=0;
  function edges(el,D,signal){
    let total=0,start=null;
    const near=direction=>direction<0?el.scrollTop<=1:el.scrollHeight-el.scrollTop-el.clientHeight<=1;
    function turn(direction){
      if(!near(direction)||D.pending||document.querySelector('dialog[open]'))return;
      const step=narrow.matches&&D.mode==='four'?4:1;
      D.anchor=movePeriod(D.anchor||day(),D.mode,direction*step);
      D.month=D.anchor.slice(0,7);D.calendarWindow=null;
      render();
    }
    el.addEventListener('wheel',e=>{
      if(e.ctrlKey||e.metaKey||e.shiftKey||Math.abs(e.deltaX)>=Math.abs(e.deltaY))return;
      const sign=Math.sign(e.deltaY),now=performance.now();
      // Momentum that finished reading the timeline must not also turn a page.
      // Keep this guard across the re-render caused by a successful turn.
      if(now-lastWheel>180||blockedDirection!==sign){blockedDirection=0;}
      if(now-lastWheel>180||Math.sign(total)!==sign)total=0;
      lastWheel=now;
      if(!near(sign))blockedDirection=sign;
      if(blockedDirection)return;
      const pixels=e.deltaY*(e.deltaMode===1?18:e.deltaMode===2?el.clientHeight:1);
      total+=pixels;
      if(Math.abs(total)>=64){total=0;blockedDirection=sign;turn(sign);}
    },{passive:true,signal});
    el.addEventListener('touchstart',e=>{
      start=e.touches.length===1?{x:e.touches[0].clientX,y:e.touches[0].clientY,top:near(-1),bottom:near(1)}:null;
    },{passive:true,signal});
    el.addEventListener('touchcancel',()=>{start=null;},{passive:true,signal});
    el.addEventListener('touchend',e=>{
      if(!start||!e.changedTouches.length)return;
      const dy=start.y-e.changedTouches[0].clientY,dx=start.x-e.changedTouches[0].clientX;
      if(Math.abs(dy)>48&&Math.abs(dy)>Math.abs(dx)*1.4&&(dy>0?start.bottom:start.top))turn(Math.sign(dy));
      start=null;
    },{passive:true,signal});
  }
  function mount(D){
    const grid=document.querySelector('.exam-month-grid');
    const el=grid||document.querySelector('.time-scroll,.calendar-year-grid');
    if(!el)return;
    const controller=new AbortController(),signal=controller.signal;
    dispose=()=>controller.abort();
    if(grid){
      narrow.addEventListener('change',()=>{if(el.isConnected)render();},{signal});
      if(!narrow.matches)return weeks(grid,D,signal);
      grid.querySelectorAll('.calendar-week').forEach(n=>n.setAttribute('data-window',''));
    }
    edges(el,D,signal);
  }
  root.CalendarScroll={mount,dispose:()=>dispose()};
})(window);

