/* One editor per assessment. Its appointments only own time and place. */
(function(root){
  'use strict';
  const sizes={course:80,title:150,weight:80,seat:50,scope:6000,requirements:4000,
    question_types:2000,instructions:6000,scoring:3000,practice_target:300,timing:300,
    module_title:200,location:200,submission:500,period_days:4,release_note:200,
    online_url:2000,component:150,component_weight:80,component_rule:3000,label:150};
  function input(row,name,placeholder='',type='text',label='',required=false){
    const props=`name="${name}" placeholder="${esc(placeholder)}" ${required?'required':''} maxlength="${sizes[name]||100}"`;
    const ctrl=type==='textarea'?`<textarea ${props} rows="2">${esc(row[name])}</textarea>`:
      `<input ${props} type="${type}" value="${esc(row[name])}">`;
    return `<label class="field"><span>${esc(label||root.ExamCalendar.fields[name])}</span>${ctrl}</label>`;
  }
  function choice(name,value,options){
    return `<label class="field"><span>${root.ExamCalendar.fields[name]}</span><select name="${name}">
      ${options.map(([v,k])=>`<option value="${esc(v)}" ${value===v?'selected':''}>${esc(k)}</option>`).join('')}
    </select></label>`;
  }
  function appointment(row,open){
    const field=(...args)=>input(row,...args);
    const type=row.time_type==='deadline'||(!row.time_type&&row.due_time)?'deadline':'fixed';
    return `<details data-appointment ${open?'open':''}>
      <summary>${icon('chevron-right')}<strong></strong><time></time></summary>
      <div class="slot-name">${field('label','如 提交选题')}<button type="button" data-remove-slot class="quiet-action">移除</button></div>
      <div class="form-grid two">
        ${choice('time_type',type,[['fixed','固定时段'],['deadline','截止提交']])}
        ${field('duration','如 120 分钟')}
      </div>
      <div data-schedule-fields="fixed">
        <div class="form-grid two">${field('start','','time','开始时间')}${field('end','','time','结束时间')}</div>
        ${row.date_end?field('date_end','','date'):''}
      </div>
      <div data-schedule-fields="deadline">
        <div class="form-grid two">${field('release_date','','date')}${field('release_time','','time')}</div>
        <div class="form-grid place">${field('release_note','如 开课即发布')}${field('period_days','','number')}</div>
      </div>
      <div class="form-grid two">${field('date','','date')}
        <div data-schedule-fields="fixed">${field('admission','','time','入场时间')}</div>
        <div data-schedule-fields="deadline">${field('due_time','','time')}</div>
      </div>
      ${field('timing','如第 7 周，日期待公布')}
      <div class="form-grid place">${field('location','校区与教室','text','线下地点')}${field('seat','选填')}</div>
      <div class="form-grid two">${field('submission','如 Learning Mall','text','平台或提交方式')}${field('online_url','https://…','url')}</div>
    </details>`;
  }
  function scheduleEditor(form,record,slotKey){
    const container=form.querySelector('[data-appointments]');
    const originals=new Map(),removed=[];
    const list=()=>[...container.querySelectorAll('[data-appointment]')];
    function refresh(){
      const slots=list();
      for(const [i,slot] of slots.entries()){
        const field=name=>slot.querySelector(`[name="${name}"]`);
        const single=slots.length===1;
        slot.querySelector('.slot-name').hidden=single&&!field('label').value;
        slot.querySelector('[data-remove-slot]').hidden=single;
        field('label').required=!single;
        slot.querySelector('summary').hidden=single;
        if(single)slot.open=true;
        slot.querySelector('strong').textContent=field('label').value||'第 '+(i+1)+' 次安排';
        slot.querySelector('time').textContent=field('date').value;
        const type=field('time_type').value;
        for(const area of slot.querySelectorAll('[data-schedule-fields]')){
          area.hidden=area.dataset.scheduleFields!==type;
          for(const el of area.querySelectorAll('input'))el.disabled=area.hidden;
        }
        field('date').closest('label').querySelector('span').textContent=type==='deadline'?'截止日期':'安排日期';
        field('duration').closest('label').querySelector('span').textContent=type==='deadline'?'作答限时':'时长';
      }
    }
    function insert(row,open){
      container.insertAdjacentHTML('beforeend',appointment(row,open));
      const slot=container.lastElementChild;
      originals.set(slot,row);
      slot.addEventListener('input',refresh);
      slot.addEventListener('change',refresh);
      slot.querySelector('[data-remove-slot]').onclick=()=>{
        if(list().length===1)return;
        if(!confirm('从此任务移除这次安排？保存后生效。'))return;
        if(row.key)removed.push(row.key);
        else if(row===record&&record.id)removed.push('main');
        slot.remove();
        refresh();
        if(!list().some(item=>item.open))list()[0].open=true;
      };
    }
    if(record.arrangements?.length){
      for(const slot of record.arrangements)insert(slot,slot.key===(slotKey||record.arrangements[0].key));
    }else insert(record,true);
    refresh();
    form.querySelector('[data-add-slot]').onclick=()=>{
      insert({time_type:'deadline'},true);refresh();icons();
      const empty=list().find(s=>!s.querySelector('[name=label]').value);
      empty.open=true;empty.querySelector('[name=label]').focus();
    };
    return payload=>{
      const items=list().map(slot=>{
        const source=originals.get(slot),fields={};
        const type=slot.querySelector('[name=time_type]');
        const switched=type.value!==(source.time_type==='deadline'||(!source.time_type&&source.due_time)?'deadline':'fixed');
        for(const el of slot.querySelectorAll('input,select')){
          if(el.name==='label')continue;
          // Preserve legacy incomplete values when only editing a different field.
          if(el.disabled){
            if(source[el.name]&&switched)fields[el.name]='';
          }else if(el.value!==(source[el.name]||''))fields[el.name]=el.value;
        }
        const label=slot.querySelector('[name=label]').value;
        if((!source.time_type||source.time_type==='unknown')&&type.value==='fixed'&&
            !switched&&!fields.start&&!fields.end&&!fields.admission&&!fields.date)delete fields.time_type;
        if(!source.key&&source!==record)fields.time_type=type.value;
        return {key:source.key||'',label,fields};
      });
      if(!record.arrangements?.length&&!removed.length&&items.length===1)Object.assign(payload.fields,items[0].fields);
      else Object.assign(payload,{arrangements:items,removed_arrangements:removed});
    };
  }


  function edit(exam,selected='',onSaved=null,slotKey,expanded=false){
    const record=exam||{date:selected,title:'期末'};
    const full=!!exam||expanded;
    const category=root.ExamCalendar.category(record);
    const field=(...args)=>input(record,...args);
    const types=[...new Set(['考试','作业','报告','项目','其他',category])].map(v=>[v,v]);
    const isResit=root.ExamPreparation.isResit(record);
    modalContent(exam?'编辑考试':'添加考试',`<form id="exam-form" data-desktop-form ${full?'':'data-new'}>
      <div class="exam-form-fields">
        <div>
          <div class="form-grid two">${field('course','如 ADS102','text','',true)}${field('title','如 期末','text','考核名称',true)}</div>
          ${full?`<div class="form-grid two">
            ${choice('assessment_type',category,types)}
            ${choice('attempt',isResit?'resit':'normal',[['normal','正常考核'],['resit','补考']])}
          </div>
          <div data-appointments></div>
          <button type="button" class="quiet-action" data-add-slot>${icon('plus')}为同一任务添加安排</button>`:
          `${field('date','','date','考试日期（选填）')}
          <button type="button" class="quiet-action" data-expand-editor>${icon('plus')}补充时间、地点和要求</button>`}
        </div>
        ${full?`<div>
          <div class="form-grid place">${field('question_types','如 15 道选择题 + 1 篇作文')}${field('weight','如 60%','text','本次占比')}</div>
          ${field('scope','填写具体章节、主题或任务内容','textarea')}
          ${field('requirements','','textarea')}
          <div data-marking>${field('scoring','各部分分数与评分标准','textarea')}</div>
          <details ${record.component||record.component_weight||record.component_rule?'open':''}>
            <summary>${icon('chevron-right')}同一项目下的多次作业或测验</summary>
            <div class="form-grid place">${field('component','如 每周测验')}${field('component_weight','如 20%')}</div>
            ${field('component_rule','如 8 次测验取最高 6 次','textarea')}
          </details>
          <details><summary>${icon('chevron-right')}其他信息</summary>
            <div data-previous-marking></div>
            ${field('instructions','','textarea','原有补充说明')}
            ${field('practice_target','题数、题型数量或整套')}
            ${field('module_title','选填')}
          </details>
        </div>`:''}
      </div>
      <div class="error-message" role="alert"></div>
      <div class="modal-actions"><button type="button" class="outline-button" data-action="close-modal">取消</button>
      <button class="primary" type="submit">${exam?'保存修改':'添加考试'}</button></div></form>`);
    const D=root.StudyDesktop.data,etag=D.data.etag,form=$('#exam-form');
    let writeSchedule;
    if(full){
      writeSchedule=scheduleEditor(form,record,slotKey);
      const updateLabels=()=>{
        const type=form.elements.assessment_type.value;
        const {names}=root.ExamCalendar.contentLabels(type);
        for(const key of ['question_types','scope','requirements','scoring']){
          form.elements[key].closest('label').querySelector('span').textContent=names[key]||root.ExamCalendar.fields[key];
        }
        const target=form.querySelector(type==='考试'?'[data-previous-marking]':'[data-marking]');
        target.append(form.elements.scoring.closest('label'));
        form.elements.question_types.placeholder=type==='考试'?'如 15 道选择题 + 1 篇作文':'如 小组展示';
      };
      form.elements.assessment_type.addEventListener('change',updateLabels);updateLabels();icons();
      form.addEventListener('invalid',event=>{
        const section=event.target.closest('details');if(section)section.open=true;
      },true);
      if(!exam)root.ExamCalendar.examHeader();
    }else{
      form.querySelector('[data-expand-editor]').onclick=()=>{
        const {course,title,date}=form.elements;
        edit(null,date.value,null,null,true);
        $('#exam-form').elements.course.value=course.value;
        $('#exam-form').elements.title.value=title.value;
        $('#exam-form').elements.assessment_type.value=root.ExamCalendar.category({title:title.value});
        $('#exam-form').elements.assessment_type.dispatchEvent(new Event('change'));
      };
    }
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const submit=$('button[type="submit"]',form);
      if(submit.disabled)return;
      submit.disabled=true;
      try{
        const fields={};
        for(const el of form.querySelectorAll('input,textarea,select')){
          if(!el.closest('[data-appointment]')&&(!exam||el.value!==(record[el.name]||'')))fields[el.name]=el.value;
        }
        if(exam&&!record.attempt&&fields.attempt===(isResit?'resit':'normal')&&
            isResit===root.ExamPreparation.isResit({title:fields.title||record.title}))delete fields.attempt;
        if(exam&&fields.assessment_type===category)delete fields.assessment_type;
        const payload={id:exam?.id,etag,fields};
        writeSchedule?.(payload);
        if(!exam&&full)form.querySelectorAll('[data-appointment]').forEach((slot,index)=>{
          const values=payload.arrangements?.[index].fields||fields;
          values.date=slot.querySelector('[name=date]').value;
          values.time_type=slot.querySelector('[name=time_type]').value;
        });
        const result=await api('/api/exams',payload);
        D.data=result;
        const saved=result.exams.find(e=>e.id===result.saved_id);
        const hidden=!result.show_resits&&root.ExamPreparation.isResit(saved);
        const date=root.ExamCalendar.slotView(saved,slotKey).date;
        if(!hidden&&date&&date!==(exam&&root.ExamCalendar.slotView(exam,slotKey).date)){
          D.calendarWindow=null;D.anchor=date;D.month=date.slice(0,7);
        }
        if(form.isConnected&&modal.open){
          if(onSaved)onSaved();
          else modal.close();
        }
        render();toast(hidden?'补考已保存，打开「显示补考」可查看':exam?'考试信息已保存':'已添加考试');
      }catch(error){$('.error-message',form).textContent=error.message;}
      finally{submit.disabled=false;}
    });
    if(!exam)form.elements.course.focus();
  }
  root.ExamEditor={edit};
})(window);
