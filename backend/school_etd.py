"""Course-scoped ETD searches. Supplemental codes never change an enrollment."""
import re
from collections import defaultdict

from calendar_store import course_identity
from exam_store import Exams, previous_codes
from programme_tables import SCHOOL_YEAR, programme_years
from school_sync import COURSE, ReadCoverage, alias_index, download_queue, etd_paper, parse_etd, text
from storage_core import Problem, now, uid

FAILURES = {'timeout', 'cancelled', 'network', 'policy', 'session', 'no-catalog', 'no-search',
            'blocked', 'loop', 'reader', 'window', 'unavailable', 'incomplete', 'not-run'}


def _recent_history(history):
    """Limit pre-upgrade suggestions on read, without editing saved ETD codes."""
    versions, missing = history.get('versions', []), history.get('missing', [])
    current = max((y for y in versions + missing if isinstance(y, str) and SCHOOL_YEAR.fullmatch(y)), default='')
    if not current:
        return None
    window = programme_years(current)
    candidates = []
    for row in history.get('candidates', []):
        sources = [s for s in row['sources'] if s['label'] in window[1:]]
        if sources:
            candidates.append({**row, 'sources': sources})
    return {**history, 'versions': [y for y in versions if y in window],
            'missing': [y for y in missing if y in window], 'candidates': candidates}


def settings(doc, records, course):
    previous = []
    for r in [*records, *(r for r in doc['resources'].values() if r['kind'] == 'handbook')]:
        if course_identity(r.get('course')).upper() != course:
            continue
        raw = r.get('previous_codes', '')
        previous.extend(previous_codes(','.join(raw) if isinstance(raw, list) else raw))
    previous = list(dict.fromkeys(c for c in previous if c != course))
    item = doc.get('etd_settings', {}).get(course, {})
    extra = [c for c in item.get('extra', []) if c != course and c not in previous]
    history = _recent_history(item['history']) if item.get('history') else None
    return {'course': course, 'previous': previous, 'extra': extra,
            **({'history': history} if history else {}),
            'results': item.get('results', {}), 'checked': item.get('checked', '')}


def view(doc, records):
    courses = {course_identity(r.get('course')).upper() for r in records}
    return {c: settings(doc, records, c) for c in courses if COURSE.fullmatch(c)}


def codes(values, current, previous):
    if not isinstance(values, list) or len(values) > 30:
        raise Problem('请检查补充检索代码。')
    checked = []
    for value in values:
        code = re.sub(r'\s+', '', text(value, 30)).upper()
        if not COURSE.fullmatch(code):
            raise Problem('课程代码格式不正确，例如 CPT107。')
        if code not in (current, *previous) and code not in checked:
            checked.append(code)
    return checked


def collect(doc, records, selected, guides, payload, coverage, only=None, retry=None):
    # A handbook alias must be unambiguous. An explicit search is scoped to
    # the course chosen by the student, even when two modules share a paper.
    rows = [r for r in records if course_identity(r['course']).upper() in selected]
    manuals = doc.setdefault('etd_settings', {})
    aliases = alias_index([*rows, *({'course': c} for c in selected)], guides)
    destinations = defaultdict(set)
    for alias, c in aliases.items():
        if c in selected:
            destinations[alias].add(c)
    for c in selected:
        destinations[c].add(c)
        for extra in manuals.get(c, {}).get('extra', []):
            destinations[extra].add(c)
    if not isinstance(payload, dict):
        coverage.reject()
        return []
    raw = payload
    statuses = raw.get('lookups', {})
    if not isinstance(statuses, dict):
        statuses = {}
        coverage.reject()
    entries, hits = {}, defaultdict(set)
    for row in parse_etd({k: v for k, v in raw.items() if k != 'lookups'}, coverage=coverage):
        if row['kind'] == 'catalog':
            entries[row['id']] = row
            continue
        matched = row['course']
        if (only and matched != only) or (retry is not None and matched not in retry):
            coverage.reject()
            continue
        hits[matched].add(row['id'])
        for course in sorted(destinations.get(matched, ())):
            route = row['url'].split('#')[-1]
            paper = etd_paper(course, matched, route, row['year'], row['title'], row.get('downloadable'))
            if paper['id'] not in entries or course == matched:
                entries[paper['id']] = paper
    if statuses:
        for course in selected:
            results = dict(manuals.get(course, {}).get('results', {})) if only or retry else {}
            for code, owners in destinations.items():
                if course not in owners or only and code != only or retry is not None and code not in retry:
                    continue
                status = statuses.get(code, 'not-run')
                if (not isinstance(status, str) or status not in FAILURES | {'done'} or coverage.rejected
                        or status == 'done' and not raw.get('catalog')):
                    status = 'incomplete'
                if status != 'done':
                    coverage.partial = True
                results[code] = {'state': status, 'count': len(hits[code])}
            manuals.setdefault(course, {}).update(results=results, checked=now())
    return list(entries.values())


