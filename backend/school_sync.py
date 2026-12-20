"""Parse a small allowlisted school snapshot, preview changes, then re-derive them on commit."""
from contextlib import contextmanager
from datetime import datetime
import json
import re
import exam_evidence
from material_metadata import school_document, school_media

from calendar_store import course_identity, course_label
from exam_store import Exams, LIMITS, clean_fields, field, previous_codes, reminders, validate
from school_discovery import XJTLU, XJTLU_ETD, XJTLU_LEARNING_MALL
from storage_core import Problem, digest, now

HEADERS = ('Module Code', 'Module Title', 'Date', 'Day', 'Admission Time (UTC+8)',
           'Exam Start Time (UTC+8)', 'Exam Duration', 'Exam Room/Campus',
           'Seat No.', 'Area', 'Entrance')
COURSE = re.compile(r'[A-Z]{2,8}\d{2,4}(?:TC|[A-Z])?', re.ASCII)
ETD = re.compile(r'/(?:SearchDetail/[\w-]+|(?:New)?PaperDetail/[\w-]+/[\w-]+/[\w-]+)', re.ASCII)


def signature(item):
    return digest(json.dumps(item, ensure_ascii=False, sort_keys=True, separators=(',', ':')))


def shape(item, keys):
    if not isinstance(item, dict) or item.keys() - set(keys):
        raise Problem('学校返回了无法识别的字段，未保存。')
    return item


class ReadCoverage:
    """Track dropped input at its smallest independently readable boundary."""

    def __init__(self):
        self.partial = False
        self.rejected = 0

    def reject(self):
        self.partial = True
        self.rejected += 1

    @contextmanager
    def item(self):
        try:
            yield
        except Problem:
            self.reject()

    def rows(self, items, limit=300):
        if not isinstance(items, list):
            self.reject()
            return []
        if len(items) > limit:
            self.reject()
        return items[:limit]

    def payload(self, value, keys):
        if not isinstance(value, dict):
            self.reject()
            return {}
        if value.keys() - set(keys) or type(value.get('partial', False)) is not bool:
            self.reject()
        self.partial |= value.get('partial') is True
        return value

    def report(self):
        return {'rejected': self.rejected} if self.rejected else {}


def text(value, limit=200):
    result = field(value, limit)
    if re.search(r'[\ud800-\udfff]', result):
        raise Problem('学校资料含有无效的字符。')
    if re.search(r'(?im)(?:^\s*(?:set-cookie|cookie|authorization)\s*:|\b(?:sesskey|access[_-]token|password)\s*=)', result):
        raise Problem('学校资料含有登录相关内容，未导入。')
    return result


def code(value, *, shortname=False):
    if shortname:
        # LM short names may contain a title or term after the initial module code.
        match = re.match(r'^([A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)(?![A-Z0-9])', text(value, 200).upper())
        value = ''.join(match[1].split()) if match else ''
    result = course_label(text(value, 80).replace(' ', '').upper().split('-')[0])
    if not COURSE.fullmatch(result):
        raise Problem('课程代码无法识别，请检查同步内容。')
    return result


def number(value):
    if type(value) not in (int, str) or not re.fullmatch(r'[1-9]\d{0,11}', str(value)):
        raise Problem('学校资料编号无效。')
    return str(value)


def date_value(raw):
    value = re.sub(r'\s+', ' ', raw.replace(',', ' ').strip())
    value = re.sub(r'^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$', r'\1-\2-\3', value)
    for fmt in ('%Y-%m-%d', '%d/%m/%Y', '%Y/%m/%d', '%d-%m-%Y', '%d %b %Y',
                '%d %B %Y', '%d-%b-%Y', '%d/%b/%Y', '%d-%b-%y', '%b %d %Y', '%B %d %Y'):
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            pass
    raise Problem('无法识别考试日期，请核对 e-Bridge。')


def clock_value(raw):
    value = re.sub(r'\s+', '', raw).upper().replace('.', ':').replace('：', ':')
    if value.startswith(('上午', '下午')):
        value = value[2:] + ('AM' if value.startswith('上午') else 'PM')
    if value in ('', '-', 'TBC', 'TBA', 'N/A', '待定', '待公布'):
        return ''
    for fmt in ('%H:%M', '%H:%M:%S', '%I:%M%p', '%I:%M:%S%p', '%H%M'):
        try:
            return datetime.strptime(value, fmt).strftime('%H:%M')
        except ValueError:
            pass
    raise Problem('无法识别考试时间，请核对 e-Bridge。')


