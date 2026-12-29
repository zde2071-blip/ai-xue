"""Exercise the actual desktop HTTP routes with isolated originals and an offline AI."""
from pathlib import Path
import io
import base64
import json
import tempfile
import unittest
from unittest.mock import patch

import server as app
import school_analysis
from exam_store import Exams
from tests.test_exam_store import snapshot


def packet():
    raw = snapshot()
    raw['ebridge'].update(modules=['MAT101'], enrollments=[{'course': 'MAT101', 'term': '2026/27 Semester 1'}],
        handbooks=[{'course': 'MAT101', 'text': 'Final Exam 60% on 13 January 2027 10:00–12:00\n'
                    'Resit Final Exam Week 12\nReport 1 released 2026-12-08 within two weeks\n'
                    'Report 2 due 2026-12-26 15:00\nPrevious module code: MAT099'}],
        assessment_table={'headers': ['Week / Module Code', 'MAT101', 'PHY103'],
                          'rows': [['Week 7', 'Report 1', 'Different course quiz']]})
    raw['lm']['courses'][0]['materials'] = [
        {'id': 8, 'kind': 'folder', 'section': 'Week 0 / Introduction', 'title': 'Creative Reading',
         'files': ['Problem.pdf', 'demo.py', 'video.mp4', 'script.txt']},
        {'id': 9, 'kind': 'quiz', 'title': 'Weekly quiz'}]
    raw['etd']['papers'][0]['course'] = 'MAT099'
    return raw


def offline(messages, json_mode, scope, max_tokens):
    assert json_mode and scope == 'evidence'
    source = json.loads(messages[1]['content'])
    assert 'Creative Reading' not in str(source.get('sources')) and 'Different course quiz' not in messages[1]['content']
    assert 'attachment' not in messages[1]['content']
    rows = {r[1]:r[0] for _, group in source.get('directory', []) for r in group}
    papers = [{'ref':rows['Mock Exam'],'kind':'sample','answers':[rows['Mock Exam Solutions']]}] if 'Mock Exam' in rows else []
    if 'sources' not in source:
        return {'papers': papers}
    handbook = next(s['id'] for s in source['sources'] if s['kind'] == 'handbook')
    notice = next(s['id'] for s in source['sources'] if s['kind'] == 'notice')
    def quote(q):
        return {'source': handbook, 'quote': q}
    def item(key, title, q, attempt='normal', kind='fixed', **extra):
        return {'key': key, 'title': title, 'attempt': attempt, 'time_type': kind, **quote(q), **extra}
    return {'papers':papers, 'assessments': [
        item('final', '期末考试', 'Final Exam 60%', fields={'weight': {'value': '60%', **quote('Final Exam 60%')}},
             times=[{'date': '2027-01-13', 'start': '10:00', 'end': '12:00', **quote('13 January 2027 10:00–12:00')}]),
        item('final-resit', '期末考试（补考）', 'Resit Final Exam Week 12', attempt='resit',
             fields={'timing': {'value': '第 12 周', **quote('Resit Final Exam Week 12')}}),
        item('report-1', '报告 1', 'Report 1 released', kind='deadline',
             fields={'release_date': {'value': '2026-12-08', **quote('released 2026-12-08')},
                     'period_days': {'value': '14', **quote('within two weeks')}}),
        item('report-2', '报告 2', 'Report 2 due', kind='deadline',
             times=[{'date': '2026-12-26', 'due_time': '15:00', **quote('2026-12-26 15:00')}])],
        'notices': [{'id': notice, 'status': 'related', 'targets': ['final', 'final-resit'],
                     'zh': '考试范围为第 1–4 章。\n题型为填空与计算。'}]}


