"""Seed old desktop data for migration, sample builds and compatibility tests only."""
from datetime import datetime
import json
import re
import exam_evidence
from calendar_store import course_identity
from exam_store import Exams, reminders, validate
from school_discovery import XJTLU, XJTLU_LEARNING_MALL
from school_sync import (ReadCoverage, _ebridge_rows, alias_index, bridge_extras, latest_notices,
                         parse_etd, parse_lm, protected, season, shape, signature)
from storage_core import Problem, digest, now


def fixture(app, path, data):
    if path not in ('/api/schools/preview', '/api/schools/merge'):
        raise ValueError(path)
    return sync(vars(app), data, commit=path.endswith('/merge'))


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


def plan(records, resources, snapshot):
    shape(snapshot, ('ebridge', 'lm', 'etd'))
    if not snapshot:
        raise Problem('没有读到学校资料。')
    bridge_read, lm_read, etd_read = ReadCoverage(), ReadCoverage(), ReadCoverage()
    table = bridge_read.payload(snapshot['ebridge'], ('headers', 'rows', 'partial', 'modules', 'enrollments', 'handbooks', 'assessment_calendar')) if 'ebridge' in snapshot else {}
    exams = _ebridge_rows(table, bridge_read) if 'ebridge' in snapshot else []
    course_ids = set()
    lm, covered = parse_lm(snapshot['lm'], lm_read, course_ids) if 'lm' in snapshot else ([], set())
    enrolled, enrollments, guides = bridge_extras(table, bridge_read)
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
                if not any(values.get(k) for k in ('date','timing')):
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
                new = {k:v for k,v in values.items() if (target['id'],k) not in guide_keys
                       and target.get('field_sources', {}).get(k) != '课程手册与通知（AI 解析）'}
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
            offer(target, fields, entry['title'], reference='\n'.join(fields.values()))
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
                    **({'enrollments': enrollments} if enrollments else {}),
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


def pending_originals(resources, changes, library):
    changed = {change['after']['id'] for change in changes if change['kind'] == 'material'}
    local = {}
    for item in library:
        source = item.get('school_source')
        if source and item['available']:
            local.setdefault(source['id'], set()).add(item['filename'].casefold())
    pending = []
    for key, row in resources.items():
        if row['kind'] != 'material' or key in changed or row.get('download_skipped'):
            continue
        present = local.get(key, set())
        if not present or any(name.casefold() not in present for name in row.get('files', [])):
            pending.append(key)
    return pending


def sync(host, data, *, commit=False):
    store = Exams(host)
    with host['LOCK']:
        doc, records, etag, _ = store.read()
        snapshot = data.get('snapshot')
        changes, verified, report = plan(records, doc['resources'], snapshot)
        revision = digest(json.dumps([etag, snapshot], sort_keys=True, separators=(',', ':')))
        if not commit:
            incoming_cal = (
                snapshot['ebridge']['assessment_calendar'].strip()[:32000]
                if isinstance(snapshot, dict) and isinstance(snapshot.get('ebridge'), dict)
                and isinstance(snapshot['ebridge'].get('assessment_calendar'), str)
                else ''
            )
            return {'changes': changes, 'etag': etag, 'revision': revision, 'verified': sorted(verified),
                    'calendar_updated': bool(incoming_cal and incoming_cal != doc.get('assessment_calendar', '')),
                    'school_report': report, 'pending_originals': pending_originals(
                        doc['resources'], changes, host['library_items']())}
        if data.get('etag') != etag or data.get('revision') != revision:
            raise Problem('考试或学校内容已更新，请重新预览。', 409)
        choices = data.get('selected')
        if not isinstance(choices, list) or not all(isinstance(k, str) for k in choices):
            raise Problem('请确认要合入的变更。')
        selected = set(choices)
        allowed = {c['id'] for c in changes if not c.get('locked')}
        allowed.update(c['alternative_id'] for c in changes if 'alternative_id' in c and not c.get('locked'))
        overrides = data.get('override_locked', [])
        if not isinstance(overrides, list) or not all(isinstance(k, str) for k in overrides):
            raise Problem('请确认要合入的变更。')
        locked_allowed = {c['id'] for c in changes if c.get('locked')}
        locked_allowed.update(c['alternative_id'] for c in changes if 'alternative_id' in c and c.get('locked'))
        override_set = set(overrides)
        if override_set - locked_allowed:
            raise Problem('不可合入未预览的内容。', 409)
        allowed |= override_set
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
                manual_set = set(protected(row))
                if change['id'] in override_set or change.get('alternative_id') in override_set:
                    manual_set.discard(change['field'])
                row['manual'] = sorted(manual_set)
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
            manual = protected(row)
            sources = row.get('field_sources') if isinstance(row.get('field_sources'), dict) else {}
            refs = row.get('references') if isinstance(row.get('references'), dict) else {}
            date_source = sources.get('date')
            if row.get('date') and 'date' not in manual and (
                date_source == 'e-Bridge' or (row.get('origin') == 'ebridge' and not date_source)
            ):
                if 'date_end' not in manual:
                    row.pop('date_end', None)
                    sources.pop('date_end', None)
                    refs.pop('date_end', None)
                if 'timing' not in manual and sources.get('timing') != 'e-Bridge':
                    row.pop('timing', None)
                    sources.pop('timing', None)
                    refs.pop('timing', None)
            validate(row)
        doc['school'] = XJTLU
        doc['last_check'] = now()
        if report.get('ebridge') and report['ebridge'].get('enrollments'):
            doc['enrollments'] = report['ebridge']['enrollments']
        if isinstance(snapshot.get('ebridge'), dict) and isinstance(snapshot['ebridge'].get('assessment_calendar'), str):
            cal = snapshot['ebridge']['assessment_calendar'].strip()[:32000]
            if cal:
                doc['assessment_calendar'] = cal
        doc['school_report'] = report
        doc['check_partial'] = (report['unmatched'] > 0 or any(
            report[k] is None or report[k].get('partial') for k in ('ebridge','lm','etd')))
        store.write(doc, etag)
        return {**store.view(), 'applied': len(selected)}
