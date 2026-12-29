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
  const moment=e=>e.time_type==='deadline'?e.due_time:e.start;
  const timeLabel=e=>e.time_type==='deadline'?[e.due_time,'截止'].filter(Boolean).join(' '):e.start;
  const fields={assessment_type:'考核类型',label:'安排名称',component:'考核项目',component_weight:'项目总占比',component_rule:'项目计分规则',
    online_url:'线上入口',release_time:'发布时刻',release_note:'发布说明',attempt:'考核轮次',time_type:'时间类型',due_time:'截止时刻',release_date:'发布日期',submission:'提交方式',period_days:'完成天数',course:'课程代码',title:'考试名称',module_title:'课程名称',date:'考试日期',date_end:'考试期结束',start:'开考',
    admission:'入场',duration:'时长',end:'结束',location:'考场',seat:'座位',weight:'课程占比',
    question_types:'题型与题量',instructions:'老师建议',scoring:'分值与评分标准',practice_target:'练习目标（可选）',scope:'考试范围',requirements:'考试规则',timing:'时间说明'};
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
      .sort((a,b)=>(moment(a)||'99').localeCompare(moment(b)||'99'));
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
  // Keep all records available for school sync, editing and direct links.
  const visibleExams=D=>(D.data.show_resits?D.data.exams:D.data.exams.filter(e=>!root.ExamPreparation.isResit(e))).flatMap(calendarEntries);
  async function toggleResits(D,button){
    if(D.savingResits)return;
    D.savingResits=true;
    button.setAttribute('aria-busy','true');
    try{
      const saved=await api('/api/exams/calendar-filter',{show_resits:!D.data.show_resits});
      D.data.show_resits=saved.show_resits;
      if(S.view!=='calendar')return;
      const expanded=$('.past-exams')?.open;
      const positions=['.calendar-split','.exam-sidebar-body','.time-scroll','.calendar-year-grid']
        .map(selector=>[selector,$(selector)?.scrollTop]);
      render();
      if(expanded&&$('.past-exams'))$('.past-exams').open=true;
      for(const [selector,top] of positions)if(top&&$(selector))$(selector).scrollTop=top;
      $('[data-desk=resits]')?.focus({preventScroll:true});
    }finally{
      D.savingResits=false;
      button.removeAttribute('aria-busy');
    }
  }
  function calendarHeader(D,today,rows){
    const mode=D.mode||'four',anchor=D.anchor||today,checking=!!root.StudySchool?.syncing?.();
    const caption=titleFor(anchor,mode);
    const compact=mode==='four'&&root.matchMedia?.('(max-width: 680px)').matches;
    const monthCode=d=>d.slice(0,7).replace('-','.');
    const start=firstDay(anchor);
    const short=[...new Set([monthCode(start),monthCode(moveDate(start,27))])].join(' – ');
    const empty=!D.data.exams.length;
    const sync=empty
      ?`<button class="quiet-action" data-desk="check" ${checking?'aria-busy="true"':''}>${icon('refresh-cw')}从学校同步</button>`
      :`<button type="button" class="resit-filter" data-desk="resits" role="switch" aria-checked="${!!D.data.show_resits}">显示补考<i aria-hidden="true"></i></button>
        <button class="icon-button" data-desk="check" aria-label="检查更新" title="${checking?'正在检查更新，点击查看进度':'检查更新'}" ${checking?'aria-busy="true"':''} ${D.data.school_review?.pending?'data-alert="true"':''}>${icon('refresh-cw')}</button>`;
    return `<header class="desk-bar calendar-bar">
      <div class="calendar-heading">
        <h2 aria-live="polite"${compact?` aria-label="${caption}"`:''}>${compact?short:caption}</h2>
        <button class="quiet-action today-jump" data-desk="today">今天</button>
      </div>
      <div class="desk-actions${empty?' first-exam':''}">
        ${sync}
        <button class="icon-button" data-desk="add" aria-label="添加考试" title="添加考试">${icon('plus')}</button>
      </div>
    </header>`;
  }
  function sidebarEntry(exam,today){
    const [count,days]=counts(exam,today);
    const detail=[exam.date_end?`${label(exam.date)} – ${label(exam.date_end)}`:shortDay(exam.date),timeLabel(exam)].filter(Boolean).join('  ');
    const progressHint=exam.progress?.practice?.mode==='skip'?'已设置无需练习，只统计本次已复习的笔记':'课程复习和练习复盘各占一半';
    return `<div class="sidebar-exam-item">
      <button class="sidebar-exam-open" title="${esc(entryName(exam))} · ${progressHint}" data-desk="open" data-exam="${esc(exam.id)}"${slotAttr(exam)}>
        <span class="sidebar-exam-top">
          <strong class="sidebar-exam-title">${esc(entryName(exam))}</strong>
        </span>
        <span class="sidebar-exam-meta">
          <time>${esc(detail)}</time>
          ${days?badge(days):exam.date&&count?`<span class="days-left">${count}</span>`:''}
        </span>
        ${meter(exam.progress?.percent??0,'复习完成度')}
      </button>
      <button type="button" class="icon-button sidebar-exam-info" data-desk="info" data-exam="${esc(exam.id)}"${slotAttr(exam)} aria-label="${esc(entryName(exam))} 考试详情与调整" title="考试详情与调整">${icon('info')}</button>
    </div>`;
  }
  function sidebar(D,today,rows){
    const {groups,past}=root.ExamPreparation.agendaGroups(rows,today);
    const upcoming=Array.from(groups.values()).flat();
    const undated=upcoming.filter(e=>!e.date).length;
    const tasks=new Set(upcoming.map(e=>e.id)).size;
    const count=upcoming.length===tasks?tasks+' 场':tasks+' 项 · '+upcoming.length+' 次安排';
    const list=!D.data.exams.length
      ?`<div class="sidebar-empty"><p>还没有考试安排</p><p class="sidebar-empty-hint">可从学校同步课表与考试，或点击右上角手动添加。</p></div>`
      :`${upcoming.length
          ?`<div class="sidebar-exam-list">${upcoming.map(e=>sidebarEntry(e,today)).join('')}</div>`
          :`<p class="sidebar-empty-hint">${rows.length?'近期没有待考科目':'当前筛选下没有考试'}</p>`}
        ${past.length?`<details class="past-exams"><summary>${icon('chevron-right')}已结束<span>${past.length}</span></summary><div class="sidebar-exam-list">${past.map(e=>sidebarEntry(e,today)).join('')}</div></details>`:''}`;
    return `<aside class="exam-sidebar" aria-label="考试列表" data-agenda>
      <div class="exam-sidebar-head">
        <h3>考试列表</h3>
        ${upcoming.length?`<span class="sidebar-count">${count}${undated?` · ${undated} 待定`:''}</span>`:''}
        <button type="button" class="icon-button sidebar-help" data-desk="formula" aria-label="复习完成度说明" title="复习完成度说明">${icon('circle-help')}</button>
      </div>
      <div class="exam-sidebar-body">${list}</div>
    </aside>`;
  }
  function calendar(D,today){
    const mode=D.mode||'four',anchor=D.anchor||today;
    const exams=visibleExams(D);
    const body=['month','four'].includes(mode)?monthGrid(D,today,exams):mode==='year'?yearGrid(anchor,today,exams):timeline(mode,anchor,today,exams);
    return `<section class="calendar-canvas" aria-label="考试日历" data-calendar-mode="${mode}">
      ${calendarHeader(D,today,exams)}
      ${D.data.warning?`<p class="notice">${esc(D.data.warning)}</p>`:''}
      <div class="calendar-split">
        <div class="calendar-pane">${body}</div>
        ${sidebar(D,today,exams)}
      </div>
    </section>`;
  }
  const examAttrs=e=>`data-desk="open" data-exam="${esc(e.id)}"${slotAttr(e)}
    aria-label="${esc([entryName(e),e.date,timeLabel(e)].filter(Boolean).join(' '))}" title="${esc([entryName(e),timeLabel(e),e.submission||e.location].filter(Boolean).join(' · '))}"`;
  function monthGrid(D,today,exams){
    const saved=D.calendarWindow;
    const restore=saved?.mode===D.mode&&saved.anchor===D.anchor;
    const first=restore?saved.start:D.mode==='four'?firstDay(D.anchor||today):firstDay(D.month+'-01');
    const rows=restore?saved.rows:D.mode==='four'?4:monthDays(D.month).length/7;
    return `<div class="calendar-weekdays">${weekNames.map(x=>`<span>周${x}</span>`).join('')}</div>
      <div class="exam-month-grid" tabindex="0" aria-label="上下滚动浏览考试日期" data-start="${first}" data-rows="${rows}" style="--rows:${rows}">
        <div class="calendar-track">${Array.from({length:rows},(_,i)=>weekMarkup(D,today,moveDate(first,7*i),first,exams)).join('')}</div>
        <div class="period-empty">这段时间没有考试</div></div>`;
  }
  function cellTime(exam){
    if(exam.date_end)return '至 '+label(exam.date_end);
    const action=exam.time_type==='deadline'?'截止':category(exam)==='考试'?'开考':'开始';
    return moment(exam)?moment(exam)+' '+action:action+'时间待定';
  }
  function remainingItems(hidden){
    const deadlines=hidden.filter(e=>e.time_type==='deadline').length;
    if(deadlines===hidden.length)return `另 ${deadlines} 项截止`;
    if(deadlines)return `另 ${hidden.length} 项 · ${deadlines} 截止`;
    return `另 ${hidden.length} 项`;
  }
  function weekMarkup(D,today,monday,first,rows=visibleExams(D)){
    return `<div class="calendar-week" data-monday="${monday}">${Array.from({length:7},(_,i)=>{
        const date=moveDate(monday,i);
        const scheduled=onDate(rows,date),now=date===today;
        // An exam period gets one progress bar, including when it began before this view.
        const exams=scheduled.filter(e=>e.date===date||(date===first&&e.date<date));
        const daysLeft=distance(date,today);
        const dayButton=`data-desk="${scheduled.length?'day':'add'}" data-date="${date}"`;
        const outside=D.mode==='month'&&date.slice(0,7)!==D.month;
        const countdown=dateBadge(exams,date,today);
        const four=D.mode==='four';
        const more=exams.length>2 && (four?remainingItems(exams.slice(2)):'+'+(exams.length-2));
        return `<div class="month-cell ${now?'is-today':''} ${outside?'is-outside':''} ${daysLeft<0?'is-past':''}" ${now?'aria-current="date"':''}>
          <button class="cell-date" ${dayButton} data-short="${Number(date.slice(5,7))}月${Number(date.slice(8))}日" aria-label="${date} ${countdown?'距考试还有 '+daysLeft+' 天，':''}${scheduled.length?'查看考试':'添加考试'}">
            ${date.endsWith('-01')?`<small>${Number(date.slice(5,7))}月</small>`:''}<span>${Number(date.slice(8))}</span>
            ${countdown}</button>
          <div class="day-exams">${exams.slice(0,2).map(e=>`<button ${examAttrs(e)} class="day-exam">
            <strong>${esc(cellName(e))}${!four&&e.date_end?' · 至 '+esc(label(e.date_end)):''}</strong>
            ${four?`<span class="day-exam-time">${esc(cellTime(e))}</span>`:''}
            ${meter(e.progress?.percent??0,'复习完成度')}</button>`).join('')}
          </div>
          ${exams.length>2?`<button class="day-more" ${dayButton} aria-label="查看 ${date} 全部考试${four?'，'+more:''}">${more}</button>`:''}
        </div>`;
      }).join('')}</div>`;
  }
  function yearGrid(anchor,today,rows){
    const year=anchor.slice(0,4);
    return `<div class="calendar-year-grid">${Array.from({length:12},(_,i)=>{
      const ym=year+'-'+String(i+1).padStart(2,'0');
      const dates=monthDays(ym).filter(d=>d.startsWith(ym));
      return `<section class="year-month"><button class="year-title" data-desk="calendar-mode" data-mode="month" data-date="${ym}-01">${i+1} 月</button>
        <div class="year-days">${weekNames.map(n=>`<span>${n}</span>`).join('')}
        ${dates.map((date,index)=>{
          const exams=onDate(rows,date);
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
    const start=minutes(moment(e)),end=e.end&&minutes(e.end);
    if(e.time_type==='deadline')return start;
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
      const start=minutes(moment(exam)),end=Math.max(start+45,examEnd(exam));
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
  function timeline(mode,anchor,today,exams){
    const week=mode==='week',first=week?firstDay(anchor):anchor;
    const dates=Array.from({length:week?7:1},(_,i)=>moveDate(first,i));
    const rows=dates.map(d=>onDate(exams,d));
    const floating=rows.map(list=>list.filter(e=>!moment(e)||e.date_end));
    const timed=rows.map(list=>timeSlots(list.filter(e=>moment(e)&&!e.date_end)));
    const hours=Array.from({length:24},(_,i)=>i);
    const dayColumn=(date,i)=>`<div class="time-lane" data-date="${date}">
      ${timed[i].map(({exam:e,lane,start,end,width})=>`<button class="timeline-event" ${examAttrs(e)}
        style="--start:${start};--end:${Math.min(1440,end)};--lanes:${width};--lane:${lane}">
        <strong>${esc(week?e.slotLabel||e.course:entryName(e))}</strong>
        <time>${esc(timeLabel(e))}${!week&&e.duration?' · '+esc(e.duration):''}</time>
        ${!week&&e.location?`<span>${esc(e.location)}</span>`:''}</button>`).join('')}
      ${date===today?'<div class="now-line" aria-label="当前时间"></div>':''}</div>`;
    return `<div class="time-board ${week?'is-week':'is-day'}" style="--days:${dates.length}">
      <div class="time-row time-head"><span></span>${dates.map((date,i)=>`<button data-desk="calendar-mode" data-mode="day" data-date="${date}"
        ${date===today?'aria-current="date"':''}>${weekdays[dateAt(date).getUTCDay()]} <b>${Number(date.slice(8))}</b>${week?dateBadge(rows[i],date,today):''}</button>`).join('')}</div>
      ${floating.some(list=>list.length)?`<div class="time-row time-floating"><small>待定 / 考试期</small>${floating.map(list=>`<div>${list.map(e=>`<button class="day-exam" ${examAttrs(e)}>${esc(week?e.slotLabel||e.course:entryName(e))}</button>`).join('')}</div>`).join('')}</div>`:''}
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
    const detail=[exam.date_end?`${label(exam.date)} – ${label(exam.date_end)}`:shortDay(exam.date),timeLabel(exam)].filter(Boolean).join('  ');
    const progressHint=exam.progress?.practice?.mode==='skip'?'已设置无需练习，只统计本次已复习的笔记':'课程复习和练习复盘各占一半';
    return `<button class="countdown-entry" title="${esc(entryName(exam))} · ${progressHint}" data-desk="open" data-exam="${esc(exam.id)}"${slotAttr(exam)}>
      <span class="subject-marker" aria-hidden="true"></span>
      <span class="countdown-main"><strong>${esc(entryName(exam))}</strong><time>${esc(detail)}</time></span>
      ${days?badge(days):count?`<span class="days-left">${count}</span>`:''}
      ${meter(exam.progress?.percent??0,'复习完成度')}
    </button>`;
  }
  function home(D){
    return `<main class="calendar-home">${calendar(D,day())}</main>`;
  }
  function agenda(D){
    const today=day(),{groups,past}=root.ExamPreparation.agendaGroups(visibleExams(D),today);
    const upcoming=Array.from(groups.values()).flat();
    modalContent('全部考试',`<div class="day-menu" data-agenda>
      ${upcoming.map(e=>entry(e,today)).join('')}
      ${past.length?`<details class="past-exams"><summary>${icon('chevron-right')}已结束</summary>${past.map(e=>entry(e,today)).join('')}</details>`:''}
      <div class="modal-actions"><button class="quiet-action" data-desk="formula">${icon('circle-help')}复习完成度</button>
        <button class="outline-button" data-desk="add">${icon('plus')}添加考试</button></div></div>`);
  }
  function dayMenu(D,date){
    modalContent(shortDay(date),`<div class="day-menu">${onDate(visibleExams(D),date).map(e=>entry(e,day())).join('')}
      <div class="modal-actions"><button class="outline-button" data-desk="add" data-date="${date}">${icon('plus')}添加考试</button></div></div>`);
    modal.querySelectorAll('[data-desk="open"]').forEach(el=>el.addEventListener('click',()=>modal.close()));
  }
  function edit(...args){return root.ExamEditor.edit(...args);}
  const targetLabel=p=>{
    if(p?.mode==='skip')return '无需练习';
    if(p?.mode==='done')return '已手动完成';
    const labels={choice:'选择',blank:'填空',written:'书面作答',essay:'写作',code:'编程',any:'题目'};
    return Object.entries(p?.targets||{}).map(([key,total])=>`${labels[key]} ${p.matched[key]||0}/${total}`).join(' · ')||
      (p?.done?'已复盘 1 套':'完整复盘 1 套');
  };
  function examHeader(back=false){
    const header=modal.querySelector('.modal-head');
    header.classList.add('exam-header');
    const title=header.querySelector('h2');
    title.tabIndex=-1;
    title.focus({preventScroll:true});
    const button=header.querySelector('[data-action=close-modal]');
    button.classList.replace('icon-button','outline-button');
    if(back){
      button.textContent='返回';
      button.setAttribute('aria-label','返回考试详情');
    }else button.append('关闭');
    return header;
  }
  function details(exam,previous=null,slotKey){
    const D=root.StudyDesktop.data;
    const saved=D.activeSlot?.id===exam.id?D.activeSlot.key:null;
    let activeKey=slotView(exam,slotKey||previous?.slotKey||saved).slotKey;
    if(activeKey)D.activeSlot={id:exam.id,key:activeKey};
    const name=root.ExamPreparation.examTitle(exam).replace(/^(期末|期中)(?=$|（补考）$)/,'$1考试');
    modalContent([root.ExamPreparation.code(exam.course)||exam.course,name].join(' · '),info(exam,activeKey));
    const dialog=modal.querySelector('.exam-info');
    const schedule=dialog.querySelector('.exam-schedule');
    schedule.addEventListener('click',event=>{
      const option=event.target.closest('[data-step-key]');
      if(!option)return;
      activeKey=option.dataset.stepKey;
      D.activeSlot={id:exam.id,key:activeKey};
      schedule.innerHTML=scheduleMarkup(exam,activeKey);
      schedule.scrollTop=0;
      schedule.querySelector('summary')?.focus({preventScroll:true});
      icons();
    });
    const header=examHeader();
    const tools=dialog.querySelector('.exam-tools');
    header.insertBefore(tools,header.querySelector('[data-action=close-modal]'));
    const weight=dialog.querySelector('.exam-weight');
    if(weight)header.querySelector('h2').append(weight);
    const tabs=[...dialog.querySelectorAll('[role=tab]')];
    const panels=[...dialog.querySelectorAll('[role=tabpanel]')];
    const reader=noticeReader(panels[1],exam,previous?.notice);
    function select(index){
      tabs.forEach((tab,i)=>{
        tab.setAttribute('aria-selected',String(i===index));
        tab.tabIndex=i===index?0:-1;
        panels[i].hidden=i!==index;
      });
      if(tabs[index].dataset.detailTab==='notices')reader?.show();
    }
    tabs.forEach((tab,i)=>{
      tab.onclick=()=>select(i);
      tab.onkeydown=event=>{
        const n=tabs.length;
        const target={ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n,Home:0,End:n-1}[event.key];
        if(target===undefined)return;
        event.preventDefault();select(target);
        tabs[target].focus({preventScroll:true});
      };
    });
    select(previous?.index??0);
    if(previous){
      if(previous.notice)reader?.restore();
      panels.forEach((panel,i)=>{panel.scrollTop=previous.scroll[i];});
      dialog.querySelector('.exam-schedule').scrollTop=previous.scheduleTop;
      if(previous.keyboard)tools.querySelector(previous.trigger).focus({preventScroll:true});
    }
    tools.addEventListener('click',event=>{
      const source=event.target.closest('[data-exam-sources]');
      if(!source&&!event.target.closest('[data-desk=edit]'))return;
      event.stopPropagation();
      const state={slotKey:activeKey,trigger:source?'[data-exam-sources]':'[data-desk=edit]',keyboard:event.detail===0,
        index:tabs.findIndex(t=>t.tabIndex===0),scroll:panels.map(p=>p.scrollTop),
        scheduleTop:dialog.querySelector('.exam-schedule').scrollTop,
        notice:reader?.snapshot()};
      // Keep the same native dialog open so the underlying workspace never flashes.
      const events=new AbortController();
      function back(){
        events.abort();
        const updated=root.StudyDesktop.data.data.exams.find(e=>e.id===exam.id);
        if(updated)details(updated,state);
        else modal.close();
      }
      if(source)modalContent('信息来源',sourceDetails(slotView(exam,activeKey)));
      else edit(exam,'',back,activeKey);
      examHeader(true);
      for(const button of modal.querySelectorAll('[data-action=close-modal]')){
        button.onclick=e=>{e.stopPropagation();back();};
      }
      modal.addEventListener('keydown',e=>{
        if(e.key!=='Escape'||e.isComposing||e.defaultPrevented)return;
        e.preventDefault();back();
      },{signal:events.signal});
      modal.addEventListener('cancel',e=>{
        if(e.cancelable){e.preventDefault();back();}
        else modal.addEventListener('close',back,{once:true});
      },{signal:events.signal});
      modal.addEventListener('close',()=>{if(!modal.open)events.abort();},{signal:events.signal});
    });
  }
  function sourceDetails(exam){
    const groups=new Map();
    for(const key of Object.keys(fields)){
      if(!exam[key])continue;
      const ref=exam.references?.[key];
      const name=ref?.source||exam.field_sources?.[key]||(exam.manual?.includes(key)?'手动填写':
        exam.origin==='ebridge'?'e-Bridge · Examination Timetable':'');
      if(!name)continue;
      if(!groups.has(name))groups.set(name,{fields:[],quotes:new Set()});
      const group=groups.get(name);
      group.fields.push(fields[key]);
      if(ref?.evidence)group.quotes.add(ref.evidence);
      for(const basis of ref?.basis||[]){
        if(!basis.source||!basis.evidence)continue;
        if(!groups.has(basis.source))groups.set(basis.source,{fields:[],quotes:new Set()});
        const support=groups.get(basis.source);
        if(!support.fields.includes(fields[key]))support.fields.push(fields[key]);
        support.quotes.add(basis.evidence);
      }
    }
    if(exam.evidence)groups.set('考核原文',{fields:[],quotes:new Set([exam.evidence])});
    return `<div class="source-sheet">${[...groups].map(([name,group])=>`<article>
        <strong>${esc(name)}</strong><small>${esc(group.fields.join('、'))}</small>
        ${[...group.quotes].map(q=>`<blockquote>${esc(q)}</blockquote>`).join('')}</article>`).join('')||
        '<p class="school-help">这场考核还没有关联学校原文。</p>'}</div>`;
  }
  function relatedNotices(exam){
    const code=root.ExamPreparation.code(exam.course);
    const stamp=row=>{
      const v=String(row.updated||row.updated_at||row.published_at||'');
      return /^\d{10,13}$/.test(v)?Number(v)*(v.length===10?1000:1):Date.parse(v)||0;
    };
    return (root.StudyDesktop.data.data.resources||[]).filter(r=>r.kind==='notice'&&root.ExamPreparation.code(r.course)===code&&
      (!r.review_status||r.review_status==='related')&&(r.exam_id===exam.id||r.exam_ids?.includes(exam.id))).sort((a,b)=>stamp(b)-stamp(a));
  }
  const noticeRequests=new Map();
  function noticeList(notices){
    if(!notices.length)return '<p class="notice-empty">还没有与本场考核相关的公告</p>';
    const chinese=(document.documentElement?.lang||'zh').startsWith('zh');
    const english=text=>/[a-z]{3}/i.test(text)&&(!/[\u3400-\u9fff]/.test(text)||/[a-z]{3,}\s+[a-z]{3,}/i.test(text));
    const rows=[],articles=[];
    notices.forEach((notice,i)=>{
      const title=esc(notice.title||'课程公告');
      const time=esc(postedAt(notice.updated||notice.updated_at||notice.published_at));
      const original=notice.body||notice.summary||'';
      const confirmed=notice.review_status==='related'&&notice.zh;
      const translate=chinese&&(english(notice.title)||(!confirmed&&english(original)));
      const bilingual=translate||chinese&&confirmed&&original;
      const body=confirmed||(!english(original)?original:'');
      rows.push(`<button type="button" data-notice-id="${esc(notice.id)}" aria-current="${!i}" aria-controls="teacher-post-${i}">
        <strong>${title}</strong><time>${time}</time></button>`);
      articles.push(`<article class="teacher-post" id="teacher-post-${i}" ${i?'hidden':''} ${translate?'data-translate':''}>
        <header><button class="quiet-action notice-back" type="button" data-list>${icon('chevron-left')}全部提醒</button>
          <time>${time}</time>
          ${bilingual?'<button type="button" class="quiet-action" data-original aria-pressed="false">查看原文</button>':''}</header>
        <div class="notice-letter" tabindex="0">
          <h3>${title}</h3>
          <div role="status" hidden><span></span><button type="button" class="outline-button" data-retry hidden>重试</button></div>
          ${bilingual?`<p data-zh>${esc(body)}</p>`:''}
          <p data-en ${bilingual?'hidden':''}>${esc(original||notice.zh||'正文尚未同步。')}</p>
        </div>
      </article>`);
    });
    return `<nav class="notice-list" aria-label="老师提醒列表">${rows.join('')}</nav>${articles.join('')}`;
  }

  function noticeReader(panel,exam,previous){
    const list=panel.querySelector('.notice-list');
    if(!list)return;
    const rows=[...list.querySelectorAll('button')],posts=[...panel.querySelectorAll('.teacher-post')];
    const titles=rows.map(row=>row.querySelector('strong').textContent);
    const etag=root.StudyDesktop.data.data.etag;
    let current=Math.max(0,rows.findIndex(row=>row.dataset.noticeId===previous?.id));
    let pendingScroll=previous?.id===rows[current].dataset.noticeId&&!previous.original?previous.top:0;
    const narrow=()=>root.matchMedia('(max-width:680px)').matches;
    function language(i,original){
      const post=posts[i],button=post.querySelector('[data-original]');
      if(!button)return;
      button.setAttribute('aria-pressed',String(original));
      button.textContent=original?'查看中文':'查看原文';
      post.querySelector('[data-en]').hidden=!original;
      post.querySelector('[data-zh]').hidden=original;
      post.querySelector('h3').textContent=original?titles[i]:rows[i].querySelector('strong').textContent;
      post.querySelector('[role=status]').hidden=original||!post.dataset.status;
    }
    async function translate(i){
      const post=posts[i];
      if(!post.hasAttribute('data-translate'))return;
      post.removeAttribute('data-translate');
      const status=post.querySelector('[role=status]'),retry=status.querySelector('button');
      const original=()=>post.querySelector('[data-original]').getAttribute('aria-pressed')==='true';
      const payload={id:rows[i].dataset.noticeId,exam_id:exam.id,etag};
      const key=JSON.stringify(payload);
      post.dataset.status='loading';
      status.hidden=original();
      status.querySelector('span').textContent='AI 正在翻译…';
      retry.hidden=true;
      try{
        if(root.ExamRoom?.active())throw Error('作答期间请查看原文，交卷后可使用 AI 翻译。');
        if(!noticeRequests.has(key)){
          const request=api('/api/exams/notice-translation',payload).finally(()=>noticeRequests.delete(key));
          noticeRequests.set(key,request);
        }
        const result=await noticeRequests.get(key);
        if(!post.isConnected)return;
        for(const [j,row] of rows.entries()){
          const subject=i===j?result.title:result.subjects?.[row.dataset.noticeId];
          if(subject&&(j===i||posts[j].hasAttribute('data-translate')))row.querySelector('strong').textContent=subject;
        }
        post.querySelector('[data-zh]').textContent=result.body||'正文尚未同步。';
        delete post.dataset.status;
        language(i,original());
        if(i===current&&pendingScroll&&!original()){
          post.querySelector('.notice-letter').scrollTop=pendingScroll;
          pendingScroll=0;
        }
      }catch(error){
        post.dataset.status='failed';
        status.querySelector('span').textContent=error.message||'AI 翻译未完成';
        retry.hidden=false;
      }
    }
    function show(){
      rows.forEach((row,i)=>{
        row.setAttribute('aria-current',String(i===current));
        posts[i].hidden=i!==current;
      });
      if(!panel.hidden)translate(current);
    }
    panel.addEventListener('click',event=>{
      const button=event.target.closest('button');
      if(!button)return;
      if(button.hasAttribute('data-notice-id')){
        if(current!==rows.indexOf(button))pendingScroll=0;
        current=rows.indexOf(button);
        panel.classList.add('reading-notice');
        show();
        if(narrow())posts[current].querySelector('[data-list]').focus({preventScroll:true});
      }else if(button.hasAttribute('data-list')){
        panel.classList.remove('reading-notice');
        rows[current].focus({preventScroll:true});
      }else if(button.hasAttribute('data-original')){
        pendingScroll=0;
        language(current,button.getAttribute('aria-pressed')!=='true');
      }else if(button.hasAttribute('data-retry')){
        posts[current].setAttribute('data-translate','');
        translate(current);
      }
    });
    if(previous){
      panel.classList.toggle('reading-notice',previous.reading);
      language(current,previous.original);
    }
    return {show,restore(){
      list.scrollTop=previous.listTop;
      posts[current].querySelector('.notice-letter').scrollTop=previous.top;
    },snapshot:()=>({id:rows[current].dataset.noticeId,reading:panel.classList.contains('reading-notice'),
      original:!!posts[current].querySelector('[data-original][aria-pressed=true]'),listTop:list.scrollTop,
      top:posts[current].querySelector('.notice-letter').scrollTop})};
  }
  // Project the same task onto each of its dates. Only the task ID can own
  // a study workspace. The optional key selects a step within its details.
  function slotView(task,key){
    const slots=task.arrangements;
    if(!slots?.length)return task;
    const step=slots.find(s=>s.key===key)||slots[0];
    return {...task,...step,id:task.id,slotKey:step.key,slotLabel:step.label,
      references:{...task.references,...step.references},field_sources:{...task.field_sources,...step.field_sources},
      manual:[...(task.manual||[]),...(step.manual||[])]};
  }
  function calendarEntries(task){
    return task.arrangements?.length?task.arrangements.map(s=>slotView(task,s.key)):[task];
  }
  const slotAttr=e=>e.slotKey?` data-slot="${esc(e.slotKey)}"`:'';
  const entryName=e=>[pathLabel(e),e.slotLabel].filter(Boolean).join(' · ');
  const cellName=e=>e.slotLabel?root.ExamPreparation.code(e.course)+' '+e.slotLabel:pathLabel(e);
  function category(task){
    // Legacy rows have no category. A deadline alone does not make a quiz homework.
    if(task.assessment_type)return /测验|考试|笔试|quiz|exam/i.test(task.assessment_type)?'考试':task.assessment_type;
    if(/报告|report/i.test(task.title))return '报告';
    if(/项目|project/i.test(task.title)||task.arrangements?.length>1)return '项目';
    if(/测验|考试|期末|期中|quiz|exam|test/i.test(task.title))return '考试';
    return task.time_type==='deadline'||/作业|coursework|assignment/i.test(task.title)?'作业':'考试';
  }
  function contentLabels(type){
    if(type==='考试')return {heading:'考试大纲',names:{question_types:'题型与题量',scope:'考试范围',requirements:'考试规则'}};
    const label=type==='报告'?'报告':type==='项目'?'项目':type==='作业'?'作业':'任务';
    return {heading:label+'要求',names:{scope:label==='报告'?'报告主题':label+'内容',
      question_types:'任务形式',requirements:'提交要求',scoring:'评分标准'}};
  }
  function stepSelector(task,current){
    const slots=task.arrangements;
    if(!slots?.length)return '';
    if(slots.length===1)return current.slotLabel?`<strong>${esc(current.slotLabel)}</strong>`:'';
    const index=slots.findIndex(s=>s.key===current.slotKey);
    return `<details class="exam-steps"><summary><strong>${esc(current.slotLabel)}</strong>
      <span>第 ${index+1} / ${slots.length} 次安排</span>
      <span class="step-toggle"><span>查看全部</span><span>收起安排</span>${icon("chevron-down")}</span></summary>
      <div class="step-list">${slots.map((slot,i)=>`<button type="button" data-step-key="${esc(slot.key)}" aria-current="${i===index}"><span>${i+1}</span><strong>${esc(slot.label)}</strong><time>${esc(root.ExamPreparation.when(slot))}</time></button>`).join("")}</div>
    </details>`;
  }
  function entryLink(value){
    if(!value)return '';
    try{
      const url=new URL(value);
      if(url.protocol==='https:'&&!url.username&&!url.password)
        return `<a class="exam-entry-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer" title="${esc(url.href)}">打开入口 ${icon('arrow-up-right')}</a>`;
    }catch{}
    return '';
  }
  const present=value=>value&&!/^(?:[-–—/]+|n\/?a|null|none|无)$/i.test(value.trim());
  function scheduleMarkup(task,key){
    const exam=slotView(task,key);
    const deadline=exam.time_type==='deadline'||(!exam.time_type&&exam.due_time);
    const fact=(glyph,label,value,small='',style='',action='')=>`<div class="schedule-fact ${style}" title="${esc(label)}">
      ${icon(glyph)}<span class="visually-hidden">${esc(label)}</span><strong>${esc(value)}</strong>${small?`<small>${esc(small)}</small>`:''}${action}</div>`;
    const fullDate=value=>value?`${value.slice(0,4)}年${Number(value.slice(5,7))}月${Number(value.slice(8,10))}日`:'';
    const date=exam.date?[exam.date,exam.date_end].filter(Boolean).map(fullDate).join(' – '):'';
    const weekday=exam.date&&!exam.date_end?weekdays[dateAt(exam.date).getUTCDay()]:'';
    const interval=exam.start&&exam.end?exam.start+' – '+exam.end:exam.start?exam.start+' 开始':exam.end?exam.end+' 结束':'';
    const length=present(exam.duration)?exam.duration:'';
    const timing=[length,exam.admission&&exam.admission+' 入场'].filter(Boolean).join(' · ');
    const published=[fullDate(exam.release_date),exam.release_time].filter(Boolean).join(' ');
    const release=published?published+' 发布':exam.release_note;
    const period=exam.period_days?'期限 '+exam.period_days+' 天':'';
    const parts=[];
    if(deadline){
      const due=[date,exam.due_time].filter(Boolean).join(' ');
      parts.push(fact('calendar-days','截止时间',due?due+' 截止':'截止时间待定',[weekday,length].filter(Boolean).join(' · ')));
      if(release||period)parts.push(fact('history','发布与期限',release||period,[published&&exam.release_note,release&&period].filter(Boolean).join(' · '),'minor'));
    }else{
      if(date||!exam.timing)parts.push(fact('calendar-days','考试日期',date||'日期待定',weekday));
      if(interval||timing)parts.push(fact('clock','考试时段',interval||'时刻待定',timing,'clock'));
    }
    const place=[],link=entryLink(exam.online_url);
    if(present(exam.location))place.push(fact('map-pin','地点',exam.location));
    if(present(exam.seat))place.push(fact('armchair','座位','座位 '+exam.seat));
    if(present(exam.submission)||link){
      const platform=present(exam.submission)&&exam.submission!==exam.online_url?exam.submission:'线上';
      place.push(fact('monitor','平台或提交方式',platform,'','',link));
    }
    // Keep the original generic exam week in sources once a personal date is known.
    const genericWeek=exam.date&&!exam.date_end&&!exam.manual?.includes('timing')&&
      (exam.origin==='ebridge'||exam.field_sources?.date?.includes('Examination Timetable'))&&
      exam.field_sources?.timing?.includes('Programme Assessment Calendar')&&
      /^期末考试周\s*[（(][\d年月日\s至到–—~～\-]+[）)]。?$/.test(exam.timing);
    return `${stepSelector(task,exam)}
      ${parts.length?`<div data-schedule-section="time">${parts.join('')}</div>`:''}
      ${exam.timing&&!genericWeek?`<p class="schedule-note">${esc(exam.timing)}</p>`:''}
      ${place.length?`<div data-schedule-section="place">${place.join('')}</div>`:''}
      ${task.component_rule?`<p class="schedule-note">${esc(task.component_rule)}</p>`:''}`;
  }
  function info(exam,key){
    const {heading,names}=contentLabels(category(exam));
    const rows=Object.keys(names).filter(k=>exam[k]&&!/^(?:未提及|未说明|未提供|暂未获取|[-–—/]+|n\/?a)$/i.test(exam[k].trim())).map(k=>
      `<div><dt>${names[k]}</dt><dd>${esc(exam[k])}</dd></div>`).join('');
    const notices=relatedNotices(exam);
    const tabs=[['assessment',heading],['notices','老师提醒']];
    const tool=(name,glyph,attrs)=>`<button type="button" class="icon-button" ${attrs} title="${name}" aria-label="${name}" data-exam="${esc(exam.id)}">${icon(glyph)}</button>`;
    const component=exam.component_weight?`${exam.component||'系列'}合计 ${exam.component_weight}`:exam.component;
    const weight=[exam.weight&&(component?'本次 ':'占比 ')+exam.weight,component].filter(Boolean).join(' · ');
    return `<div class="exam-info">
      ${weight?`<small class="exam-weight">${esc(weight)}</small>`:''}
      <div class="exam-tools">${tool('查看信息来源','file-search','data-exam-sources')}
        ${tool('编辑考试','pencil','data-desk="edit"')}
        ${tool('重新同步学校信息','refresh-cw','data-desk="check"')}</div>
      <div class="exam-schedule" role="group" aria-label="时间与地点">
        ${scheduleMarkup(exam,key)}
      </div>
      <div class="exam-detail-bar">
        <div role="tablist" aria-label="考试详情">${tabs.map(([id,name],i)=>
          `<button type="button" id="exam-tab-${id}" role="tab" data-detail-tab="${id}" aria-controls="exam-panel-${id}" aria-selected="${!i}" tabindex="${i?-1:0}">${name}</button>`).join('')}</div>
      </div>
      <section id="exam-panel-assessment" role="tabpanel" aria-labelledby="exam-tab-assessment" tabindex="0">
        ${rows?`<dl class="exam-rows exam-assess-rows">${rows}</dl>`:`<p class="notice-empty">暂未获取${heading}</p>`}
      </section>
      <section id="exam-panel-notices" role="tabpanel" aria-labelledby="exam-tab-notices" tabindex="0" hidden>${noticeList(notices)}</section>
    </div>`;
  }
  Object.assign(base,{home,agenda,details,edit,info,relatedNotices,sourceDetails,meter,targetLabel,navigate,dayMenu,monthDays,counts,onDate,tick,fields,postedAt,movePeriod,firstDay,timeSlots,titleFor,moveDate,weekMarkup,visibleExams,toggleResits,slotView,calendarEntries,category,contentLabels,examHeader});
})(typeof window==='undefined'?null:window);