def _ebridge_rows(table, coverage):
    if 'headers' not in table and 'rows' not in table:
        coverage.partial = True
        return []
    normalize = lambda s: ''.join(text(s).casefold().split())
    headers = []
    with coverage.item():
        headers = [normalize(k) for k in coverage.rows(table.get('headers'), 11)]
    if sorted(headers) != sorted(map(normalize, HEADERS)) or len(table['headers']) != 11:
        coverage.reject()
        return []
    indexes = [headers.index(normalize(k)) for k in HEADERS]
    result, conflicts = {}, set()
    for raw in coverage.rows(table.get('rows')):
        with coverage.item():
            if not isinstance(raw, list) or len(raw) != len(HEADERS):
                raise Problem('考试表缺少列。')
            module, name, day, _, admission, start, duration, room, seat, area, entrance = (
                text(raw[i], 250) for i in indexes)
            course = code(module)
            day, start, admission = date_value(day) if day else '', clock_value(start), clock_value(admission)
            if not day:
                coverage.partial = True
            values = clean_fields({'course': course, 'module_title': name, 'title': '期末',
                                   'date': day, 'start': start, 'admission': admission, 'duration': duration,
                                   'location': room, 'seat': seat, 'area': area, 'entrance': entrance})
            key = (day, start, course)
            if key in result and result[key] != values:
                conflicts.add(key)
                coverage.reject()
            result[key] = values
    return [result[key] for key in sorted(result.keys() - conflicts)]


def parse_ebridge(table):
    coverage = ReadCoverage()
    return _ebridge_rows(coverage.payload(table, ('headers', 'rows', 'partial', 'modules', 'handbooks')), coverage)


def resource(kind, course, identity, title, url, **extra):
    if not text(title, 400):
        raise Problem('学校资料缺少标题。')
    return {'id': signature([kind, course, identity])[:32], 'kind': kind, 'course': course,
            'title': text(title, 400), 'url': url, **extra}


def bridge_extras(table, coverage):
    # These optional sections can be unavailable under a different student portal layout.
    modules, guides = set(), []
    for item in coverage.rows(table.get('modules', []), 100):
        with coverage.item():
            modules.add(code(item))
    for item in coverage.rows(table.get('handbooks', []), 8):
        with coverage.item():
            shape(item, ('course', 'text'))
            course = code(item.get('course'))
            content = text(item.get('text'), 16000)
            entries = exam_evidence.candidates(content)
            aliases = previous_codes(content, labeled=True)
            if entries or aliases:
                guides.append(resource('handbook', course, ['ebridge'], 'Module Handbook',
                    'https://ebridge.xjtlu.edu.cn/', origin='ebridge', entries=entries,
                    **({'previous_codes': aliases} if aliases else {})))
    return modules, guides


def alias_index(records, guides):
    owners = {}
    for item in [*records, *guides]:
        course = course_identity(item['course']).upper()
        if not COURSE.fullmatch(course):
            continue
        owners.setdefault(course, set()).add(course)
        raw = item.get('previous_codes', '')
        aliases = previous_codes(','.join(raw) if isinstance(raw, list) else raw)
        for alias in aliases:
            owners.setdefault(alias, set()).add(course)
    return {alias: next(iter(courses)) for alias, courses in owners.items() if len(courses) == 1}


def latest_notices(entries):
    """Prefer explicit post times. Otherwise retain the order of Moodle discussions."""
    def stamp(entry):
        raw = entry.get('updated', '')
        if raw.isdigit() and len(raw) in (10, 13):
            return int(raw) / (1000 if len(raw) == 13 else 1)
        try:
            return datetime.fromisoformat(raw.replace('Z', '+00:00')).timestamp()
        except (ValueError, OSError, OverflowError):
            return None
    values = [stamp(row) for row in entries]
    if all(v is not None for v in values):
        return [row for _, row in sorted(zip(values, entries), key=lambda pair: pair[0], reverse=True)]
    return entries


