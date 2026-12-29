"""Turn validated proposals into a replayable, version-checked desktop preview."""
from datetime import date
import re

from calendar_store import course_identity
from exam_arrangements import SLOT_LIMITS, take_schedule
from exam_identity import aliases, attempt, notice_ids, title_identity
from exam_store import Exams, reminders, validate
from school_analysis import TIMES
from school_sync import protected, season, signature
from storage_core import Problem, now

SCHEDULE = (*TIMES, 'date_end')


def installment(key):
    """Keep explicitly numbered occurrences separate, even if titles repeat."""
    value = re.search(r'(?:^|[-_])(\d+)(?:[-_]resit)?$', key)
    return int(value[1]) if value else None


def match(rows, course, term, proposal, used):
    fields = proposal['fields']
    dates = [t['values']['date'] for part in proposal.get('arrangements', [proposal])
             for t in part['times'] if t['values'].get('date')]
    def eligible(row):
        if row['id'] in used or course_identity(row['course']) != course_identity(course):
            return False
        if row.get('school_term') and term and row['school_term'] != term:
            return False
        if row.get('date') and dates and not row.get('school_term'):
            if all(season(day) != season(row['date']) for day in dates):
                return False
        return attempt(row) == fields['attempt']
    candidates = [r for r in rows if eligible(r)]
    same = [r for r in candidates if r.get('assessment_key') == proposal['key']]
    if not same:
        ordinal = installment(proposal['key'])
        same = [r for r in candidates if title_identity(r['title']) == title_identity(fields['title'])
                and (ordinal is None or installment(r.get('assessment_key', '')) in (None, ordinal))]
    if len(same) > 1:
        same = [r for r in same if r.get('date') in dates]
    return same[0] if len(same) == 1 else None


def describe(values):
    return ' '.join(filter(None, [values.get('date'), values.get('due_time'),
        '–'.join(filter(None, (values.get('start'), values.get('end')))),
        '入场 ' + values['admission'] if values.get('admission') else '']))


def schedule_options(proposal):
    # Merge complementary evidence only when every source agrees. On conflict,
    # offer complete lines, never a date from A paired with the start from B.
    candidates = proposal['times']
    conflicting = {k for k in TIMES if len({t['values'][k] for t in candidates if t['values'].get(k)}) > 1}
    if not conflicting:
        values, refs = {}, {}
        for t in candidates:
            values.update(t['values'])
            refs.update({k: {a: b for a, b in t.items() if a != 'values'} for k in t['values']})
        return values, refs, []
    options = []
    for t in candidates:
        values = dict(t['values'])
        if not conflicting.intersection(values):
            continue
        if 'date' not in values:
            dates = {item['values']['date'] for item in candidates if item['values'].get('date')}
            if len(dates) == 1:
                values['date'] = next(iter(dates))
            elif len(dates) > 1:
                continue
        if any(o['values'] == values for o in options):
            continue
        refs = {k: {a: b for a, b in next(item for item in [t, *candidates] if item['values'].get(k) == v).items()
                    if a != 'values'} for k, v in values.items()}
        options.append({'values': values, 'references': refs, 'source': t['source'],
                        'evidence': t['evidence'], 'value': describe(values)})
    return {}, {}, options


def revised_schedule(row, values, references):
    """Present a changed slot together. Do not attach yesterday's end or
    admission time to a newly announced start, even if the change is deferred."""
    if not row or not values:
        return None
    changed = {k for k, v in values.items() if row.get(k) and row[k] != v}
    if not changed and not (values.get('date') and row.get('date_end')):
        return None
    proposed = dict(values)
    # A time-only correction on a known date is allowed. Preserve an unchanged
    # start if the only correction is to the end or admission time.
    if 'date' not in changed:
        if row.get('date'):
            proposed.setdefault('date', row['date'])
        if 'start' not in changed:
            for key in TIMES:
                if row.get(key):
                    proposed.setdefault(key, row[key])
    refs = {k: references.get(k) or row.get('references', {}).get(k) or
            {'source': row.get('field_sources', {}).get(k, '已保存')} for k in proposed}
    sources = list(dict.fromkeys(r['source'] for r in references.values()))
    evidence = list(dict.fromkeys(r['evidence'] for r in references.values()))
    return {'values': proposed, 'references': refs, 'source': '、'.join(sources),
            'evidence': '\n'.join(evidence), 'value': describe(proposed)}


