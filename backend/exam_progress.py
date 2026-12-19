"""Projections for one exam. Course history is shared, reading receipts are not."""
from collections import Counter, defaultdict
import json
import re
import unicodedata

from calendar_store import course_identity
from storage_core import Problem, digest

_RANGE = r'(?:[-–—~～至到]|\bto\b)'
_NUMBER = r'\d{1,2}(?!\d)'
_WEEKS = rf'{_NUMBER}(?:\s*{_RANGE}\s*(?:第|weeks?|wk|w)?\s*{_NUMBER})?'
_LIST = rf'{_WEEKS}(?:\s*(?:[,、&和]|\band\b)\s*(?:第|weeks?|wk|w)?\s*{_WEEKS})*'
_WEEK_EXPRESSION = re.compile(rf'(?<![a-z])(?:weeks?|wk|w)\s*[:#]?\s*({_LIST})|(?<!\d)第?\s*({_LIST})\s*周', re.I)
_NON_LESSON = re.compile(r'(?<![a-z])(?:module[ _-]*handbook|syllabus|assessment[ _-]*brief|past[ _-]*papers?|exam[ _-]*timetable)(?![a-z])|课程手册|教学大纲|考试时间表|历年真题', re.I)
LABELS = {'choice': '选择', 'blank': '填空', 'written': '书面作答', 'essay': '写作', 'code': '编程', 'any': '题目'}
_KINDS = {'choice': r'(?:单项选择|多项选择|选择|单选|多选|判断)题?|mcqs?|(?:single|multiple)[ -]choice(?: questions?)?|true[ /-]false',
          'essay': r'作文|写作题?|论文|(?:(?:short|long)[ -])?essays?(?: questions?)?|writing(?: tasks?)?',
          'code': r'(?:代码|编程|程序设计)题?|(?:code|coding|programming)(?: questions?| tasks?)?',
          'blank': r'填空题?|fill[- ]in(?:[- ]the[- ]blanks?)?',
          'written': r'计算题?|简答题?|问答题?|证明题?|绘图题?|大题|解答题?|论述题?|案例分析题?|short[ -]answers?(?: questions?)?|written questions?|proofs?|calculations?|case stud(?:y|ies)(?: questions?)?'}