def parse_lm(payload, coverage=None, course_ids=None):
    coverage = coverage if coverage is not None else ReadCoverage()
    course_ids = course_ids if course_ids is not None else set()
    payload = coverage.payload(payload, ('courses', 'partial'))
    result, covered, incomplete = [], set(), set()
    core = XJTLU_LEARNING_MALL
    for row in coverage.rows(payload.get('courses'), 100):
        course = None
        with coverage.item():
            shape(row, ('id', 'shortname', 'materials', 'notices', 'partial', 'handbooks'))
            cid, short = number(row.get('id')), text(row.get('shortname'))
            course = code(short, shortname=True)
        if course is None:
            continue
        course_ids.add(cid)
        before = coverage.rejected
        if type(row.get('partial', False)) is not bool:
            coverage.reject()
        if row.get('partial'):
            incomplete.add(course)
        covered.add(course)
        activities = {}
        for item in coverage.rows(row.get('materials', []), 2000):
            with coverage.item():
                shape(item, ('id', 'kind', 'title', 'activity_title', 'updated', 'section', 'files'))
                ident, kind = number(item.get('id')), item.get('kind')
                if kind not in ('resource', 'folder', 'quiz'):
                    raise Problem('仅支持课件与文件夹。')
                section = text(item.get('section', ''), 250)
                files = list(dict.fromkeys(text(name, 150) for name in coverage.rows(item.get('files', []), 500)))
                if any(not name or re.search(r'[\\/]', name) for name in files):
                    raise Problem('课件清单里的文件名无效。')
                title = text(item.get('title'), 400)
                if kind == 'quiz':
                    if re.search(r'\b(?:mock|practice|sample)[\s_-]+quiz\b', title, re.I):
                        result.append(resource('quiz', course, [cid, ident], title,
                                               f'{core}/mod/quiz/view.php?id={ident}', access='online'))
                    continue
                if kind == 'resource' and (school_media(title) or files and not any(map(school_document, files))):
                    continue
                files = [name for name in files if school_document(name)]
                material = resource('material', course, [cid, kind, ident], item.get('activity_title', title),
                                       f'{core}/mod/{kind}/view.php?id={ident}', activity=kind,
                                       updated=text(item.get('updated', ''), 100), module=short)
                if section:
                    material['section'] = section
                if files:
                    material['files'] = files
                activities[ident] = material
                result.append(material)
        for item in coverage.rows(row.get('handbooks', []), 12):
            with coverage.item():
                shape(item, ('id', 'filename', 'excerpts', 'previous_codes'))
                ident = number(item.get('id'))
                original = activities.get(ident)
                filename = text(item.get('filename'),150)
                if (not original or not filename or not exam_evidence.GUIDE.search(original['title']+' '+filename)
                        or re.search(r'[\\/]',filename)):
                    raise Problem('手册未关联本次课程资料。')
                entries = []
                for snippet in coverage.rows(item.get('excerpts'), 20):
                    with coverage.item():
                        parsed = exam_evidence.candidates(text(snippet, 1600))
                        if parsed and parsed[0] not in entries:
                            entries.append(parsed[0])
                aliases = previous_codes(text(item.get('previous_codes', ''), 200))
                if entries or aliases:
                    result.append(resource('handbook',course,[cid,ident,filename],filename,
                        original['url'],module=short, entries=entries,
                        **({'previous_codes': aliases} if aliases else {})))
                else:
                    incomplete.add(course)
        for item in coverage.rows(row.get('notices', []), 100):
            with coverage.item():
                shape(item, ('id', 'title', 'body', 'updated'))
                ident = number(item.get('id'))
                body = text(item.get('body', ''), 200000)
                if not body:
                    incomplete.add(course)
                    continue
                # Only explicit clauses from an unambiguous notice can update a field.
                extracts = exam_evidence.notice_fields(text(item.get('title'),400), body)
                notice = resource('notice', course, [cid, ident], item.get('title'),
                                       f'{core}/mod/forum/discuss.php?d={ident}', body=body, fields=extracts,
                                       updated=text(item.get('updated', ''), 100), module=short)
                tips = exam_evidence.notice_tips(notice['title'], body)
                if tips:
                    notice['teacher_tips'] = tips
                result.append(notice)
        if coverage.rejected != before:
            incomplete.add(course)
    coverage.partial |= bool(incomplete)
    materials = [row for row in result if row['kind'] == 'material']
    notices = latest_notices([row for row in result if row['kind'] == 'notice'])
    return materials + notices + [row for row in result if row['kind'] in ('handbook', 'quiz')], covered - incomplete


