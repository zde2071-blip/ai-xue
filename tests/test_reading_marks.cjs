const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../web/reading-marks.js'), 'utf8');

function frame() {
  let pending, observer, signal;
  const ranges = [];
  function element() {
    const classes = new Set();
    return {
      children: [], style: {}, dataset: {}, classList: classes,
      append(...children) { this.children.push(...children); },
      replaceChildren(fragment) { this.children = fragment.children; },
      setAttribute(key, value) { this[key] = value; },
      remove() { this.removed = true; }
    };
  }
  const root = Object.assign(element(), {
    clientLeft: 1, clientTop: 2, isConnected: true, addEventListener() {},
    getBoundingClientRect: () => ({left: 5, top: 3})
  });
  root.classList.remove = name => root.classList.delete(name);
  const block = {parentElement: root};
  const document = {
    createElement: tag => tag === 'canvas' ? {getContext: () => null} : element(),
    createDocumentFragment: element,
    createRange() {
      let current, start;
      return {
        setStart(node, offset) { current = node; start = offset; },
        setEnd(node, end) { assert.equal(node, current); ranges.push([start, end]); },
        getClientRects: () => current.rects
      };
    }
  };
  const context = {
    document, window: {addEventListener(event, callback, options) { signal = options.signal; }},
    getComputedStyle: node => ({fontSize: '20px', lineHeight: '20px', ...node.css}),
    requestAnimationFrame(fn) { pending = fn; return 1; },
    cancelAnimationFrame() { pending = null; }, AbortController,
    ResizeObserver: class {
      constructor() { observer = this; }
      observe(node) { assert.equal(node, root); }
      disconnect() { this.disconnected = true; }
    }
  };
  vm.runInNewContext(source, context);
  function paint(nodes, marks) {
    context.window.StudyReadingMarks.mount(root, nodes, marks);
    pending();
    return root.children.map(layer => layer.children);
  }
  return {root, block, ranges, paint, clear: () => context.window.StudyReadingMarks.mount(null),
    stopped: () => observer.disconnected && signal.aborted && !pending};
}

function rect(left, right, top, bottom) {
  return {left, right, top, bottom, width: right - left, height: bottom - top};
}

function item(block, start, end, rects, math = false) {
  const formula = math ? {parentElement: {closest: () => block}} : null;
  const strut = {css: {verticalAlign: '-4px'}, getBoundingClientRect: () => ({bottom: 31})};
  const base = {querySelector: () => strut};
  const parentElement = {closest: selector => selector === '.katex' ? formula : selector === '.base' ? base : block};
  return {start, end, node: {length: end - start, parentElement, rects}};
}

test('one underline joins formula and text across nodes and splits at a wrapped line', () => {
  const {block, ranges, paint} = frame();
  const nodes = [item(block, 0, 3, [rect(10, 25, 8, 31)], true),
    item(block, 3, 9, [rect(25, 60, 12, 32), rect(10, 30, 32, 52)]),
    item(block, 9, 10, [rect(30, 40, 32, 52)])];
  const [highlights, ink] = paint(nodes, [{id: 'u', start: 1, end: 8, style: 'underline', color: 'red'}]);
  assert.deepEqual(ranges, [[1, 3], [0, 5]]);
  assert.equal(highlights.length, 0);
  assert.deepEqual(ink.map(bar => bar.style), [
    {left: '4px', top: '27.5px', width: '50px', height: '1.5px', backgroundColor: '#c74343'},
    {left: '4px', top: '47.5px', width: '20px', height: '1.5px', backgroundColor: '#c74343'}
  ]);
  assert.deepEqual(ink.map(bar => bar.dataset.markId), ['u', 'u']);
});

test('highlights clip to scrollport borders and discard empty or invisible rectangles', () => {
  const {block, paint} = frame();
  Object.assign(block, {
    css: {overflowX: 'scroll', overflowY: 'hidden'}, clientLeft: 2, clientTop: 3,
    clientWidth: 20, clientHeight: 10, getBoundingClientRect: () => ({left: 10, top: 20})
  });
  const [highlights, ink] = paint([item(block, 0, 3, [
    rect(0, 50, 10, 40), rect(5, 5, 5, 10), rect(0, 50, 100, 110)
  ])], [{id: 'h', start: 0, end: 3, style: 'highlight', color: 'invalid'}]);
  assert.equal(ink.length, 0);
  assert.equal(highlights.length, 1);
  assert.deepEqual(highlights[0].style, {left: '6px', top: '18px', width: '20px', height: '10px'});
  assert.ok(highlights[0].classList.has('color-yellow'));
});

test('strikes in separate blocks stay separate and clearing marks disposes layers and listeners', () => {
  const {block, root, paint, clear, stopped} = frame();
  const nodes = [item(block, 0, 1, [rect(10, 20, 10, 30)]),
    item({parentElement: root}, 1, 2, [rect(22, 30, 10, 30)])];
  const [, ink] = paint(nodes, [{id: 's', start: 0, end: 2, style: 'strike'}]);
  assert.deepEqual(ink.map(bar => [bar.style.top, bar.style.width, bar.style.backgroundColor]),
    [['15px', '10px', '#444'], ['15px', '8px', '#444']]);
  assert.ok(root.classList.has('reading-mark-host'));
  clear();
  assert.ok(stopped());
  assert.ok(root.children.every(layer => layer.removed));
  assert.equal(root.classList.has('reading-mark-host'), false);
});
