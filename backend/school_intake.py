"""Desktop school sync: confirm course ownership, archive raw inputs, then analyze per course."""
import re
from collections import defaultdict

import school_analysis
import school_etd
import school_papers
from calendar_store import course_identity
from exam_identity import aliases, notice_ids
from exam_store import Exams
from school_discovery import XJTLU
from school_sync import (ReadCoverage, bridge_extras, code, number,
                         parse_ebridge, parse_lm, shape, signature, text)
from storage_core import Problem, now, uid


def require_ai(app):
    if not app.active_ai('evidence')['connected']:
        raise Problem('请先在 AI 设置中连接一个 AI 服务，再同步学校资料。', 409)


def _term(value):
    value = value.upper().replace('_', ' ')
    sem = re.search(r'(?:SEMESTER|SEM|TERM|S)[ -]*([123])\b', value)
    year = re.search(r'(?<!\d)(?:20)?(\d\d)(?:[/ -](?:20)?)?(\d\d)(?!\d)', value)
    ay = year[1] + year[2] if year and int(year[2]) == int(year[1]) + 1 else ''
    return ay, sem[1] if sem else ''


def _same_term(a, b):
    return all(not x or not y or x == y for x, y in zip(_term(a), _term(b)))


def _terms_for(terms, course):
    return list(dict.fromkeys(r.get('term') or ' '.join(filter(None, (r.get('year'), r.get('semester'))))
                              for r in terms if r['course'] == course))


def _selected_term(terms, course, short):
    labels = [s for s in _terms_for(terms, course) if _same_term(s, short)]
    year, sem = _term(short)
    label = labels[0] if len(labels) == 1 else ''
    ay, period = _term(label)
    if (year or ay) and (sem or period):
        return f'{year or ay}-S{sem or period}'
    return label or ('Semester ' + sem if sem else year)


def _course_table(table, coverage):
    headers, rows = [], []
    with coverage.item():
        headers = [text(h, 250) for h in coverage.rows(table.get('headers', []), 60)]
    for raw in coverage.rows(table.get('rows', [])):
        with coverage.item():
            if not isinstance(raw, list) or len(raw) != len(headers) or not headers:
                raise Problem('缺少表头或列。')
            rows.append([text(v, 600) for v in raw])
    return {'headers': headers, 'rows': rows}


def _module_index(headers):
    return next((i for i, h in enumerate(headers) if re.sub(r'\s+', '', h.lower()) in
                 ('modulecode', 'coursecode', 'module', '课程代码')), 0)


def _for_course(table, course):
    index = _module_index(table['headers'])
    for row in table['rows']:
        try:
            if code(row[index]) == course:
                yield row
        except Problem:
            continue


def candidates(snapshot):
    shape(snapshot, ('ebridge', 'lm', 'etd'))
    bridge = snapshot.get('ebridge', {})
    lm = snapshot.get('lm', {})
    if not isinstance(bridge, dict) or not isinstance(lm, dict):
        raise Problem('未读到学校资料。')
    coverage = ReadCoverage()
    table = _course_table(bridge, coverage)
    enrolled, terms, guides = bridge_extras(bridge, coverage)
    current = set()
    for value in coverage.rows(bridge.get('modules', []), 100):
        with coverage.item():
            current.add(code(value))
    for row in table['rows']:
        with coverage.item():
            current.add(code(row[_module_index(table['headers'])]))
    active = {r.get('semester') for r in terms if r['course'] in current and r.get('semester')}
    if len(active) == 1:
        current.update(r['course'] for r in terms if r.get('semester') in active)
    if not current:
        current = enrolled
    current.update(g['course'] for g in guides)
    # 'modules' also contains codes discovered in a timetable. Only rows
    # actually read from Program and Module authorize automatic matches.
    roster = {e['course'] for e in terms}
    available, by_course = [], defaultdict(list)
    for row in coverage.rows(lm.get('courses', []), 100):
        with coverage.item():
            if not isinstance(row, dict):
                raise Problem('课程结构错误。')
            label = text(row.get('shortname'))
            item = {'id': number(row.get('id')), 'name': label, 'code': code(label, shortname=True)}
            # Learning Mall also lists optional reading and open communities.
            # They are not enrollment decisions. Keep the explicit picker when
            # the roster is unavailable or e-Bridge itself supplies evidence.
            if roster and item['code'] not in roster and item['code'] not in current:
                continue
            available.append(item)
            by_course[item['code']].append(item)
    matched, choices = {}, []
    for course in sorted(current | by_course.keys()):
        labels = _terms_for(terms, course)
        found = [r for r in by_course[course] if not labels or any(_same_term(t, r['name']) for t in labels)]
        ambiguous = len(found) == 1 and len({_term(t) for t in labels if _same_term(t, found[0]['name'])}) > 1
        if course in roster and course in current and len(found) == 1 and not ambiguous:
            matched[course] = found[0]['id']
            continue
        reason = ('未读到选课名单' if not roster else '未在本学期名单中' if course not in roster or course not in current
                  else '有多个同名课程' if len(found) > 1 else '选课学期不明确' if ambiguous
                  else '学期不一致' if by_course[course] else '未匹配到课程目录')
        choices.append({'course': course, 'term': ' / '.join(labels), 'reason': reason,
                        'candidates': by_course[course], 'bridge': course in current})
    return {'matched': matched, 'choices': choices, 'available': available, 'rejected': coverage.rejected,
            'previous_codes': {g['course']: g['previous_codes'] for g in guides if g.get('previous_codes')}}


