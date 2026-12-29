"""Exam-first records. The old calendar is a read-only import source, never a prerequisite."""
from copy import deepcopy
from datetime import date
import json
import re

import calendar_store
import exam_arrangements
import exam_identity
import exam_progress
from storage_core import Problem, digest, now, uid, valid_id

# Only these student-visible fields can be edited or supplied by a connector.
LIMITS = {
    **exam_arrangements.SLOT_LIMITS,
    'course': 80, 'previous_codes': 200, 'module_title': 200, 'title': 150, 'attempt': 10,
    'assessment_type': 24, 'component': 150, 'component_weight': 80, 'component_rule': 3000,
    'weight': 80, 'question_types': 2000,
    'scope': 6000, 'requirements': 4000, 'practice_target': 300, 'instructions': 6000, 'scoring': 3000,
}


MODULE_CODE = r'[A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?'
PREVIOUS_CODES = re.compile(
    rf'\b(?:previous(?:[ _-]+(?:module|course))?[ _-]+codes?|formerly|replaces)\s*[:：=]?\s*'
    rf'({MODULE_CODE}(?:\s*[,/;]\s*{MODULE_CODE})*)(?![A-Z0-9])', re.I)


def previous_codes(value, *, labeled=False):
    if not isinstance(value, str):
        return []
    parts = PREVIOUS_CODES.findall(value) if labeled else [value]
    codes = (re.sub(r'\s+', '', item.strip().upper()) for part in parts
             for item in re.split(r'\s*[,;/，；\n]\s*', part))
    return list(dict.fromkeys(item for item in codes if re.fullmatch(MODULE_CODE, item)))[:8]


def field(value, limit):
    if not isinstance(value, str) or len(value) > limit or '\x00' in value:
        raise Problem('内容格式错误或过长，请检查输入。')
    return value.strip()


def clean_fields(values):
    if not isinstance(values, dict) or values.keys() - LIMITS.keys():
        raise Problem('考试字段不正确。')
    result = {key: field(value, LIMITS[key]) for key, value in values.items()}
    for key in ('date', 'date_end', 'release_date'):
        if result.get(key):
            try:
                if date.fromisoformat(result[key]).isoformat() != result[key]:
                    raise ValueError
            except ValueError:
                raise Problem('请使用有效的考试日期。') from None
    if result.get('online_url'):
        exam_arrangements.check_link(result['online_url'])
    if result.get('attempt') not in (None, '', 'normal', 'resit'):
        raise Problem('请选择正常考核或补考。')
    if result.get('time_type') not in (None, '', 'fixed', 'deadline', 'unknown'):
        raise Problem('请选择考试时段或截止提交。')
    if result.get('period_days') and not re.fullmatch(r'[1-9][0-9]{0,3}', result['period_days']):
        raise Problem('请填写有效的完成天数。')
    for key in ('start', 'end', 'admission', 'due_time', 'release_time'):
        if result.get(key) and not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d', result[key]):
            raise Problem('请检查入场与考试时间。')
    if result.get('practice_target') and result['practice_target'] != '整套' and not exam_progress.targets(result):
        raise Problem('练习目标可填题数、题型数量（如 15 道选择题和 1 篇作文），或填「整套」。')
    if 'course' in result:
        result['course'] = calendar_store.course_label(result['course'])
    return result


def validate(row):
    if not row.get('title') or not row.get('course'):
        raise Problem('请填写课程与考试名称。')
    if row.get('arrangements'):
        if any(row.get(k) for k in exam_arrangements.SLOT_LIMITS):
            raise Problem('请分别填写每次安排的时间和地点。')
        for slot in row['arrangements']:
            validate_schedule(slot)
    else:
        validate_schedule(row)


def validate_schedule(row):
    if row.get('date_end') and (not row.get('date') or row['date_end'] < row['date']):
        raise Problem('请检查考试日期范围。')
    if row.get('start') and row.get('end') and row['end'] <= row['start']:
        raise Problem('结束时间应晚于开始时间。')
    if row.get('time_type') == 'deadline':
        if row.get('date') and row.get('release_date', '') > row['date']:
            raise Problem('截止日期不能早于发布日期。')
        if (row.get('date') and row.get('date') == row.get('release_date') and row.get('due_time')
                and row.get('release_time', '') > row['due_time']):
            raise Problem('截止时刻不能早于发布时刻。')
        if row.get('start') or row.get('end'):
            raise Problem('截止提交请填写截止时刻。')
    elif row.get('time_type') == 'fixed' and row.get('due_time'):
        raise Problem('固定时段请填写开始和结束时间。')


