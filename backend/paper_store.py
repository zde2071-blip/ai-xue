"""Versioned papers and closed-book rounds sharing the existing preparation file."""
from datetime import datetime, timezone
import time

import academic_import
import calendar_store
import exam_practice as quiz
from exam_store import field
from storage_core import Problem, now, uid, valid_id


def public_workspace(item):
    """Don't send old answer keys, including archived versions and pending attempts."""
    public = {k: v for k, v in item.items() if k not in ('paper_history', 'drafts', 'events', 'mock_papers', 'review_notes')}
    busy = {d['paper_id'] for d in item.get('drafts', [])}
    public['mock_papers'] = [quiz.public_paper(p, closed=p['id'] in busy) for p in item.get('mock_papers', [])]
    if busy:
        public['attempts'] = [a for a in item.get('attempts', []) if a['paper_id'] not in busy]
    return public


def publish(item, papers, *, as_new=False):
    """Keep an old version addressable while a student is sitting it."""
    active = {p['id']: p for p in item.get('mock_papers', [])}
    for paper in papers:
        previous = active.get(paper['id'])
        if as_new and previous and previous['version'] != paper['version']:
            # One source can contain several same-named sets. Replaying an
            # identical import must recover the same ID, even in another order.
            paper['id'] = quiz.identifier(paper['id'], paper['version'])
            quiz.stabilize(paper)
            previous = active.get(paper['id'])
        if previous and previous['version'] != paper['version']:
            history = item.setdefault('paper_history', {})
            history[previous['version']] = previous
        active[paper['id']] = paper
    item['mock_papers'] = list(active.values())


def shelf(item):
    """Ordered paper IDs for this exam. Older workspaces keep their active work in view."""
    available = {p['id'] for p in item.get('mock_papers', [])}
    selected = item.get('paper_shelf')
    if selected is None:
        selected = [a['paper_id'] for a in item.get('attempts', [])]
    return list(dict.fromkeys(pid for pid in [*selected, *(d['paper_id'] for d in item.get('drafts', []))]
                              if pid in available))


def select_papers(item, ids, remove=False):
    # The shelf never owns the originals, answer keys, versions or review notes.
    available = {p['id'] for p in item.get('mock_papers', [])}
    if not isinstance(ids, list) or not ids or not all(isinstance(pid, str) and pid in available for pid in ids):
        raise Problem('请选择本场考试中的试卷。')
    selected = shelf(item)
    if remove:
        removing = set(ids)
        if any(d['paper_id'] in removing for d in item.get('drafts', [])):
            raise Problem('请先完成本卷的作答。', 409)
        item['paper_shelf'] = [pid for pid in selected if pid not in removing]
    else:
        item['paper_shelf'] = list(dict.fromkeys([*selected, *ids]))


def find_paper(item, key, version=None):
    papers = item.get('mock_papers', [])
    if version:
        papers = [*papers, *item.get('paper_history', {}).values()]
    for paper in papers:
        if paper['id'] == key and (not version or paper['version'] == version):
            return paper
    raise Problem('试卷版本已变化，请重新打开。', 409)


def current_time():
    return int(time.time() * 1000)


def check_question(item, attempt_id, question_id):
    attempt = next((a for a in item.get('attempts', []) if a['id'] == attempt_id), None)
    if attempt:
        for question in attempt['questions']:
            if question['id'] == question_id:
                return attempt, question
    raise Problem('请先选择一次已交卷的题目。', 404)


