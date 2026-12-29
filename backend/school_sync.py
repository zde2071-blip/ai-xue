"""Parse a small allowlisted school snapshot, preview changes, then re-derive them on commit."""
from contextlib import contextmanager
from datetime import datetime
import json
import re
import exam_evidence
from material_metadata import lesson_path, school_document, school_media
from original_inputs import SCHOOL_MAX_BYTES

from calendar_store import course_identity, course_label
from exam_store import Exams, LIMITS, clean_fields, field, previous_codes
from school_discovery import XJTLU_ETD, XJTLU_LEARNING_MALL
from storage_core import Problem, digest

HANDBOOK = re.compile(r'hand[\s_-]*book|(?:course|module)[\s_-]*specification|课程手册', re.I)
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
    return _ebridge_rows(coverage.payload(table, ('headers', 'rows', 'partial', 'modules', 'enrollments', 'handbooks', 'assessment_calendar')), coverage)


def resource(kind, course, identity, title, url, **extra):
    if not text(title, 400):
        raise Problem('学校资料缺少标题。')
    return {'id': signature([kind, course, identity])[:32], 'kind': kind, 'course': course,
            'title': text(title, 400), 'url': url, **extra}


def bridge_extras(table, coverage):
    # These optional sections can be unavailable under a different student portal layout.
    modules, enrollments, guides = set(), [], []
    for item in coverage.rows(table.get('modules', []), 100):
        with coverage.item():
            modules.add(code(item))
    seen_terms = set()
    for item in coverage.rows(table.get('enrollments', []), 100):
        with coverage.item():
            shape(item, ('course', 'title', 'year', 'semester', 'term'))
            course = code(item.get('course'))
            modules.add(course)
            entry = {'course': course}
            for k, lim in (('title', 200), ('year', 40), ('semester', 40), ('term', 80)):
                if item.get(k):
                    entry[k] = text(item.get(k), lim)
            key = (course, entry.get('term', ''))
            if key not in seen_terms:
                seen_terms.add(key)
                enrollments.append(entry)
    for item in coverage.rows(table.get('handbooks', []), 30):
        with coverage.item():
            shape(item, ('course', 'text'))
            course = code(item.get('course'))
            content = text(item.get('text'), 400000)
            if not content:
                continue
            entries = exam_evidence.candidates(content)
            aliases = previous_codes(content, labeled=True)
            guides.append(resource('handbook', course, ['ebridge'], 'Module Handbook',
                'https://ebridge.xjtlu.edu.cn/', origin='ebridge', body=content, entries=entries,
                **({'previous_codes': aliases} if aliases else {})))
    return modules, enrollments, guides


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


def folder_path(parts):
    if not isinstance(parts, list) or len(parts) > 24:
        raise Problem('文件夹层级无效。')
    parts = [text(p, 200) for p in parts]
    if any(not p or p in ('.', '..') or re.search(r'[\\/]', p) for p in parts):
        raise Problem('文件夹名称无效。')
    return parts


def inventory(members, coverage):
    files = {}
    for member in coverage.rows(members, 500):
        with coverage.item():
            shape(member, ('name', 'folders', 'revision'))
            name = text(member.get('name'), 150)
            folders = folder_path(member.get('folders', []))
            revision = text(member.get('revision', ''), 40)
            if re.search(r'[\\/]', name) or not re.fullmatch(r'[0-9]*', revision):
                raise Problem('文件目录或版本无效。')
            if school_document(name):
                files[(*folders, name)] = {'name': name, 'folders': folders, 'revision': revision}
    return list(files.values())


