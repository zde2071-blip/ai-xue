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
      <label class="field"><span>粘贴老师的邮件或通知</span><textarea name="text" rows="6" maxlength="90000" placeholder="考试范围、题型、时长、复习建议……">${esc(notice?.body||'')}</textarea></label>
      <label class="field"><span>或选择课程手册</span><input type="file" name="attachment" accept=".pdf,.docx,.pptx,.txt,.md"></label>
      ${canExtract()?`<label class="remember-school"><input type="checkbox" name="ai">同时让 ${esc(S.settings.model)} 从原文摘录备考要求</label>
      <p class="school-caption">默认只在本机识别。勾选 AI 后，这份材料的文字会交给所选服务处理。</p>`:
      '<p class="school-caption">仅在本机识别。</p>'}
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
        const fromPost=notice&&content===notice.body.trim();
        const data=await api('/api/exams/evidence',{...payload,exam_id:exam.id,notice_id:fromPost?notice.id:undefined,
          use_ai:!!(canExtract()&&form.elements.ai?.checked)});
        if(!form.isConnected||!modal.open)return;
        choose(exam,etag,data.entries,data.filename||(fromPost?notice.title.slice(0,180):'老师通知'),form);
      }catch(e){error.textContent=e.message;}
      finally{button.disabled=false;button.textContent='预览';}
    };
  }
  function choose(exam,etag,entries,source,original){
    const first=entries.findIndex(row=>row.matches_exam);
    original.hidden=true;
    const form=document.createElement('form');
    form.setAttribute('data-desktop-form','');
    form.id='exam-evidence-choices';
    original.after(form);
    form.innerHTML=`<p class="modal-description">${esc(source)}</p>
      <label class="field"><span>选择与「${esc(exam.title)}」对应的考核</span>
      <select name="entry">${entries.map((r,i)=>`<option value="${i}" ${i===first?'selected':''}>${esc([r.title,r.fields.date||r.fields.timing,r.fields.weight].filter(Boolean).join(' · '))}</option>`).join('')}</select></label>
      <p id="entry-warning" class="school-help" hidden>未确认属于本场考试，请核对原文后手动勾选。</p>
      <div id="evidence-list"></div>
      <div role="alert" class="error-message"></div>
      <div class="modal-actions"><button class="outline-button" type="button">返回</button><button class="primary">确认更新</button></div>`;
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
    $('button[type=button]',form).onclick=()=>{form.remove();original.hidden=false;};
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
  root.ExamEvidence={collect};
})(window);
