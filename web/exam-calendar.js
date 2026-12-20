/* Exam calendar with local time tracking. */
(function desktopCalendar(root){
  'use strict';
  function weekProgress(start,now=new Date()){const first=new Date(start+'T00:00:00'),last=new Date(first);last.setDate(last.getDate()+7);return (now-first)/(last-first);}
  if(typeof module!=='undefined'&&module.exports){module.exports={weekProgress};return;}
  if(!root?.StudyDesktop)return;
  const {day,distance,control,pathLabel,sources}=root.StudyDesktop;
  const base=root.ExamCalendar={weekProgress};
  const dateAt=value=>new Date(value+'T12:00:00Z');
  const label=value=>value?`${Number(value.slice(5,7))} 月 ${Number(value.slice(8,10))} 日`:'日期待定';
  const weekdays=['周日','周一','周二','周三','周四','周五','周六'];
  const shortDay=value=>value?`${label(value)} ${weekdays[dateAt(value).getUTCDay()]}`:'日期待定';
  function postedAt(value){
    if(!value)return 'Learning Mall';
    const raw=String(value);
    if(/^\d{4}-\d{2}-\d{2}$/.test(raw))return label(raw);
    const date=new Date(/^\d{10}(?:\d{3})?$/.test(raw)?Number(raw)*(raw.length===10?1000:1):raw);
    if(!Number.isFinite(date.valueOf()))return raw;
    return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date);
  }
  const months=(ym,n)=>{
    const [y,m]=ym.split('-').map(Number);
    return new Date(Date.UTC(y,m-1+n,1)).toISOString().slice(0,7);
  };
  function monthDays(ym){
    const first=ym+'-01',date=dateAt(first),start=(date.getUTCDay()+6)%7;
    const length=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
    return Array.from({length:Math.max(35,Math.ceil((start+length)/7)*7)},(_,i)=>{
      const d=dateAt(first);d.setUTCDate(i+1-start);return d.toISOString().slice(0,10);
    });
  }
  const fields={course:'课程代码',title:'考试名称',module_title:'课程名称',date:'考试日期',date_end:'考试期结束',start:'开考',
    admission:'入场',duration:'时长',end:'结束',location:'考场',seat:'座位',area:'区域',entrance:'入口',weight:'课程占比',
    question_types:'题型与题量',instructions:'老师建议',scoring:'分值与评分标准',practice_target:'练习目标（可选）',scope:'考试范围',requirements:'考试要求',timing:'时间说明'};
  function counts(exam,today=day()){
    if(!exam.date)return ['待定',null];
    if((exam.date_end||exam.date)<today)return ['已结束',null];
    if(exam.date_end)return [exam.date<=today?'考试期内':'',null];
    return [root.ExamPreparation.remaining(exam,today),root.ExamPreparation.milestone(exam,today)];
  }
  const badge=days=>days?`<em class="exam-count" data-days-left="${days}" title="距考试还有 ${days} 天">${days} 天</em>`:'';
  // A date carries one label even when several exams start on it.
  function dateBadge(exams,date,today){
    const scheduled=exams.find(e=>e.date===date&&!e.date_end);
    return scheduled?badge(root.ExamPreparation.milestone(scheduled,today)):'';
  }
  function onDate(rows,date){
    return rows.filter(e=>e.date && e.date<=date && (e.date_end||e.date)>=date)
      .sort((a,b)=>(a.start||'99').localeCompare(b.start||'99'));
  }
  const modes={four:'四周',day:'日',week:'周',month:'月',year:'年'};
  const weekNames=['一','二','三','四','五','六','日'];
  const moveDate=(date,step)=>{
    const d=dateAt(date);d.setUTCDate(d.getUTCDate()+step);return d.toISOString().slice(0,10);
  };
  const firstDay=date=>moveDate(date,-((dateAt(date).getUTCDay()+6)%7));
  function movePeriod(anchor,mode,step){
    if(['day','week','four'].includes(mode))return moveDate(anchor,step*(mode==='day'?1:7));
    const ym=months(anchor.slice(0,7),step*(mode==='year'?12:1));
    const last=moveDate(months(ym,1)+'-01',-1).slice(8);
    return ym+'-'+(anchor.slice(8)>last?last:anchor.slice(8));
  }
  const titleFor=(anchor,mode)=>{
    const year=anchor.slice(0,4)+' 年';
    if(mode==='four'){
      const start=firstDay(anchor),end=moveDate(start,27);
      return titleFor(start,'month')+(start.slice(0,7)===end.slice(0,7)?'':
        ' – '+(start.slice(0,4)===end.slice(0,4)?Number(end.slice(5,7))+' 月':titleFor(end,'month')));
    }
    if(mode==='year')return year;
    if(mode==='month')return year+' '+Number(anchor.slice(5,7))+' 月';
    if(mode==='day')return year+' '+shortDay(anchor);
    const start=firstDay(anchor),end=moveDate(start,6);
    return start.slice(0,4)+' 年 '+label(start)+' – '+
      (start.slice(0,4)===end.slice(0,4)?'':end.slice(0,4)+' 年 ')+label(end);
  };
  function calendarHeader(D,today){
    const mode=D.mode||'four',anchor=D.anchor||today;
    const actions=!D.data.exams.length
      ?`<div class="desk-actions first-exam">
          <button class="quiet-action" data-desk="check">${icon('refresh-cw')}从学校同步</button>
          <button class="primary" data-desk="add">${icon('plus')}添加考试</button>
        </div>`
      :`<div class="desk-actions">
          <button class="quiet-action" data-desk="check" ${D.data.exams.some(e=>e.reminders?.length)?'data-alert="true"':''}>${icon('refresh-cw')}检查更新</button>
          <button class="quiet-action" data-desk="add" aria-label="添加考试">${icon('plus')}添加</button>
        </div>`;
    return `<header class="desk-bar calendar-bar">
      <div class="calendar-heading">
        <h2 aria-live="polite">${titleFor(anchor,mode)}</h2>
        <button class="quiet-action today-jump" data-desk="today">今天</button>
      </div>
      ${actions}
    </header>`;
  }
  function sidebarEntry(exam,today){
    const [count,days]=counts(exam,today);
    const detail=[exam.date_end?`${label(exam.date)} – ${label(exam.date_end)}`:shortDay(exam.date),exam.start].filter(Boolean).join('  ');
    const progressHint=exam.progress?.practice?.mode==='skip'?'已设置无需练习，只统计本次已复习的笔记':'课程复习和练习复盘各占一半';
    return `<div class="sidebar-exam-item">
      <button class="sidebar-exam-open" title="${esc(pathLabel(exam))} · ${progressHint}" data-desk="open" data-exam="${esc(exam.id)}">
        <span class="sidebar-exam-top">
          <strong class="sidebar-exam-title">${esc(pathLabel(exam))}</strong>
        </span>
        <span class="sidebar-exam-meta">
          <time>${esc(detail)}</time>
          ${days?badge(days):count?`<span class="days-left">${count}</span>`:''}
        </span>
        ${exam.reminders?.length?`<span class="check-label">${icon('bell')}待核对更新</span>`:''}
        ${meter(exam.progress?.percent??0,'复习完成度')}
      </button>
      <button type="button" class="icon-button sidebar-exam-info" data-desk="info" data-exam="${esc(exam.id)}" aria-label="${esc(pathLabel(exam))} 考试详情与调整" title="考试详情与调整">${icon('info')}</button>
    </div>`;
  }
  function sidebar(D,today){
    const {groups,past}=root.ExamPreparation.agendaGroups(D.data.exams,today);
    const upcoming=Array.from(groups.values()).flat();
    const undated=upcoming.filter(e=>!e.date).length;
    const list=!D.data.exams.length
      ?`<div class="sidebar-empty"><p>还没有考试安排</p><p class="sidebar-empty-hint">可从学校同步课表与考试，或点击右上角手动添加。</p></div>`
      :`${upcoming.length
          ?`<div class="sidebar-exam-list">${upcoming.map(e=>sidebarEntry(e,today)).join('')}</div>`
          :'<p class="sidebar-empty-hint">近期没有待考科目</p>'}
        ${past.length?`<details class="past-exams"><summary>${icon('chevron-right')}已结束<span>${past.length}</span></summary><div class="sidebar-exam-list">${past.map(e=>sidebarEntry(e,today)).join('')}</div></details>`:''}`;
    return `<aside class="exam-sidebar" aria-label="考试列表" data-agenda>
      <div class="exam-sidebar-head">
        <h3>考试列表</h3>
        ${upcoming.length?`<span class="sidebar-count">${upcoming.length} 场${undated?` · ${undated} 待定`:''}</span>`:''}
        <button type="button" class="icon-button sidebar-help" data-desk="formula" aria-label="复习完成度说明" title="复习完成度说明">${icon('circle-help')}</button>
      </div>
      <div class="exam-sidebar-body">${list}</div>
    </aside>`;
  }
  function calendar(D,today){
    const mode=D.mode||'four',anchor=D.anchor||today;
    const body=['month','four'].includes(mode)?monthGrid(D,today):mode==='year'?yearGrid(D,anchor,today):timeline(D,mode,anchor,today);
    return `<section class="calendar-canvas" aria-label="考试日历" data-calendar-mode="${mode}">
      ${calendarHeader(D,today)}
      ${D.data.warning?`<p class="notice">${esc(D.data.warning)}</p>`:''}
      <div class="calendar-split">
        <div class="calendar-pane">${body}</div>
        ${sidebar(D,today)}
      </div>
    </section>`;
  }
  const examAttrs=e=>`data-desk="open" data-exam="${esc(e.id)}"
    aria-label="${esc([pathLabel(e),e.date,e.start].filter(Boolean).join(' '))}" title="${esc([pathLabel(e),e.start,e.location].filter(Boolean).join(' · '))}"`;
  function monthGrid(D,today){
    const saved=D.calendarWindow;
    const restore=saved?.mode===D.mode&&saved.anchor===D.anchor;
    const first=restore?saved.start:D.mode==='four'?firstDay(D.anchor||today):firstDay(D.month+'-01');
    const rows=restore?saved.rows:D.mode==='four'?4:monthDays(D.month).length/7;
    return `<div class="calendar-weekdays">${weekNames.map(x=>`<span>周${x}</span>`).join('')}</div>
      <div class="exam-month-grid" tabindex="0" aria-label="上下滚动浏览考试日期" data-start="${first}" data-rows="${rows}" style="--rows:${rows}">
        <div class="calendar-track">${Array.from({length:rows},(_,i)=>weekMarkup(D,today,moveDate(first,7*i),first)).join('')}</div>
        <div class="period-empty">这段时间没有考试</div></div>`;
  }
  function weekMarkup(D,today,monday,first){
    return `<div class="calendar-week" data-monday="${monday}">${Array.from({length:7},(_,i)=>{
        const date=moveDate(monday,i);
        const scheduled=onDate(D.data.exams,date),now=date===today;
        // An exam period gets one progress bar, including when it began before this view.
        const exams=scheduled.filter(e=>e.date===date||(date===first&&e.date<date));
        const daysLeft=distance(date,today);
        const dayButton=`data-desk="${scheduled.length?'day':'add'}" data-date="${date}"`;
        const outside=D.mode==='month'&&date.slice(0,7)!==D.month;
        const countdown=dateBadge(exams,date,today);
        return `<div class="month-cell ${now?'is-today':''} ${outside?'is-outside':''} ${daysLeft<0?'is-past':''}" ${now?'aria-current="date"':''}>
          <button class="cell-date" ${dayButton} data-short="${Number(date.slice(5,7))}月${Number(date.slice(8))}日" aria-label="${date} ${countdown?'距考试还有 '+daysLeft+' 天，':''}${scheduled.length?'查看考试':'添加考试'}">
            ${date.endsWith('-01')?`<small>${Number(date.slice(5,7))}月</small>`:''}<span>${Number(date.slice(8))}</span>
            ${countdown}</button>
          ${exams.length>2?`<button class="day-more" ${dayButton} aria-label="查看 ${date} 全部考试">+${exams.length-2}</button>`:''}
          <div class="day-exams">${exams.slice(0,2).map(e=>`<button ${examAttrs(e)} class="day-exam">
            <strong>${esc(pathLabel(e))}${e.date_end?' · 至 '+esc(label(e.date_end)):''}</strong>
            ${meter(e.progress?.percent??0,'复习完成度')}</button>`).join('')}
          </div>
        </div>`;
      }).join('')}</div>`;
  }
  function yearGrid(D,anchor,today){
    const year=anchor.slice(0,4);
    return `<div class="calendar-year-grid">${Array.from({length:12},(_,i)=>{
      const ym=year+'-'+String(i+1).padStart(2,'0');
      const dates=monthDays(ym).filter(d=>d.startsWith(ym));
      return `<section class="year-month"><button class="year-title" data-desk="calendar-mode" data-mode="month" data-date="${ym}-01">${i+1} 月</button>
        <div class="year-days">${weekNames.map(n=>`<span>${n}</span>`).join('')}
        ${dates.map((date,index)=>{
          const exams=onDate(D.data.exams,date);
          const attrs=exams.length===1?examAttrs(exams[0]):`data-desk="${exams.length?'day':'calendar-mode'}" data-mode="day" data-date="${date}" aria-label="${date}${exams.length?' 查看考试':''}"`;
          return `<div class="year-cell" ${index?'':`style="grid-column:${(dateAt(date).getUTCDay()+6)%7+1}"`}>
            <button class="year-day" ${date===today?'aria-current="date"':''} ${attrs}><span>${Number(date.slice(8))}</span></button>
            ${exams.length>1?`<div class="year-marks">${exams.slice(0,3).map(e=>`<button ${examAttrs(e)}></button>`).join('')}</div>`:''}
          </div>`;
        }).join('')}</div></section>`;
    }).join('')}</div>`;
  }
  const minutes=time=>Number(time.slice(0,2))*60+Number(time.slice(3,5));
  function examEnd(e){
    const start=minutes(e.start),end=e.end&&minutes(e.end);
    if(end>start)return end;
    const duration=String(e.duration||'').trim();
    const h=/^(\d+(?:\.\d+)?)\s*(?:小时|h(?:ours?|rs?)?)/i.exec(duration);
    const m=/(\d+)\s*(?:分钟|分|mins?|minutes?)/i.exec(duration);
    const clock=/^(\d{1,2}):(\d{2})$/.exec(duration);
    const length=clock?Number(clock[1])*60+Number(clock[2]):/^\d+$/.test(duration)?Number(duration):
      Number(h?.[1]||0)*60+Number(m?.[1]||0);
    return Math.min(1440,start+(length||60));
  }
  // Independent overlap groups can reuse the full lane width.
  function timeSlots(exams){
    const groups=[];
    for(const exam of exams){
      const start=minutes(exam.start),end=Math.max(start+45,examEnd(exam));
      let group=groups.at(-1);
      if(!group||start>=group.until){
        group={until:end,lanes:[],items:[]};groups.push(group);
      }
      let lane=group.lanes.findIndex(t=>t<=start);
      if(lane===-1)lane=group.lanes.length;
      group.lanes[lane]=end;
      group.until=Math.max(group.until,end);
      group.items.push({exam,lane,start,end});
    }
    return groups.flatMap(g=>g.items.map(item=>({...item,width:g.lanes.length})));
  }
  function timeline(D,mode,anchor,today){
    const week=mode==='week',first=week?firstDay(anchor):anchor;
    const dates=Array.from({length:week?7:1},(_,i)=>moveDate(first,i));
    const rows=dates.map(d=>onDate(D.data.exams,d));
    const floating=rows.map(list=>list.filter(e=>!e.start||e.date_end));
    const timed=rows.map(list=>timeSlots(list.filter(e=>e.start&&!e.date_end)));
    const hours=Array.from({length:24},(_,i)=>i);
    const dayColumn=(date,i)=>`<div class="time-lane" data-date="${date}">
      ${timed[i].map(({exam:e,lane,start,end,width})=>`<button class="timeline-event" ${examAttrs(e)}
        style="--start:${start};--end:${Math.min(1440,end)};--lanes:${width};--lane:${lane}">
        <strong>${esc(week?e.course:pathLabel(e))}</strong>
        <time>${esc(e.start)}${!week&&e.duration?' · '+esc(e.duration):''}</time>
        ${!week&&e.location?`<span>${esc(e.location)}</span>`:''}</button>`).join('')}
      ${date===today?'<div class="now-line" aria-label="当前时间"></div>':''}</div>`;
    return `<div class="time-board ${week?'is-week':'is-day'}" style="--days:${dates.length}">
      <div class="time-row time-head"><span></span>${dates.map((date,i)=>`<button data-desk="calendar-mode" data-mode="day" data-date="${date}"
        ${date===today?'aria-current="date"':''}>${weekdays[dateAt(date).getUTCDay()]} <b>${Number(date.slice(8))}</b>${week?dateBadge(rows[i],date,today):''}</button>`).join('')}</div>
      ${floating.some(list=>list.length)?`<div class="time-row time-floating"><small>待定 / 考试期</small>${floating.map(list=>`<div>${list.map(e=>`<button class="day-exam" ${examAttrs(e)}>${esc(week?e.course:pathLabel(e))}</button>`).join('')}</div>`).join('')}</div>`:''}
      <div class="time-scroll"><div class="time-row timeline">
        <div class="time-axis">${hours.map(h=>`<span data-hour="${h}" style="--h:${h}">${String(h).padStart(2,'0')}:00</span>`).join('')}
          ${dates.includes(today)?'<time class="clock-now"></time>':''}</div>
        ${dates.map(dayColumn).join('')}
      </div></div></div>`;
  }
  function tick(now=new Date()){
    const current=now.getHours()*60+now.getMinutes();
    const clock=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
    const timeline=document.querySelector('.timeline');
    if(!timeline)return;
    const label=timeline.querySelector('.clock-now');
    if(label){
      timeline.style.setProperty('--now',current);
      label.textContent=clock;
      for(const h of timeline.querySelectorAll('[data-hour]'))h.hidden=Math.abs(Number(h.dataset.hour)*60-current)<20;
    }
    if(!timeline.dataset.positioned){
      timeline.dataset.positioned='true';
      const scroll=timeline.parentElement;
      // Fit the earliest exam and the current time together whenever they fit.
      // A late class must not open at 07:00 just because it is the first class.
      const events=[...timeline.querySelectorAll('.timeline-event')];
      const times=events.flatMap(b=>['--start','--end'].map(key=>Number(b.style.getPropertyValue(key))));
      const minute=timeline.clientHeight/1440,span=scroll.clientHeight/minute;
      if(label&&(!times.length||Math.max(...times,current)-Math.min(...times,current)<span-60))times.push(current);
      const first=times.length?Math.min(...times):480,last=times.length?Math.max(...times):1020;
      const ideal=Math.min(first-45,(first+last-span)/2);
      let top=Math.max(0,Math.min(ideal,1440-span));
      if(top>0&&top<1440-span)top=Math.floor(top/60)*60+20;
      scroll.scrollTop=top*minute;
    }
  }
  function navigate(D,button){
    const {desk,step,mode,date}=button.dataset;
    D.calendarWindow=null;
    if(desk==='today')D.anchor=day();
    else if(desk==='calendar-mode'){
      D.mode=mode;D.anchor=date||D.anchor||day();
    }else D.anchor=movePeriod(D.anchor||day(),D.mode||'month',Number(step));
    D.month=D.anchor.slice(0,7);
    render();
    const focus=mode?'.calendar-segments summary':step?`.calendar-period [data-step="${step}"]`:'.today-jump';
    document.querySelector(focus)?.focus({preventScroll:true});
  }
  function meter(value,label,caption){
    const n=Math.min(100,Math.max(0,Number(value)||0));
    return `<span class="exam-meter" title="${label} ${n}%">
      <span role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${n}"><i style="width:${n}%"></i></span><b>${caption?esc(caption):n+'%'}</b></span>`;
  }
  function entry(exam, today){
    const [count,days]=counts(exam,today);
    const detail=[exam.date_end?`${label(exam.date)} – ${label(exam.date_end)}`:shortDay(exam.date),exam.start].filter(Boolean).join('  ');
    const progressHint=exam.progress?.practice?.mode==='skip'?'已设置无需练习，只统计本次已复习的笔记':'课程复习和练习复盘各占一半';
    return `<button class="countdown-entry" title="${esc(pathLabel(exam))} · ${progressHint}" data-desk="open" data-exam="${esc(exam.id)}">
      <span class="subject-marker" aria-hidden="true"></span>
      <span class="countdown-main"><strong>${esc(pathLabel(exam))}</strong><time>${esc(detail)}</time>
      ${exam.reminders?.length?`<span class="check-label">${icon('bell')}待核对更新</span>`:''}</span>
      ${days?badge(days):count?`<span class="days-left">${count}</span>`:''}
      ${meter(exam.progress?.percent??0,'复习完成度')}
    </button>`;
  }
  function home(D){
    return `<main class="calendar-home">${calendar(D,day())}</main>`;
  }
  function agenda(D){
    const today=day(),{groups,past}=root.ExamPreparation.agendaGroups(D.data.exams,today);
    const upcoming=Array.from(groups.values()).flat();
    modalContent('全部考试',`<div class="day-menu" data-agenda>
      ${upcoming.map(e=>entry(e,today)).join('')}
      ${past.length?`<details class="past-exams"><summary>${icon('chevron-right')}已结束</summary>${past.map(e=>entry(e,today)).join('')}</details>`:''}
      <div class="modal-actions"><button class="quiet-action" data-desk="formula">${icon('circle-help')}复习完成度</button>
        <button class="outline-button" data-desk="add">${icon('plus')}添加考试</button></div></div>`);
  }
  function dayMenu(D,date){
    modalContent(shortDay(date),`<div class="day-menu">${onDate(D.data.exams,date).map(e=>entry(e,day())).join('')}
      <div class="modal-actions"><button class="outline-button" data-desk="add" data-date="${date}">${icon('plus')}添加考试</button></div></div>`);
    modal.querySelectorAll('[data-desk="open"]').forEach(el=>el.addEventListener('click',()=>modal.close()));
  }
  function edit(exam, selected=''){
    const record=exam||{date:selected,title:'期末'};
    const input=(name,placeholder='',type='text',required=false)=>{
      const props=`name="${name}" placeholder="${esc(placeholder)}" ${required?'required':''} maxlength="${{course:80,title:150,seat:50,scope:6000,requirements:4000,question_types:2000,instructions:6000,scoring:3000,practice_target:300,timing:300,module_title:200,location:200}[name]||100}"`;
      const ctrl=type==='textarea'?`<textarea ${props} rows="2">${esc(record[name])}</textarea>`:
        `<input ${props} type="${type}" value="${esc(record[name])}">`;
      const label=!exam&&name==='date'?'考试日期（选填）':fields[name];
      return `<label class="field"><span>${label}</span>${ctrl}</label>`;
    };
    modalContent(exam?'编辑考试':'添加考试',`<form id="exam-form" data-desktop-form ${exam?'':'data-new'}>
      <div class="exam-form-fields">
        <div class="form-grid two">${input('course','如 ADS102','text',true)}${input('title','如 期末','text',true)}</div>
        ${!exam?input('date','','date'):`${input('module_title','选填')}
        <div class="form-grid three">${input('date','','date')}${input('start','','time')}${input('duration','如 120 分钟')}</div>
        <div class="form-grid place">${input('location','校区与教室')}${input('seat','选填')}</div>
        ${input('scope','如 Week 1–6，或填写具体章节与不考内容','textarea')}
        <div class="form-grid place">${input('question_types','如 15 道选择题 + 1 篇作文')}${input('weight','如 60%')}</div>
        <details><summary>${icon('chevron-right')}评分、复习建议与练习目标</summary>
          ${input('scoring','各部分分数与评分标准','textarea')}
          ${input('instructions','老师在邮件或课堂上给出的复习重点、样题与建议','textarea')}
          ${input('practice_target','默认按题型与题量计算，可填 20、15 道选择题 + 1 篇作文或整套')}
        </details>
        <details><summary>${icon('chevron-right')}入场与考试要求</summary>
          <div class="form-grid three">${input('admission','','time')}${input('area')}${input('entrance')}</div>
          <div class="form-grid three">${input('date_end','','date')}${input('end','','time')}${input('timing')}</div>
          ${input('requirements','携带物品、开卷规则等','textarea')}
        </details>`}
      </div>
      <div class="error-message" role="alert"></div>
      <div class="modal-actions"><button type="button" class="outline-button" data-action="close-modal">取消</button>
      <button class="primary" type="submit">${exam?'保存修改':'添加考试'}</button></div></form>`);
    const D=root.StudyDesktop.data,etag=D.data.etag;
    const form=$('#exam-form');
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const submit=$('button[type="submit"]',form);
      if(submit.disabled)return;
      submit.disabled=true;
      try{
        const values=Object.fromEntries(new FormData(form));
        const result=await api('/api/exams',{id:exam?.id,etag,fields:values});
        D.data=result;
        if(values.date&&values.date!==exam?.date){D.calendarWindow=null;D.anchor=values.date;D.month=values.date.slice(0,7);}
        modal.close();render();toast(exam?'考试信息已保存':'已添加考试');
      }catch(error){$('.error-message',form).textContent=error.message;}
      finally{submit.disabled=false;}
    });
    if(!exam)form.elements.course.focus();
  }
  const targetLabel=p=>{
    if(p?.mode==='skip')return '无需练习';
    if(p?.mode==='done')return '已手动完成';
    const labels={choice:'选择',blank:'填空',written:'书面作答',essay:'写作',code:'编程',any:'题目'};
    return Object.entries(p?.targets||{}).map(([key,total])=>`${labels[key]} ${p.matched[key]||0}/${total}`).join(' · ')||
      (p?.done?'已复盘 1 套':'完整复盘 1 套');
  };
  // This switcher belongs to the exam dialog. Keep the workspace and its
  // active document mounted, including any unsent input and the current timer.
  const detailTabs=[['schedule','时间地点'],['assessment','考纲要求'],['notices','老师提醒']];
  function details(exam,previous=null){
    modalContent(pathLabel(exam),info(exam));
    const dialog=modal.querySelector('.exam-info');
    const tabs=[...dialog.querySelectorAll('[role=tab]')];
    const panels=[...dialog.querySelectorAll('[role=tabpanel]')];
    function select(index){
      tabs.forEach((tab,i)=>{
        tab.setAttribute('aria-selected',String(i===index));
        tab.tabIndex=i===index?0:-1;
        panels[i].hidden=i!==index;
      });
      const notices=tabs[index].dataset.detailTab==='notices';
      dialog.querySelector('[data-desk=edit]').hidden=notices;
      dialog.querySelector('[data-desk=evidence]').hidden=!notices;
      tabs[index].focus({preventScroll:true});
    }
    tabs.forEach((tab,i)=>{
      tab.onclick=()=>select(i);
      tab.onkeydown=event=>{
        const n=tabs.length;
        const target={ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n,Home:0,End:n-1}[event.key];
        if(target===undefined)return;
        event.preventDefault();select(target);
      };
    });
    select(previous?.index??0);
    if(previous){
      for(const d of dialog.querySelectorAll('details'))d.open=previous.open.has(d.dataset.item);
      panels.forEach((panel,i)=>{panel.scrollTop=previous.scroll[i];});
    }
    // Edit, import and progress reuse #modal. Return to the same detail tab.
    dialog.addEventListener('click',event=>{
      if(!event.target.closest('[data-desk=edit],[data-desk=evidence],[data-desk=formula]'))return;
      const state={index:tabs.findIndex(t=>t.tabIndex===0),scroll:panels.map(p=>p.scrollTop),
        open:new Set(Array.from(dialog.querySelectorAll('details[open]'),d=>d.dataset.item))};
      modal.addEventListener('close',function returnToDetails(){
        // The close event is queued. A previous close can arrive after the
        // student has already opened the next editor in the same dialog.
        if(modal.open)return;
        modal.removeEventListener('close',returnToDetails);
        const updated=root.StudyDesktop.data.data.exams.find(e=>e.id===exam.id);
        if(!dialog.isConnected&&updated)details(updated,state);
      });
    });
  }
  function sourceDetails(exam){
    const evidence=new Map();
    for(const key of Object.keys(fields)){
      const source=exam.field_sources?.[key];
      if(!source||!exam[key])continue;
      if(!evidence.has(source))evidence.set(source,[]);
      evidence.get(source).push(fields[key]);
    }
    const originals=new Map();
    if(typeof exam.evidence==='string'&&exam.evidence)originals.set(exam.evidence,'考试依据');
    for(const row of Object.values(exam.references||{}))if(row?.evidence)originals.set(row.evidence,row.source);
    const school=exam.origin==='ebridge'||Object.values(exam.field_sources||{}).includes('e-Bridge');
    if(!evidence.size&&!originals.size&&!school)return '';
    return `<details class="exam-evidence" data-item="sources"><summary>${icon('chevron-right')}信息来源</summary>
      ${[...evidence].map(([source,labels])=>`<p class="field-source">${esc(labels.join('、'))}依据 · ${esc(source)}</p>`).join('')}
      ${school?'<p class="arrangement-source">同步时会核对 e-Bridge 与课程手册，手动修改的内容优先保留。</p>':''}
      ${[...originals].map(([quote,name],i)=>`<details class="exam-evidence" data-item="source-${i}"><summary>${icon('chevron-right')}${esc(name)} · 原文</summary><p>${esc(quote)}</p></details>`).join('')}
    </details>`;
  }
  const TIP_PATTERN=/(?:计算器|calculator|身份证|学生证|证件|student\s*(?:id|card)|photo\s*id|\bID\b|开卷|闭卷|open[\s-]?book|closed[\s-]?book|cheat\s*sheet|formula\s*sheet|公式表|词典|dictionary|建议|recommend|suggest|focus\s+on|review|revise|revision|重点|复习|注意|提醒|记得|务必|请带|携带|允许|禁止|不得|不要|bring|allow(?:ed)?|permit(?:ted)?|prohibit(?:ed)?|forbid(?:den)?|must|reminder|tip|note\s+that|make\s+sure)/i;
  function normalizeTipItems(value){
    if(!value)return [];
    const list=Array.isArray(value)?value:typeof value==='string'?value.split(/\r?\n+/):[];
    return list.map(item=>{
      if(typeof item==='string')return item;
      if(item&&typeof item==='object')return item.text||item.tip||item.content||item.summary||'';
      return '';
    }).map(s=>String(s).replace(/^[\s•·\-*–—]+/,'').trim()).filter(Boolean);
  }
  function extractTeacherTips(exam,related=[]){
    const tips=[],seen=new Set();
    const push=raw=>{
      const cleaned=String(raw||'').replace(/^[\s•·\-*–—]+/,'').replace(/^\d+[.)、]\s+/,'').replace(/\s+/g,' ').trim();
      if(cleaned.length<4)return;
      const clipped=cleaned.length>220?cleaned.slice(0,219).trimEnd()+'…':cleaned;
      const key=clipped.toLowerCase();
      if(seen.has(key))return;
      seen.add(key);
      tips.push(clipped);
    };
    for(const item of normalizeTipItems(exam.teacher_tips))push(item);
    for(const notice of related){
      for(const item of normalizeTipItems(notice.teacher_tips))push(item);
      for(const item of normalizeTipItems(notice.highlights))push(item);
    }
    if(tips.length)return tips.slice(0,8);
    for(const notice of related){
      const body=String(notice.body||'').slice(0,16000);
      if(!body)continue;
      const parts=body
        .replace(/([。！？!?；;])/g,'$1\n')
        .replace(/(\.)\s+(?=[A-Z0-9\u4e00-\u9fa5])/g,'$1\n')
        .split(/\r?\n+/);
      for(const part of parts){
        const line=part.trim();
        if(line.length<4||line.length>260)continue;
        if(TIP_PATTERN.test(line))push(line);
        if(tips.length>=8)return tips;
      }
    }
    return tips;
  }
  function noticeList(exam){
    const code=root.ExamPreparation.code(exam.course);
    const notices=(root.StudyDesktop.data.data.resources||[]).filter(r=>r.kind==='notice'&&root.ExamPreparation.code(r.course)===code);
    const related=notices.filter(n=>n.exam_id===exam.id);
    const other=notices.filter(n=>n.exam_id!==exam.id);
    const tips=extractTeacherTips(exam,related);
    const tipsBlock=tips.length?`<div class="teacher-tips-card" role="region" aria-label="老师重点提醒与建议">
      <div class="teacher-tips-head"><span>${icon('pin')}老师重点提醒与建议</span></div>
      <ul class="teacher-tips-list">${tips.map(t=>`<li>${esc(t)}</li>`).join('')}</ul>
    </div>`:'';
    if(!notices.length)return tipsBlock||'<p class="notice-empty">暂无老师通知</p>';
    const post=notice=>`<details class="teacher-post" data-item="post-${esc(notice.id)}">
      <summary><span><strong>${esc(notice.title)}</strong><small>${esc(postedAt(notice.updated))}</small></span>${icon('chevron-down')}</summary>
      ${notice.module?`<div class="notice-meta">${esc(notice.module)}</div>`:''}
      <p>${esc(notice.body||'正文尚未同步，请重新检查更新。')}</p>
      ${notice.body?`<button class="quiet-action" data-desk="evidence" data-exam="${esc(exam.id)}" data-id="${esc(notice.id)}">提取考试要求${icon('arrow-up-right')}</button>`:''}
    </details>`;
    return tipsBlock+related.map(post).join('')+(other.length?`<details class="other-notices" data-item="other">
      <summary>${icon('chevron-right')}本课程其他通知<span>${other.length}</span></summary>
      ${other.map(post).join('')}</details>`:'');
  }
  function info(exam){
    const rows=(keys,required=[])=>keys.filter(k=>exam[k]||required.includes(k)).map(k=>
      `<div><dt>${fields[k]}</dt><dd${exam[k]?'':' class="unset"'}>${esc(exam[k]||'待确认')}</dd></div>`).join('');
    const dateWithYear=value=>value.slice(0,4)+' 年 '+shortDay(value);
    const date=exam.date?(exam.date_end?dateWithYear(exam.date)+' – '+dateWithYear(exam.date_end):dateWithYear(exam.date)):'日期待定';
    const hasTime=Boolean(exam.start||exam.end);
    const time=exam.start?[exam.start,exam.end].filter(Boolean).join(' – '):exam.end?'结束 '+exam.end:'时间待确认';
    const reminder=exam.reminders?.length?`<div class="reminder-row">
      <span>${icon('bell')}请核对考试安排与通知</span>
      <button class="quiet-action" data-desk="checked" data-exam="${esc(exam.id)}">我已核对</button></div>`:'';
    return `<div class="exam-info">
      ${exam.module_title?`<p class="exam-course">${esc(exam.module_title)}</p>`:''}
      <div class="exam-detail-bar">
        <div role="tablist" aria-label="考试详情">${detailTabs.map(([id,name],i)=>
          `<button type="button" id="exam-tab-${id}" role="tab" data-detail-tab="${id}" aria-controls="exam-panel-${id}" aria-selected="${!i}" tabindex="${i?-1:0}"${i?'':' autofocus'}>${name}</button>`).join('')}</div>
        <button class="quiet-action" data-desk="edit" data-exam="${esc(exam.id)}">${icon('pencil')}编辑</button>
        <button class="quiet-action" data-desk="evidence" data-exam="${esc(exam.id)}" aria-label="导入通知或手册" title="导入通知或手册" hidden>${icon('file-input')}导入</button>
      </div>
      <section id="exam-panel-schedule" role="tabpanel" aria-labelledby="exam-tab-schedule" tabindex="0">
        <div class="exam-schedule-stack">
          <div class="exam-card exam-card-time" data-schedule-section="time">
            <div class="exam-card-head"><span>${icon('clock')}考试时间</span></div>
            <div class="exam-time-hero">
              <h3 class="exam-time-date${exam.date?'':' is-unset'}">${esc(date)}</h3>
              <p class="exam-time-range${hasTime?'':' is-unset'}">${esc(time)}</p>
            </div>
            ${exam.duration||exam.admission?`<dl class="exam-card-grid is-time-meta">
              ${exam.duration?`<div class="exam-kv"><dt>考试时长</dt><dd>${esc(exam.duration)}</dd></div>`:''}
              ${exam.admission?`<div class="exam-kv"><dt>入场时间</dt><dd>${esc(exam.admission)}</dd></div>`:''}
            </dl>`:''}
            ${exam.timing?`<div class="exam-card-note"><span class="exam-note-label">时间说明</span><p>${esc(exam.timing)}</p></div>`:''}
          </div>
          <div class="exam-card exam-card-place" data-schedule-section="place">
            <div class="exam-card-head"><span>${icon('map-pin')}考场地点</span></div>
            <div class="exam-place-primary">
              <strong class="${exam.location?'':'unset'}">${esc(exam.location||'待确认')}</strong>
            </div>
            ${exam.seat||exam.area||exam.entrance?`<dl class="exam-card-grid is-place-meta">
              ${exam.seat?`<div class="exam-kv"><dt>座位号</dt><dd>${esc(exam.seat)}</dd></div>`:''}
              ${exam.area?`<div class="exam-kv"><dt>区域</dt><dd>${esc(exam.area)}</dd></div>`:''}
              ${exam.entrance?`<div class="exam-kv"><dt>入口</dt><dd>${esc(exam.entrance)}</dd></div>`:''}
            </dl>`:''}
          </div>
        </div>
        ${reminder}
      </section>
      <section id="exam-panel-assessment" role="tabpanel" aria-labelledby="exam-tab-assessment" tabindex="0" hidden>
        <dl class="exam-rows exam-assess-rows">${rows(['scope','question_types','weight','scoring','requirements','instructions'],['scope','question_types'])}</dl>
        ${sourceDetails(exam)}
      </section>
      <section id="exam-panel-notices" role="tabpanel" aria-labelledby="exam-tab-notices" tabindex="0" hidden>${noticeList(exam)}</section>
      <footer class="exam-bottom"><button data-desk="formula" class="quiet-action">${icon('circle-help')}复习完成度</button>
        <button data-desk="check" class="quiet-action">${icon('refresh-cw')}检查更新</button></footer>
    </div>`;
  }
  Object.assign(base,{home,agenda,details,edit,info,extractTeacherTips,meter,targetLabel,navigate,dayMenu,monthDays,counts,onDate,tick,fields,postedAt,movePeriod,firstDay,timeSlots,titleFor,moveDate,weekMarkup});
})(typeof window==='undefined'?null:window);