def parse_etd(payload, aliases=None, coverage=None):
    coverage = coverage if coverage is not None else ReadCoverage()
    payload = coverage.payload(payload, ('papers', 'catalog', 'partial'))
    result = []
    if payload.get('catalog'):
        with coverage.item():
            route = text(payload['catalog'], 200)
            if not ETD.fullmatch(route) or not route.startswith('/SearchDetail/'):
                raise Problem('真题库目录入口无效。')
            result.append(resource('catalog', '', [route], 'Past Exam Papers',
                                   XJTLU_ETD + route, origin='etd', access='personal'))
    for item in coverage.rows(payload.get('papers'), 500):
        with coverage.item():
            shape(item, ('course', 'title', 'year', 'route'))
            route, year = text(item.get('route'), 200), text(item.get('year', ''), 40)
            if not ETD.fullmatch(route):
                raise Problem('真题库链接不属于 ETD 允许的页面。')
            course, title = code(item.get('course')), text(item.get('title'), 400)
            linked = (aliases or {}).get(course, course)
            result.append(resource('paper', linked, [route, year, title if route.startswith('/SearchDetail/') else ''],
                                   title, XJTLU_ETD + route, year=year,
                                   origin='etd', access='personal',
                                   **({'matched_code': course} if linked != course else {})))
    return result


def season(day):
    year, month = map(int, day[:7].split('-'))
    return (year - (month < 9), 1 if month >= 9 or month <= 2 else 2)


def match_exam(records, imported, taken):
    candidates = [r for r in records if r['id'] not in taken and
                  course_identity(r['course']) == course_identity(imported['course']) and
                  not exam_evidence.category(r.get('title','')).startswith(('midterm','quiz'))]
    same = [r for r in candidates if r.get('date') == imported['date']
            and (not r.get('start') or r['start'] == imported['start'])]
    finals = [r for r in candidates if re.search(r'期末|final|examination', r.get('title', ''), re.I)
              and (not r.get('date') or imported['date'] and season(r['date']) == season(imported['date']))]
    if len(same) == 1:
        return same[0]
    if len(finals) == 1:
        return finals[0]
    return None


def protected(row):
    # Legacy and manual data predating field tracking are always student-owned.
    if 'manual' not in row and row.get('origin') != 'ebridge':
        return {k for k in LIMITS if row.get(k)}
    return set(row.get('manual', []))