def timeline(item):
    """Project an append-only history. An explanation never increments independent wins."""
    events = item.get('events', [])
    judged = {(e['attempt_id'], e['question_id']): e['correct'] for e in events if e['kind'] == 'judge'}
    groups = {}
    for a in item.get('attempts', []):
        for index, q in enumerate(a['questions']):
            key = q['id']
            row = groups.setdefault(key, {'id': key, 'paper_id': a['paper_id'], 'title': a['paper_title'],
                                          'attempts': [], 'events': [], 'independent': 0, 'hinted': 0,
                                          'redos': 0, 'full_rounds': 0, 'flagged': False, 'status': 'pending'})
            manual = judged.get((a['id'], key))
            correct = q['correct'] if q['correct'] is not None else manual
            entry = a.get('review', {}).get(key, {})
            starred = entry.get('starred', False)
            doubtful = starred or any(m.get('kind') == 'doubt' for m in entry.get('marks', []))
            translated = any(m.get('kind') == 'translate' for m in entry.get('marks', []))
            mode = a.get('mode', 'full')
            assisted = bool(a.get('hinted'))
            row.update(last=a['id'], number=q.get('original_number') or (index+1 if mode == 'full' else row.get('number',1)))
            row['attempts'].append({'id': a['id'], 'mode': mode, 'correct': correct, 'starred': starred,
                                    'hinted': assisted, 'self_marked': manual is not None, 'doubtful': doubtful, 'translated': translated})
            row['flagged'] |= doubtful or translated or correct is not True
            row['wrong_count'] = row.get('wrong_count', 0) + int(correct is False)
            row['doubtful'] = row.get('doubtful', False) or doubtful
            row['translated'] = row.get('translated', False) or translated
            row['full_rounds'] += mode == 'full'
            row['redos'] += mode in ('retry','subset')
            if correct is True:
                row['status'] = 'hinted' if assisted else 'independent'
                row[row['status']] += 1
            else:
                row['status'] = 'wrong' if correct is False else 'pending'
    for event in events:
        row = groups.get(event['question_id'])
        if not row:
            continue
        row['events'].append(event)
        if event.get('target'):
            row['target'] = event['target']
        if event['kind'] == 'understood' and row['last'] == event['attempt_id'] and row['status'] in ('wrong', 'pending'):
            row['status'] = 'understood'
    return list(groups.values())


def sheet_questions(count, sections):
    """Keep older generic answer sheets usable, and keep mixed papers local."""
    if sections is None:
        sections = [{'type': 'written', 'count': count}]
    if not isinstance(sections, list) or not 1 <= len(sections) <= count:
        raise Problem('请按原卷顺序填写答题卡。')
    questions = []
    for idx, group in enumerate(sections, 1):
        if not isinstance(group, dict):
            raise Problem('请检查答题卡的分段。')
        kind, size = group.get('type'), group.get('count')
        if (not isinstance(kind, str) or kind not in quiz.TYPES | quiz.FORMATS or
                type(size) is not int or not 1 <= size <= count-len(questions)):
            raise Problem('请检查答题卡的题型和题量。')
        base = {'type': kind}
        if len(sections) > 1:
            base['section'] = f'第 {idx} 部分'
        if kind in ('single', 'multiple'):
            choices = group.get('choices', 4)
            if type(choices) is not int or not 2 <= choices <= 12:
                raise Problem('请选择每题 2 至 12 个选项。')
            base['options'] = list('ABCDEFGHIJKL'[:choices])
        for _ in range(size):
            number = len(questions)+1
            questions.append({**base, 'prompt': f'请对照原卷作答第 {number} 题。'})
    if len(questions) != count:
        raise Problem('各部分的题量合计与答题卡不符。')
    return questions


