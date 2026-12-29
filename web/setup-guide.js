/* Use the actual settings screens so CLI and API setup work the same on first launch. */
(function onboarding(root){
  'use strict';
  const key='ai-xue-onboarding-done';
  const sample=()=>root.navigator?.userAgent?.includes('AiXueSample/');
  function markDone(){try{localStorage.setItem(key,'1');}catch{}}
  function shouldShow(){
    if(sample())return false;
    try{if(localStorage.getItem(key)==='1')return false;}catch{return false;}
    const data=root.StudyDesktop?.data?.data;
    return !data?.preferred_school&&!data?.school&&!data?.exams?.length;
  }
  function open(){
    if(sample()||modal.open||document.getElementById('school-dialog')?.open)return false;
    const ready=typeof S!=='undefined'&&S.settings?.connected;
    modalContent('欢迎使用 AI 学',`<div class="setup-steps">
      <div>${icon('sparkles')}<div><strong>1 · 连接 AI</strong>
        <p>用已有的 AI 服务核对课程手册、考试表和公告。原文有分歧时，由你确认时间。</p></div></div>
      <div>${icon('graduation-cap')}<div><strong>2 · 连接学校</strong>
        <p>登录西交利物浦大学后，课件和历年真题自动下载到本机。同步时不会交给 AI 阅读。</p></div></div>
      </div><div class="onboarding-footer"><button class="text-button" data-onboard="skip">稍后设置</button>
        <button class="primary" data-onboard="${ready?'school':'ai'}">${ready?'选择学校':'连接 AI'}${icon('arrow-right')}</button></div>`);
    return true;
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-onboard]');
    if(!button||button.disabled)return;
    event.preventDefault();markDone();modal.close();
    if(button.dataset.onboard!=='skip')root.DesktopSettings.open(button.dataset.onboard,{school:true,refresh:true}).catch(e=>toast(e.message));
  });
  root.StudyOnboarding={open,maybeShow:()=>shouldShow()&&open(),shouldShow,markDone};
})(window);
