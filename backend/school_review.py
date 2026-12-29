"""Project a validated school diff into decisions and a read-only sync record.

The report is never submitted back as data. The server regenerates the choices
from the same versioned originals at commit time. A wording change that goes to
the record cannot overwrite an existing value.
"""
from difflib import SequenceMatcher
import re
from unicodedata import normalize

from exam_identity import aliases, attempt, notice_ids, title_identity
from exam_store import LIMITS
from material_metadata import lesson_path
from school_sync import signature


def report_view(doc):
    """Apply today's directory rules to a previous run without editing its originals."""
    report = doc.get('school_report')
    if not report or not doc.get('school_stage'):
        return report
    bridge = report.get('ebridge') or {}
    roster = {r['course'] for r in (bridge.get('enrollments') or []) if r.get('course')}
    if roster and report.get('pending'):
        from school_intake import _for_course
        stage = doc.get('school_stage', {})
        table = stage.get('timetable') or {'headers': [], 'rows': []}
        active = roster.union(stage.get('bridge_courses', []))
        pending = [c for c in report['pending'] if c in active or any(_for_course(table, c))]
        report = {**report, 'pending': pending, 'unmatched': len(pending)}
    downloads = report.get('downloads') or {}
    errors = downloads.get('errors') or []
    if not errors:
        return report
    resources = doc.get('resources', {})
    # Older errors have no ID. Never suppress an ambiguous title shared
    # with a real lesson or paper.
    legacy = {}
    for row in resources.values():
        if row.get('kind') in ('material', 'paper') and row.get('download') in ('pending', 'failed'):
            legacy.setdefault((row['course'], row['title']), []).append(row)

    def welcome(error):
        rows = ([resources.get(error['id'], {})] if error.get('id') else
                legacy.get((error.get('course'), error.get('title'))))
        return rows and all(r.get('kind') == 'material' and lesson_path(r) is None for r in rows)

    kept = [error for error in errors if not welcome(error)]
    count = max(len(kept), downloads.get('failed', len(errors)) - len(errors) + len(kept))
    return {**report, 'downloads': {**downloads, 'errors': kept, 'failed': count}}


def incomplete(report):
    return bool(report.get('cancelled') or report.get('awaiting_ai') or report.get('issues') or report.get('pending')
                or (report.get('downloads') or {}).get('failed')
                or any((report.get(k) or {}).get('partial') for k in ('ebridge', 'lm', 'etd'))
                or any(r.get('warnings') for r in report.get('courses', [])))


def summary(doc, records, report):
    """A failed transfer or a routine reminder is not an exam change."""
    from school_assessments import proposals
    stage = doc.get('school_stage') or {}
    report = report or {}
    if not stage.get('id') or stage.get('cancelled') or not stage.get('courses'):
        return None
    retry = bool(report.get('awaiting_ai') or (report.get('downloads') or {}).get('failed')
                 or (report.get('etd') or {}).get('partial'))
    if stage.get('confirmed') and not retry:
        return None
    pending = not stage.get('confirmed') and bool(proposals(doc, records)[0])
    return {'stage': stage['id'], 'pending': pending, 'retry': retry}


def _text(value):
    return re.sub(r'\s+', '', normalize('NFKC', value)).rstrip('。.')


def _same_quote(change, row):
    ref = row.get('references', {}).get(change['field']) or {}
    return (bool(change.get('source_id') and change.get('evidence'))
            and all(change.get(k) == ref.get(k) for k in ('source_id', 'evidence', 'source', 'url')))


def _sentences(text):
    return [s.strip() for s in re.split(r'(?<=[。！？!?])|(?<=\.)\s+|\n+', text) if s.strip()]