def retry_codes(doc, records):
    """Only codes already authorized for this course and still incomplete."""
    if not doc.get('school_report', {}).get('etd', {}).get('partial'):
        return {}
    result = {}
    for course in doc.get('school_stage', {}).get('courses', {}):
        config = settings(doc, records, course)
        for code in [course, *config['previous'], *config['extra']]:
            state = config['results'].get(code, {}).get('state', 'not-run')
            if state in FAILURES:
                result[code] = state
    return result


def _retry(app, store, doc, records, etag, data):
    from school_intake import _analysis_status, _keep_history
    from school_review import report_view
    from school_sync import queue_retry
    stage = doc.get('school_stage', {})
    if not stage or stage.get('cancelled') or stage['id'] != data.get('stage'):
        raise Problem('本次同步已更新，请重新核对。', 409)
    report = doc['school_report']
    if data['action'] == 'retry-downloads':
        errors = report_view(doc).get('downloads', {}).get('errors', [])
        ids = {r['id'] for r in errors if r.get('id')}
        # Older receipts contain only a title and course. Restrict these to
        # the same failed course activity, not every file in the library.
        missing = {(r['course'], r['title']) for r in errors if not r.get('id')}
        entries = {k: r for k, r in doc['resources'].items()
                   if r.get('course') in stage['courses'] and r.get('download') in ('failed', 'pending')
                   and (k in ids or (r['course'], r['title']) in missing)}
        if not entries:
            raise Problem('没有可直接重试的原件，请重新检查学校更新。')
    else:
        planned = retry_codes(doc, records)
        payload = data.get('etd')
        if (not planned or not isinstance(payload, dict) or not isinstance(payload.get('lookups'), dict)
                or set(payload['lookups']) != planned.keys()):
            raise Problem('真题检索范围已变化，请重新核对。', 409)
        courses = stage['courses']
        guides = [r for r in doc['resources'].values() if r['kind'] == 'handbook' and r['course'] in courses]
        coverage = ReadCoverage()
        fresh = collect(doc, records, courses, guides, payload, coverage, retry=planned)
        entries = {r['id']: r for r in fresh}
        for key, entry in entries.items():
            _keep_history(entry, doc['resources'].get(key))
        doc['resources'].update(entries)
        seen = set(stage.get('paper_ids', []))
        seen.update(k for k, r in entries.items() if r['kind'] == 'paper')
        stage['paper_ids'] = sorted(seen)
        report['etd'] = {'partial': coverage.partial or bool(retry_codes(doc, records)),
                         'papers': len(seen), **coverage.report()}
    result = queue_retry(app, doc, entries)
    _analysis_status(doc)
    store.write(doc, etag)
    return {**result, 'etag': store.read()[2]}


def search(app, data):
    from school_intake import _keep_history
    store = Exams(vars(app))
    with app.LOCK:
        doc, records, etag, _ = store.read()
        if data.get('etag') != etag:
            raise Problem('考试资料已更新，请重新打开检索设置。', 409)
        if data.get('action') in ('retry', 'retry-downloads'):
            return _retry(app, store, doc, records, etag, data)
        exam = next((r for r in records if r['id'] == data.get('exam_id')), None)
        course = course_identity((exam or {}).get('course')).upper()
        if not COURSE.fullmatch(course):
            raise Problem('请先核对本门课的课程代码。')
        config = settings(doc, records, course)
        operation = data.get('action')
        if operation == 'save':
            extras = codes(data.get('extra'), course, config['previous'])
            item = doc.setdefault('etd_settings', {}).setdefault(course, {})
            if item.get('extra', []) != extras:
                item['extra'] = extras
                item['results'] = {k: v for k, v in item.get('results', {}).items()
                                   if k in (course, *config['previous'], *extras)}
                store.write(doc, etag)
            return {'etag': store.read()[2], 'settings': settings(doc, records, course)}
        if operation != 'results' or not isinstance(data.get('etd'), dict):
            raise Problem('请先检索历年真题。')
        guides = [r for r in doc['resources'].values() if r['kind'] == 'handbook' and r['course'] == course]
        coverage = ReadCoverage()
        only = data.get('only')
        if only is not None and only not in (course, *config['previous'], *config['extra']):
            raise Problem('请选择本门课使用的检索代码。')
        if not data['etd'].get('lookups') or not isinstance(data['etd']['lookups'], dict):
            raise Problem('缺少分课程代码的检索结果。')
        fresh = collect(doc, records, {course}, guides, data['etd'], coverage, only)
        entries = {r['id']: r for r in fresh}
        for key, entry in entries.items():
            _keep_history(entry, doc['resources'].get(key))
        doc['resources'].update(entries)
        queue = download_queue(app, entries)
        token = uid()
        if queue:
            doc['etd_run'] = {'id': token, 'course': course, 'pending': [r['id'] for r in queue]}
        else:
            doc.pop('etd_run', None)
        store.write(doc, etag)
        return {'stage': token, 'etag': store.read()[2], 'downloads': queue,
                'partial': coverage.partial, 'papers': sum(r['kind'] == 'paper' for r in fresh),
                'settings': settings(doc, records, course)}
