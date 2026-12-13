// An explicit click in AI 学 pairs exactly one document with a new e-Bridge tab.
// Only routing metadata lives in extension session storage. Class data passes through once.
const APP = /^http:\/\/(127\.0\.0\.1|localhost):(8767|18767)$/;
const PORTAL = 'https://ebridge.xjtlu.edu.cn';
const lifetime = 10 * 60 * 1000;
const keyFor = tab => 'school:' + tab;
const state = chrome.storage.session;

function notify(job, type, classes) {
  return chrome.tabs.sendMessage(job.source, {type, request:job.request, classes},
    {documentId:job.document}).catch(()=>false);
}

async function forget(source, request) {
  for (const [key, job] of Object.entries(await state.get(null))) {
    if (job.expires < Date.now() || (job.source === source && (!request || job.request === request))) {
      await state.remove(key);
      const target=Number(key.slice('school:'.length));
      await chrome.tabs.sendMessage(target,{type:'stop'}).catch(()=>{});
    }
  }
}

async function route(message,sender) {
  if (!sender.tab || sender.frameId !== 0 || sender.id !== chrome.runtime.id) return false;
  const tab = sender.tab.id;
  if (APP.test(sender.origin)) {
    if (!/^[0-9a-f-]{36}$/.test(message.request)) return false;
    if (message.type === 'cancel') {
      await forget(tab,message.request);
      return true;
    }
    if (message.type !== 'connect' || !sender.documentId || !sender.tab.active ||
        !/^20\d\d-[12]$/.test(message.term)) return false;
    await forget(tab);
    const child = await chrome.tabs.create({url:'about:blank',windowId:sender.tab.windowId});
    const job = {source:tab, document:sender.documentId, request:message.request,
      term:message.term, expires:Date.now()+lifetime, hops:0};
    await state.set({[keyFor(child.id)]:job});
    if (!await notify(job,'waiting')) {
      await state.remove(keyFor(child.id));
      return false;
    }
    try {
      await chrome.tabs.update(child.id, {url:PORTAL+'/'});
      return true;
    } catch {
      await state.remove(keyFor(child.id));
      return false;
    }
  }
  if (sender.origin !== PORTAL) return false;
  const key = keyFor(tab);
  const job = (await state.get(key))[key];
  if (!job || job.expires <= Date.now()) {
    await state.remove(key);
    return false;
  }
  if (message.type === 'ready') {
    if (!await notify(job,'waiting')) {
      await state.remove(key);
      return false;
    }
    return {expires:job.expires,term:job.term};
  }
  if (message.type === 'follow' && job.hops < 3) {
    await state.set({[key]:{...job,hops:job.hops+1}});
    return true;
  }
  if (message.type==='unsupported'||message.type==='follow'){
    await state.remove(key);
    await notify(job,'unsupported');
    return false;
  }
  if (message.type === 'complete' && Array.isArray(message.classes) &&
      message.classes.length && message.classes.length <= 500) {
    await state.remove(key);
    const ok = await notify(job,'complete',message.classes);
    // Leave the university's document open and respect a user who switched away.
    if (ok && (await chrome.tabs.get(tab)).active) {
      await chrome.tabs.update(job.source,{active:true}).catch(()=>{});
    }
    return ok;
  }
  return false;
}

chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  route(message,sender).then(reply,()=>reply(false));
  return true;
});
chrome.tabs.onRemoved.addListener(async tab=>{
  const key = keyFor(tab);
  const job = (await state.get(key))[key];
  if (job) {
    await state.remove(key);
    await notify(job,'closed');
  }
  await forget(tab);
});
