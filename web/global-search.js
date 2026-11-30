(() => {
  const dialog = document.querySelector('#global-search');
  const field = dialog.querySelector('input');
  const results = dialog.querySelector('.search-results');
  const types = {course: '课程', material: '资料', note: '笔记', exam: '备考'};
  let revision = 0;
  let timer;

  function open() {
    if (S.demonstration || document.querySelector('dialog[open]')) return;
    field.value = '';
    results.replaceChildren();
    dialog.showModal();
    field.focus();
  }

  async function follow(row) {
    if (S.busy) return;
    dialog.close();
    try {
      if (row.kind === 'course') await loadCourse(row.id);
      else if (row.kind === 'note') await openNote(row.course_id, row.note_id);
      else if (row.kind === 'exam') await StudyNavigation.openExamResult(row.id, row.tab);
      else await openResource(row.id);
    } catch (error) { toast(error.message); }
  }

  function result(row) {
    const button = document.createElement('button');
    const title = document.createElement('strong');
    const context = document.createElement('small');
    title.textContent = row.title;
    context.textContent = [types[row.kind], row.context, row.snippet].filter(Boolean).join(' · ');
    button.append(title, context);
    button.addEventListener('click', () => follow(row));
    return button;
  }

  field.addEventListener('input', () => {
    const request = ++revision;
    clearTimeout(timer);
    const q = field.value.trim();
    results.textContent = q ? '搜索中…' : '';
    if (!q) return;
    timer = setTimeout(async () => {
      try {
        const {results: rows} = await api('/api/search?q=' + encodeURIComponent(q));
        if (revision !== request) return;
        results.replaceChildren(...rows.map(result));
        if (!rows.length) results.textContent = '没有找到匹配项';
      } catch (error) {
        if (revision === request) results.textContent = error.message;
      }
    }, 120);
  });
  dialog.addEventListener('close', () => { revision++; clearTimeout(timer); });
  dialog.querySelector('.search-bar button').addEventListener('click', () => dialog.close());
  document.addEventListener('click', event => {
    if (event.target.closest('[data-global-search]')) open();
  });
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented) return;
    if (dialog.open && event.target === field && ['ArrowDown','Enter'].includes(event.key)) {
      const first = results.querySelector('button');
      event.preventDefault();
      if (event.key === 'Enter') first?.click(); else first?.focus();
      return;
    }
    const typing = event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])');
    if (((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') ||
        (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey)) {
      if (S.demonstration || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      open();
    }
  });
})();