def calendar_options(original, fields, refs, times, time_refs, options):
    """A format change and its new clock must be accepted or deferred together."""
    if not original:
        return options, SCHEDULE
    old = original.get('time_type')
    if not old:
        old = 'deadline' if original.get('due_time') else 'fixed' if original.get('start') or original.get('end') else ''
    new = fields['time_type']
    if new == 'unknown' and old in ('deadline', 'fixed'):
        fields.pop('time_type')
    switching = new in ('fixed', 'deadline') and old in ('fixed', 'deadline') and old != new
    if switching:
        if not options:
            primary = time_refs.get('date') or refs['time_type']
            options = [{'values': dict(times), 'references': dict(time_refs),
                        'source': primary['source'], 'evidence': primary['evidence']}]
    else:
        revision = revised_schedule(original, times, time_refs)
        if revision:
            options = [revision]
    grouped = list(SCHEDULE)
    if switching:
        grouped.extend(['time_type', 'release_date', 'release_time', 'release_note', 'period_days'])
    elif options and new == 'deadline':
        grouped.extend(k for k in ('release_date', 'release_time', 'release_note', 'period_days') if k in fields)
    for key in grouped[len(SCHEDULE):]:
        if key in fields:
            value = fields.pop(key)
            for option in options:
                option['values'][key] = value
                option['references'][key] = refs[key]
    if switching:
        for option in options:
            label = '截止提交' if new == 'deadline' else '固定时段'
            option['value'] = label + ' · ' + (describe(option['values']) or '时间待定')
    return options, grouped


def _assign(row, key, value, reference):
    row[key] = value
    if value:
        row.setdefault('field_sources', {})[key] = reference['source']
        row.setdefault('references', {})[key] = reference
    else:
        row.get('field_sources', {}).pop(key, None)
        row.get('references', {}).pop(key, None)
    if key == 'date':
        row.pop('checked', None)


def _resolve(entry, original, props, fields, ref):
    """Each step has its own alternatives. A report and a presentation never compete."""
    times, time_refs, options = schedule_options(entry)
    schedule = []
    exam_id = props['exam_id']
    options, grouped = calendar_options(original, fields, ref, times, time_refs, options)
    if options:
        resolution = signature(options)
        if not original or original.get('school_resolution') != resolution:
            for option in options:
                option['id'] = signature([exam_id, props.get('slot_key'), option])[:32]
            schedule.append({**props, 'kind': 'schedule', 'field': 'date',
                'before': describe(original or {}), 'options': options, 'resolution': resolution,
                'source': '时间冲突', 'schedule_fields': list(grouped),
                'locked': bool(original and protected(original).intersection(grouped))})
    elif times:
        fields.update(times)
        ref.update(time_refs)
        if times.get('date') and original and original.get('date_end'):
            fields['date_end'] = ''
            ref['date_end'] = ref['date']
    return schedule


def _field_changes(props, original, fields, refs):
    for k, value in fields.items():
        before = original.get(k, '')
        if before == value:
            continue
        if k == 'title' and title_identity(before) == title_identity(value):
            continue
        yield {**props, 'kind': 'field', 'field': k, 'after': value, 'before': before,
               'locked': k in protected(original), **refs[k]}


def align_slots(stored, proposed):
    """Match by stable key or unique label. Never match just by array position."""
    remaining = {slot['key']: slot for slot in stored}
    matches = {}
    keys = {part['key'] for part in proposed}
    for step in proposed:
        key, label = step['key'], step['fields']['label']
        old = remaining.pop(key, None)
        if not old:
            same = [s for s in remaining.values() if s['label'] == label and s['key'] not in keys]
            if len(same) == 1 and sum(p['fields']['label'] == label for p in proposed) == 1:
                old = remaining.pop(same[0]['key'])
        if old:
            matches[key] = old
    return matches, list(remaining.values())


