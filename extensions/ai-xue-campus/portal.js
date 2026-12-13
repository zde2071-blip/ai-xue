// Read only the visible class schedule the student requested, after the school's login flow.
// No form interaction, account requests, storage access on the website, or credential handling.
(async () => {
  const post = payload => chrome.runtime.sendMessage(payload).catch(()=>false);
  const task = await post({type:'ready'});
  if (!task) return;
  let timer, stopped = false;
  const observer = new MutationObserver(schedule);
  const timeout = setTimeout(stop,Math.max(0,task.expires-Date.now()));
  function stop() {
    stopped = true;
    observer.disconnect();
    clearTimeout(timer);
    clearTimeout(timeout);
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(check,550);
  }
  async function check() {
    if (stopped || Date.now() >= task.expires || document.querySelector('input[type=password]')) return;
    const result = campusTimetable.read(document);
    if (result.length) {
      stop();
      await post({type:'complete',classes:result});
      return;
    }
    const target = campusTimetable.nextLink(document);
    if (!target) return; // A different portal layout can still be opened by the student.
    stop();
    if (await post({type:'follow'})) location.assign(target);
  }
  observer.observe(document.documentElement,{childList:true,subtree:true,characterData:true});
  schedule();
})();
