"""Portable Markdown study packs with bounded vault reads."""
import errno
import json
import os
import re
import stat
from contextlib import ExitStack
from pathlib import Path

from calendar_store import course_identity
from preparation import calendar_exams
from exam_store import merge_legacy
from storage_core import Problem, valid_id

PACK_LIMIT = 8 * 1024 * 1024


def read_stream(stream, limit):
    info = os.fstat(stream.fileno())
    if not stat.S_ISREG(info.st_mode):
        raise Problem('资料文件无效。', 403)
    raw = stream.read(min(info.st_size, limit) + 1)
    if len(raw) > info.st_size:
        raise Problem('资料已更新，请重试。', 409)
    if len(raw) > limit:
        raise Problem('资料超过容量限制。', 413)
    return raw.decode('utf-8-sig', errors='replace')


def read_vault(root, relative, limit):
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
            return read_stream(stream, limit)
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
                return read_stream(stream, limit)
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


def exam_items(root, course):
    workspaces = document(root, '备考.json', {}).get('workspaces', {})
    if not workspaces:
        return
    calendar = document(root, '学习日历.json', {})
    legacy = calendar_exams({'events': [], 'sources': [], 'references': [], **calendar})
    for exam in merge_legacy(legacy, document(root, '考试.json', {}).get('exams', {})):
        if course_identity(course) != course_identity(exam['course']):
            continue
        workspace = workspaces.get(exam['id'], {})
        def item(title, body):
            return {'title': title, 'body': body, 'context': exam['course'] + ' · ' + exam['title']}
        for row in workspace.get('practice', []):
            yield item(row['question'], '\n\n'.join(row.get(k, '') for k in ('answer','feedback','next') if row.get(k)))
        for paper in workspace.get('mock_papers', []):
            for question in paper['questions']:
                yield item(question['prompt'], '\n'.join([paper['title'], *question['options']]))
        summary = workspace.get('summary', {}).get('markdown')
        if summary:
            yield item('知识点总结', summary)
        for attempt in workspace.get('attempts', []):
            for row in attempt['questions']:
                review = attempt.get('review', {}).get(row['id'], {})
                if row.get('correct') is False or review:
                    detail = [attempt['paper_title'], '错题' if row.get('correct') is False else '',
                              '已收藏' if review.get('starred') else '', review.get('note'),
                              row.get('explanation')]
                    yield item(row['prompt'], '\n'.join(filter(None, detail)))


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
