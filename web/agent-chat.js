(function agentChat(root){
  'use strict';
  // Transport chunks can split both the SSE boundary and a UTF-8 character.
  async function readEvents(stream,consume){
    const reader=stream.getReader(),decoder=new TextDecoder();
    let buffer='';
    try{
      for(;;){
        const {value,done}=await reader.read();
        buffer+=decoder.decode(value,{stream:!done});
        const frames=buffer.split(/\r?\n\r?\n/);buffer=frames.pop();
        for(const frame of frames){
          let name='message',lines=[];
          for(const line of frame.split(/\r?\n/)){
            if(line.startsWith('event:'))name=line.slice(6).trim();
            if(line.startsWith('data:'))lines.push(line.slice(5).trimStart());
          }
          if(!lines.length)continue;
          const payload=JSON.parse(lines.join('\n'));
          if(name==='error'){
            const error=new Error(payload.error||'本次回答未完成。');error.status=payload.status;throw error;
          }
          if(name==='done')return payload;
          consume(name,payload);
        }
        if(done)throw new Error('回答连接中断。请重新打开本节，确认是否已保存。');
      }
    }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={readEvents};return;}
  const blank=()=>({files:[],pages:'',editing:false});
  let groups=[blank(),blank()];
  // Unsent study questions stay in memory, scoped to one exam and lecture.
  // File objects are only read when the student explicitly sends the question.
  const drafts=new Map();
  const draftKey=id=>[S.user?.id,root.StudyDesktop.data.examId,id].join('/');
  function parkQuestion(id){
    if(!id||id==='importing')return;
    const prompt=groups[0],key=draftKey(id);
    if(!S.studyDraft&&!S.studyQuote&&!prompt.files.length&&!prompt.pages)drafts.delete(key);
    else drafts.set(key,{prompt,text:S.studyDraft,quote:S.studyQuote,block:S.studyQuoteBlock});
    S.studyDraft='';S.studyQuote='';S.studyQuoteBlock='';
  }
  function resumeQuestion(id){
    const key=draftKey(id),saved=drafts.get(key);
    if(!saved)return;
    drafts.delete(key);
    groups[0]=saved.prompt;
    S.studyDraft=saved.text;S.studyQuote=saved.quote;S.studyQuoteBlock=saved.block;
  }
  const accept='.pdf,.pptx,.docx,.txt,.md,.png,.jpg,.jpeg,.gif,.webp';
  const which=form=>Number(form.id==='thread-form');
  function mount(){
    for(const form of document.querySelectorAll('#main-question,#thread-form')){
      if(form.querySelector('.agent-attach'))continue;
      const item=groups[which(form)],area=$('textarea',form);
      const paged=/\.(pptx|pdf)$/i.test(S.course?.source_name||'');
      const tool=(action,glyph,title)=>`<button type="button" class="agent-attach icon-button" data-agent="${action}" aria-label="${title}" ${area.disabled?'disabled':''}>${icon(glyph)}</button>`;
      form.insertAdjacentHTML('afterbegin',`<div class="agent-files"></div>
        <input type="file" class="agent-picker" hidden multiple accept="${accept}">
        ${tool('file','paperclip','添加附件，可拖入文件')}${paged?tool('page','book-open','引用原课件页码'):''}`);
      const fit=()=>{area.style.height='auto';area.style.height=Math.min(143,Math.max(31,area.scrollHeight))+'px';};
      area.addEventListener('input',fit);fit();showFiles(form,item);
    }
  }
  function showFiles(form,item){
    const container=$('.agent-files',form),disabled=$('textarea',form).disabled?'disabled':'';
    const chip=(idx,text)=>`<button type="button" data-agent="remove" data-index="${idx}" ${disabled} aria-label="移除 ${esc(text)}"><span>${esc(text)}</span>${icon('x')}</button>`;
    container.innerHTML=item.files.map((f,i)=>chip(i,f.name)).join('')+
      (item.editing?`<label>原课件第 <input class="agent-pages" maxlength="120" placeholder="1-3, 5" aria-label="引用页码" value="${esc(item.pages)}" ${disabled}> 页</label>
        <button type="button" data-agent="remove" data-index="-1" ${disabled} aria-label="清除页码">${icon('x')}</button>`:'');
    container.hidden=!container.childElementCount;icons();
  }
  function add(form,files){
    const item=groups[which(form)];
    if($('textarea',form).disabled)return;
    const next=item.files.concat([...files]);
    if(next.length>4||next.reduce((n,f)=>n+f.size,0)>12*1024*1024)return toast('最多 4 个附件，合计不超过 12 MB。');
    if(next.some(f=>!f.size||!accept.split(',').some(ext=>f.name.toLowerCase().endsWith(ext))))return toast('请选择非空的 PDF、PPTX、DOCX、图片、Markdown 或 TXT 文件。');
    item.files=next;showFiles(form,item);$('textarea',form).focus();
  }
  function output(drawer,lesson){
    const scroll=$(drawer?'.drawer-content':'.content-scroll');
    if(!scroll)return ()=>{};
    let response=$(drawer?'.loading-answer':'.study-waiting');
    if(lesson||!response){
      response=document.createElement('div');
      const parent=drawer?scroll:$('.study-conversation');
      if(!parent)return ()=>{};
      parent.append(response);
    }
    let text='',frameId;
    return (event,data)=>{
      if(event==='agent')response.dataset.transport=data.transport;
      if(event!=='delta'||!data.text)return;
      text+=data.text;
      if(frameId)return;
      frameId=requestAnimationFrame(()=>{
        frameId=0;
        if(!response.isConnected)return;
        const follow=!response.classList.contains('stream-output')||scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop<80;
        response.className='stream-output';response.textContent=text;
        $('.desk-busy')?.setAttribute('hidden','');
        if(follow)scroll.scrollTop=scroll.scrollHeight;
      });
    };
  }
  async function request(action,data,drawer=false){
    const idx=Number(drawer),item=groups[idx],lesson=action==='lesson',payload={...data};
    const exam=root.StudyDesktop?.current?.();
    if(exam)payload.exam_id=exam.id;
    if(!lesson){
      if(item.pages.trim())payload.pages=item.pages.trim();
      if(item.files.length)payload.attachments=await Promise.all(item.files.map(async file=>({filename:file.name,file:await readUpload(file)})));
    }
    let res;
    try{
      res=await fetch(courseUrl(action+'/stream'),{method:'POST',headers:{'X-Study-App':'1','Content-Type':'application/json','Accept':'text/event-stream'},body:JSON.stringify(payload)});
    }catch{throw new Error('无法连接本地学习服务，请稍后再试。');}
    if(!res.ok)throw new Error((await res.json().catch(()=>null))?.error||'无法开始回答。');
    const result=await readEvents(res.body,output(drawer,lesson));
    if(!lesson)groups[idx]=blank();
    return result;
  }
  document.addEventListener('click',e=>{
    const btn=e.target.closest('[data-agent]');if(!btn)return;
    const form=btn.closest('form'),item=groups[which(form)];
    if(btn.dataset.agent==='file')$('.agent-picker',form).click();
    if(btn.dataset.agent==='page'){
      if(!item.pages){
        try{item.pages=$('.learning-source iframe')?.contentDocument?.querySelector('#page-number')?.value||'';}catch{}
      }
      item.editing=true;showFiles(form,item);$('.agent-pages',form).select();
    }
    if(btn.dataset.agent==='remove'){
      const i=Number(btn.dataset.index);
      if(i<0){item.pages='';item.editing=false;}else item.files.splice(i,1);
      showFiles(form,item);
    }
  });
  document.addEventListener('change',e=>{
    if(!e.target.matches('.agent-picker'))return;
    add(e.target.form,e.target.files);e.target.value='';
  });
  document.addEventListener('input',e=>{
    if(e.target.matches('.agent-pages'))groups[which(e.target.form)].pages=e.target.value;
  });
  document.addEventListener('keydown',e=>{
    if(e.target.matches('.agent-pages')&&e.key==='Enter'){e.preventDefault();$('textarea',e.target.form).focus();}
  });
  for(const type of ['dragover','dragleave','drop'])document.addEventListener(type,e=>{
    const host=e.target.closest('.discussion-drawer,.view-learn>.main,.view-overview>.main');
    const form=host?.querySelector('.composer');if(!form||!Array.from(e.dataTransfer.types).includes('Files'))return;
    e.preventDefault();form.classList.toggle('is-dragging',type==='dragover');
    if(type==='drop')add(form,e.dataTransfer.files);
  });
  root.AgentChat={mount,request,parkQuestion,resumeQuestion,clearQuestions:()=>drafts.clear(),
    reset:()=>{groups=[blank(),blank()];},clearThread:()=>{groups[1]=blank();}};
})(typeof window==='undefined'?null:window);