def selected_snapshot(snapshot, choices):
    result = candidates(snapshot)
    if not isinstance(choices, dict):
        raise Problem('请先核对本学期课程。')
    selected, pending = dict(result['matched']), []
    ids = {r['id'] for r in result['available']}
    for item in result['choices']:
        course = item['course']
        pick = choices.get(course)
        if not pick:
            pending.append(course)
        elif (pick == 'bridge' and item['bridge']) or (isinstance(pick, str) and pick in ids and pick not in selected.values()):
            selected[course] = pick
        else:
            raise Problem('请检查课程归属，同一目录只能关联一门课。')
    if not selected:
        raise Problem('还没有可同步的课程，请核对选课或重新登录。')
    rows = []
    for row in snapshot.get('lm', {}).get('courses', []):
        if not isinstance(row, dict):
            continue
        course = next((c for c, i in selected.items() if i == str(row.get('id'))), None)
        if course:
            short = row['shortname']
            if code(short, shortname=True) != course:
                short = course + ' · ' + short[:175]
            rows.append({**row, 'shortname': short})
    return selected, pending, rows, result['rejected']


def _calendar(bridge, coverage):
    raw = bridge.get('assessment_table')
    if raw is not None:
        if isinstance(raw, dict):
            return _course_table(raw, coverage)
        coverage.reject()
    content = ''
    with coverage.item():
        content = text(bridge.get('assessment_calendar', ''), 400000)
    lines = [[v.strip() for v in line.split('|')] for line in content.splitlines() if '|' in line]
    if lines:
        return {'headers': lines[0], 'rows': lines[1:]}
    return {'headers': [], 'rows': [], 'body': content}


def _calendar_text(table, course):
    headers = table['headers']
    if not headers:
        return table.get('body', '')
    module_cols = {i: re.search(r'\b([A-Z]{2,8}\s*\d{2,4}(?:TC|[A-Z])?)\b', h.upper()) for i, h in enumerate(headers)}
    indexes = [i for i, m in module_cols.items() if not m or m[1].replace(' ', '') == course]
    if any(module_cols.values()) and not any(module_cols[i] for i in indexes):
        return ''
    rows = table['rows']
    if any(re.fullmatch(r'(?:module|course)\s*code|课程代码', h, re.I) for h in headers):
        rows = list(_for_course(table, course))
    if not rows:
        return ''
    return '\n'.join(' | '.join(r[i] if i < len(r) else '' for i in indexes) for r in [headers, *rows])


