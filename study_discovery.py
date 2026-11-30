"""Cross-course discovery and portable Markdown study packs."""
import errno
import json
import os
import re
import stat
import threading
from collections import OrderedDict
from contextlib import ExitStack
from pathlib import Path

from calendar_store import course_identity
from preparation import calendar_exams
from storage_core import Problem, valid_id

PACK_LIMIT = 8 * 1024 * 1024
SEARCH_NOTE_LIMIT = 4_000_004  # Up to a million user-editable Unicode characters and BOM.


# Small generated notes are repeatedly searched as the user types. Revalidate
# the opened descriptor on every request, including edits by external editors.
_note_cache = OrderedDict()
_cache_lock = threading.Lock()


def read_stream(stream, limit, prefix):
    info = os.fstat(stream.fileno())
    if not stat.S_ISREG(info.st_mode):
        raise Problem('资料文件无效。', 403)
    key = None
    if prefix and info.st_size <= 32 * 1024:
        key = (info.st_dev, info.st_ino, info.st_mtime_ns, info.st_ctime_ns, info.st_size, limit)
        with _cache_lock:
            if key in _note_cache:
                _note_cache.move_to_end(key)
                return _note_cache[key]
    raw = stream.read(min(info.st_size + 1, limit) if prefix else min(info.st_size, limit) + 1)
    if not prefix and len(raw) > info.st_size:
        raise Problem('资料已更新，请重试。', 409)
    if len(raw) > limit:
        raise Problem('资料超过容量限制。', 413)
    text = raw.decode('utf-8-sig', errors='replace')
    if key and len(raw) == info.st_size:
        with _cache_lock:
            _note_cache[key] = text
            if len(_note_cache) > 128:
                _note_cache.popitem(last=False)
    return text


def read_vault(root, relative, limit, *, prefix=False):
    """Pin each directory during traversal, rejecting symlinks and special files."""
    path = Path(relative)
    if path.is_absolute() or '..' in path.parts or not path.name:
        raise Problem('资料路径无效。', 403)
    if os.open not in os.supports_dir_fd:
        # Windows cannot open children relative to a pinned directory descriptor.
        root = root.resolve()
        target = root / path
        if target.resolve() != target:
            raise Problem('资料路径无效。', 403)
        with target.open('rb') as stream:
            if target.resolve() != target or not os.path.samestat(os.fstat(stream.fileno()), target.stat()):
                raise Problem('资料路径已改变。', 403)
            return read_stream(stream, limit, prefix)
    flags = os.O_RDONLY | os.O_DIRECTORY
    try:
        with ExitStack() as stack:
            directory = os.open(root, flags)
            stack.callback(os.close, directory)
            for part in path.parts[:-1]:
                directory = os.open(part, flags | os.O_NOFOLLOW, dir_fd=directory)
                stack.callback(os.close, directory)
            fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
            with os.fdopen(fd, 'rb') as stream:
                return read_stream(stream, limit, prefix)
    except OSError as error:
        if error.errno in (errno.ELOOP, errno.ENOTDIR):
            raise Problem('资料路径无效。', 403) from None
        raise


def document(root, path, default=None):
    try:
        return json.loads(read_vault(root, path, PACK_LIMIT))
    except FileNotFoundError:
        if default is None:
            raise Problem('资料不存在。', 404) from None
        return default


