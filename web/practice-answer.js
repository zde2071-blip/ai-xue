/* Shared answer renderer for a live question and its immutable, annotated attempt. */
(function practiceAnswer(root){
  'use strict';
  const {R,active,button,payload,problem,run}=root.ExamRoom;
  const describe={highlight:'荧光',underline:'下划线',translate:'翻译',doubt:'存疑'};
  const current=()=>R.draft?.paper.questions[R.draft.index];
  const entry=()=>R.draft.review[current().id]||{note:'',starred:false};
  const doubtful=m=>m?.starred||m?.marks?.some(t=>t.kind==='doubt');
  const wordCount=value=>`${(value.match(/[a-zA-Z0-9]+(?:[-'][a-zA-Z0-9]+)*/g)||[]).length} 词 · ${value.replace(/\s/g,'').length} 字符`;
  let callbacks=null,selection=null;
  function field(q,value){
    const format=q.format||'text',essay=format==='essay',code=format==='code',table=format==='table',blank=q.type==='blank';
    const placeholder=blank?'输入答案…':({code:'在这里编写代码…',essay:'在这里写作…',math:'写下推导，可用 $…$ 和 $$…$$ 输入公式',diagram:'可输入说明，或添加手写图示。',table:'在表格中填写，或输入 Markdown 表格。'})[format]||'写下解题思路和答案…';
    return `<div class="response-field is-${esc(format)}${blank?' is-blank':''}">
      ${blank?'':`<div class="response-tools"><span>${code?esc(q.language||'代码'):essay?'作文':table?'表格':'我的作答'}</span>
      ${essay?`<small id="essay-count">${wordCount(value||'')}</small>`:''}
      ${q.template?button('template','填入框架','','text-button'):''}
      ${!code&&!essay&&!table?button('previewAnswer','预览排版','','text-button','aria-pressed="false"'):''}</div>`}
      <textarea name="response" aria-label="我的作答" rows="${blank?2:code||essay?13:7}" maxlength="12000" placeholder="${esc(placeholder)}"
        ${code?'autocorrect="off" autocapitalize="off" spellcheck="false" wrap="off"':''}>${esc(value??'')}</textarea>
      <div class="answer-preview markdown" hidden></div>
      ${table?`<div class="answer-grid"><div class="table-cells"></div><div>${button('addRow','加行','plus','text-button')}${button('addColumn','加列','plus','text-button')}${button('rawTable','编辑 Markdown','','text-button')}</div></div>`:''}
      </div>`;
  }
  function attachmentURL(a,q,photo){
    return '/api/practice/images/'+[R.data.exam_id,a.id,q.id,photo.id].map(encodeURIComponent).join('/');
  }
  function photos(a,q,edit=false){
    const files=a.review?.[q.id]?.images||[];
    if(!files.length&&!edit)return '';
    return `<div class="answer-images">${files.map((file,i)=>`<span>
       <button type="button" data-answer-photo="${esc(attachmentURL(a,q,file))}" aria-label="查看手写答案 ${i+1}"><img alt="手写答案 ${i+1}" src="${esc(attachmentURL(a,q,file))}"></button>
       ${edit?button('removeImage','移除图片','x','icon-button',`data-index="${i}" aria-label="移除第 ${i+1} 张图片"`):''}</span>`).join('')}
      ${edit&&files.length<4?button('image','','image-plus','text-button','aria-label="添加手写答案" title="添加手写答案"')+button('sketch','','pen-line','text-button','aria-label="手绘" title="手绘"'):''}
    </div>`;
  }
  function traces(m,edit=false){
    const saved=(m?.marks||[]).map((t,i)=>({t,i})).filter(({t})=>t.kind==='translate'||t.kind==='doubt');
    return saved.length?`<div class="reading-traces">${saved.map(({t,i})=>`<div class="trace-${t.kind}"><span>${icon(t.kind==='translate'?'languages':'circle-help')}${describe[t.kind]}</span>
      <p>${t.page&&!t.quote.startsWith('原卷第 ')?'第 '+t.page+' 页 · ':''}${esc(t.quote)}${t.text?`<small>${esc(t.text)}</small>`:''}</p>${edit?button('eraseTrace','移除','x','icon-button',`aria-label="移除标记" data-index="${i}"`):''}</div>`).join('')}</div>`:'';
  }
  function paint(container,m){
    if(!container)return;
    for(const el of $$('mark[data-trace]',container))el.replaceWith(...el.childNodes);
    for(const [index,trace] of (m?.marks||[]).entries()){
      const area=$$('[data-part]',container).find(el=>el.dataset.part===trace.area);
      if(!area)continue;
      const map=textMap(area);
      const start=locateMark(map.text,trace);
      if(start<0)continue;
      const end=start+trace.quote.length;
      for(const item of map.nodes.filter(n=>n.end>start&&n.start<end).reverse()){
        const range=item.node.ownerDocument.createRange();
        range.setStart(item.node,Math.max(0,start-item.start));
        range.setEnd(item.node,Math.min(item.node.length,end-item.start));
        const node=item.node.ownerDocument.createElement('mark');
        node.dataset.trace=index;node.className='ink-'+trace.kind;
        node.title=describe[trace.kind]+(trace.text?' · '+trace.text:'');
        range.surroundContents(node);
      }
    }
  }
  function hide(){
    if(selection?.area==='paper')root.PaperInk?.clear($('.paper-original iframe'));
    $('.question-selection')?.remove();selection=null;
  }
  function popup(rect,html){
    const bar=document.createElement('div');
    bar.className='question-selection';bar.innerHTML=html;
    $('.mock-question').append(bar);icons();
    const top=rect.top-bar.offsetHeight-9;
    bar.style.top=Math.max(7,Math.min(innerHeight-bar.offsetHeight-12,top<58?rect.bottom+8:top))+'px';
    bar.style.left=Math.min(innerWidth-bar.offsetWidth-10,Math.max(10,rect.left+rect.width/2-bar.offsetWidth/2))+'px';
    bar.onmousedown=e=>{if(e.target.closest('button'))e.preventDefault();};
  }
  function selectionMenu(){
    const sel=root.getSelection();
    if(!active()||!sel?.rangeCount||sel.isCollapsed)return;
    const range=sel.getRangeAt(0),parent=range.startContainer.parentElement?.closest('.mock-inner [data-part]');
    if(!parent||!parent.contains(range.endContainer))return;
    const map=textMap(parent),node=map.nodes.find(n=>n.node===range.startContainer);
    const quote=sel.toString().trim();
    if(!quote||quote.length>3000)return;
    const start=locateMark(map.text,{quote,start:node?node.start+range.startOffset:0});
    if(start===-1)return;
    hide();
    showTools({quote,area:parent.dataset.part,start},range.getBoundingClientRect());
  }
  function showTools(details,rect){
    selection={...details,qid:current().id};
    popup(rect,[['highlight','highlighter'],['underline','underline'],['translate','languages'],['doubt','circle-help']].map(([k,g])=>
      button('trace',describe[k],g,'quiet-action',`data-kind="${k}"`)).join(''));
  }
  function original(){
    const d=R.draft,frame=$('.paper-original iframe');
    if(!(d?.paper.sheet||current()?.source_material_id)||!frame)return;
    root.PaperInk?.attach(frame,{record:d,qid:current().id,paint,clear:hide,
      select:(details,rect)=>showTools({...details,area:'paper'},rect),
      remove:(index,rect)=>popup(rect,button('eraseTrace','移除标记','eraser','quiet-action',`data-index="${index}"`))});
  }
  function update(changes){
    const q=current();if(!q)return;
    R.draft.review[q.id]={...entry(),...changes};
    if(callbacks.change())return;
    paint($('.mock-inner'),entry());original();
    const list=$('#trace-list');if(list)list.innerHTML=traces(entry(),true);
    const images=$('#answer-photos');if(images)images.innerHTML=photos(R.draft,q,true);
    icons();
  }
  async function annotate(btn){
    const kind=btn.dataset.kind,sel=selection;
    if(!sel||sel.qid!==current()?.id)return;
    const d=R.draft;
    if(kind==='doubt'&&!btn.dataset.confirm){
      const bar=$('.question-selection');
      bar.innerHTML=`<input aria-label="疑问（选填）" maxlength="500" placeholder="哪里没看懂？可留空">${button('trace','圈选存疑','','primary','data-kind="doubt" data-confirm="1"')}`;
      bar.style.left=Math.min(parseFloat(bar.style.left),innerWidth-bar.offsetWidth-8)+'px';
      const input=$('input',bar);input.focus();
      input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('button',bar).click();}};
      return;
    }
    let text=$('.question-selection input')?.value||'';
    hide();root.getSelection()?.removeAllRanges();
    const location=sel.box?{page:sel.page,box:sel.box}:{};
    const fields={id:d.id,paper_version:d.paper_version,question_id:sel.qid,area:sel.area,quote:sel.quote,...location};
    const stillHere=()=>R.draft===d&&sel.qid===current()?.id;
    if(kind==='translate'){
      toast('正在翻译选中的原文…');
      let data=await api('/api/practice',payload('translate',fields));
      if(data.requires_image){
        if(!stillHere()||!confirm('没有读到文字。将框选的小块图片交给已连接的 AI 识别和翻译？'))return;
        data=await api('/api/practice',payload('translate',{...fields,allow_image:true}));
      }
      if(!stillHere()){toast('已切换题目，未添加译文。');return;}
      text=data.text;
      if(data.quote)sel.quote=data.quote;
      toast(text);
    }else if(sel.box&&kind==='doubt'){
      const data=await api('/api/practice',payload('paper_quote',fields));
      if(!stillHere()){toast('已切换题目，未添加标记。');return;}
      if(data.quote)sel.quote=data.quote;
    }
    const marks=(entry().marks||[]).slice();
    if(marks.length>=120)throw new Error('这道题已标记 120 处。');
    const at=marks.findIndex(t=>t.kind===kind&&t.area===sel.area&&t.start===sel.start&&t.quote===sel.quote&&
      t.page===sel.page&&String(t.box)===String(sel.box));
    const trace={area:sel.area,quote:sel.quote,start:sel.start,kind,text,...location};
    if(at>=0)marks[at]=trace;else marks.push(trace);
    update({marks});
  }
  function changeResponse(value){
    const input=$('textarea[name=response]');
    if(!input)return;
    if(value.length>12000)throw new Error('每题最多 12000 字。');
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function preview(btn){
    const input=$('textarea[name=response]'),preview=$('.answer-preview');
    input.hidden=!input.hidden;preview.hidden=!input.hidden;
    btn.textContent=input.hidden?'继续编辑':'预览排版';
    btn.setAttribute('aria-pressed',String(input.hidden));
    if(input.hidden){preview.innerHTML=md(input.value||'暂未作答');StudyMarkdown.mount(preview);}
    else input.focus();
  }
  function grid(add=''){
    const host=$('.table-cells');if(!host)return;
    const input=$('textarea[name=response]');
    const lines=input.value.trim().split('\n').filter(s=>s.trim()&&!/^\s*\|?\s*:?-{2,}:?(?:\s*\|\s*:?-{2,}:?)*\s*\|?\s*$/.test(s));
    const existing=add&&input.hidden&&!host.hidden?$$('tr',host).map(row=>$$('input',row).map(c=>c.value)):[];
    const rows=existing.length?existing:lines.length?lines.map(line=>line.trim().replace(/^\||\|$/g,'').split('|').map(cell=>cell.trim().replaceAll('&#124;','|'))):Array.from({length:3},()=>['','','']);
    let cols=Math.max(...rows.map(r=>r.length));
    if(cols>20||rows.length>60){
      input.hidden=false;host.hidden=true;
      const switcher=$('[data-room=rawTable]');if(switcher)switcher.textContent='切回表格';
      toast('表格较大，可继续编辑 Markdown。');return false;
    }
    input.hidden=true;host.hidden=false;
    const switcher=$('[data-room=rawTable]');if(switcher)switcher.textContent='编辑 Markdown';
    if(add==='row'&&rows.length<60)rows.push([]);
    if(add==='col'&&cols<20)cols++;
    host.innerHTML=`<table><tbody>${rows.map((row,i)=>`<tr>${Array.from({length:cols},(_,j)=>`<td><input aria-label="第 ${i+1} 行第 ${j+1} 列" value="${esc(row[j]||'')}" placeholder="${i===0?'列名':''}" maxlength="500"></td>`).join('')}</tr>`).join('')}</tbody></table>`;
    host.oninput=e=>{
      const data=$$('tr',host).map(row=>$$('input',row).map(c=>c.value.replaceAll('|','&#124;')));
      const nonempty=data.some(row=>row.some(s=>s.trim()));
      data.splice(1,0,Array(cols).fill('---'));
      const raw=nonempty?data.map(row=>'| '+row.join(' | ')+' |').join('\n'):'';
      if(raw.length>12000){toast('表格过长，请缩短后继续。');grid();return;}
      changeResponse(raw);
    };
  }
  async function upload(file){
    if(!file||!active())return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>6*1024*1024)throw new Error('请选择不超过 6 MB 的 PNG、JPEG 或 WebP 图片。');
    const d=R.draft,q=current(),panel=$('.mock-question');
    if(!await callbacks.flush()||d!==R.draft||q!==current())return;
    panel.inert=true;
    try{
      const attachment={filename:file.name||'手写答案.png',file:await readUpload(file)};
      if(!await callbacks.save('image',{id:d.id,paper_version:d.paper_version,question_id:q.id,attachment}))return;
      const saved=R.data.drafts.find(x=>x.id===d.id);
      if(!saved){root.ExamRoom.navigate('review',d.id);return;}
      d.review[q.id]=saved.review[q.id];
      $('#answer-photos').innerHTML=photos(d,q,true);icons();callbacks.refreshCard();
    }finally{panel.inert=false;}
  }
  function sketch(){
    modalContent('手绘答案',`<canvas class="handwriting" width="1440" height="850" aria-label="手写或绘图区域"></canvas>
      <div class="modal-actions"><button class="quiet-action" data-undo>${icon('undo-2')}撤销一笔</button><button class="outline-button" data-action="close-modal">取消</button><button class="primary" data-use>添加到本题</button></div>`);
    const node=$('.handwriting'),ctx=node.getContext('2d'),strokes=[];
    let pen=null;
    function draw(){
      ctx.fillStyle='white';ctx.fillRect(0,0,node.width,node.height);
      ctx.strokeStyle='#203448';ctx.lineWidth=3.4;ctx.lineCap='round';ctx.lineJoin='round';
      for(const points of strokes){
        ctx.beginPath();ctx.moveTo(...points[0]);
        for(const [x,y] of points)ctx.lineTo(x,y);
        ctx.stroke();
      }
    }
    function record(e){
      const r=node.getBoundingClientRect();
      strokes.at(-1).push([(e.clientX-r.left)*node.width/r.width,(e.clientY-r.top)*node.height/r.height]);draw();
    }
    draw();
    node.onpointerdown=e=>{pen=e.pointerId;node.setPointerCapture(pen);strokes.push([]);record(e);};
    node.onpointermove=e=>{if(e.pointerId===pen)record(e);};
    node.onpointerup=node.onpointercancel=()=>{pen=null;};
    $('[data-undo]',modal).onclick=()=>{strokes.pop();draw();};
    $('[data-use]',modal).onclick=()=>{
      if(!strokes.length)return;
      const d=R.draft,q=current();
      node.toBlob(blob=>{
        if(!blob||d!==R.draft||q!==current())return;
        modal.close();run(()=>upload(new File([blob],'手写答案.png',{type:'image/png'}))).catch(problem);
      });
    };
  }
  function mount(controls){
    callbacks=controls;hide();grid();
    const panel=$('.mock-question');if(!panel)return;
    panel.onscroll=hide;
    paint(panel,entry());original();
  }
  document.addEventListener('mousedown',e=>{if(!e.target.closest('.question-selection'))hide();});
  document.addEventListener('mouseup',e=>{if(active()&&e.target.closest('.mock-inner [data-part]'))selectionMenu();});
  document.addEventListener('click',e=>{
    const img=e.target.closest('[data-answer-photo]');
    if(img){modalContent('手写答案',`<img class="photo-full" alt="手写答案" src="${esc(img.dataset.answerPhoto)}">`);return;}
    if(!active())return;
    if(e.target.closest('.answer-option')&&root.getSelection()?.toString()){e.preventDefault();return;}
    const mark=e.target.closest('.mock-inner mark[data-trace]');
    if(!mark||selection)return;
    e.preventDefault();
    popup(mark.getBoundingClientRect(),button('eraseTrace','移除标记','eraser','quiet-action',`data-index="${mark.dataset.trace}"`));
  },true);
  document.addEventListener('keydown',e=>{
    if(!active())return;
    if(e.key==='Escape')hide();
    const input=e.target;
    if(e.key==='Tab'&&!e.shiftKey&&input.matches?.('.is-code textarea')){
      e.preventDefault();
      if(input.value.length-input.selectionEnd+input.selectionStart+4>12000)return;
      input.setRangeText('    ',input.selectionStart,input.selectionEnd,'end');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
  });
  document.addEventListener('input',e=>{if(e.target.name==='response'&&$('#essay-count'))$('#essay-count').textContent=wordCount(e.target.value);});
  document.addEventListener('paste',e=>{
    if(!active()||modal.open||!e.clipboardData?.files?.length)return;
    const file=e.clipboardData.files[0];if(!file.type.startsWith('image/'))return;
    e.preventDefault();run(()=>upload(file)).catch(problem);
  });
  root.ExamRoom.register('answers',{},{
    trace:annotate,
    eraseTrace:btn=>{hide();update({marks:entry().marks.filter((_,i)=>i!==Number(btn.dataset.index))});},
    image:()=>{
      const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp';
      const q=current();input.onchange=()=>{if(q===current())run(()=>upload(input.files[0])).catch(problem);};input.click();
    },
    removeImage:btn=>update({images:entry().images.filter((_,i)=>i!==Number(btn.dataset.index))}),
    sketch,previewAnswer:preview,
    template:()=>{if(!R.draft.answers[current().id]||confirm('用题目给出的框架替换当前输入？')){changeResponse(current().template);grid();}},
    addRow:()=>grid('row'),addColumn:()=>grid('col'),
    rawTable:btn=>{
      const input=$('textarea[name=response]'),host=$('.table-cells');
      if(input.hidden){input.hidden=false;host.hidden=true;btn.textContent='切回表格';input.focus();}
      else if(grid()!==false)btn.textContent='编辑 Markdown';
    }
  });
  root.PracticeAnswer={field,photos,traces,paint,mount,doubtful};
})(window);