def plan(records, resources, snapshot):
    shape(snapshot, ('ebridge', 'lm', 'etd'))
    if not snapshot:
        raise Problem('没有读到学校资料。')
    bridge_read, lm_read, etd_read = ReadCoverage(), ReadCoverage(), ReadCoverage()
    table = bridge_read.payload(snapshot['ebridge'], ('headers', 'rows', 'partial', 'modules', 'handbooks')) if 'ebridge' in snapshot else {}
    exams = _ebridge_rows(table, bridge_read) if 'ebridge' in snapshot else []
    course_ids = set()
    lm, covered = parse_lm(snapshot['lm'], lm_read, course_ids) if 'lm' in snapshot else ([], set())
    enrolled, guides = bridge_extras(table, bridge_read)
    guide_rows = [*guides, *[entry for entry in lm if entry['kind'] == 'handbook']]
    latest = {row['id']: row for row in guide_rows}
    stored = [row for key, row in resources.items() if key not in latest and row.get('kind') == 'handbook']
    aliases = alias_index([*records, *exams, *({'course': module} for module in enrolled)], [*stored, *guide_rows])
    etd = parse_etd(snapshot['etd'], aliases, etd_read) if 'etd' in snapshot else []
    seen, conflicts = {}, set()
    for entry in guides + lm + etd:
        key = entry['id']
        if key in seen and seen[key] != entry:
            if entry['kind'] == 'paper':
                if not seen[key].get('matched_code') or entry.get('matched_code'):
                    continue
            else:
                conflicts.add(key)
                source = bridge_read if entry.get('origin') == 'ebridge' else lm_read
                source.reject()
                covered.discard(entry['course'])
        seen[key] = entry
    for key in conflicts:
        del seen[key]
    guide_rows = [entry for entry in seen.values() if entry['kind'] == 'handbook']
    changes, taken, verified = [], set(), set()
    candidates = [dict(r) for r in records]
    updates = {}
    timetable = {}

    def offer(row, values, source, *, reference=None):
        for key, value in values.items():
            before = row.get(key, '')
            if not value or key in ('title', 'course'):
                continue
            # Resolve the pair, not just the saved date. Either source changing
            # must reopen the choice, even if one still matches the saved date.
            earlier = updates.pop((row['id'], key), None)
            school_date = timetable.get(row['id']) if key == 'date' and reference is not None else None
            existing_ebridge = (
                before if key == 'date' and reference is not None and not school_date and before
                and ((row.get('origin') == 'ebridge' and not row.get('field_sources', {}).get(key))
                     or row.get('field_sources', {}).get(key) == 'e-Bridge')
                else None
            )
            other_date = school_date or existing_ebridge
            conflict = bool(other_date and other_date != value)
            if conflict and before in (value, other_date) and row.get('date_resolution') == signature([other_date, value]):
                continue
            if before == value and not conflict:
                continue
            change = {'kind': 'field', 'exam_id': row['id'], 'course': row['course'],
                      'title': row['title'], 'field': key, 'before': before, 'after': value,
                      'source': source, 'locked': key in protected(row)}
            if reference is not None:
                change['evidence'] = reference
                if conflict:
                    change['alternative'] = {'value': other_date, 'source': 'e-Bridge'}
                elif earlier and earlier['after'] != value:
                    change['alternative'] = {'value': earlier['after'], 'source': earlier['source']}
            updates[row['id'], key] = change

    for values in exams:
        row = match_exam(candidates, values, taken)
        if row is None:
            key = 'school-' + signature([values['course'], values['date'], values['start']])[:24]
            row = {**values, 'id': key, 'origin': 'ebridge', 'manual': []}
            candidates.append(row)
            changes.append({'kind': 'exam', 'exam_id': key, 'course': row['course'], 'title': row['title'],
                            'after': row, 'source': 'e-Bridge'})
        else:
            offer(row, values, 'e-Bridge')
        timetable[row['id']] = values['date']
        taken.add(row['id'])
        if values['date'] and values['course'] in covered and not bridge_read.partial:
            verified.add(row['id'])
    for key, entry in seen.items():
        before = resources.get(key)
        if before and entry['kind'] == 'material' and entry['course'] not in covered:
            # A partial directory read can discover additions without losing
            # an already-confirmed folder inventory or its section.
            files = list(dict.fromkeys([*entry.get('files', []), *before.get('files', [])]))
            if files:
                entry['files'] = files
            if before.get('section') and not entry.get('section'):
                entry['section'] = before['section']
        if before != entry:
            changes.append({'kind': entry['kind'], 'course': entry['course'], 'title': entry['title'],
                            'before': before, 'after': entry,
                            'source': 'ETD' if entry['kind'] in ('paper', 'catalog') else 'e-Bridge' if entry.get('origin') == 'ebridge' else 'Learning Mall'})
    # Match a specific assessment, never every exam under the same module code.
    # A handbook can introduce e.g. an in-class test even when e-Bridge is empty.
    guide_keys = set()
    for item in guide_rows:
        source = '课程手册 · '+item['title']
        for section in item['entries']:
            title, values = section['title'], section['fields']
            kind = exam_evidence.category(title)
            targets = [r for r in candidates if course_identity(r['course'])==course_identity(item['course'])
                       and (exam_evidence.category(r['title'])==kind or
                            kind=='exam' and exam_evidence.category(r['title'])=='final')
                       and (not values.get('date') or not r.get('date') or season(values['date'])==season(r['date']))]
            key = 'guide-'+signature([item['id'],title])[:24]
            if len(targets)>1:
                targets = [r for r in targets if r['id']==key or (values.get('date') and r.get('date')==values['date'])]
                if len(targets)!=1:
                    continue
            target = next((r for r in candidates if r['id']==key),None) or next(iter(targets),None)
            if not target:
                if not any(values.get(k) for k in ('date','weight','timing','scope','question_types')):
                    continue
                target = {'id':key, 'origin':'handbook','manual':[], 'course':item['course'],'title':title,
                          'field_sources':{k:source for k in values},'evidence':section['evidence'], **values}
                try:
                    validate(target)
                except Problem:
                    (bridge_read if item.get('origin') == 'ebridge' else lm_read).reject()
                    continue
                candidates.append(target)
                changes.append({'kind':'exam','exam_id':key,'course':item['course'],'title':title,'after':target,
                                'source':source,'evidence':section['evidence']})
            else:
                new = {k:v for k,v in values.items() if (target['id'],k) not in guide_keys}
                if target['id'] in timetable or target.get('origin') == 'ebridge':
                    for key in ('start', 'admission', 'duration', 'location', 'seat', 'area', 'entrance'):
                        new.pop(key, None)
                    if item.get('origin') == 'ebridge':
                        new.pop('end', None)
                offer(target,new,source,reference=section['evidence'])
            guide_keys.update((target['id'],k) for k in values)
    # Moodle gives most recent discussions first. A newer notice wins for a repeated field.
    assigned = set()
    for entry in seen.values():
        if entry['kind'] != 'notice' or not entry['fields']:
            continue
        targets = [r for r in candidates if course_identity(r['course']) == course_identity(entry['course'])]
        matched = exam_evidence.notice_target(targets,entry)
        if matched:
            targets = [r for r in targets if r['id']==matched]
        elif exam_evidence.assessment_names(entry['title'],entry['body']):
            continue
        if len(targets) == 1:
            target = targets[0]
            # Once the latest notice supplies a field, older discussions cannot
            # reintroduce the previous value on the next identical sync.
            fields = {k: v for k, v in entry['fields'].items() if (target['id'], k) not in assigned
                      and (target['id'],k) not in guide_keys}
            assigned.update((target['id'], k) for k in fields)
            offer(target, fields, entry['title'])
            if not matched:
                for k in fields:
                    change = updates.get((target['id'],k))
                    if change:
                        change['review_only'] = True
    changes.extend(updates.values())
    # The enclosing "new exam" must not silently opt into the timetable date.
    # A skipped conflict leaves an existing date untouched or a new one unset.
    new_exams = {c['exam_id']:c for c in changes if c['kind']=='exam'}
    for change in changes:
        if change.get('field')=='date' and change.get('alternative'):
            parent = new_exams.get(change['exam_id'])
            if parent:
                parent['after'] = {k:v for k,v in parent['after'].items() if k!='date'}
                change['before'] = ''
            change['alternative_id'] = signature(['timetable', change])[:32]
    for change in changes:
        change['id'] = signature(change)[:32]
    # Count only validated items read during this check. They are independent of
    # the subset the student chooses to import and of all earlier imports.
    lm = [row for row in seen.values() if row['url'].startswith(XJTLU_LEARNING_MALL + '/')]
    quiz_count = sum(row['kind'] == 'quiz' for row in lm)
    report = {
        'ebridge': {'exams': len(exams), **({'modules': len(enrolled)} if enrolled else {}),
                    **({'handbook': sum(row['origin'] == 'ebridge' for row in guide_rows if 'origin' in row)} if guides else {}),
                    **({'partial': True} if bridge_read.partial else {}), **bridge_read.report()}
        if 'ebridge' in snapshot else None,
        'lm': {'courses': len(course_ids), 'partial': lm_read.partial, **lm_read.report(),
               **({'quiz': quiz_count} if quiz_count else {}),
               **{k: sum(r['kind'] == k for r in lm) for k in ('material', 'notice', 'handbook')}} if 'lm' in snapshot else None,
        'etd': {'papers': sum(r['kind']=='paper' for r in seen.values()),
                'partial': etd_read.partial, **etd_read.report()} if 'etd' in snapshot else None,
        'unmatched': len(exams) - len(verified),
    }
    return changes, verified, report