def parse_lm(payload, coverage=None, course_ids=None, *, original_tree=False):
    coverage = coverage if coverage is not None else ReadCoverage()
    course_ids = course_ids if course_ids is not None else set()
    payload = coverage.payload(payload, ('courses', 'partial'))
    result, covered, incomplete = [], set(), set()
    core = XJTLU_LEARNING_MALL
    for row in coverage.rows(payload.get('courses'), 100):
        course = None
        with coverage.item():
            shape(row, ('id', 'shortname', 'fullname', 'materials', 'notices', 'partial', 'handbooks'))
            cid, short = number(row.get('id')), text(row.get('shortname'))
            fullname = text(row.get('fullname', ''))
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
        order = 0
        for item in coverage.rows(row.get('materials', []), 2000):
            with coverage.item():
                shape(item, ('id', 'kind', 'title', 'activity_title', 'updated', 'section', 'section_path', 'files', 'members', 'availability'))
                ident, kind = number(item.get('id')), item.get('kind')
                if kind not in ('resource', 'folder', 'quiz'):
                    raise Problem('仅支持课件与文件夹。')
                section = text(item.get('section', ''), 1200)
                # A bilingual Moodle heading may itself contain " / ".
                path = [text(s, 120) for s in coverage.rows(item.get('section_path', []), 32)]
                if not section and path and all(path):
                    section = text(' / '.join(path), 1200)
                context = {'section_path': path} if path and all(path) and ' / '.join(path) == section else {}
                if fullname:
                    context['module_name'] = fullname
                files = list(dict.fromkeys(text(name, 150) for name in coverage.rows(item.get('files', []), 500)))
                if any(not name or re.search(r'[\\/]', name) for name in files):
                    raise Problem('课件清单里的文件名无效。')
                title = text(item.get('title'), 400)
                if kind == 'quiz':
                    result.append(resource('quiz', course, [cid, ident], title,
                                           f'{core}/mod/quiz/view.php?id={ident}', access='online',
                                           order=order, section=section, module=short,
                                           availability=text(item.get('availability', ''), 360), **context))
                    order += 1
                    continue
                supported = school_document if original_tree else lambda name: school_document(name) or name.lower().endswith(('.md', '.txt', '.png', '.jpeg', '.jpg', '.webp'))
                if (kind == 'resource' and school_media(title)) or files and not any(map(supported, files)):
                    continue
                files = [name for name in files if supported(name)]
                material = resource('material', course, [cid, kind, ident], item.get('activity_title', title),
                                       f'{core}/mod/{kind}/view.php?id={ident}', activity=kind,
                                       updated=text(item.get('updated', ''), 100), module=short, order=order, **context)
                order += 1
                if original_tree:
                    material['original_tree'] = True
                    if item.get('members'):
                        material['members'] = inventory(item['members'], coverage)
                if section:
                    material['section'] = section
                if files:
                    material['files'] = files
                activities[ident] = material
                result.append(material)
        for item in coverage.rows(row.get('handbooks', []), 12):
            with coverage.item():
                shape(item, ('id', 'filename', 'excerpts', 'previous_codes', 'body'))
                ident = number(item.get('id'))
                original = activities.get(ident)
                filename = text(item.get('filename'),150)
                if (not original or not filename or not (HANDBOOK if original_tree else exam_evidence.GUIDE).search(original['title']+' '+filename)
                        or re.search(r'[\\/]',filename)):
                    raise Problem('手册未关联本次课程资料。')
                entries = []
                for snippet in coverage.rows([] if original_tree else item.get('excerpts', []), 20):
                    with coverage.item():
                        parsed = exam_evidence.candidates(text(snippet, 3200))
                        if parsed and parsed[0] not in entries:
                            entries.append(parsed[0])
                full_body = text(item.get('body', ''), 400000)
                aliases = previous_codes(text(item.get('previous_codes', ''), 200))
                if entries or aliases or full_body:
                    result.append(resource('handbook',course,[cid,ident,filename],filename,
                        original['url'],module=short, entries=entries,
                        **({'source_version': asset_version(original)} if original_tree else {}),
                        **({'body': full_body} if full_body else {}),
                        **({'previous_codes': aliases} if aliases else {})))
                else:
                    incomplete.add(course)
        for item in coverage.rows(row.get('notices', []), 500):
            with coverage.item():
                shape(item, ('id', 'title', 'body', 'updated'))
                ident = number(item.get('id'))
                body = text(item.get('body', ''), 200000)
                if not body:
                    incomplete.add(course)
                    continue
                # Only explicit clauses from an unambiguous notice can update a field.
                extracts = {} if original_tree else exam_evidence.notice_fields(text(item.get('title'),400), body)
                notice = resource('notice', course, [cid, ident], item.get('title'),
                                       f'{core}/mod/forum/discuss.php?d={ident}', body=body, fields=extracts,
                                       updated=text(item.get('updated', ''), 100), module=short)
                tips = [] if original_tree else exam_evidence.notice_tips(notice['title'], body)
                if tips:
                    notice['teacher_tips'] = tips
                result.append(notice)
        if coverage.rejected != before:
            incomplete.add(course)
    coverage.partial |= bool(incomplete)
    materials = [row for row in result if row['kind'] == 'material']
    notices = latest_notices([row for row in result if row['kind'] == 'notice'])
    return materials + notices + [row for row in result if row['kind'] in ('handbook', 'quiz')], covered - incomplete


