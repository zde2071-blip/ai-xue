import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import calendar_store
import campus
import server as app


class CampusTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(app,'VAULT',Path(self.enterContext(tempfile.TemporaryDirectory()))))
        self.store=calendar_store.Calendar(vars(app))
        self.row={'code':'TEST101','title':'Vectors','kind':'Lecture','start':'09:00',
                  'end':'10:00','weekday':1,'weeks':[1,2,4]}
        self.data={'term':'2026-1','classes':[self.row],'etag':self.store.document()['etag']}

    def test_preview_then_one_save_and_resync_preserves_manual_records(self):
        doc=self.store.document()
        doc['events']=[dict(id='manual',title='My plan',date='2026-09-01')]
        before=self.store.save(doc)
        self.data['etag']=before['etag']
        self.data['classes'].append(dict(self.row,weeks=[2,5]))
        preview=app.route_post('/api/campus/preview',self.data)
        self.assertEqual(preview['classes'][0]['weeks'],[1,2,4,5])
        self.assertEqual(self.store.document(),before)
        self.assertEqual(app.route_post('/api/campus/save',self.data)['courses'],['TEST101'])
        doc=self.store.document()
        self.assertEqual(doc['events'],before['events'])
        self.assertEqual(len(calendar_store.semester_periods(doc)),2)
        self.assertEqual(doc['sources'][-1]['course_titles'],{'TEST101':'Vectors'})
        self.assertIn('2026-10-05',[r['start'] for r in doc['calendar'] if r['week']==4])
        with self.assertRaises(app.Problem) as conflict:
            app.route_post('/api/campus/save',self.data)
        self.assertEqual(conflict.exception.status,409)
        self.data.update(etag=doc['etag'],classes=[dict(self.row,weeks=[5])])
        app.route_post('/api/campus/save',self.data)
        after=self.store.document()
        self.assertEqual(len(after['timetable']),1)
        self.assertEqual(after['timetable'][0]['weeks'],[5])
        self.assertEqual(after['calendar'],doc['calendar'])

    def test_public_calendar_only_and_both_semesters(self):
        app.route_post('/api/campus/save',{'etag':self.data['etag']})
        self.assertFalse(self.store.document()['timetable'])
        for term in ('2026-1','2026-2'):
            app.route_post('/api/campus/save',dict(self.data,term=term,etag=self.store.document()['etag']))
        self.assertEqual(len(self.store.document()['timetable']),2)

    def test_invalid_or_unrelated_fields_abort_the_batch(self):
        for change in ({'weeks':[14]},{'weekday':True},{'email':'x'},{'title':123},
                       {'start':'11:00'},{'code':'invalid'},{'weeks':[]}):
            with self.subTest(change=change),self.assertRaises(app.Problem):
                app.route_post('/api/campus/save',dict(self.data,classes=[self.row,dict(self.row,**change)]))
        self.assertFalse(self.store.path.exists())

    def test_campus_suffix_and_labeled_title_survive_save(self):
        row=dict(self.row,code='ABC101TC',title='Numerical Analysis')
        app.route_post('/api/campus/save',dict(self.data,classes=[row]))
        document=self.store.document()
        self.assertEqual(document['timetable'][0]['course'],'ABC101TC')
        self.assertEqual(document['sources'][-1]['course_titles'],{'ABC101TC':'Numerical Analysis'})

    def test_extension_package(self):
        with zipfile.ZipFile(io.BytesIO(campus.extension(app.ROOT))) as archive:
            manifest=json.loads(archive.read('manifest.json'))
            self.assertEqual(manifest['permissions'],['storage'])
            self.assertEqual(manifest['content_scripts'][1]['matches'],['https://ebridge.xjtlu.edu.cn/*'])
            self.assertEqual(set(archive.namelist()),{'manifest.json','connect.js','worker.js','portal.js','timetable.js'})