def new_paper(row, material):
    """Manual transcription or a numbered answer sheet over a student-selected original."""
    if not isinstance(row, dict):
        raise Problem('请填写试卷。')
    title = field(row.get('title'), 160)
    questions = row.get('questions')
    sheet = row.get('sheet')
    if sheet is not None:
        if not material or type(sheet) is not int or not 1 <= sheet <= 150:
            raise Problem('请选择无答案原卷，并填写 1 至 150 题。')
        questions = sheet_questions(sheet, row.get('sections'))
    if not title or not isinstance(questions, list) or not 1 <= len(questions) <= 150:
        raise Problem('请填写试卷名称和 1 至 150 道题。')
    for raw in questions:
        if not isinstance(raw, dict) or not field(raw.get('prompt'), 12000):
            raise Problem('请填写完整的题干。')
        field(raw.get('explanation', ''), 4000)
        options = raw.get('options', [])
        answers = raw.get('answer', [])
        if not isinstance(options, list) or len(options) > 12 or not all(field(x, 3000) for x in options):
            raise Problem('请检查选择题选项。')
        if not isinstance(answers, list) or len(answers) > 20:
            raise Problem('请检查参考答案。')
        if raw.get('type') == 'blank' and not all(field(value, 1000) for value in answers):
            raise Problem('填空题参考答案不能为空。')
    category = row.get('category', 'sample' if material and material.get('kind') == 'mock' else 'past')
    if category not in ('past', 'sample', 'classroom'):
        raise Problem('请选择真题、老师样题或课堂习题。')
    source = material['filename'] if material else '手动录入'
    key = quiz.identifier(material['id'] if material else source, title.casefold())
    if category in ('classroom', 'sample'):
        key = quiz.identifier(category, key)
    paper, = quiz.clean_papers([{'source': source, 'title': title, 'questions': questions}], {source}) or [None]
    if not paper or len(paper['questions']) != len(questions):
        raise Problem('题目不完整，请核对题干与选项。')
    paper['id'] = key
    paper['category'] = category
    paper['material_id'] = material['id'] if material else ''
    paper['sheet'] = bool(sheet)
    paper['origin'] = material.get('origin', 'upload') if material else 'manual'
    for raw, q in zip(questions, paper['questions']):
        if raw.get('answer') and not q['answer'] and q['type'] != 'written':
            raise Problem('参考答案与选项不符。')
    quiz.stabilize(paper)
    return paper


def checked_answers(paper, data, draft=None):
    answers = data.get('answers', {})
    try:
        result = quiz.grade(paper, answers, data.get('review'))
    except ValueError as error:
        raise Problem(str(error)) from None
    if any(isinstance(v, str) and len(v) > 12000 for v in answers.values()):
        raise Problem('每题作答最多 12000 字。')
    for qid, review in result['review'].items():
        existing = (draft or {}).get('review', {}).get(qid, {}).get('images', [])
        if any(image not in existing for image in review.get('images', [])):
            raise Problem('手写附件必须先上传至当前题目。')
    index = data.get('index', 0)
    if type(index) is not int or not 0 <= index < len(paper['questions']):
        raise Problem('题号无效。')
    return {'answers': answers, 'review': result['review'], 'index': index}


def paper_for(item, draft):
    if draft['mode'] == 'retry':
        attempt, question = check_question(item, draft['source_attempt'], draft['question_id'])
        original = {k: v for k, v in question.items() if k not in ('response', 'correct')}
        if draft.get('original_number'):
            original['original_number'] = draft['original_number']
        return {'id': attempt['paper_id'], 'title': attempt['paper_title'],
                'version': draft['paper_version'], 'questions': [original],
                'category': attempt.get('category','past'),
                'material_id': attempt.get('material_id', ''), 'sheet': attempt.get('sheet', False)}
    paper = find_paper(item, draft['paper_id'], draft['paper_version'])
    if draft['mode'] == 'subset':
        ids = set(draft['question_ids'])
        return {**paper, 'questions': [{**q, 'original_number': i} for i, q in enumerate(paper['questions'], 1) if q['id'] in ids]}
    return paper


def retry_hint(host, item, draft):
    """A student may use their own past reflection as a hint for an ungraded paper."""
    if draft['mode'] != 'retry':
        return None
    _, question = check_question(item, draft['source_attempt'], draft['question_id'])
    for event in reversed(item.get('events', [])):
        if event.get('kind') == 'cause' and event.get('question_id') == draft['question_id']:
            cause = read_cause(host, event)
            if not cause.get('missing') and cause['text'].strip():
                return {'explanation': cause['text'], 'source': '上次的错因旁注'}
    if question.get('explanation') or question.get('answer'):
        return {'explanation': question.get('explanation', ''), 'answer': question.get('answer', []),
                'source': '参考解析' if question.get('explanation') else '参考答案'}
    return None


