const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const app = fs.readFileSync(require.resolve('../web/app.js'), 'utf8').replace(/\ninit\(\);\s*$/, '');

function harness(reply) {
  const nodes = new Map(), calls = [], clicks = [];
  function node(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {
      addEventListener() {}, focus() {}, showModal() {}, setAttribute() {},
      classList: {add() {}, remove() {}, toggle() {}}
    });
    return nodes.get(selector);
  }
  const context = vm.createContext({
    document: {querySelector: node, body: node('body'), addEventListener(type, fn) {
      if (type === 'click') clicks.push(fn);
    }},
    window: {addEventListener() {}}, localStorage: {setItem() {}}, requestAnimationFrame() {},
    setTimeout() {}, clearTimeout() {}, StudyMarkdown: {mount() {}},
    async fetch(path, options) {
      const data = options.body && JSON.parse(options.body);
      calls.push([path, data]);
      const result = await reply(path, data);
      return {ok: !Number.isInteger(result.status), status: result.status || 200, json: () => result};
    }
  });
  const run = code => vm.runInContext(code, context);
  run(app);
  run("render=()=>{}; S.view='note'; S.user={id:'local'}; S.course={id:'c',active:'b',status:'learning',blocks:[{id:'b'},{id:'next'}],completed:[],session_blocks:[]}; S.note={id:'n',content:'original',etag:'v1'};");
  return {run, node, calls, state: run('S'), async click(action) {
    const button = {dataset: {action}};
    for (const fn of clicks) await fn({target: {closest: selector => selector==='[data-action]' ? button : null}});
  }};
}
const latest = {id:'n', content:'from disk', etag:'v2'};

for (const editing of [false, true]) test('external change refreshes a clean '+(editing?'editor':'reader'), async () => {
  const h = harness(() => latest);
  h.state.editing = editing;
  await h.run('refreshExternal()');
  assert.equal(h.state.note.etag, 'v2');
  assert.equal(h.state.editDraft, latest.content);
  assert.equal(h.state.dirty, false);
});

test('edits made while polling keep their original version and show a conflict warning', async () => {
  let respond;
  const h = harness(() => new Promise(resolve => {respond = resolve;}));
  h.state.editing = true;
  const pending = h.run('refreshExternal()');
  h.run("recordEdit('mine')");
  respond(latest);
  await pending;
  assert.equal(h.state.note.etag, 'v1');
  assert.equal(h.state.editDraft, 'mine');
  assert.equal(h.state.dirty, true);
  const warning = h.node('#edit-notice').innerHTML;
  assert.match(warning, /copy-draft/);
  assert.match(warning, /reload-note/);
});

test('late poll response cannot replace a newly opened note', async () => {
  let respond;
  const h = harness(() => new Promise(resolve => {respond = resolve;}));
  const pending = h.run('refreshExternal()');
  const other = {id:'other',content:'other note',etag:'v3'};
  h.state.note = other;
  respond(latest);
  await pending;
  assert.equal(h.state.note, other);
});

for (const reason of ['409','network']) test(reason+' preserves editable content and blocks automatic retries', async () => {
  const h = harness(() => {
    if (reason==='network') throw Error('offline');
    return {status:409,error:'changed <outside>'};
  });
  h.state.editing = true;
  h.run("recordEdit('my draft')");
  await h.run('finishEditing()');
  assert.equal(h.state.editDraft, 'my draft');
  assert.equal(h.state.editing, true);
  assert.equal(h.state.dirty, true);
  assert.equal(h.state.note.etag, 'v1');
  assert.match(h.node('#edit-notice').innerHTML, /copy-draft.*retry-save/s);
  if (reason==='409') assert.match(h.node('#edit-notice').innerHTML, /changed &lt;outside&gt;/);
  assert.equal(await h.run('saveEditingNote()'), false);
  assert.deepEqual(h.calls, [['/api/courses/c/save-note',{note_id:'n',content:'my draft',etag:'v1'}]]);
});

test('typing during a save sends the newer edit with the returned version', async () => {
  let first;
  const h = harness((path, data) => data.etag==='v1' ? new Promise(resolve=>{first=resolve;}) :
    {id:'n',content:data.content,etag:'v3'});
  h.state.editing = true;
  h.run("recordEdit('first')");
  const pending = h.run('saveEditingNote()');
  h.run("recordEdit('second')");
  first({id:'n',content:'first',etag:'v2'});
  assert.equal(await pending, true);
  assert.deepEqual(h.calls.map(([,d])=>[d.content,d.etag]), [['first','v1'],['second','v2']]);
  assert.equal(h.state.dirty, false);
  assert.equal(h.state.note.content, 'second');
});