def sources_for(doc, course):
    stage = doc['school_stage']
    source_ids = stage['courses'][course]['ids']
    rows = [doc['resources'][key] for key in source_ids]
    def take(r):
        return {k: r[k] for k in ('id', 'kind', 'title', 'url', 'body', 'updated') if k in r}
    sources = [take(r) for r in rows if r['kind'] == 'handbook' and r.get('body')]
    calendar = _calendar_text(stage['calendar'], course)
    if calendar:
        sources.append({'id': 'C', 'kind': 'calendar', 'title': 'e-Bridge · Programme Assessment Calendar',
                        'url': 'https://ebridge.xjtlu.edu.cn/', 'body': calendar})
    table = stage['timetable']
    originals = [t['headers'] + ['\n'] + row for t in stage.get('original_tables', []) for row in _for_course(t, course)]
    for i, row in enumerate(_for_course(table, course)):
        official = parse_ebridge({'headers': table['headers'], 'rows': [row]})
        body = ' | '.join(table['headers']) + '\n' + ' | '.join(row)
        if i < len(originals):
            body = ' | '.join(originals[i]).replace(' | \n | ', '\n')
        sources.append({'id': 'T' + str(i + 1), 'kind': 'timetable', 'title': 'e-Bridge · Examination Timetable',
                        'official': official[0] if official else {},
                        'url': 'https://ebridge.xjtlu.edu.cn/', 'body': body})
    sources.extend(take(r) for r in rows if r['kind'] == 'notice')
    return sources


def _keep_history(entry, before):
    if not before:
        return
    if entry['kind'] == 'notice':
        if before.get('previous'):
            entry['previous'] = before['previous']
        if all(before.get(k) == entry.get(k) for k in ('body', 'title', 'updated')):
            for k in ('review_status', 'zh', 'exam_ids'):
                if k in before:
                    entry[k] = before[k]
        elif before.get('review_status') == 'related' and before.get('exam_ids'):
            entry['previous'] = {k: before[k] for k in ('title', 'body', 'updated', 'zh', 'exam_ids') if k in before}
    if entry['kind'] in ('material', 'paper'):
        for k in ('download', 'download_reason', 'saved_files', 'download_version', 'file_versions',
                  'paper_ai', 'paper_manual', 'semester', 'paper_type'):
            if k in before:
                entry[k] = before[k]


def _analysis_status(doc):
    """Even a cancelled run must not mark an unprocessed course as checked."""
    report = doc['school_report']
    report['awaiting_ai'] = [r['course'] for r in report['courses']
                             if r['has_sources'] and not (r['ready'] or r.get('analyzed'))]
    from school_review import incomplete, report_view
    doc['check_partial'] = incomplete(report_view(doc))