def public_draft(host, item, draft):
    result = {**draft, 'paper': quiz.public_paper(paper_for(item, draft),closed=True)}
    if draft['mode'] == 'retry':
        result['hint_available'] = retry_hint(host, item, draft) is not None
    return result


def archive(item, draft, *, expired=False):
    paper = paper_for(item, draft)
    result = quiz.grade(paper, draft['answers'], draft['review'])
    full = sum(a['paper_id'] == paper['id'] and a.get('mode', 'full') == 'full' for a in item.get('attempts', []))
    attempt = {**result, 'id': draft['id'], 'paper_id': paper['id'], 'paper_version': paper['version'],
               'paper_title': paper['title'], 'material_id': paper.get('material_id', ''), 'sheet': paper.get('sheet', False),
               'category': paper.get('category','past'), 'mode': draft['mode'], 'round': full + 1 if draft['mode'] == 'full' else None,
               'source_attempt': draft.get('source_attempt'), 'hinted': draft.get('hinted', False),
               'started_ms': draft['started_ms'], 'deadline_ms': draft['deadline_ms'], 'expired': expired,
               'submitted_at': datetime.fromtimestamp(draft['deadline_ms'] / 1000, timezone.utc).astimezone().isoformat()
               if expired else now()}
    item.setdefault('attempts', []).append(attempt)
    item['drafts'].remove(draft)
    return attempt


def expire(item):
    expired = [d for d in item.get('drafts', []) if d['deadline_ms'] and d['deadline_ms'] <= current_time()]
    for draft in expired:
        archive(item, draft, expired=True)
    return expired


def start(item, data):
    mode = data['action']
    if mode == 'retry':
        attempt, q = check_question(item, data.get('attempt_id'), data.get('question_id'))
        paper_id = attempt['paper_id']
        version = attempt.get('paper_version') or quiz.identifier(q['id'])
        window = 0
    else:
        paper = find_paper(item, data.get('paper_id'))
        paper_id, version = paper['id'], paper['version']
        if data.get('paper_version') != version:
            raise Problem('试卷已更新，请重新打开。', 409)
        window = data.get('minutes')
        if data.get('untimed') is True:
            window = 0
        elif type(window) is not int or not 1 <= window <= 600:
            raise Problem('请设置 1 至 600 分钟的闭卷时间。')
    if any(d['paper_id'] == paper_id for d in item.get('drafts', [])):
        raise Problem('这份卷子还有未交卷的作答，请先恢复。', 409)
    stamp = current_time()
    draft = {'id': uid(), 'paper_id': paper_id, 'paper_version': version, 'started_ms': stamp,
             'deadline_ms': stamp + window * 60000 if window else None,
             'mode': 'retry' if mode == 'retry' else 'full', 'answers': {}, 'review': {}, 'index': 0}
    if mode == 'retry':
        number = q.get('original_number') or attempt['questions'].index(q)+1
        draft.update(source_attempt=attempt['id'], question_id=q['id'], hinted=False, original_number=number)
    elif 'question_ids' in data:
        ids = data['question_ids']
        if (not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids) or
                len(ids) != len(set(ids)) or not set(ids) <= {q['id'] for q in paper['questions']}):
            raise Problem('请选择本卷中的有效题目。')
        draft.update(mode='subset', question_ids=ids)
    item.setdefault('drafts', []).append(draft)
    item['paper_shelf'] = shelf(item)
    return draft