def sync(host, data, *, commit=False):
    store = Exams(host)
    with host['LOCK']:
        doc, records, etag, _ = store.read()
        snapshot = data.get('snapshot')
        changes, verified, report = plan(records, doc['resources'], snapshot)
        revision = digest(json.dumps([etag, snapshot], sort_keys=True, separators=(',', ':')))
        if not commit:
            return {'changes': changes, 'etag': etag, 'revision': revision, 'verified': sorted(verified),
                    'school_report': report}
        if data.get('etag') != etag or data.get('revision') != revision:
            raise Problem('考试或学校内容已更新，请重新预览。', 409)
        choices = data.get('selected')
        if not isinstance(choices, list) or not all(isinstance(k, str) for k in choices):
            raise Problem('请确认要合入的变更。')
        selected = set(choices)
        allowed = {c['id'] for c in changes if not c.get('locked')}
        allowed.update(c['alternative_id'] for c in changes if 'alternative_id' in c and not c.get('locked'))
        if selected - allowed:
            raise Problem('不可合入手动修改的字段或未预览的内容。', 409)
        index = {r['id']: r for r in records}
        pending = set()
        announcements = {}
        for change in changes:
            kind, key = change['kind'], change.get('exam_id')
            alternative = change.get('alternative_id') in selected
            if alternative and change['id'] in selected:
                raise Problem('同一场考试只能选择一个日期。')
            if change['id'] not in selected and not alternative:
                if not change.get('locked'):
                    pending.add(change['course'])
                continue
            value = change['alternative']['value'] if alternative else change['after']
            if kind == 'exam':
                if key in index:
                    raise Problem('考试标识重复，请手动核对。', 409)
                index[key] = doc['exams'][key] = value
            elif kind == 'field':
                if key not in index:
                    raise Problem('请先勾选对应的考试。')
                row = index[key]
                row.setdefault('manual', sorted(protected(row)))
                if change['field'] == 'date':
                    row.pop('checked', None)
                    if 'alternative_id' in change:
                        row['date_resolution'] = signature([change['alternative']['value'],change['after']])
                    else:
                        row.pop('date_resolution',None)
                row[change['field']] = value
                row.setdefault('field_sources', {})[change['field']] = change['alternative']['source'] if alternative else change['source']
                if change.get('evidence') and not alternative:
                    row.setdefault('references',{})[change['field']] = {'source':change['source'],'evidence':change['evidence']}
                else:
                    row.get('references',{}).pop(change['field'],None)
                doc['exams'][key] = row
            else:
                doc['resources'][value['id']] = value
                if kind == 'notice':
                    announcements[value['id']] = value
        # Keep the first (expanded) notice current after an incremental sync,
        # even on Moodle themes which do not render machine-readable dates.
        if announcements:
            ordered = {**announcements, **doc['resources']}
            notices = latest_notices([r for r in ordered.values() if r['kind'] == 'notice'])
            doc['resources'] = {**{r['id']: r for r in notices}, **ordered}
        for key in verified & index.keys():
            row = index[key]
            if row['course'] not in pending:
                for window in reminders(row, datetime.now().date()):
                    row.setdefault('checked', {})[str(window)] = row['date']
                    doc['exams'][key] = row
        for row in doc['exams'].values():
            validate(row)
        doc['school'] = XJTLU
        doc['last_check'] = now()
        doc['school_report'] = report
        doc['check_partial'] = (report['unmatched'] > 0 or any(
            report[k] is None or report[k].get('partial') for k in ('ebridge','lm','etd')))
        store.write(doc, etag)
        return {**store.view(), 'applied': len(selected)}