def stage(app, data):
    from school_sync import download_queue
    require_ai(app)
    raw = data.get('snapshot')
    selected, pending, lm_rows, rejected = selected_snapshot(raw, data.get('choices', {}))
    bridge_read, lm_read, etd_read = ReadCoverage(), ReadCoverage(), ReadCoverage()
    bridge = raw.get('ebridge', {})
    bridge_read.partial = not bridge or bool(bridge.get('partial'))
    bridge_courses, terms, guides = bridge_extras(bridge, bridge_read)
    bridge_courses.update(row['course'] for row in guides)
    table = _course_table(bridge, bridge_read)
    calendar = _calendar(bridge, bridge_read)
    lm, complete = parse_lm({'courses': lm_rows, 'partial': raw.get('lm', {}).get('partial', False)}, lm_read, original_tree=True)
    guides = [r for r in guides if r['course'] in selected]
    online = {r['course'] for r in guides}
    # parse_lm already checked both the LMS activity label and the actual
    # filename. A Module Handbook activity may simply link to "Guide.pdf".
    lm = [r for r in lm if r['kind'] != 'handbook' or r['course'] not in online]
    store = Exams(vars(app))
    with app.LOCK:
        doc, records, etag, _ = store.read()
        if data.get('etag') != etag:
            raise Problem('考试信息已更新，请重新同步。', 409)
        etd_guides = [
            *[r for r in doc['resources'].values() if r['kind'] == 'handbook' and r['course'] in selected],
            *guides, *[r for r in lm if r['kind'] == 'handbook']]
        etd = school_etd.collect(doc, records, selected, etd_guides, raw['etd'], etd_read) if raw.get('etd') else []
        doc.pop('etd_run', None)
        entries = {}
        for r in [*guides, *lm, *etd]:
            if r['course'] and r['course'] not in selected:
                continue
            if r['kind'] == 'notice':
                r['review_status'] = 'pending'
            _keep_history(r, doc['resources'].get(r['id']))
            entries[r['id']] = r
        doc['resources'].update(entries)
        if terms:
            doc['enrollments'] = terms
        session = {'id': uid(), 'courses': {}, 'pending': pending, 'calendar': calendar, 'timetable': table}
        session['bridge_courses'] = sorted(bridge_courses.intersection(pending))
        session['paper_ids'] = [k for k, r in entries.items() if r['kind'] == 'paper']
        session['original_tables'] = [_course_table(t, bridge_read)
            for t in bridge_read.rows(bridge.get('original_tables', []), 40) if isinstance(t, dict)]
        doc['school_stage'] = session
        cache = doc.setdefault('school_analysis', {})
        tasks, issues = [], []
        for course, lm_id in selected.items():
            short = next((r['shortname'] for r in lm_rows if str(r['id']) == lm_id), '')
            term = _selected_term(terms, course, short)
            ids = [r['id'] for r in entries.values() if r['course'] == course and r['kind'] in ('handbook', 'notice')]
            materials = [r for r in lm if r['course']==course and r['kind'] in ('material', 'quiz')]
            info = {'ids': ids, 'term': term, 'lm': lm_id, 'directory_ids': [r['id'] for r in materials],
                    'complete': course in complete and not raw.get('lm', {}).get('partial')}
            session['courses'][course] = info
            sources = sources_for(doc, course)
            info['fingerprint'] = signature([school_analysis.VERSION, term, sources])
            cached = cache.get(course, {})
            ready = info['fingerprint'] == cached.get('fingerprint') and not cached.get('warnings')
            tree = school_papers.current_tree(app, doc, materials, course)
            classify = school_papers.pending(doc, course, tree)
            has_handbook = any(r['kind'] == 'handbook' for r in sources)
            if not has_handbook:
                issues.append(course + ' · 未读到课程手册')
            if lm_id == 'bridge' or course not in complete:
                issues.append(course + ' · 课程目录或公告未读全')
            tasks.append({'course': course, 'term': term, 'ready': (ready or not sources) and not classify,
                          'has_sources': bool(sources) or classify, 'classify': classify,
                          'timetable': any(r['kind'] == 'timetable' for r in sources),
                          'calendar': any(r['kind'] == 'calendar' for r in sources), 'handbook': has_handbook})
        report = {
            'ebridge': {'exams': len(table['rows']), 'modules': len(selected), 'handbook': len(guides),
                        'enrollments': terms, 'partial': bridge_read.partial, **bridge_read.report()},
            'lm': {'courses': len(lm_rows), 'partial': lm_read.partial or not raw.get('lm'), **lm_read.report(),
                   **{k: sum(r['kind'] == k for r in lm) for k in ('material', 'notice', 'handbook', 'quiz')}},
            'etd': {'papers': sum(r['kind'] == 'paper' for r in entries.values()),
                    'partial': etd_read.partial or not raw.get('etd'), **etd_read.report()},
            'unmatched': len(pending), 'pending': pending, 'courses': tasks, 'issues': issues}
        if rejected:
            issues.append(f'{rejected} 条课程记录无法识别')
        doc.update(school=XJTLU, school_report=report, last_check=now())
        _analysis_status(doc)
        queue = download_queue(app, entries)
        store.write(doc, etag)
        return {'stage': session['id'], 'etag': store.read()[2], 'courses': tasks, 'pending': pending,
                'downloads': queue, 'school_report': report}


def cancel(app, data):
    """Invalidate only this unfinished run. Keep original files already saved."""
    store = Exams(vars(app))
    with app.LOCK:
        doc, _, etag, _ = store.read()
        stage = doc.get('school_stage', {})
        if not stage or data.get('stage') != stage['id'] or stage.get('cancelled'):
            return {'cancelled': False}
        if data.get('retry') is True:
            # Invalidate the in-flight retry, never the previous review.
            stage.update(id=uid())
            store.write(doc, etag)
            return {'cancelled': True}
        if stage.get('confirmed'):
            return {'cancelled': False}
        stage.update(id=uid(), cancelled=True)
        doc['check_partial'] = True
        doc['school_report']['cancelled'] = True
        store.write(doc, etag)
        return {'cancelled': True}