def _insertion(doc, change):
    """Find whole new sentences, not changed words inside an existing rule.

    A single sentence may have been split or joined in translation. An insert
    must have its own boundaries, little overlap with old text, and leave the
    old statements present in order. Unknown replacements stay reviewable.
    """
    before = change['before']
    parts = _sentences(change['after'])
    if not 1 < len(parts) <= 100:
        return '', ''
    old = _text(before)
    if not old:
        return '', ''
    anchors = {old[i:i + 2] for i in range(len(old) - 1)}
    extras, kept = [], []
    for part in parts:
        value = _text(part)
        pairs = {value[i:i + 2] for i in range(len(value) - 1)}
        if pairs and len(pairs & anchors) / len(pairs) < .15 and value not in old:
            extras.append(part)
        else:
            kept.append(part)
    if not extras or not kept:
        return '', ''
    rest = _text(''.join(kept))
    addition = ''.join(extras)
    quote = _excerpt(doc, change, addition)
    if rest != old:
        # For a rephrased translation require a matching numbered original,
        # unchanged literal facts, and evidence that all old rules remain.
        if (len(extras) != 1 or not quote or _identifiers(before) != _identifiers(''.join(kept))
                or not all(any(chunk in rest for chunk in (s[i:i+3] for i in range(len(s)-2)))
                           if len(s) >= 3 else s in rest for s in map(_text, _sentences(before)))):
            return '', ''
    return addition, quote


def _excerpt(doc, c, addition):
    """Locate a numbered clause via the existing translation. Keep the full
    source for inspection and never synthesize a quotation."""
    ident = c.get('source_id')
    translated = doc.get('school_analysis', {}).get(c['course'], {}).get('notices', {}).get(ident, {}).get('zh', '')
    numbered = re.compile(r'^\s*[（(](\d+)[）)]\s*(.+)$', re.M)
    if not translated:
        return ''
    rows = list(numbered.finditer(translated))
    quotes = list(numbered.finditer(c['evidence']))
    if not rows or [r[1] for r in rows] != [r[1] for r in quotes]:
        return ''
    scores = [SequenceMatcher(None, _text(addition), _text(r[2])).ratio() for r in rows]
    best = max(scores)
    return quotes[scores.index(best)][0].strip() if best >= .5 and scores.count(best) == 1 else ''


def _identifiers(text):
    # Literal room codes, platform acronyms, numbers and hyperlinks must not
    # disappear just because the surrounding translation is almost identical.
    return set(re.findall(r'https?://[^\s，。]+|[A-Za-z]*\d+(?:[.:/-]\d+)*[A-Za-z%]*|\b[A-Z]{2,}\b',
                          normalize('NFKC', text).replace('人工智能', 'AI'), re.ASCII))


def _wording(c, row):
    """Compare only known equivalent notations under the very same citation.

    Do not discard an unfamiliar edit based on a similarity score. Even one
    different word in a rule, room name or range can change the instruction.
    """
    key, before, after = c['field'], c['before'], c['after']
    if key == 'timing' and row.get('date'):
        _, month, day = row['date'].split('-')
        stamp = f'{int(month)}月{int(day)}日'
        if not after.strip():
            return False
        first, *rest = _sentences(after)
        if stamp not in first or _text(first).replace(stamp, '', 1) != _text(before):
            return False
        # A source may explain why it cannot assign an ordinal. Preserve that
        # explanation in the log and component detail, never infer a new date.
        return not rest or (len(rest) == 1 and not _identifiers(rest[0])
                            and re.search(r'未(?:注明|说明|明确).{0,5}(?:序号|场次)[。.]?$', rest[0]))
    if key == 'title':
        return attempt(row) == 'resit' and all(re.fullmatch(r'(?:课程|考试)?补考', t)
                                               for t in (before, after))
    if key not in ('scope', 'requirements', 'submission', 'location'):
        return False

    def canonical(text):
        text = _text(text)
        # These substitutions keep every number, condition and unrecognized
        # word. A new platform, room, scope or restriction stays in the review.
        text = re.sub(r'(?<=\d)至第(?=\d)', '至', text)
        if key == 'scope':
            text = re.sub(r'^(?:考查|涵盖)', '', text)
            text = re.sub(r'(?<=学习成果)([A-Z]+)(?::|,即)', r'\1:', text)
            return text.replace('全部课程学习成果', '全部学习成果').replace('涉及的全部知识', '中的全部知识')
        if key == 'requirements':
            return text.replace('生成式人工智能(GAI)', '生成式AI').replace('人工智能(AI)', 'AI')
        text = text.replace('实验室', '机房')
        if key == 'submission':
            text = re.sub(r'(?:安全考试浏览器|SafeExamBrowser)\(SEB\)', 'SEB', text)
            text = re.sub(r'^通过(LearningMall|Moodle|Blackboard)完成在线测验$', r'\1', text)
            text = re.sub(r'使用(机房电脑),通过|在(机房电脑)上使用', '机房电脑/', text)
            return text.replace('进行机考', '完成测验')
        text = re.sub(r'(?:分别在|共设)(\d+)(?:间|个)机房(?:举行)?', r'\1间机房', text)
        return re.sub(r'须查看(.*?课表)|以(.*?课表)中的分配为准',
                      lambda m: '查看' + (m[1] or m[2]), text)

    return canonical(before) == canonical(after)


