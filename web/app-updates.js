// The native shell owns version checks, signature validation and installation.
// A hidden card continues receiving progress independent of workspace renders.
(function(root){
  'use strict';
  const mac=root.webkit?.messageHandlers?.studyUpdates;
  const win=root.chrome?.webview;
  if(!mac&&!win)return;
  const card=document.createElement('section');
  card.id='app-update';
  card.hidden=true;
  card.setAttribute('aria-labelledby','update-title');
  card.innerHTML=`<header><img src="/favicon.svg" alt="" width="40" height="40">
    <div><h2 id="update-title" aria-live="polite"></h2><p></p></div></header>
    <button type="button" class="icon-button" data-update="hide" aria-label="收起更新提示" title="收起更新提示"><i data-lucide="x"></i></button>
    <progress max="100" aria-label="下载进度" hidden></progress>
    <div class="update-actions"><button type="button" class="quiet-action" data-update="later"></button>
    <button type="button" class="primary"><i data-lucide="download"></i><span></span></button></div>`;
  document.body.append(card);
  const find=selector=>card.querySelector(selector);
  const send=action=>mac?mac.postMessage(action):win.postMessage('update:'+action);
  let phase='idle',collapsed=false,label='',reminder;
  function status(){
    return label&&collapsed&&!root.ExamRoom?.active()?
      `<button type="button" data-update="open">${icon('circle-arrow-up')}<span>${esc(label)}</span></button>`:'';
  }
  function display(){
    card.hidden=collapsed||!label;
    const compact=document.querySelector('.desktop-status [data-update="open"]');
    if(compact&&card.hidden&&label)compact.querySelector('span').textContent=label;
    else if(compact||status())root.StudyDesktop.updateStatus();
  }
  function open(){
    if(root.ExamRoom?.active())return;
    clearTimeout(reminder);
    collapsed=false;
    display();
  }
  function hide(later=false){
    const focus=card.contains(document.activeElement);
    collapsed=true;
    display();
    if(focus)document.querySelector('.desktop-status [data-update="open"]')?.focus({preventScroll:true});
    if(later){
      clearTimeout(reminder);
      reminder=setTimeout(open,4*60*60*1000);
    }
  }
  function receive(data){
    const {version,phase:next,summary,progress}=data;
    const percent=Math.min(100,Math.max(0,Number(progress)||0));
    const states={
      available:['有新版本',`AI 学 ${version} 已发布`,summary||'可以下载新版本，稍后再重启。','download','立即更新'],
      downloading:[`下载中 ${percent}%`,`正在下载 AI 学 ${version}`,`已下载 ${percent}% · 可以继续学习`],
      extracting:['正在准备更新','正在准备更新','正在验证安装包，可以继续学习。'],
      ready:['更新已就绪','更新已就绪',`重启 AI 学后即可使用 ${version} 版。`,'install','重启并安装'],
      installing:['正在重启','正在重启 AI 学','正在等待工作区关闭。'],
      error:['更新失败','暂时无法更新','请检查网络连接或稍后重试。','check','重试']
    };
    if(next==='checking'){
      collapsed=false;
      toast('正在检查软件更新…');
    }
    if(next==='current'&&phase==='checking')toast('AI 学已是最新版本。');
    if(next==='error'&&phase==='idle'&&!data.focus)return;
    const changed=next!==phase;
    phase=next;
    const state=states[phase];
    if(!state){label='';display();return;}
    const [compact,title,detail,action,text]=state;
    label=compact;
    if(data.focus||changed&&phase==='available'){clearTimeout(reminder);collapsed=false;}
    if(root.ExamRoom?.active())collapsed=true;
    find('h2').textContent=title;
    find('p').textContent=detail;
    const meter=find('progress');
    meter.hidden=phase!=='downloading';
    meter.value=percent;
    find('.update-actions').hidden=!action;
    if(action){
      const primary=find('.primary');
      primary.dataset.update=action;
      primary.querySelector('span').textContent=text;
      primary.querySelector('svg,i').style.display=action==='download'?'':'none';
      find('[data-update="later"]').textContent=phase==='ready'?'稍后重启':'稍后提醒';
    }
    display();
  }
  document.addEventListener('click',event=>{
    const action=event.target.closest('[data-update]')?.dataset.update;
    if(!action){
      if(!card.hidden&&!card.contains(event.target))hide();
      return;
    }
    if(action==='hide'||action==='later')return hide(action==='later');
    if(action==='open')return open();
    if(action==='install'&&(root.StudySchool?.syncing?.()||root.ExamRoom?.active())){
      toast('请等学校同步或作答结束后再重启。');
      return;
    }
    if(['check','download','install'].includes(action))send(action);
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!card.hidden&&!document.querySelector('dialog[open]')){
      event.preventDefault();
      event.stopImmediatePropagation();
      hide();
    }
  },true);
  if(win)win.addEventListener('message',event=>{
    if(event.data?.type==='app-update')receive(event.data);
  });
  root.StudyUpdates={receive,status};
})(window);