def analyze_course(app, data):
    require_ai(app)
    course = code(data.get('course'))
    store = Exams(vars(app))
    with app.LOCK:
        doc, _, etag, _ = store.read()
        stage = doc.get('school_stage', {})
        info = stage.get('courses', {}).get(course)
        retry = data.get('retry') is True
        if (not info or data.get('stage') != stage['id'] or data.get('etag') != etag or stage.get('cancelled')
                or (stage.get('confirmed') and not retry)
                or (retry and course not in doc['school_report']['awaiting_ai'])):
            raise Problem('学校资料或考试已变化，请重新同步。', 409)
        sources = sources_for(doc, course)
        cached = doc['school_analysis'].get(course, {})
        materials = [doc['resources'][key] for key in info.get('directory_ids', [])]
        tree = school_papers.current_tree(app, doc, materials, course)
        classify = school_papers.pending(doc, course, tree)
    assess = sources and (cached.get('fingerprint') != info['fingerprint'] or cached.get('warnings'))
    if not assess and not classify:
        return {'etag': etag, 'reused': True, 'warnings': []}
    def still_active():
        with app.LOCK:
            if store.read()[2] != etag:
                raise Problem('本次同步已取消或资料已更新，停止继续分析。', 409)
    checked, tags, warnings = None, None, []
    if assess:
        try:
            checked = school_analysis.analyze(app, course, sources, still_active, tree if classify else None)
        except Problem as exc:
            if exc.status == 409 or not classify or not isinstance(tree.get('reply'), list):
                raise
            # A valid directory result can stand even when the assessment
            # portion failed validation. Leave the previous calendar intact.
            warnings.append('考核核对未完成，' + str(exc))
    if classify:
        still_active()
        try:
            tags = (school_papers.check(tree['reply'], tree) if 'reply' in tree
                    else school_papers.classify(app, tree))
        except Problem as exc:
            if exc.status == 409:
                raise
            warnings.append('试卷分类未完成，已保留已有分类，下次重试')
    with app.LOCK:
        doc, records, current, _ = store.read()
        if current != etag:
            raise Problem('分析期间考试资料已更新，保留本机修改。请重新核对。', 409)
        if tags is not None:
            school_papers.commit(doc, course, tree, tags, info.get('complete', False))
        if checked is not None:
            _apply_assessments(doc, course, records, info, checked)
            warnings += checked['warnings']
            if retry:
                doc['school_stage']['confirmed'] = False
        for item in doc['school_report']['courses']:
            if item['course'] == course:
                item['analyzed'] = not assess or checked is not None
                item['warnings'] = warnings
        _analysis_status(doc)
        store.write(doc, etag)
        return {'etag': store.read()[2], 'assessments': len((checked or cached).get('assessments', [])),
                'warnings': warnings}


def _apply_assessments(doc, course, records, info, checked):
    from school_assessments import align_slots, match
    found, incomplete = set(), set()
    for entry in checked['assessments']:
        previous = match(records, course, info['term'], entry, found)
        if previous:
            found.add(previous['id'])
            if previous.get('arrangements'):
                _, remaining = align_slots(previous['arrangements'], entry.get('arrangements', []))
                # Only retry a missing school step, not a personal addition.
                missing = [s['label'] for s in remaining if s.get('references')]
                if missing:
                    incomplete.add(previous['id'])
                    checked['warnings'].append(previous['title'] + ' 本次未读到' + '、'.join(missing) +
                                               '，保留原安排，下次重查')
    missed = [r for r in records if r.get('assessment_key') and r.get('school_term') == info['term']
              and r['course'] == course and r['id'] not in found]
    if missed:
        checked['warnings'].append('本次未读到' + '、'.join(r['title'] for r in missed) + '，保留原记录，下次重查')
    if missed or incomplete:
        # A partial answer cannot revoke the last confirmed reminders
        # for an assessment it did not consider.
        missing_ids = {r['id'] for r in missed} | incomplete
        redirect = aliases(records)
        for key, notice in checked['notices'].items():
            source = doc['resources'][key]
            if missing_ids.intersection(notice_ids(source.get('previous') or source, redirect)):
                notice.update(status='uncertain', targets=[], zh='')
    doc['school_analysis'][course] = {'fingerprint': info['fingerprint'], **checked}
    for key, notice in checked['notices'].items():
        row = doc['resources'][key]
        if notice['status'] != 'related' and row.get('review_status') != 'related' and not row.get('previous'):
            row.update(review_status=notice['status'], exam_ids=[], zh='')