def reminders(exam, today):
    if exam.get('date_end') or not exam.get('date'):
        return []
    try:
        left = (date.fromisoformat(exam['date']) - today).days
    except ValueError:
        return []
    # Catch up after missed days, without surfacing two prompts for the same exam.
    window = 7 if 0 <= left <= 7 else 14 if 7 < left <= 14 else None
    if window and exam.get('checked', {}).get(str(window)) != exam['date']:
        return [window]
    return []


def _sanitize_exam_row(row):
    manual = set(row.get('manual', []))
    sources = row.get('field_sources') if isinstance(row.get('field_sources'), dict) else {}
    refs = row.get('references') if isinstance(row.get('references'), dict) else {}
    date_source = sources.get('date')
    has_timetable = bool(
        row.get('date')
        and 'date' not in manual
        and (date_source == 'e-Bridge' or (row.get('origin') == 'ebridge' and not date_source))
    )
    if has_timetable:
        for k in ('date_end', 'timing'):
            if k in row and k not in manual and sources.get(k) == '课程手册与通知（AI 解析）':
                row.pop(k, None)
                sources.pop(k, None)
                refs.pop(k, None)
    if row.get('date_end') and (not row.get('date') or row['date_end'] < row['date']) and 'date_end' not in manual:
        row.pop('date_end', None)
        sources.pop('date_end', None)
        refs.pop('date_end', None)
    return row


def merge_legacy(legacy, records):
    rows = {r['id']: r for r in legacy}
    for key, item in records.items():
        rows[key] = {**rows.get(key, {}), **item}
    return list(rows.values())


def _combine_school_rows(primary, other):
    """Fill gaps on a copy. A saved edit (including clearing a field) wins."""
    manual = set(primary.get('manual', []))
    protected = set(other.get('manual', []))
    # Old handbook imports represented a cutoff as an end with no start.
    if other.get('time_type') == 'deadline' and primary.get('end') == other.get('due_time'):
        primary.pop('end', None)
        for key in ('references', 'field_sources'):
            primary.get(key, {}).pop('end', None)
    for key in (*LIMITS, 'school_term', 'assessment_key', 'school_resolution'):
        if key in manual or (key not in protected and (primary.get(key) or not other.get(key))):
            continue
        if primary.get('time_type') == 'deadline' and key in ('start', 'end', 'admission', 'duration'):
            continue
        primary[key] = other.get(key, '')
        for source in ('references', 'field_sources'):
            if key in other.get(source, {}):
                primary.setdefault(source, {})[key] = other[source][key]
            else:
                primary.get(source, {}).pop(key, None)
    primary['manual'] = sorted(manual | protected)
    primary['checked'] = {**other.get('checked', {}), **primary.get('checked', {})}
    primary['merged_from'] = other['id']
    primary['merged_revision'] = digest(json.dumps(other, sort_keys=True))


def _project_school_rows(host, rows):
    """Keep both source records on disk, including when a sync is only staged."""
    from preparation import Preparation
    linked = exam_identity.aliases(rows.values())
    pairs = list(exam_identity.school_pairs(rows.values()))
    if not pairs and not linked:
        return
    try:
        spaces = Preparation(host).document().get('workspaces', {})
    except (Problem, OSError):
        return  # Cannot safely decide which ID owns a student's work.

    def has_work(row):
        return row['id'] in spaces or any(row.get(k) for k in ('reviewed', 'lesson_choices', 'practice_mode'))

    # A later edit can change the primary date or title. Follow its saved link
    # only while the other import remains unchanged and has no work of its own.
    for key, target in linked.items():
        primary, other = rows.get(target), rows.get(key)
        if not primary:
            continue
        if (other and not other.get('merged_from') and not has_work(other)
                and primary.get('merged_revision') == digest(json.dumps(other, sort_keys=True))):
            rows.pop(key)
        else:
            primary.pop('merged_from', None)
            primary.pop('merged_revision', None)
    for old, new in pairs:
        if old['id'] not in rows or new['id'] not in rows or (has_work(old) and has_work(new)):
            continue
        if any(old.get(k) != new.get(k) for k in set(old.get('manual', [])) & set(new.get('manual', []))):
            continue
        prefer_old = has_work(old) or (not has_work(new) and old['origin'] == 'ebridge')
        primary, other = (old, new) if prefer_old else (new, old)
        _combine_school_rows(primary, other)
        rows.pop(other['id'])


