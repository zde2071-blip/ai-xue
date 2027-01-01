"""One study session across course materials, assessment, notes and practice."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import server as app
from exam_store import Exams
from exam_notebook import Notebook
from paper_store import Rounds
from study_context import StudyContext, brief, excerpt


class StudyChat(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root/'vault', CONFIG=root/'config/provider.json'))
        self.host = vars(app)
        self.exams = Exams(self.host)
        self.rounds = Rounds(self.host)
        self.key = self.exam('SOE101')
        course = app.seed_demo()
        course.update(course_label='SOE101', tags={'course':'SOE101','weeks':[4],'class_type':'Lecture'})
        app.save_course(course)
        self.source = 'source-'+course['id']
        self.file = app.folder(course['id'], '原始资料', course['source_file'])
        self.file.write_text('Week 4 — Conditional probability')
        self.ask = self.enterContext(patch.object(app, 'ask'))
        self.note = {'title':'条件概率','weeks':[4,True,8], 'content':'## 方向判断\n\n先看已知条件。', 'marks':[
            {'anchor':'方向判断', 'pending_ref':1, 'reason':'容易混淆条件和目标。'}]}

    def exam(self, course):
        fields = {'course':course,'title':'期末','scope':'Weeks 1–6','instructions':'用英文作答','seat':'F91'}
        return self.exams.save({'etag':self.exams.view()['etag'], 'fields':fields})['saved_id']

    def chat(self, action='send', **kwargs):
        return app.route_post('/api/study-chat', {'exam_id':self.key,'action':action,**kwargs})

    def practice(self, action, **kwargs):
        return app.route_post('/api/practice', {'exam_id':self.key,'action':action,
            'etag':self.rounds.view(self.key)['etag'], 'exam_etag':self.exams.view()['etag'], **kwargs})

    def messages(self):
        return [json.loads(c.args[0][-1]['content']) for c in self.ask.call_args_list]

    def test_phase_note_and_targeted_practice(self):
        self.ask.side_effect = [
            {'refs':[], 'write_note':False},
            {'answer':'首先读竖线右边。','title':'第 4 周','stage':'分母','outline':['条件概率','独立性'],
             'marks':[{'anchor':'P(A|B)','reason':'总把分母认成 P(A)。'}], 'note':self.note},
            {'refs':[1],'write_note':True}, {'answer':'已整理。','note':self.note},
            {'ready':True, 'action':'simulate','requested':{'choice':2},'refs':[2]}]
        first = self.chat(question='前三周会了，从第四周开始。分母又忘了。', selected=[self.source])['open']
        plan, lesson = self.messages()
        self.assertEqual(plan['selected'], [1])
        self.assertNotIn('F91', str(plan))
        self.assertNotIn(self.source, str(plan))
        self.assertIn('用英文作答', str(plan))
        self.assertIn('Conditional probability', lesson['materials'][0]['excerpt'])
        self.assertEqual(lesson['materials'][0]['weeks'],[4])
        self.assertNotIn(self.source,str(lesson))
        self.assertEqual(Notebook(self.host).view(self.key)['notes'], [])
        self.assertEqual(brief(self.host,self.key)['marks'][0]['anchor'], 'P(A|B)')
        opened = self.chat('open',id=first['id'])['open']
        self.assertEqual(opened,first)
        saved = self.chat(id=opened['id'],version=opened['version'],question='这阶段结束，生成笔记。')['open']
        self.assertEqual(self.messages()[-1]['pending'][0]['ref'],1)
        self.assertEqual(self.messages()[-1]['context']['marks'],[])
        self.assertEqual(self.messages()[-1]['history']['recent'][0]['answer'],'首先读竖线右边。')
        nid = saved['turns'][-1]['note']['id']
        note = Notebook(self.host).view(self.key,nid)['open']
        self.assertEqual(note['weeks'],[4])
        self.assertEqual(note['content'].strip(),self.note['content'])
        self.assertEqual(note['marks'][0]['anchor'],'方向判断')
        proposal = self.practice('propose',messages=[{'role':'user','content':'针对这个疑问出两题。'}])
        self.assertEqual(proposal['sources'][0]['id'],nid)
        prompt = self.messages()[-1]
        self.assertEqual([m['anchor'] for m in prompt['marks']],['方向判断'])
        self.assertNotIn('先看已知条件',str(prompt))
        self.assertNotIn('首先读竖线右边',str(prompt))
        with self.assertRaises(app.Problem) as conflict:
            self.chat(id=first['id'],version=first['version'],question='继续')
        self.assertEqual(conflict.exception.status,409)
        self.assertEqual(self.ask.call_count,5)

    def test_existing_note_is_marked_without_rewriting_it(self):
        self.ask.side_effect = [{}, {'answer':'好','note':{**self.note,'marks':[]}}, {'refs':[2]},
                                {'answer':'换个例子','marks':[{'ref':2,'anchor':'已知条件','reason':'容易弄反。'}]}]
        one = self.chat(question='整理',note=True)['open']
        nid = one['turns'][0]['note']['id']
        before = Notebook(self.host).view(self.key,nid)['open']
        self.chat(question='条件又弄反了。')
        after = Notebook(self.host).view(self.key,nid)['open']
        self.assertEqual(before['version'],after['version'])
        self.assertEqual(after['marks'][0]['anchor'],'已知条件')
        self.assertEqual(len(brief(self.host,self.key)['marks']),1)

    def test_closed_paper_also_hides_derived_chats_notes_and_questions(self):
        q = {'type':'single','prompt':'Test stem','options':['a','b'],'answer':[1],'explanation':'Hidden solution'}
        paper, = self.practice('paper',paper={'title':'Final','category':'past','questions':[q]})['papers']
        self.ask.side_effect = [{'refs':[2]}, {'answer':'讲解','note':self.note,
                                                'marks':[{'anchor':'另一个知识点','reason':'存疑'}]}]
        chat = self.chat(question='讲试题，写笔记',note=True)['open']
        self.assertIn('Test stem',str(self.messages()[1]))
        self.assertNotIn('Hidden solution',str(self.messages()[1]))
        self.assertEqual(len(brief(self.host,self.key)['marks']),2)
        draft, = self.practice('start',minutes=90,paper_id=paper['id'],paper_version=paper['version'])['drafts']
        self.assertEqual(self.chat('list')['sessions'],[])
        self.assertEqual(brief(self.host,self.key)['marks'],[])
        self.assertEqual([r['kind'] for r in StudyContext(self.host,self.key).rows],['lesson'])
        with self.assertRaises(app.Problem) as closed:
            self.chat('open',id=chat['id'])
        self.assertEqual(closed.exception.status,404)
        self.practice('submit',id=draft['id'],paper_version=paper['version'],answers={})
        self.assertEqual(self.chat('open',id=chat['id'])['open'],chat)

    def test_no_foreign_refs_no_partial_note(self):
        other = self.exam('CSI101')
        with self.assertRaises(app.Problem):
            self.chat(question='讲解',exam_id=other,selected=[self.source])
        self.ask.assert_not_called()
        self.ask.side_effect = [{'refs':[False]}, {'refs':[2]}, {}, {'answer':'没收到正文'}]
        for _ in range(3):
            with self.assertRaises(app.Problem):
                self.chat(question='生成笔记',note=True)
        self.assertEqual(self.chat('list')['sessions'],[])
        self.assertEqual(Notebook(self.host).view(self.key)['notes'],[])

    def test_external_changes_do_not_publish_stale_turns(self):
        def answer(*args, **kwargs):
            self.file.write_text('外部更新')
            return {'answer':'过期','note':self.note}
        self.ask.side_effect = lambda *a, **k: {'refs':[1]} if self.ask.call_count==1 else answer()
        with self.assertRaises(app.Problem) as conflict:
            self.chat(question='写笔记',note=True)
        self.assertEqual(conflict.exception.status,409)
        self.assertEqual(self.file.read_text(),'外部更新')
        self.assertEqual(self.chat('list')['sessions'],[])
        self.ask.side_effect = [{}, {'answer':'新的解释'}]
        opened = self.chat(question='再解释')['open']
        path, = (app.VAULT/'学习记录').glob('*.json')
        path.write_text('外部记录')
        with self.assertRaises(app.Problem) as invalid:
            self.chat('open',id=opened['id'])
        self.assertEqual(invalid.exception.status,409)
        self.assertEqual(path.read_text(),'外部记录')

    def test_review_and_lesson_questions_choose_related_sources(self):
        q = {'type':'single','prompt':'Which condition?','options':['a','b'],'answer':[1],'explanation':'Explanation'}
        paper, = self.practice('paper',paper={'title':'Final','category':'past','questions':[q]})['papers']
        draft, = self.practice('start',minutes=90,paper_id=paper['id'],paper_version=paper['version'])['drafts']
        qid = paper['questions'][0]['id']
        attempt, = self.practice('submit',id=draft['id'],paper_version=paper['version'],answers={qid:[1]})['attempts']
        self.ask.side_effect = [{'refs':[1]}, {'answer':'见第四周讲义。'}, {'refs':[2]}, '在期末题中考过。']
        self.practice('explain', attempt_id=attempt['id'],question_id=qid,question='课上在哪讲的？')
        select, explain = self.messages()
        self.assertEqual([r['kind'] for r in select['catalogue']], ['lesson'])
        self.assertIn('Conditional probability',explain['materials'][0]['excerpt'])
        self.assertEqual(self.ask.call_args_list[0].kwargs['scope'],'practice')
        course = app.get_course(self.source.removeprefix('source-'))
        with patch.object(app,'active_ai',return_value={'connected':True}):
            app.plan_chat(course,{'exam_id':self.key,'question':'期末怎么考？'})
        request = self.ask.call_args.args[0][-1]['content']
        self.assertIn('Which condition?',request)
        self.assertNotIn('Explanation',request)

    def test_search_within_long_sources(self):
        chunk = excerpt('A'*40000+'conditional'+'B'*40000,['CONDITIONAL'],4000)
        self.assertIn('conditional',chunk)
        self.assertLess(len(chunk),4100)