def _arrangement_changes(entry, original, props, warnings):
    stored = (original or {}).get('arrangements', [])
    updates, added, order = [], [], []
    proposed = entry['arrangements']
    matches, remaining = align_slots(stored, proposed)
    for step in proposed:
        values, refs = dict(step['fields']), dict(step['references'])
        label = values['label']
        old = matches.get(step['key'])
        key = old['key'] if old else step['key']
        order.append(key)
        detail = {**props, 'slot_key': key, 'title': props['title'] + ' · ' + label}
        schedules = _resolve(step, old, detail, values, refs)
        if old:
            updates.extend(_field_changes(detail, old, values, refs))
        else:
            slot = {'key': key, 'manual': []}
            for k, v in values.items():
                _assign(slot, k, v, refs[k])
            added.append(slot)
        updates.extend(schedules)
    if remaining:
        warnings.append(props['course'] + ' · ' + props['title'] + ' 保留未读到的安排：' +
                        '、'.join(s['label'] for s in remaining))
    if original and added:
        # An older, single appointment has no safe automatic mapping to a step.
        # Present the complete replacement and require an explicit override.
        prior = {k: original[k] for k in SLOT_LIMITS if original.get(k)}
        locked = not stored and bool(prior or protected(original).intersection(SLOT_LIMITS))
        updates.insert(0, {**props, 'kind': 'arrangements', 'after': added, 'order': order,
                           'before': [prior] if prior else [], 'locked': locked,
                           **entry['references']['title']})
    return added, updates


def _insert_slots(task, change):
    # Insert a late-discovered draft before the report. Keep the relative
    # order and all metadata of previously stored and manual appointments.
    existing = task.get('arrangements', [])
    if not existing:
        take_schedule(task)
    new = {s['key']: s for s in change['after']}
    before, pending = {}, []
    for key in change['order']:
        if key in new:
            pending.append(new[key])
        else:
            before[key], pending = pending, []
    merged = []
    for slot in existing:
        merged.extend(before.get(slot['key'], []))
        merged.append(slot)
    task['arrangements'] = merged + pending


def preview(doc, records):
    changes, bindings, warnings = [], {}, []
    used = set()
    redirect = aliases(records)
    stage = doc['school_stage']
    for course, info in stage['courses'].items():
        cached = doc.get('school_analysis', {}).get(course, {})
        if cached.get('fingerprint') != info['fingerprint']:
            if course in doc.get('school_report', {}).get('awaiting_ai', []):
                warnings.append(course + ' · AI 核对未完成，保留原有安排，下次重查')
            continue
        warnings.extend(course + ' · ' + w for w in cached.get('warnings', []))
        key_map = {}
        identities = set()
        for entry in cached['assessments']:
            fields = dict(entry['fields'])
            ref = dict(entry['references'])
            ident = (title_identity(fields['title']), fields['attempt'], installment(entry['key']))
            if ident in identities:
                warnings.append(course + ' · ' + fields['title'] + ' 重复或缺少序号，待核对')
                continue
            identities.add(ident)
            original = match(records, course, info['term'], entry, used)
            exam_id = original['id'] if original else 'school-' + signature([course, info['term'], entry['key'], fields['attempt']])[:24]
            if exam_id in used or not original and (exam_id in redirect or any(e['id'] == exam_id for e in records)):
                warnings.append(course + ' · ' + fields['title'] + ' 场次不唯一，待核对')
                continue
            used.add(exam_id)
            key_map[entry['key']] = exam_id
            props = {'course': course, 'title': fields['title'], 'exam_id': exam_id}
            binding = {'school_term': info['term'], 'assessment_key': entry['key']}
            bindings[exam_id] = binding
            additions, changes_for_task = [], []
            if entry.get('arrangements'):
                additions, changes_for_task = _arrangement_changes(entry, original, props, warnings)
            elif original and original.get('arrangements'):
                # Partial re-reads should not flatten a task or select a step by position.
                warnings.append(course + ' · ' + fields['title'] + ' 未指明具体步骤，保留已存的各次安排')
                fields = {k: v for k, v in fields.items() if k not in SLOT_LIMITS}
            else:
                changes_for_task = _resolve(entry, original, props, fields, ref)
            if not original:
                row = {'id': exam_id, 'course': course, 'origin': 'school', **binding, 'manual': []}
                if additions:
                    row['arrangements'] = additions
                for key, value in fields.items():
                    _assign(row, key, value, ref[key])
                try:
                    validate(row)
                except Problem as exc:
                    warnings.append(course + ' · ' + str(exc))
                    key_map.pop(entry['key'], None)
                    continue
                changes.append({**props, 'kind': 'exam', 'after': row, **ref['title']})
            else:
                changes.extend(_field_changes(props, original, fields, ref))
            changes.extend(changes_for_task)
        for source_id, notice in cached['notices'].items():
            source = doc['resources'].get(source_id)
            if not source:
                continue
            targets = [key_map[k] for k in notice['targets'] if k in key_map]
            previous = source.get('previous') or source
            removing = notice['status'] == 'unrelated' and bool(previous.get('exam_ids'))
            if not targets and not removing:
                continue
            after = {'id': source_id, 'exam_ids': targets, 'zh': notice['zh'], 'status': notice['status']}
            if notice_ids(source, redirect) == targets and source.get('zh') == notice['zh'] and source.get('review_status') == 'related':
                continue
            changes.append({'kind': 'notice', 'course': course, 'title': source['title'],
                            'after': after, 'evidence': source['body'], 'source': 'Learning Mall',
                            'targets': [p['fields']['title'] for p in cached['assessments'] if p['key'] in notice['targets']]})
    for change in changes:
        change['id'] = signature(change)[:32]
    return changes, bindings, warnings