def etd_paper(course, matched, route, year, title, downloadable):
    card = route.startswith('/SearchDetail/')
    return resource('paper', course, [route, year, title if card else ''], title,
                    XJTLU_ETD + route, year=year, origin='etd',
                    access='catalog' if card and not downloadable else 'pdf',
                    **({'downloadable': True} if downloadable else {}),
                    **({'matched_code': matched} if matched != course else {}))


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
            shape(item, ('course', 'title', 'year', 'route', 'downloadable'))
            route, year = text(item.get('route'), 200), text(item.get('year', ''), 40)
            if not ETD.fullmatch(route):
                raise Problem('真题库链接不属于 ETD 允许的页面。')
            course, title = code(item.get('course')), text(item.get('title'), 400)
            linked = (aliases or {}).get(course, course)
            result.append(etd_paper(linked, course, route, year, title, item.get('downloadable') is True))
    return result


def season(day):
    year, month = map(int, day[:7].split('-'))
    return (year - (month < 9), 1 if month >= 9 or month <= 2 else 2)


def protected(row):
    # Legacy and manual data predating field tracking are always student-owned.
    if 'manual' not in row and row.get('origin') != 'ebridge':
        return {k for k in LIMITS if row.get(k)}
    return set(row.get('manual', []))


def asset_version(entry):
    return signature({k: entry.get(k) for k in ('id', 'updated', 'members', 'files', 'url', 'year')})[:24]


def intact(app, item):
    """Most originals need one stat only. Verify bytes when a file changed
    outside the app, including replacements that have exactly the same size."""
    import hashlib
    origin = item['school_source']
    try:
        path = app.library_path(item['relative_path'])
        stat = path.stat()
        if not 0 < stat.st_size <= SCHOOL_MAX_BYTES or stat.st_size != origin.get('size', stat.st_size):
            return False
        if str(stat.st_mtime_ns) == origin.get('mtime_ns'):
            return True
        return hashlib.sha256(path.read_bytes()).hexdigest() == origin.get('digest')
    except OSError:
        return False


def member_versions(entry):
    return {(*m['folders'], m['name']): signature([m, entry.get('updated', '')])[:24]
            for m in entry.get('members', [])}


def download_queue(app, entries):
    """A successful activity is reusable only while every saved original still exists."""
    by_source = {}
    for item in app.library_items():
        origin = item.get('school_source') or {}
        entry = entries.get(origin.get('id'))
        if entry and entry.get('original_tree') and not school_document(item.get('filename', '')):
            continue
        if entry and item.get('available') and intact(app, item):
            by_source.setdefault(origin['id'], {})[item['id']] = item
    queue = []
    for key, entry in entries.items():
        paper = entry['kind'] == 'paper'
        if entry['kind'] != 'material' and not paper:
            continue
        # Handbooks have a dedicated evidence reader. The Welcome area is
        # not a lesson download, including retries of older school imports.
        if not paper and lesson_path(entry) is None:
            continue
        if paper and entry['access'] == 'catalog':
            entry['download'] = 'catalog'
            continue
        same = entry.get('download_version') == asset_version(entry)
        if same and entry.get('download') == 'unsupported':
            continue
        saved = by_source.get(key, {})
        expected = set(entry.get('saved_files', []))
        previously_complete = same and entry.get('download') == 'saved'
        # Legacy downloads have no completion manifest. Migrate complete single
        # resources and check the full contents of a folder on the next run.
        if (not entry.get('download_version') and entry.get('activity') == 'resource' and saved
                and not entry.get('updated') and not entry.get('members')
                and not set(entry.get('files', [])) - {r['filename'] for r in saved.values()}):
            entry.update(download='saved', download_version=asset_version(entry), saved_files=list(saved))
            continue
        if previously_complete and expected and expected.issubset(saved):
            continue
        job = {k: entry[k] for k in ('id', 'title', 'course', 'kind', 'url', 'year', 'matched_code', 'download') if k in entry}
        if entry.get('activity') == 'folder' and entry.get('members') and entry.get('file_versions'):
            # Positions refer to the current school's directory, never to a
            # filename alone. The receipt below rechecks every retained path.
            cached = {v: k for k, v in entry['file_versions'].items() if k in saved}
            versions = list(member_versions(entry).values())
            retained = [cached[v] for v in versions if v in cached]
            if len(retained) == len(versions):
                entry.update(saved_files=retained, download='saved', download_reason='', download_version=asset_version(entry))
                continue
            if retained:
                entry['retained'] = retained
                job['only'] = [i for i, version in enumerate(versions) if version not in cached]
        queue.append(job)
        entry['download'] = 'pending'
    return sorted(queue, key=lambda r: ({'failed': 0, 'pending': 1}.get(r.get('download'), 2), r['kind'] != 'paper'))