def import_original(app, data):
    """Only a user-confirmed Learning Mall activity can produce a local original."""
    import hashlib
    from pathlib import Path
    from chat_input import attachments
    shape(data, ('id', 'etag', 'attachment'))
    ident = text(data.get('id'), 32)
    attachment = data.get('attachment')
    with app.LOCK:
        doc, _, etag, _ = Exams(vars(app)).read()
        entry = doc['resources'].get(ident)
        if data.get('etag') != etag or not entry or entry['kind'] != 'material':
            raise Problem('请先确认最新的课件变更。', 409)
        original, = attachments([attachment], maximum=15 * 1024 * 1024, legacy_office=True)
        name = text(original['filename'], 150)
        if (Path(name).suffix.lower() not in app.LIBRARY_EXTENSIONS
                or re.search(r'[<>|?*"]', name) or len(name.encode()) > 210):
            raise Problem('课件名称或类型不受支持。')
        sha = hashlib.sha256(original['raw']).hexdigest()
        source = {'id': ident, 'course': entry['course'], 'digest': sha}
        for row in app.library_items():
            if row.get('school_source') == source:
                path = app.library_path(row['relative_path'])
                if (not row['available'] or path.stat().st_size != len(original['raw'])
                        or hashlib.sha256(path.read_bytes()).hexdigest() != sha):
                    raise Problem('本机原件已移动或已在外部修改，保留现有文件。', 409)
                return {'item': row['id'], 'added': False}
        # Classify by explicit filename and activity labels without sending any data to a model.
        import material_metadata
        recognition = material_metadata.school_material(entry['title'], name, entry.get('section', ''))
        saved = app.upload_material({**attachment, 'kind': 'originals', 'title': name,
                                     'recognition': recognition}, school=source)
        return {'item': saved['item']['id'], 'added': True}
