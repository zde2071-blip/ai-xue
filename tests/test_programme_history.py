"""Entirely synthetic SITS versions and an offline model."""
import base64
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject as Name

import server as app
from exam_store import Exams
from programme_tables import pdf_rows
from tests.test_school_pipeline import packet


def pdf():
    writer = PdfWriter()
    font = writer._add_object(DictionaryObject({Name('/Type'): Name('/Font'), Name('/Subtype'): Name('/Type1'),
                                                Name('/BaseFont'): Name('/Helvetica')}))
    # Two pages: the stage heading and columns need to survive the page break.
    pages = [[(30, 760, 'BIO111 Computer Systems'), (30, 720, 'Level 1 - Stage 2'),
              (30, 680, 'Module Code'), (110, 680, 'Module Title'), (280, 680, 'Credit'),
              (370, 680, 'Pre-Requisites'), (490, 680, 'Semester')],
             [(30, 750, 'CPT107'), (110, 750, 'Discrete Mathematics and Statistics'), (280, 750, '5'),
              (370, 750, 'MTH999'), (490, 750, '1'), (370, 730, 'CPT211'),
              (30, 710, 'CPT111'), (110, 716, 'Introduction to Programming'),
              (110, 704, 'in Java'), (280, 710, '5'), (490, 710, '2')]]
    for values in pages:
        page = writer.add_blank_page(width=600, height=800)
        page[Name('/Resources')] = DictionaryObject({Name('/Font'): DictionaryObject({Name('/F1'):font})})
        body = DecodedStreamObject()
        body.set_data(' '.join(f'BT /F1 9 Tf {x} {y} Td ({s}) Tj ET' for x,y,s in values).encode())
        page[Name('/Contents')] = writer._add_object(body)
    out = io.BytesIO()
    writer.write(out)
    return base64.b64encode(out.getvalue()).decode()


def row(code, title):
    return {'code':code, 'title':title, 'credits':'5', 'year':'Year 2', 'term':'1'}


def plan():
    return {'programme':'BSc Example', 'status':'ok', 'versions':[
        {'label':'2026/27', 'current':True, 'rows':[row('ADS102', 'Discrete Mathematics and Statistics'),
            row('SOE104','Java Programming'),row('BIO111','Computer Systems')]},
        {'label':'2025/26', 'current':False, 'file':pdf()},
        {'label':'2024/25', 'current':False, 'rows':[row('CPT107','Discrete Mathematics and Statistics'),
                                                   row('BIO111','Computer Systems')]}]}


