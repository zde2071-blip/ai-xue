/* The production learning-unit workflow. Existing account, editor and reading code is reused. */
(function(root){
 'use strict';
 function tagsFor(c,resources=[],snapshot={}){if(c.tags)return c.tags;const r=resources.find(r=>r.id==='source-'+c.id)||{};return snapshot.tags||{course:c.course_label||'',weeks:r.weeks?.length?r.weeks:r.week?[r.week]:c.weeks?.length?c.weeks:c.week?[c.week]:[],class_type:r.class_type||c.class_type||'',topic:r.topic||c.topic||'',chapter:r.chapter||c.chapter||'',custom:[]};}
 function unitRows(courses,resources=[],snapshots=[]){return courses.map(c=>{const saved=snapshots.find(u=>u.id===c.id)||{};return {...saved,id:c.id,title:c.title,tags:tagsFor(c,resources,saved),status:c.status,source_name:c.source_name,notes:c.notes||[],completed:c.completed?.length||0,total:c.blocks?.length||0,note_kind:saved.note_kind||c.learning_kind||(['Tutorial','Exam','Workshop'].includes(c.class_type)?'solutions':'concepts'),updated_at:c.updated_at||c.created_at};});}
 function bucketAnnotations(threads){const placed={},unlocated=[];for(const t of threads||[]){if(t.anchor_status==='unlocated')unlocated.push(t);else(placed[t.block_id]??=[]).push(t);}return {placed,unlocated};}
 function matchesUnit(unit,query){const haystack=[unit.title,unit.source_name,unit.tags.course,unit.tags.class_type,unit.tags.topic,unit.tags.chapter,...unit.tags.weeks.map(w=>'Week '+w)].join(' ').toLocaleLowerCase();return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every(word=>haystack.includes(word));}
 if(typeof module!=='undefined'&&module.exports){module.exports={tagsFor,unitRows,bucketAnnotations,matchesUnit};return;}
 root.StudyUnits={install(){
  if(root.StudyDemo?.active)return; // Preserve the old, explicitly isolated browser-layout examples.
  const U={active:null,filter:'all',group:'none',catalog:null};
  const base={header,library,loadCourse,openNote,notePage,studyMessage,returnToBrowser,renderDrawer,composer,statusPanel};
  const unitUrl=(cid=S.course?.id)=>'/api/units/'+encodeURIComponent(cid);
  const list=()=>unitRows(S.courses,S.resources,S.units||[]);
  const current=()=>list().find(u=>u.id===S.course?.id);
  const catalog=()=>S.tag_catalog||U.catalog||{groups:{}};
  const weekLabel=weeks=>weeks?.length?'Week '+weeks.join(', '):'';
  const relatedTitle=t=>t.anchor_status==='unlocated'?'未定位':S.course.blocks.find(b=>b.id===t.block_id)?.title||'未定位';
  async function refreshUnit(cid=S.course?.id){const unit=await api(unitUrl(cid));U.active=unit;S.units=(S.units||[]).filter(u=>u.id!==cid).concat(unit);if(S.course?.id===cid)updateCourse(unit.course);return unit;}
  function packLink(){
   if(S.demonstration||S.importPending||S.importError||!S.course?.id)return '';
   return `<a class="icon-button" href="/api/courses/${encodeURIComponent(S.course.id)}/study-pack" download title="导出课程学习包" aria-label="导出课程学习包">${icon('download')}</a>`;
  }
  function unitHeader(){const c=S.course,u=current();if(!c||!u)return base.header();const reviewing=['note','unit-review'].includes(S.view),waiting=S.busy||S.threadBusy;return `<header class="unit-header"><div class="unit-title-row"><button class="text-button" data-action="browser-return">${icon('arrow-left')}资料</button><strong>${esc(c.title)}</strong><div class="toggle-group unit-mode" aria-label="学习模式"><button data-action="unit-learning" class="${!reviewing?'selected':''}" aria-pressed="${!reviewing}" ${waiting?'disabled':''}>学习</button><button data-action="unit-review" class="${reviewing?'selected':''}" aria-pressed="${reviewing}" ${waiting?'disabled':''}>复习</button></div>${S.view==='note'?`<button class="icon-button" data-action="${S.editing?'read-note':'edit-note'}" aria-label="${S.editing?'完成编辑':'编辑笔记'}">${icon(S.editing?'check':'square-pen')}</button>`:''}</div><nav class="unit-parts" aria-label="学习单元内容"><button data-action="unit-source" ${S.resources.some(r=>r.id==='source-'+c.id)?'':'disabled title="原始材料不在资料库中"'}>${icon('file-text')}原始材料</button><button data-action="unit-notes">${icon('notebook-pen')}笔记</button><button data-action="unit-questions" ${S.editing?'disabled':''}>${icon('message-square')}追问</button><span class="unit-parts-spacer"></span>${packLink()}<button data-action="unit-tags" aria-label="标签与详细信息">${icon('tag')}标签</button>${reviewing?`<button class="unit-ask" data-action="unit-ask" ${S.editing?'disabled':''}>${icon('messages-square')}问 AI</button>`:c.session_blocks.length?`<button class="unit-finish" data-action="finish" ${waiting?'disabled':''}>结束并整理笔记</button>`:''}<button class="icon-button status-toggle" data-action="toggle-status" aria-label="查看学习进度">${icon('panel-right')}</button></nav></header>`;}
  header=function(){if(['overview','learn'].includes(S.view))return `<header class="unit-header learning-chat-header"><button class="icon-button" data-action="browser-return" aria-label="返回学习首页">${icon('arrow-left')}</button><strong>${esc(S.course.title)}</strong>${packLink()}${!S.importPending&&!S.importError?'<button class="icon-button" data-action="unit-tags" aria-label="标签与详细信息">'+icon('tag')+'</button>':''}</header>`;return ['overview','learn','note','unit-review'].includes(S.view)?unitHeader():base.header();};
  library=function(){let units=list().filter(u=>matchesUnit(u,S.search));if(U.filter==='learning')units=units.filter(u=>u.status==='learning'||u.status==='planning');if(U.filter==='review')units=units.filter(u=>u.notes.length);units.sort((a,b)=>(b.updated_at||'').localeCompare(a.updated_at||''));const grouped=new Map();for(const u of units){const labels=U.group==='course'?[u.tags.course||'未设置课程']:U.group==='week'?(u.tags.weeks.length?u.tags.weeks.map(w=>'Week '+w):['未分周']):[''];for(const label of labels){if(!grouped.has(label))grouped.set(label,[]);grouped.get(label).push(u);}}
   const origins=new Set(S.courses.map(c=>c.origin_material_id).filter(Boolean));const materials=S.resources.filter(r=>!r.note_id&&!r.id.startsWith('source-')&&!origins.has(r.id)&&r.role!=='timetable'&&r.role!=='syllabus');
   const row=u=>`<button class="unit-list-row" data-action="unit-open" data-id="${esc(u.id)}">${icon(u.note_kind==='solutions'?'list-checks':'book-open')}<span class="unit-list-copy"><strong>${esc(u.title)}</strong><small>${esc(u.source_name)}</small></span><span class="unit-list-tag">${esc(U.group==='course'?weekLabel(u.tags.weeks):u.tags.course||'')}</span><span class="unit-list-status">${u.notes.length?'可复习':u.status==='planning'?'待学习':`${u.completed} / ${u.total}`}</span>${icon('chevron-right')}</button>`;
   return `<section class="unit-library"><header class="unit-library-head"><h1>学习资料</h1><div><button class="text-button" data-action="unit-catalog">${icon('tags')}标签库</button><button class="outline-button" data-action="resource-import">${icon('plus')}导入材料</button></div></header><div class="unit-library-tools"><nav>${Object.entries({all:'全部',learning:'学习中',review:'可复习'}).map(([key,label])=>`<button class="${U.filter===key?'selected':''}" data-action="unit-filter" data-id="${key}" aria-pressed="${U.filter===key}">${label}</button>`).join('')}</nav><label class="unit-search">${icon('search')}<input id="note-search" aria-label="搜索学习单元" placeholder="搜索标题或标签" value="${esc(S.search)}"></label><select id="unit-group" aria-label="资料分组"><option value="none" ${U.group==='none'?'selected':''}>不分组</option><option value="course" ${U.group==='course'?'selected':''}>按课程标签</option><option value="week" ${U.group==='week'?'selected':''}>按周次</option></select></div><div class="unit-list">${[...grouped].map(([label,rows])=>`${label?`<h2 class="unit-group-label">${esc(label)}<span>${rows.length}</span></h2>`:''}${rows.map(row).join('')}`).join('')||`<div class="unit-empty"><h2>${S.search?'没有找到相关内容':'导入一份材料，开始学习'}</h2><p>原始材料、总结笔记和追问，保存在同一个学习单元里。</p><button class="outline-button" data-action="resource-import">导入材料</button></div>`}</div>${materials.length&&!S.search?`<details class="unit-unstarted"><summary>尚未开始学习的资料 <span>${materials.length}</span></summary>${materials.map(r=>`<div><span>${esc(r.title)}</span><button class="text-button" data-action="unit-from-material" data-id="${esc(r.id)}">开始学习 ${icon('arrow-right')}</button></div>`).join('')}</details>`:''}<footer class="unit-library-footer"><span>${units.length} 个学习单元</span><button class="text-button" data-action="unit-demo-picker">体验示例</button></footer></section>`;
  };
  loadCourse=async function(cid){await base.loadCourse(cid);if(S.course?.id!==cid)return;await refreshUnit(cid);render();};
  openNote=async function(cid,nid,options){await base.openNote(cid,nid,options);if(S.note?.id===nid){await refreshUnit(cid);render();}};
  returnToBrowser=async function(){await base.returnToBrowser();if(S.view==='library'){const data=await api('/api/state');Object.assign(S,{courses:data.courses,resources:data.resources,units:data.units,tag_catalog:data.tag_catalog});U.active=null;render();}};
  notePage=function(){if(S.view==='unit-review')return `<section class="unit-empty"><h2>这份材料还没有总结笔记</h2><p>学习后整理笔记，就可以在这里标记、复习和追问。</p><button class="outline-button" data-action="unit-learning">继续学习</button>${S.course.session_blocks.length?'<button class="outline-button" data-action="finish">整理本次笔记</button>':''}</section>`;const original=base.notePage();if(S.editing)return original;const buckets=bucketAnnotations(S.note?.discussions);return original.replace(/(<button class="annotation-badge"[\s\S]*?<\/button>)/g,'$1')+(buckets.unlocated.length?`<div class="unit-unlocated"><button class="text-button" data-action="unit-questions">追问待定位</button></div>`:'');};
  studyMessage=function(m){let html=base.studyMessage(m);if(current()?.note_kind==='solutions')html=html.replace('帮我梳理这份课件，再一块一块讲。','先总览这份习题，再逐题讲解。').replace(/第 (\d+) 块/g,'题目 $1');html=html.replace('课程总览','学习总览');if(m.role==='assistant'&&m.kind==='discussion'&&m.thread_id){const thread=U.active?.annotations?.find(t=>t.id===m.thread_id),label=m.anchor_status==='unlocated'||thread?.anchor_status==='unlocated'?'追问待定位':S.course.blocks.find(b=>b.id===m.block_id)?.title||'学习追问';return html.replace('</section>',`<button class="unit-anchor-link" data-action="unit-thread" data-id="${esc(m.thread_id)}">${icon('message-square')}${esc(label)}</button></section>`);}return html;};
  composer=function(){let html=base.composer();if(current()?.note_kind==='solutions')html=html.replaceAll('从第一块开始','从第一题开始').replaceAll('继续下一块','继续下一题').replaceAll('学会了，下一块','学会了，下一题');return html;};
  statusPanel=function(){let html=base.statusPanel().replace(/<button class="text-button" data-action="course-notes">[\s\S]*?<\/button>/,'');if(current()?.note_kind==='solutions')html=html.replace(/第 (\d+) 块/g,'第 $1 题').replace(/(\d+) 块/g,'$1 题').replace('学习目录','题目目录');return html;};
  async function review(){if(!canLeave()||S.busy)return;const unit=await refreshUnit();if(unit.latest_note)await openNote(S.course.id,unit.latest_note.id);else{closeDrawer();S.note=null;S.view='unit-review';render();resetScroll();}}
  async function showSource(){const c=S.course,r=S.resources.find(r=>r.id==='source-'+c.id),source=await api('/api/courses/'+c.id+'/source-text');modalContent('原始材料',`<p class="resource-dialog-title">${esc(c.source_name)}</p><div class="unit-source-preview markdown">${md(source.text,r?.relative_path || S.resources.find(item=>item.id===c.origin_material_id)?.relative_path)}</div><div class="modal-actions"><a class="outline-button" href="/api/courses/${encodeURIComponent(c.id)}/source" target="_blank" rel="noopener">打开原文件 ${icon('arrow-up-right')}</a></div>`);}
  async function showNotes(){const unit=await refreshUnit();if(!unit.notes.length){await review();return;}if(unit.notes.length===1){await openNote(unit.id,unit.notes[0].id);return;}modalContent('总结笔记',unit.notes.slice().reverse().map(n=>`<button class="note-annotation-link" data-action="unit-note" data-id="${esc(n.id)}">${esc(n.title)}<small class="muted"> · ${dateText(n.created_at)}</small></button>`).join(''));}
  async function showQuestions(){const unit=await refreshUnit();modalContent('追问',unit.annotations.length?unit.annotations.map(t=>`<button class="note-annotation-link" data-action="unit-thread" data-id="${esc(t.id)}"><strong>${esc(t.title)}</strong><small class="unit-question-location">${esc(relatedTitle(t))}</small></button>`).join(''):'<p class="modal-description">可以直接问“关于某个知识点，我不明白……”；追问会归到对应内容旁边。</p>');}
  function tagForm(tags,kind,etag=''){const groups=catalog().groups||{};return `<form id="unit-tags-form"><input type="hidden" name="etag" value="${esc(etag)}"><label class="field"><span class="field-label">课程归属</span><input name="course" list="course-tags" value="${esc(tags.course||'')}" placeholder="未设置"><datalist id="course-tags">${(groups.course||[]).map(v=>`<option value="${esc(v)}">`).join('')}</datalist></label><div class="classification-fields"><label class="field"><span class="field-label">周次</span><input name="weeks" value="${esc(tags.weeks.join(', '))}" placeholder="如 3 或 3–5"></label><label class="field"><span class="field-label">课堂类型</span><input name="class_type" list="unit-class-tags" value="${esc(tags.class_type||'')}"><datalist id="unit-class-tags">${(groups.class_type||['Lecture','Tutorial','Lab','Exam']).map(v=>`<option value="${esc(v)}">`).join('')}</datalist></label></div><label class="field"><span class="field-label">章节</span><input name="chapter" value="${esc(tags.chapter||'')}"></label><label class="field"><span class="field-label">主题</span><input name="topic" value="${esc(tags.topic||'')}"></label><label class="field"><span class="field-label">笔记结构</span><select name="note_kind"><option value="concepts" ${kind==='concepts'?'selected':''}>知识点总结</option><option value="solutions" ${kind==='solutions'?'selected':''}>题目、解析与答案</option></select></label><div id="unit-form-error" class="error-message" role="alert"></div><div class="modal-actions"><button type="submit" class="primary">保存</button></div></form>`;}
  async function showTags(){if(root.StudyDetails?.openCurrent)return root.StudyDetails.openCurrent();const unit=await refreshUnit();U.catalog=await api('/api/tags');modalContent('标签与详细信息',tagForm(unit.tags,unit.note_kind,unit.tags_etag));}
  async function showCatalog(){const value=await api('/api/tags');U.catalog=value;modalContent('标签库',`<div class="unit-tag-catalog">${Object.entries(value.labels).filter(([key])=>key!=='custom').map(([key,label])=>`<section><h3>${esc(label)}</h3><div>${value.groups[key].map(v=>`<span>${esc(key==='weeks'?'Week '+v:v)}</span>`).join('')||'<small class="muted">尚未使用</small>'}</div></section>`).join('')}</div>`);}
  document.addEventListener('input',event=>{const form=event.target.closest('#resource-upload-form');if(form&&event.target.name==='class_type')root.StudyTemplates?.suggestImport(form);});
  document.addEventListener('change',event=>{const form=event.target.closest('#resource-upload-form');if(!form)return;if(event.target.name==='learning_kind')event.target.dataset.userEdited='true';else if(event.target.name==='class_type')root.StudyTemplates?.suggestImport(form);});
  showResourceImport=async function(){if(root.StudyDesktop)return root.StudyDesk.choose();await root.StudyTemplates?.prepare();const tags=catalog().groups||{};modalContent('导入学习材料',`<form id="resource-upload-form"><label class="field"><span class="field-label">原始材料</span><input type="file" name="attachment" aria-label="选择学习材料" accept=".pdf,.ppt,.pptx,.doc,.docx,.md,.txt,.png,.jpg,.jpeg,.webp"></label><label class="field"><span class="field-label">标题（可选）</span><input name="title" maxlength="150" placeholder="例如：关系与函数"></label><details class="or-paste import-metadata"><summary>标签与详细信息</summary><label class="field"><span class="field-label">课程归属</span><input name="course_tag" list="import-course-tags"><datalist id="import-course-tags">${(tags.course||[]).map(v=>`<option value="${esc(v)}">`).join('')}</datalist></label>${classificationFields()}<label class="field"><span class="field-label">主题</span><input name="topic"></label><label class="field"><span class="field-label">笔记类型</span><select name="learning_kind">${root.StudyTemplates?.options('',true)||'<option value="">自动识别</option><option value="concepts">知识点总结</option><option value="solutions">题目讲解</option>'}</select></label>${academicFields({stage:B.stage,year:B.year,semester:B.semester})}<input type="hidden" name="kind" value="originals"></details><div id="modal-error" class="error-message" role="alert"></div><div class="modal-actions"><button type="button" class="text-button" data-action="unit-demo-picker">体验示例</button><button type="submit" class="primary">导入并开始学习</button></div></form>`);};
  let importRetry=null,localSourceUrl='';
  async function importLearning(data,file){
   if(S.importPending)return;
   if(!S.settings.connected)throw new Error('请先在个人设置的 AI 服务中连接本机 Agent。');
   if(file&&(!file.size||file.size>15*1024*1024))throw new Error('请选择 15 MB 以内的非空课件。');
   if(localSourceUrl)URL.revokeObjectURL(localSourceUrl);
   localSourceUrl=file?URL.createObjectURL(file):'';
   importRetry={data:{...data},file};S.importPending=true;S.importError='';S.busy=true;S.busyText='';
   root.StudyDesk?.collapse();S.course={id:'importing',title:data.title||file?.name||'学习材料',source_name:file?.name||'',blocks:[],completed:[],session_blocks:[],status:'planning'};
   S.conversation=[];S.studyDraft='';S.studyError='';S.note=null;S.view='overview';closeDrawer();modal.close();render();resetScroll();
   try{
    const payload={...data};if(file){payload.filename=file.name;payload.file=await readUpload(file);}
    const c=await api(data.material_id?'/api/units/from-material':'/api/import',payload);
    updateCourse(c);S.importPending=false;S.importError='';importRetry=null;
    S.libraryCourse=c.id;try{S.resources=(await api('/api/library')).items;await refreshUnit(c.id);}catch(error){toast('课件已导入，资料列表暂未刷新。');}
   }catch(error){S.importError=error.message;}
   finally{S.importPending=false;S.busy=false;if(!S.importError&&localSourceUrl){URL.revokeObjectURL(localSourceUrl);localSourceUrl='';}render();resetScroll();}
  }
  root.StudyUnits.importFile=(file,context={})=>importLearning(context,file);
  root.StudyUnits.importMaterial=id=>importLearning({material_id:id});
  async function renderTextSource(container,url,relativePath,original,file,plain=false){
   try{
    // Read only this file, never the context assembled from linked sources for AI.
    // A local Markdown or text upload is already available while the agent plans it.
    const source=file||await fetch(url,{headers:{'X-Study-App':'1'}});
    const bytes=file?file.size:Number(source.headers.get('Content-Length'));
    if((!file&&!source.ok)||bytes>1024*1024)throw new Error();
    const text=new TextDecoder('utf-8',{fatal:true}).decode(await source.arrayBuffer());
    if(!container.isConnected)return;
    if(plain){
     const pre=document.createElement('pre');pre.className='source-plain';pre.textContent=text;
     container.replaceChildren(pre);
    }else{
     container.innerHTML=`<article class="markdown source-markdown">${md(text,relativePath)}</article>`;
     StudyMarkdown.mount(container);
    }
   }catch{
    if(container.isConnected)container.innerHTML=original;
   }
  }
  root.StudyUnits.previewText=function(host,file,fallback){
   if(!file||!/[.](md|txt)$/i.test(file.filename))return false;
   // Each read owns its placeholder so a slow response cannot replace a later selection.
   const slot=document.createElement('div');
   slot.innerHTML='<div class="source-loading" role="status">正在打开课件…</div>';
   slot.className='text-preview';
   host.replaceChildren(slot);
   renderTextSource(slot,'/api/library/'+encodeURIComponent(file.id)+'/file',file.relative_path,fallback,null,/[.]txt$/i.test(file.filename));
   return true;
  };
  root.StudyUnits.sourceKey=()=>S.course.id==='importing'?localSourceUrl:S.course.id;
  root.StudyUnits.mountSource=function(previous){
   const slot=document.querySelector('#learning-source-slot');if(!slot)return;
   const c=S.course,key=root.StudyUnits.sourceKey();
   if(previous?.dataset.sourceKey===key){slot.replaceWith(previous);return;}
   const aside=document.createElement('aside');aside.className='learning-source';aside.dataset.sourceKey=key;aside.setAttribute('aria-label','原始材料');
   const pending=c.id==='importing',name=c.source_name||c.title,ext=name.split('.').pop().toLowerCase();
   const source='/api/courses/'+encodeURIComponent(c.id)+'/source';
   const url=pending?localSourceUrl:source+'-preview';
   const local=pending?importRetry?.file:null;
   const showText=!S.demonstration&&(!pending||local)&&(ext==='md'||ext==='txt');
   const preview=`<iframe title="原始材料预览" src="${esc(url)}"></iframe>`;
   const fallback=`<div class="source-loading" role="status">${icon('file-text')}正在打开课件…</div>`;
   const content=pending?(['png','jpg','jpeg','webp'].includes(ext)?`<img alt="${esc(name)}" src="${esc(url)}">`:fallback):showText?fallback:preview;
   aside.innerHTML=`<header>${icon('file-text')}<span title="${esc(name)}">${esc(name)}</span>
    ${pending?'':`<a class="icon-button" href="${source}" target="_blank" rel="noopener" aria-label="打开原文件">${icon('arrow-up-right')}</a>`}
   </header><div class="source-document">${content}</div>`;
   slot.replaceWith(aside);
   if(showText){
    const file=S.resources.find(r=>r.id==='source-'+c.id)||S.resources.find(r=>r.id===c.origin_material_id);
    renderTextSource(aside.querySelector('.source-document'),source,file?.relative_path,pending?fallback:preview,local,ext==='txt');
   }
  };
  submitResourceUpload=async function(form,data){const file=data.attachment;delete data.attachment;if(!file?.size)throw new Error('请选择课件文件。');data.tags={course:data.course_tag||''};for(const [key,name] of [['weeks','week'],['class_type','class_type'],['topic','topic']]){if(String(data[name]||'').trim())data.tags[key]=data[name];else delete data[name];}if(!data.learning_kind)delete data.learning_kind;await importLearning(data,file);};
  sendStudyQuestion=async function(question,mode){if(S.busy||S.threadBusy||!question.trim())return;const request={question,channel:'learning',mode,block_id:S.studyQuoteBlock||S.course.active,quote:S.studyQuote,auto_anchor:false};S.studyDraft=question;S.studyPending=question;S.studyError='';S.threadBusy=true;render();scrollStudyBottom();try{const action=S.course.status==='planning'?'plan-chat':'chat';const result=await (root.AgentChat?.request(action,request)||api(courseUrl(action),request));S.conversation=result.conversation;S.studyDraft='';S.studyQuote='';S.studyQuoteBlock='';await refreshUnit();}catch(e){S.studyError=e.message;}finally{S.studyPending='';S.threadBusy=false;if($('#main-question textarea'))$('#main-question textarea').value=S.studyDraft;render();scrollStudyBottom();$('#main-question textarea')?.focus();}};
  renderDrawer=function(){base.renderDrawer();const context=$('.drawer-context'),thread=S.thread;if(context){const label=thread?relatedTitle(thread):S.pendingQuote?'所选内容':'自动定位到知识点或题目';context.innerHTML=`<span>${thread?.anchor_status==='unlocated'?'追问待定位':'关联内容'}</span><strong>${esc(label)}</strong>${thread?`<button class="text-button unit-reanchor" data-action="unit-reanchor">调整位置</button><button class="text-button unit-new-question" data-action="unit-new-question">问一个新问题</button>`:''}`;}const empty=$('.thread-empty');if(empty)empty.textContent='直接说出你的疑问。识别后会保存到对应内容的批注中。';};
  sendQuestion=async function(question,mode){if(S.threadBusy||!question.trim())return;const request={question,mode,block_id:S.thread?.block_id||S.selectedNoteBlock||S.course.active,quote:S.pendingQuote,thread_id:S.thread?.id,note_id:S.view==='note'&&(!S.thread||S.note.block_ids.includes(S.thread.block_id))?S.note?.id:undefined,auto_anchor:true};threadQuestionDraft=question;S.threadBusy=true;renderDrawer();try{S.thread=await (root.AgentChat?.request('chat',request,true)||api(courseUrl('chat'),request));threadQuestionDraft='';if(S.note)S.note=await api(`/api/courses/${S.course.id}/notes/${S.note.id}`);await refreshUnit();}catch(e){S.threadBusy=false;renderDrawer();$('#thread-error').textContent=e.message;return;}S.threadBusy=false;render();renderDrawer();$('#thread-question')?.focus();};
  document.addEventListener('click',async event=>{const button=event.target.closest('[data-action^="unit-"]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();const action=button.dataset.action;if((S.busy||S.threadBusy)&&!['unit-filter'].includes(action))return;try{
   if(action==='unit-retry-import'&&importRetry)await importLearning(importRetry.data,importRetry.file);
   else if(action==='unit-open')await loadCourse(button.dataset.id);
   else if(action==='unit-learning'){if(!canLeave())return;await base.loadCourse(S.course.id);await refreshUnit();render();}
   else if(action==='unit-review')await review();
   else if(action==='unit-source')await showSource();
   else if(action==='unit-notes')await showNotes();
   else if(action==='unit-note'){modal.close();await openNote(S.course.id,button.dataset.id);}
   else if(action==='unit-questions')await showQuestions();
   else if(action==='unit-thread'){if(modal.open)modal.close();await openThread(button.dataset.id);}
   else if(action==='unit-ask'){S.selectedNoteBlock=null;openDiscussion();}
   else if(action==='unit-new-question'){S.selectedNoteBlock=null;openDiscussion();}
   else if(action==='unit-tags')await showTags();
   else if(action==='unit-catalog')await showCatalog();
   else if(action==='unit-filter'){U.filter=button.dataset.id;render();}
   else if(action==='unit-from-material'){if(!S.settings.connected){await showSettings();return;}await importLearning({material_id:button.dataset.id});}
   else if(action==='unit-demo-picker')modalContent('体验学习流程',`<div class="unit-demo-options"><button class="outline-button" data-action="unit-create-demo" data-kind="concepts">${icon('book-open')}Lecture · 知识点</button><button class="outline-button" data-action="unit-create-demo" data-kind="solutions">${icon('list-checks')}Tutorial · 题目解析</button></div><p class="small muted">离线示例使用预置内容；真实材料使用你连接的 AI。</p>`);
   else if(action==='unit-create-demo'){const c=await api('/api/units/demo',{kind:button.dataset.kind});updateCourse(c);S.resources=(await api('/api/library')).items;modal.close();await loadCourse(c.id);}
   else if(action==='unit-reanchor'){const thread=S.thread;modalContent('调整批注位置',`<form id="unit-anchor-form"><input type="hidden" name="thread_id" value="${esc(thread.id)}"><label class="field"><span class="field-label">知识点或题目</span><select name="block_id">${S.course.blocks.filter(b=>!S.note||S.note.block_ids.includes(b.id)).map(b=>`<option value="${b.id}" ${thread.block_id===b.id?'selected':''}>${esc(b.title)}</option>`).join('')}</select></label><div id="unit-form-error" class="error-message" role="alert"></div><div class="modal-actions"><button type="submit" class="primary">保存位置</button></div></form>`);}
  }catch(error){toast(error.message);}},true);
  document.addEventListener('change',event=>{if(event.target.id==='unit-group'){U.group=event.target.value;render();}});
  document.addEventListener('submit',async event=>{const id=event.target.getAttribute('id');if(!['unit-tags-form','unit-anchor-form'].includes(id))return;event.preventDefault();event.stopImmediatePropagation();const form=event.target,button=form.querySelector('button[type=submit]'),data=Object.fromEntries(new FormData(form));button.disabled=true;try{if(id==='unit-tags-form'){const result=await api(unitUrl()+'/tags',{etag:data.etag,tags:{course:data.course,weeks:data.weeks,class_type:data.class_type,chapter:data.chapter,topic:data.topic,custom:U.active?.tags?.custom||[]},note_kind:data.note_kind});U.catalog=result.catalog;U.active=result.unit;S.units=(S.units||[]).filter(u=>u.id!==result.unit.id).concat(result.unit);updateCourse(result.course);S.resources=(await api('/api/library')).items;modal.close();render();toast('标签已保存');}else{const thread=await api(unitUrl()+'/annotations/'+data.thread_id+'/move',{block_id:data.block_id});S.thread=thread;S.conversation=(await api(courseUrl('conversation'))).conversation;if(S.note)S.note=await api(`/api/courses/${S.course.id}/notes/${S.note.id}`);await refreshUnit();modal.close();render();renderDrawer();toast('批注位置已更新');}}catch(error){$('#unit-form-error').textContent=error.message;}finally{button.disabled=false;}},true);
  Object.assign(root.StudyUnits,{showTags,showCatalog,showSource,showNotes,showQuestions});
 }};
})(typeof window==='undefined'?{}:window);