def _collapse_dup(s):
    half = len(s) // 2
    if len(s) % 2 == 1 and s[half] == ' ' and s[:half] == s[half + 1:]:
        return s[:half]
    return s


def _clean_section(raw):
    text = re.sub(r'\b(?:select section|collapse all|expand all|collapse|expand)\b', ' ', str(raw or ''), flags=re.I)
    text = _collapse_dup(re.sub(r'\s+', ' ', text).strip())
    parts = [_collapse_dup(p.strip()) for p in re.split(r'\s+/\s+', text) if p.strip()]
    deduped = []
    for p in parts:
        if p and p not in deduped:
            deduped.append(p)
    return ' / '.join(deduped)


def resource_view(row):
    """Expose the same filters before download without affecting the sync diff."""
    if row.get('kind') != 'material' or not isinstance(row.get('title'), str):
        return row
    from material_metadata import school_material
    from school_papers import projection
    section = _clean_section(row.get('section', ''))
    fields = ({'class_type': ''} if row.get('original_tree') else school_material(row['title'], section=section)['fields'])
    return {**row, **({'section': section} if section else {}),
            'weeks': fields.get('weeks', []), 'class_type': fields['class_type'],
            'sessions': fields.get('sessions', []), **projection(row)}


class Exams:
    def __init__(self, host):
        self.h = host
        self.path = host['vault_path'](host['VAULT'] / '考试.json')

    def read(self, calendar=None):
        from preparation import calendar_exams
        warning = ''
        if calendar is None:
            try:
                calendar = calendar_store.Calendar(self.h).document()
            except (Problem, OSError, ValueError, TypeError, KeyError):
                # A damaged legacy calendar must not disable an independent exam.
                calendar = {'sources': [], 'references': [], 'events': [], 'etag': 'unavailable'}
                warning = '旧日历暂时无法读取。独立考试仍可使用，旧文件保持原样。'
        try:
            raw = self.path.read_text(encoding='utf-8') if self.path.exists() else ''
            doc = json.loads(raw) if raw else {'version': 1, 'exams': {}, 'resources': {}}
            if (not raw and self.path.exists()) or doc.get('version') != 1:
                raise ValueError
            for group in ('exams', 'resources'):
                if not isinstance(doc[group], dict) or not all(
                    isinstance(r, dict) and r.get('id') == k for k, r in doc[group].items()
                ):
                    raise ValueError
            if not isinstance(doc.get('assessment_components', {}), dict):
                raise ValueError
            for row in doc['exams'].values():
                if 'arrangements' in row:
                    slots = row['arrangements']
                    if (not isinstance(slots, list) or not slots
                            or any(not isinstance(s.get('key'), str) or not s['key']
                                   or not isinstance(s.get('label'), str) for s in slots)
                            or len({s['key'] for s in slots}) != len(slots)):
                        raise ValueError
        except (ValueError, KeyError, TypeError, AttributeError, UnicodeError):
            raise Problem('考试库无法读取，原文件已保留。', 409) from None
        # Cleanup is a view of older imports. Saving a download receipt or
        # staging a check must never rewrite a calendar entry before approval.
        projected = {key: _sanitize_exam_row(exam_arrangements.component_view(doc, deepcopy(row)))
                     for key, row in doc['exams'].items()}
        _project_school_rows(self.h, projected)
        legacy = calendar_exams(calendar)
        rows = merge_legacy(legacy, projected)
        etag = digest(digest(raw) + calendar['etag'])
        return doc, rows, etag, warning

    def view(self, today=None):
        import school_etd
        from school_review import incomplete, report_view, summary
        from school_discovery import school_id
        doc, rows, etag, warning = self.read()
        report = report_view(doc)
        resources = [resource_view(r) for r in doc['resources'].values()]
        # Link notices on read so old imports and later edits to the exam list
        # use the same matching rule without changing the stored school data.
        from exam_evidence import notice_target, notice_tips
        tips = {}
        redirect = exam_identity.aliases(rows)
        for i, row in enumerate(resources):
            if row.get('kind') != 'notice':
                continue
            if row.get('review_status'):
                # The staged body is used by the analyzer. Keep the last
                # confirmed reminder intact until the user accepts the edit.
                if row.get('previous'):
                    row = {**row, **row['previous'], 'review_status': 'related'}
                    row.pop('previous')
                ids = exam_identity.notice_ids(row, redirect)
                resources[i] = {**row, 'exam_ids': ids, 'exam_id': ids[0] if len(ids) == 1 else '', 'teacher_tips': []}
                continue
            exam_id = notice_target(rows, row)
            highlights = row.get('teacher_tips')
            if highlights is None:
                highlights = notice_tips(row.get('title', ''), row.get('body') or row.get('summary') or '')
            resources[i] = {**row, 'exam_id': exam_id, 'teacher_tips': highlights}
            if exam_id and highlights:
                bucket = tips.setdefault(exam_id, {})
                for tip in highlights:
                    bucket.setdefault(tip['text'].casefold(), {**tip, 'notice_id': row['id'],
                        'title': row.get('title', ''), 'url': row.get('url', ''),
                        'updated': row.get('updated') or row.get('updated_at', '')})
        for row in rows:
            for slot in row.get('arrangements', []):
                slot['reminders'] = reminders(slot, today or date.today())
        projections, revision, status = exam_progress.enrich(self.h, rows, resources)
        return {'exams': [{**r, 'teacher_tips': list(tips.get(r['id'], {}).values()),
                           'reminders': reminders(r, today or date.today()), 'progress': projections.get(r['id'])} for r in rows],
                'show_resits': self.show_resits(), 'resources': resources, 'enrollments': doc.get('enrollments', []),
                'etd_settings': school_etd.view(doc, rows),
                'etag': etag, 'progress_tag': revision, 'warning': warning + status,
                'school': school_id(doc.get('school', '')), 'last_check': doc.get('last_check', ''),
                'school_report': report,
                'school_review': summary(doc, rows, report),
                'preferred_school': school_id(doc.get('preferred_school','')), 'school_name': doc.get('school_name',''),
                'check_partial': incomplete(report) if report and doc.get('school_stage') else bool(doc.get('check_partial'))}

    def show_resits(self):
        # The desktop service can restart on a different port. Keep this local
        # choice independent of the web origin and the exam sync revision.
        try:
            value = self.h['read_json'](self.h['CONFIG'].with_name('calendar-filter.json'))
            return isinstance(value, dict) and value.get('show_resits') is True
        except (OSError, ValueError):
            return False

    def calendar_filter(self, data):
        if not isinstance(data.get('show_resits'), bool):
            raise Problem('请选择是否显示补考。')
        value = {'show_resits': data['show_resits']}
        with self.h['LOCK']:
            self.h['write_json'](self.h['CONFIG'].with_name('calendar-filter.json'), value)
        return value

    def select_school(self, data):
        # Choosing a school and successfully syncing it are distinct. Preserve previous imports.
        from school_directory import catalog
        ident = data.get('id')
        if not isinstance(ident, str) or ident not in catalog().records:
            raise Problem('请从高校目录中选择学校。')
        name = catalog().choice(ident)['name']
        with self.h['LOCK']:
            doc, _, etag, _ = self.read()
            if data.get('etag') != etag:
                raise Problem('考试或学校信息已变化，请刷新后重新选择。', 409)
            doc.update(preferred_school=ident, school_name=name)
            self.write(doc, etag)
            return self.view()

    def find(self, key, rows=None):
        valid_id(key)
        for row in rows if rows is not None else self.read()[1]:
            if row['id'] == key:
                return row
        raise Problem('没有找到这场考试，请刷新后重试。', 404)

    def write(self, doc, expected):
        if not expected or self.read()[2] != expected:
            raise Problem('考试信息已变化，请重新检查后再保存。', 409)
        self.h['write_json'](self.path, exam_arrangements.store_components(doc))

    def lesson_scope(self, key, data=None):
        """Show the full course only inside an explicit per-exam adjustment."""
        with self.h['LOCK']:
            doc, rows, etag, _ = self.read()
            exam = self.find(key, rows)
            resources = [resource_view(r) for r in doc['resources'].values()]
            options = exam_progress.options(exam, exam_progress.catalog(self.h, resources))
            revision = self.h['content_etag']([key, etag, options])
            if data is None:
                return {'id':key, 'version':revision, 'items':options}
            if revision != data.get('version'):
                raise Problem('考试信息或课件目录已变化，请重新核对。',409)
            selected = data.get('included')
            allowed = {opt['id'] for opt in options}
            if (not isinstance(selected, list) or len(selected)>len(allowed)
                    or any(not isinstance(k,str) or k not in allowed for k in selected)
                    or len(set(selected))!=len(selected)):
                raise Problem('请只选择当前课程的课件。')
            chosen = set(selected)
            choices = {opt['id']:opt['id'] in chosen for opt in options if opt['automatic'] != (opt['id'] in chosen)}
            row = dict(exam)
            if choices:
                row['lesson_choices'] = choices
            else:
                row.pop('lesson_choices',None)
            doc['exams'][key] = row
            self.write(doc,etag)
            return self.view()

    def review(self, data):
        with self.h['LOCK']:
            doc, rows, etag, _ = self.read()
            row = dict(self.find(data.get('id'), rows))
            if etag != data.get('etag'):
                raise Problem('考试或复习记录已更新，请刷新后重试。', 409)
            if 'practice_mode' in data:
                if data['practice_mode'] not in ('auto', 'done', 'skip'):
                    raise Problem('请检查练习目标。')
                row['practice_mode'] = data['practice_mode']
            else:
                notes = data.get('notes')
                if not isinstance(notes, list) or not notes or not all(isinstance(n, str) for n in notes) or type(data.get('reviewed')) is not bool:
                    raise Problem('请选择要更新的笔记。')
                resources = [resource_view(r) for r in doc['resources'].values()]
                progress = exam_progress.project(row, exam_progress.catalog(self.h, resources), {})
                allowed = {r['note'] for r in progress['lessons'] if r['note']}
                if not set(notes).issubset(allowed):
                    raise Problem('笔记范围已变化，请刷新后再试。', 409)
                receipts = dict(row.get('reviewed', {}))
                for note in notes:
                    if data['reviewed']:
                        receipts[note] = now()
                    else:
                        receipts.pop(note, None)
                row['reviewed'] = receipts
            doc['exams'][row['id']] = row
            self.write(doc, etag)
            return self.view()

    def acknowledge(self, data):
        """Manual verification also works for schools with no automated connector."""
        with self.h['LOCK']:
            doc, rows, etag, _ = self.read()
            row = self.find(data.get('id'), rows)
            window = data.get('window')
            target = row
            if row.get('arrangements'):
                target = next((s for s in row['arrangements'] if s['key'] == data.get('slot_key')), {})
            if data.get('etag') != etag or type(window) is not int or reminders(target, date.today()) != [window]:
                raise Problem('本次提醒已变化，请重新核对。', 409)
            target.setdefault('checked', {})[str(window)] = target['date']
            doc['exams'][row['id']] = row
            self.write(doc, etag)
            return self.view()

    def save(self, data):
        with self.h['LOCK']:
            doc, rows, etag, _ = self.read()
            if data.get('etag') != etag:
                raise Problem('考试信息已变化，请重新打开后再保存。', 409)
            key = data.get('id')
            row = dict(self.find(key, rows)) if key else {'id': uid(), 'origin': 'manual'}
            values = clean_fields(data.get('fields'))
            changed = {k for k, v in values.items() if v != row.get(k, '')}
            # Explicitly clearing a field is a manual choice too.
            manual = set(row.get('manual', [k for k in LIMITS if row.get(k)])) | changed
            if 'field_sources' in row:
                row['field_sources'] = {k: v for k, v in row['field_sources'].items() if k not in changed}
            if 'reference' in data:
                reference = data['reference']
                if not isinstance(reference, dict) or set(reference) != {'source','evidence'}:
                    raise Problem('请检查考试依据。')
                source = field(reference['source'], 180)
                evidence = field(reference['evidence'], 12000)
                if not source or not evidence or not changed or changed.intersection(('course','title','module_title','practice_target')):
                    raise Problem('请选择有原文依据的考试信息。')
                row.setdefault('field_sources', {}).update({k:source for k in changed})
                # Each manually confirmed value retains the exact excerpt that supplied it.
                row.setdefault('references', {}).update({k:dict(source=source,evidence=evidence) for k in changed})
            elif 'references' in row:
                row['references'] = {k:v for k,v in row['references'].items() if k not in changed}
            if 'practice_mode' in data:
                if data['practice_mode'] not in ('auto','skip','done'):
                    raise Problem('请检查练习目标。')
                row['practice_mode'] = data['practice_mode']
            row.update(values, manual=sorted(manual), updated_at=now())
            if 'arrangements' in data:
                if values.keys() & exam_arrangements.SLOT_LIMITS.keys():
                    raise Problem('同一次安排请勿重复提交。')
                exam_arrangements.edit_arrangements(row, data)
            validate(row)
            exam_arrangements.reset_clock(row, changed)
            doc['exams'][row['id']] = row
            self.write(doc, etag)
            return {**self.view(), 'saved_id': row['id']}