class Rounds:
    def __init__(self, host):
        from preparation import Preparation
        self.h = host
        self.prep = Preparation(host)

    def load(self, key):
        exam = self.prep.workspace_exam(key)
        doc = self.prep.document()
        item = doc.setdefault('workspaces', {}).setdefault(key, {
            'notes': [], 'materials': [], 'analysis': {}, 'practice': []})
        return exam, doc, item

    def write(self, doc, sidecar=None):
        expected = doc.pop('etag')
        if expected != self.prep.document()['etag']:
            raise Problem('作答已在别处更新，未覆盖原记录。', 409)
        if sidecar:
            # A reference lookup may have taken time. Only publish the new
            # sidecar once the preparation version was checked again.
            path, content = sidecar
            academic_import.publish_original(path, content, self.prep.fail)
            if expected != self.prep.document()['etag']:
                raise Problem('作答已在别处更新。新旁注单独保留，请重新关联。', 409)
        self.h['write_json'](self.prep.path, doc)

    def view(self, key):
        with self.h['LOCK']:
            exam, doc, item = self.load(key)
            if expire(item):
                self.write(doc)
                exam, doc, item = self.load(key)
            drafts = [public_draft(self.h, item, d) for d in item.get('drafts', [])]
            completed = {a['paper_id'] for a in item.get('attempts', [])}
            for draft in drafts:
                draft['has_attempt'] = draft['paper_id'] in completed
            public = public_workspace(item)
            visible = {a['id'] for a in public.get('attempts', [])}
            public['events'] = [e for e in self.read_events(item) if e['attempt_id'] in visible]
            return {'etag': doc['etag'], 'exam_id': key, 'now_ms': current_time(), 'drafts': drafts,
                    'shelf': shelf(item), 'papers': public['mock_papers'], 'attempts': public.get('attempts', []),
                    'materials': self.prep.paper_materials(exam, item), 'review': timeline(public),
                    'analysis': item.get('analysis', {}),
                    'review_notes': {pid: {'id': r['id'], 'title': r['title'], 'pending': bool(r.get('pending'))} for pid, r in item.get('review_notes', {}).items()
                                     if not any(d['paper_id'] == pid for d in drafts)}}

    def read_events(self, item):
        for event in item.get('events', []):
            if event.get('kind') != 'cause':
                yield event
                continue
            yield read_cause(self.h, event)

    def event(self, item, exam, data):
        action = data['action']
        a, q = check_question(item, data.get('attempt_id'), data.get('question_id'))
        if any(d['paper_id'] == a['paper_id'] for d in item.get('drafts', [])):
            raise Problem('本卷正在作答，请交卷后再复盘。', 409)
        event = {'id': uid(), 'kind': action, 'attempt_id': a['id'], 'question_id': q['id'], 'at': now()}
        if action == 'judge':
            if q['correct'] is not None or type(data.get('correct')) is not bool:
                raise Problem('只有缺少参考答案的题目可以自评。')
            if data['correct'] and not (q['response'] or a.get('review', {}).get(q['id'], {}).get('images')):
                raise Problem('未作答的题目不能标为做对。')
            event['correct'] = data['correct']
        if action in ('link', 'cause') and data.get('target'):
            event['target'] = self.target(exam, data['target'])
        if action == 'link' and not event.get('target'):
            raise Problem('请选择要对照的课件。')
        sidecar = None
        if action == 'cause':
            reason = field(data.get('text'), 6000)
            if not reason:
                raise Problem('请写下错因。')
            path = cause_path(self.h, event['id'])
            sidecar = path, reason.encode('utf-8')
        item.setdefault('events', []).append(event)
        if a.get('reviewed_at') and action in ('cause','judge') and a['paper_id'] in item.get('review_notes',{}):
            item['review_notes'][a['paper_id']]['pending']=True
        return sidecar

    def original(self, exam, raw):
        """An unstudied original is a valid reference. It never creates a learning unit."""
        item = self.h['find_library_item'](raw['material_id'])
        if (not item['available'] or item.get('note_id') or item['kind'] == 'notes'
                or item.get('role') in ('syllabus', 'timetable')):
            raise Problem('原课件已变化，请重新选择。', 409)
        course_id = item.get('unit_id')
        course = self.h['get_course'](course_id) if course_id else None
        label = item.get('tags', {}).get('course') or (self.h['unit_store']().tags(course)['course'] if course else '')
        if calendar_store.course_identity(label) != calendar_store.course_identity(exam['course']):
            raise Problem('只能关联本课程的原课件。')
        if not raw.get('version') or raw['version'] != self.h['file_store']().snapshot(item):
            raise Problem('原课件已在外部更新，请先重新对照。', 409)
        target = {'material_id': item['id'], 'version': raw['version']}
        if course_id:
            target['course_id'] = course_id
        return item, target

    def target(self, exam, raw):
        if not isinstance(raw, dict):
            raise Problem('请检查引用。')
        if raw.get('material_id') and not raw.get('note_id'):
            item, target = self.original(exam, raw)
        else:
            course = self.h['get_course'](valid_id(raw.get('course_id')))
            label = self.h['unit_store']().tags(course)['course']
            if calendar_store.course_identity(label) != calendar_store.course_identity(exam['course']):
                raise Problem('只能关联本课程的资料。')
            target = {'course_id': course['id']}
            if raw.get('note_id'):
                note = self.h['get_note'](course['id'], valid_id(raw['note_id']))
                if raw.get('etag') != note['etag']:
                    raise Problem('关联笔记已在外部更新，请先重新对照。', 409)
                target['note_id'] = note['id']
            else:
                # An ID by itself is not proof of which original the student saw.
                item, target = self.original(exam, {**raw, 'material_id': 'source-' + course['id']})
        if raw.get('page') is not None:
            page = raw['page']
            if type(page) is not int or not 1 <= page <= 10000:
                raise Problem('请填写有效的原课件页码。')
            if not target.get('note_id'):
                from original_inputs import select_pages
                path = self.h['library_path'](item['relative_path'])
                try:
                    if path.stat().st_size > 15*1024*1024:
                        raise Problem('原课件超过 15 MB。')
                    select_pages(item['filename'], path.read_bytes(), str(page))
                except (OSError, ValueError, IndexError, KeyError):
                    raise Problem('无法定位原课件页码，请检查原件。') from None
            target['page'] = page
        return target

    def action(self, data):
        key, action = data.get('exam_id'), data.get('action')
        if action == 'catalogue':
            from practice_planner import catalogue
            return catalogue(self, data)
        if action == 'propose':
            from practice_planner import propose
            return propose(self, data)
        if action in ('simulate', 'classroom'):
            from practice_builder import build
            return build(self, data)
        if action == 'paper_quote':
            from practice_paper import selection
            return selection(self, data)
        if action == 'translate':
            from practice_tools import translate
            return translate(self, data)
        if action in ('explain', 'finish_review'):
            from practice_tools import review_action
            return review_action(self, data)
        if action in ('upload', 'scan'):
            payload = {**data, 'action': 'materials', 'kind': 'mock' if data.get('category') == 'sample' else 'past', 'mode': 'mock'}
            if action == 'upload':
                import chat_input
                files = data.get('attachments')
                if not isinstance(files, list) or not 1 <= len(files) <= 15:
                    raise Problem('每次可上传 1 至 15 份原卷。')
                total = sum(len(chat_input.attachments([row], maximum=15*1024*1024)[0]['raw']) for row in files)
                if total > 15 * 1024 * 1024:
                    raise Problem('每次上传的原卷合计不能超过 15 MB。', 413)
                self.prep.save_workspace(payload)
            else:
                valid_id(data.get('material_id'))
                result = self.prep.generate(payload)
                if result.get('scanned_ids'):
                    return {**self.view(key), 'created': result['scanned_ids'][0], 'scanned_ids': result['scanned_ids']}
            return self.view(key)
        with self.h['LOCK']:
            exam, doc, item = self.load(key)
            if action == 'submit' and any(a['id'] == data.get('id') for a in item.get('attempts', [])):
                return self.view(key)
            if doc['etag'] != data.get('etag'):
                raise Problem('练习内容已在别处更新，请重新打开。当前输入仍在本页。', 409)
            expired = expire(item)
            if expired:
                self.write(doc)
                if any(d['id'] == data.get('id') for d in expired):
                    return self.view(key)
                exam, doc, item = self.load(key)
            sidecar = None
            created = None
            if action == 'shelf':
                select_papers(item, data.get('paper_ids'), remove=data.get('remove') is True)
            elif action == 'paper':
                material = None
                if data.get('material_id'):
                    material = next((r for r in self.prep.paper_materials(exam, item) if r['id'] == data['material_id']
                                     and r['kind'] in ('past', 'mock')), None)
                    if not material:
                        raise Problem('原卷不属于这场考试。')
                    self.prep.file(material['id'])
                paper = new_paper(data.get('paper'), material)
                publish(item, [paper], as_new=data.get('as_new') is True)
                created = paper['id']
                if data.get('add_to_shelf') is True:
                    select_papers(item, [created])
            elif action == 'mistake_paper':
                from practice_builder import mistake_paper
                paper = mistake_paper(item, data)
                publish(item, [paper])
                created = paper['id']
                select_papers(item, [created])
            elif action in ('start', 'retry'):
                start(item, data)
            elif action in ('draft', 'submit', 'hint'):
                draft = next((d for d in item.get('drafts', []) if d['id'] == data.get('id')), None)
                if not draft or data.get('paper_version') != draft['paper_version']:
                    raise Problem('草稿已交卷或版本不符，请重新打开。', 409)
                if action == 'hint':
                    if draft['mode'] != 'retry':
                        raise Problem('闭卷考试不能查看提示。')
                    hint = retry_hint(self.h, item, draft)
                    if not hint:
                        raise Problem('这道题暂时没有错因旁注或参考解析。')
                    draft['hinted'] = True
                else:
                    draft.update(checked_answers(paper_for(item, draft), data, draft))
                    if action == 'submit':
                        archive(item, draft)
            elif action == 'image':
                from practice_tools import add_image
                sidecar = add_image(self.h, item, data)
            elif action in ('understood', 'judge', 'cause', 'link'):
                sidecar = self.event(item, exam, data)
            else:
                raise Problem('未知的练习操作。')
            self.write(doc, sidecar)
            result = self.view(key)
            if created:
                result['created'] = created
            if action == 'hint':
                result['hint'] = hint
            return result