def queue_retry(app, doc, entries):
    """Keep failed originals visible until a matching verified receipt arrives."""
    queue = download_queue(app, entries)
    stage = doc['school_stage']
    if queue:
        stage['retry_downloads'] = [r['id'] for r in queue]
        totals = doc['school_report'].setdefault('downloads', {})
        errors = totals.setdefault('errors', [])
        for row in queue:
            prior = next((e for e in errors if e.get('id') == row['id'] or (
                not e.get('id') and (e['course'], e['title']) == (row['course'], row['title']))), None)
            if prior:
                prior['id'] = row['id']
            else:
                errors.append({**{k: row[k] for k in ('id', 'course', 'title')}, 'reason': '下载尚未完成'})
        totals['failed'] = len(errors)
    return {'stage': stage['id'], 'downloads': queue}


def download_report(app, data):
    """Record individual receipts only after verifying their source, disk size and checksum."""
    import hashlib
    from source_preview import validate_pdf
    store = Exams(vars(app))
    with app.LOCK:
        doc, _, etag, _ = store.read()
        run = doc.get('etd_run', {})
        targeted = bool(run.get('id') and run['id'] == data.get('stage'))
        if etag != data.get('etag') or (not targeted and doc.get('school_stage', {}).get('id') != data.get('stage')):
            raise Problem('下载期间资料已变化，请重新检查。', 409)
        receipts = data.get('receipts')
        if not isinstance(receipts, list) or len(receipts) > 5000:
            raise Problem('请检查原件下载记录。')
        retry = None if targeted else doc['school_stage'].pop('retry_downloads', None)
        if retry and (len(receipts) != len(retry) or
                      {r.get('id') for r in receipts if isinstance(r, dict) and isinstance(r.get('id'), str)} != set(retry)):
            raise Problem('待下载的资料已更新，请重新核对。', 409)
        local = {item['id']: item for item in app.library_items() if item.get('available')}
        counts = {'saved': 0, 'failed': 0, 'catalog': 0, 'unsupported': 0, 'materials': 0, 'papers': 0}
        failed = []
        for receipt in receipts:
            shape(receipt, ('id', 'items', 'state', 'reason', 'detail'))
            entry = doc['resources'].get(text(receipt.get('id'), 32))
            if not entry or entry['kind'] not in ('material', 'paper'):
                raise Problem('没有找到这条学校资料。')
            if targeted and entry['id'] not in run['pending']:
                raise Problem('该文件不属于这次真题检索。', 409)
            paper = entry['kind'] == 'paper'
            if paper and (detail := receipt.get('detail')):
                shape(detail, ('semester', 'type'))
                semester, kind = text(detail.get('semester'), 3), text(detail.get('type'), 4)
                if not re.fullmatch(r'S[1-3]', semester) or not re.fullmatch(r'[A-Z]{1,4}', kind):
                    raise Problem('真题学期或考试类型无效。')
                entry.update(paper_type=kind, semester=semester)
            state = receipt.get('state')
            if state not in ('saved', 'failed', 'catalog' if paper else 'unsupported'):
                raise Problem('下载状态无法识别。')
            items = receipt.get('items', [])
            if not isinstance(items, list) or not all(isinstance(key, str) for key in items):
                raise Problem('原件记录格式无效。')
            reason = text(receipt.get('reason', ''), 240)
            accepted = []
            retained = set(entry.pop('retained', []))
            for key in dict.fromkeys([*retained, *items]):
                item = local.get(key)
                if not item or item.get('school_source', {}).get('id') != entry['id']:
                    state, reason = 'failed', '未找到已保存的原件'
                    continue
                try:
                    path = app.library_path(item['relative_path'])
                    if path.stat().st_size > SCHOOL_MAX_BYTES:
                        raise ValueError
                    raw = path.read_bytes()
                    if not raw or hashlib.sha256(raw).hexdigest() != item['school_source']['digest']:
                        raise ValueError
                    if paper:
                        validate_pdf(raw)
                    accepted.append(key)
                except (OSError, ValueError, RuntimeError):
                    state, reason = 'failed', '原件校验失败'
            expected = member_versions(entry)
            actual = {(*local[k]['school_source'].get('folders', []), local[k]['filename']): k for k in accepted}
            if state == 'saved' and (not accepted or expected.keys() - actual.keys() or
                                     set(entry.get('files', [])) - {local[k]['filename'] for k in accepted}):
                state, reason = 'failed', '部分原件未完整保存'
            if state == 'unsupported' and expected:
                state, reason = 'failed', '未能下载目录中的文档'
            if state == 'failed':
                failed.append({'id': entry['id'], 'course': entry['course'], 'title': entry['title'], 'reason': reason or '下载未完成'})
            if accepted:
                if expected:
                    entry['file_versions'] = {actual[name]: version for name, version in expected.items() if name in actual}
                    accepted = list(dict.fromkeys([*entry['file_versions'], *accepted]))
                entry['saved_files'] = accepted if state == 'saved' else list(dict.fromkeys([*entry.get('saved_files', []), *accepted]))
            entry.update(download=state, download_reason=reason, download_version=asset_version(entry))
            count = len(set(accepted) - retained)
            counts['papers' if paper else 'materials'] += count
            counts['saved'] += count
            if state != 'saved':
                counts[state] += 1
        if targeted:
            doc['etd_settings'][run['course']]['downloads'] = {**counts, 'errors': failed}
            doc.pop('etd_run')
        else:
            if retry:
                from school_review import report_view
                previous = report_view(doc)['downloads']
                failed.extend(r for r in previous.get('errors', []) if r.get('id') not in retry)
                counts = {k: previous.get(k, 0) + v for k, v in counts.items()}
                counts['failed'] = len(failed)
            doc['school_report']['downloads'] = {**counts, 'errors': failed}
            if retry:
                from school_intake import _analysis_status
                _analysis_status(doc)
        if failed and not targeted:
            doc['check_partial'] = True
        store.write(doc, etag)
        return {'etag': store.read()[2], **counts, 'errors': failed}


