"""Personal cues are sidecar data, with the same scope as the underlying work."""
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import server as app
from exam_notebook import memo_path
from practice_tools import image_content, note_path
from study_context import brief
from tests import test_exam_workspace as journeys
from tests.study_fixture import complete_lecture


class ReadingCues(unittest.TestCase):
    # Reuse the isolated exam and the same student actions as the exam journeys.
    setUp = journeys.ExamWorkspace.setUp
    create = journeys.ExamWorkspace.create
    action = journeys.ExamWorkspace.action
    organize = journeys.ExamWorkspace.organize
    lecture = journeys.ExamWorkspace.lecture
    start = journeys.ExamWorkspace.start

    def memo(self, name, sources=None):
        return self.organize('apply', plan={'create': [
            {'title':name, 'content':'## '+name+'\n\n注意两个位置的先后顺序。', 'folder':'复习',
             'sources':sources or []}]})['open']

    def finish(self, attempt):
        result = self.action('finish_review', attempt_id=attempt['id'])
        nid = result['review_notes'][attempt['paper_id']]['id']
        return self.book.view(self.exam, nid)['open']

    def test_course_uses_one_call_and_grounds_marks_in_real_discussions(self):
        c = self.lecture()
        bid = c['active']
        app.get_lesson(c, bid)
        thread = app.chat(c, {'question':'我老把两个位置看反，帮我标重点。', 'block_id':bid, 'channel':'learning'})
        c = complete_lecture(c)
        model = {'blocks':[{'id':b['id'], 'summary':'有序对的两个位置不可随意交换。'} for b in c['blocks']],
                 'marks':[{'thread_id':thread['id'], 'anchor':'两个位置', 'reason':'把有序对当成了集合。'},
                          {'thread_id':'invented', 'reason':'不可信', 'anchor':'有序对'}, None]}
        with patch.object(app, 'active_ai', return_value={'connected':True}), patch.object(app, 'ask', return_value=model) as ask:
            note = app.course_command(c['id'], 'finish', {'exam_id':self.exam})['note']
            app.course_command(c['id'], 'finish', {'exam_id':self.exam})
            ask.assert_called_once()
            request = json.loads(ask.call_args.args[0][1]['content'])
            self.assertIn('普通好奇', ask.call_args.args[0][0]['content'])
            self.assertIn('Midterm', str(request['exam']))
        self.assertNotIn('当成了集合', note['content'])
        row, = self.book.view(self.exam)['notes']
        m, = row['marks']
        self.assertEqual((m['block_id'],m['anchor'],m['reason']), (bid, '两个位置', '把有序对当成了集合。'))
        self.organize('mark', id=row['id'], version=note['etag'], mark_id=m['id'], dismiss=True)
        self.assertEqual(self.book.view(self.exam)['notes'][0]['marks'], [])
        self.assertEqual(Path(note['path']).read_text(), note['content'])
        self.assertEqual(app.list_discussions(c['id'])[0]['messages'], thread['messages'])

    def test_offline_wrong_and_doubt_without_guessing_from_translation_and_scratch(self):
        with patch.object(app, 'ask', side_effect=AssertionError('no AI during an attempt or offline')):
            self.start()
            a, b, c = self.ids
            review = {b:{'marks':[{'kind':'doubt','quote':'access','text':'这里的意思？'}]},
                      c:{'marks':[{'kind':'translate','quote':'sum','text':'和'}],'note':'x = 1 + 2'}}
            attempt, = self.action('submit', **self.draft, answers={a:[1]}, review=review)['attempts']
            result = self.finish(attempt)
            self.assertEqual([m['number'] for m in result['marks']], [1, 2])
            self.assertIn('这里的意思', result['marks'][1]['reason'])
            self.assertTrue(all(m['anchor'] in result['content'] for m in result['marks']))
            self.assertEqual(self.finish(attempt)['marks'],result['marks'])
            self.start()
            empty = self.action('submit', **self.draft, answers={})['attempts'][-1]
            self.assertEqual(self.finish(empty)['marks'], result['marks'])

    def test_model_links_visible_course_and_stage_notes_and_corrections_follow_the_source(self):
        final = self.create('Final', 'Weeks 1–12')
        short = self.create('Quiz', 'Week 3')
        unrelated = self.create('Other', 'Weeks 1–6', course='BUS101')
        course = complete_lecture(self.lecture())
        lesson = app.finish(course, {})['note']
        course_id = self.book.view(self.exam)['notes'][0]['id']
        stage = self.memo('有序对复习')
        self.organize('apply', exam_id=unrelated, plan={'create':[
            {'title':'unrelated', 'content':'# private outsider', 'folder':'Elsewhere'}]})
        self.start()
        a, b, c = self.ids
        review = {a:{'note':'我一直分不清两个位置。'}, b:{'note':'拓展阅读有哪些？'}}
        attempt, = self.action('submit', **self.draft, answers={a:[0],b:'Ok'}, review=review)['attempts']
        with patch.object(app, 'ask', return_value={'answer':'区分起点与终点。'}):
            self.action('explain',attempt_id=attempt['id'],question_id=a,question='为什么两个位置不能互换？')
        def extract(messages, *args, **kwargs):
            self.assertFalse(app.LOCK._is_owned())
            self.assertNotIn('originals', kwargs)
            payload = json.loads(messages[-1]['content'])
            self.assertNotIn('private outsider', str(payload))
            self.assertIn('为什么两个位置不能互换', str(payload['questions']))
            self.assertIn('我一直分不清', str(payload['questions']))
            sections = [r['id'] for r in payload['sections'] if r['anchor'] in (course['blocks'][0]['title'],'有序对复习')]
            self.assertEqual(len(sections),2)
            return {'marks':[{'id':'q0','reason':'位置顺序混淆','sections':[*sections, 'fake', {}]},
                             {'id':'bad','reason':'模型虚构'}, 42]}
        with patch.object(app, 'active_ai', return_value={'connected':True}), patch.object(app, 'ask', side_effect=extract):
            result = self.finish(attempt)
        mark, = result['marks']
        self.assertEqual((mark['attempt_id'],mark['question_id'],mark['number']), (attempt['id'],a,1))
        for nid in (stage['id'],course_id):
            linked, = self.book.view(final, nid)['open']['marks']
            self.assertEqual(linked['id'],mark['id'])
        self.assertEqual(self.book.view(short, course_id)['open']['marks'], [])
        self.assertNotIn('位置顺序混淆', str(self.book.view(unrelated)))
        self.organize('mark',id=course_id,version=lesson['etag'],mark_id=mark['id'],reason='订正后的原因')
        for nid in (result['id'],stage['id'],course_id):
            self.assertEqual(self.book.view(final,nid)['open']['marks'][0]['reason'],'订正后的原因')
        self.assertEqual(Path(lesson['path']).read_text(),lesson['content'])
        self.assertEqual(memo_path(vars(app),stage['revision']).read_text(),stage['content'])
        derived = self.memo('汇编', [result['id']])
        nested = self.memo('跨周汇编', [derived['id']])
        self.start()
        with patch.object(app, 'ask', side_effect=AssertionError('closed book')):
            for eid in (self.exam,final):
                visible = self.book.view(eid)
                self.assertNotIn('订正后的原因',str(visible))
                self.assertNotIn('订正后的原因',str(brief(vars(app),eid)))
                self.assertNotIn(nested['id'],str(visible))
                self.assertNotIn(derived['id'],str(visible))
            with self.assertRaises(app.Problem):
                self.action('explain',attempt_id=attempt['id'],question_id=a,question='透露答案')
        self.action('submit', **self.draft, answers={})
        self.assertIn('订正后的原因',str(self.book.view(self.exam)))
        self.organize('mark',id=stage['id'],version=stage['version'],mark_id=mark['id'],dismiss=True)
        self.assertNotIn('订正后的原因',str(self.book.view(self.exam)))

    def test_entry_marks_survive_move_and_are_supplied_to_organizer_without_changing_markdown(self):
        memo = self.memo('有序对')
        nid = memo['id']
        unchecked = self.memo('未选笔记')
        _, _, book, data, *_ = self.book.collect(self.exam)
        book['memos'][unchecked['id']]['marks'] = [{'anchor':'未选笔记','reason':'未选标记'}]
        book['memos'][nid]['marks'] = [{'anchor':'有序对','reason':'需要牢记'}]
        book['entries'][nid] = {'marks':[{'anchor':'两个位置','reason':'容易弄反','exam_id':self.exam}]}
        app.write_json(self.book.path, data)
        self.organize('apply',plan={'moves':[{'id':nid,'title':'顺序','folder':'重点'}]})
        latest = self.book.view(self.exam,nid)['open']
        self.assertEqual([m['reason'] for m in latest['marks']], ['需要牢记','容易弄反'])
        with patch.object(app,'ask',return_value={'moves':[{'id':nid,'folder':'我的笔记'}]}) as ask:
            self.organize('plan',notes=[nid],request='整理易错点')
            payload = json.loads(ask.call_args.args[0][-1]['content'])
            self.assertEqual(payload['exam']['title'], 'Midterm')
            self.assertNotIn('未选', str(payload))
            self.assertEqual(payload['notes'][0]['marks'], latest['marks'])
        path = memo_path(vars(app),memo['revision'])
        path.write_text('external')
        with self.assertRaises(app.Problem) as conflict:
            self.organize('mark',id=nid,version=memo['version'],mark_id=latest['marks'][0]['id'],dismiss=True)
        self.assertEqual(conflict.exception.status,409)
        self.assertEqual(path.read_text(),'external')
        self.assertEqual(self.book.view(self.exam,nid)['open']['marks'],latest['marks'])

    def test_model_failure_keeps_review_available_and_concurrent_edit_is_protected(self):
        self.start()
        a = self.ids[0]
        attempt, = self.action('submit', **self.draft, answers={a:[1]})['attempts']
        with patch.object(app,'active_ai',return_value={'connected':True}), patch.object(app,'ask',side_effect=app.Problem('offline',502)):
            result = self.finish(attempt)
        self.assertEqual(result['marks'][0]['question_id'],a)
        self.action('cause',attempt_id=attempt['id'],question_id=a,text='漏掉最后一项')
        path = note_path(vars(app), result['revision'])
        def edit(*args, **kwargs):
            path.write_text('另一个编辑器的内容')
            return {'marks':[]}
        with patch.object(app,'active_ai',return_value={'connected':True}), patch.object(app,'ask',side_effect=edit):
            with self.assertRaises(app.Problem) as changed:
                self.finish(attempt)
        self.assertEqual(changed.exception.status,409)
        self.assertEqual(path.read_text(),'另一个编辑器的内容')
        self.assertTrue(self.finish(attempt)['content'].startswith('另一个编辑器的内容'))

    def test_active_alias_in_another_exam_hides_cues_and_blocks_ai(self):
        final = self.create('Final','Weeks 1–12')
        def paper(exam, title):
            file, = self.action('upload',exam_id=exam,attachments=[{'filename':'A.txt','file':'U2hhcmVk'}])['materials']
            row, = self.action('paper',exam_id=exam,material_id=file['id'],paper={
                'title':title,'questions':journeys.sample()})['papers']
            draft, = self.action('start',exam_id=exam,paper_id=row['id'],paper_version=row['version'],untimed=True)['drafts']
            return row,draft
        first, draft = paper(self.exam,'First edition')
        qid = first['questions'][0]['id']
        submitted = {'id':draft['id'], 'paper_version':first['version']}
        upload = self.action('image', **submitted, question_id=qid, attachment=journeys.image())
        review = upload['drafts'][0]['review']
        image_id = review[qid]['images'][0]['id']
        attempt, = self.action('submit',**submitted,answers={qid:[1]},review=review)['attempts']
        recap = self.finish(attempt)
        self.assertEqual(image_content(vars(app),self.exam,attempt['id'],qid,image_id)[1], 'image/png')
        source = self.memo('来源汇总',[recap['id']])
        free = self.memo('独立笔记')
        _,_,book,data,*_ = self.book.collect(self.exam)
        book['entries'][free['id']] = {'marks':[
            {'anchor':'两个位置','reason':'需保密','sources':[source['id']]},
            {'anchor':'两个位置','reason':'不能泄题','materials':[first['material_id']]},
            {'anchor':'两个位置','reason':'试卷关联','papers':[first['id']]},
            {'anchor':'两个位置','reason':'不相关'}]}
        app.write_json(self.book.path, data)
        self.assertEqual(len(self.book.view(final,free['id'])['open']['marks']),4)
        other, _ = paper(final,'Second edition')
        self.assertNotEqual(first['id'],other['id'])
        with patch.object(app, 'ask', side_effect=AssertionError('no review while a related draft is active')):
            for eid in (final,self.exam):
                shown = self.book.view(eid,free['id'])
                self.assertEqual([n['id'] for n in shown['notes']], [free['id']])
                self.assertEqual([m['reason'] for m in shown['open']['marks']], ['不相关'])
            with self.assertRaises(app.Problem) as blocked:
                self.action('explain',attempt_id=attempt['id'],question_id=qid,question='讲讲这道题')
            self.assertEqual(blocked.exception.status,409)
            with self.assertRaises(app.Problem) as hidden:
                image_content(vars(app),self.exam,attempt['id'],qid,image_id)
            self.assertEqual(hidden.exception.status,403)

    def test_changed_target_during_semantic_mapping_rejects_stale_link(self):
        stage = self.memo('有序对')
        path = memo_path(vars(app),stage['revision'])
        self.start()
        attempt, = self.action('submit',**self.draft,answers={self.ids[0]:[1]})['attempts']
        def edit(*args, **kwargs):
            path.write_text('已重写整章')
            return {'marks':[{'id':'q0','reason':'混淆顺序','sections':['s0']}]}
        with patch.object(app,'active_ai',return_value={'connected':True}),patch.object(app,'ask',side_effect=edit):
            with self.assertRaises(app.Problem) as conflict:
                self.finish(attempt)
        self.assertEqual(conflict.exception.status,409)
        self.assertEqual(self.book.view(self.exam,stage['id'])['open']['marks'], [])
        self.assertEqual(path.read_text(),'已重写整章')
        self.assertEqual(self.finish(attempt)['marks'][0]['number'],1)