class Programme(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root/'vault', CONFIG=root/'local/provider.json'))
        self.store = Exams(vars(app))
        self.online = self.enterContext(patch.object(app,'active_ai',return_value={'connected':True}))
        self.ask = self.enterContext(patch.object(app,'ask',return_value={'matches':[]}))
        self.exam = self.add('ADS102')

    def add(self, course):
        return self.store.save({'etag':self.tag(), 'fields':{
            'course':course,'title':'期末考试','date':'2027-01-13'}})['saved_id']

    def tag(self):
        return self.store.read()[2]

    def read(self, data, **kw):
        return app.route_post('/api/schools/programme', {'exam_id':self.exam, 'etag':self.tag(), 'plan':data, **kw})

    def test_pdf_columns_multiline_and_continuations(self):
        rows = pdf_rows(pdf())
        self.assertEqual(rows, [{**row('CPT107','Discrete Mathematics and Statistics'), 'page':2},
                                {**row('CPT111','Introduction to Programming in Java'), 'term':'2','page':2}])

    def test_only_three_prior_years_reach_matching_ai_and_cache(self):
        data = plan()
        data['versions'].pop(2)  # no 2024/25
        data['versions'] += [
            {'label':'2023/24','current':False,'rows':[row('CPT107','Discrete Mathematics and Statistics')]},
            {'label':'2019/20','current':False,'rows':[row('CSE107','Discrete Mathematics and Statistics')]},
            {'label':'2022/23','current':False,'file':'ignored'}]
        data['versions'].reverse()
        data['missing'] = ['2018/19']
        with patch('school_programme.pdf_rows', wraps=pdf_rows) as parse:
            result = self.read(data)
            parse.assert_called_once()
        self.assertEqual(result['report']['versions'], ['2026/27','2025/26','2023/24'])
        self.assertEqual(result['report']['missing'], [])
        item, = result['settings']['ADS102']['history']['candidates']
        self.assertEqual(item['code'], 'CPT107')
        sent = self.ask.call_args.args[0][1]['content']
        self.assertIn('2023/24', sent)
        self.assertNotIn('CSE107', sent)
        self.assertNotIn('2019/20', sent)
        data['versions'] = data['versions'][2:]
        data['missing'] = []
        self.assertTrue(self.read(data)['cached'])
        self.ask.assert_called_once()

    def test_old_cache_is_trimmed_without_editing_confirmed_codes_or_the_file(self):
        self.read(plan())
        doc, _, etag, _ = self.store.read()
        item = doc['etd_settings']['ADS102']
        item['extra'] = ['CSE107']
        history = item['history']
        history['versions'].append('2019/20')
        history['missing'] = ['2018/19']
        older = {'label':'2019/20','page':18}
        first, = history['candidates']
        first['sources'].append(older)
        history['candidates'].append({**first, 'code':'CSE107', 'sources':[older]})
        self.store.write(doc, etag)
        before = self.tag()
        config = self.store.view()['etd_settings']['ADS102']
        self.assertEqual(config['extra'], ['CSE107'])
        self.assertNotIn('2019/20', json.dumps(config['history']))
        self.assertNotIn('2018/19', json.dumps(config['history']))
        self.assertNotIn('CSE107', json.dumps(config['history']))
        self.assertEqual(config['history']['candidates'][0]['code'], 'CPT107')
        self.assertEqual(before,self.tag())
        data = plan()
        data['missing'] = ['2019/20','2023/24']
        self.ask.side_effect = app.Problem('offline',502)
        checked = self.read(data)['settings']['ADS102']
        self.assertEqual(checked['extra'], ['CSE107'])
        self.assertNotIn('CSE107', json.dumps(checked['history']))

    def test_window_moves_with_the_programme_even_if_current_download_failed(self):
        data = plan()
        data['versions'][0]['current'] = False
        data['versions'].append({'label':'2023/24','current':False,
                                 'rows':[row('CSE107','Discrete Mathematics and Statistics')]})
        data['missing'] = ['2027/28']
        result = self.read(data)
        self.assertEqual(result['report']['versions'], ['2026/27','2025/26','2024/25'])
        self.assertEqual(result['report']['missing'], ['2027/28'])
        self.assertNotIn('CSE107', json.dumps(result))
        data['missing'] = []
        with self.assertRaises(app.Problem):
            self.read(data)

    def test_real_routes_candidates_require_explicit_save_and_stay_local_to_course(self):
        self.add('SOE104')
        data = plan()
        before = self.tag()
        result = self.read(data)
        self.assertNotEqual(before, result['etag'])
        config = result['settings']['ADS102']
        self.assertEqual(config['previous'], [])
        self.assertEqual(config['extra'], [])
        item, = config['history']['candidates']
        self.assertEqual(item['code'], 'CPT107')
        self.assertEqual(item['sources'], [{'label':'2025/26','page':2},{'label':'2024/25'}])
        self.assertEqual(config['history']['current']['sources'], [{'label':'2026/27'}])
        messages = self.ask.call_args.args[0]
        shared = messages[1]['content']
        self.assertEqual(set(json.loads(shared)), {'current','history'})
        for hidden in ['MTH999','CPT211','BIO111','BSc Example',data['versions'][1]['file'][:70]]:
            self.assertNotIn(hidden, shared)
            self.assertNotIn(hidden, json.dumps(config['history']['candidates']))
        self.assertNotIn(data['versions'][1]['file'][:70], self.store.path.read_text())
        self.assertTrue(self.read(data)['cached'])
        self.ask.assert_called_once()
        with self.assertRaises(app.Problem) as fail:
            self.read(data,etag=before)
        self.assertEqual(fail.exception.status,409)
        app.route_post('/api/schools/etd',{'action':'save','exam_id':self.exam,'etag':self.tag(),'extra':['CPT107']})
        view = Exams(vars(app)).view()['etd_settings']
        self.assertEqual(view['ADS102']['extra'],['CPT107'])
        self.assertEqual(view['SOE104']['extra'],[])
        self.assertEqual(view['ADS102']['history'],config['history'])
        self.assertEqual(self.store.find(self.exam)['course'],'ADS102')
        self.assertFalse(self.store.find(self.exam).get('previous_codes'))
        self.assertEqual(self.read(data)['report']['count'], 0)

    def test_only_grounded_ai_references_can_suggest_a_rename(self):
        exam = self.add('SOE104')
        self.ask.return_value={'matches':[
            {'course':'SOE104','ref':2,'reason':'课程内容接近，但学期不同'},
            {'course':'SOE104','ref':-1,'reason':'猜测'}, {'course':'SOE104','ref':True,'reason':'猜测'},
            {'course':'ADS102','ref':1,'reason':'其他课程'}, {'course':'SOE104','ref':3,'reason':'同年并列'},
            {'course':'SOE104','ref':1,'reason':'其实应查 FAKE101'},
            {'course':'SOE104','ref':1,'reason':'猜测','code':'CPT211'}]}
        result = self.read(plan(),exam_id=exam)
        self.assertEqual(result['report']['status'],'partial')
        item, = result['settings']['SOE104']['history']['candidates']
        self.assertEqual((item['code'],item['method'],item['term']),('CPT111','ai','2'))

    def test_keep_previous_evidence_on_partial_lookup_only_for_the_same_programme(self):
        exam = self.add('SOE104')
        self.ask.return_value = {'matches':[{'course':'SOE104','ref':2,'reason':'名称都指向 Java'}]}
        self.read(plan(), exam_id=exam)
        data = plan()
        data['versions'].pop(1)
        data['missing'] = ['2025/26']
        unavailable = self.read(data, exam_id=exam)['settings']['SOE104']
        self.assertEqual(unavailable['extra'], [])
        item, = unavailable['history']['candidates']
        self.assertEqual((item['code'], item['retained'], item['sources']), ('CPT111',True,[{'label':'2025/26','page':2}]))
        self.ask.side_effect = app.Problem('offline', 502)
        recovered = self.read(plan(), exam_id=exam)['settings']['SOE104']['history']
        self.assertTrue(recovered['candidates'][0]['retained'])
        other = self.read({**data,'programme':'BSc Other'}, exam_id=exam)['settings']['SOE104']['history']
        self.assertEqual(other['candidates'], [])

    def test_no_suggestion_for_a_different_enrolled_course_even_without_current_version(self):
        doc, _, etag, _ = self.store.read()
        doc['enrollments'] = [{'course':'ADS102','title':'Discrete Mathematics and Statistics'},
                              {'course':'CPT107','title':'Discrete Mathematics and Statistics'}]
        self.store.write(doc, etag)
        data = plan()
        data['versions'].pop(0)
        data['missing'] = ['2026/27']
        result = self.read(data)
        self.assertEqual(result['settings']['ADS102']['history']['candidates'], [])
        self.assertNotIn('CPT107', self.ask.call_args.args[0][1]['content'])

    def test_failed_optional_sources_preserve_approved_codes_and_evidence(self):
        app.route_post('/api/schools/etd',{'action':'save','exam_id':self.exam,'etag':self.tag(),'extra':['MAN201']})
        self.ask.side_effect=app.Problem('offline',502)
        data=plan()
        data['versions'].append({'label':'2023/24','current':False,'file':'bad pdf'})
        settings=self.read(data)['settings']['ADS102']
        self.assertEqual(settings['extra'],['MAN201'])
        self.assertEqual(settings['history']['missing'],['2023/24'])
        self.assertEqual(settings['history']['status'],'offline')
        self.assertEqual(settings['history']['candidates'][0]['code'],'CPT107')
        etag=self.tag()
        for invalid in [None,{}, {**data,'versions':data['versions'][:1]},
                        {**data,'versions':data['versions']*2},{**data,'url':'https://invalid.example'}]:
            with self.assertRaises(app.Problem):
                self.read(invalid)
            self.assertEqual(etag,self.tag())

    def test_external_edits_while_waiting_for_ai_win(self):
        self.ask.side_effect=lambda *args,**kw:self.add('PHY102')
        with self.assertRaises(app.Problem) as fail:
            self.read(plan())
        self.assertEqual(fail.exception.status,409)
        settings=self.store.view()['etd_settings']
        self.assertIn('PHY102',settings)
        self.assertNotIn('history',settings['ADS102'])

    def test_stage_selection_and_cancellation(self):
        data=plan()
        data['versions'][0]['rows'].append(row('MAT101','Discrete Mathematics and Statistics'))
        def start():
            stage=app.route_post('/api/schools/stage',{'etag':self.tag(),'snapshot':packet()})
            return {'stage':stage['stage'],'etag':stage['etag'],'plan':data}
        state=start()
        response=app.route_post('/api/schools/programme',state)
        self.assertEqual(set(response['settings']),{'MAT101'})
        self.assertEqual(response['settings']['MAT101']['previous'],['MAT099'])
        self.assertEqual(self.store.view()['school_report']['programme']['count'],1)
        self.assertEqual(self.store.view()['enrollments'][0]['course'],'MAT101')
        state=start()
        data['programme']='BSc Other'
        self.ask.side_effect=lambda *args,**kw:app.route_post('/api/schools/cancel',{'stage':state['stage']})
        with self.assertRaises(app.Problem) as fail:
            app.route_post('/api/schools/programme',state)
        self.assertEqual(fail.exception.status,409)
        self.assertEqual(self.store.read()[0]['etd_settings']['MAT101']['history']['programme'],'BSc Example')
