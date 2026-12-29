"""Exercise independent assessments and the steps that share one workspace."""
import json
from datetime import date, timedelta
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import server as app
from exam_store import Exams
from school_analysis import validate_result
from tests.test_school_pipeline import packet, offline


PROJECT = """Course project 20%
Proposal released 2026-12-01, within two weeks. Upload to Learning Mall https://example.edu/submit.
Draft due 2026-12-19 at 14:00.
Presentation 2026-12-21 09:00-10:00 in Room 5, seat C2.
Report due 2026-12-25 at 11:00. The report is now due 2026-12-26 at 11:00.
Submit the report and a signed appendix.
Weekly quizzes 20% total. Best six count.
Quiz 1 due 2026-12-03. Quiz 2 due 2026-12-10.
Open notes except for the last question."""


def project(source='H1'):
    def quote(q):
        return dict(source=source, quote=q)

    def fact(value, q):
        return dict(value=value, **quote(q))

    return dict(key='project', title='课程项目', assessment_type='项目', attempt='normal',
        **quote('Course project 20%'),
        fields={'weight': fact('20%', 'Course project 20%'),
                'requirements': fact('提交报告和签名附录。', 'Submit the report and a signed appendix.')},
        arrangements=[
            dict(key='proposal', label='提交选题', time_type='deadline', **quote('Proposal released'),
                fields={'release_date': fact('2026-12-01', 'released 2026-12-01'),
                        'period_days': fact('14', 'within two weeks'),
                        'submission': fact('Learning Mall', 'Upload to Learning Mall'),
                        'online_url': fact('https://example.edu/submit', 'https://example.edu/submit')}),
            dict(key='draft', label='提交初稿', time_type='deadline', **quote('Draft due'),
                times=[dict(date='2026-12-19', due_time='14:00', **quote('Draft due 2026-12-19 at 14:00'))]),
            dict(key='presentation', label='答辩', time_type='fixed', **quote('Presentation'),
                fields={'location': fact('Room 5', 'in Room 5'), 'seat': fact('C2', 'seat C2')},
                times=[dict(date='2026-12-21', start='09:00', end='10:00', **quote('2026-12-21 09:00-10:00'))]),
            dict(key='report', label='提交报告', time_type='deadline', **quote('Report due'),
                times=[dict(date=d, due_time='11:00', **quote(d+' at 11:00'))
                       for d in ('2026-12-25', '2026-12-26')])])


def quizzes(source='H1'):
    shared = {'source': source, 'quote': 'Weekly quizzes 20% total. Best six count.'}
    for i, day in enumerate(['2026-12-03', '2026-12-10'], 1):
        ref = {'source': source, 'quote': f'Quiz {i} due {day}'}
        yield dict(key=f'quiz-{i}', title='随堂测验', assessment_type='考试', attempt='normal',
                   time_type='deadline', **ref,
                   fields={'component': dict(value='每周测验', **shared),
                           'component_weight': dict(value='20%', **shared),
                           'component_rule': dict(value='取最高六次。', **shared),
                           'weight': dict(value='20%', **shared),
                           'requirements': dict(value='最后一道题以外可查笔记。', source=source,
                                                quote='Open notes except for the last question.')},
                   times=[dict(date=day, **ref)])


def response(messages, *args, **kwargs):
    data = offline(messages, *args, **kwargs)
    sources = json.loads(messages[1]['content']).get('sources')
    if sources:
        handbook = next(s['id'] for s in sources if s['kind'] == 'handbook')
        data['assessments'].extend([project(handbook), *quizzes(handbook)])
        data['notices'][0]['targets'].append('project')
    return data