def _finals(doc, records, bindings, changes):
    """Only claim a stable exam when this run supplied the same date, time
    and room for the matched normal sitting. Missing data is not agreement."""
    blocked = {c.get('exam_id') for c in changes if c['kind'] in ('schedule', 'arrangements')
               or c.get('field') in ('date', 'time_type', 'start', 'end', 'location', 'admission', 'seat')}
    entries = {(course, item['key']): item for course, cache in doc.get('school_analysis', {}).items()
               for item in cache.get('assessments', [])}
    result = []
    for row in records:
        key = row['id']
        if key not in bindings or key in blocked or attempt(row) != 'normal' or title_identity(row['title']) != 'final':
            continue
        entry = entries.get((row['course'], bindings[key]['assessment_key']))
        if not entry or not row.get('location') or row['location'] != entry['fields'].get('location'):
            continue
        if not any(all(row.get(k) and row[k] == t['values'].get(k) for k in ('date', 'start', 'end'))
                   for t in entry.get('times', [])):
            continue
        result.append({k: row[k] for k in ('course', 'date', 'start', 'end')})
    return sorted(result, key=lambda r: (r['date'], r['start']))


def organize(doc, records, changes, bindings):
    """Build the same small, auditable selection for preview and merge."""
    index = {row['id']: row for row in records}
    redirect = aliases(records)
    visible, record = [], []
    component = {c['exam_id']: c for c in changes if c.get('field') == 'component'
                 and not c['before'] and not c.get('locked')}
    paired = {c['exam_id'] for c in changes if c.get('field') == 'component_weight'
              and not c['before'] and not c.get('locked') and c['exam_id'] in component}
    for c in changes:
        if c['kind'] == 'notice':
            old = doc['resources'][c['after']['id']]
            if (not old.get('previous') and old.get('review_status') == c['after']['status'] == 'related'
                    and old.get('zh') and set(notice_ids(old, redirect)) == set(c['after']['exam_ids'])):
                record.append({'kind': 'translation', 'course': c['course'], 'title': c['title']})
                continue
        if c['kind'] != 'field' or c.get('locked'):
            visible.append(c)
            continue
        key, before, after = c['field'], c['before'], c['after']
        row = index[c['exam_id']]
        if c.get('slot_key'):
            row = next(s for s in row['arrangements'] if s['key'] == c['slot_key'])
        approved = (row.get('references', {}).get(key) or {}).get('amendment')
        if approved and approved == signature([before, after, c.get('source_id'), c.get('evidence')]):
            continue
        if key == 'component' and c['exam_id'] in paired:
            continue
        if key == 'component_weight' and c['exam_id'] in paired:
            c = {**c, 'component_change': component[c['exam_id']]}
        same = _same_quote(c, row)
        if (key == 'assessment_type' and not before) or (
                key == 'title' and title_identity(before) == 'quiz' and title_identity(after) == 'quiz1'
                and row.get('assessment_key') == bindings.get(row['id'], {}).get('assessment_key')):
            reason = 'metadata'
        elif key in ('area', 'entrance'):
            continue
        elif before and (_text(before) == _text(after) or (same and _wording(c, row))):
            reason = 'wording'
        else:
            # Preserve every original sentence when only an omitted rule was
            # found. The preview and the exact value to be written agree.
            if before and key in ('requirements', 'instructions', 'scoring', 'scope', 'question_types', 'timing'):
                extra, quote = _insertion(doc, c) if same and key not in ('timing', 'question_types') else ('', '')
                amended = before.rstrip() + '\n' + extra
                if extra and len(amended) <= LIMITS[key]:
                    c = {**c, 'addition': extra, 'after': amended,
                         'amendment': signature([amended, after, c.get('source_id'), c.get('evidence')]),
                         'excerpt': quote}
                else:
                    c = {**c, 'review_only': True}
            visible.append(c)
            continue
        record.append({**c, 'reason': reason})
    return visible, record, _finals(doc, records, bindings, changes)