test('reading and chat leave completion untouched until the progress button is clicked', async () => {
  const h = harness((path, data) => {
    if (path.endsWith('/lesson')) return {content:'lesson',conversation:[],course:{...h.state.course,active:data.block_id}};
    if (path.endsWith('/chat')) return {conversation:[{content:'reply'}]};
    if (path.endsWith('/complete')) return {...h.state.course,completed:[data.block_id]};
    assert.fail(path);
  });
  h.state.view = 'learn';
  await h.run("openBlock('b')");
  await h.run("sendStudyQuestion('学完了')");
  assert.deepEqual(Array.from(h.state.course.completed), []);
  assert.deepEqual(h.calls.map(([p])=>p.split('/').pop()), ['lesson','chat']);
  await h.click('complete');
  assert.deepEqual(h.calls.map(([p])=>p.split('/').pop()), ['lesson','chat','complete','lesson']);
  assert.deepEqual(h.calls[2][1], {block_id:'b'});
  assert.deepEqual(h.state.course.completed,['b']);
});

test('course headings, library note titles and annotation quotes render as text', async () => {
  const h = harness(()=>({text:null}));
  const title = 'A "<em>quoted</em>"';
  h.state.course.title = title;
  h.state.view = 'learn';
  h.state.resources = [{id:'r',kind:'notes',title,available:true}];
  h.state.note.discussions = [];
  h.state.course.highlights = [{target:'n',style:'comment',quote:title}];
  const escaped = 'A &quot;&lt;em&gt;quoted&lt;/em&gt;&quot;';
  assert.ok(h.run('header()').includes(escaped));
  h.run('showNoteThreads()');
  assert.ok(h.node('#modal').innerHTML.includes(escaped));
  await h.run("openResource('r')");
  assert.ok(h.node('#modal').innerHTML.includes('<h2>'+escaped+'</h2>'));
});

test('stale polling result cannot roll back a successful save or its version', async () => {
  let respond;
  const h = harness((path, data) => data ? {id:'n',etag:'v2',content:data.content} :
    new Promise(resolve=>{respond=resolve;}));
  h.state.editing = true;
  const pending = h.run('refreshExternal()');
  h.run("recordEdit('saved while polling')");
  assert.equal(await h.run('saveEditingNote()'),true);
  respond({id:'n',content:'original',etag:'v1'});
  await pending;
  assert.equal(h.state.note.etag,'v2');
  assert.equal(h.state.editDraft,'saved while polling');
});
test('a sidecar can change independently of the note version and an unsaved draft',async()=>{
  const h=harness(()=>({id:'n',etag:'v1',content:'original',causes:[{text:'Different denominator'}]}));
  h.state.editing=true;
  h.run("recordEdit('draft')");
  await h.run('refreshExternal()');
  assert.equal(h.state.note.causes[0].text,'Different denominator');
  assert.equal(h.state.editDraft,'draft');
  assert.equal(h.state.dirty,true);
  assert.equal(h.state.note.etag,'v1');
});
test('a poll following a failed save retains the retry option',async()=>{
  const h=harness((path,data)=>data?{status:409,error:'保存冲突'}:latest);
  h.state.editing=true;
  h.run("recordEdit('mine')");
  await h.run('saveEditingNote()');
  await h.run('refreshExternal()');
  assert.match(h.node('#edit-notice').innerHTML,/retry-save/);
  assert.equal(h.state.editDraft,'mine');
});
test('lesson poll for the previous block cannot overwrite the newly opened block',async()=>{
  let respond;
  const h=harness(()=>new Promise(resolve=>{respond=resolve;}));
  h.state.view='learn';
  const pending=h.run('refreshExternal()');
  h.state.course.active='next';
  h.state.lesson='current block';
  respond({content:'previous block'});
  await pending;
  assert.equal(h.state.lesson,'current block');
});

for (const style of ['strike','comment','remove']) test('late '+style+' reply cannot select the previous course',async()=>{
  let respond;
  const h=harness(()=>new Promise(resolve=>{respond=resolve;}));
  const pending=h.run("saveReadingMark({target:'n',style:'"+style+"'})");
  const course={id:'new-course',title:'new title'};
  h.state.course=course;
  h.state.note={id:'other-note'};
  respond({id:'c',highlights:[{target:'n'}]});
  assert.equal(await pending,false);
  assert.equal(h.state.course,course);
  assert.equal(h.run("courseUrl('conversation')"),'/api/courses/new-course/conversation');
});

test('late mark for another block in the same course cannot replace the active lesson',async()=>{
  let respond;
  const h=harness(()=>new Promise(resolve=>{respond=resolve;}));
  h.state.view='learn';
  const pending=h.run("saveReadingMark({target:'b',style:'underline'})");
  h.state.course.active='next';
  respond({id:'c',active:'b',highlights:[{target:'b'}]});
  assert.equal(await pending,false);
  assert.equal(h.state.course.active,'next');
});

test('earlier marks cannot replace newer marks when responses arrive out of order',async()=>{
  const replies=[];
  const h=harness(()=>new Promise(resolve=>{replies.push(resolve);}));
  const first=h.run("saveReadingMark({target:'n',style:'underline'})");
  const second=h.run("saveReadingMark({target:'n',style:'clear'})");
  replies[1]({id:'c',highlights:[]});
  assert.equal(await second,true);
  replies[0]({id:'c',highlights:[{target:'n'}]});
  assert.equal(await first,false);
  assert.deepEqual(h.state.course.highlights,[]);
});
