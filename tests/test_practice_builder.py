"""Generate practice from exam evidence, never from the student's unselected library."""
import base64
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from exam_notebook import Notebook, memo_path
from exam_store import Exams
from paper_store import Rounds
import server as app
from tests.study_fixture import complete_lecture


def mcq(number, src='exam'):
    return {'type':'single', 'prompt':f'What is 2 + {number}?', 'options':[str(2+number),str(3+number)],
            'answer':[0], 'explanation':'Add two.', 'source_ids':[src], 'evidence':'Tutorial, question 1'}


def essay():
    return {'type':'written','format':'essay','prompt':'Compare the two models in a short essay.',
            'explanation':'Support each claim with evidence.','source_ids':['exam'],'evidence':'Writing task'}


class BuildPractice(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app,VAULT=root/'vault',CONFIG=root/'cfg/provider.json'))
        self.store=Exams(vars(app))
        self.rounds=Rounds(vars(app))
        self.exam=self.info(course='MAT101', title='Midterm', scope='Weeks 1–6',
                            question_types='15 MCQs and 1 essay', duration='90 min',
                            instructions='Use the notation from Tutorial 4.')
        self.peer=self.enterContext(patch.object(app,'ask'))

    def info(self,**fields):
        result=self.store.save({'id':getattr(self,'exam',''),'etag':self.store.view()['etag'],'fields':fields})
        return result['saved_id']

    def run_action(self,action,**data):
        return app.route_post('/api/practice', {'exam_id':self.exam,'etag':self.state()['etag'],
                              'exam_etag':self.store.view()['etag'],'action':action,**data})

    def state(self):
        return self.rounds.view(self.exam)

    def source(self,week=4):
        c=app.seed_demo()
        c.update(course_label='MAT101',tags={'course':'MAT101','weeks':[week],'class_type':'Tutorial'})
        app.save_course(c)
        self.original=app.folder(c['id'],'原始资料',c['source_file'])
        self.original.write_text('# Tutorial 4\n\n1. What is 2 + 3?\n\nA. 5\nB. 6\n')
        self.c=c
        return 'source-'+c['id']

    def save(self,category='past',title='Sample',start=40):
        state=self.run_action('paper',paper={'title':title,'category':category,'questions':[mcq(start+i) for i in range(3)]})
        return state['papers'][-1]

    def prompt(self):
        return json.loads(self.peer.call_args.args[0][-1]['content'])

    def memo(self, title, body, sources=()):
        book = Notebook(vars(app))
        return book.action({'action':'apply', 'exam_id':self.exam, 'etag':book.view(self.exam)['etag'],
                            'plan':{'create':[{'title':title, 'folder':'学习', 'content':body,
                                                'sources':list(sources)}]}})['open']

    def reviewed(self, paper):
        draft, = self.run_action('start', paper_id=paper['id'], paper_version=paper['version'], untimed=True)['drafts']
        attempt, = self.run_action('submit', id=draft['id'], paper_version=draft['paper_version'],
                                   answers={paper['questions'][0]['id']:[1]})['attempts']
        with patch.object(app, 'active_ai', return_value={'connected':False}):
            state = self.run_action('finish_review', attempt_id=attempt['id'])
        return state['review_notes'][paper['id']]['id']

    def test_shared_outline_notices_marks_and_visible_notebook_sources_require_confirmation(self):
        doc, _, etag, _ = self.store.read()
        for tag, course, body in [('one','MAT101','Use exact fractions.'), ('other','MAT111','Private teacher note')]:
            doc['resources'][tag] = {'id':tag, 'kind':'notice', 'title':'Midterm rules', 'course':course,
                                     'exam_ids':[self.exam], 'review_status':'related', 'body':body}
        self.store.write(doc, etag)
        self.peer.side_effect = [
            {'refs':[], 'write_note':True},
            {'title':'Fractions', 'answer':'Saved', 'note':{'title':'Fractions', 'content':'# Numerator\nSTAGE_BODY',
                'marks':[{'anchor':'Numerator', 'reason':'Confused numerator and denominator.'}]}}]
        app.route_post('/api/study-chat', {'exam_id':self.exam, 'action':'send', 'question':'整理本阶段笔记'})
        self.peer.side_effect = None
        self.peer.reset_mock()
        review = self.reviewed(self.save())
        self.memo('Other topics', 'NEVER_SELECTED')
        with patch.object(Notebook, 'contents', side_effect=AssertionError('no body before confirmation')):
            catalogue = self.run_action('catalogue')
            self.peer.assert_not_called()
            notes = [row for row in catalogue['sources'] if row['kind']=='note']
            stage, = [row for row in notes if row['name']=='Fractions']
            self.assertEqual(stage['category'], 'memo')
            self.assertEqual({r['id'] for r in notes if r['category']=='review'}, {review})
            def choose(messages, **kwargs):
                self.assertNotIn('originals', kwargs)
                payload = json.loads(messages[-1]['content'])
                self.assertEqual(payload['exam']['scope'], 'Weeks 1–6')
                self.assertEqual(payload['exam']['targets'], {'choice':15, 'essay':1})
                self.assertIn('Use exact fractions.', str(payload['notices']))
                self.assertIn('Confused numerator', str(payload['marks']))
                self.assertNotIn('Private teacher note', str(payload))
                for value in ['STAGE_BODY', 'NEVER_SELECTED', stage['id'], review]:
                    self.assertNotIn(value, str(payload))
                refs = [r['ref'] for r in payload['catalogue'] if r['kind']=='note' and r['name']!='Other topics']
                return {'ready':True, 'action':'simulate', 'refs':refs, 'requested':{'choice':1}}
            self.peer.side_effect = choose
            plan = self.run_action('propose', messages=[{'role':'user', 'content':'根据本阶段笔记和复盘出一道专项题'}])
        self.peer.side_effect = None
        self.peer.return_value = {'questions':[mcq(12,stage['id'])]}
        ids = [s['id'] for s in plan['sources']]
        self.assertCountEqual(ids, [stage['id'], review])
        self.run_action('simulate', requested=plan['requested'], material_ids=ids)
        payload = self.prompt()
        self.assertIn('Confused numerator', str(payload['marks']))
        self.assertIn('Use exact fractions.', str(payload['notices']))
        self.assertEqual({r['category'] for r in payload['materials']}, {'memo','review'})
        bodies = {row['id']:file['raw'].decode() for row,file in zip(
            payload['materials'], self.peer.call_args.kwargs['originals'])}
        self.assertIn('STAGE_BODY', bodies[stage['id']])
        self.assertIn('Sample', bodies[review])
        self.assertNotIn('NEVER_SELECTED', str(self.peer.call_args))

    def test_same_original_in_another_exam_hides_the_paper_notes_and_inherited_marks(self):
        attachment = {'filename':'past.txt','file':base64.b64encode(b'UNAVAILABLE PAPER').decode()}
        source, = self.run_action('upload', attachments=[attachment])['materials']
        paper, = self.run_action('paper', material_id=source['id'],
                                 paper={'title':'Original title','questions':[mcq(44)]})['papers']
        review = self.reviewed(paper)
        memo = self.memo('Compiled', 'HELD MEMO', [review])
        original = self.exam
        self.exam = self.store.save({'etag':self.store.read()[2], 'fields':{
            'course':'MAT101','title':'Final','scope':'Weeks 1–12'}})['saved_id']
        self.run_action('upload', attachments=[attachment])
        alias, = self.run_action('paper', material_id=source['id'], paper={'title':'Another title','sheet':1})['papers']
        self.assertNotEqual(alias['id'], paper['id'])
        self.run_action('start', paper_id=alias['id'], paper_version=alias['version'], untimed=True)
        self.exam = original
        self.assertEqual(self.run_action('catalogue')['sources'], [])
        for fields in [{'sample_files':[source['id']]}, {'sample_ids':[paper['id']]}, {'review_ids':[paper['id']]},
                       {'material_ids':[review]}, {'material_ids':[memo['id']]}]:
            with self.subTest(fields=fields), self.assertRaises(app.Problem):
                self.run_action('simulate', **fields)
        self.peer.assert_not_called()
        self.peer.return_value = {'ready':False, 'reply':'请选择其他资料。'}
        self.run_action('propose', messages=[{'role':'user', 'content':'按考试题型仿真'}])
        self.assertEqual((self.prompt()['catalogue'], self.prompt()['marks']), ([], []))

    def test_teacher_directions_can_supply_the_only_basis_without_sending_an_unselected_file(self):
        self.info(instructions='',question_types='')
        doc, _, etag, _ = self.store.read()
        doc['resources']['teacher'] = {'id':'teacher', 'kind':'notice', 'course':'MAT101',
            'review_status':'related', 'exam_ids':[self.exam], 'title':'Midterm',
            'body':'Write a comparative essay on the two growth models.'}
        self.store.write(doc, etag)
        self.assertEqual(self.run_action('catalogue')['sources'], [])
        self.peer.return_value = {'ready':True, 'action':'simulate', 'refs':[], 'requested':{'essay':1}}
        plan = self.run_action('propose', messages=[{'role':'user', 'content':'只按老师公告里的要求出一道作文题'}])
        self.assertTrue(plan['ready'])
        self.peer.return_value = {'questions':[essay()]}
        paper, = self.run_action('simulate', requested=plan['requested'])['papers']
        self.assertIn('growth models', str(self.prompt()['notices']))
        self.assertIsNone(self.peer.call_args.kwargs['originals'])
        self.assertNotIn('课程资料', paper['basis'])

    def test_selected_memo_must_remain_in_scope_and_unchanged_during_generation(self):
        memo = self.memo('Limits', 'One edition')
        path = memo_path(vars(app), memo['revision'])
        def edit(*args, **kwargs):
            path.write_text('External edition')
            return {'questions':[mcq(14,memo['id'])]}
        self.peer.side_effect = edit
        with self.assertRaises(app.Problem) as stale:
            self.run_action('simulate', requested={'choice':1}, material_ids=[memo['id']])
        self.assertEqual(stale.exception.status,409)
        self.assertEqual(self.state()['papers'], [])
        self.assertEqual(path.read_text(), 'External edition')
        self.peer.reset_mock()
        with self.assertRaises(app.Problem):
            self.run_action('classroom', material_ids=[memo['id']])
        self.info(scope='Weeks 1–2', course='BIO100')
        with self.assertRaises(app.Problem):
            self.run_action('simulate', material_ids=[memo['id']])
        self.peer.assert_not_called()

    def test_original_and_transcription_keep_their_year_and_actual_lookup_code(self):
        source, = self.run_action('upload',attachments=[{
            'filename':'Exam.txt','file':base64.b64encode(b'ORIGINAL EXAM').decode()}])['materials']
        _, doc, item = self.rounds.load(self.exam)
        metadata = {'matched_code':'MAT099', 'year':'2025-2026','semester':'S1','paper_type':'F'}
        item['materials'][0].update(metadata)
        self.rounds.write(doc)
        paper, = self.run_action('paper', material_id=source['id'],
                                 paper={'title':'Transcription', 'questions':[mcq(46)]})['papers']
        self.peer.return_value = {'action':'simulate', 'ready':True, 'refs':[1]}
        self.run_action('propose',messages=[{'role':'user','content':'模拟期中考试'}])
        self.assertNotIn('ORIGINAL EXAM', str(self.prompt()))
        self.assertNotIn('What is 2', str(self.prompt()))
        self.assertEqual({r['kind'] for r in self.prompt()['catalogue']}, {'file','sample'})
        for row in self.prompt()['catalogue']:
            self.assertTrue(metadata.items() <= row.items())
        for key, name, source_id in [('sample_files','sample_files',source['id']), ('sample_ids','samples',paper['id'])]:
            self.peer.return_value = {'questions':[mcq(15,source_id)]}
            self.run_action('simulate', requested={'choice':1}, **{key:[source_id]})
            self.assertTrue(metadata.items() <= self.prompt()[name][0].items())

    def test_planning_reads_only_catalogue_and_confirmation_reads_one_original(self):
        source = self.source()
        original_etag = self.state()['etag']
        messages = [{'role':'user', 'content':'合并本周 Tutorial 的原题'}]
        self.peer.return_value = {'ready': True, 'action':'classroom', 'title':'课堂练习',
                                  'refs':[1, 1], 'minutes':30, 'focus':'保持原顺序'}
        plan = self.run_action('propose', messages=messages, selected=['lesson:'+source])
        self.assertEqual([r['id'] for r in plan['sources']], [source])
        self.assertEqual(self.prompt()['selected'], [1])
        self.assertNotIn('What is 2', str(self.prompt()))
        self.assertNotIn(source, str(self.prompt()))
        self.assertNotIn('originals', self.peer.call_args.kwargs)
        self.assertEqual((self.state()['etag'], self.state()['papers']), (original_etag, []))
        self.peer.return_value={'questions':[mcq(3,source)]}
        result = self.run_action(plan['action'], material_ids=[source], focus=plan['focus'],
                                 custom_title=plan['title'], suggested_minutes=plan['minutes'], add_to_shelf=True)
        paper, = result['papers']
        self.assertEqual((paper['title'], paper['suggested_minutes']), ('课堂练习', 30))
        self.assertEqual(self.prompt()['focus'], '保持原顺序')
        self.assertEqual(self.peer.call_args.kwargs['originals'][0]['raw'], self.original.read_bytes())
        self.assertEqual(result['shelf'], [result['created']])

    def test_plan_can_clarify_and_revise_without_writing_or_inventing_sources(self):
        self.source()
        messages = [{'role':'user','content':'做一套练习'}]
        self.peer.return_value = {'ready':False, 'reply':'要几道题？'}
        response = self.run_action('propose', messages=messages)
        self.assertFalse(response['ready'])
        messages += [{'role':'assistant','content':response['reply']},{'role':'user','content':'两道选择'}]
        self.peer.return_value = {'ready':True,'action':'simulate','refs':[1],'requested':{'choice':2}}
        plan = self.run_action('propose', messages=messages)
        self.assertEqual(self.prompt()['dialogue'],messages)
        self.assertEqual(plan['requested'],{'choice':2})
        for bad in ({'refs':[0]}, {'refs':[True]}, {'refs':['1']}, {'action':'mistake_paper'},
                    {'requested':{'code':151}}, {'minutes':601}):
            with self.subTest(bad=bad), self.assertRaises(app.Problem):
                self.peer.return_value = {'ready':True,'action':'simulate','refs':[1], **bad}
                self.run_action('propose', messages=messages)
        self.peer.reset_mock()
        with self.assertRaises(app.Problem):
            self.run_action('propose', messages=messages, selected=['lesson:unknown'])
        self.peer.assert_not_called()
        self.assertEqual(self.state()['papers'], [])

    def test_planner_ignores_stale_results_and_respects_question_counts(self):
        def change_exam(*args, **kwargs):
            self.info(instructions='New requirements')
            return {'ready':True,'action':'simulate','refs':[],'requested':{'choice':2}}
        self.peer.side_effect = change_exam
        with self.assertRaisesRegex(app.Problem,'有更新'):
            self.run_action('propose', messages=[{'role':'user','content':'两道选择'}])
        self.peer.side_effect = None
        self.peer.return_value = {'questions':[mcq(1), mcq(2)]}
        result = self.run_action('simulate', requested={'choice':2}, custom_title='两道选择')
        self.assertEqual(self.prompt()['requested'], {'choice':2})
        self.assertEqual(result['papers'][0]['title'], '两道选择')

    def test_large_catalogue_can_be_restricted_to_handpicked_chapters(self):
        rows = [{'id':str(i), 'kind':'lesson', 'name':str(i)+' · '+('x'*350)} for i in range(500)]
        messages = [{'role':'user','content':'按所选资料提取原题'}]
        with patch('practice_planner.references', return_value=rows):
            with self.assertRaisesRegex(app.Problem, '缩小范围'):
                self.run_action('propose',messages=messages)
            self.peer.assert_not_called()
            self.peer.return_value={'action':'classroom','ready':True,'refs':[1]}
            plan = self.run_action('propose',messages=messages,selected=['lesson:432'])
            self.assertEqual(plan['sources'],[rows[432]])
            self.assertEqual(len(self.prompt()['catalogue']),1)

    def test_original_extraction_drops_matching_questions_but_rejects_conflicting_keys(self):
        source = self.source()
        question = mcq(3,source)
        self.peer.return_value={'questions':[question,dict(question,answer=[1])]}
        with self.assertRaisesRegex(app.Problem, '重复题目'):
            self.run_action('classroom',material_ids=[source])
        self.peer.return_value={'questions':[question,question]}
        paper, = self.run_action('classroom',material_ids=[source])['papers']
        self.assertEqual(len(paper['questions']),1)

    def test_optional_wrong_question_examples_exclude_answers_and_active_attempts(self):
        paper = self.save()
        draft, = self.run_action('start',paper_id=paper['id'],paper_version=paper['version'],untimed=True)['drafts']
        first = paper['questions'][0]['id']
        self.run_action('submit',id=draft['id'],paper_version=draft['paper_version'],answers={first:[1]})
        self.peer.return_value={'questions':[mcq(23,paper['id'])]}
        params={'requested':{'choice':1},'review_ids':[paper['id']],'kinds':['wrong']}
        self.run_action('simulate',**params)
        sample, = self.prompt()['samples']
        self.assertIn(first,[q['id'] for q in sample['questions']])
        self.assertFalse(any(q.keys() & {'answer','explanation','response','correct'} for q in sample['questions']))
        self.run_action('start',paper_id=paper['id'],paper_version=paper['version'],untimed=True)
        self.peer.reset_mock()
        with self.assertRaises(app.Problem):
            self.run_action('simulate',**params)
        self.peer.assert_not_called()

    def test_multiple_sets_use_the_selected_teacher_sample_and_reject_duplicate_questions(self):
        first = self.save('sample', 'Sample A')
        self.save('sample','Sample B',80)
        self.assertFalse(self.peer.called)
        self.peer.return_value={'questions':[mcq(i,first['id']) for i in range(15)]}
        base=dict(sample_ids=[first['id']],mode='fresh',section='choice',add_to_shelf=True,numbered=True,batch_size=2)
        result=self.run_action('simulate',batch_index=1,**base)
        one=result['created']
        self.assertEqual(result['shelf'], [one])
        self.assertEqual([s['title'] for s in self.prompt()['samples']], ['Sample A'])
        with self.assertRaisesRegex(Exception,'重复新题'):
            self.run_action('simulate',batch_index=2,previous_ids=[one],**base)
        self.assertEqual(self.state()['shelf'], [one])
        self.peer.return_value={'questions':[mcq(i+20,first['id']) for i in range(15)]}
        result=self.run_action('simulate',batch_index=2,previous_ids=[one],**base)
        self.assertEqual([p['title'] for p in result['papers'][-2:]],['AI 仿真 01','AI 仿真 02'])
        self.assertEqual(result['shelf'],[one,result['created']])
        self.assertEqual(len(self.prompt()['batch']['avoid']),15)

    def test_three_examples_guide_a_full_mixed_assessment(self):
        chosen=self.save()
        self.save(title='For later',start=80)
        self.peer.return_value={'questions':[mcq(i,chosen['id']) for i in range(15)]+[essay()]}
        result=self.run_action('simulate',sample_ids=[chosen['id']],mode='fresh',focus='Closed book',count=3)
        context=self.prompt()
        self.assertEqual(context['requested'],{'choice':15,'essay':1})
        self.assertEqual(context['exam']['scope'],'Weeks 1–6')
        self.assertEqual(context['exam']['instructions'],'Use the notation from Tutorial 4.')
        self.assertEqual(context['exam']['duration'],'90 min')
        self.assertEqual(context['focus'],'Closed book')
        self.assertEqual(len(context['samples'][0]['questions']),3)
        self.assertNotIn('For later',str(context))
        self.assertIsNone(self.peer.call_args.kwargs['originals'])
        self.assertEqual(result['papers'][-1]['category'],'simulation')
        self.assertEqual(len(result['papers'][-1]['questions']),16)
        self.assertNotIn('explanation',result['papers'][-1]['questions'][0])
        self.assertNotIn('answer',result['papers'][-1]['questions'][0])

    def test_section_without_papers_is_honest_about_evidence(self):
        self.peer.return_value={'questions':[essay()]}
        paper=self.run_action('simulate',section='essay')['papers'][0]
        self.assertEqual(self.prompt()['requested'],{'essay':1})
        self.assertIn('没有选用往年真题',paper['basis'])
        self.assertEqual(paper['questions'][0]['format'],'essay')
        self.info(instructions='',question_types='')
        with self.assertRaises(app.Problem):
            self.run_action('simulate',count=5)
        self.peer.assert_called_once()

    def test_extraction_preserves_source_and_mix_inserts_the_original_verbatim(self):
        source=self.source()
        self.peer.return_value={'questions':[mcq(3,source)]}
        state=self.run_action('classroom',material_ids=[source])
        real=state['papers'][0]['questions'][0]
        self.assertEqual(real['source_kind'],'classroom')
        self.assertEqual(self.prompt()['materials'][0]['weeks'],[4])
        self.assertEqual(self.peer.call_args.kwargs['originals'][0]['raw'],self.original.read_bytes())
        app.finish(complete_lecture(self.c),{})
        note=self.store.view()['exams'][0]['progress']['lessons'][0]['note']
        self.info(question_types='1 MCQ + 1 essay')
        self.peer.return_value={'questions':[{'reuse_id':real['id']},essay()]}
        with self.assertRaises(app.Problem):
            self.run_action('simulate',mode='mix',material_ids=[note],classroom_ids=[])
        self.assertEqual(self.prompt()['classroom'],[])
        self.assertEqual(self.prompt()['classroom_sets'],[])
        selected=state['papers'][0]
        sim=self.run_action('simulate',mode='mix',material_ids=[note],classroom_ids=[selected['id']])['papers'][-1]
        self.assertIn(selected['title'],sim['sources'])
        self.assertEqual(self.prompt()['classroom'][0]['id'],real['id'])
        self.assertEqual(sim['questions'][0]['prompt'],real['prompt'])
        private=self.rounds.load(self.exam)[2]['mock_papers'][-1]['questions'][0]
        self.assertEqual(private['original_id'],real['id'])
        self.assertEqual(private['answer'],[0])
        self.assertEqual(private['source_ids'],[source])
        self.assertEqual(sim['questions'][1]['source_kind'],'simulation')

    def test_unselected_classroom_sets_are_private(self):
        paper=self.save('classroom','Tutorial A')
        self.save('classroom','Tutorial B',80)
        self.info(question_types='1 MCQ')
        self.peer.return_value={'questions':[{'reuse_id':paper['questions'][0]['id']}]}
        with self.assertRaises(app.Problem):
            self.run_action('simulate',mode='mix')
        self.assertFalse(self.prompt()['classroom'])
        self.run_action('simulate',mode='mix',classroom_ids=[paper['id']])
        self.assertEqual([q['id'] for q in self.prompt()['classroom']],[q['id'] for q in paper['questions']])
        with self.assertRaises(app.Problem):
            self.run_action('simulate',mode='fresh',classroom_ids=[paper['id']])

    def test_cannot_extract_from_out_of_scope_or_fabricate_a_lecture_question(self):
        source=self.source(9)
        with self.assertRaises(app.Problem):
            self.run_action('classroom',material_ids=[source])
        self.peer.assert_not_called()
        self.info(scope='Weeks 7–9')
        for q in (mcq(5,source),mcq(3,'exam'),dict(mcq(3,source),options=['5','2']),dict(mcq(3,source),evidence='')):
            self.peer.return_value={'questions':[q]}
            with self.assertRaises(app.Problem):
                self.run_action('classroom',material_ids=[source])
        self.assertFalse(self.state()['papers'])

    def test_stale_course_and_exam_data_are_rejected_after_generation(self):
        source=self.source()
        def changing(*args,**kwargs):
            self.original.write_text('New edition')
            return {'questions':[mcq(3,source)]}
        self.peer.side_effect=changing
        with self.assertRaises(app.Problem) as stale:
            self.run_action('classroom',material_ids=[source])
        self.assertEqual(stale.exception.status,409)
        def scope_changed(*args,**kwargs):
            self.info(scope='Weeks 1–2')
            return {'questions':[essay()]}
        self.peer.side_effect=scope_changed
        with self.assertRaises(app.Problem) as stale:
            self.run_action('simulate',section='essay')
        self.assertEqual(stale.exception.status,409)
        self.assertFalse(self.state()['papers'])

    def test_invalid_generation_never_publishes_a_partial_set(self):
        sample=self.save()
        self.info(question_types='2 MCQs')
        for rows in ([],[mcq(2)],[mcq(2),mcq(2)],[mcq(2),essay()],[mcq(40),mcq(2)],
                     [mcq(2),mcq(3,'fabricated')],[mcq(2),dict(mcq(3),answer=[7])],
                     [mcq(2),dict(mcq(3),explanation='')],[mcq(2),dict(mcq(3),options=['x']*13)]):
            self.peer.return_value={'questions':rows}
            with self.assertRaises(app.Problem):
                self.run_action('simulate',sample_ids=[sample['id']])
        self.assertEqual(self.state()['papers'],[sample])

    def test_select_an_original_without_transcribing_it_and_withhold_an_active_sheet(self):
        self.info(instructions='',question_types='1 essay')
        def upload(name, raw):
            return {'filename':name,'file':base64.b64encode(raw).decode()}
        one, later=self.run_action('upload',attachments=[
            upload('Example.txt',b'Discuss the costs of borrowing.'),upload('Reserved.txt',b'For later only.')])['materials']
        self.peer.return_value={'questions':[dict(essay(),source_ids=[one['id']])]}
        result=self.run_action('simulate',sample_files=[one['id']])
        self.assertEqual(self.prompt()['sample_files'][0]['id'],one['id'])
        self.assertNotIn(later['id'],str(self.prompt()))
        self.assertEqual(self.peer.call_args.kwargs['originals'],[{'filename':'sample-1-Example.txt',
                                                                 'raw':b'Discuss the costs of borrowing.'}])
        self.assertIn('Example.txt',result['papers'][-1]['sources'])
        self.assertNotIn('没有选用',result['papers'][-1]['basis'])
        self.peer.return_value={'questions':[dict(essay(),prompt='Discuss the costs of borrowing.')]}
        with self.assertRaisesRegex(app.Problem,'重复'):
            self.run_action('simulate',sample_files=[one['id']])
        self.peer.reset_mock()
        sheet=self.run_action('paper',material_id=one['id'],paper={'title':'Original','sheet':1})['papers'][-1]
        self.run_action('start',paper_id=sheet['id'],paper_version=sheet['version'],untimed=True)
        with self.assertRaises(app.Problem):
            self.run_action('simulate',sample_files=[one['id']])
        self.peer.assert_not_called()

    def test_no_sample_may_be_read_during_an_active_attempt(self):
        sample=self.save()
        self.run_action('start',paper_id=sample['id'],paper_version=sample['version'],untimed=True)
        with self.assertRaises(app.Problem):
            self.run_action('simulate',sample_ids=[sample['id']])
        self.peer.assert_not_called()