_CN = dict(zip('一二三四五六七八九',range(1,10)), 两=2)
_EN = dict(zip('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(), range(1,21)))


def digits(text):
    def convert(m):
        left, separator, right = m[0].partition('十')
        if separator:
            return str(_CN.get(left,1)*10+_CN.get(right,0))
        return str(_CN[m[0]])
    text = re.sub(r'[一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两]',convert,text)
    return re.sub(r'\b(?:'+ '|'.join(_EN)+r')\b',lambda m:str(_EN[m[0]]),text)


def scope_weeks(value):
    text = unicodedata.normalize('NFKC', value or '').lower()
    # Convert before folding 第一周至第六周. Only convert Chinese numerals
    # in a week expression so "上一周" cannot turn into a Week 1 requirement.
    text = re.sub(r'(?<=[第、,和到至~–—-])[一二三四五六七八九十两]+', lambda m: digits(m[0]), text)
    text = re.sub(r'\b(?:'+'|'.join(_EN)+r')\b', lambda m:str(_EN[m[0]]), text)
    text = re.sub(r'(\d)\s*周\s*([-–—~至到])\s*第?', r'\1\2', text)
    weeks, excluded = set(), set()
    # Exclude explicitly named weeks. Bare chapter numbers must never become weeks.
    for match in _WEEK_EXPRESSION.finditer(text):
        before = text[max(0,match.start()-22):match.start()]
        exclude = re.search(r'(?:except(?: for)?|excluding|exclude|不含|不包括|排除|除去|除|不考)\s*$',before)
        suffix = text[match.end():match.end()+12]
        bucket = excluded if exclude or re.match(r'\s*(?:除外|不考|excluded\b)',suffix) else weeks
        for token in re.findall(_WEEKS, match[1] or match[2], re.I):
            numbers = [int(n) for n in re.findall(r'\d+', token)]
            if 0 < numbers[0] <= numbers[-1] <= 53:
                bucket.update(range(numbers[0], numbers[-1]+1))
    return sorted(weeks-excluded)


def weeks_of(row):
    return sorted(set((row.get('tags') or {}).get('weeks') or row.get('weeks') or []) |
                  {s['week'] for s in row.get('sessions', []) if s.get('week')})


def matches_weeks(scope, weeks):
    # Missing tags are visible until the student can classify them.
    return not scope or not weeks or not set(scope).isdisjoint(weeks)


def targets(exam):
    """A count must be next to a question type. Never turn a mark, chapter or year into a quota."""
    explicit = exam.get('practice_target', '')
    text = unicodedata.normalize('NFKC', explicit or exam.get('question_types', '')).lower()
    if explicit == '整套':
        return {}
    if explicit and text.isdecimal() and 0 < int(text) <= 500:
        return {'any': int(text)}
    text = digits(text)
    text = re.sub(r'\b(?:an?)\s+(?=(?:(?:short|long)[ -])?essay\b|writing task\b|programming (?:question|task)\b)', '1 ',text)
    # Section numbers, marks, and question ranges are not counts. In particular
    # "Part 1 MCQs (60%) + Part 2 Essay (40%)" has no stated quota.
    text = re.sub(r'\b(?:part|section|chapter|unit|tutorial|week|lecture|question|task|case|problem|topic)\s*#?\s*\d{1,3}\b|第\s*\d+\s*(?:部分|题|章|节|讲|单元|周)', ' / ',text)
    text = re.sub(r'\b\d{1,3}\s*(?:[-–—~]|to)\s*\d{1,3}(?!\d)', ' / ', text)
    counts = Counter()
    proposals = []
    for kind, pattern in _KINDS.items():
        # Match "15 MCQs", "MCQs: 15" and "作文 1 篇" without reading percentages
        # or the next section's count twice.
        left = rf'(?<![a-z0-9.])(\d{{1,3}})\s*(?:道|个|篇|题|x|×)?\s*(?:{pattern})(?![a-z])'
        right = rf'(?<![a-z])(?:{pattern})(?![a-z])\s*(?:[:x×(]|共)?\s*(\d{{1,3}})(?![\d.]|\s*(?:%|分|marks?\b|points?\b|minutes?\b|hours?\b))'
        for match in re.finditer(left,text):
            proposals.append((1, match.start(), match.end(), kind, int(match[1])))
        for match in re.finditer(right,text):
            explicit_label = re.search(r'[:x×(共]',match[0][:match.start(1)-match.start()])
            proposals.append((0 if explicit_label else 2, match.start(), match.end(), kind, int(match[1])))
    # Resolve both directions once per phrase. Prefer an explicit label "MCQ: 15"
    # and a prefix "1 essay" over borrowing the next section's leading number.
    occupied = set()
    for _, start, end, kind, number in sorted(proposals):
        span = range(start,end)
        if 0 < number <= 500 and occupied.isdisjoint(span):
            counts[kind] += number
            occupied.update(span)
    total = re.search(r'(?<![\d.])(\d{1,3})\s*(?:道题|题(?!\w)|questions?\b)', text)
    if total and (not counts or int(total[1]) > sum(counts.values())) and 0 < int(total[1]) <= 500:
        counts['any'] += int(total[1]) - sum(counts.values())
    return dict(counts) if sum(counts.values()) <= 500 else {}


def kind_of(q):
    return {'single': 'choice', 'multiple': 'choice', 'blank': 'blank'}.get(q.get('type')) or (
        q.get('format') if q.get('format') in ('essay', 'code') else 'written')


def practiced(exam, workspace):
    target = targets(exam)
    mode = exam.get('practice_mode', 'auto')
    complete, seen, full = Counter(), set(), False
    judged = {(e.get('attempt_id'), e.get('question_id')) for e in workspace.get('events', [])
              if e.get('kind') in ('judge', 'cause', 'understood')}
    for attempt in workspace.get('attempts', []):
        if not attempt.get('reviewed_at'):
            continue
        questions = attempt.get('questions', [])
        covered = 0
        for q in questions:
            entry = attempt.get('review', {}).get(q['id'], {})
            response = q.get('response')
            answered = response.strip() if isinstance(response,str) else response
            if not (answered or entry.get('images') or entry.get('starred') or entry.get('note') or
                    any(m.get('kind') == 'doubt' for m in entry.get('marks', [])) or
                    (attempt['id'], q['id']) in judged):
                continue
            covered += 1
            key = q.get('original_id') or q['id']
            if key not in seen:
                complete[kind_of(q)] += 1
                seen.add(key)
        if attempt.get('mode', 'full') == 'full' and covered and covered == len(questions):
            full = True
    matched = {kind: min(complete[kind], count) for kind, count in target.items() if kind != 'any'}
    if 'any' in target:
        matched['any'] = min(target['any'], len(seen) - sum(matched.values()))
    done = sum(matched.values()) if target else int(full)
    total = sum(target.values()) or 1
    ratio = 1 if mode in ('done', 'skip') else done / total
    return {'targets': target, 'matched': matched, 'count': len(seen), 'done': done, 'total': total,
            'mode': mode, 'percent': percent(ratio)}, ratio


def percent(ratio):
    return 100 if ratio >= 1 else min(99, int(100 * ratio + .5))


def catalog(host, resources):
    """Read once per calendar request, even when many exams share a course."""
    courses = {r['id']: r for r in host['course_records']()}
    items = host['library_items'](list(courses.values()))
    originals = {r['id'] for r in items if r.get('kind') != 'notes'}
    hidden = {c.get('origin_material_id') for c in courses.values() if 'source-'+c['id'] in originals}
    downloaded = defaultdict(set)
    for row in items:
        source = row.get('school_source') or {}
        if source.get('id') and (row.get('available', True) or row.get('unit_id')):
            downloaded[source['id']].add(row.get('filename'))
    materials = {r['id']: r for r in resources if r.get('kind') == 'material'}
    remote = [dict(r, remote=True) for r in materials.values()
              if not downloaded[r['id']] or set(r.get('files', [])) - downloaded[r['id']]]
    result = {}
    for row in items + remote:
        if row.get('role') in ('syllabus', 'timetable', 'background') or row['id'] in hidden:
            continue
        cid = row.get('unit_id') or ''
        owner = courses.get(cid or row.get('course_id'), {})
        label = ((row.get('tags') or {}).get('course') or row.get('course') or
                 owner.get('tags', {}).get('course') or owner.get('course_label') or owner.get('title'))
        identity = course_identity(label)
        if not identity:
            continue
        note = row.get('kind') == 'notes'
        school_id = (row.get('school_source') or {}).get('id')
        if not note and not row.get('remote') and not row.get('available', True) and not cid and school_id in materials:
            continue
        if not (school_id or row.get('remote')) and (row.get('kind') == 'exercises' or
                (not note and _NON_LESSON.search((row.get('title') or '')+' '+(row.get('filename') or '')))):
            continue
        key = cid or row['id']
        bucket = result.setdefault(identity, {}).setdefault(key, {'id': key, 'unit_id': cid,
                 'weeks': [], 'type': '', 'source': '', 'notes': [], 'learned': False, 'started': False})
        if note:
            if row.get('available', True):
                meta = next((n for n in owner.get('notes', []) if n.get('id')==row.get('note_id')), None)
                # Earlier releases could save a note for just one session. They remain
                # readable, but only the full lesson can receive a new exam receipt.
                partial = bool(meta and 'block_ids' in meta and
                               set(meta['block_ids']) != {b['id'] for b in owner.get('blocks', [])})
                bucket['notes'].append({'id': row['id'], 'note_id': row.get('note_id', ''), 'title': row.get('title', ''),
                                         'partial': partial, 'created': row.get('created_at', '')})
            if not bucket['source']:
                bucket.update(weeks=weeks_of(row), type=row.get('class_type', ''))
        else:
            blocks = {block['id'] for block in owner.get('blocks', [])}
            # Keep an exception attached when a remote item is downloaded or
            # an unstudied original becomes a course unit.
            source_id = (row.get('school_source') or {}).get('id') or (cid and owner.get('origin_material_id')) or row['id']
            folder_id = school_id if materials.get(school_id, {}).get('activity') == 'folder' else ''
            if folder_id:
                source_id = 'folder-file-' + digest(folder_id + ':' + row['id'])[:24]
            bucket.update(source=row['id'], scope_key=source_id, remote=bool(row.get('remote')), weeks=weeks_of(row),
                          folder_id=folder_id,
                          type=row.get('class_type', ''), title=(owner.get('title') if cid else '') or row.get('title') or row.get('filename'),
                          learned=bool(blocks and blocks.issubset(owner.get('completed', []))),
                          started=bool(cid and owner.get('status') != 'planning'))
    return result


def scope_rows(exam, index):
    scope = scope_weeks(exam.get('scope'))
    choices = exam.get('lesson_choices', {})
    for record in index.get(course_identity(exam.get('course')), {}).values():
        if not (record['source'] or record['notes']):
            continue
        key = record.get('scope_key') or record['id']
        automatic = matches_weeks(scope, record['weeks'])
        yield record, key, automatic, choices.get(key, choices.get(record.get('folder_id'), automatic))


def options(exam, index):
    rows = [{'id': key, 'title': record.get('title') or (record['notes'][0]['title'] if record['notes'] else '未命名课件'),
             'source':record['source'], 'weeks':record['weeks'], 'type':record['type'],
             'automatic': automatic, 'included': included}
            for record,key,automatic,included in scope_rows(exam,index)]
    return sorted(rows,key=lambda r:(r['weeks'] or [99],r['title'].casefold(),r['id']))


def project(exam, index, workspace):
    scope = scope_weeks(exam.get('scope'))
    reviewed = exam.get('reviewed', {})
    rows, candidates = [], 0
    for record, key, automatic, included in scope_rows(exam,index):
        candidates += 1
        if not included:
            continue
        notes = sorted(record['notes'], key=lambda n: n['created'], reverse=True)
        note = next((n for n in notes if not n.get('partial')), {})
        rows.append({**record, 'notes': notes, 'title': record.get('title') or note.get('title', ''),
                     'note': note.get('id', ''), 'reviewed': bool(note and reviewed.get(note['id']))})
    rows.sort(key=lambda r: (r['weeks'] or [99], r['title'].casefold(), r['id']))
    done = sum(r['reviewed'] for r in rows)
    ratio = done / max(1, len(rows))
    practice, exercise = practiced(exam, workspace)
    return {'weeks': scope, 'lessons': rows, 'scope_count': candidates, 'knowledge': {'done': done, 'total': len(rows), 'percent': percent(ratio)},
            'practice': practice, 'percent': percent(ratio if practice['mode'] == 'skip' else (ratio + exercise) / 2)}


def enrich(host, rows, resources):
    from preparation import Preparation
    warnings = []
    try:
        index = catalog(host, resources) if rows else {}
    except (OSError, ValueError, Problem, TypeError, KeyError, AttributeError):
        warnings.append('课程目录暂时无法读取，知识进度待更新。')
        index = {}
    try:
        spaces = Preparation(host).document().get('workspaces', {}) if rows else {}
    except (OSError, Problem):
        spaces = {}
        warnings.append('练习记录暂时无法读取，练习进度待更新。')
    projections = {}
    for exam in rows:
        try:
            projections[exam['id']] = project(exam, index, spaces.get(exam['id'], {}))
        except (TypeError, KeyError, ValueError, AttributeError):
            warnings.append('部分考试进度暂时无法读取，请检查本地记录。')
    tag = digest(json.dumps(projections, ensure_ascii=False, sort_keys=True))
    return projections, tag, ''.join(dict.fromkeys(warnings))
