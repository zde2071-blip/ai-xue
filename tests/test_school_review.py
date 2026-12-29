"""School review decisions, including retries against stored originals."""
from pathlib import Path
from datetime import date
import base64
import io
import tempfile
import unittest
from unittest.mock import patch

import server as app
from exam_store import Exams
from school_review import organize
from tests.test_school_pipeline import packet, offline


class Projection(unittest.TestCase):
    def setUp(self):
        self.ref = dict(source_id='handbook', source='Handbook', evidence='English original')
        self.row = dict(id='exam', course='MAT101', title='期末考试', manual=[], references={})
        self.doc = {'resources': {}, 'school_analysis': {}}

    def decision(self, key, before, after, **flags):
        self.row.update({key: before})
        self.row['references'][key] = self.ref
        c = dict(kind='field', id='delta', exam_id='exam', course='MAT101', field=key,
                 before=before, after=after, **self.ref)
        c.update(flags)
        return organize(self.doc, [self.row], [c], {})[0]

    def test_same_quote_does_not_entitle_an_unfamiliar_edit_to_hide(self):
        self.assertFalse(self.decision('scope', '全部学习成果（A、B）。', '全部课程学习成果（A、B）。'))
        self.assertFalse(self.decision('requirements', '禁止使用AI。', '禁止使用人工智能（AI）。'))
        for key, before, after in (
            ('scope', '全部学习成果（A、B、C、D）。', '全部学习成果（A、B、C、E）。'),
            ('scope', '第1至第9周课程全部知识', '第1至10周课程全部知识'),
            ('requirements', '允许使用AI。', '禁止使用AI。'),
            ('requirements', '禁止使用AI。', '禁止使用AI和词典。'),
            ('location', 'North Hall, Room 111', 'South Hall, Room 111'),
            ('location', '共设5个机房，个人考场由e-Bridge分配', '共设6个机房，个人考场由e-Bridge分配'),
            ('submission', '仅在机房电脑使用 SEB 考试', '仅在个人电脑使用 SEB 考试'),
            ('submission', 'Learning Mall 及纸质原件', 'Learning Mall'),
            ('title', '补考笔试', '补考面试'),
        ):
            with self.subTest(field=key):
                self.assertTrue(self.decision(key, before, after))
        for diff in ({'locked': True}, {'source_id': 'different'}, {'evidence': 'Different evidence'}):
            self.assertTrue(self.decision('scope', '全部学习成果', '全部课程学习成果', **diff))
        self.row['date'] = '2027-03-16'
        self.assertTrue(self.decision('timing', '第3周，星期二。', '第3周，3月16日星期二。第二场改到3月17日。'))

    def test_amendment_keeps_original_and_recheck_does_not_repeat_it(self):
        original = '考试必须使用学校电脑。不得携带电子设备。'
        proposed = original + '迟到者无法入场。'
        change, = self.decision('requirements', original, proposed)
        self.assertEqual(change['addition'], '迟到者无法入场。')
        self.assertEqual(change['after'], original + '\n迟到者无法入场。')
        self.row['references']['requirements'] = {**self.ref, 'amendment': change['amendment']}
        self.row['requirements'] = change['after']
        incoming = {**change, 'before': change['after'], 'after': proposed}
        self.assertFalse(organize(self.doc, [self.row], [incoming], {})[0])
        incoming.update(after=proposed+'请携带身份证明。', locked=True)
        self.assertTrue(organize(self.doc, [self.row], [incoming], {})[0][0]['locked'])

    def test_only_identical_notice_and_same_targets_go_to_log(self):
        r = {'id': 'notice', 'kind': 'notice', 'course': 'MAT101', 'review_status': 'related',
             'title': 'Final exam', 'body': 'Bring ID', 'zh': '携带证件', 'exam_ids': ['exam']}
        self.doc['resources'][r['id']] = r
        c = {'kind': 'notice', 'title': r['title'], 'course': r['course'], 'id': 'change',
             'evidence': r['body'], 'after': dict(id=r['id'], status='related', zh='请携带证件', exam_ids=['exam'])}
        def diff():
            return organize(self.doc, [self.row], [c], {})
        self.assertFalse(diff()[0])
        self.assertEqual(diff()[1][0]['kind'], 'translation')
        c['after']['exam_ids'] = ['other']
        self.assertTrue(diff()[0])
        c['after']['exam_ids'] = ['exam']
        r['previous'] = {'body': 'Old text'}
        self.assertTrue(diff()[0])
        self.assertEqual(r['zh'], '携带证件')

    def test_a_paired_total_never_swallows_a_manual_component(self):
        props = {'kind': 'field', 'course': 'MAT101', 'exam_id': 'exam', 'before': '', **self.ref}
        name = dict(props, field='component', id='name', after='实验')
        total = dict(props, field='component_weight', id='total', after='40%')
        def diff():
            return organize(self.doc, [self.row], [name, total], {})[0]
        self.assertEqual(diff(), [{**total, 'component_change': name}])
        name.update(locked=True)
        self.assertEqual(diff(), [name, total])
        name.update(locked=False)
        total.update(locked=True)
        self.assertEqual(diff(), [name, total])


