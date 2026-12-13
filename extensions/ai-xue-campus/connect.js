// Runs only in the top-level AI 学 document. Page scripts cannot synthesize a trusted click.
(() => {
  if (!['8767','18767'].includes(location.port) || !document.getElementById('campus-dialog')) return;
  let active = '';
  const send = (type,request,classes) => {
    document.dispatchEvent(new CustomEvent('aixue:campus', {detail: JSON.stringify({type,request,classes})}));
  };
  function cancel() {
    if (!active) return;
    const request = active;
    active = '';
    chrome.runtime.sendMessage({type:'cancel',request}).catch(()=>{});
  }
  document.addEventListener('click', async event=>{
    const button = event.target.closest('#campus-connect');
    if (!button || !event.isTrusted || !button.closest('#campus-dialog[open]') ||
        !button.dataset.request || !button.getClientRects().length) return;
    cancel();
    const request = active = button.dataset.request;
    const term=document.querySelector('#campus-term')?.value;
    const accepted = await chrome.runtime.sendMessage({type:'connect',request,term}).catch(()=>false);
    if (!accepted && active === request) {
      active = '';
      send('closed',request);
    }
  });
  document.addEventListener('aixue:cancel-campus',cancel);
  window.addEventListener('pagehide',cancel);
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if (sender.id !== chrome.runtime.id || !active || message.request !== active) return reply(false);
    if (message.type !== 'waiting') active = '';
    send(message.type,message.request,message.classes);
    reply(true);
  });
  document.documentElement.dataset.aixueCampus = '1';
  document.dispatchEvent(new Event('aixue:campus-ready'));
})();
