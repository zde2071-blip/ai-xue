"""Student journeys across the calendar, a shared course and several different assessments."""
import base64
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

import exam_progress as progress
from exam_notebook import Notebook, memo_path
from exam_store import Exams
from paper_store import Rounds
import practice_tools
import exam_language
import reading_tools
import server as app
from tests.study_fixture import complete_lecture


def sample():
    return [{'type':'single','prompt':'Which sum is four?', 'topic':'Concealed topic',
             'options':['2 + 2','1 + 1'], 'answer':[0], 'explanation':'Worked solution'},
            {'type':'essay','section':'B', 'prompt':'Discuss access to education.', 'context':'A short case.'},
            {'type':'code','prompt':'Write a sum function.', 'template':'def total():\n    ','language':'Python'}]


def image():
    out=io.BytesIO()
    Image.new('RGB',(32,24),'white').save(out,format='PNG')
    return {'filename':'my work.png','file':base64.b64encode(out.getvalue()).decode()}


class ExamWorkspace(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app,VAULT=root/'vault',CONFIG=root/'cfg/provider.json'))
        self.exams=Exams(vars(app))
        self.book=Notebook(vars(app))
        self.rounds=Rounds(vars(app))
        self.exam=self.create('Midterm','Weeks 1–6','1 MCQ, 1 essay, 1 code question')

    def create(self,title,scope,types='',course='MAT101'):
        return self.exams.save({'etag':self.exams.view()['etag'],'fields':{'course':course,'title':title,
                    'scope':scope,'question_types':types}})['saved_id']

    def status(self,eid=None):
        return self.exams.find(eid or self.exam,self.exams.view()['exams'])['progress']

    def action(self,action,**data):
        eid=data.pop('exam_id',self.exam)
        return app.route_post('/api/practice',{'action':action,'exam_id':eid,'etag':self.rounds.view(eid)['etag'],**data})

    def organize(self,action,**data):
        eid=data.pop('exam_id',self.exam)
        return app.route_post('/api/notebook',{'action':action,'exam_id':eid,'etag':self.book.view(eid)['etag'],**data})

    def start(self,ids=None):
        if not hasattr(self,'paper'):
            self.paper=self.action('paper',paper={'title':'2026 Sample','questions':sample()})['papers'][0]
            self.ids=[q['id'] for q in self.paper['questions']]
        data=self.action('start',paper_version=self.paper['version'],paper_id=self.paper['id'],untimed=True,
                         **({'question_ids':ids} if ids is not None else {}))
        self.draft={k:data['drafts'][0][k] for k in ('id','paper_version')}
        return data

    def lecture(self,week=3):
        c=app.seed_demo(force=True)
        c.update(course_label='MAT101',tags={'course':'MAT101','weeks':[week]})
        app.save_course(c)
        return c

    def test_scope_and_bilingual_question_targets(self):
        for raw in ['第1周至第6周','第一周至第六周','第一至六周','Weeks one to six','Weeks 1–6','Week 1 to Week 6','W1-W6','第1、2、3、4、5、6周','1 ~ 6 周']:
            with self.subTest(raw=raw):
                self.assertEqual(progress.scope_weeks(raw),[1,2,3,4,5,6])
        self.assertEqual(progress.scope_weeks('Weeks 1–6, excluding week 3'),[1,2,4,5,6])
        self.assertEqual(progress.scope_weeks('Chapter 2, questions 3-7'),[])
        self.assertEqual(progress.scope_weeks('上一周'),[])
        self.assertEqual(progress.scope_weeks('第1至6周，第3周除外'),[1,2,4,5,6])
        for raw in ['15 MCQs + 1 essay','15 multiple-choice questions and one essay','十五道选择题，一篇作文',
                    '选择题 15 题，作文 1 篇','15道选择题+一道写作题','15 single choice questions and 1 writing task',
                    '15 MCQs and an essay','15 MCQs and a short essay','MCQs: 15 Essay: 1', '10 single choice, multiple choice: 5, an essay',
                    'Part 1 MCQs (15 questions), Part 2 Essay (1 question)']:
            with self.subTest(raw=raw):
                self.assertEqual(progress.targets({'question_types':raw}),{'choice':15,'essay':1})
        for raw in ['选择题 30% · 计算题 40% · 证明题 30%','MCQs: 15 marks','Essay 20 points','作文 70 分',
                    'Part 1 Multiple-Choice Questions (60%) and Part 2 Essay (40%)',
                    'Section 2 essay','第1题选择题','MCQs 1–15','Chapter 2 essay']:
            self.assertFalse(progress.targets({'question_types':raw}))
        self.assertEqual(progress.targets({'question_types':'3 short-answer questions'}),{'written':3})
        self.assertEqual(progress.targets({'practice_target':'16'}),{'any':16})
        self.assertEqual(progress.targets({'question_types':'15 MCQs','practice_target':'整套'}),{})

    def test_paper_local_segments_match_the_exam_without_an_ai_service(self):
        original,=self.action('upload',attachments=[{'filename':'Mock.txt','file':base64.b64encode(b'No answers.').decode()}])['materials']
        def sheet(sections,count=3):
            return self.action('paper',material_id=original['id'],paper={'title':'Mix','sheet':count,'sections':sections})
        for bad in ([],[{'type':'essay','count':True}],[{'type':'essay','count':2}],
                    [{'type':'single','count':3,'choices':13}],[{'type':[],'count':3}]):
            with self.assertRaises(app.Problem):
                sheet(bad)
        with patch.object(app,'ask',side_effect=AssertionError('local only')):
            self.paper,=sheet([{'type':'multiple','count':1,'choices':5},{'type':'essay','count':1},
                               {'type':'code','count':1}])['papers']
            self.ids=[q['id'] for q in self.paper['questions']]
            d=self.start()['drafts'][0]
            self.assertEqual(d['paper']['questions'][0]['options'],list('ABCDE'))
            self.assertNotIn('answer',d['paper']['questions'][0])
            record,=self.action('submit',**self.draft,index=2,answers=dict(zip(self.ids,[[1,3],'Reasons','print(3)'])))['attempts']
            self.assertTrue(all(q['correct'] is None for q in record['questions']))
            self.assertEqual(self.status()['practice']['percent'],0)
            self.action('finish_review',attempt_id=record['id'])
            self.assertEqual(self.status()['practice']['percent'],100)
            self.assertEqual(self.status()['practice']['matched'],{'choice':1,'essay':1,'code':1})

    def test_same_course_reading_counts_only_for_this_assessment(self):
        later=self.create('Final','Weeks 1–12')
        earlier=self.create('Quiz','Weeks 1–2')
        other=self.create('Final','Weeks 1–12',course='BUS211')
        c=self.lecture()
        self.assertEqual(self.status()['knowledge']['total'],1)
        self.assertEqual(self.status(earlier)['knowledge']['total'],0)
        app.get_lesson(c,c['active'])
        with self.assertRaises(app.Problem):
            app.finish(c,{})
        complete=complete_lecture(c)
        first=app.finish(complete,{})['note']
        again=app.finish(app.get_course(c['id']),{})['note']
        self.assertEqual(first['id'],again['id'])
        self.assertEqual(len(app.get_course(c['id'])['notes']),1)
        self.assertTrue(self.status()['lessons'][0]['learned'])
        self.assertEqual(self.status()['percent'],0)
        note=self.status()['lessons'][0]['note']
        self.assertEqual([r['id'] for r in self.book.view(later)['notes']],[note])
        self.assertEqual(self.book.view(other)['notes'],[])
        self.assertEqual(self.book.view(earlier)['notes'],[])
        request={'id':self.exam,'etag':self.exams.view()['etag'],'notes':[note],'reviewed':True}
        state=self.exams.review(request)
        self.assertEqual(self.status()['percent'],50)
        self.assertEqual(self.status(later)['knowledge']['done'],0)
        with self.assertRaises(app.Problem):
            self.exams.review(request)
        with self.assertRaises(app.Problem):
            self.exams.review({**request,'etag':state['etag'],'id':earlier})
        self.exams.review({'id':self.exam,'etag':state['etag'],'practice_mode':'skip'})
        self.assertEqual(self.status()['percent'],100)
        self.exams.review({**request,'etag':self.exams.view()['etag'],'reviewed':False})
        self.assertEqual(self.status()['percent'],0)

    def test_scope_exceptions_change_only_one_exam_and_restore_original_receipts(self):
        first=app.finish(complete_lecture(self.lecture(3)),{})['note']
        second=app.finish(complete_lecture(self.lecture(8)),{})['note']
        other=self.create('Another test','Weeks 1–6')
        def apply(listing,ids):
            return app.route_post('/api/exams/scope',{'id':self.exam,'version':listing['version'],'included':ids})
        first_id=self.status()['lessons'][0]['note']
        self.exams.review({'id':self.exam,'etag':self.exams.view()['etag'],'notes':[first_id],'reviewed':True})
        listing=self.exams.lesson_scope(self.exam)
        self.assertEqual([m['automatic'] for m in listing['items']],[True,False])
        with self.assertRaises(app.Problem):
            apply(listing,['foreign-resource'])
        apply(listing,[listing['items'][1]['id']])
        with self.assertRaisesRegex(app.Problem,'已变化'):
            apply(listing,[])
        self.assertEqual(self.status()['lessons'][0]['weeks'],[8])
        self.assertEqual(self.status()['knowledge']['done'],0)
        self.assertEqual([r['note_id'] for r in self.book.view(self.exam)['notes']],[second['id']])
        self.assertEqual([r['note_id'] for r in self.book.view(other)['notes']],[first['id']])
        apply(self.exams.lesson_scope(self.exam),[listing['items'][0]['id']])
        self.assertEqual(self.status()['knowledge']['done'],1)
        self.assertNotIn('lesson_choices',self.exams.find(self.exam))
        listing=self.exams.lesson_scope(self.exam)
        self.lecture(1)
        with self.assertRaises(app.Problem):
            apply(listing,[])

    def test_legacy_partial_notes_stay_readable_without_claiming_a_complete_lecture(self):
        c=complete_lecture(self.lecture())
        old=app.uid()
        c['notes'].append({'id':old,'title':'Earlier session','created_at':'2080-01-01','session':1,
                           'block_ids':[c['blocks'][0]['id']],'thread_ids':[]})
        path=app.folder(c['id'],'笔记',old+'.md')
        app.write_text(path,'First section only')
        app.save_course(c)
        old_id='note-'+c['id']+'-'+old
        self.assertEqual(self.status()['lessons'][0]['note'],'')
        self.assertTrue(self.book.view(self.exam,old_id)['open']['partial'])
        with self.assertRaises(app.Problem):
            self.exams.review({'id':self.exam,'etag':self.exams.view()['etag'],'notes':[old_id],'reviewed':True})
        complete=app.finish(app.get_course(c['id']),{})['note']
        self.assertEqual(self.status()['lessons'][0]['note'],'note-'+c['id']+'-'+complete['id'])
        self.assertEqual(self.status()['knowledge'],{'done':0,'total':1,'percent':0})
        self.assertEqual(path.read_text(),'First section only')
        self.assertEqual(len(self.book.view(self.exam)['notes']),2)

    def test_legacy_discussion_edit_overlay_reset_and_change_protection(self):
        c=self.lecture()
        app.get_lesson(c,c['active'])
        app.chat(c,{'question':'First question','block_id':c['active'],'channel':'learning'})
        app.chat(c,{'question':'Second question','block_id':c['active'],'channel':'learning'})
        note=app.finish(complete_lecture(c),{})['note']
        thread=note['discussions'][0]
        self.assertEqual(len(thread['messages']),4)
        def edit(row,mode,**kwargs):
            return app.course_command(c['id'],'discussion',{'mode':mode,'thread_id':row['id'],'etag':row['etag'],**kwargs})
        short=edit(thread,'compress')
        self.assertTrue(short['compact'])
        self.assertEqual(short['messages'],thread['messages'])
        modified=edit(short,'edit',messages=[None,None,'Keep only this question','Answer'])
        self.assertEqual([r['content'] for r in modified['messages']],['Keep only this question','Answer'])
        self.assertNotIn('compact',modified)
        self.assertNotIn('summary',modified)
        with self.assertRaises(app.Problem):
            edit(short,'reset')
        disk=app.read_json(app.folder(c['id'],'旁注',thread['id']+'.json'))
        self.assertEqual(disk['messages'],thread['messages'])
        reset=edit(modified,'reset')
        self.assertEqual(reset['messages'],thread['messages'])
        self.assertFalse(reset['edited'])

    def test_submission_and_review_are_different_and_retries_count_once(self):
        data=self.start()
        self.assertNotIn('Concealed topic',json.dumps(data))
        self.assertNotIn('Worked solution',str(data))
        self.assertIsNone(data['drafts'][0]['deadline_ms'])
        self.assertEqual(data['drafts'][0]['paper']['questions'][2]['template'],'def total():\n    ')
        a,b,c=self.ids
        marks={a:{'marks':[{'kind':'highlight','quote':'Which'},{'kind':'underline','quote':'sum'},
                           {'kind':'translate','quote':'four','text':'四'}]},
               b:{'marks':[{'kind':'doubt','quote':'access','text':'含义？'}]}}
        answers={a:[1],b:'Two paragraphs.',c:'    return 4\n'}
        saved=self.action('draft',**self.draft,answers=answers,review=marks,index=2)
        self.assertEqual(self.rounds.view(self.exam)['drafts'][0]['review'],saved['drafts'][0]['review'])
        data=self.action('submit',**self.draft,answers=answers,review=marks)
        a1=data['attempts'][0]
        self.assertEqual(a1['questions'][2]['response'],answers[c])
        self.assertEqual(self.status()['percent'],0)
        self.assertEqual(data['review'][0]['wrong_count'],1)
        self.assertTrue(data['review'][0]['translated'])
        self.assertTrue(data['review'][1]['doubtful'])
        self.assertFalse(data['review'][2]['flagged'] and data['review'][2].get('doubtful'))
        self.assertEqual(self.book.view(self.exam)['notes'],[])
        result=self.action('finish_review',attempt_id=a1['id'])
        self.assertEqual(self.status()['percent'],50)
        self.assertEqual(self.status()['practice']['done'],3)
        memo=result['review_notes'][self.paper['id']]['id']
        body=self.book.view(self.exam,memo)['open']['content']
        self.assertIn('four',body)
        self.assertIn('含义？',body)
        self.assertNotIn('underline',body)
        self.assertNotIn('未分类考点',body)
        self.assertEqual(self.action('finish_review',attempt_id=a1['id'])['etag'],result['etag'])
        self.start([a,c])
        self.assertEqual(self.book.view(self.exam)['notes'],[])
        self.assertEqual(self.rounds.view(self.exam)['attempts'],[])
        data=self.action('submit',**self.draft,answers={a:[1],c:'return 4'})
        a2=data['attempts'][-1]
        self.assertEqual(a2['mode'],'subset')
        self.assertEqual(a2['questions'][1]['original_number'],3)
        self.assertEqual(data['review'][0]['wrong_count'],2)
        self.action('finish_review',attempt_id=a2['id'])
        self.assertEqual(self.status()['practice']['count'],3)
        self.assertEqual(len(self.book.view(self.exam,memo)['open']['attempts']),2)
        self.assertEqual(self.rounds.view(self.exam)['attempts'][0]['review'],a1['review'])

    def test_blank_submission_cannot_complete_an_unknown_paper(self):
        self.exams.save({'id':self.exam,'etag':self.exams.view()['etag'],'fields':{'practice_target':'整套'}})
        self.start()
        a,b,c=self.ids
        blank=self.action('submit',**self.draft,answers={},review={b:{'marks':[{'kind':'highlight','quote':'access'}]}})
        self.action('finish_review',attempt_id=blank['attempts'][-1]['id'])
        self.assertEqual(self.status()['practice']['done'],0)
        self.start()
        done=self.action('submit',**self.draft,answers={a:[0],b:'Work',c:'code'})
        self.action('finish_review',attempt_id=done['attempts'][-1]['id'])
        self.assertEqual(self.status()['practice']['done'],1)
        self.assertFalse(done['review'][1]['doubtful'])
        self.assertFalse(done['review'][1]['translated'])

    def test_handwriting_bound_to_exam_attempt_and_question(self):
        self.start()
        a,b,c=self.ids
        data=self.action('image',**self.draft,question_id=b,attachment=image())
        review=data['drafts'][0]['review']
        photo=review[b]['images'][0]['id']
        raw,kind=practice_tools.image_content(vars(app),self.exam,self.draft['id'],b,photo)
        self.assertEqual(kind,'image/png')
        self.assertEqual(raw,base64.b64decode(image()['file']))
        with self.assertRaises(app.Problem):
            practice_tools.image_content(vars(app),self.exam,self.draft['id'],a,photo)
        with self.assertRaises(app.Problem):
            self.action('submit',**self.draft,answers={},review={a:review[b]})
        data=self.action('submit',**self.draft,answers={},review=review)
        a1=data['attempts'][-1]
        self.assertEqual(a1['answered'],1)
        self.assertIsNone(a1['questions'][1]['correct'])
        self.action('judge',attempt_id=a1['id'],question_id=b,correct=True)
        with self.assertRaises(app.Problem):
            self.action('judge',attempt_id=a1['id'],question_id=c,correct=True)
        with self.assertRaises(app.Problem):
            self.action('image',**self.draft,question_id=b,attachment=image())
        self.assertEqual(practice_tools.image_content(vars(app),self.exam,a1['id'],b,photo)[0],raw)

    def test_exam_terms_use_the_current_prompt_without_answers_or_cloud_calls(self):
        q={'type':'written','prompt':'What is the probability of A given B?', 'explanation':'Do not reveal this.'}
        self.paper=self.action('paper',paper={'title':'Probability','questions':[q]})['papers'][0]
        self.start()
        key=self.paper['questions'][0]['id']
        with (patch.object(app,'ask',side_effect=AssertionError('Not an AI request')),
              patch.object(reading_tools,'translate',side_effect=AssertionError('Poor general dictionary sense'))):
            output=self.action('translate',**self.draft,question_id=key,quote='given')
            self.assertIn('条件下',output['text'])
            self.assertNotIn('reveal',str(output))
            with self.assertRaises(app.Problem):
                self.action('translate',**self.draft,question_id=key,quote='justify')
        self.assertEqual(exam_language.term('state','State your assumptions.'),'写出，说明')
        self.assertEqual(exam_language.term('state','What is the state of the system?'),'')
        self.assertEqual(exam_language.term('transitive','Is this relation transitive?'),'传递的')
        self.assertEqual(exam_language.term('return','Return an integer from this function.'),'返回')
        self.assertEqual(exam_language.term('return','Calculate the return on this investment.'),'收益，回报')
        self.assertEqual(exam_language.term('return','What is the return date?'),'')
        self.assertEqual(exam_language.term('given','Given a series of points'),'已知，给定的')
        self.assertEqual(exam_language.term('what is the probability of A given B?',q['prompt']),'')

    def test_translation_limited_to_current_question_and_no_hints_during_exam(self):
        self.start()
        key=self.ids[0]
        with patch.object(reading_tools,'translate',side_effect=reading_tools.ReadingError('offline')), \
             patch.object(app,'active_ai',return_value={'connected':True}), \
             patch.object(app,'ask',return_value={'translation':'四'}) as ask:
            with self.assertRaises(app.Problem):
                self.action('translate',**self.draft,question_id=key,quote='access')
            response=self.action('translate',**self.draft,question_id=key,quote='four')
            self.assertEqual(response['text'],'四')
            self.assertEqual(json.loads(ask.call_args.args[0][1]['content']),{'quote':'four'})
            self.assertNotIn('Worked solution',str(ask.call_args))
        with self.assertRaises(app.Problem):
            self.action('hint',**self.draft)
        data=self.action('submit',**self.draft,answers={key:[0]})
        with self.assertRaises(app.Problem):
            self.action('translate',**self.draft,question_id=key,quote='four')
        self.assertEqual(data['attempts'][0]['correct'],1)

    def test_edited_recap_survives_followups_second_round_and_scope_changes(self):
        full=self.create('Final','Weeks 1–12')
        unrelated=self.create('Quiz 1','Weeks 7–8')
        self.start()
        key=self.ids[1]
        attempt=self.action('submit',**self.draft,answers={key:'My assessment.'})['attempts'][0]
        ctx={'attempt_id':attempt['id'],'question_id':key}
        record=self.action('finish_review',**ctx)['review_notes'][self.paper['id']]
        view=self.book.view(self.exam,record['id'])
        self.assertEqual(len(self.book.view(full)['notes']),1)
        self.assertEqual(len(self.book.view(unrelated)['notes']),0)
        self.organize('save',id=record['id'],version=view['open']['version'],content='# My personal conclusions')
        self.action('cause',**ctx,text='Missing definition')
        with patch.object(app,'ask',return_value={'answer':'Explanation','takeaway':'Read the evidence.'}):
            details=self.action('explain',**ctx,question='How could I tell?')
            self.assertTrue(details['review_notes'][self.paper['id']]['pending'])
        self.action('finish_review',**ctx)
        self.start([key])
        for eid in (self.exam, full):
            view=self.book.view(eid)
            self.assertFalse(view['notes'])
            paused,=view['paused']
            self.assertEqual(set(paused),{'exam','title','folder','draft'})
            self.assertEqual((paused['exam'],paused['draft']),(self.exam,self.draft['id']))
            with self.assertRaises(app.Problem):
                self.book.view(eid,record['id'])
        self.assertFalse(self.book.view(unrelated)['paused'])
        second=self.action('submit',**self.draft,answers={key:'A better essay.'})['attempts'][-1]
        self.action('finish_review',attempt_id=second['id'])
        latest=self.book.view(full,record['id'])['open']
        self.assertTrue(latest['content'].startswith('# My personal conclusions'))
        self.assertEqual(latest['content'].count('Missing definition'),1)
        self.assertIn('Read the evidence.',latest['content'])
        self.assertEqual(latest['attempts'][1]['questions'][0]['number'],2)
        self.assertEqual(latest['exam_id'],self.exam)

    def test_course_wide_organization_versions_and_external_edit(self):
        memo=self.organize('apply',plan={'create':[{'title':'New','content':'My draft','folder':'Terms'}]})['open']
        nid=memo['id']
        def organize():
            with patch.object(app,'ask',return_value={'moves':[{'id':nid,'folder':'Words','title':'Definitions'}],
                'create':[{'title':'Glossary','folder':'Words','content':'# Glossary\n\nOne term','sources':[nid]}]}):
                return self.organize('plan',notes=[nid],request='Group terms and make a glossary')
        with patch.object(app,'ask',return_value={'create':[{'title':'No source','folder':'Terms','content':'A term'}]}):
            with self.assertRaisesRegex(app.Problem,'未标出来源'):
                self.organize('plan',notes=[nid],request='Make a glossary')
        proposed=organize()
        self.assertEqual(self.book.view(self.exam)['notes'][0]['title'],'New')
        path=memo_path(vars(app),memo['revision'])
        path.write_text('Changed outside.')
        with self.assertRaises(app.Problem):
            self.organize('apply',**proposed)
        with self.assertRaises(app.Problem):
            self.organize('save',id=nid,version=memo['version'],content='Would overwrite')
        self.assertEqual(path.read_text(),'Changed outside.')
        data=self.organize('apply',**organize())
        self.assertEqual({n['title'] for n in data['notes']},{'Definitions','Glossary'})
        self.assertEqual(data['open']['sources'],[nid])
        self.assertEqual(self.book.view(self.exam,nid)['open']['content'],'Changed outside.')
        self.assertEqual({n['title'] for n in self.book.view(self.create('Final','Weeks 1-10'))['notes']},{'Definitions','Glossary'})
        self.assertEqual(self.book.view(self.create('Quiz','Week 8'))['notes'],[])
        for folder in ('..','One/../Two','a/b/c/d/e','/',''):
            with self.assertRaises(app.Problem):
                self.organize('folder',name=folder)

    def test_cross_exam_closed_book_hides_review_note_and_images(self):
        final=self.create('Final','Weeks 1–12')
        self.paper=self.action('paper',paper={'title':'Shared Past Paper','questions':sample()})['papers'][0]
        self.ids=[q['id'] for q in self.paper['questions']]
        # Add same paper (same paper_id via matching id) to final via raw copy / shared material
        original,=self.action('upload',attachments=[{'filename':'Shared.txt','file':base64.b64encode(b'Paper text').decode()}])['materials']
        shared=self.action('paper',material_id=original['id'],paper={'title':'Shared','questions':sample()})['papers'][-1]
        final_orig,=self.action('upload',exam_id=final,attachments=[{'filename':'Shared.txt','file':base64.b64encode(b'Paper text').decode()}])['materials']
        self.action('paper',exam_id=final,material_id=final_orig['id'],paper={'title':'Shared','questions':sample()})
        d1=self.action('start',paper_id=shared['id'],paper_version=shared['version'],untimed=True)['drafts'][0]
        photo=image()
        uploaded=self.action('image',id=d1['id'],paper_version=d1['paper_version'],question_id=shared['questions'][0]['id'],attachment=photo)
        img_id=uploaded['drafts'][0]['review'][shared['questions'][0]['id']]['images'][0]['id']
        a1=self.action('submit',id=d1['id'],paper_version=d1['paper_version'],answers={},review=uploaded['drafts'][0]['review'])['attempts'][-1]
        self.action('finish_review',attempt_id=a1['id'])
        review_note_id=self.rounds.view(self.exam)['review_notes'][shared['id']]['id']
        self.assertTrue(any(n['id']==review_note_id for n in self.book.view(final)['notes']))
        d2=self.action('start',exam_id=final,paper_id=shared['id'],paper_version=shared['version'],untimed=True)['drafts'][0]
        view=self.book.view(final)
        self.assertFalse(any(n['id']==review_note_id for n in view['notes']))
        paused,=view['paused']
        self.assertEqual((paused['exam'],paused['draft']),(final,d2['id']))
        with self.assertRaises(app.Problem) as blocked:
            self.book.view(final,review_note_id)
        self.assertEqual(blocked.exception.status,404)
        with self.assertRaises(app.Problem) as img_blocked:
            practice_tools.image_content(vars(app),self.exam,a1['id'],shared['questions'][0]['id'],img_id)
        self.assertEqual(img_blocked.exception.status,403)

    def test_deleted_downloaded_school_material_is_not_double_counted(self):
        exam=self.create('Quiz','Weeks 1–3',course='PHY101')
        doc,_,etag,_=self.exams.read()
        doc['resources']['lm-1']={'id':'lm-1','kind':'material','course':'PHY101','title':'Week 1 Slides','url':'https://core.xjtlu.edu.cn/mod/resource/view.php?id=1'}
        doc['resources']['lm-2']={'id':'lm-2','kind':'material','course':'PHY101','title':'Week 2 Slides','url':'https://core.xjtlu.edu.cn/mod/resource/view.php?id=2'}
        self.exams.write(doc,etag)
        raw=base64.b64encode(b'# Week 1 content\n' + b'detail '*20).decode()
        i1=app.upload_material({'kind':'originals','filename':'w1.md','file':raw},school={'id':'lm-1','course':'PHY101','title':'Week 1 Slides'})['item']
        i2=app.upload_material({'kind':'originals','filename':'w2.md','file':raw},school={'id':'lm-2','course':'PHY101','title':'Week 2 Slides'})['item']
        with patch.object(app,'make_outline',return_value=('Week 2 Slides','Overview',[{'id':'b1','title':'Block 1','description':'d','points':['p']}])):
            started=app.unit_store().from_material({'material_id':i2['id']})
        app.library_path(i1['relative_path']).unlink()
        app.library_path(i2['relative_path']).unlink()
        view=self.exams.find(exam,self.exams.view()['exams'])
        lessons=view['progress']['lessons']
        self.assertEqual(len(lessons),2)
        self.assertEqual(len({r['scope_key'] for r in lessons}),2)
        scope_ids=[r['id'] for r in self.exams.lesson_scope(exam)['items']]
        self.assertEqual(len(scope_ids),len(set(scope_ids)))
        self.assertEqual({r['unit_id'] for r in lessons},{'',started['id']})