class ReviewRound(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root/'vault', CONFIG=root/'local/provider.json'))
        self.store = Exams(vars(app))
        self.enterContext(patch.object(app, 'active_ai', return_value={'connected': True}))
        self.ask = self.enterContext(patch.object(app, 'ask', side_effect=offline))

    def state(self):
        view = self.store.view()
        return dict(stage=view['school_review']['stage'], etag=view['etag'])

    def post(self, route, **data):
        return app.route_post('/api/schools/' + route, data)

    def stage(self, raw=None):
        return self.post('stage', etag=self.store.read()[2], snapshot=raw or packet())

    def test_postponed_date_survives_other_updates_and_stale_preview_is_rejected(self):
        self.stage()
        self.post('ai-analyze', course='MAT101', **self.state())
        review = self.post('preview', **self.state())
        conflict, = [c for c in review['changes'] if c.get('options')]
        selected = [c['id'] for c in review['changes'] if not c.get('options')]
        with self.assertRaises(app.Problem):
            self.post('merge', **review, selected=selected, postponed=selected)
        saved = self.post('merge', **review, selected=selected, postponed=[conflict['id']])
        self.assertTrue(saved['school_review']['pending'])
        self.assertFalse(next(e for e in saved['exams'] if e['assessment_key']=='final').get('date'))
        with self.assertRaises(app.Problem) as conflict_error:
            self.post('merge', **review, selected=selected)
        self.assertEqual(conflict_error.exception.status, 409)
        again = self.post('preview', **self.state())
        pending, = again['changes']
        self.assertEqual(pending['kind'], 'schedule')
        result = self.post('merge', **again, selected=[pending['options'][0]['id']])
        self.assertEqual(next(e for e in result['exams'] if e['assessment_key']=='final')['date'], '2027-01-13')
        self.assertFalse((result['school_review'] or {}).get('pending'))
        self.assertFalse(result['school_report']['awaiting_ai'])

    def test_only_incomplete_courses_can_be_retried_after_confirmation(self):
        self.stage()
        self.assertFalse(self.store.view()['school_review']['pending'])
        view = self.post('preview', **self.state())
        self.assertEqual(view['school_report']['awaiting_ai'], ['MAT101'])
        result = self.post('merge', **view, selected=[])
        self.assertTrue(result['school_review']['retry'])
        self.assertFalse(result['school_review']['pending'])
        self.ask.assert_not_called()
        self.post('ai-analyze', course='MAT101', retry=True, **self.state())
        self.assertTrue(self.store.view()['school_review']['pending'])
        calls = self.ask.call_count
        with self.assertRaises(app.Problem):
            self.post('ai-analyze', course='MAT101', retry=True, **self.state())
        self.assertEqual(self.ask.call_count, calls)
        view = self.post('preview', **self.state())
        self.assertTrue(view['changes'])
        self.assertFalse(view['school_report']['awaiting_ai'])

    def test_expired_paper_session_cannot_keep_verified_exam_in_the_update_queue(self):
        raw = packet()
        raw['etd'].update(catalog='/SearchDetail/exams', partial=True, lookups={'MAT099':'done', 'MAT101':'session'})
        self.stage(raw)
        self.post('ai-analyze', course='MAT101', **self.state())
        review = self.post('preview', **self.state())
        self.assertTrue(self.store.view()['school_review']['pending'])
        selection = [r['options'][0]['id'] if r.get('options') else r['id'] for r in review['changes']]
        today = date(2027, 1, 9)
        with patch('school_assessments.date') as clock:
            clock.today.return_value = today
            self.post('merge', **review, selected=selection)
        view = self.store.view(today)
        final = next(r for r in view['exams'] if r.get('assessment_key') == 'final')
        self.assertEqual(final['reminders'], [])
        self.assertTrue(view['check_partial'])
        self.assertTrue(view['school_review']['retry'])
        self.assertFalse(view['school_review']['pending'])
        self.stage(raw)
        self.assertFalse(self.post('preview', **self.state())['changes'])
        self.assertFalse(self.store.view(today)['school_review']['pending'])

    def test_legacy_report_skips_only_unlisted_course_and_unambiguous_welcome_downloads(self):
        from copy import deepcopy
        from school_review import report_view
        def entry(key, section, title):
            return {'id': key, 'kind': 'material', 'course': 'MAT101', 'title': title,
                    'section': section, 'download': 'failed'}
        resources = {'a': entry('a', 'Welcome!', 'Links'), 'b': entry('b', 'Welcome!', 'Notes'),
                     'c': entry('c', 'Week 1', 'Notes'), 'd': entry('d', 'Week 2', 'Slides')}
        errors = [{'course':'MAT101','title':title} for title in ('Links','Notes','Slides')]
        errors.append({'course':'MAT101','title':'Notes','id':'b'})
        doc = {'resources':resources, 'school_stage':{'id':'stage', 'bridge_courses':['CHE101']},
               'school_report':{'ebridge':{'enrollments':[{'course':'MAT101'}]},
                   'pending':['MAT101','EXT008','CHE101'], 'unmatched':3,
                   'downloads':{'errors':errors,'failed':4, 'saved':20}}}
        original = deepcopy(doc)
        report = report_view(doc)
        self.assertEqual(report['pending'], ['MAT101','CHE101'])
        self.assertEqual(report['unmatched'], 2)
        self.assertEqual(report['downloads'], {'errors':errors[1:3],'failed':2,'saved':20})
        self.assertEqual(doc, original)
        doc['school_report']['ebridge'] = None
        self.assertEqual(report_view(doc)['pending'], ['MAT101','EXT008','CHE101'])

    def test_retry_cancellation_leaves_previous_choices_available(self):
        self.stage()
        self.post('ai-analyze', course='MAT101', **self.state())
        old = self.post('preview', **self.state())
        self.post('cancel', stage=old['stage'], retry=True)
        replay = self.post('preview', **self.state())
        self.assertNotEqual(replay['stage'], old['stage'])
        self.assertEqual(replay['changes'], old['changes'])
        with self.assertRaises(app.Problem):
            self.post('merge', **old, selected=[])

    def test_etd_retry_is_confined_to_failed_codes_and_preserves_existing_hits(self):
        raw = packet()
        raw['etd'].update(catalog='/SearchDetail/exams', partial=True, lookups={'MAT099':'done', 'MAT101':'session'})
        self.stage(raw)
        preview = self.post('preview', **self.state())
        self.assertEqual(preview['etd_retry'], {'MAT101':'session'})
        original = self.store.read()[0]['etd_settings']['MAT101']['results']['MAT099']
        self.assertEqual(original['count'], 1)
        payload = {'catalog':'/SearchDetail/exams', 'papers':[], 'lookups':{'MAT099':'done'}}
        with self.assertRaises(app.Problem):
            self.post('etd', action='retry', etd=payload, **self.state())
        payload.update(lookups={'MAT101':'done'})
        response = self.post('etd', action='retry', etd=payload, **self.state())
        self.assertEqual(response['downloads'], [])
        latest = self.post('preview', **self.state())
        self.assertFalse(latest['etd_retry'])
        self.assertFalse(latest['school_report']['etd']['partial'])
        self.assertEqual(latest['school_report']['etd']['papers'], 1)
        self.assertEqual(self.store.read()[0]['etd_settings']['MAT101']['results']['MAT099'], original)
        self.ask.assert_not_called()

    def test_originals_retry_checks_the_failed_subset_and_preserves_totals(self):
        from pypdf import PdfWriter
        writer = PdfWriter()
        writer.add_blank_page(width=100, height=100)
        out = io.BytesIO()
        writer.write(out)
        rows = self.stage()['downloads']
        def save(row):
            saved = self.post('material', id=row['id'], etag=self.state()['etag'],
                              attachment={'filename':'Problem.pdf', 'file':base64.b64encode(out.getvalue()).decode()})
            return {'id': row['id'], 'items': [saved['item']], 'state': 'saved'}
        receipt = save(rows[0])
        data = self.post('downloads', receipts=[receipt, {'id':rows[1]['id'], 'state':'failed', 'reason':'timeout'}],
                         **self.state())
        self.assertEqual((data['saved'], data['failed']), (1,1))
        queue = self.post('etd', action='retry-downloads', **self.state())['downloads']
        self.assertEqual([r['id'] for r in queue], [rows[1]['id']])
        with self.assertRaises(app.Problem):
            self.post('downloads', receipts=[receipt], **self.state())
        data = self.post('downloads', receipts=[save(queue[0])], **self.state())
        self.assertEqual((data['saved'], data['failed'], data['errors']), (2,0,[]))
        self.ask.assert_not_called()
