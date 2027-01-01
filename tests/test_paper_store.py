import base64
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import server as app
from tests.study_fixture import complete_lecture
from paper_store import Rounds
from exam_store import Exams
from preparation import Preparation

FIRST = {'type': 'single', 'prompt': 'Choose four', 'options': ['4', '5'], 'answer': [0], 'explanation': 'Key explanation'}
SECOND = {'type': 'written', 'prompt': 'Explain your reasoning.'}


class PaperCases(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root / 'vault', CONFIG=root / 'config' / 'provider.json'))
        exams = Exams(vars(app))
        self.exam = exams.save({'etag': exams.view()['etag'], 'fields': {'course': 'MAT101', 'title': 'Final'}})['saved_id']
        self.store = Rounds(vars(app))
        self.view = self.store.view(self.exam)
        self.create([FIRST, SECOND])

    def act(self, action, **kwargs):
        self.view = app.route_post('/api/practice', {'exam_id': self.exam, 'action': action, 'etag': self.view['etag'], **kwargs})
        return self.view

    def create(self, questions):
        self.act('paper', paper={'title': '2025 Final', 'questions': questions})
        self.paper, = self.view['papers']
        self.qids = [q['id'] for q in self.paper['questions']]

    def start(self):
        self.act('start', paper_id=self.paper['id'], paper_version=self.paper['version'], minutes=90)
        self.draft, = self.view['drafts']
        self.draft_args = {k: self.draft[k] for k in ('id', 'paper_version')}

    def submit(self, correct=False):
        self.start()
        self.act('submit', **self.draft_args, answers={self.qids[0]: [0 if correct else 1], self.qids[1]: 'Explanation'},
                 review={self.qids[0]: {'starred': True, 'note': 'Doubt'}})
        self.attempt = self.view['attempts'][-1]

    def retry(self, hinted):
        self.act('retry', attempt_id=self.attempt['id'], question_id=self.qids[0])
        draft, = self.view['drafts']
        self.assertEqual(self.view['attempts'], [])
        self.assertEqual(len(draft['paper']['questions']), 1)
        args = {k: draft[k] for k in ('id', 'paper_version')}
        if hinted:
            self.assertEqual(self.act('hint', **args)['hint']['answer'], [0])
        self.act('submit', **args, answers={self.qids[0]: [0]}, hinted=not hinted)

    def test_local_regroup_respects_selected_papers_and_doubt_filter(self):
        self.submit(correct=True)
        ids = [self.paper['id']]
        with patch.object(app,'ask',side_effect=AssertionError('local grouping must not use AI')):
            for params in ({'paper_ids':[]}, {'paper_ids':['other']}, {'paper_ids':ids,'kinds':['wrong']},
                           {'paper_ids':ids,'kinds':['invalid']}):
                with self.subTest(params=params), self.assertRaises(app.Problem):
                    self.act('mistake_paper', **params)
            result = self.act('mistake_paper', paper_ids=ids, kinds=['doubtful'], custom_title='存疑原题')
            target = next(p for p in result['papers'] if p['id']==result['created'])
            self.assertEqual(target['title'], '存疑原题')
            self.assertEqual([q['prompt'] for q in target['questions']], [FIRST['prompt']])
            self.assertNotIn('answer', target['questions'][0])

    def test_mistake_paper_can_be_submitted_reviewed_and_redone(self):
        with self.assertRaisesRegex(Exception, '还没有错题或存疑题'):
            self.act('mistake_paper')
        self.submit()
        self.act('judge', attempt_id=self.attempt['id'], question_id=self.qids[1], correct=True)
        self.act('finish_review', attempt_id=self.attempt['id'])
        self.start()
        self.assertTrue(self.draft['has_attempt'])
        self.assertEqual(self.view['attempts'], [])
        source_ids = self.qids[:]
        created = self.act('mistake_paper')['created']
        self.paper = next(p for p in self.view['papers'] if p['id'] == created)
        self.assertEqual(self.view['shelf'][-1], created)
        q, = self.paper['questions']
        self.assertNotIn(q['id'], source_ids)
        self.submit_mistake_round(created, q['id'], 1, has_attempt=False)
        self.act('finish_review', attempt_id=self.view['attempts'][-1]['id'])
        self.assertIn(created, self.view['review_notes'])
        from exam_progress import practiced
        exam, _, item = self.store.load(self.exam)
        self.assertEqual(practiced(exam, item)[0]['count'], 2)
        self.submit_mistake_round(created, q['id'], 0, has_attempt=True)
        second = self.act('mistake_paper')['created']
        self.assertEqual(len(next(p for p in self.view['papers'] if p['id'] == second)['questions']), 1)

    def submit_mistake_round(self, key, qid, option, *, has_attempt):
        self.act('start', paper_id=key, paper_version=self.paper['version'], untimed=True)
        draft = next(d for d in self.view['drafts'] if d['paper_id'] == key)
        self.assertEqual(draft['has_attempt'], has_attempt)
        self.assertNotIn('answer', draft['paper']['questions'][0])
        self.act('submit', id=draft['id'], paper_version=draft['paper_version'], answers={qid: [option]})
        self.assertEqual(self.view['attempts'][-1]['questions'][0]['correct'], option == 0)

    def test_add_same_named_papers_keeps_each_attempt_and_repeated_delivery_is_safe(self):
        self.submit()
        fields = dict(paper={'title':'2025 Final','questions':[SECOND]}, add_to_shelf=True, as_new=True)
        second = self.act('paper', **fields)['created']
        self.assertNotEqual(self.paper['id'], second)
        self.assertEqual(self.view['shelf'], [self.paper['id'], second])
        self.assertEqual(self.act('paper', **fields)['created'], second)
        self.assertEqual(len(self.view['papers']), 2)
        self.assertEqual([len(p['questions']) for p in self.view['papers']], [2, 1])
        self.assertEqual(self.view['attempts'][0]['paper_id'], self.paper['id'])

    def test_exam_shelf_ids_are_independent_from_category_and_keep_attempts(self):
        past = self.paper['id']
        self.assertEqual(self.view['shelf'], [])
        groups = [('past', '2025 Resit'), ('sample', 'Sample A'), ('sample', 'Sample B'),
                  ('classroom', 'Tutorial 1'), ('classroom', 'Tutorial 2')]
        ids = [self.act('paper', paper={'title': title, 'category': category, 'questions': [FIRST]})['created']
               for category, title in groups]
        self.assertEqual(self.view['shelf'], [])
        self.act('shelf', paper_ids=[past, *ids, past])
        self.assertEqual(self.store.view(self.exam)['shelf'], [past, *ids])
        self.act('shelf', paper_ids=[ids[1]], remove=True)
        self.assertNotIn(ids[1], self.view['shelf'])
        self.assertIn(ids[2], self.view['shelf'])
        self.assertEqual(len(self.view['papers']), 6)
        version = self.view['etag']
        with self.assertRaisesRegex(Exception, '本场考试'):
            self.act('shelf', paper_ids=[ids[1], 'unknown'])
        self.assertEqual(self.store.view(self.exam)['etag'], version)
        self.start()
        with self.assertRaisesRegex(Exception, '请先完成'):
            self.act('shelf', paper_ids=[past], remove=True)
        self.act('submit', **self.draft_args, answers={self.qids[0]: [1]}, review={})
        self.act('shelf', paper_ids=[past], remove=True)
        self.assertNotIn(past, self.view['shelf'])
        self.assertEqual(len(self.view['attempts']), 1)
        self.act('shelf', paper_ids=[past])
        self.assertEqual(len(self.view['attempts']), 1)
        with self.assertRaisesRegex(Exception, '已在别处更新'):
            self.store.action(dict(action='shelf', paper_ids=[ids[1]], exam_id=self.exam, etag=version))

    def test_shelf_migration_does_not_mix_assessments_or_rewrite_on_read(self):
        self.start()
        exam, doc, item = self.store.load(self.exam)
        item.pop('paper_shelf', None)
        self.store.write(doc)
        legacy = self.store.prep.path.read_bytes()
        self.assertEqual(self.store.view(self.exam)['shelf'], [self.paper['id']])
        self.assertEqual(legacy, self.store.prep.path.read_bytes())
        exams = Exams(vars(app))
        other = exams.save({'etag': exams.view()['etag'], 'fields': {'course': 'MAT101','title':'Quiz'}})['saved_id']
        self.assertEqual(self.store.view(other)['shelf'], [])
        with self.assertRaisesRegex(Exception, '本场考试'):
            self.store.action(dict(action='shelf', paper_ids=[self.paper['id']], exam_id=other,
                                   etag=self.store.view(other)['etag']))

    def test_insertion_stability_restore_old_version_and_redaction(self):
        old = self.qids
        self.start()
        self.act('draft', **self.draft_args, answers={old[0]: [0]}, index=1, review={old[1]: {'starred': True}})
        self.create([{'type': 'blank', 'prompt': 'New item'}, {**FIRST, 'answer': [1]}, SECOND])
        self.assertEqual(old, self.qids[1:])
        restored = Rounds(vars(app)).view(self.exam)
        self.assertEqual(restored['drafts'][0]['answers'], {old[0]: [0]})
        self.assertEqual(restored['drafts'][0]['index'], 1)
        self.assertEqual(len(restored['drafts'][0]['paper']['questions']), 2)
        self.assertTrue(restored['drafts'][0]['review'][old[1]]['starred'])
        for getter in (lambda: restored, lambda: Preparation(vars(app)).view(), lambda: Preparation(vars(app)).context(self.exam)):
            self.assertNotIn('Key explanation', str(getter()))
        self.act('submit', **self.draft_args, answers={old[0]: [0]})
        saved, = self.view['attempts']
        self.assertEqual(saved['correct'], 1)
        self.assertEqual(saved['paper_version'], self.draft['paper_version'])
        self.assertNotEqual(saved['paper_version'], self.paper['version'])
        self.start()
        self.assertNotIn('Key explanation', str(self.view))
        self.assertNotIn('Key explanation', str(Preparation(vars(app)).view()))
        self.assertNotIn('Key explanation', str(Preparation(vars(app)).context(self.exam)))

    def test_server_deadline_forbids_late_answers_and_archives_once(self):
        with patch('paper_store.current_time', return_value=1000):
            self.start()
            self.assertEqual(self.draft['deadline_ms'], 5401000)
            self.act('draft', **self.draft_args, answers={self.qids[0]: [1]})
        with patch('paper_store.current_time', return_value=5401001):
            self.act('submit', **self.draft_args, answers={self.qids[0]: [0]})
        self.act('submit', **self.draft_args, etag='stale')
        attempt, = self.view['attempts']
        self.assertEqual(attempt['correct'], 0)
        self.assertTrue(attempt['expired'])
        self.assertEqual(self.view['drafts'], [])

    def test_stale_draft_duplicate_click_bad_version_and_shape(self):
        self.start()
        etag = self.view['etag']
        with self.assertRaises(app.Problem):
            self.start()
        for payload in ({'index': 7}, {'review': {'alien': {}}}, {'answers': {self.qids[0]: [False]}},
                        {'answers': {self.qids[1]: 'x'*12001}}, {'paper_version': 'wrong'}):
            with self.assertRaises(app.Problem):
                self.act('draft', **{**self.draft_args, **payload})
        self.act('draft', **self.draft_args, answers={self.qids[0]: [0]})
        with self.assertRaises(app.Problem) as caught:
            self.act('draft', **self.draft_args, answers={}, etag=etag)
        self.assertEqual(caught.exception.status, 409)
        with self.assertRaises(app.Problem):
            self.act('hint', **self.draft_args)
        self.act('submit', **self.draft_args, answers={self.qids[0]: [0]})
        self.act('submit', **self.draft_args, answers={}, etag=etag)
        self.assertEqual(len(self.view['attempts']), 1)
        self.assertEqual(self.view['attempts'][0]['correct'], 1)

    def test_review_progress_is_derived_from_distinct_attempts(self):
        self.submit()
        before = self.attempt
        self.act('understood', attempt_id=before['id'], question_id=self.qids[0])
        self.assertEqual(self.view['review'][0]['status'], 'understood')
        self.assertEqual(self.view['review'][0]['independent'], 0)
        self.retry(True)
        self.assertEqual(self.view['review'][0]['status'], 'hinted')
        self.retry(False)
        self.assertEqual(self.view['review'][0]['status'], 'independent')
        self.submit(True)
        row = self.view['review'][0]
        self.assertEqual((row['independent'], row['hinted'], row['full_rounds'], row['redos']), (2, 1, 2, 2))
        self.assertTrue(row['flagged'])
        self.assertEqual(self.view['attempts'][0], before)
        self.assertEqual(self.attempt['round'], 2)
        self.assertEqual(len({a['id'] for a in self.view['attempts']}), 4)
        self.assertEqual(self.view['attempts'][0]['review'][self.qids[0]]['note'], 'Doubt')

    def test_no_hint_fabricated_and_sidecar_becomes_explicit_retry_only_hint(self):
        self.submit()
        fields = {'question_id':self.qids[1], 'attempt_id':self.attempt['id']}
        self.act('retry', **fields)
        draft, = self.view['drafts']
        self.assertFalse(draft['hint_available'])
        args = {k:draft[k] for k in ('id','paper_version')}
        with self.assertRaises(app.Problem):
            self.act('hint', **args)
        self.assertFalse(self.store.view(self.exam)['drafts'][0]['hinted'])
        self.act('submit', **args, answers={})
        self.act('cause', text='Use the right denominator', **fields)
        self.act('retry', **fields)
        draft, = self.view['drafts']
        self.assertTrue(draft['hint_available'])
        self.assertNotIn('Use the right denominator',str(self.view))
        args = {k:draft[k] for k in ('id','paper_version')}
        hint=self.act('hint', **args)['hint']
        self.assertEqual(hint['explanation'],'Use the right denominator')
        self.assertNotIn('response',hint)
        self.act('submit', **args, answers={self.qids[1]:'New result'})
        self.act('judge', attempt_id=args['id'], question_id=self.qids[1], correct=True)
        self.assertEqual(self.view['review'][1]['hinted'],1)
        self.assertEqual(self.view['review'][1]['independent'],0)

    def test_self_mark_only_ungraded_and_answered(self):
        self.submit()
        with self.assertRaises(app.Problem):
            self.act('judge', attempt_id=self.attempt['id'], question_id=self.qids[0], correct=True)
        self.act('judge', attempt_id=self.attempt['id'], question_id=self.qids[1], correct=True)
        self.assertTrue(self.view['review'][1]['attempts'][0]['self_marked'])
        self.assertIsNone(self.view['attempts'][0]['questions'][1]['correct'])
        self.start()
        self.act('submit', **self.draft_args, answers={})
        with self.assertRaises(app.Problem):
            self.act('judge', attempt_id=self.view['attempts'][-1]['id'], question_id=self.qids[1], correct=True)

    def test_cause_attaches_to_same_course_without_changing_markdown(self):
        self.submit()
        c = app.seed_demo()
        c.update(course_label='MAT101', tags={'course': 'MAT101'})
        app.save_course(c)
        app.get_lesson(c, c['active'])
        c = app.course_command(c['id'], 'complete', {'block_id': c['active']})
        note = app.finish(complete_lecture(c), {})['note']
        path = Path(note['path'])
        target = {'course_id': c['id'], 'note_id': note['id'], 'etag': note['etag'], 'page': 2}
        data = {'attempt_id': self.attempt['id'], 'question_id': self.qids[0], 'target': target}
        self.act('cause', text='Wrong definition', **data)
        self.assertEqual(path.read_text(), note['content'])
        self.assertEqual(self.view['review'][0]['target']['page'], 2)
        self.assertEqual(app.get_note(c['id'], note['id'])['causes'][0]['text'], 'Wrong definition')
        self.start()
        self.assertEqual(app.get_note(c['id'], note['id'])['causes'], [])
        self.act('submit', **self.draft_args, answers={})
        self.assertEqual(app.get_note(c['id'], note['id'])['causes'][0]['text'], 'Wrong definition')
        next((app.VAULT / '错题旁注').glob('*.md')).write_text('Revised externally')
        self.assertEqual(self.store.view(self.exam)['review'][0]['events'][0]['text'], 'Revised externally')
        path.write_text('# External')
        with self.assertRaises(app.Problem) as conflict:
            self.act('cause', text='Do not overwrite', **data)
        self.assertEqual(conflict.exception.status, 409)
        self.assertEqual(path.read_text(), '# External')
        with self.assertRaises(app.Problem) as error:
            self.act('link', **{**data, 'target': {'course_id': c['id']}})
        self.assertEqual(error.exception.status, 409)
        c.update(course_label='ADS111', tags={'course': 'ADS111'})
        app.save_course(c)
        with self.assertRaises(app.Problem):
            self.act('link', **{**data, 'target': {'course_id': c['id']}})

    def test_conflict_while_preparing_cause_leaves_no_stray_sidecar(self):
        self.submit()
        document = self.store.prep.document()
        args = {'exam_id':self.exam, 'etag':self.view['etag'], 'action':'cause', 'text':'Wrong object',
                'attempt_id':self.attempt['id'], 'question_id':self.qids[0]}
        with patch.object(self.store.prep, 'document', side_effect=[document, {'etag':'different'}]):
            with self.assertRaises(app.Problem) as error:
                self.store.action(args)
        self.assertEqual(error.exception.status, 409)
        self.assertFalse((app.VAULT/'错题旁注').exists())
        self.assertEqual(self.store.view(self.exam)['review'][0]['events'], [])

    def test_upload_selected_recognition_and_sheet_do_not_send_unrelated_files(self):
        files = [{'filename': n + '.txt', 'file': base64.b64encode(n.encode()).decode()} for n in ('test', 'other')]
        self.act('upload', attachments=files)
        selected = self.view['materials'][0]['id']
        self.act('paper', material_id=selected, paper={'title': 'Mock', 'sheet': 4})
        self.assertEqual(len(self.view['papers'][-1]['questions']), 4)
        with patch.object(app, 'ask', return_value={'mock_papers': [
            {'source': 'test.txt', 'title': 'Sample', 'questions': [FIRST]}]}) as ask:
            self.act('scan', material_id=selected)
            self.assertEqual(ask.call_args.kwargs['originals'], [{'filename': 'test.txt', 'raw': b'test'}])
        self.assertEqual(self.view['papers'][-1]['material_id'], selected)
        self.assertNotIn('Key explanation', str(self.view))

    def test_scan_retains_same_name_sets_and_a_local_answer_sheet_when_reordered(self):
        self.act('upload', attachments=[{'filename': 'series.txt', 'file': base64.b64encode(b'papers').decode()}])
        material = self.view['materials'][0]['id']
        sheet = self.act('paper', material_id=material, paper={'title':'Final', 'sheet':4},
                         add_to_shelf=True, as_new=True)['created']
        papers = [{'source':'series.txt','title':'Final','questions':[q]} for q in (FIRST, SECOND, FIRST)]
        with patch.object(app, 'ask', return_value={'mock_papers':papers}):
            result = self.act('scan', material_id=material, add_to_shelf=True)
        a, b = result['scanned_ids']
        self.assertEqual(result['created'], a)
        self.assertEqual(len({sheet, a, b}), 3)
        self.assertEqual(result['shelf'], [sheet, a, b])
        with patch.object(app, 'ask', return_value={'mock_papers':papers[1:]}):
            repeated = self.act('scan', material_id=material, add_to_shelf=True)
        self.assertEqual(repeated['scanned_ids'], [b, a])
        self.assertEqual(repeated['shelf'], [sheet, a, b])
        self.assertEqual(len(repeated['papers']), 4)
        self.assertEqual(len(next(p for p in repeated['papers'] if p['id']==sheet)['questions']), 4)

    def test_link_school_or_offline_material_before_learning_checks_page_and_version(self):
        import io
        import pypdf
        doc = pypdf.PdfWriter()
        doc.add_blank_page(width=600, height=780)
        doc.add_blank_page(width=520, height=790)
        raw = io.BytesIO()
        doc.write(raw)
        exams=Exams(vars(app)).view()
        payload = {'exam_id':self.exam,'etag':exams['etag'],
                   'attachment':{'filename':'original.pdf','file':base64.b64encode(raw.getvalue()).decode()}}
        with patch.object(app,'ask',side_effect=AssertionError('No AI on manual upload')):
            item=app.route_post('/api/exams/material',payload)
        self.assertEqual(item['tags']['course'],'MAT101')
        self.assertFalse(app.course_records())
        self.submit()
        target = {'material_id':item['id'],'page':2,'version':app.file_store().snapshot(item)}
        fields = {'attempt_id':self.attempt['id'],'question_id':self.qids[0],'target':target}
        self.act('link',**fields)
        self.assertEqual(self.view['review'][0]['target'],target)
        with self.assertRaises(app.Problem):
            self.act('link',**{**fields,'target':{**target,'page':3}})
        path=app.library_path(item['relative_path'])
        path.write_bytes(raw.getvalue()+b'\n')
        with self.assertRaises(app.Problem) as error:
            self.act('cause',text='Wrong sign',**fields)
        self.assertEqual(error.exception.status,409)
        self.assertFalse(list((app.VAULT/'错题旁注').glob('*.md')))

    def test_draft_excludes_parallel_legacy_submission_and_new_review_events(self):
        self.submit()
        self.start()
        for action in ('judge','cause','understood'):
            with self.assertRaises(app.Problem) as error:
                self.act(action,attempt_id=self.attempt['id'],question_id=self.qids[0],text='test')
            self.assertEqual(error.exception.status,409)
        with self.assertRaises(app.Problem) as error:
            Preparation(vars(app)).save_workspace({
                'exam_id': self.exam, 'action':'attempt','paper_id':self.paper['id'],
                'paper_version':self.paper['version'],'attempt_id':self.draft['id'],
                'etag':self.view['etag'],'answers':{self.qids[0]:[0]}})
        self.assertEqual(error.exception.status,409)
        self.act('submit', **self.draft_args, answers={})
        self.assertEqual(len(self.view['attempts']),2)

    def test_malformed_input_does_not_publish_papers_or_drafts(self):
        before=self.view['etag']
        for question in (None,{'type':'written','prompt':''},{**FIRST,'options':None},
                         {**FIRST,'options':['a','b'*3001]}, {**FIRST,'answer':'A'},
                         {**FIRST,'explanation':'x'*4001}, {**FIRST,'answer':[4]}):
            with self.assertRaises(app.Problem):
                self.act('paper',paper={'title':'Bad','questions':[question]})
        for attachment in ({'filename':'x.png','file':'YWJj'}, {'filename':'fake.pdf','file':'YWJj'},
                           {'filename':'bad.md','file':'YWJj','path':'relative'}):
            with self.assertRaises(app.Problem):
                self.act('upload',attachments=[attachment])
        self.assertEqual(self.store.view(self.exam)['etag'],before)

    def test_corrupt_preparation_file_remains_untouched(self):
        path=Preparation(vars(app)).path
        for content in (b'[]',b'',b'{"courses":{},"workspaces":null}',b'\xff'):
            path.write_bytes(content)
            with self.assertRaises(app.Problem) as error:
                self.store.view(self.exam)
            self.assertEqual(error.exception.status,409)
            self.assertEqual(path.read_bytes(),content)
