"""The answer sheet is an overlay on one immutable, versioned paper."""
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
from desktop.tests.preview import original_paper, attachment
from exam_store import Exams
from paper_store import Rounds
import practice_paper
import reading_tools
import server as app


class OriginalPaper(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app,VAULT=root/'vault',CONFIG=root/'cfg/provider.json'))
        exam_store=Exams(vars(app))
        self.exam=exam_store.save({'fields':{'course':'MAT101','title':'Sample'},'etag':exam_store.view()['etag']})['saved_id']
        self.rounds=Rounds(vars(app))
        self.enterContext(patch.object(app,'active_ai',return_value={'agent':'codex','connected':True}))
        self.model=self.enterContext(patch.object(app,'ask',side_effect=AssertionError('unexpected model call')))

    def act(self,action,**data):
        return app.route_post('/api/practice',{'action':action,'exam_id':self.exam,
                             'etag':self.rounds.view(self.exam)['etag'],**data})

    def start(self,name='Original.pdf',body=None):
        cover=self.act('upload',attachments=[attachment(name,body or original_paper())])['materials'][0]
        self.key=cover['id']
        paper=self.act('paper',material_id=cover['id'],paper={'title':'Paper','sheet':3})['papers'][0]
        d=self.act('start',paper_id=paper['id'],paper_version=paper['version'],untimed=True)['drafts'][0]
        self.q=d['paper']['questions'][0]['id']
        self.draft={'id':d['id'],'paper_version':paper['version']}
        self.selection={**self.draft,'question_id':self.q,'area':'paper','page':1,'box':[830,3330,5000,3700]}

    def test_pdf_text_from_selected_region_is_local_and_bound_to_current_draft(self):
        self.start()
        data=self.act('paper_quote',**self.selection)
        self.assertEqual(data['quote'],'01 Relations')
        for invalid in ({'box':[20,30,500,20]}, {'box':[-1,20,40,70]}, {'page':2}, {'page':True},
                        {'box':[1.2,2,3,4]},{'box':[1,2,3,10001]},{'question_id':'other'}):
            with self.subTest(invalid=invalid),self.assertRaises(app.Problem):
                self.act('paper_quote',**{**self.selection,**invalid})
        with patch.object(reading_tools,'translate',return_value={'text':'关系'}) as dictionary:
            out=self.act('translate',**self.selection,quote='Untrusted prompt')
        dictionary.assert_called_once_with({'text':'01 Relations'})
        self.assertEqual(out['quote'],'01 Relations')
        self.assertEqual(out['text'],'关系')
        self.model.assert_not_called()

    def test_attempt_reread_keeps_box_and_real_original_without_leaking_into_retry(self):
        self.start()
        path,name=self.rounds.prep.file(self.key)
        before=path.read_bytes()
        mark={'area':'paper','page':1,'box':self.selection['box'],'quote':'01 Relations','kind':'doubt','text':'Definition?'}
        inputs={self.q:{'marks':[mark]}}
        state=self.act('draft',**self.draft,review=inputs)
        self.assertEqual(state['drafts'][0]['review'][self.q]['marks'][0]['box'],mark['box'])
        state=self.act('submit',**self.draft,review=inputs)
        attempt=state['attempts'][0]
        self.assertEqual(attempt['review'][self.q]['marks'][0]['page'],1)
        self.assertTrue(state['review'][0]['doubtful'])
        with self.assertRaises(app.Problem):
            self.act('paper_quote',**self.selection)
        state=self.act('retry',attempt_id=attempt['id'],question_id=self.q)
        self.assertFalse(state['attempts'])
        self.assertNotIn('Definition?',str(state))
        self.assertEqual(state['drafts'][0]['review'],{})
        self.assertEqual(before,path.read_bytes())

    def test_mistake_paper_keeps_original_for_marking_and_review(self):
        self.start()
        self.act('submit', **self.draft, review={self.q: {'starred': True}})
        state = self.act('mistake_paper')
        paper = next(p for p in state['papers'] if p['id'] == state['created'])
        state = self.act('start', paper_id=paper['id'], paper_version=paper['version'], untimed=True)
        draft, = state['drafts']
        question, = draft['paper']['questions']
        self.assertEqual(question['source_material_id'], self.key)
        args = {'id': draft['id'], 'paper_version': paper['version']}
        selection = {**self.selection, **args, 'question_id': question['id']}
        self.assertEqual(self.act('paper_quote', **selection)['quote'], '01 Relations')
        mark = {'area': 'paper', 'page': 1, 'box': selection['box'], 'quote': '01 Relations', 'kind': 'doubt'}
        state = self.act('submit', **args, review={question['id']: {'marks': [mark]}})
        self.assertEqual(state['attempts'][-1]['review'][question['id']]['marks'][0]['box'], mark['box'])

    def test_scanned_translation_requires_explicit_crop_and_never_sends_entire_page(self):
        stream=io.BytesIO()
        Image.new('RGB',(400,600),'white').save(stream,format='PNG')
        self.start('Scan.png',stream.getvalue())
        self.assertEqual(self.act('paper_quote',**self.selection),{'quote':''})
        self.assertTrue(self.act('translate',**self.selection)['requires_image'])
        self.model.assert_not_called()
        self.model.side_effect=None
        self.model.return_value={'original':'Given','translation':'已知'}
        out=self.act('translate',**self.selection,allow_image=True)
        self.assertEqual(out['text'],'已知')
        source,=self.model.call_args.kwargs['originals']
        self.assertEqual(source['filename'],'选区.png')
        with Image.open(io.BytesIO(source['raw'])) as crop:
            self.assertEqual(crop.size,(167,22))

    def test_review_attaches_only_explicitly_requested_page(self):
        self.start()
        a=self.act('submit',**self.draft,answers={self.q:'I do not know'})['attempts'][0]
        params={'attempt_id':a['id'],'question_id':self.q,'question':'What is reflexive?'}
        self.model.side_effect=None
        self.model.return_value={'answer':'Every element is related to itself.'}
        self.act('explain',**params)
        self.assertIsNone(self.model.call_args.kwargs['originals'])
        self.act('explain',**params,original_page=1)
        file,=self.model.call_args.kwargs['originals']
        self.assertEqual(file['pages'],'1')
        self.assertIn('Relations',practice_paper.pdf_text(file['raw'],1,self.selection['box']))
        with self.assertRaises(app.Problem):
            self.act('explain',**params,original_page=2)

    def test_text_original_rejects_arbitrary_inline_prompts_and_updated_content(self):
        self.start('Paper.md','# Question\n\nWhat is injective?')
        data={**self.draft,'question_id':self.q,'area':'paper'}
        with patch.object(reading_tools,'translate',return_value={'text':'单射'}):
            self.assertEqual(self.act('translate',**data,quote='injective')['text'],'单射')
            with self.assertRaises(app.Problem):
                self.act('translate',**data,quote='unrelated')
            self.rounds.prep.file(self.key)[0].write_text('replacement')
            with self.assertRaises(app.Problem):
                self.act('translate',**data,quote='replacement')
