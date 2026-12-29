"""Course directory classification and independent ETD searches through real routes."""
import base64
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from pypdf import PdfWriter

import server as app
import school_papers
from exam_store import Exams
from paper_store import Rounds
from tests.test_school_pipeline import packet, offline


def pdf(width):
    writer = PdfWriter()
    writer.add_blank_page(width=width, height=200)
    data = io.BytesIO()
    writer.write(data)
    return base64.b64encode(data.getvalue()).decode()


class SchoolPapers(unittest.TestCase):
    def setUp(self):
        path = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=path/'vault', CONFIG=path/'config/provider.json'))
        self.store = Exams(vars(app))
        self.ask = self.enterContext(patch.object(app, 'ask', side_effect=offline))
        self.enterContext(patch.object(app, 'active_ai', return_value={'connected': True}))
        self.exam = self.add('MAT101', 'MAT099')

    def add(self, course, previous=''):
        return self.store.save({'etag': self.tag(), 'fields': {
            'course': course, 'previous_codes': previous, 'title': '期末考试', 'date': '2027-01-13'}})['saved_id']

    def tag(self):
        return self.store.read()[2]

    def post(self, endpoint, **body):
        return app.route_post('/api/schools/'+endpoint, {'etag': self.tag(), **body})

    def search(self, **kw):
        return self.post('etd', exam_id=self.exam, **kw)

    def classify(self, **kw):
        return self.post('papers', exam_id=self.exam, **kw)

    def test_supplemental_codes_are_local_to_the_course_and_retry_is_local_to_the_code(self):
        self.exam = self.add('ADS102')
        before = self.tag()
        settings = self.search(action='save', extra=[' cpt 107 ', 'ads102', 'CPT107', 'MAT 201TC'])['settings']
        self.assertEqual(settings['extra'], ['CPT107', 'MAT201TC'])
        with self.assertRaises(app.Problem) as caught:
            self.search(action='save', extra=[], etag=before)
        self.assertEqual(caught.exception.status, 409)
        for malformed in ('bad code', 'CPT107/?', '', 'CPT107;CPT108'):
            with self.assertRaises(app.Problem):
                self.search(action='save', extra=[malformed])
        self.assertEqual(self.store.view()['etd_settings']['MAT101']['extra'], [])
        raw = {'catalog': '/SearchDetail/EXAMXJTLU',
               'lookups': {'ADS102': 'done', 'CPT107': 'done', 'MAT201TC': 'timeout'},
               'papers': [{'course': 'CPT107', 'year': '2025-2026', 'title': 'Course',
                           'route': '/PaperDetail/3/EXAMXJTLU/'+i} for i in ('1', '1', '2')]}
        fresh = self.search(action='results', etd=raw)
        self.assertTrue(fresh['partial'])
        self.assertEqual(len(fresh['downloads']), 2)
        self.assertEqual(fresh['settings']['results']['ADS102'], {'state': 'done', 'count': 0})
        self.assertEqual(fresh['settings']['results']['CPT107']['count'], 2)
        receipts = []
        for i, row in enumerate(fresh['downloads']):
            self.assertEqual((row['course'], row['matched_code']), ('ADS102', 'CPT107'))
            item = self.post('material', id=row['id'], attachment={'filename': f'paper{i}.pdf', 'file': pdf(i+100)})
            receipts.append({'id': row['id'], 'items': [item['item']], 'state': 'saved',
                             'detail': {'type': 'FR'[i], 'semester': 'S1'}})
        report = self.post('downloads', stage=fresh['stage'], receipts=receipts)
        self.assertEqual((report['papers'], report['failed']), (2, 0))
        self.assertEqual(self.search(action='results', etd=raw)['downloads'], [])
        retry = self.search(action='results', only='CPT107',
                            etd={'lookups': {'CPT107': 'policy'}, 'partial': True, 'papers': []})
        self.assertEqual(retry['settings']['results']['CPT107']['state'], 'policy')
        self.assertEqual(retry['settings']['results']['MAT201TC']['state'], 'timeout')
        self.assertTrue(retry['partial'])
        with self.assertRaises(app.Problem):
            self.search(action='results', only='MAT101', etd=raw)
        files = Rounds(vars(app)).view(self.exam)['materials']
        self.assertEqual({m['paper_type'] for m in files}, {'F', 'R'})
        self.assertTrue(all(m['matched_code']=='CPT107' for m in files))
        self.search(action='save', extra=[])
        self.assertEqual(self.store.find(self.exam)['course'], 'ADS102')
        self.assertFalse(self.store.find(self.exam).get('previous_codes'))
        self.assertEqual(len(Rounds(vars(app)).view(self.exam)['materials']), 2)
        self.ask.assert_not_called()

    def test_school_sync_uses_extra_codes_without_changing_enrollment_or_formal_matching(self):
        self.search(action='save', extra=['MAT099', 'BIO 208'])
        raw = packet()
        raw['etd'].update(catalog='/SearchDetail/exams', lookups={'MAT101':'done','MAT099':'done','BIO208':'done'})
        raw['etd']['papers'][0].update(course='BIO208')
        stage = self.post('stage', snapshot=raw)
        self.assertEqual([r['course'] for r in stage['courses']], ['MAT101'])
        paper, = [r for r in stage['downloads'] if r['kind']=='paper']
        self.assertEqual((paper['course'], paper['matched_code']), ('MAT101', 'BIO208'))
        settings = self.store.view()['etd_settings']['MAT101']
        self.assertEqual((settings['previous'], settings['extra']), (['MAT099'], ['BIO208']))
        self.assertEqual(settings['results']['BIO208'], {'count': 1, 'state': 'done'})
        self.assertEqual(self.store.find(self.exam)['previous_codes'], 'MAT099')

    def test_tree_only_cache_pair_correction_and_source_deduplication(self):
        raw = packet()
        course = raw['lm']['courses'][0]
        course['materials'] = [
            {'id': 5, 'kind':'resource', 'title':'Tutorial 12', 'section':'Week 12'},
            {'id': 6, 'kind':'folder', 'title':'Revision', 'section':'Week 12 / Support',
             'section_path':['Week 12','Support'], 'members':[
                 {'name':'01.pdf', 'folders':['A']}, {'name':'02.pdf', 'folders':['A']},
                 {'name':'01.pdf', 'folders':['B']}]},
            {'id': 7, 'kind':'quiz', 'title':'Mock Quiz', 'availability':'Closes Friday'}]
        stage = self.post('stage', snapshot=raw)
        receipts = []
        for row in stage['downloads']:
            if row['title']=='Tutorial 12':
                continue
            entries = [('01.pdf',['A'],100), ('02.pdf',['A'],105), ('01.pdf',['B'],103)] if row['kind']=='material' else [('past.pdf',[],103)]
            files = [self.post('material', id=row['id'], folders=path, order=i,
                        attachment={'filename': name, 'file': pdf(width)})['item']
                     for i, (name,path,width) in enumerate(entries)]
            receipts.append({'id':row['id'], 'state':'saved', 'items':files})
        self.post('downloads', stage=stage['stage'], receipts=receipts)
        def model(messages, *args, **kwargs):
            payload = json.loads(messages[1]['content'])
            self.assertNotIn('originals', kwargs)
            self.assertEqual(set(payload), {'course','name','directory'})
            self.assertEqual(payload['directory'], [
                [['Week 12'], [[1, 'Tutorial 12']]],
                [['Week 12', 'Support', 'Revision', 'A'], [[2, '01.pdf'], [3, '02.pdf']]],
                [['Week 12', 'Support', 'Revision', 'B'], [[4, '01.pdf']]],
                [[], [[5, 'Mock Quiz', 'Quiz']]]])
            return {'papers': [{'ref':2, 'kind':'sample', 'answers':[3]}, {'ref':4, 'kind':'past'}]}
        self.ask.side_effect = model
        self.assertEqual(self.classify(action='classify')['count'], 2)
        self.assertTrue(self.classify(action='classify')['reused'])
        self.ask.assert_called_once()
        materials = Rounds(vars(app)).view(self.exam)['materials']
        self.assertEqual(len(materials), 2)
        sample, = [m for m in materials if m['kind']=='mock']
        past, = [m for m in materials if m['kind']=='past']
        self.assertEqual(sample['answers'][0]['title'], '02.pdf')
        self.assertEqual(past['origin'], 'etd')
        self.assertEqual(past['also'][0]['origin'], 'learning_mall')
        self.assertNotEqual(sample['school_ref'], past['also'][0]['ref'])
        quiz, = [r for r in self.store.view()['resources'] if r['kind']=='quiz']
        self.assertEqual(quiz['availability'], 'Closes Friday')
        with self.assertRaises(app.Problem):
            self.classify(action='correct', ref=quiz['id'], kind='sample')
        self.classify(action='correct', ref=sample['school_ref'], kind='lesson')
        self.post('stage', snapshot=raw)
        self.assertTrue(self.classify(action='classify')['reused'])
        self.assertEqual(len(Rounds(vars(app)).view(self.exam)['materials']), 1)
        self.classify(action='correct', ref=sample['school_ref'], kind='auto')
        self.assertEqual(len(Rounds(vars(app)).view(self.exam)['materials']), 2)
        course['materials'][0]['title'] = 'New title'
        self.post('stage', snapshot=raw)
        self.ask.side_effect = None
        for value in (None, [{}], [{'ref':True,'kind':'sample'}], [{'ref':5,'kind':'past'}],
                      [{'ref':9,'kind':'sample'}], [{'ref':2,'kind':'sample','answers':[2]}],
                      [{'ref':2,'kind':'past'},{'ref':2,'kind':'sample'}]):
            self.ask.return_value={'papers':value}
            with self.assertRaises(app.Problem):
                self.classify(action='classify')
        self.assertEqual(len(Rounds(vars(app)).view(self.exam)['materials']), 2)
        self.ask.return_value={'papers':[]}
        self.assertFalse(self.classify(action='classify')['count'])

    def test_manual_recheck_uses_the_latest_complete_directory_and_preserves_retired_originals(self):
        raw = packet()
        self.post('stage', snapshot=raw)
        old = next(r['id'] for r in self.store.read()[0]['resources'].values() if r['title']=='Creative Reading')
        raw['lm']['courses'][0]['materials'] = [
            {'id': 75, 'kind': 'resource', 'title': 'New list', 'section': 'Revision'}]
        self.post('stage', snapshot=raw)
        self.ask.side_effect = None
        self.ask.return_value = {'papers': []}
        self.classify(action='classify')
        payload = json.loads(self.ask.call_args.args[0][1]['content'])
        self.assertEqual(payload['directory'], [[['Revision'], [[1, 'New list']]]])
        self.assertIn(old, self.store.read()[0]['resources'])

    def test_partial_classification_does_not_remove_earlier_tags_or_get_cached(self):
        row={'kind':'material','activity':'resource','course':'MAT101','id':'a','title':'Revision'}
        doc={'resources':{'a':row}}
        tree=school_papers.directory([row], 'MAT101')
        school_papers.commit(doc,'MAT101',tree,school_papers.check([{'ref':1,'kind':'sample'}],tree))
        row['title']='Edited title'
        new=school_papers.directory([row], 'MAT101')
        school_papers.commit(doc,'MAT101',new,{},False)
        self.assertTrue(school_papers.pending(doc,'MAT101',new))
        self.assertEqual(school_papers.projection(row)['paper_files'][0]['kind'],'sample')

    def test_combined_response_outcomes_are_cached_and_retried_independently(self):
        raw = packet()
        raw['lm']['courses'][0]['fullname']='Mathematical ideas'
        def omit_papers(*a, **kw):
            result=offline(*a, **kw)
            del result['papers']
            return result
        self.ask.side_effect=omit_papers
        def analyze():
            stage=self.post('stage', snapshot=raw)
            return self.post('ai-analyze', stage=stage['stage'], course='MAT101')
        checked=analyze()
        self.assertIn('试卷分类未完成', str(checked['warnings']))
        self.assertEqual(checked['assessments'], 4)
        self.ask.assert_called_once()
        self.ask.side_effect=offline
        self.assertFalse(analyze()['warnings'])
        message=json.loads(self.ask.call_args.args[0][1]['content'])
        self.assertNotIn('sources',message)
        self.assertEqual(message['name'],'Mathematical ideas')
        self.assertEqual(self.ask.call_count,2)
        self.assertTrue(analyze()['reused'])
        self.assertEqual(self.ask.call_count,2)
        raw['lm']['courses'][0]['materials'][0]['title']='Changed'
        raw['ebridge']['handbooks'][0]['text']+=' updated'
        self.ask.side_effect=None
        self.ask.return_value={'papers':[{'ref':1,'kind':'sample'}]}
        self.assertIn('考核核对未完成', str(analyze()['warnings']))
        self.assertTrue(self.classify(action='classify')['reused'])
        self.assertEqual(self.ask.call_count,3)
        self.ask.side_effect=offline
        analyze()
        self.assertNotIn('directory',json.loads(self.ask.call_args.args[0][1]['content']))
