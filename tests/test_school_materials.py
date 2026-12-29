import json
import base64
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import server as app
from tests.legacy_school import fixture
from exam_evidence import notice_fields, notice_tips
from exam_store import Exams
from paper_store import Rounds
from tests.test_exam_store import snapshot


class SchoolMaterials(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=directory / 'vault', CONFIG=directory / 'config/provider.json'))
        self.exams = Exams(vars(app))
        self.rounds = Rounds(vars(app))

    def sync(self, incoming):
        preview = fixture(app, '/api/schools/preview', {'snapshot': incoming})
        return fixture(app, '/api/schools/merge', {
            **preview, 'snapshot': incoming,
            'selected': [c['id'] for c in preview['changes'] if not c.get('locked')],
        })

    def download(self, source, filename, content):
        return app.route_post('/api/schools/material', {
            'etag': self.exams.view()['etag'], 'id': source['id'],
            'attachment': {'filename': filename, 'file': base64.b64encode(content).decode()},
        })['item']

    def test_online_handbook_enrollment_and_old_code_title(self):
        incoming = snapshot()
        course = incoming['ebridge']['rows'][0][0]
        incoming['ebridge'].update(modules=[course], handbooks=[{
            'course': course, 'text': 'Final exam 60%\nScope: Limits\nFormerly MAT099',
        }])
        incoming['etd']['papers'] = [{
            'course': 'MAT099', 'title': 'MAT099 Final 2023', 'year': '2023',
            'route': '/PaperDetail/1/exams/7',
        }]
        incoming['lm']['courses'][0]['materials'].append(
            {'kind': 'quiz', 'id': '987', 'title': 'Mock Quiz'})
        result = self.sync(incoming)
        self.assertEqual(result['school_report']['ebridge']['modules'], 1)
        rows = {row['kind']: row for row in result['resources']}
        self.assertEqual(rows['paper']['course'], course)
        self.assertEqual(rows['paper']['matched_code'], 'MAT099')
        self.assertEqual(rows['quiz']['access'], 'online')
        self.assertEqual(result['exams'][0]['weight'], '60%')

    def test_extraction_retains_original_sentences_and_official_fields(self):
        text = (
            'The final exam covers Weeks 3–7.\n'
            'The final is closed-book and counts for 60% of the final grade.\n'
            'The exam consists of multiple-choice questions (30%) and short answers (70%).\n'
            'Please bring your student ID and a calculator.\n'
            'You may bring two A4 pages of handwritten notes.\n'
            '建议大家重点复习第六周和第七周。请携带学生证和身份证。\n'
            'Please arrive 20 minutes early.\n'
            'For the mock exam you may bring formula sheets.\n'
            'The student union is hosting a lecture next Tuesday.'
        )
        self.assertEqual([(tip['kind'], tip['text']) for tip in notice_tips('Final exam', text)], [
            ('bring', 'Please bring your student ID and a calculator.'),
            ('permitted', 'You may bring two A4 pages of handwritten notes.'),
            ('revision', '建议大家重点复习第六周和第七周。'),
            ('bring', '请携带学生证和身份证。'),
            ('logistics', 'Please arrive 20 minutes early.'),
        ])
        fields = notice_fields('Final exam', text)
        self.assertEqual(fields['scope'], 'Weeks 3–7')
        self.assertIn('closed-book', fields['requirements'])
        self.assertIn('60%', fields['weight'])
        self.assertIn('multiple-choice questions (30%)', fields['question_types'])

    def test_sync_offers_missing_originals_from_unchanged_activities(self):
        incoming = snapshot()
        incoming['lm']['courses'][0]['materials'] = [
            {'id': 3, 'kind': 'folder', 'title': 'Revision folder', 'files': ['A.md', 'B.md']},
        ]
        merged = self.sync(incoming)
        folder = next(row for row in merged['resources'] if row['kind'] == 'material')
        self.download(folder, 'A.md', b'# First original')
        preview = fixture(app, '/api/schools/preview', {'snapshot': incoming})
        self.assertFalse(preview['changes'])
        self.assertEqual(preview['pending_originals'], [folder['id']])
        self.download(folder, 'B.md', b'# Second original')
        preview = fixture(app, '/api/schools/preview', {'snapshot': incoming})
        self.assertFalse(preview['pending_originals'])

    def test_sync_extracts_named_topics_as_scope_with_notice_evidence(self):
        incoming = snapshot()
        incoming['lm']['courses'][0]['notices'] = [{
            'id': 6, 'title': 'Final exam guidance',
            'body': 'The final exam covers eigenvalues, Gaussian elimination and convergence.',
        }]
        exam, = self.sync(incoming)['exams']
        scope = 'eigenvalues, Gaussian elimination and convergence'
        self.assertEqual(exam['scope'], scope)
        self.assertEqual(exam['references']['scope'], {'source': 'Final exam guidance', 'evidence': scope})
        self.assertNotIn('scope', notice_fields('Final exam', '本次考试为闭卷。'))

    def test_school_scope_attachment_can_name_the_exam_in_its_filename(self):
        scope = 'Scope: eigenvalues and Gaussian elimination'
        source = app.route_post('/api/schools/handbook', {
            'course': 'MAT101',
            'attachment': {'filename': 'Final_Exam_Scope.md', 'file': base64.b64encode(scope.encode()).decode()},
        })
        excerpt, = source['excerpts']
        self.assertIn('Final Exam Scope', excerpt)
        self.assertIn(scope, excerpt)

    def test_revision_guide_applies_scope_to_the_matching_exam(self):
        incoming = snapshot()
        row = incoming['lm']['courses'][0]
        row['materials'] = [{'id': 9, 'kind': 'resource', 'title': 'Revision Guide'}]
        row['handbooks'] = [{'id': 9, 'filename': 'Revision_Guide.pdf', 'excerpts': [
            'Final Exam\nThe final exam covers the lectures and tutorials of week 1 → 12',
        ]}]
        exam, = self.sync(incoming)['exams']
        self.assertEqual(exam['scope'], 'the lectures and tutorials of week 1 → 12')
        from exam_progress import scope_weeks
        self.assertEqual(scope_weeks(exam['scope']), list(range(1, 13)))

    def test_tips_only_pin_to_the_named_assessment_and_keep_provenance(self):
        incoming = snapshot()
        incoming['lm']['courses'][0]['notices'] = [
            {'id': 6, 'title': 'Final exam', 'body': 'Bring your calculator.'},
            {'id': 7, 'title': 'Midterm exam', 'body': 'You may bring an A4 formula sheet.'},
            {'id': 8, 'title': 'Revision', 'body': 'Please review Weeks 6 and 7.'},
            {'id': 9, 'title': 'Final reminders', 'body': 'Bring your calculator.'},
        ]
        midterm = self.exams.save({'etag': self.exams.view()['etag'], 'fields': {
            'course': 'MAT101', 'title': 'Midterm',
        }})['saved_id']
        result = self.sync(incoming)
        final = next(row for row in result['exams'] if row['id'] != midterm)
        only_tip, = final['teacher_tips']
        self.assertEqual(only_tip['text'], 'Bring your calculator.')
        self.assertTrue(only_tip['url'].endswith('?d=6'))
        self.assertEqual(next(r for r in result['exams'] if r['id'] == midterm)['teacher_tips'][0]['kind'], 'permitted')
        unassigned = next(r for r in result['resources'] if r['title'] == 'Revision')
        self.assertEqual(unassigned['exam_id'], '')
        self.assertEqual(unassigned['teacher_tips'][0]['text'], 'Please review Weeks 6 and 7.')

    def test_sample_title_and_folder_filename_are_separate_from_etd(self):
        incoming = snapshot()
        incoming['lm']['courses'][0]['materials'] = [
            {'id': 2, 'kind': 'resource', 'title': 'Specimen exam', 'section': 'Week 6'},
            {'id': 3, 'kind': 'folder', 'title': 'Revision folder',
             'files': ['Past Paper.md', 'Tutorial.md'], 'section': 'Week 6 · Tutorials'},
            {'id': 6, 'kind': 'resource', 'title': 'General reading'},
        ]
        data = self.sync(incoming)
        exam = data['exams'][0]['id']
        specimen = next(row for row in data['resources'] if row['title'] == 'Specimen exam')
        folder = next(row for row in data['resources'] if row.get('activity') == 'folder')
        reading = next(row for row in data['resources'] if row['title'] == 'General reading')
        self.assertNotIn('practice_source', specimen)
        self.assertEqual(folder['paper_files'], [])
        def decide(messages, *args, **kwargs):
            payload = json.loads(messages[1]['content'])
            ids = {item[1]:item[0] for _, group in payload['directory'] for item in group}
            return {'papers': [{'ref': ids['Specimen exam'], 'kind':'sample'},
                               {'ref': ids['Past Paper.md'], 'kind':'past'}]}
        with patch.object(app, 'ask', side_effect=decide):
            app.route_post('/api/schools/papers', {'action':'classify','exam_id':exam,'etag':data['etag']})
        self.assertEqual((folder['class_type'], folder['weeks'], reading['class_type']), ('Tutorial', [6], 'Other'))
        past = next(row for row in data['resources'] if row['kind'] == 'paper')
        self.assertEqual(past['origin'], 'etd')
        self.assertTrue(past['url'].endswith('#/PaperDetail/1/past/2'))
        self.assertEqual(self.rounds.view(exam)['materials'], [])

        with patch.object(app, 'ask', side_effect=AssertionError('Downloads must not start AI')):
            tutorial = self.download(folder, 'Tutorial.md', b'What is 2 + 3?\n\nA. 5\nB. 6')
            after_partial = self.exams.lesson_scope(exam)['items']
            self.assertTrue(any(row['id'] == folder['id'] for row in after_partial))
            self.download(folder, 'Past Paper.md', b'# Past Paper')
            self.download(specimen, 'Exam.md', b'# Specimen')
        lessons = self.exams.view()['exams'][0]['progress']['lessons']
        self.assertEqual(next(r for r in lessons if r['source']==tutorial)['directory'][-1], 'Revision folder')
        self.assertIn('Specimen exam', [r['title'] for r in lessons if not r['remote']])
        candidates = self.rounds.view(exam)['materials']
        self.assertEqual({(r['filename'], r['kind']) for r in candidates}, {('Exam.md', 'mock'), ('Past Paper.md', 'past')})
        paper = next(row for row in candidates if row['filename'] == 'Exam.md')
        self.assertEqual(self.rounds.prep.file(paper['id'])[0].read_bytes(), b'# Specimen')
        prepared = self.rounds.action({'action': 'paper', 'exam_id': exam, 'etag': self.rounds.view(exam)['etag'],
                                       'material_id': paper['id'], 'paper': {'title': 'Specimen', 'sheet': 2}})
        self.assertEqual(prepared['papers'][0]['category'], 'sample')
        after_download = self.exams.lesson_scope(exam)['items']
        self.assertFalse(any(row['id'] == folder['id'] for row in after_download))
        self.assertEqual(len({r['id'] for r in after_download}), len(after_download))
        self.assertEqual(app.find_library_item(tutorial)['class_type'], 'Tutorial')
        response = {'questions': [{'type': 'single', 'prompt': 'What is 2 + 3?', 'options': ['5', '6'],
                                   'answer': [], 'source_ids': [tutorial], 'evidence': 'Tutorial.md, question 1'}]}
        with patch.object(app, 'ask', return_value=response):
            result = self.rounds.action({'action': 'classroom', 'exam_id': exam,
                                         'etag': self.rounds.view(exam)['etag'], 'material_ids': [tutorial]})
        self.assertEqual(result['papers'][-1]['questions'][0]['source_kind'], 'classroom')

    def test_partial_timetable_still_merges_other_sources(self):
        incoming = snapshot()
        bad = incoming['ebridge']['rows'][0].copy()
        bad[0], bad[2] = 'ENG101', 'TBC'
        incoming['ebridge']['rows'].append(bad)
        incoming['lm']['partial'] = True
        data = self.sync(incoming)
        self.assertEqual([row['course'] for row in data['exams']], ['MAT101'])
        self.assertEqual(data['school_report']['ebridge'], {'exams': 1, 'partial': True, 'rejected': 1})
        self.assertEqual(data['school_report']['etd']['papers'], 1)
        self.assertTrue(data['school_report']['lm']['partial'])

    def test_legacy_notice_without_body_or_url_still_loads_and_extracts_tips(self):
        saved = self.exams.save({'etag': self.exams.view()['etag'], 'fields': {
            'course': 'ADS102', 'title': '期末考试', 'date': '2026-12-20',
        }})['saved_id']
        doc, _, etag, _ = self.exams.read()
        doc['resources']['notice-legacy-1'] = {
            'id': 'notice-legacy-1',
            'exam_id': saved,
            'course': 'ADS102',
            'kind': 'notice',
            'origin': 'school',
            'title': 'Final Exam Scope & Calculator Reminder',
            'summary': '老师确认不考第 11 章非参数检验；考场提供公式表，允许携带标准科学计算器。',
            'published_at': '2026-12-14',
            'updated_at': '2026-12-16T12:48:47+08:00',
        }
        self.exams.write(doc, etag)
        view = self.exams.view()
        exam = next(row for row in view['exams'] if row['id'] == saved)
        self.assertEqual(len(exam['teacher_tips']), 1)
        self.assertIn('允许携带标准科学计算器', exam['teacher_tips'][0]['text'])
        self.assertEqual(exam['teacher_tips'][0]['url'], '')
        self.assertEqual(exam['teacher_tips'][0]['updated'], '2026-12-16T12:48:47+08:00')
        evidence = app.route_post('/api/exams/evidence', {
            'exam_id': saved,
            'notice_id': 'notice-legacy-1',
            'text': '老师确认不考第 11 章非参数检验；考场提供公式表，允许携带标准科学计算器。',
        })
        self.assertTrue(evidence['entries'])

    def test_section_first_classification_and_learning_mall_order(self):
        from material_metadata import school_material
        lec = school_material('CSI101-L03-L04 Assembly Programming', 'handout.pdf', 'Week 4 | October 5th-9th / Lecture')
        lab = school_material('CSI101-Lab01 Comparing Numbers - Solutions', 'sol.pdf', 'Week 4 | October 5th-9th / Lab')
        self.assertEqual(lec['fields']['class_type'], 'Lecture')
        self.assertEqual(lec['fields']['weeks'], [4])
        self.assertEqual(lab['fields']['class_type'], 'Lab')
        self.assertEqual(lab['fields']['weeks'], [4])
        incoming = snapshot()
        incoming['lm']['courses'][0]['materials'] = [
            {'id': 20, 'kind': 'resource', 'title': 'Zebra Intro', 'section': 'Week 1 / Lecture'},
            {'id': 21, 'kind': 'resource', 'title': 'Alpha Lab', 'section': 'Week 1 / Lab'},
            {'id': 22, 'kind': 'resource', 'title': 'Middle Slides', 'section': 'Week 2 / Lecture'},
        ]
        data = self.sync(incoming)
        lessons = data['exams'][0]['progress']['lessons']
        self.assertEqual([r['title'] for r in lessons], ['Zebra Intro', 'Alpha Lab', 'Middle Slides'])
        self.assertEqual([r['type'] for r in lessons], ['Lecture', 'Lab', 'Lecture'])
        self.assertEqual([r['section'] for r in lessons], ['Week 1 / Lecture', 'Week 1 / Lab', 'Week 2 / Lecture'])
