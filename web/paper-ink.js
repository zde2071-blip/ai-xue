/* Anchor original-paper marks to the page, never to a screenshot or the current zoom. */
(function paperInk(root){
  'use strict';
  const views=new WeakMap();
  const limit=n=>Math.max(0,Math.min(10000,Math.round(n*10000)));
  const point=(event,node)=>{
    const rect=node.getBoundingClientRect();
    return [limit((event.clientX-rect.left)/rect.width),limit((event.clientY-rect.top)/rect.height)];
  };
  function bounds(start,end){
    return [Math.min(start[0],end[0]),Math.min(start[1],end[1]),Math.max(start[0],end[0]),Math.max(start[1],end[1])];
  }
  function place(node,[x1,y1,x2,y2]){
    Object.assign(node.style,{left:x1/100+'%',top:y1/100+'%',width:(x2-x1)/100+'%',height:(y2-y1)/100+'%'});
  }
  function outer(frame,rect){
    const box=frame.getBoundingClientRect();
    return {left:rect.left+box.left,top:rect.top+box.top,bottom:rect.bottom+box.top,width:rect.width};
  }
  function draw(view,focus){
    const {doc,options:o,pages,frame,pre}=view;
    const annotations=o.record.review?.[o.qid]||{};
    if(pre){
      o.paint(doc.body,annotations);
      if(focus)pre.querySelector('mark[data-trace]')?.scrollIntoView({block:'center'});
      return;
    }
    for(const node of doc.querySelectorAll('.paper-ink-pin'))node.remove();
    let first;
    for(const [qid,review] of Object.entries(o.record.review||{})){
      const here=qid===o.qid;
      (review.marks||[]).forEach((mark,index)=>{
        const page=pages[mark.page-1];
        if(mark.area!=='paper'||!page||!mark.box)return;
        const node=doc.createElement(here&&o.remove?'button':'span');
        node.className='paper-ink-pin paper-ink-'+mark.kind+(here?'':' muted');
        place(node,mark.box);
        node.title=mark.quote+(mark.text?' · '+mark.text:'');
        if(here&&o.remove){
          node.setAttribute('aria-label','查看标记 · '+mark.quote.slice(0,50));
          node.onclick=()=>o.remove(index,outer(frame,node.getBoundingClientRect()));
        }
        page.append(node);
        if(here&&!first)first=node;
      });
    }
    if(focus&&first){
      // Wait for the document's own scroll restoration and visible-page picker.
      setTimeout(()=>{
        if(first.isConnected&&frame.isConnected&&o===view.options)first.scrollIntoView({block:'center',inline:'nearest'});
      },105);
    }
  }
  function install(frame,doc,options){
    const link=doc.createElement('link');
    link.rel='stylesheet';link.href='/paper-ink.css';
    doc.head.append(link);
    const pre=doc.querySelector('pre');
    const images=[...doc.querySelectorAll('main img,body > img')];
    const pages=images.map((img,i)=>{
      const page=doc.createElement('div');
      page.className='paper-ink-layer';page.dataset.page=i+1;
      img.before(page);page.append(img);img.draggable=false;
      return page;
    });
    const view={frame,doc,pre,pages,options};
    if(!options.select){
      if(pre){pre.dataset.part='paper';pre.classList.add('paper-ink-text');}
      return view;
    }
    const clear=()=>{doc.querySelector('.paper-ink-drag')?.remove();view.options.clear?.();};
    doc.addEventListener('pointerdown',clear,true);
    frame.contentWindow.addEventListener('scroll',clear,{passive:true});
    if(pre){
      pre.dataset.part='paper';pre.classList.add('paper-ink-text');
      pre.onmouseup=event=>{
        const sel=doc.getSelection();
        if(sel?.rangeCount&&!sel.isCollapsed){
          const range=sel.getRangeAt(0);
          if(!pre.contains(range.startContainer)||!pre.contains(range.endContainer))return;
          const before=doc.createRange();
          before.selectNodeContents(pre);before.setEnd(range.startContainer,range.startOffset);
          const quote=sel.toString().trim();
          if(quote&&quote.length<=3000)view.options.select({quote,start:before.toString().length},outer(frame,range.getBoundingClientRect()));
        }else{
          const mark=event.target.closest('mark[data-trace]');
          if(mark)view.options.remove(Number(mark.dataset.trace),outer(frame,mark.getBoundingClientRect()));
        }
      };
    }
    if(!pages.length)return view;
    const bar=doc.querySelector('header')||doc.body.insertBefore(doc.createElement('header'),doc.body.firstChild);
    if(!doc.querySelector('main'))bar.classList.add('paper-ink-image-bar');
    const toggle=doc.createElement('button');
    toggle.className='paper-ink-toggle';
    toggle.title='拖动框选原卷，标记保存在当前题下。点击切换浏览模式。';
    bar.insertBefore(toggle,bar.querySelector('div'));
    let enabled=true,drag;
    function mode(){
      toggle.textContent=enabled?'框选标记':'浏览原卷';
      toggle.setAttribute('aria-pressed',String(enabled));
      doc.body.classList.toggle('paper-ink-enabled',enabled);
    }
    mode();toggle.onclick=()=>{enabled=!enabled;mode();};
    for(const page of pages){
      page.onpointerdown=event=>{
        if(!enabled||event.button!==0||!event.isPrimary||event.target.closest('.paper-ink-pin'))return;
        event.preventDefault();page.setPointerCapture(event.pointerId);
        const node=doc.createElement('span');
        node.className='paper-ink-drag';page.append(node);
        drag={start:point(event,page),node,page,pointer:event.pointerId,options:view.options};
      };
      page.onpointermove=event=>{
        if(drag?.pointer===event.pointerId)place(drag.node,bounds(drag.start,point(event,page)));
      };
      page.onpointercancel=()=>{drag=null;clear();};
      page.onpointerup=event=>{
        if(drag?.pointer!==event.pointerId||drag.page!==page)return;
        const {start,node,options}=drag;
        drag=null;
        if(options!==view.options||!node.isConnected)return;
        const box=bounds(start,point(event,page));
        place(node,box);
        const rect=node.getBoundingClientRect();
        if(rect.width<5||rect.height<3){clear();return;}
        options.select({page:Number(page.dataset.page),box,quote:'原卷第 '+page.dataset.page+' 页',start:0},outer(frame,rect));
      };
    }
    return view;
  }
  function attach(frame,options){
    if(!frame)return;
    function ready(){
      if(!frame.isConnected)return;
      const doc=frame.contentDocument;
      if(!doc?.body||doc.URL==='about:blank')return;
      let view=views.get(doc);
      if(!view){view=install(frame,doc,options);views.set(doc,view);}
      const focus=view.options.qid!==options.qid||!view.drawn;
      view.options=options;view.drawn=true;
      doc.querySelector('.paper-ink-drag')?.remove();
      draw(view,focus);
    }
    frame.onload=ready;
    if(frame.contentDocument?.readyState==='complete')ready();
  }
  function clear(frame){
    const doc=frame?.contentDocument;
    doc?.querySelector('.paper-ink-drag')?.remove();
    doc?.getSelection()?.removeAllRanges();
  }
  root.PaperInk={attach,clear};
})(window);
