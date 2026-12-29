/* One evidence source at a time. Preserve the original excerpt and let the student choose the fields. */
(function examEvidence(root){
  'use strict';
  const desk=root.StudyDesktop;
  const labels=root.ExamCalendar.fields;
  const canExtract=()=>S.settings.connected&&!root.ExamRoom?.active();
  function collect(exam,notice){
    const etag=desk.data.data.etag;
    modalContent('从通知或手册补充信息',`<form data-desktop-form id="exam-evidence-form">
      <p class="modal-description">${esc(desk.pathLabel(exam))} · 确认后才会更新这场考试。</p>
      <label class="field"><span>粘贴老师的邮件或通知</span><textarea name="text" rows="6" maxlength="90000" placeholder="考试范围、题型、时长、复习建议……">${esc(notice?.body||notice?.summary||'')}</textarea></label>
      <label class="field"><span>或选择课程手册</span><input type="file" name="attachment" accept=".pdf,.docx,.pptx,.txt,.md"></label>
      ${canExtract()?`<label class="remember-school"><input type="checkbox" name="ai" checked>使用 ${esc(S.settings.model)} 提取（日程、考试范围、题型、要求等）</label>
      <p class="school-caption">勾选后将文字交给所选 AI 提取并附原文依据；取消勾选则仅在本机规则识别。</p>`:
      '<p class="school-caption">仅在本机识别（连接 AI 后可自动理解自然语言通知与手册）。</p>'}
      <div role="alert" class="error-message"></div>
      <div class="modal-actions"><button type="button" class="outline-button" data-action="close-modal">取消</button><button class="primary">预览</button></div>
    </form>`);
    const form=$('#exam-evidence-form');
    const button=$('button.primary',form),error=$('[role=alert]',form);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(button.disabled)return;
      button.disabled=true;error.textContent='';button.textContent='正在读取…';
      try{
        const content=form.elements.text.value.trim(),file=form.elements.attachment.files[0];
        if(!content&&!file)throw Error('请粘贴一段文字或选择文件。');
        if(content&&file)throw Error('每次请只提供一个来源。');
        if(file?.size>15*1024*1024)throw Error('请提供不超过 15 MB 的文件。');
        const payload=file?{attachment:{filename:file.name,file:await readUpload(file)}}:{text:content};
        const noticeText=String(notice?.body||notice?.summary||'').trim();
        const fromPost=Boolean(notice&&noticeText&&content===noticeText);
        const data=await api('/api/exams/evidence',{...payload,exam_id:exam.id,notice_id:fromPost?notice.id:undefined,
          use_ai:!!(canExtract()&&form.elements.ai?.checked)});
        if(!form.isConnected||!modal.open)return;
        choose(exam,etag,data.entries,data.filename||(fromPost?notice.title.slice(0,180):'老师通知'),form);
      }catch(e){error.textContent=e.message;}
      finally{button.disabled=false;button.textContent='预览';}
    };
  }
  function choose(exam,etag,entries,source,original){
    const first=Math.max(0,entries.findIndex(row=>row.matches_exam));
    const form=document.createElement('form');
    form.setAttribute('data-desktop-form','');
    form.id='exam-evidence-choices';
    if(original){
      original.hidden=true;
      original.after(form);
    }else{
      modalContent('AI 提取考试信息','');
      $('.modal-body',modal).append(form);
    }
    form.innerHTML=`<p class="modal-description">${esc(source)}</p>
      <label class="field"><span>选择与「${esc(exam.title)}」对应的考核</span>
      <select name="entry">${entries.map((r,i)=>`<option value="${i}" ${i===first?'selected':''}>${esc([r.title,r.fields.date||r.fields.timing,r.fields.weight].filter(Boolean).join(' · '))}</option>`).join('')}</select></label>
      <p id="entry-warning" class="school-help" hidden>未确认属于本场考试，请核对原文后手动勾选。</p>
      <div id="evidence-list"></div>
      <div role="alert" class="error-message"></div>
      <div class="modal-actions"><button class="outline-button" type="button">${original?'返回':'取消'}</button><button class="primary">确认更新</button></div>`;
    const selected=()=>entries[Number(form.elements.entry.value)];
    const button=$('button.primary',form);
    const draw=()=>{
      const row=selected(), values=Object.entries(row.fields).filter(([key,v])=>exam[key]!==v);
      $('#entry-warning').hidden=!!row.matches_exam;
      $('#evidence-list').innerHTML=values.map(([key,value])=>`<label class="school-change">
        <input type="checkbox" name="field" value="${esc(key)}" ${row.matches_exam&&!exam[key]&&!exam.manual?.includes(key)?'checked':''}>
        <span class="change-description"><strong>${esc(labels[key])}</strong>${exam[key]?`<del>${esc(exam[key])}</del>`:''}<span>${esc(value)}</span></span></label>`).join('')+
        (values.length?'':'<p class="school-help">与当前考试一致。</p>')+
        `<details class="guide-quote"><summary>核对原文</summary><p>${esc(row.evidence)}</p></details>`;
      const update=()=>{button.disabled=!form.querySelector('[name=field]:checked');};
      $('#evidence-list').onchange=update;update();
      $('.error-message',form).textContent='';
    };
    form.elements.entry.onchange=draw;draw();
    $('button[type=button]',form).onclick=()=>{
      if(original){form.remove();original.hidden=false;}
      else root.ExamCalendar.details(exam);
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if(button.disabled)return;
      const row=selected(),keys=new FormData(form).getAll('field'),error=$('[role=alert]',form);
      if(!keys.length){error.textContent='请勾选要更新的信息。';return;}
      button.disabled=true;modal.dataset.working='1';
      try{
        const fields=Object.fromEntries(keys.map(key=>[key,row.fields[key]]));
        const result=await api('/api/exams',{id:exam.id,etag,fields,reference:{source,evidence:row.evidence}});
        desk.data.data=result;
        if(fields.date&&fields.date!==exam.date){
          desk.data.calendarWindow=null;desk.data.anchor=fields.date;desk.data.month=fields.date.slice(0,7);
        }
        modal.close();render();toast('考试信息与原文已保存。');
      }catch(e){error.textContent=e.message;}
      finally{button.disabled=false;delete modal.dataset.working;}
    };
  }
  async function extractFromSources(exam,button){
    if(!canExtract()){toast('请先在设置中连接 AI 服务。');return;}
    if(button?.disabled)return;
    const etag=desk.data.data.etag, label=button?.innerHTML;
    if(button){button.disabled=true;button.textContent='AI 提取中…';}
    try{
      const data=await api('/api/exams/evidence',{exam_id:exam.id,from_exam_sources:true,use_ai:true});
      choose(exam,etag,data.entries,data.filename||'本课程通知与手册',null);
    }catch(e){toast(e.message);}
    finally{if(button&&button.isConnected){button.disabled=false;button.innerHTML=label;icons();}}
  }
  root.ExamEvidence={collect,extractFromSources};
})(window);
