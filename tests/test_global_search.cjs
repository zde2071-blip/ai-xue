const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(api) {
  class Element {
    handlers = {};
    children = [];
    addEventListener(name, action) { this.handlers[name] = action; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    focus() { this.focused = true; }
    close() { this.open = false; this.handlers.close(); }
    showModal() { this.open = true; }
    set innerHTML(value) { throw Error('Search results must use text nodes'); }
  }
  const doc = new Element(), dialog = new Element(), field = new Element();
  const results = new Element(), close = new Element(), opened = [];
  let timer;
  doc.querySelector = selector => selector === '#global-search' || dialog.open ? dialog : null;
  doc.createElement = () => new Element();
  dialog.querySelector = selector => ({input: field, '.search-results': results, '.search-bar button': close})[selector];
  vm.runInNewContext(fs.readFileSync('web/global-search.js', 'utf8'), {
    document: doc, S: {}, api, setTimeout: task => { timer = task; }, clearTimeout() {},
    openNote: (...args) => opened.push(args),
  });
  function key(key, typing, ctrlKey = false) {
    doc.handlers.keydown({key, ctrlKey, target: {closest: () => typing}, preventDefault() {}});
  }
  function query(value) { field.value = value; field.handlers.input(); return timer(); }
  return {dialog, results, opened, key, query};
}

test('slash respects input focus and Ctrl+K opens search', () => {
  const page = setup();
  page.key('/', true);
  assert.ok(!page.dialog.open);
  page.key('/', false);
  assert.ok(page.dialog.open);
  page.dialog.close();
  page.key('k', true, true);
  assert.ok(page.dialog.open);
});

test('search encodes queries, renders untrusted text and opens the selected note', async () => {
  const title = '<svg/onload=alert(1)>';
  const page = setup(async url => {
    assert.equal(url, '/api/search?q=%3C%26');
    return {results: [{kind: 'note', course_id: 'c', note_id: 'n', title, snippet: title}]};
  });
  page.key('/', false);
  await page.query('<&');
  const [button] = page.results.children;
  assert.equal(button.children[0].textContent, title);
  assert.ok(button.children[1].textContent.includes(title));
  await button.handlers.click();
  assert.deepEqual(page.opened, [['c', 'n']]);
});

test('late search responses cannot replace a newer result', async () => {
  let finish;
  const page = setup(url => url.endsWith('old') ? new Promise(resolve => { finish = resolve; }) : {results: []});
  const old = page.query('old');
  await page.query('new');
  finish({results: [{title: 'stale'}]});
  await old;
  assert.equal(page.results.children.length, 0);
  assert.equal(page.results.textContent, '没有找到匹配项');
});
