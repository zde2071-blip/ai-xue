"""Course persistence, learning sessions, notes and sample courses."""
import material_metadata
import learning_units
import calendar_store
import base64
import json
import re
import shutil
import threading
from datetime import datetime
from pathlib import Path
from course_import import (
    effective_note_kind, make_outline, scheduled_lesson, import_course,
)
from course_dialogue import (
    conversation, save_conversation, dialogue_context, plan_chat, get_lesson, list_discussions, chat,
)
from course_notes import (
    finish, get_note,
)
from course_demo import (
    seed_demo, seed_unit_demo,
)


def folder(app, cid, *parts):
    directory = app.VAULT / '课程' / app.valid_id(cid)
    resolved = app.vault_path(directory.joinpath(*parts))
    # Library indexing needs the lexical course directory relative to VAULT.
    return resolved if parts else directory


def course_lock(app, cid):
    with app.LOCK:
        return app.COURSE_LOCKS.setdefault(app.valid_id(cid), threading.RLock())


def version_outline(app, course):
    course['etag'] = app.content_etag([course.get(k) for k in ('blocks', 'method', 'status')])
    return course


def get_course(app, cid):
    path = app.folder(cid, 'course.json')
    if not path.exists():
        raise app.Problem('没有找到这门课程。', 404)
    return app.version_outline(app.read_json(path))


def save_course(app, c):
    c['updated_at'] = app.now()
    app.write_json(app.folder(c['id'], 'course.json'), {k: v for k, v in c.items() if k != 'etag'})
    app.version_outline(c)


def get_block(app, c, bid):
    for b in c['blocks']:
        if b['id'] == bid:
            return b
    raise app.Problem('没有找到这个学习块。', 404)


# Knowledge-library classification is separate from document contents and learning progress.
def state(app):
    courses = app.course_records()
    courses.sort(key=lambda c: c['updated_at'], reverse=True)
    return {'courses': courses, 'settings': app.active_ai(), 'vault': str(app.VAULT), 'method': app.METHOD, 'resources': app.library_items(courses), 'semester_context': app.background_context(),'academic_settings':app.academic_store().document(courses),'units':app.unit_store().index()['items'],'tag_catalog':app.unit_store().catalog()}


def course_command(app, cid, action, data):
    with app.course_lock(cid):
        c = app.get_course(cid)
        if action == 'outline':
            app.check_etag(data, c['etag'])
            if c['status'] != 'planning':
                raise app.Problem('开始学习后暂不支持重排学习块。')
            blocks = data.get('blocks', [])
            if not 1 <= len(blocks) <= 12 or {b.get('id') for b in blocks} != {b['id'] for b in c['blocks']} or len(blocks) != len(c['blocks']):
                raise app.Problem('分块数据不完整。')
            for b in blocks:
                b['title'] = app.clean_text(b.get('title'), 100)
                if not b['title']:
                    raise app.Problem('学习块标题不能为空。')
                b['description'] = app.clean_text(b.get('description'), 300)
                b['points'] = [app.clean_text(p, 180) for p in b.get('points', [])[:6] if app.clean_text(p)]
            c['blocks'] = blocks
            c['method'] = app.clean_text(data.get('method') or c['method'], 4000)
            c['active'] = blocks[0]['id']
            app.save_course(c)
            return c
        if action == 'lesson':
            if c['status'] in ('paused', 'completed'):
                c['session'] = app.uid()
                c['session_blocks'] = []
            return app.get_lesson(c, app.valid_id(data.get('block_id') or c['active']), data.get('exam_id'))
        if action == 'complete':
            bid = app.valid_id(data.get('block_id'))
            app.get_block(c, bid)
            if not app.folder(cid, '讲解', bid + '.md').exists():
                raise app.Problem('请先阅读这个学习块。')
            if bid not in c['completed']:
                c['completed'].append(bid)
            app.save_course(c)
            return c
        if action == 'plan-chat':
            return app.plan_chat(c, data)
        if action == 'chat':
            return app.chat(c, data)
        if action == 'highlight':
            target = app.valid_id(data.get('target'))
            if target not in [b['id'] for b in c['blocks']] + [n['id'] for n in c['notes']]:
                raise app.Problem('标记位置无效。')
            quote = app.clean_text(data.get('quote'), 4000)
            if not quote:
                raise app.Problem('请先选择正文。')
            style = data.get('style', 'highlight')
            if style not in ('highlight', 'underline', 'strike', 'comment', 'clear', 'remove'):
                raise app.Problem('标记样式无效。')
            color = data.get('color', 'yellow')
            if color not in ('yellow', 'green', 'blue', 'pink', 'purple', 'black', 'red'):
                raise app.Problem('高亮颜色无效。')
            start = data.get('start')
            if start is not None and (type(start) is not int or start < 0 or start > 1000000):
                raise app.Problem('标记位置无效。')
            anchor_version = data.get('anchor_version', 1)
            if type(anchor_version) is not int or anchor_version not in (1, 2):
                raise app.Problem('标记位置版本无效。')
            marks = c.setdefault('highlights', [])
            if style == 'remove':
                c['highlights'] = [m for m in marks if not (m['target'] == target and m['id'] in data.get('remove_ids', []))]
            elif style == 'clear':
                c['highlights'] = [m for m in marks if not (m['target'] == target and (
                    (m['id'] in data.get('remove_ids', []))
                    or (m.get('anchor_version', 1) == anchor_version and start is not None and m.get('start') is not None and m['start'] < start + len(quote) and start < m['start'] + len(m['quote']))
                    or (m.get('start') is None and (quote in m['quote'] or m['quote'] in quote))))]
            else:
                existing = next((m for m in marks if m['target'] == target and m['quote'] == quote and m['style'] == style and m.get('start') == start and m.get('anchor_version', 1) == anchor_version), None)
                if existing is None:
                    existing = {'id': app.uid(), 'target': target, 'quote': quote, 'style': style}
                    marks.append(existing)
                existing.update({'color': color, 'start': start, 'anchor_version': anchor_version,
                                 'comment': app.clean_text(data.get('comment', ''), 2000) if style == 'comment' else '',
                                 'before': str(data.get('before', ''))[-32:],
                                 'after': str(data.get('after', ''))[:32]})
            app.save_course(c)
            return c
        if action == 'discussion':
            from course_dialogue import edit_discussion
            return edit_discussion(app, c, data)
        if action == 'finish':
            return app.finish(c, data)
        if action == 'save-note':
            note = app.get_note(cid, app.valid_id(data.get('note_id')))
            if data.get('etag') != note['etag']:
                raise app.Problem('文件已被外部工具修改。你的编辑仍在编辑器中，请先复制保留，再读取最新文件。', 409)
            content = data.get('content')
            if not isinstance(content, str) or len(content) > 1000000:
                raise app.Problem('笔记内容无效或过长。')
            app.write_text(Path(note['path']), content)
            return app.get_note(cid, note['id'])
    raise app.Problem('接口不存在。', 404)