class Pipeline(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root/'vault', CONFIG=root/'local/provider.json'))
        self.store = Exams(vars(app))
        self.ai = self.enterContext(patch.object(app, 'active_ai', return_value={'connected': True}))
        self.ask = self.enterContext(patch.object(app, 'ask', side_effect=offline))

    def post(self, path, **data):
        return app.route_post('/api/schools/' + path, data)

    def stage(self, raw=None, **kw):
        return self.post('stage', etag=self.store.read()[2], snapshot=raw or packet(), **kw)

    def proposals(self, raw=None, *, warning=''):
        current = self.stage(raw)
        state = {'stage': current['stage'], 'etag': current['etag']}
        status = self.post('ai-analyze', course='MAT101', **state)
        if warning:
            self.assertIn(warning, ' '.join(status['warnings']))
        else:
            self.assertFalse(status['warnings'])
        return self.post('preview', stage=current['stage'], etag=status['etag'])

    def save(self, review, option=None):
        selected = [c['id'] for c in review['changes'] if not c.get('options') and not c.get('locked')]
        if option is not None:
            selected.append(next(c['options'][option]['id'] for c in review['changes'] if c.get('options')))
        return self.post('merge', **review, selected=selected)

    def test_connection_roster_conflicts_and_term(self):
        self.ai.return_value = {'connected': False}
        with self.assertRaisesRegex(app.Problem, 'AI 设置'):
            self.stage()
        self.ai.return_value = {'connected': True}
        raw = packet()
        raw['lm']['courses'].append({'id': 12, 'shortname': 'MAT101-2627-S2'})
        self.assertEqual(self.post('matches', snapshot=raw)['matched'], {'MAT101': '1'})
        raw['lm']['courses'][1]['shortname'] = 'MAT101-2627-S1'
        self.assertEqual(self.post('matches', snapshot=raw)['matched'], {})
        with self.assertRaises(app.Problem):
            self.stage(raw)
        self.stage(raw, choices={'MAT101': '1'})
        self.assertFalse(self.store.read()[1])
        self.ask.assert_not_called()

    def test_only_mall_listed_community_is_not_a_course_decision(self):
        raw = packet()
        raw['lm']['courses'].append({'id': 7, 'shortname': 'EXT008 Open course',
            'materials': [{'id': 38, 'kind': 'quiz', 'title': 'Not part of the degree'}]})
        matches = self.post('matches', snapshot=raw)
        self.assertEqual(matches['choices'], [])
        self.assertEqual([c['code'] for c in matches['available']], ['MAT101'])
        result = self.stage(raw)
        self.assertEqual(result['pending'], [])
        self.assertNotIn('EXT008', str(self.store.read()[0]))
        # A missing roster is different from a known non-enrollment.
        raw['ebridge'].pop('enrollments')
        choices = self.post('matches', snapshot=raw)['choices']
        self.assertEqual({c['course'] for c in choices}, {'MAT101','EXT008'})
        self.ask.assert_not_called()

    def test_study_starts_at_a_real_week_and_keeps_later_labs_and_quizzes(self):
        raw = packet()
        course = raw['lm']['courses'][0]
        course['materials'] = [
            {'id': 81, 'kind': 'folder', 'title': 'Important links', 'section': 'Welcome!'},
            {'id': 82, 'kind': 'quiz', 'title': 'Try it first', 'section': 'Welcome!'},
            {'id': 83, 'kind': 'resource', 'title': 'Week 1 task sheet', 'section': 'Assessments'},
            {'id': 84, 'kind': 'resource', 'title': 'Lecture 0', 'section': 'Week 0 : Logistics'},
            {'id': 85, 'kind': 'resource', 'title': 'Zebra', 'section': 'Week 1 / Lecture'},
            {'id': 86, 'kind': 'resource', 'title': 'Alpha', 'section': 'Lab 1'},
            {'id': 87, 'kind': 'resource', 'title': 'Updates', 'section_path': ['Welcome to MAT101!', 'General']},
        ]
        stage = self.stage(raw)
        downloads = [r['title'] for r in stage['downloads']]
        self.assertNotIn('Important links', downloads)
        self.assertNotIn('Updates', downloads)
        self.assertIn('Lecture 0', downloads)
        doc = self.store.read()[0]
        self.assertEqual(next(r['title'] for r in doc['resources'].values() if r['kind']=='quiz'), 'Try it first')
        from exam_progress import catalog, project
        def view(resources):
            return project({'course': 'MAT101'}, catalog(vars(app), resources), {})
        for exclude, expected in [((), ['Lecture 0','Zebra','Alpha']), (('Lecture 0',), ['Zebra','Alpha'])]:
            materials = [r for r in doc['resources'].values() if r['title'] not in exclude]
            result = view(list(reversed(materials)))
            self.assertEqual([r['title'] for r in result['lessons']], expected)
            self.assertEqual(result['knowledge']['total'], len(expected))
        self.ask.assert_not_called()

    def test_older_downloads_and_unlettered_topic_courses_skip_only_welcome(self):
        from exam_progress import catalog, project
        labels = ['Select section Welcome! Collapse Expand Welcome! Collapse all Expand all',
                  'Topic 3', 'Topic 1', 'Welcome to the module!', 'Revision']
        materials = [dict(id=str(i), course='MAT101', kind='material', original_tree=True, order=i,
                          title='Document '+str(i), activity='resource', section=label)
                     for i, label in enumerate(labels)]
        local = [dict(id='local-'+r['id'],filename='saved.pdf',course='MAT101',kind='originals',
                      school_source={'id':r['id'],'origin':'learning_mall'}) for r in materials]
        host = {'course_records':lambda:[], 'library_items':lambda _:local}
        result = project({'course':'MAT101'}, catalog(host,materials), {})
        self.assertEqual([r['section'] for r in result['lessons']], ['Topic 3','Topic 1','Revision'])
        self.assertTrue(all(not r['remote'] for r in result['lessons']))

    def test_preview_confirm_repeat_and_protected_manual_values(self):
        review = self.proposals()
        self.assertEqual(len(self.store.read()[1]), 0)
        conflict, = [c for c in review['changes'] if c.get('options')]
        self.assertEqual([o['values']['date'] for o in conflict['options']], ['2027-01-13', '2027-01-12'])
        with self.assertRaises(app.Problem):
            self.post('merge', **review, selected=[o['id'] for o in conflict['options']])
        saved = self.save(review, 1)
        exams = {r['assessment_key']: r for r in saved['exams']}
        self.assertEqual(len(exams), 4)
        self.assertEqual(exams['report-1']['date'], '2026-12-22')
        self.assertNotIn('due_time', exams['report-1'])
        self.assertEqual(exams['report-2']['due_time'], '15:00')
        self.assertNotIn('date', exams['final-resit'])
        final = exams['final']
        self.assertEqual((final['date'], final['start'], final['location']), ('2027-01-12', '09:00', 'Lecture Hall'))
        self.assertEqual(final['end'], '11:00')
        self.assertEqual(final['references']['end']['source_id'], 'T1')
        notice = next(n for n in saved['resources'] if n['kind'] == 'notice')
        self.assertEqual(set(notice['exam_ids']), {exams[k]['id'] for k in ('final', 'final-resit')})
        self.assertIn('填空', notice['zh'])
        self.assertFalse(self.proposals()['changes'])
        self.assertEqual(self.ask.call_count, 1)
        self.store.save({'id': final['id'], 'fields': {'weight': '自定'}, 'etag': self.store.read()[2]})
        changed = self.proposals()
        self.assertTrue(next(c['locked'] for c in changed['changes'] if c.get('field') == 'weight'))
        self.save(changed)
        self.assertEqual(self.store.find(final['id'])['weight'], '自定')
        with self.assertRaises(app.Problem) as stale:
            self.save(changed)
        self.assertEqual(stale.exception.status, 409)

    def test_defer_both_new_and_existing_no_deletions_and_corrected_time(self):
        first = self.save(self.proposals())
        exam = next(e for e in first['exams'] if e['assessment_key'] == 'final')
        self.assertNotIn('date', exam)
        self.save(self.proposals(), 0)
        raw = packet()
        raw['ebridge']['rows'][0][2] = '2027-01-14'
        self.save(self.proposals(raw))
        self.assertEqual(self.store.find(exam['id'])['date'], '2027-01-13')
        def omitted(*a, **kw):
            data = offline(*a, **kw)
            data['assessments'] = data['assessments'][:1]
            data['notices'][0]['targets'] = ['final']
            return data
        self.ask.side_effect = omitted
        raw['ebridge']['handbooks'][0]['text'] += '\nUpdate'
        reviewed = self.proposals(raw, warning='本次未读到')
        self.assertFalse([c for c in reviewed['changes'] if c['kind'] == 'notice'])
        saved = self.save(reviewed)
        self.assertTrue(saved['check_partial'])
        self.assertEqual(len(self.store.read()[1]), 4)
        self.assertFalse(self.stage(raw)['courses'][0]['ready'])
        self.ask.side_effect = offline
        self.proposals(raw)
        self.assertTrue(self.stage(raw)['courses'][0]['ready'])

    def test_no_foreign_quotes_invalid_date_or_guessing_scope(self):
        inputs = [{'id': 'H', 'kind': 'handbook', 'title': 'Module Handbook', 'body': 'Test on 12 January 2027'}]
        checked = school_analysis.validate_result({'assessments': [{'key': 'quiz', 'title': '测验', 'attempt': 'normal',
            'time_type': 'fixed', 'source': 'H', 'quote': 'Test on 12 January 2027',
            'times': [{'source': 'H', 'date': '2027-01-15', 'quote': 'Test on 12 January 2027'}],
            'fields': {'scope': {'value': '全部', 'source': 'H', 'quote': 'Everything'}}}]}, inputs)
        self.assertEqual(len(checked['warnings']), 2)
        self.assertNotIn('scope', checked['assessments'][0]['fields'])
        self.assertFalse(checked['assessments'][0]['times'])

    def test_download_originals_and_pdf_recovery_without_ai(self):
        from pypdf import PdfWriter
        writer = PdfWriter()
        writer.add_blank_page(width=100, height=100)
        out = io.BytesIO()
        writer.write(out)
        current = self.stage()
        queue = current['downloads']
        self.assertEqual(len(queue), 2)
        receipts = []
        for row in queue:
            def download(file, name='Problem.pdf'):
                return self.post('material', id=row['id'], etag=current['etag'],
                                 attachment={'filename': name, 'file': base64.b64encode(file).decode()})
            with self.assertRaises(app.Problem):
                download(b'<html>sign in</html>')
            with self.assertRaises(app.Problem):
                download(b'code', 'code.txt')
            saved = download(out.getvalue())
            self.assertFalse(download(out.getvalue())['added'])
            receipts.append({'id': row['id'], 'items': [saved['item']], 'state': 'saved'})
        verified = self.post('downloads', receipts=receipts, stage=current['stage'], etag=current['etag'])
        self.assertEqual((verified['materials'], verified['papers'], verified['failed']), (1, 1, 0))
        self.assertFalse(self.stage()['downloads'])
        entries = self.store.view()['resources']
        self.assertEqual(next(r for r in entries if r['kind'] == 'paper')['matched_code'], 'MAT099')
        self.assertEqual(next(r for r in entries if r['kind'] == 'material')['files'], ['Problem.pdf'])
        self.assertEqual(next(r for r in entries if r['kind'] == 'quiz')['title'], 'Weekly quiz')
        path = app.library_path(app.find_library_item(receipts[0]['items'][0])['relative_path'])
        self.assertIn('ETD/MAT101/2025/Problem.pdf', str(path))
        path.rename(path.with_suffix('.moved'))
        self.assertEqual([d['kind'] for d in self.stage()['downloads']], ['paper'])
        self.ask.assert_not_called()


    def test_timetable_is_not_an_enrollment_and_handbook_can_have_a_plain_filename(self):
        raw = packet()
        raw['ebridge'].pop('enrollments')
        raw['ebridge'].pop('handbooks')
        course = raw['lm']['courses'][0]
        course['materials'].append({'kind': 'resource', 'id': 88, 'title': 'Module Handbook'})
        course['handbooks'] = [{'id': 88, 'filename': 'Guide.docx', 'body': 'MAT101 Final Examination 60%'},
                               {'id': 8, 'filename': 'Problem.pdf', 'body': 'Never include this ordinary file.'}]
        matches = self.post('matches', snapshot=raw)
        self.assertEqual(matches['matched'], {})
        self.assertEqual(matches['choices'][0]['reason'], '未读到选课名单')
        self.stage(raw, choices={'MAT101': '1'})
        from school_intake import sources_for
        inputs = sources_for(self.store.read()[0], 'MAT101')
        self.assertEqual([s['kind'] for s in inputs], ['handbook', 'calendar', 'timetable', 'notice'])
        self.assertEqual(inputs[0]['title'], 'Guide.docx')
        self.assertNotIn('ordinary file', json.dumps(inputs))

    def test_new_notice_waits_for_approval_and_ambiguous_notice_stays_detached(self):
        old = self.save(self.proposals(), 1)
        notice = next(r for r in old['resources'] if r['kind'] == 'notice')
        raw = packet()
        body = 'Revision session postponed until Friday.'
        raw['lm']['courses'][0]['notices'][0].update(body=body)
        def classify(status):
            def answer(*args, **kw):
                data = offline(*args, **kw)
                data['notices'][0].update(status=status, zh='复习课推迟到星期五。')
                return data
            return answer
        self.ask.side_effect = classify('uncertain')
        proposal = self.proposals(raw)
        self.assertEqual(proposal['uncertain'][0]['body'], body)
        self.assertFalse(any(c['kind'] == 'notice' for c in proposal['changes']))
        check = self.save(proposal)
        previous = next(r for r in check['resources'] if r['id'] == notice['id'])
        self.assertEqual((previous['body'], previous['zh']), (notice['body'], notice['zh']))
        self.assertEqual(self.store.read()[0]['resources'][notice['id']]['body'], body)
        self.ask.side_effect = classify('unrelated')
        raw['lm']['courses'][0]['notices'][0]['updated'] = '2026-12-20'
        review = self.proposals(raw)
        self.assertEqual(next(r for r in self.store.view()['resources'] if r['id'] == notice['id'])['body'], notice['body'])
        changed = self.save(review)
        latest = next(r for r in changed['resources'] if r['id'] == notice['id'])
        self.assertEqual((latest['review_status'], latest['exam_ids'], latest['zh']), ('unrelated', [], ''))

    def test_schedule_conflict_does_not_mix_the_old_and_new_time(self):
        first = self.save(self.proposals(), 1)
        exam = next(e for e in first['exams'] if e['assessment_key'] == 'final')
        raw = packet()
        raw['ebridge']['rows'] = []
        raw['ebridge']['handbooks'][0]['text'] += '\nMoved to 20 January 2027.'
        def change(*args, **kw):
            result = offline(*args, **kw)
            result['assessments'][0]['times'] = [{'date': '2027-01-20', 'quote': '20 January 2027',
                                                   'source': result['assessments'][0]['source']}]
            return result
        self.ask.side_effect = change
        revised = self.proposals(raw)
        conflict, = [r for r in revised['changes'] if r['kind'] == 'schedule']
        self.assertEqual(conflict['options'][0]['values'], {'date': '2027-01-20'})
        self.save(revised)
        self.assertEqual(self.store.find(exam['id'])['start'], '09:00')
        self.save(self.proposals(raw), 0)
        picked = self.store.find(exam['id'])
        self.assertEqual(picked['date'], '2027-01-20')
        self.assertFalse(any(picked.get(k) for k in ('start', 'end', 'admission')))

    def test_long_input_preserves_the_last_paragraph_and_does_not_translate_twice(self):
        short = {'id': 'n1', 'kind': 'notice', 'title': 'Revision', 'body': 'Exam date\n' * 33 + 'Last paragraph'}
        seen = []
        def segment(messages, json_mode, scope, max_tokens):
            payload = json.loads(messages[-1]['content'])
            part = payload.get('sources', [])
            result = {'assessments': [], 'notices': [{'id': 'n1', 'status': 'uncertain'}]}
            if part:
                seen.extend(r['body'] for r in part)
                result['notices'][0]['zh'] = '第' + str(len(seen)) + '段'
            else:
                self.assertIn('parts', payload)
                self.assertNotIn('zh', json.dumps(payload))
            return result
        self.ask.side_effect = segment
        with patch.object(school_analysis, 'CHUNK', 100):
            result = school_analysis.ask_course(app, 'MAT101', [short])
        self.assertEqual(''.join(seen), short['body'])
        self.assertGreater(len(seen), 2)
        self.assertEqual(result['notices'][0]['zh'].splitlines(), ['第' + str(n+1) + '段' for n in range(len(seen))])

    def test_course_headings_and_activity_titles_feed_study_and_paper_catalogues(self):
        from desktop.tests.preview import original_paper, attachment
        from paper_store import Rounds
        from practice_planner import references
        raw = packet()
        entries = [('Week 10', 'Lecture', 'Logic'), ('Week 10','Tutorial','Tutorial X'),
                   ('Week 11','Tutorial','Tutorial XI'), ('Week 12','Tutorial','Tutorial XII'),
                   ('Revision / 复习','Examples','Mock Exam'), ('Revision / 复习','Examples','Mock Exam Solutions')]
        raw['lm']['courses'][0]['materials'] = [
            {'id':20+i, 'kind':'resource', 'title':title, 'section':week+' / '+section,
             'section_path':[week, section]} for i,(week,section,title) in enumerate(entries)]
        current = self.stage(raw)
        receipts = []
        for i,row in enumerate(current['downloads']):
            if row['kind']!='material':
                continue
            saved = self.post('material', id=row['id'], etag=current['etag'],
                              attachment=attachment(f'KLM_26_27_{i}.pdf', original_paper()+f'\n%{i}'.encode()))
            receipts.append({'id':row['id'],'state':'saved','items':[saved['item']]})
        self.post('downloads', receipts=receipts, stage=current['stage'], etag=current['etag'])
        saved = self.save(self.proposals(raw), 1)
        exam = next(e for e in saved['exams'] if e['assessment_key']=='final')
        self.assertEqual([(r['directory'],r['title']) for r in exam['progress']['lessons']],
                         [([week,section],title) for week,section,title in entries])
        rounds = Rounds(vars(app))
        material, = rounds.view(exam['id'])['materials']
        self.assertEqual((material['title'],material['origin']), ('Mock Exam','learning_mall'))
        record, _, item = rounds.load(exam['id'])
        catalogue = references(rounds,record,item)
        self.assertEqual([r['name'] for r in catalogue if r['kind']=='lesson' and ' / Tutorial / ' in r['name']],
                         [' / '.join(entry) for entry in entries[1:4]])

    def test_learning_shows_originals_and_practice_only_reads_selected_ones(self):
        from desktop.tests.preview import original_paper, attachment
        from paper_store import Rounds
        from practice_builder import lesson_inputs
        raw = packet()
        raw['lm']['courses'][0]['materials'][0]['section'] = 'Welcome / Week 0'
        current = self.stage(raw)
        receipts, ids = [], []
        for row in current['downloads']:
            is_paper = row['kind'] == 'paper'
            items = []
            for i, path in enumerate([[]] if is_paper else [['Lab'], ['Tutorial']]):
                name = 'MAT099 Final.pdf' if is_paper else 'Problem.pdf'
                saved = self.post('material', id=row['id'], etag=current['etag'], folders=path, order=i,
                                  attachment=attachment(name, original_paper()))
                items.append(saved['item'])
            if not is_paper:
                ids = items
            receipts.append({'id': row['id'], 'state': 'saved', 'items': items})
        self.post('downloads', receipts=receipts, stage=current['stage'], etag=current['etag'])
        self.assertEqual(self.ask.call_count, 0)
        saved = self.save(self.proposals(raw), 1)
        exam = next(e for e in saved['exams'] if e['assessment_key'] == 'final')
        self.store.save({'id': exam['id'], 'fields': {'scope': 'Week 8'}, 'etag': saved['etag']})
        exam = next(e for e in self.store.view()['exams'] if e['id'] == exam['id'])
        lessons = exam['progress']['lessons']
        self.assertEqual([r['source'] for r in lessons], ids)
        self.assertEqual([r['directory'] for r in lessons],
            [['Week 0', 'Creative Reading', last] for last in ('Lab', 'Tutorial')])
        self.assertTrue(all(r['title'] == 'Problem.pdf' and not r['type'] for r in lessons))
        rounds = Rounds(vars(app))
        paper, = rounds.view(exam['id'])['materials']
        self.assertEqual((paper['origin'], paper['kind'], paper['year'], paper['matched_code']), ('etd','past','2025','MAT099'))
        self.assertTrue(rounds.prep.file(paper['id'])[0].is_file())
        records, inputs, _ = lesson_inputs(vars(app), exam, [ids[1]], True)
        self.assertEqual([r['id'] for r in records], [ids[1]])
        self.assertEqual(len(inputs), 1)
        row = app.find_library_item(ids[1])
        path = app.library_path(row['relative_path'])
        path.write_bytes(b'X' * row['size'])
        self.assertEqual([r['kind'] for r in self.stage(raw)['downloads']], ['material'])
        with self.assertRaises(app.Problem) as error:
            lesson_inputs(vars(app), exam, [ids[1]], True)
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(self.ask.call_count, 1)

    def test_multiple_courses_are_cached_independently_and_failures_stay_visible(self):
        raw = packet()
        for row in ('BIO102', 'ENG103'):
            ident = len(raw['lm']['courses']) + 100
            raw['ebridge']['enrollments'].append({'course': row, 'term': '2026/27 Semester 1'})
            raw['ebridge']['modules'].append(row)
            raw['ebridge']['handbooks'].append({'course': row, 'text': row + ' Week 7 only'})
            raw['lm']['courses'].append({'id': ident, 'shortname': row + '-2627-S1', 'materials': []})
        def response(messages, *args, **kw):
            payload = json.loads(messages[1]['content'])
            if payload['course'] == 'MAT101':
                return offline(messages, *args, **kw)
            self.assertEqual([s['kind'] for s in payload['sources']], ['handbook'])
            self.assertIn(payload['course'], payload['sources'][0]['body'])
            return {'assessments': [], 'notices': []}
        self.ask.side_effect = response
        current = self.stage(raw)
        state = {k: current[k] for k in ('stage', 'etag')}
        for code in ('MAT101', 'BIO102'):
            state['etag'] = self.post('ai-analyze', course=code, **state)['etag']
        pending = self.post('preview', **state)
        self.assertEqual(pending['school_report']['awaiting_ai'], ['ENG103'])
        self.assertIn('ENG103', pending['warnings'][0])
        self.assertTrue(self.save(pending)['check_partial'])
        raw['ebridge']['handbooks'][1]['text'] += ' updated'
        current = self.stage(raw)
        self.assertEqual({c['course'] for c in current['courses'] if not c['ready']}, {'BIO102', 'ENG103'})
        self.assertEqual(self.ask.call_count, 2)

    def test_date_ranges_week_anchors_and_release_are_not_deadlines(self):
        full = ('Quiz 1 between 2026-12-08 and 2026-12-22\n'
                'Quiz 2 2026-12-08 – 2026-12-22\n'
                'Exam 8–22 December 2026\nWeek commencing 8 December 2026')
        def check(body, day, quote):
            rows = [{'id': 'H1', 'kind': 'handbook', 'title': 'Handbook', 'body': body}]
            data = {'assessments': [{'key': 'exam', 'title': '期末考试', 'time_type': 'fixed', 'attempt': 'normal',
                    'source': 'H1', 'quote': quote, 'times': [{'source': 'H1', 'quote': quote, 'date': day}]}]}
            return school_analysis.validate_result(data, rows)['assessments'][0]['times']
        for body, day, quote in [(full.splitlines()[0], '2026-12-08', '2026-12-08'),
                                  (full.splitlines()[0], '2026-12-22', '2026-12-22'),
                                  (full.splitlines()[1], '2026-12-08', '2026-12-08'),
                                  (full.splitlines()[1], '2026-12-22', '2026-12-22'),
                                  (full.splitlines()[2], '2026-12-22', '22 December 2026'),
                                  (full.splitlines()[3], '2026-12-08', '8 December 2026'),
                                  ('发布日期 2026年12月8日', '2026-12-08', '2026年12月8日'),
                                  ('Report 1 released 2026-12-08', '2026-12-08', '2026-12-08')]:
            with self.subTest(body):
                self.assertFalse(check(body, day, quote))
        self.assertTrue(check('Moved from 2026-12-08 to 2026-12-22', '2026-12-22', '2026-12-22'))
        self.assertTrue(check('Exam 2026-12-08 09:00–11:00', '2026-12-08', '2026-12-08'))
        self.assertEqual(list(school_analysis.clocks_in('12.333 hours 09:00–10:00')), ['09:00', '10:00'])

    def test_same_named_weekly_assignments_retain_their_own_dates_when_reordered(self):
        def same(*args, **kw):
            data = offline(*args, **kw)
            for item in data['assessments'][2:]:
                item.update(title='每周作业')
            if self.ask.call_count > 1:
                data['assessments'].reverse()
            return data
        self.ask.side_effect = same
        old = self.save(self.proposals(), 1)
        raw = packet()
        raw['ebridge']['handbooks'][0]['text'] += ' changed'
        new = self.save(self.proposals(raw))
        for view in (old, new):
            self.assertEqual({r['assessment_key']: r.get('date') for r in view['exams'] if r['title'] == '每周作业'},
                {'report-1': '2026-12-22', 'report-2': '2026-12-26'})

    def test_notice_fragments_know_the_handbook_and_incomplete_translation_is_not_published(self):
        hand = {'id': 'h', 'title': 'Handbook', 'kind': 'handbook', 'body': 'Resit quiz ' + 'x' * 49}
        news = {'id': 'n', 'kind': 'notice', 'title': 'Update', 'body': 'Please prepare.\n' * 8}
        item = {'title': '测验', 'key': 'makeup', 'source': 'h', 'quote': 'Resit quiz', 'time_type': 'fixed', 'attempt': 'resit'}
        notice = {'id': 'n', 'status': 'related', 'targets': ['Makeup']}
        missing = False
        sections = []
        def reply(messages, *args, **kw):
            source = json.loads(messages[1]['content'])
            if 'parts' in source:
                self.assertNotIn('"zh"', messages[1]['content'])
                return {'assessments': [item], 'notices': [notice.copy()]}
            fragment, = source['sources']
            if fragment['kind'] == 'handbook':
                return {'assessments': [item], 'notices': []}
            self.assertEqual(source['known_assessments'][0]['key'], 'makeup')
            self.assertTrue(fragment['fragment'])
            sections.append(fragment['body'])
            zh = '' if missing and len(sections) == 2 else '请提前准备复习资料。'
            return {'assessments': [], 'notices': [{**notice, 'zh': zh}]}
        self.ask.side_effect = reply
        with patch.object(school_analysis, 'CHUNK', 60):
            good = school_analysis.analyze(app, 'MAT101', [hand, news])
            self.assertEqual(''.join(sections), news['body'])
            self.assertEqual(good['notices']['n']['targets'], ['makeup-resit'])
            self.assertEqual(len(good['notices']['n']['zh'].splitlines()), len(sections))
            self.assertFalse(good['warnings'])
            sections.clear()
            missing = True
            incomplete = school_analysis.analyze(app, 'MAT101', [hand, news])
            self.assertIn('全文不完整', incomplete['warnings'][0])
            self.assertEqual(incomplete['notices']['n'], {'status': 'uncertain', 'zh': '', 'targets': []})

    def test_cancelled_ai_does_not_process_the_next_part_or_change_the_calendar(self):
        start = self.stage()
        initial = {k: start[k] for k in ('stage', 'etag')}
        def cancel(*args, **kwargs):
            self.assertTrue(self.post('cancel', **initial)['cancelled'])
            return {'assessments': [], 'notices': []}
        self.ask.side_effect = cancel
        with patch.object(school_analysis, 'CHUNK', 80), self.assertRaises(app.Problem) as aborted:
            self.post('ai-analyze', **initial, course='MAT101')
        self.assertEqual(aborted.exception.status, 409)
        self.assertEqual(self.ask.call_count, 1)
        self.assertFalse(self.store.read()[0]['school_analysis'])
        self.assertFalse(self.store.read()[1])
        self.assertTrue(self.store.view()['check_partial'])
        self.ask.side_effect = offline
        preview = self.proposals()
        self.assertFalse(self.post('cancel', **initial)['cancelled'])
        self.assertEqual(len(self.save(preview)['exams']), 4)

    def test_staging_cannot_persist_a_legacy_calendar_cleanup(self):
        self.store.path.parent.mkdir(parents=True, exist_ok=True)
        current = {'id': 'calendar1', 'title': '期末考试', 'course': 'MAT101', 'origin': 'ebridge',
                   'date': '2027-01-12', 'date_end': '2027-01-22', 'timing': 'exam period',
                   'field_sources': {'date': 'e-Bridge', 'date_end': '课程手册与通知（AI 解析）',
                                     'timing': '课程手册与通知（AI 解析）'}}
        raw = {'version': 1, 'exams': {'calendar1': current}, 'resources': {}}
        self.store.path.write_text(json.dumps(raw))
        self.assertNotIn('date_end', self.store.find('calendar1'))
        self.proposals()
        self.assertEqual(json.loads(self.store.path.read_text())['exams'], raw['exams'])

    def test_identical_names_are_verified_by_full_path_even_after_a_missing_download(self):
        from desktop.tests.preview import original_paper, attachment
        raw = packet()
        folder = raw['lm']['courses'][0]['materials'][0]
        folder['members'] = [{'folders': [p], 'name': 'Problem.pdf', 'revision': '1'} for p in ('A', 'B')]
        current = self.stage(raw)
        activity = next(r for r in current['downloads'] if r['kind'] == 'material')
        def save(paths):
            items = [self.post('material', id=activity['id'], etag=current['etag'], folders=[part],
                     attachment=attachment('Problem.pdf', original_paper()))['item'] for part in paths]
            return self.post('downloads', receipts=[{'id': activity['id'], 'state': 'saved', 'items': items}],
                             stage=current['stage'], etag=current['etag'])
        self.assertEqual(save(['A'])['failed'], 1)
        current = self.stage(raw)
        self.assertEqual(current['downloads'][0]['id'], activity['id'])
        self.assertEqual(current['downloads'][0]['only'], [1])
        second = save(['B'])
        self.assertEqual((second['failed'], second['saved']), (0, 1))
        self.assertEqual([r['kind'] for r in self.stage(raw)['downloads']], ['paper'])
        folder['members'][1]['revision'] = '2'
        changed = next(r for r in self.stage(raw)['downloads'] if r['kind'] == 'material')
        self.assertEqual(changed['only'], [1])

    def test_switch_to_deadline_keeps_the_previous_format_until_confirmed(self):
        saved = self.save(self.proposals(), 1)
        key = next(e['id'] for e in saved['exams'] if e['assessment_key'] == 'final')
        raw = packet()
        raw['ebridge']['rows'] = []
        raw['ebridge']['handbooks'][0]['text'] += '\nFinal exam is now due 12 January 2027 15:30'
        def updated(*args, **kw):
            result = offline(*args, **kw)
            final = result['assessments'][0]
            final.update(time_type='deadline', quote='Final exam is now due 12 January 2027 15:30',
                         times=[{'date': '2027-01-12', 'due_time': '15:30', 'quote': '12 January 2027 15:30',
                                 'source': final['source']}])
            return result
        self.ask.side_effect = updated
        deferred = self.proposals(raw)
        self.assertFalse(any(c.get('field') == 'time_type' for c in deferred['changes']))
        self.save(deferred)
        kept = self.store.find(key)
        self.assertEqual((kept['time_type'], kept['start'], kept['end']), ('fixed', '09:00', '11:00'))
        self.save(self.proposals(raw), 0)
        after = self.store.find(key)
        self.assertEqual((after['time_type'], after['due_time']), ('deadline', '15:30'))
        self.assertFalse(any(after.get(k) for k in ('admission','start','end')))
        self.assertFalse(self.proposals(raw)['changes'])

    def test_repeat_enrollment_uses_both_year_and_semester_and_never_the_first_row(self):
        raw = packet()
        enrollment = raw['ebridge']['enrollments']
        enrollment.insert(0, {'course': 'MAT101', 'term': '2025/2026 Semester 1'})
        row = raw['lm']['courses'][0]
        row['shortname'] = 'MAT101-2627-S1'
        self.assertEqual(self.post('matches', snapshot=raw)['matched'], {'MAT101': '1'})
        self.assertEqual(self.stage(raw)['courses'][0]['term'], '2627-S1')
        row['shortname'] = 'MAT101 Semester 1'
        result = self.post('matches', snapshot=raw)
        self.assertFalse(result['matched'])
        self.assertEqual(result['choices'][0]['reason'], '选课学期不明确')
        row['shortname'] = 'MAT101-2627-S1'
        raw['lm']['courses'].append({'shortname': 'MAT101-2526-S1', 'id': 20})
        self.assertFalse(self.post('matches', snapshot=raw)['matched'])
        enrollment.reverse()
        self.assertEqual(self.stage(raw, choices={'MAT101': '20'})['courses'][0]['term'], '2526-S1')