def import_original(app, data):
    """Accept only validated file bytes for an activity or paper in the stored school catalog."""
    import hashlib
    from pathlib import Path
    from chat_input import attachments
    shape(data, ('id', 'etag', 'attachment', 'folders', 'order'))
    ident = text(data.get('id'), 32)
    attachment = data.get('attachment')
    folders = folder_path(data.get('folders', []))
    with app.LOCK:
        doc, _, etag, _ = Exams(vars(app)).read()
        entry = doc['resources'].get(ident)
        if data.get('etag') != etag or not entry or entry['kind'] not in ('material', 'paper'):
            raise Problem('请先确认最新的学校资料。', 409)
        paper = entry['kind'] == 'paper'
        original, = attachments([attachment], maximum=SCHOOL_MAX_BYTES, legacy_office=True)
        name = text(original['filename'], 150)
        if (Path(name).suffix.lower() not in app.LIBRARY_EXTENSIONS or re.search(r'[<>|?*"]', name)
                or len(name.encode()) > 210 or paper and not name.lower().endswith('.pdf')
                or entry.get('original_tree') and not school_document(name)):
            raise Problem('文件名或格式不受支持。')
        sha = hashlib.sha256(original['raw']).hexdigest()
        source = {'id': ident, 'course': entry['course'], 'digest': sha}
        # Look up only this activity. Reproject the full study library once
        # at the end of the batch, not after every individual attachment.
        index = app.library_index()
        for row in index['assets']:
            origin = row.get('school_source') or {}
            if not all(origin.get(k) == v for k, v in source.items()) or row['filename'] != name or origin.get('folders', []) != folders:
                continue
            if index['metadata'].get(row['id'], {}).get('trashed'):
                continue
            path = app.library_path(row['relative_path'])
            if not path.is_file():
                continue
            if path.stat().st_size != len(original['raw']) or hashlib.sha256(path.read_bytes()).hexdigest() != sha:
                raise Problem('本机原件已在外部修改，保留现有文件。', 409)
            return {'item': row['id'], 'added': False}
        if paper or entry.get('original_tree'):
            directory = ['ETD' if paper else 'Learning Mall', entry['course']]
            if paper:
                directory.append(entry.get('year') or '年份待确认')
            else:
                directory.extend(entry.get('section_path') or [part.strip() for part in entry.get('section', '').split(' / ') if part.strip()])
                if entry['activity'] == 'folder':
                    directory.append(entry['title'])
                directory.extend(folders)
            order = data.get('order', 0)
            if type(order) is not int or not 0 <= order <= 5000:
                raise Problem('原件顺序无效。')
            source.update(directory=directory, folders=folders, order=order, size=len(original['raw']),
                          origin='etd' if paper else 'learning_mall')
            if not paper and entry['activity'] != 'folder':
                source['activity_title'] = entry['title']
            recognition = {'fields': {}, 'sources': {}}
        else:
            from material_metadata import school_material
            recognition = school_material(entry['title'], name, entry.get('section', ''))
        saved = app.upload_material({**attachment, 'kind': 'exercises' if paper else 'originals', 'title': name,
                                     'recognition': recognition}, school=source, receipt_only=True)
        return {'item': saved['item']['id'], 'added': True}