def exam_items(root, course=None):
    workspaces = document(root, '备考.json', {}).get('workspaces', {})
    if not workspaces:
        return
    calendar = document(root, '学习日历.json', {})
    for exam in calendar_exams({'events': [], 'sources': [], 'references': [], **calendar}):
        if course is not None and course_identity(course) != course_identity(exam['course']):
            continue
        workspace = workspaces.get(exam['id'], {})
        def item(title, body, tab='mock'):
            return {'kind': 'exam', 'id': exam['id'], 'title': title, 'body': body,
                    'context': exam['course'] + ' · ' + exam['title'], 'tab': tab}
        for row in workspace.get('practice', []):
            yield item(row['question'], '\n\n'.join(row.get(k, '') for k in ('answer','feedback','next') if row.get(k)))
        for paper in workspace.get('mock_papers', []):
            for question in paper['questions']:
                yield item(question['prompt'], '\n'.join([paper['title'], *question['options']]))
        summary = workspace.get('summary', {}).get('markdown')
        if summary:
            yield item('知识点总结', summary, 'summary')
        for attempt in workspace.get('attempts', []):
            for row in attempt['questions']:
                review = attempt.get('review', {}).get(row['id'], {})
                if row.get('correct') is False or review:
                    detail = [attempt['paper_title'], '错题' if row.get('correct') is False else '',
                              '已收藏' if review.get('starred') else '', review.get('note'),
                              row.get('explanation')]
                    yield item(row['prompt'], '\n'.join(filter(None, detail)))


def search(app, query):
    needle = query.strip().casefold()
    if len(needle) > 160:
        raise Problem('搜索词最多 160 个字符。')
    hits = []
    def match(kind, id, title, body='', context='', **extra):
        label = title.casefold()
        index = body.casefold().find(needle)
        rank = (0 if label == needle else 1 if label.startswith(needle) else 2 if needle in label
                else 3 if needle in context.casefold() else 4)
        if rank == 4 and index < 0:
            return
        start = max(0, index - 35)
        snippet = ' '.join(body[start:start+150].split())
        hits.append(((rank, label, kind, id, snippet), dict(kind=kind, id=id, title=title,
                     context=context, snippet=snippet, **extra)))
    if needle:
        courses = app.course_records()
        for c in courses:
            match('course', c['id'], c['title'], c.get('overview',''), c.get('course_label',''))
        for row in app.library_items(courses):
            if not row['available']:
                continue
            context = ' · '.join(filter(None, [row['course_title'], row['filename'], row.get('chapter'),
                      row.get('topic'), row.get('class_type'), *flatten_tags(row.get('tags',{}))]))
            body = ''
            if row.get('note_id'):
                try:
                    body = read_vault(app.VAULT, row['relative_path'], SEARCH_NOTE_LIMIT, prefix=True)
                except FileNotFoundError:
                    continue
            match('note' if row.get('note_id') else 'material', row['id'], row['title'], body, context,
                  course_id=row.get('course_id'), note_id=row.get('note_id'))
        for row in exam_items(app.VAULT):
            match(**row)
    hits.sort(key=lambda hit: hit[0])
    return {'results': [row for _, row in hits[:50]]}


def flatten_tags(tags):
    for value in tags.values():
        for tag in value if isinstance(value, list) else [value]:
            if tag:
                yield str(tag)


def study_pack(app, cid):
    base = Path('课程') / valid_id(cid)
    course = document(app.VAULT, base / 'course.json')
    chunks = bytearray()
    def add(text):
        data = (text + '\n\n').encode()
        if len(chunks) + len(data) > PACK_LIMIT:
            raise Problem('学习包超过容量限制。', 413)
        chunks.extend(data)
    add('# ' + course['title'])
    add('## 学习大纲与进度')
    add(course.get('overview', ''))
    done = set(course['completed'])
    for block in course['blocks']:
        add(f"- [{'x' if block['id'] in done else ' '}] {block['title']}")
        add('\n'.join(filter(None, [block.get('description'), *('  - ' + p for p in block.get('points', []))])))
    add('## 学习笔记')
    for note in course['notes']:
        add('### ' + note['title'])
        try:
            add(read_vault(app.VAULT, base / '笔记' / (valid_id(note['id']) + '.md'), PACK_LIMIT-len(chunks)))
        except FileNotFoundError:
            raise Problem('笔记文件缺失，请检查知识库。', 409) from None
    add('## 备考复习')
    label = course.get('tags', {}).get('course') or course.get('course_label') or course['title']
    for row in exam_items(app.VAULT, label):
        add('### ' + row['title'])
        add(row['context'] + '\n\n' + row['body'])
    stem = re.sub(r'[^\w -]+', '_', course['title'])[:60].strip(' _') or '课程'
    return bytes(chunks), stem + '-学习包.md'