def proposals(doc, records):
    """Only actionable, unsettled differences are calendar updates."""
    from school_review import organize
    stage = doc['school_stage']
    changes, bindings, warnings = preview(doc, records)
    changes, record, finals = organize(doc, records, changes, bindings)
    settled = set(stage.get('settled', []))
    changes = [] if stage.get('confirmed') else [c for c in changes if c['id'] not in settled]
    return changes, bindings, warnings, record, finals


def review(app, data, commit=False):
    from school_review import report_view
    from school_etd import retry_codes
    store = Exams(vars(app))
    with app.LOCK:
        doc, records, etag, _ = store.read()
        stage = doc.get('school_stage', {})
        if (not stage or stage.get('cancelled') or stage['id'] != data.get('stage') or data.get('etag') != etag
                or (commit and stage.get('confirmed'))):
            raise Problem('本机考试或学校资料已更新，请重新核对。', 409)
        changes, bindings, warnings, record, finals = proposals(doc, records)
        revision = signature([etag, changes])
        if not commit:
            uncertain = []
            for course, info in stage['courses'].items():
                result = doc.get('school_analysis', {}).get(course, {})
                if result.get('fingerprint') != info['fingerprint']:
                    continue
                for ident, notice in result['notices'].items():
                    if notice['status'] == 'uncertain':
                        source = doc['resources'][ident]
                        uncertain.append({k: source.get(k, '') for k in ('id', 'course', 'title', 'updated', 'body')})
            return {'changes': changes, 'etag': etag, 'revision': revision, 'stage': stage['id'],
                    'uncertain': uncertain, 'record': record, 'finals': finals,
                    'confirmed': bool(stage.get('confirmed')), 'etd_retry': retry_codes(doc, records),
                    'school_report': report_view(doc), 'warnings': warnings}
        if data.get('revision') != revision:
            raise Problem('请重新打开核对结果。', 409)
        def selection(name):
            values = data.get(name, [])
            if not isinstance(values, list) or not all(isinstance(k, str) for k in values):
                raise Problem('请确认要合入的变更。')
            return set(values)
        selected, overrides = selection('selected'), selection('override_locked')
        postponed = selection('postponed')
        allowed = {k: c for c in changes for k in ([o['id'] for o in c['options']] if c.get('options') else [c['id']])}
        if selected - allowed.keys() or overrides != {k for k in selected if allowed[k].get('locked')}:
            raise Problem('不可合入未核对的内容或覆盖手动修改。', 409)
        if postponed - {c['id'] for c in changes} or postponed.intersection(allowed[k]['id'] for k in selected):
            raise Problem('请重新核对暂缓的安排。', 409)
        index = {r['id']: r for r in records}
        deferred = set()
        for c in changes:
            key = c.get('exam_id')
            options = [o for o in c.get('options', []) if o['id'] in selected]
            if len(options) > 1:
                raise Problem('同一场考核只能选一个时间。')
            if not options and c['id'] not in selected:
                if key and (not c.get('locked') or c['id'] in postponed):
                    deferred.add(key)
                continue
            if c['kind'] == 'notice':
                notice = c['after']
                targets = [k for k in notice['exam_ids'] if k in index]
                if targets or notice['status'] == 'unrelated':
                    source = doc['resources'][notice['id']]
                    source.update(exam_ids=targets, zh=notice['zh'], review_status=notice['status'])
                    source.pop('previous', None)
                continue
            if c['kind'] == 'exam':
                index[key] = doc['exams'][key] = c['after']
                continue
            if key not in index:
                raise Problem('请先勾选对应的考核。')
            task = index[key]
            if c['kind'] == 'arrangements':
                _insert_slots(task, c)
                doc['exams'][key] = task
                continue
            row = task
            if c.get('slot_key'):
                row = next((step for step in task.get('arrangements', []) if step['key'] == c['slot_key']), None)
                if row is None:
                    raise Problem('请先勾选该任务的新安排。')
            manual = protected(row)
            if options:
                option = options[0]
                for k in c['schedule_fields']:
                    value = option['values'].get(k, '')
                    if value == row.get(k, ''):
                        continue
                    _assign(row, k, value, option['references'].get(k))
                    manual.discard(k)
                row['school_resolution'] = c['resolution']
            else:
                field = c['field']
                # A new component name and its total percentage are one
                # decision. They never modify the individual task weight.
                fields = [c['component_change'], c] if 'component_change' in c else [c]
                for part in fields:
                    ref = {k: part[k] for k in ('source', 'source_id', 'url', 'evidence', 'basis', 'amendment') if k in part}
                    _assign(row, part['field'], part['after'], ref)
                manual.discard(field)
                if field in SCHEDULE:
                    row.pop('school_resolution', None)
            row['manual'] = sorted(manual)
            doc['exams'][key] = task
        # A failed paper download, an unrelated course or an expired ETD
        # session says nothing about this course's assessment verification.
        report = doc['school_report']
        problems = [*report.get('issues', []), *warnings]
        verified = {r['course'] for r in report.get('courses', [])
                    if (r.get('ready') or r.get('analyzed')) and not r.get('warnings')
                    and r['course'] not in report.get('awaiting_ai', [])
                    and not any(s.startswith(r['course'] + ' · ') for s in problems)}
        for key in bindings.keys() & doc['exams'].keys():
            row = doc['exams'][key]
            validate(index[key])
            # A generic project name from a handbook must not erase the
            # occurrence number already assigned by the assessment calendar.
            binding = bindings[key]
            if (installment(row.get('assessment_key', '')) is not None
                    and installment(binding['assessment_key']) is None):
                binding = {'school_term': binding['school_term']}
            row.update(binding)
            if key not in deferred and row['course'] in verified:
                for slot in row.get('arrangements', [row]):
                    for window in reminders(slot, date.today()):
                        slot.setdefault('checked', {})[str(window)] = slot['date']
        doc['last_check'] = now()
        stage['confirmed'] = not postponed
        # A retry against these originals must not re-select declined items.
        stage['settled'] = sorted(set(stage.get('settled', [])) | {c['id'] for c in changes if c['id'] not in postponed})
        stage['id'] = signature([stage['id'], revision, sorted(selected)])[:24]
        store.write(doc, etag)
        return {**store.view(), 'applied': len(selected)}

