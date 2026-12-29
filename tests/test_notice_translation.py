import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import server as app
from exam_store import Exams


class NoticeTranslation(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root/'vault', CONFIG=root/'config/provider.json'))
        self.store = Exams(vars(app))
        self.notice = {'course':'SOE104', 'kind':'notice', 'title':'Coursework marking',
                       'body':'Do not resubmit. See https://example.org/guide',
                       'id':'n', 'review_status':'related', 'exam_ids':['e']}
        self.data = {'version':1, 'exams':{'e':{'id':'e', 'course':'SOE104', 'title':'期末'}},
                     'resources':{'n':self.notice, 'other':{**self.notice, 'id':'other', 'title':'Final revision',
                                                           'body':'PRIVATE OTHER TEXT'},
                                  'skip':{**self.notice, 'id':'skip', 'title':'OTHER EXAM', 'exam_ids':['x']}}}
        self.save()
        self.ask = self.enterContext(patch.object(app, 'ask', return_value={
            'title':'作业评分','body':'请勿重新提交。请参见 ⟦1⟧','subjects':['期末复习']}))

    def save(self):
        app.write_json(self.store.path, self.data)
        self.request = {'exam_id':'e', 'id':'n', 'etag':self.store.view()['etag']}

    def translate(self, **kwargs):
        return app.route_post('/api/exams/notice-translation', {**self.request, **kwargs})

    def test_scoped_translation_cache_and_original(self):
        before = self.store.path.read_bytes()
        answer = self.translate(body='CLIENT TEXT')
        self.assertEqual(answer['body'], '请勿重新提交。请参见 https://example.org/guide')
        self.assertEqual(answer['subjects'], {'other':'期末复习'})
        self.assertEqual(self.ask.call_args.kwargs['scope'], 'translation')
        sent = self.ask.call_args.args[0][-1]['content']
        self.assertIn('Do not resubmit',sent)
        for extra in ['PRIVATE OTHER TEXT','OTHER EXAM','CLIENT TEXT','example.org']:
            self.assertNotIn(extra, sent)
        self.assertEqual(answer,self.translate())
        self.assertEqual(self.ask.call_count,1)
        self.assertEqual(before,self.store.path.read_bytes())
        self.notice['body'] += ' New text.'
        self.save()
        self.translate()
        self.assertEqual(self.ask.call_count,2)

    def test_scope_and_revision_checks(self):
        for bad in [{'id':'skip'}, {'id':'missing'}, {'etag':'stale'}]:
            with self.assertRaises(app.Problem):
                self.translate(**bad)
        self.ask.assert_not_called()
        def change(*args, **kwargs):
            self.notice['body'] = 'Updated'
            self.save()
            return self.ask.return_value
        self.ask.side_effect = change
        with self.assertRaises(app.Problem) as raised:
            self.translate()
        self.assertEqual(raised.exception.status,409)

    def test_incomplete_translation_is_retryable(self):
        for bad in ['English version', '只写摘要', '']:
            with patch.object(app,'ask',return_value={'title':'作业评分','body':bad}):
                with self.assertRaises(app.Problem):
                    self.translate()
        self.assertIn('请勿',self.translate()['body'])

    def test_confirmed_translation_does_not_resend_body(self):
        self.notice['zh']='请勿重新提交。'
        self.save()
        self.assertEqual(self.translate()['body'],self.notice['zh'])
        self.assertEqual(json.loads(self.ask.call_args.args[0][-1]['content'])['body'],'')