def cause_path(host, key):
    return host['vault_path'](host['VAULT'] / '错题旁注' / (valid_id(key) + '.md'))


def read_cause(host, event):
    path = cause_path(host, event['id'])
    try:
        if path.stat().st_size <= 1_000_000:
            return {**event, 'text': path.read_text(encoding='utf-8')}
    except (OSError, UnicodeError):
        pass
    return {**event, 'text': '旁注原件已移动或暂时无法读取。', 'missing': True}


def linked_causes(host, cid, nid):
    from exam_store import Exams
    from practice_availability import closed_sources, course_exam_ids
    from preparation import Preparation
    try:
        doc = Preparation(host).document()
        spaces = doc.get('workspaces', {})
        hidden = set()
        if any(w.get('drafts') for w in spaces.values()):
            tags = host['unit_store']().tags(host['get_course'](cid))
            ids = course_exam_ids(Exams(host).read()[1], tags)
            busy, _ = closed_sources(doc, ids)
            hidden = {a['id'] for eid in ids for a in spaces.get(eid, {}).get('attempts', []) if a['paper_id'] in busy}
    except (OSError, Problem):
        return []
    return [read_cause(host, e) for item in spaces.values() for e in item.get('events', [])
            if e.get('kind') == 'cause' and e.get('attempt_id') not in hidden and e.get('target', {}).get('course_id') == cid
            and e['target'].get('note_id') == nid]
