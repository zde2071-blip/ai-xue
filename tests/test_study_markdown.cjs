const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const marked = require('../web/vendor/marked.umd.js');
const source = fs.readFileSync(require.resolve('../web/study-markdown.js'), 'utf8');

// Run the shipped parser. Supply the fragment that the sanitizer hands back,
// so the parser output and post-sanitization DOM operations can be checked independently.
function render(text, {selectors = {}, katex, documentPath = '', sections = false} = {}) {
  const fragment = {querySelectorAll: selector => selectors[selector] || []};
  let parsed, policy;
  const context = {
    window: {}, marked, katex, URLSearchParams,
    DOMPurify: {sanitize(html, options) {
      parsed = html;
      policy = options;
      return fragment;
    }},
    document: {createElement: () => ({
      append(child) { assert.equal(child, fragment); },
      innerHTML: '<p>sanitized fragment</p>'
    })}
  };
  vm.runInNewContext(source, context);
  const html = context.window.StudyMarkdown.render(text, {documentPath, sections});
  return {parsed, policy, html};
}

test('Chinese terms with English parentheses end bold before adjacent text', () => {
  const {parsed} = render('**集合（set）**用来描述对象。对象叫作**元素（element）**。\n\n**元素的互异性（distinctness）**是关键。');
  assert.match(parsed, /<strong>集合（set）<\/strong>用来描述对象。对象叫作<strong>元素（element）<\/strong>。/);
  assert.match(parsed, /<strong>元素的互异性（distinctness）<\/strong>是关键。/);
  const literal = '`**函数（function）**将`';
  assert.match(render(literal).parsed, /<code>\*\*函数（function）\*\*将<\/code>/);
  assert.match(render('**定义 $A$**是集合。').parsed, /<strong>定义 <span class="markdown-inline-math">A<\/span><\/strong>是集合。/);
});

test('render returns the sanitized fragment and forbids active tags and attributes', () => {
  const {parsed, policy, html} = render('<iframe></iframe>\n\nHello');
  assert.match(parsed, /<iframe>/);
  assert.equal(html, '<p>sanitized fragment</p>');
  assert.equal(policy.RETURN_DOM_FRAGMENT, true);
  assert.equal(policy.USE_PROFILES.html, true);
  assert.equal(policy.ALLOW_DATA_ATTR, false);
  for (const tag of ['style', 'iframe', 'form', 'input', 'button']) assert.ok(policy.FORBID_TAGS.includes(tag));
  for (const attr of ['srcset', 'style']) assert.ok(policy.FORBID_ATTR.includes(attr));
});

test('wikilinks escape labels, size images and reject malformed dimensions', () => {
  const {parsed} = render('[[folder/Topic#part|A & B]] ![[plot.png|300x200]] ![[x.jpg|400]] ![[q.svg|0x9]]');
  assert.match(parsed, /title="folder\/Topic#part">A &amp; B<\/a>/);
  assert.match(parsed, /alt="plot.png" title="plot.png" width="300" height="200"/);
  assert.match(parsed, /title="x.jpg" width="400">/);
  assert.match(parsed, /title="q.svg">/);
});

test('display and inline formulas escape markup and leave prices and code literal', () => {
  const {parsed} = render('$$\na < b\n$$\n\n\\(x+y\\) and $z$ and $ 5 $ and `$code$`');
  assert.match(parsed, /class="markdown-display-math">a &lt; b<\/span>/);
  assert.match(parsed, /class="markdown-inline-math">x\+y<\/span>/);
  assert.match(parsed, /class="markdown-inline-math">z<\/span>/);
  assert.match(parsed, /\$ 5 \$ and <code>\$code\$<\/code>/);
});

test('KaTeX receives untrusted text and preserves source on renderer failure', () => {
  for (const fail of [false, true]) {
    const math = {textContent: 'x < y', innerHTML: '',
      classList: {contains: value => value === 'markdown-display-math'}};
    let captured;
    const katex = {renderToString(text, options) {
      captured = {text, display: options.displayMode, trust: options.trust};
      if (fail) throw new Error('bad formula');
      return '<span>formula</span>';
    }};
    render('formula', {selectors: {'.markdown-inline-math,.markdown-display-math': [math]}, katex});
    assert.deepEqual(captured, {text: 'x < y', display: true, trust: false});
    assert.equal(math.innerHTML, fail ? '' : '<span>formula</span>');
    assert.equal(math.textContent, 'x < y');
  }
});

test('callouts retain nesting, folding state and default titles', () => {
  const {parsed} = render('> [!NOTE]+ **Read**\n> ==important== %%private%%\n\n> [!TIP]-\n> body\n\n> [!Warning]\n> body\n\n> ordinary quote');
  assert.match(parsed, /<details class="markdown-callout markdown-callout-note" open><summary><strong>Read<\/strong>/);
  assert.match(parsed, /<mark>important<\/mark>/);
  assert.doesNotMatch(parsed, /private/);
  assert.match(parsed, /markdown-callout-tip"><summary>Tip/);
  assert.match(parsed, /<aside class="markdown-callout markdown-callout-warning">/);
  assert.match(parsed, /<blockquote>/);
});

function link(tagName, title, classes, attrs = {}) {
  const names = new Set(classes);
  return {
    tagName, title, attrs, classList: {contains: name => names.has(name), add: name => names.add(name)},
    getAttribute: key => attrs[key], setAttribute: (key, value) => { attrs[key] = value; },
    removeAttribute(key) { delete this[key]; }, replaceWith(node) { this.replacement = node; }
  };
}

test('links resolve against the current document and scoped heading IDs', () => {
  const note = link('A', 'Concept#Section', ['markdown-wiki-link']);
  const image = link('IMG', '', [], {src: 'my%20pic.png'});
  const anchor = link('A', '', [], {href: '#two%20words'});
  const heading = {textContent: 'Two Words'};
  render('', {documentPath: 'week/笔记.md', selectors: {
    'img,a': [note, image, anchor], '[id],h1,h2,h3,h4,h5,h6': [heading]
  }});
  for (const [node, attr, ref] of [[note, 'href', 'Concept'], [image, 'src', 'my pic.png']]) {
    const url = new URL(node.attrs[attr], 'https://local.invalid');
    assert.equal(url.pathname, '/api/markdown-file');
    assert.equal(url.searchParams.get('document'), 'week/笔记.md');
    assert.equal(url.searchParams.get('ref'), ref);
    assert.equal(url.searchParams.get(node === note ? 'wiki' : 'image'), '1');
  }
  assert.ok(note.classList.contains('markdown-note-link'));
  assert.ok(note.attrs.href.endsWith('#Section'));
  assert.match(heading.id, /^study-md-\d+-Two-Words$/);
  assert.equal(anchor.attrs.href, '#' + heading.id);
});

test('remote images become explicit external links', () => {
  const image = link('IMG', '', [], {src: 'https://example.invalid/photo.png'});
  image.alt = 'Photo';
  render('', {selectors: {'img,a': [image]}});
  assert.equal(image.replacement.href, image.attrs.src);
  assert.equal(image.replacement.textContent, 'Photo');
  assert.equal(image.replacement.target, '_blank');
  assert.equal(image.replacement.rel, 'noopener noreferrer');
});