class Arrangements(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root/'vault', CONFIG=root/'local/provider.json'))
        self.store = Exams(vars(app))
        self.enterContext(patch.object(app, 'active_ai', return_value={'connected': True}))
        self.ask = self.enterContext(patch.object(app, 'ask', side_effect=response))

    def preview(self, more='', warning=''):
        raw = packet()
        raw['ebridge']['handbooks'][0]['text'] += '\n' + PROJECT + more
        staged = app.route_post('/api/schools/stage', {'snapshot': raw, 'etag': self.store.read()[2]})
        analyzed = app.route_post('/api/schools/ai-analyze',
            {'stage': staged['stage'], 'etag': staged['etag'], 'course': 'MAT101'})
        if warning:
            self.assertIn(warning, ' '.join(analyzed['warnings']))
        else:
            self.assertFalse(analyzed['warnings'])
        return app.route_post('/api/schools/preview', {'stage': staged['stage'], 'etag': analyzed['etag']})

    def merge(self, view, *extra, override=()):
        selected = [c['id'] for c in view['changes'] if not c.get('locked') and not c.get('options')]
        return app.route_post('/api/schools/merge', dict(view, selected=selected+list(extra), override_locked=list(override)))

    def save(self, **data):
        return app.route_post('/api/exams', dict({'etag': self.store.read()[2], 'fields': {}}, **data))

    def test_one_task_four_steps_two_independent_quizzes_and_one_notice(self):
        review = self.preview()
        self.assertFalse(self.store.read()[1])
        new = [c['after'] for c in review['changes'] if c['kind'] == 'exam']
        self.assertEqual(len(new), 7)
        task, = [r for r in new if r.get('arrangements')]
        self.assertNotIn('date', task)
        self.assertEqual(task['weight'], '20%')
        proposal, draft, presentation, report = task['arrangements']
        self.assertEqual(proposal['date'], '2026-12-15')
        self.assertEqual(proposal['online_url'], 'https://example.edu/submit')
        self.assertEqual(len(proposal['references']['date']['basis']), 2)
        self.assertNotIn('due_time', proposal)
        self.assertEqual(draft['due_time'], '14:00')
        self.assertEqual((presentation['start'], presentation['location'], presentation['seat']), ('09:00', 'Room 5', 'C2'))
        self.assertNotIn('date', report)
        conflict, = [c for c in review['changes'] if c.get('slot_key') == 'report']
        first, second = [o['id'] for o in conflict['options']]
        with self.assertRaises(app.Problem):
            self.merge(review, first, second)
        result = self.merge(review, second)
        saved, = [r for r in result['exams'] if r['id'] == task['id']]
        self.assertEqual(saved['arrangements'][-1]['date'], '2026-12-26')
        notice, = [r for r in result['resources'] if r['kind'] == 'notice']
        self.assertIn(task['id'], notice['exam_ids'])
        self.assertIn('题型为填空与计算。', notice['zh'])
        for quiz in (r for r in result['exams'] if r['assessment_key'].startswith('quiz-')):
            self.assertNotIn('weight', quiz)
            self.assertEqual(quiz['component_weight'], '20%')
            self.assertEqual(quiz['component_rule'], '取最高六次。')
            self.assertIn('最后一道题', quiz['requirements'])
        again = self.preview()
        self.assertFalse([c for c in again['changes'] if c.get('exam_id') == task['id']])
        self.assertEqual({e['id'] for e in new}, {e['id'] for e in self.merge(again)['exams']})
        self.assertEqual(self.ask.call_count, 1)

    def test_invalid_step_evidence_does_not_discard_other_steps_or_invent_a_date(self):
        task = project()
        task['arrangements'][0]['fields']['online_url']['value'] = 'https://example.edu/missing'
        task['arrangements'][1]['times'][0]['date'] = '2026-12-27'
        task['arrangements'][2]['quote'] = 'made up room'
        checked = validate_result({'assessments': [task]},
            [{'id': 'H1', 'kind': 'handbook', 'body': PROJECT, 'title': 'Handbook'}])
        self.assertGreaterEqual(len(checked['warnings']), 3)
        proposal, draft, last = checked['assessments'][0]['arrangements']
        self.assertNotIn('online_url', proposal['fields'])
        self.assertFalse(draft['times'])
        self.assertEqual(len(last['times']), 2)

    def test_partial_refresh_and_manual_protection_are_per_step(self):
        saved = self.merge(self.preview())
        task, = [r for r in saved['exams'] if r.get('arrangements')]
        items = [dict(key=s['key'], label=s['label'], fields={}) for s in task['arrangements']]
        items[2]['fields'] = dict(seat='D3')
        self.save(id=task['id'], arrangements=items)
        def partial(*args, **kwargs):
            data = response(*args, **kwargs)
            p = next(r for r in data['assessments'] if r.get('arrangements'))
            p['arrangements'].pop(0)
            data['notices'][0].update(status='unrelated', targets=[], zh='')
            return data
        self.ask.side_effect = partial
        preview = self.preview('\nChanged handbook', '提交选题')
        self.assertFalse([c for c in preview['changes'] if c['kind']=='notice'])
        change, = [c for c in preview['changes'] if c.get('field') == 'seat']
        self.assertEqual(change['slot_key'], 'presentation')
        self.assertTrue(change['locked'])
        with self.assertRaises(app.Problem):
            self.merge(preview, change['id'])
        saved = self.merge(preview)
        task, = [r for r in saved['exams'] if r.get('arrangements')]
        self.assertEqual(task['arrangements'][2]['seat'], 'D3')
        self.assertEqual(task['arrangements'][0]['label'], '提交选题')
        self.assertNotIn('date', task['arrangements'][-1])
        self.assertIn(task['id'], next(r for r in saved['resources'] if r['kind']=='notice')['exam_ids'])
        preview = self.preview('\nChanged handbook', '提交选题')
        self.assertEqual(self.ask.call_count, 3)
        change, = [c for c in preview['changes'] if c.get('field') == 'seat']
        saved = self.merge(preview, change['id'], override=[change['id']])
        task, = [r for r in saved['exams'] if r.get('arrangements')]
        self.assertEqual(task['arrangements'][2]['seat'], 'C2')


    def test_manual_split_keeps_student_work_versions_and_independent_reminders(self):
        soon = (date.today()+timedelta(days=3)).isoformat()
        before = self.save(fields={'course':'MAT101', 'title':'课程项目', 'assessment_type':'项目',
                                   'date':soon, 'location':'Design studio', 'time_type':'fixed', 'start':'14:00'})
        key = before['saved_id']
        self.store.review(dict(id=key, etag=before['etag'], practice_mode='skip'))
        before = self.store.view()
        saved = self.save(id=key, arrangements=[
            dict(label='原型演示', fields={}),
            dict(label='提交附件', fields={'time_type':'deadline', 'date':soon, 'due_time':'16:30',
                 'location':'办公室', 'submission':'Learning Mall', 'release_note':'开课即发布'})])
        row, = saved['exams']
        first, second = row['arrangements']
        self.assertEqual((row['id'],row['practice_mode']), (key,'skip'))
        self.assertNotIn('location', row)
        self.assertEqual(first['location'], 'Design studio')
        self.assertIn('location', first['manual'])
        self.assertNotIn('location', row['manual'])
        self.assertNotEqual(first['key'], second['key'])
        self.assertEqual((first['reminders'],second['reminders']), ([7],[7]))
        with self.assertRaises(app.Problem) as stale:
            self.save(id=key, etag=before['etag'], fields={'scope':'old'})
        self.assertEqual(stale.exception.status, 409)
        with self.assertRaises(app.Problem):
            self.store.acknowledge(dict(id=key, etag=saved['etag'], window=7))
        updated = self.store.acknowledge(dict(id=key, etag=saved['etag'], slot_key=first['key'], window=7))
        a, b = updated['exams'][0]['arrangements']
        self.assertEqual((a['reminders'],b['reminders']), ([],[7]))
        keep = dict(key=b['key'], label=b['label'], fields={})
        with self.assertRaises(app.Problem):
            self.save(id=key, arrangements=[keep])
        with self.assertRaises(app.Problem):
            self.save(id=key, arrangements=[keep,keep])
        with self.assertRaises(app.Problem):
            self.save(id=key, fields={'date':soon})
        with self.assertRaises(app.Problem):
            self.save(id=key, arrangements=[{**keep, 'fields': {'title':'changed'}}],
                      removed_arrangements=[a['key']])
        self.assertEqual(self.store.view()['etag'], updated['etag'])
        after = self.save(id=key, arrangements=[keep], removed_arrangements=[a['key']])
        self.assertEqual(after['exams'][0]['arrangements'], [b])
        self.assertEqual(after['exams'][0]['practice_mode'], 'skip')

    def test_import_converting_an_existing_task_needs_an_explicit_decision(self):
        original = self.save(fields={'course':'MAT101', 'title':'课程项目', 'date':'2026-12-03',
                                     'time_type':'deadline', 'submission':'原入口'})
        key = original['saved_id']
        preview = self.preview()
        change, = [c for c in preview['changes'] if c['kind']=='arrangements']
        self.assertEqual(change['exam_id'], key)
        self.assertTrue(change['locked'])
        self.assertEqual(change['before'][0]['submission'], '原入口')
        with self.assertRaises(app.Problem):
            self.merge(preview, change['id'])
        conflict, = [c for c in preview['changes'] if c.get('slot_key')=='report']
        with self.assertRaises(app.Problem):
            self.merge(preview, conflict['options'][0]['id'])
        saved = self.merge(preview)
        task, = [e for e in saved['exams'] if e['id']==key]
        self.assertEqual(task['submission'], '原入口')
        self.assertNotIn('arrangements', task)
        preview = self.preview()
        change, = [c for c in preview['changes'] if c['kind']=='arrangements']
        saved = self.merge(preview, change['id'], override=[change['id']])
        task, = [e for e in saved['exams'] if e['id']==key]
        self.assertNotIn('submission', task)
        self.assertEqual(len(task['arrangements']), 4)
        self.assertEqual(task['arrangements'][0]['submission'], 'Learning Mall')

    def test_invalid_or_unsafe_entry_rejected_but_unusual_text_is_preserved(self):
        for value in ('javascript:alert(1)', 'file:///bad', 'https://john:secret@example.edu/',
                      'https://', 'https://example.edu/a b', 'https://\\example.edu/'):
            with self.subTest(value=value), self.assertRaises(app.Problem):
                self.save(fields={'course':'MAT101', 'title':'期末', 'online_url':value})
        rules = '可以携带自己绘制的图，最后一道题除外。\n跨学科班另见附件。'
        row, = self.save(fields={'course':'MAT101', 'title':'期末', 'requirements':rules})['exams']
        self.assertEqual(row['requirements'], rules)
        self.assertNotIn('date', row)
        self.assertNotIn('seat', row)


    def test_approved_series_shared_once_individual_times_and_notice_targets(self):
        first, second = quizzes()
        group = dict(key='quizzes', title='每周测验', attempt='normal', assessment_type='考试',
                     time_type='deadline', source='H1', quote='Weekly quizzes 20% total.',
                     fields={k:v for k,v in first['fields'].items() if k!='weight'},
                     occurrences=[{**{k:row[k] for k in ('key','quote','source','times')},
                                   'title':f'第 {i} 次随堂测验'} for i,row in enumerate([first,second], 1)])
        def grouped(messages, *args, **kwargs):
            data = offline(messages, *args, **kwargs)
            guide = data['assessments'][0]['source']
            data['assessments'].append(json.loads(json.dumps(group).replace('"H1"', json.dumps(guide))))
            data['notices'][0]['targets'] = ['quizzes', 'quiz-1']
            return data
        self.ask.side_effect = grouped
        saved = self.merge(self.preview())
        tasks = [r for r in saved['exams'] if r.get('component_id')]
        self.assertEqual(len(tasks),2)
        self.assertEqual(len({r['component_id'] for r in tasks}), 1)
        self.assertEqual([r['date'] for r in tasks], ['2026-12-03','2026-12-10'])
        self.assertEqual({r['component_weight'] for r in tasks}, {'20%'})
        self.assertNotIn('weight', tasks[0])
        doc = self.store.read()[0]
        self.assertEqual(len(doc['assessment_components']),1)
        self.assertNotIn('component_weight', doc['exams'][tasks[1]['id']])
        notice, = [r for r in saved['resources'] if r['kind']=='notice']
        self.assertEqual(notice['exam_ids'], [r['id'] for r in tasks])
        saved = self.save(id=tasks[1]['id'], fields={'requirements':'只有本次允许携带一张纸。'})
        self.assertEqual(len(self.store.read()[0]['assessment_components']),1)
        self.assertEqual(len({r['requirements'] for r in saved['exams'] if r.get('component_id')}),2)
        self.assertFalse([c for c in self.preview()['changes'] if c.get('field')=='component_weight'])

    def test_release_clock_is_not_the_deadline_or_a_third_time_type(self):
        values = dict(title='测验',course='CSE101',time_type='deadline',date='2026-12-23',
                      release_date='2026-12-23',release_time='08:30',due_time='11:30')
        saved = self.save(fields=values)
        self.assertEqual(saved['exams'][0]['release_time'], '08:30')
        with self.assertRaisesRegex(app.Problem, '发布时刻'):
            self.save(id=saved['saved_id'],fields={'due_time':'08:00'})
        with self.assertRaises(app.Problem):
            self.save(id=saved['saved_id'],fields={'release_time':'27:30'})
        self.assertEqual(self.store.view()['etag'], saved['etag'])


    def test_notice_date_variants_need_evidence_for_the_year(self):
        from school_analysis import dates_in, clocks_in
        self.assertEqual(list(dates_in('Oct. 23 (Friday), 2026')), ['2026-10-23'])
        self.assertEqual(list(clocks_in('from 9–11am')), ['09:00','11:00'])
        self.assertNotIn('23:00', list(clocks_in('11–1pm')))
        day = '2026-11-20'
        def check(short, long='20/Nov/2026', quote=None):
            sources = [{'id':'n', 'kind':'calendar', 'title':'Calendar', 'body':short},
                       {'id':'h', 'kind':'handbook', 'title':'Guide', 'body':long}]
            times = [dict(date=day, source='n', quote=quote or short, start='19:00')]
            if long:
                times.append(dict(date=day, source='h', quote=long))
            row = dict(key='quiz', title='小测', attempt='normal', time_type='fixed',
                       source='n',quote=short,times=times)
            return validate_result({'assessments':[row]},sources)
        short = 'Quiz at 7PM, November 20th (Friday).'
        result=check(short)
        self.assertFalse(result['warnings'])
        times=result['assessments'][0]['times']
        self.assertEqual(times[0]['values'], {'date':day, 'start':'19:00'})
        self.assertEqual([r['source_id'] for r in times[0]['basis']], ['n','h'])
        self.assertFalse(check(short, '')['assessments'][0]['times'])
        for text in ('Week commencing 20 Nov at 7PM', 'Released 20 Nov at 7PM',
                     '20 Nov at 7PM, 2025', 'Quiz on 21 Nov at 7PM'):
            with self.subTest(text=text):
                self.assertTrue(check(text)['warnings'])
        self.assertTrue(check('Quiz at 7PM, November 20th (Friday), 2025', quote='7PM, November 20th')['warnings'])


    def test_refresh_inserts_a_new_draft_without_replacing_existing_steps(self):
        def early(*args, **kwargs):
            data = response(*args, **kwargs)
            next(r for r in data['assessments'] if r.get('arrangements'))['arrangements'].pop(1)
            return data
        self.ask.side_effect = early
        before = self.merge(self.preview())
        task, = [r for r in before['exams'] if r.get('arrangements')]
        original = task['arrangements']
        self.ask.side_effect = response
        review = self.preview('\nDraft now required')
        addition, = [c for c in review['changes'] if c['kind']=='arrangements']
        self.assertFalse(addition['locked'])
        self.assertEqual([s['label'] for s in addition['after']], ['提交初稿'])
        after = self.merge(review)
        updated, = [r for r in after['exams'] if r.get('arrangements')]
        self.assertEqual(updated['id'], task['id'])
        slots = updated['arrangements']
        self.assertEqual([s['label'] for s in slots], ['提交选题','提交初稿','答辩','提交报告'])
        self.assertEqual(slots[:1]+slots[2:], original)
        self.assertEqual(slots[1]['due_time'], '14:00')

    def test_damaged_appointment_data_does_not_rewrite_a_file(self):
        saved = self.save(fields={'course':'ABC123','title':'项目'},
                          arrangements=[dict(label='提交',fields={}), dict(label='展示',fields={})])
        doc = self.store.read()[0]
        entries = doc['exams'][saved['saved_id']]['arrangements']
        entries[0]['key'] = entries[1]['key']
        raw = json.dumps(doc)
        self.store.path.write_text(raw)
        with self.assertRaises(app.Problem) as err:
            self.store.save(dict(id=saved['saved_id'],etag=saved['etag'],fields={'title':'new'}))
        self.assertEqual(err.exception.status,409)
        self.assertEqual(self.store.path.read_text(),raw)

