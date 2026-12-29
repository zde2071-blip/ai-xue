"""Regression coverage for overlap between the old timetable and school sync."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import server as app
from exam_store import Exams
from school_assessments import match, preview


class ExamIdentityTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root/'vault', CONFIG=root/'config/provider.json'))
        self.store = Exams(vars(app))
        self.old = dict(id='timetable', course='CSI101', title='期末', origin='ebridge',
                        date='2027-01-05', start='10:00', duration='2h', weight='70%',
                        manual=['question_types', 'weight'], question_types='手动核对题型',
                        date_end='2027-01-03', timing='第一考试周',
                        field_sources={'date_end': '课程手册与通知（AI 解析）', 'timing': '课程手册与通知（AI 解析）'},
                        references={'question_types': {'source': '讲义'}})
        self.new = dict(id='school', course='CSI 101', title='期末笔试', origin='school',
                        date='2027-01-05', start='10:00', end='12:00', weight='70%',
                        attempt='normal', manual=[], time_type='fixed', school_term='2627-S1',
                        assessment_key='final', references={'end': {'source': '考试表'}})
        self.proposal = {'key': 'final', 'fields': {'title': '期末笔试', 'attempt': 'normal', 'time_type': 'fixed'},
                         'references': {}, 'times': [{'values': {'date': '2027-01-05', 'start': '10:00'}}]}

    def seed(self, *rows, notices=()):
        app.write_json(self.store.path, {'version': 1, 'exams': {e['id']: e for e in rows},
                                         'resources': {n['id']: n for n in notices}})
        return self.store.path.read_bytes()

    def test_old_and_new_imports_share_one_exam_without_rewriting_sources(self):
        notice = dict(id='note', course='CSI101', kind='notice', review_status='related', exam_ids=['school'])
        before = self.seed(self.old, self.new, notices=[notice])
        view = self.store.view()
        exam, = view['exams']
        self.assertEqual(exam['question_types'], '手动核对题型')
        self.assertIn('weight', exam['manual'])
        self.assertEqual(exam['end'], '12:00')
        self.assertNotIn('date_end', exam)
        self.assertEqual(exam['references']['question_types']['source'], '讲义')
        self.assertEqual(exam['references']['end']['source'], '考试表')
        self.assertEqual(view['resources'][0]['exam_ids'], [exam['id']])
        self.assertEqual(self.store.path.read_bytes(), before)
        self.assertEqual(exam['assessment_key'], 'final')
        saved = self.store.save(dict(id=exam['id'], etag=view['etag'], fields={'date': '2027-01-06', 'end': ''}))
        edited, = saved['exams']
        self.assertEqual((edited['date'], edited['end']), ('2027-01-06', ''))
        self.assertEqual(self.store.view()['resources'][0]['exam_id'], edited['id'])
        self.assertEqual(len(json.loads(self.store.path.read_bytes())['exams']), 2)
        with self.assertRaises(app.Problem) as conflict:
            self.store.save(dict(id=exam['id'], etag=view['etag'], fields={'date': '2027-01-07'}))
        self.assertEqual(conflict.exception.status, 409)

    def test_different_sittings_and_manual_entries_remain_independent(self):
        for changes in [{'date': '2027-01-06'}, {'course': 'CSI102'}, {'start': '14:00', 'end': '16:00'},
                        {'attempt': 'resit'}, {'title': '期末口试'}, {'title': '期末报告'},
                        {'time_type': 'deadline'}, {'origin': 'manual'}, {'weight': '30%'}]:
            with self.subTest(changes):
                self.seed(self.old, {**self.new, **changes})
                self.assertEqual(len(self.store.view()['exams']), 2)
        self.seed({**self.old, 'school_term': '2526-S1'}, self.new)
        self.assertEqual(len(self.store.view()['exams']), 2)
        self.seed(self.old, self.new, {**self.new, 'id': 'other', 'assessment_key': 'final-2'})
        self.assertEqual(len(self.store.view()['exams']), 3)

    def test_unrelated_same_day_and_new_external_changes_are_visible(self):
        self.seed(self.old, self.new, {**self.new, 'id': 'oral', 'title': '期末口试', 'assessment_key': 'oral'})
        view = self.store.view()
        self.assertEqual(len(view['exams']), 2)
        final = next(e for e in view['exams'] if e['assessment_key'] == 'final')
        saved = self.store.save(dict(id=final['id'], etag=view['etag'], fields={'scope': 'Unit 2'}))
        disk = app.read_json(self.store.path)
        disk['exams'][final['merged_from']]['date'] = '2027-01-07'
        app.write_json(self.store.path, disk)
        with self.assertRaises(app.Problem) as conflict:
            self.store.save(dict(id=final['id'], etag=saved['etag'], fields={'scope': 'Unit 3'}))
        self.assertEqual(conflict.exception.status, 409)
        self.assertEqual(len(self.store.view()['exams']), 3)

    def test_handbook_quiz_ordinals_and_deadlines_stay_distinct(self):
        old = dict(id='handbook', origin='handbook', course='MAT101', title='随堂测验 2',
                   date='2026-11-04', start='10:00', weight='20%', manual=[])
        new = dict(id='quiz', origin='school', course='MAT101', title='第二次随堂测验',
                   date='2026-11-04', start='10:00', weight='20%', manual=[], assessment_key='quiz-2')
        self.seed(new, old)
        self.assertEqual(len(self.store.view()['exams']), 1)
        self.seed(new, {**old, 'title': '随堂测验 1'})
        self.assertEqual(len(self.store.view()['exams']), 2)
        self.seed({**new, 'location': 'Room A'}, {**old, 'location': 'Room B'})
        self.assertEqual(len(self.store.view()['exams']), 2)
        old.update(title='随堂测验 1', timing='本周截止', start='', end='20:00', reviewed={'lesson': True})
        new.update(title='随堂测验', assessment_key='quiz', time_type='deadline', start='', due_time='20:00')
        self.seed(new, old)
        view = self.store.view()
        quiz, = view['exams']
        self.assertEqual((quiz['id'], quiz['due_time']), ('handbook', '20:00'))
        self.assertFalse(quiz.get('end'))
        self.store.save(dict(id=quiz['id'], etag=view['etag'], fields={'scope': 'Week 1'}))

    def test_workspace_stays_accessible_and_distinct_histories_are_never_discarded(self):
        self.seed(self.old, self.new)
        for keys in (['school'], ['timetable'], ['school', 'timetable']):
            app.write_json(app.VAULT/'备考.json', {'courses': {}, 'workspaces': {k: {'papers': []} for k in keys}})
            self.assertEqual({e['id'] for e in self.store.view()['exams']}, set(keys))

    def test_sync_matches_the_legacy_final_and_never_turns_a_resit_into_a_final(self):
        for title in ('期末', '期末考试', 'Final Exam', '期末考试（笔试）'):
            old = {**self.old, 'title': title}
            self.assertIs(match([old], 'CSI101', '2627-S1', self.proposal, set()), old)
        for title in ('期末补考', '期末口试', '期末报告', 'Final Presentation', 'Final Exam (Re-sit)'):
            row = {**self.old, 'title': title}
            self.assertIsNone(match([row], 'CSI101', '2627-S1', self.proposal, set()))
        self.seed(self.old, self.new)
        doc, rows, *_ = self.store.read()
        doc['school_stage'] = {'courses': {'CSI101': {'term': '2627-S1', 'fingerprint': 'same'}}}
        doc['school_analysis'] = {'CSI101': {'assessments': [self.proposal], 'notices': {}, 'fingerprint': 'same'}}
        changes, bindings, warnings = preview(doc, rows)
        self.assertFalse(changes)
        self.assertFalse(warnings)
        self.assertEqual(list(bindings), [rows[0]['id']])

    def test_calendar_preference_is_local_and_does_not_touch_exams(self):
        raw = self.seed(self.old)
        before = self.store.view()
        self.assertFalse(before['show_resits'])
        for show in (True, False):
            result = app.route_post('/api/exams/calendar-filter', {'show_resits': show})
            self.assertIs(result['show_resits'], show)
            view = Exams(vars(app)).view()
            self.assertIs(view['show_resits'], show)
            self.assertEqual(view['etag'], before['etag'])
            self.assertEqual(self.store.path.read_bytes(), raw)
        for invalid in (1, 'true', None):
            with self.assertRaises(app.Problem):
                app.route_post('/api/exams/calendar-filter', {'show_resits': invalid})
