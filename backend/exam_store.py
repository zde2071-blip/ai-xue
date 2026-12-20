"""Exam-first records. The old calendar is a read-only import source, never a prerequisite."""
from datetime import date
import json
import re

import calendar_store
import exam_progress
from storage_core import Problem, digest, now, uid, valid_id

# Only these student-visible fields can be edited or supplied by a connector.
LIMITS = {
    'course': 80, 'previous_codes': 200, 'module_title': 200, 'title': 150, 'date': 10, 'date_end': 10,
    'start': 5, 'end': 5, 'admission': 5, 'duration': 100, 'location': 200,
    'seat': 50, 'area': 100, 'entrance': 100, 'weight': 80, 'question_types': 2000,
    'scope': 6000, 'requirements': 4000, 'timing': 300, 'practice_target': 300, 'instructions': 6000, 'scoring': 3000,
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
    for key in ('date', 'date_end'):
        if result.get(key):
            try:
                if date.fromisoformat(result[key]).isoformat() != result[key]:
                    raise ValueError
            except ValueError:
                raise Problem('请使用有效的考试日期。') from None
    for key in ('start', 'end', 'admission'):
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
    if row.get('date_end') and (not row.get('date') or row['date_end'] < row['date']):
        raise Problem('请检查考试日期范围。')
    if row.get('start') and row.get('end') and row['end'] <= row['start']:
        raise Problem('结束时间应晚于开始时间。')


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


def merge_legacy(legacy, records):
    rows = {r['id']: r for r in legacy}
    for key, item in records.items():
        rows[key] = {**rows.get(key, {}), **item}
    return list(rows.values())


def resource_view(row):
    """Expose the same filters before download without affecting the sync diff."""
    if row.get('kind') != 'material' or not isinstance(row.get('title'), str):
        return row
    from material_metadata import school_material, school_sample
    fields = school_material(row['title'], section=row.get('section', ''))['fields']
    files = row.get('files', [])
    samples = [{'filename': name, 'evidence': evidence} for name in (files or [''])
               if (evidence := school_sample(row['title'], name))]
    return {**row, 'weeks': fields.get('weeks', []), 'class_type': fields['class_type'],
            'sessions': fields.get('sessions', []), 'sample_files': samples,
            **({'practice_source': 'sample'} if samples else {})}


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
        except (ValueError, KeyError, TypeError, AttributeError, UnicodeError):
            raise Problem('考试库无法读取，原文件已保留。', 409) from None
        legacy = calendar_exams(calendar)
        rows = merge_legacy(legacy, doc['exams'])
        etag = digest(digest(raw) + calendar['etag'])
        return doc, rows, etag, warning

    def view(self, today=None):
        from school_discovery import school_id
        doc, rows, etag, warning = self.read()
        resources = [resource_view(r) for r in doc['resources'].values()]
        # Link notices on read so old imports and later edits to the exam list
        # use the same matching rule without changing the stored school data.
        from exam_evidence import notice_target, notice_tips
        tips = {}
        for i, row in enumerate(resources):
            if row.get('kind') != 'notice':
                continue
            exam_id = notice_target(rows, row)
            highlights = row.get('teacher_tips')
            if highlights is None:
                highlights = notice_tips(row['title'], row['body'])
            resources[i] = {**row, 'exam_id': exam_id, 'teacher_tips': highlights}
            if exam_id and highlights:
                bucket = tips.setdefault(exam_id, {})
                for tip in highlights:
                    bucket.setdefault(tip['text'].casefold(), {**tip, 'notice_id': row['id'],
                        'title': row['title'], 'url': row['url'], 'updated': row.get('updated', '')})
        projections, revision, status = exam_progress.enrich(self.h, rows, resources)
        return {'exams': [{**r, 'teacher_tips': list(tips.get(r['id'], {}).values()),
                           'reminders': reminders(r, today or date.today()), 'progress': projections.get(r['id'])} for r in rows],
                'resources': resources, 'etag': etag, 'progress_tag': revision, 'warning': warning + status,
                'school': school_id(doc.get('school', '')), 'last_check': doc.get('last_check', ''),
                'school_report': doc.get('school_report'),
                'preferred_school': school_id(doc.get('preferred_school','')), 'school_name': doc.get('school_name',''),
                'check_partial': bool(doc.get('check_partial'))}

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
        self.h['write_json'](self.path, doc)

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
            if data.get('etag') != etag or type(window) is not int or reminders(row, date.today()) != [window]:
                raise Problem('本次提醒已变化，请重新核对。', 409)
            row.setdefault('checked', {})[str(window)] = row['date']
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
            validate(row)
            if 'date' in changed:
                row.pop('checked', None)
                row.pop('date_resolution', None)
            doc['exams'][row['id']] = row
            self.write(doc, etag)
            return {**self.view(), 'saved_id': row['id']}
