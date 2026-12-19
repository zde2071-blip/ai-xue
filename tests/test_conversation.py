import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import server as app
from tests.study_fixture import complete_lecture

class Conversation(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.saved=(app.VAULT,app.CONFIG)
        app.VAULT=Path(self.tmp.name)/'vault';app.CONFIG=Path(self.tmp.name)/'provider.json'
        self.c=app.seed_demo()
    def tearDown(self):
        app.VAULT,app.CONFIG=self.saved
        self.tmp.cleanup()
    def post(self,action,**data):
        result=app.route_post(f'/api/courses/{self.c["id"]}/{action}',data)
        self.c=app.get_course(self.c['id'])
        return result
    def test_chunks_append_without_completing_and_revisit_does_not_duplicate(self):
        a,b=self.c['blocks'][:2]
        self.post('lesson',block_id=a['id'])
        self.post('chat',block_id=a['id'],channel='learning',question='为什么？')
        self.post('lesson',block_id=b['id'])
        messages=app.conversation(self.c)
        self.assertEqual([m['block_id'] for m in messages if m.get('kind')=='lesson'],[a['id'],b['id']])
        self.assertEqual(self.c['completed'],[])
        self.post('lesson',block_id=a['id'])
        self.assertEqual(app.conversation(self.c),messages)
        self.assertTrue((app.folder(self.c['id'])/'对话'/'学习对话.md').exists())
    def test_followups_share_context_across_blocks_and_survive_reload(self):
        a,b=self.c['blocks'][:2]
        self.post('lesson',block_id=a['id'])
        active={'connected':True}
        with patch.object(app,'active_ai',return_value=active),patch.object(app,'ask',return_value='先回答这个疑问') as ask:
            first=self.post('chat',block_id=a['id'],channel='learning',question='为什么分母变化？')
            second=self.post('chat',block_id=a['id'],channel='learning',question='再举个例子')
            self.assertEqual(first['id'],second['id'])
            context=ask.call_args.args[0]
            self.assertTrue(any('为什么分母变化' in m['content'] for m in context))
            self.post('lesson',block_id=b['id'])
            self.post('chat',block_id=b['id'],channel='learning',question='和上一块什么关系？')
            self.assertTrue(any('再举个例子' in m['content'] for m in ask.call_args.args[0]))
        self.assertEqual(app.conversation(app.get_course(self.c['id'])),app.conversation(self.c))
    def test_failure_does_not_persist_fake_turn_or_lose_prior_dialogue(self):
        bid=self.c['active'];self.post('lesson',block_id=bid)
        before=app.conversation(self.c)
        with patch.object(app,'active_ai',return_value={'connected':True}),patch.object(app,'ask',side_effect=app.Problem('模型不可用',502)):
            with self.assertRaises(app.Problem):self.post('chat',block_id=bid,channel='learning',question='失败的问题')
        self.assertEqual(app.conversation(self.c),before)
    def test_finish_keeps_questions_in_annotations_and_transcript(self):
        bid=self.c['active'];self.post('lesson',block_id=bid)
        self.post('chat',block_id=bid,channel='learning',question='为什么要有顺序？')
        self.post('complete',block_id=bid)
        complete_lecture(self.c)
        result=self.post('finish')
        self.assertNotIn('为什么要有顺序',result['note']['content'])
        self.assertEqual(result['note']['discussions'][0]['messages'][0]['content'],'为什么要有顺序？')
        self.assertTrue(any(m['content']=='为什么要有顺序？' for m in app.conversation(self.c)))
    def test_desktop_requires_the_whole_lecture_and_preserves_discussions(self):
        first,second=self.c['blocks'][:2]
        with self.assertRaises(app.Problem):
            self.post('finish',confirmed_only=True)
        self.post('lesson',block_id=first['id'])
        self.post('chat',block_id=first['id'],channel='learning',question='已经讨论的问题')
        for payload in [{},{'confirmed_only':True},{'confirmed_only':False},{'completed':[first['id']]}]:
            with self.subTest(payload=payload),self.assertRaisesRegex(app.Problem,'确认学会'):
                self.post('finish',**payload)
        self.assertEqual(self.c['notes'],[])
        self.post('complete',block_id=first['id'])
        self.post('lesson',block_id=second['id'])
        self.post('chat',block_id=second['id'],channel='learning',question='还没搞懂的问题')
        with self.assertRaises(app.Problem):
            self.post('finish',confirmed_only=True)
        self.assertEqual(app.get_course(self.c['id'])['completed'],[first['id']])
        self.assertEqual(app.get_course(self.c['id'])['notes'],[])
        complete_lecture(self.c)
        note=self.post('finish')['note']
        self.assertEqual(note['block_ids'],[b['id'] for b in self.c['blocks']])
        self.assertEqual({d['block_id'] for d in note['discussions']},{first['id'],second['id']})
        self.assertEqual(self.c['status'],'completed')
        self.assertNotIn('还没搞懂的问题',note['content'])
        self.assertTrue(any(m['content']=='还没搞懂的问题' for m in app.conversation(self.c)))
        self.assertEqual(self.post('finish',confirmed_only=True)['note']['id'],note['id'])
    def test_legacy_course_remains_readable(self):
        bid=self.c['active'];path=app.folder(self.c['id'])/'讲解'/(bid+'.md')
        app.write_text(path,'旧讲解，保留外部编辑')
        messages=app.conversation(self.c)
        self.assertEqual(messages[-1]['content'],'旧讲解，保留外部编辑')
        self.post('lesson',block_id=bid)
        self.assertEqual(app.conversation(self.c)[-1]['content'],'旧讲解，保留外部编辑')
    def test_plan_questions_do_not_start_or_complete_blocks(self):
        with patch.object(app,'ask',return_value='先理解条件概率，再学贝叶斯。'):
            result=self.post('plan-chat',question='先学什么？')
        self.assertEqual(self.c['status'],'planning')
        self.assertEqual(self.c['session_blocks'],[])
        self.assertEqual(self.c['completed'],[])
        self.assertEqual(result['conversation'][-2]['content'],'先学什么？')

class NoteHeadings(unittest.TestCase):
    def test_existing_numbered_heading_is_used_once(self):
        from course_notes import _section
        title = '向量加法（Vector Addition）'
        summary = '## 1 ' + title + '\n\n### 1.1 核心概念\n\n对应分量相加。'
        heading, body = _section(title, summary)
        self.assertEqual(heading, '## 1 ' + title)
        self.assertEqual(body, '### 1.1 核心概念\n\n对应分量相加。')

    def test_different_subheadings_and_verbatim_content_are_preserved(self):
        from course_notes import _section
        for body in ['### 例题\n\n题干', '## 2 向量加法的应用\n\n例题',
                     '```md\n## 向量加法\n```', '## 向量加法']:
            self.assertEqual(_section('向量加法', body), ('## 向量加法', body))
