/* A review is a draft of choices over a single, versioned set of originals. */
(function(root){
  'use strict';
  const list=x=>Array.isArray(x)?x:[];
  const unique=items=>[...new Set(items.filter(Boolean))];
  const labels={handbook:'课程手册',exam:'新增考试',arrangements:'新增安排',notice:'老师通知',material:'课件',quiz:'在线测验',paper:'历年真题',catalog:'真题库入口'};
  const field=c=>root.ExamCalendar.fields[c.field]||labels[c.kind]||c.field||'考试信息';
  const timeFields=['date','due_time','start','admission','end','release_date','release_time','period_days','duration'];
  const needsChoice=c=>c.kind==='schedule'||c.alternative_id||c.kind==='field'&&c.before&&
    [...timeFields,'location','submission','online_url','seat'].includes(c.field);
  const automatic=c=>!c.locked&&!c.review_only&&!needsChoice(c);
  const ids=c=>c.options?c.options.map(o=>o.id):[c.id,c.alternative_id].filter(Boolean);
  const has=(p,c)=>ids(c).some(id=>p.selected.has(id));
  const short=(v,n=86)=>{const s=String(v||'').replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'…':s;};
  function dateText(value){
    const m=String(value||'').match(/^(\d{4})-(\d\d)-(\d\d)/);
    if(!m)return '';
    return (+m[1]===new Date().getFullYear()?'':m[1]+' 年 ')+Number(m[2])+' 月 '+Number(m[3])+' 日';
  }
  const clock=v=>v.time_type==='deadline'?[v.due_time,'截止'].filter(Boolean).join(' '):[v.start,v.end].filter(Boolean).join('–');
  function schedule(v){
    return [v.label,v.date||v.timing||'日期待定',clock(v),v.location,v.seat&&v.seat!=='-'&&'座位 '+v.seat,
      v.submission,v.online_url,v.duration,v.admission&&'入场 '+v.admission,
      (v.release_date||v.release_time)&&[v.release_date,v.release_time,'发布'].filter(Boolean).join(' '),
      v.release_note,v.period_days&&'期限 '+v.period_days+' 天'].filter(Boolean).join(' · ');
  }
  function excerpt(c,value){
    if(!value)return '未填写';
    if(c.kind==='field')return value;
    if(c.kind==='handbook')return list(value.entries).map(e=>e.evidence).join('\n\n');
    if(c.kind==='arrangements')return list(value).map(schedule).join('\n');
    if(c.kind==='exam')return [[value.assessment_type,value.component,value.component_weight&&'项目合计 '+value.component_weight,
      value.component_rule,value.weight&&'本次 '+value.weight].filter(Boolean).join(' · '),
      ...(value.arrangements||[value]).map(schedule),value.question_types,value.scope,value.requirements,
      value.instructions,value.scoring].filter(Boolean).join('\n');
    if(c.kind==='notice')return value.status==='unrelated'?'移出老师提醒，保留公告原文。':
      [list(c.targets).join('、'),value.zh||value.body].filter(Boolean).join('\n');
    return [value.module,value.year,value.updated,value.activity==='folder'?'文件夹':'',value.access==='personal'?'仅供个人学习':''].filter(Boolean).join(' · ');
  }
  function description(c){
    if(c.addition)return c.addition;
    if(c.component_change)return c.component_change.after+'合计占课程总评的 '+c.after+'。';
    if(c.kind==='field')return field(c)+' · '+(c.before?short(c.before,32)+' → ':'')+short(c.after,52);
    if(c.kind==='exam')return '新增 · '+(c.after.arrangements||[c.after]).map(schedule).join(' · ');
    if(c.kind==='arrangements')return (c.locked?'替换原安排 · ':'新增安排 · ')+excerpt(c,c.after);
    return c.title;
  }
  function groupsFor(items,exams){
    const map=new Map();
    for(const c of items){
      const key=c.exam_id||c.course||'图书馆';
      if(!map.has(key))map.set(key,[]);
      map.get(key).push(c);
    }
    return [...map.values()].map((items,index)=>{
      const first=items[0],exam=exams.find(e=>e.id===first.exam_id)||items.find(c=>c.kind==='exam')?.after;
      const name=exam?.title==='测验'&&first.title?.endsWith('随堂测验')?'随堂测验':exam?.title||first.title;
      const title=first.exam_id?[first.course,name].filter(Boolean).join(' · '):first.course||'图书馆';
      const stamp=exam?.date_end||exam?.date||'';
      const past=!!stamp&&stamp<new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
      let note;
      if(items.length===1)note=description(first);
      else if(first.exam_id)note=unique(items.map(c=>c.kind==='field'?field(c):description(c))).join('、');
      else note=unique(items.map(c=>c.kind)).map(k=>labels[k]+' '+items.filter(c=>c.kind===k).length).join(' · ');
      const attention=items.some(c=>c.locked||c.review_only);
      return {index,title,items,past,stamp,exam:!!first.exam_id,quiz:/测验|quiz/i.test(name),attention,note:short(note)};
    });
  }
  function prepare(raw,exams,prior){
    const p={...raw,changes:list(raw.changes),record:list(raw.record),partial:unique(list(raw.partial)),
      school_report:raw.school_report||{}, selected:new Set(),kept:new Set(),page:'main',scroll:0};
    p.downloads=raw.school_report?.downloads||raw.downloads||{};
    p.conflicts=p.changes.filter(needsChoice);
    p.groups=groupsFor(p.changes.filter(c=>!needsChoice(c)),exams);
    // Store only decisions, never contents or session credentials. A changed
    // proposal has a different id and can't inherit permission to overwrite.
    const previous=new Set(list(prior?.changes).map(c=>c.id));
    for(const c of p.changes){
      if(previous.has(c.id)){
        for(const id of ids(c))if(prior.selected.has(id))p.selected.add(id);
        if(prior.kept.has(c.id))p.kept.add(c.id);
      }else if(automatic(c))p.selected.add(c.id);
    }
    return p;
  }
  function summary(p){
    const messages=[],waiting=list(p.school_report.awaiting_ai);
    if(p.conflicts.length)messages.push(p.conflicts.length+' 项待确认');
    else if(p.changes.length)messages.push(p.changes.length+' 项待更新');
    if(waiting.length)messages.push(waiting.length+' 门未完成');
    else if(p.downloads.failed)messages.push(p.downloads.failed+' 项待下载');
    return messages.join('，')||'查看同步结果';
  }
  function parentFor(p,c){
    return p.changes.find(item=>item!==c&&c.exam_id&&item.exam_id===c.exam_id&&
      (item.kind==='exam'||item.kind==='arrangements'&&item.after.some(s=>s.key===c.slot_key)));
  }
  function choose(p,c,on,id=c.id){
    if(on){
      const parent=parentFor(p,c);
      if(parent&&!has(p,parent)){
        if(parent.locked){toast('请先核对并勾选该任务的新安排。');return;}
        p.selected.add(parent.id);
      }
    }
    for(const key of ids(c))p.selected.delete(key);
    p.kept.delete(c.id);
    if(on){
      if(id)p.selected.add(id);
      else p.kept.add(c.id);
    }else if(c.kind==='exam'||c.kind==='arrangements'){
      for(const child of p.changes)if(parentFor(p,child)===c)choose(p,child,false);
    }
  }
  function postponed(p){
    return p.changes.filter(c=>(needsChoice(c)||c.review_only||c.locked)&&!p.kept.has(c.id)&&!has(p,c)&&
      (!parentFor(p,c)||has(p,parentFor(p,c)))).map(c=>c.id);
  }
  const button=(action,label,css='outline-button',attrs='')=>`<button type="button" class="${css}" data-school="${action}" ${attrs}>${label}</button>`;
  const arrow=()=>icon('chevron-right');
  const disclosure=(label,html)=>`<details class="sync-disclosure"><summary>${arrow()}${esc(label)}</summary>${html}</details>`;
  const para=text=>`<p>${esc(text)}</p>`;
  const section=(title,body)=>`<section class="sync-block"><h3>${esc(title)}</h3>${body}</section>`;
  function warning(p){
    const report=p.school_report,waiting=list(report.awaiting_ai),downloads=p.downloads;
    const flags=[],notes=[];
    if(waiting.length){
      const timedOut=waiting.every(code=>p.partial.some(s=>s.startsWith(code+' · AI')&&s.includes('超时')));
      flags.push(waiting.length+' 门课核对'+(timedOut?'超时':'未完成'));
      notes.push(waiting.join('、'));
    }
    if(downloads.failed)flags.push(downloads.failed+' 项待下载');
    if(report.etd?.partial||Object.keys(p.etd_retry||{}).length)notes.push(
      Object.values(p.etd_retry||{}).includes('session')?'真题库需重新登录':'真题检索未完成');
    if(!flags.length&&notes.length)flags.push(notes.shift());
    if(!flags.length&&(p.partial.length||report.issues?.length||report.pending?.length||report.ebridge?.partial||report.lm?.partial))
      flags.push('部分资料未完整读取');
    if(!flags.length)return '';
    return button('review-issues',icon('circle-alert')+`<span><b>${esc(flags.join('，'))}</b>${notes.length?`<small>${esc(notes.join(' · '))}</small>`:''}</span>`+arrow(),'sync-warning');
  }
  function conflict(c,p){
    const timing=c.kind==='schedule'||timeFields.includes(c.field);
    const title=[c.course,c.title,c.kind!=='schedule'&&field(c)].filter(Boolean).join(' · ');
    const opts=c.options?[...c.options]:[{id:c.id,source:c.source,value:c.after,evidence:c.evidence}];
    if(c.alternative)opts.unshift({id:c.alternative_id,...c.alternative});
    const current=opts.some(o=>c.before&&o.value===c.before);
    if(c.before&&!current)opts.unshift({id:'',source:timing?'保留原时间':'保留现有记录',value:c.before});
    const original=opts.filter(o=>o.evidence).map(o=>`<strong>${esc(o.source)}</strong>${para(o.evidence)}`).join('');
    return `<fieldset class="review-choice" data-exam="${esc(c.exam_id)}" data-decision="${esc(c.id)}">
      <legend>${esc(title)}${c.locked?' · 已手动修改':''}</legend>
      ${opts.map(o=>`<label><input type="radio" name="choice-${esc(c.id)}" value="${esc(o.id)}"
        ${(o.id?p.selected.has(o.id):p.kept.has(c.id))?'checked':''}><span><b>${esc(o.value)}</b>
        <small>${esc(o.source)}${current&&o.value===c.before?' · 当前记录':''}</small></span></label>`).join('')}
      ${original?disclosure('对照学校原文',original):''}
      <div class="sync-hint"><span>${c.before?'暂缓时保留原记录。':'暂缓时此项待定。'}</span>
        ${button('review-skip','暂缓此项','text-button',`data-skip="${esc(c.id)}" ${has(p,c)||p.kept.has(c.id)?'':'hidden'}`)}</div>
    </fieldset>`;
  }
  function groupRow(group){
    const {items,index,title,note}=group;
    const replacing=items.some(c=>c.kind==='arrangements'&&c.locked);
    const hint=replacing?'已有时间或地点，展开核对替换内容':items.some(c=>c.locked)?(items.length>1?'含手动修改，展开核对':'已手动修改，勾选将覆盖'):
      group.attention?'请核对原文':'';
    const select=items.length===1&&!replacing||items.some(automatic);
    const label=`<span><b>${esc(title)}</b>${hint?`<small>${esc(hint)}</small>`:''}<span class="sync-description">${esc(note)}</span></span>`;
    return `<div class="sync-item">
      ${select?`<label class="sync-tick"><input type="checkbox" data-school-group="${index}" aria-label="${esc('选择 '+title+(hint?'，'+hint:''))}"></label>`:''}
      ${button('review-detail',label+arrow(),'sync-line',`data-school-details="${index}"`)}
    </div>`;
  }
  function intro(p){
    const codes=unique(list(p.finals).map(r=>r.course)),n=codes.length;
    if(!n)return '';
    return `<p class="sync-intro">${esc(n>4?n+' 门课':codes.join('、'))} 期末时间和考场未变。</p>`;
  }
  function renderMain(p){
    let html=intro(p)+warning(p);
    const choices=p.conflicts;
    if(choices.length)html+=choices.map(c=>conflict(c,p)).join('');
    const past=p.groups.filter(g=>g.exam&&g.past);
    const days=unique(past.map(g=>g.stamp));
    const sets=[['考试安排',p.groups.filter(g=>g.exam&&!g.past)],
      ['课程资料与通知',p.groups.filter(g=>!g.exam)],
      ['已结束的'+(past.every(g=>g.quiz)?'测验':'考核')+(days.length===1?' · '+dateText(days[0]):''),past]];
    for(const [name,rows] of sets)if(rows.length)html+=`<section class="sync-list"><h3>${esc(name)}</h3>${rows.map(groupRow).join('')}</section>`;
    if(!p.changes.length&&!p.finals?.length){
      const waiting=list(p.school_report.awaiting_ai).length;
      const noneReady=waiting&&waiting===list(p.school_report.courses).length;
      html+=`<p class="sync-empty">${noneReady?'尚未完成核对，保留原有安排。':p.confirmed?'已处理本次更新。':'已读到的考核没有新变化。'}</p>`;
    }
    return html;
  }
  function action(p){
    const n=p.selected.size+p.kept.size;
    if(!p.changes.length)return {text:'完成',disabled:false};
    if(!n)return {text:p.conflicts.length?(p.conflicts.every(c=>c.options)?'确认时间':'确认选择'):'更新所选',disabled:true};
    if(!p.selected.size&&p.kept.size)return {text:p.conflicts.length&&p.conflicts.every(c=>c.options)?'保留原时间':'保留原记录'};
    if(!p.groups.length&&p.conflicts.length===1){
      const c=p.conflicts[0];
      const o=list(c.options).find(o=>p.selected.has(o.id));
      if(o&&o.value===c.before)return {text:'保留原时间'};
      if(c.before&&o?.values?.date&&!c.before.includes(o.values.date))return {text:'改到 '+dateText(o.values.date)};
      return {text:c.options?'确认时间':'确认更新'};
    }
    const add=p.changes.filter(c=>has(p,c)).every(c=>c.kind==='field'&&(!c.before||c.addition));
    return {text:(!p.kept.size&&add?'补充 ':'更新 ')+n+' 项'};
  }
  function footer(p){
    const a=action(p);
    const label=p.uncertain?.length&&!p.changes.length?'同步记录 · '+p.uncertain.length+' 条未归类':'同步记录';
    return button('review-log',icon('history')+esc(label),'text-button review-log')+
      (p.changes.length?button('close','稍后'):'')+
      button(p.confirmed?'close':'merge',a.text,'primary',a.disabled?'disabled':'');
  }

  function detailsFor(p,group,resources){
    const single=group.items.length===1;
    return group.items.map(c=>{
      const label=c.kind==='field'?field(c):c.title;
      const heading=single?'':`<label class="sync-field"><input type="checkbox" name="change" value="${esc(c.id)}" ${has(p,c)?'checked':''}>
        <b>${esc(label)}</b></label>`;
      const note=c.locked?(c.kind==='arrangements'?'勾选将替换原有的时间和地点。':'勾选将替换你手动修改的内容。'):c.review_only?'请对照学校原文，确认后再勾选。':
        c.addition?'保留原有要求，只补充这一条。':c.component_change?'只补充项目总占比，保留单次占比和现有场次。':'';
      const after=c.addition|| (c.component_change?description(c):excerpt(c,c.after));
      const before=c.before&&(c.kind!=='arrangements'||c.before.length)?excerpt(c,c.before):'';
      const source=resources.find(r=>r.id===c.source_id);
      const ref=[c.source,dateText(source?.updated)].filter(Boolean).join(' · ');
      let evidence=c.evidence||c.after?.body||'';
      if(c.component_change?.evidence&&c.component_change.evidence!==evidence)
        evidence=[evidence,c.component_change.evidence].filter(Boolean).join('\n');
      const quote=evidence?`<blockquote class="sync-quote">${ref?`<small>${esc(ref)}</small>`:''}${para(c.excerpt||evidence)}
        ${c.excerpt?disclosure('查看完整原文',para(evidence)):''}</blockquote>`:ref?`<small>${esc(ref)}</small>`:'';
      const related=p.record.filter(r=>r.exam_id===c.exam_id&&r.field&&
        (c.component_change?r.field==='timing':c.addition&&['submission','location'].includes(r.field)));
      const aside=related.length?disclosure(c.component_change?'场次说明':'保留的考场和提交方式',
        related.map(r=>para(c.component_change?r.after:field(r)+' · '+r.before)).join('')):'';
      const summary=single&&c.kind==='field'&&!c.addition&&!c.component_change?`<small>${esc(label)}</small>`:'';
      return `<article class="sync-detail">${heading}${summary}
        ${before&&!c.addition?`<small>原记录</small>${para(before)}<small>学校更新</small>`:''}
        ${after?`<p class="${single&&after.length<80?'sync-lead':'sync-value'}">${esc(after)}</p>`:''}
        ${note?`<small>${esc(note)}</small>`:''}
        ${single?quote:quote?disclosure('核对原文',quote):''}
        ${before&&c.addition?disclosure('保留的原有要求',para(before)):''}${aside}
        ${(c.locked||c.review_only)?button('review-keep',p.kept.has(c.id)?'已保留原记录，撤销':'保留原记录','text-button',`data-keep="${esc(c.id)}"`):''}
      </article>`;
    }).join('');
  }
  function log(p,coverage){
    const report=p.school_report,waiting=list(report.awaiting_ai),count=list(report.courses).length;
    const notices=p.record.filter(r=>r.kind==='translation'),other=p.record.filter(r=>r.kind!=='translation');
    const complete=list(report.courses).filter(c=>!waiting.includes(c.course)&&(c.analyzed||c.ready)).length;
    let html=count?`<p class="sync-intro">本次检查了 ${count} 门课。${complete?complete+' 门已核对。':''}${waiting.length?waiting.length+' 门未完成，沿用原安排。':''}</p>`:'';
    if(p.finals?.length)html+=section('期末时间和考场未变',p.finals.map(r=>para(r.course+'　'+dateText(r.date)+'　'+clock(r))).join(''));
    if(notices.length)html+=disclosure(notices.length+' 条通知保留原译文',para('公告原文和关联的考核未变。')+
      notices.map(r=>para(r.course+' · '+r.title)).join(''));
    if(p.uncertain?.length)html+=disclosure('未归类的公告 · '+p.uncertain.length+' 条',para('无法确定对应的考核，暂不加入老师提醒。')+
      p.uncertain.map(r=>disclosure([r.course,dateText(r.updated),r.title].filter(Boolean).join(' · '),para(r.body))).join(''));
    if(other.length)html+=disclosure('保留原有的说明',para('以下名称、措辞和辅助信息均未覆盖原记录。')+
      other.map(r=>disclosure([r.course,r.title,field(r)].filter(Boolean).join(' · '),
        para('原记录 · '+(r.before||'未填写'))+para('本次读取 · '+r.after)+(r.evidence?para(r.evidence):''))).join(''));
    html+=disclosure('其他读取情况',coverage(report)+unique([...list(report.issues),...p.partial]).map(para).join(''));
    return html;
  }
  function issues(p){
    const report=p.school_report,waiting=list(report.awaiting_ai),errors=list(p.downloads.errors);
    const etd=Object.values(p.etd_retry||{}),session=etd.includes('session');
    let html='',foot='';
    if(waiting.length){
      const details=p.partial.filter(s=>waiting.some(c=>s.startsWith(c+' · AI')));
      html+=section('考试核对',`<b>${esc(waiting.join('、'))}</b>`+para('这 '+waiting.length+' 门课沿用原有安排，重试时只核对这些课程。')+
        (details.length?disclosure('查看原因',details.map(para).join('')):''));
      foot=button('review-ai','重试 '+waiting.length+' 门课','primary');
    }
    if(p.downloads.failed){
      const reasons=unique(errors.map(e=>e.reason));
      html+=section('学校资料',`<b>${esc(p.downloads.failed)} 项原件待下载</b>`+
        reasons.map(reason=>para(errors.filter(e=>e.reason===reason).length+' 项 · '+reason)).join('')+
        (errors.length?disclosure('查看对应课程',errors.map(e=>para([e.course,e.title,e.reason].filter(Boolean).join(' · '))).join('')):'')+
        button('review-files','重试下载','text-button'));
    }
    if(etd.length||report.etd?.partial){
      html+=section('ETD 真题库',para((session?'需要重新登录':'本次检索未完成')+'，已有真题仍可查看。'));
      if(etd.length)foot=button('review-etd',session?'重新登录 ETD':'重试真题检索',foot?'text-button':'primary')+foot;
    }
    const rest=unique([...list(report.issues),...p.partial,
      ...list(report.pending).map(c=>c+' · 课程归属待核对')]).filter(s=>
      !waiting.some(c=>s.startsWith(c+' · AI'))&&!errors.some(e=>s===e.course+' · '+e.title+' · '+e.reason));
    if(rest.length)html+=section('其他读取情况',rest.map(para).join(''));
    if(!html)html=para('部分资料未完整读取。');
    return {html,foot};
  }
  function create({dialog,display,coverage,resources}){
    const body=()=>dialog().querySelector?.('.modal-body');
    function sync(p){
      for(const input of $$('[data-school-group]',dialog())){
        const items=p.groups[input.dataset.schoolGroup].items;
        const count=items.filter(c=>has(p,c)).length;
        input.checked=count===items.length;
        input.indeterminate=count>0&&count<items.length;
      }
      for(const input of $$('input[name=change]',dialog()))input.checked=p.selected.has(input.value);
      for(const box of $$('[data-decision]',dialog())){
        const c=p.changes.find(c=>c.id===box.dataset.decision);
        for(const input of $$('input',box))input.checked=input.value?p.selected.has(input.value):p.kept.has(c.id);
        box.querySelector('[data-skip]').hidden=!has(p,c)&&!p.kept.has(c.id);
      }
      const merge=dialog().querySelector?.('[data-school=merge]');
      if(merge)Object.assign(merge,actionButton(p));
      for(const keep of $$('[data-keep]',dialog()))
        keep.textContent=p.kept.has(keep.dataset.keep)?'已保留原记录，撤销':'保留原记录';
    }
    function actionButton(p){
      const a=action(p);
      return {textContent:a.text,disabled:!!(a.disabled||p.saving||p.stale)};
    }
    function draw(p,page='main',index){
      if(p.page==='main'&&page!=='main')p.scroll=body()?.scrollTop||0;
      const returning=p.page!=='main'&&page==='main';
      const origin=p.page==='detail'?`[data-school-details="${p.index}"]`:`[data-school="review-${p.page}"]`;
      p.page=page;p.index=index;
      let title,html,foot='';
      if(page==='detail'){
        const group=p.groups[index];
        title=group.title;
        html=detailsFor(p,group,resources());
        const one=group.items.length===1,checked=has(p,group.items[0]);
        foot=one?button('review-toggle',checked?'取消勾选':'选中这项',checked?'outline-button':'primary'):button('review-back','返回','primary');
      }else if(page==='issues'){
        title='未完成的同步';
        ({html,foot}=issues(p));
      }else if(page==='log'){
        title='同步记录';html=log(p,coverage);
        if(p.changes.length)html+=disclosure('不采用本次更新',para('保留原记录，结束这次核对。已保存的原件不受影响。')+
          button('review-ignore','保留原记录并结束','outline-button'));
      }else{
        title=!p.groups.length&&p.conflicts.length===1&&p.conflicts[0].options?'确认考试时间':'学校同步';
        html=renderMain(p);foot=footer(p);
      }
      if(p.stale){
        title='学校同步';
        html=`<div class="sync-stale">本机资料已更新，请重新核对。${button('review-refresh','重新读取','outline-button')}</div>`;
        foot='';
      }
      display(title,`<div class="sync-review">${html}</div>`,foot,page!=='main');
      sync(p);
      if(body())body().scrollTop=page==='main'?p.scroll:0;
      const focus=returning?dialog().querySelector?.(origin):null;
      (focus||dialog().querySelector?.('h2'))?.focus({preventScroll:true});
    }
    function change(p,input){
      if(p.saving||p.stale||!dialog().open)return;
      const decision=input.closest('[data-decision]');
      if(decision&&input.checked){
        const c=p.conflicts.find(c=>c.id===decision.dataset.decision);
        if(c)choose(p,c,true,input.value);
      }else if(input.dataset.schoolGroup!==undefined){
        const items=p.groups[input.dataset.schoolGroup].items;
        for(const c of items)if(!input.checked||items.length===1||automatic(c))choose(p,c,input.checked);
      }else if(input.name==='change'){
        const c=p.changes.find(c=>c.id===input.value);
        if(c)choose(p,c,input.checked);
      }else return;
      sync(p);
    }
    function handle(p,btn){
      const {school,schoolDetails,skip,keep}=btn.dataset;
      if(p.saving)return;
      if(school==='review-detail')return draw(p,'detail',Number(schoolDetails));
      if(school==='review-issues')return draw(p,'issues');
      if(school==='review-log')return draw(p,'log');
      if(school==='review-skip'){
        const c=p.conflicts.find(c=>c.id===skip);
        choose(p,c,false);
        return sync(p);
      }
      if(school==='review-keep'){
        const c=p.changes.find(c=>c.id===keep);
        const kept=p.kept.has(keep);
        choose(p,c,false);
        if(!kept)p.kept.add(keep);
        if(p.groups[p.index].items.length>1)return sync(p);
      }
      if(school==='review-toggle'){
        const c=p.groups[p.index].items[0];
        choose(p,c,!has(p,c));
      }
      draw(p);
    }
    return {draw,change,handle,sync};
  }
  root.SchoolReview={prepare,summary,postponed,create};
})(window);
