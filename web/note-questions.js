/* Reading cues live beside the document so selection offsets and Markdown stay intact. */
(function(root){
  'use strict';
  const clean=s=>s.normalize('NFKC').replace(/[\x60*#~_$\s]/g,'').toLowerCase();
  const headings='h1,h2,h3,h4,h5,h6';
  function locate(nodes,mark){
    const text=clean(mark.anchor);
    const local=mark.block_id?nodes.filter(n=>n.block===mark.block_id):nodes;
    const candidates=local.length?local:nodes;
    const match=candidates.find(n=>n.text===text)
      ||candidates.find(n=>n.heading&&text.length>1&&n.text.includes(text))
      ||candidates.find(n=>text.length>1&&n.text.includes(text));
    // Respect a retained course block after editing. Never attach a lost quote to
    // a different paragraph. Unlocated review questions stay on the note title.
    return match?.el||(mark.block_id&&local.length?local[0].el:null)
      ||(mark.attempt_id&&mark.source_id===mark.note_id?nodes[0]?.el:null);
  }
  let reset;
  function mount(body,note,{source,open,edit,dismiss}){
    reset?.();
    if(!body||!note?.marks?.length)return;
    const nodes=[...body.querySelectorAll(headings+',p,li,tr,pre')].map(el=>({
      el,text:clean(el.textContent),heading:el.matches(headings),block:el.closest('[data-block]')?.dataset.block
    }));
    const groups=new Map();
    for(const mark of note.marks){
      const el=locate(nodes,{...mark,note_id:note.id});
      if(!el)continue;
      if(!groups.has(el))groups.set(el,[]);
      groups.get(el).push(mark);
    }
    if(!groups.size)return;
    const layer=document.createElement('div');
    layer.className='note-questions';
    body.after(layer);
    const panel=document.createElement('section');
    panel.className='note-question-card';
    panel.setAttribute('role','dialog');
    panel.setAttribute('aria-label','易错点');
    panel.hidden=true;panel.tabIndex=-1;
    layer.append(panel);
    let active;
    function close(restore=false){
      if(!active)return;
      panel.hidden=true;
      active.setAttribute('aria-expanded','false');
      if(restore)active.focus({preventScroll:true});
      active=null;
    }
    function position(){
      if(!active)return;
      const {top,bottom,right}=active.getBoundingClientRect();
      const {width,height}=panel.getBoundingClientRect();
      const y=bottom+5+height>innerHeight-10?top-height-5:bottom+5;
      panel.style.left=Math.max(8,Math.min(innerWidth-width-8,right-width))+'px';
      panel.style.top=Math.max(8,Math.min(innerHeight-height-8,y))+'px';
    }
    function show(button,marks){
      if(active===button){close(true);return;}
      close();active=button;
      button.setAttribute('aria-expanded','true');
      panel.innerHTML=marks.map((m,i)=>'<div class="note-question-item">'+
        '<p>'+esc(m.reason)+'</p><div class="question-actions">'+
        (m.attempt_id?'<button type="button" data-open="'+i+'">'+esc(source(m))+'</button>':'')+
        '<button type="button" data-edit="'+i+'">更正</button>'+
        '<button type="button" data-dismiss="'+i+'">消除标记</button></div></div>').join('');
      panel.hidden=false;
      panel.scrollTop=0;
      position();
      panel.focus({preventScroll:true});
      panel.onclick=async e=>{
        const target=e.target.closest('button');
        if(!target)return;
        const d=target.dataset;
        try{
          if(d.open!=null){close(true);await open(marks[d.open]);}
          else if(d.edit!=null){close(true);edit(marks[d.edit]);}
          else if(d.dismiss!=null){target.disabled=true;await dismiss(marks[d.dismiss]);}
        }catch(error){target.disabled=false;toast(error.message);}
      };
    }
    const items=[];
    for(const [el,marks] of groups){
      const button=document.createElement('button');
      button.type='button';button.className='note-question';
      button.setAttribute('aria-label','查看易错点 · '+marks[0].anchor);
      button.setAttribute('aria-haspopup','dialog');
      button.setAttribute('aria-expanded','false');
      button.onclick=()=>show(button,marks);
      layer.append(button);
      items.push({el,button});
    }
    function layout(){
      if(!body.isConnected){dispose();return;}
      const outer=layer.getBoundingClientRect(),right=body.getBoundingClientRect().right;
      const center=Math.min(outer.width-12,right-outer.left+21);
      for(const {el,button} of items){
        const style=getComputedStyle(el);
        const top=el.getBoundingClientRect().top+parseFloat(style.paddingTop)+(parseFloat(style.lineHeight)||24)/2;
        button.style.left=(center-12)+'px';
        button.style.top=(top-outer.top-12)+'px';
      }
      // The original discussion button also sits in this margin.
      for(const badge of body.querySelectorAll('.annotation-badge')){
        badge.style.transform='';
        const rect=badge.getBoundingClientRect();
        const overlap=items.some(({button})=>{
          const r=button.getBoundingClientRect();
          return r.bottom>rect.top&&r.top<rect.bottom;
        });
        if(overlap)badge.style.transform='translateY(-32px)';
      }
      position();
    }
    const observer=new ResizeObserver(layout);
    observer.observe(body);
    const events=new AbortController();
    const capture={capture:true,signal:events.signal};
    document.addEventListener('pointerdown',e=>{if(!layer.contains(e.target))close();},capture);
    document.addEventListener('focusin',e=>{if(!layer.contains(e.target))close();},capture);
    document.addEventListener('keydown',e=>{
      if(active&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);}
    },capture);
    document.addEventListener('scroll',e=>{if(active&&!panel.contains(e.target))close();},capture);
    root.addEventListener('resize',position,{signal:events.signal});
    function dispose(){
      observer.disconnect();events.abort();layer.remove();
      for(const badge of body.querySelectorAll('.annotation-badge'))badge.style.transform='';
      if(reset===dispose)reset=null;
    }
    reset=dispose;
    layout();
  }
  root.NoteQuestions={mount};
})(window);
