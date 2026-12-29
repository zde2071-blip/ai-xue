"""School facts and student-confirmed notices share the same field names and conflict rules."""
import base64
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import exam_evidence as facts
from exam_store import Exams
import school_sync
import server as app
from tests.legacy_school import fixture
from tests.test_exam_store import snapshot


GUIDE = """Module code: MAT101
Assessment
Mid-term Test (20%) 15 October 2026
Exam scope: Weeks 1–5
Exam format: 15 MCQs and 1 essay
Coursework 20% 11 November 2026
Final Examination 60% 13 January 2027 09:00–11:00
Exam scope: Weeks 1–12
Revision advice: Work through tutorial 3.
"""


def packet(text=GUIDE):
    return {'course':'MAT101','attachment':{'filename':'Module Handbook.txt','file':base64.b64encode(text.encode()).decode()}}


def school():
    sample=snapshot()
    row=sample['lm']['courses'][0]
    row['materials'].append({'kind':'resource','id':9,'title':'Module handbook'})
    row['handbooks']=[{'id':9,**app.route_post('/api/schools/handbook',packet())}]
    return sample


class ExaminationSources(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app,VAULT=root/'vault',CONFIG=root/'local/provider.json'))
        self.store=Exams(vars(app))

    def import_data(self,source):
        state=fixture(app, '/api/schools/preview',{'snapshot':source})
        chosen=[r['id'] for r in state['changes'] if not r.get('locked')]
        return fixture(app, '/api/schools/merge',{**state,'snapshot':source,'selected':chosen})

    def test_one_course_multiple_exams_guide_conflict_roundtrip(self):
        with patch.object(app,'ask',side_effect=AssertionError('automated sync stays local')):
            raw=school()
            preview=fixture(app, '/api/schools/preview',{'snapshot':raw})
        self.assertFalse(self.store.view()['exams'])
        conflict,=[c for c in preview['changes'] if c.get('alternative')]
        self.assertEqual(conflict['alternative'],{'source':'e-Bridge','value':'2027-01-12'})
        self.assertIn('13 January',conflict['evidence'])
        current=self.import_data(raw)
        exams={e['title']:e for e in current['exams']}
        self.assertEqual(set(exams),{'期中','期末'})
        m,f=exams['期中'],exams['期末']
        self.assertEqual((m['scope'],m['weight'],m['date']),('Weeks 1–5','20%','2026-10-15'))
        self.assertEqual(m['question_types'],'15 MCQs and 1 essay')
        self.assertEqual((f['date'],f['end'],f['weight']),('2027-01-13','11:00','60%'))
        self.assertEqual(f['scope'],'Weeks 1–12')
        self.assertIn('tutorial 3',f['instructions'])
        self.assertIn('课程手册',f['field_sources']['date'])
        self.assertNotIn('Coursework',m['evidence'])
        self.assertIn('13 January',f['references']['date']['evidence'])
        self.assertEqual(f['question_types'],'填空与计算')
        self.assertEqual(self.import_data(raw)['applied'],0)
        saved=self.store.save({'id':f['id'],'etag':current['etag'],'fields':{'date':'2027-01-14'}})
        self.assertNotIn('date',next(x for x in saved['exams'] if x['id']==f['id'])['references'])
        check=fixture(app, '/api/schools/preview',{'snapshot':raw})
        self.assertTrue(next(c for c in check['changes'] if c.get('field')=='date')['locked'])
        kept=self.import_data(raw)
        self.assertEqual(next(x for x in kept['exams'] if x['id']==f['id'])['date'],'2027-01-14')

    def test_two_choices_and_defer_do_not_implicitly_take_timetable(self):
        raw=school()
        def preview():
            return fixture(app, '/api/schools/preview',{'snapshot':raw})
        def commit(p,choices):
            return fixture(app, '/api/schools/merge',{**p,'snapshot':raw,'selected':choices})
        first=preview()
        conflict,=[c for c in first['changes'] if 'alternative_id' in c]
        new=next(c for c in first['changes'] if c['kind']=='exam' and c['exam_id']==conflict['exam_id'])
        self.assertFalse(new['after'].get('date'))
        chosen=[c['id'] for c in first['changes'] if c is not conflict]
        with self.assertRaises(app.Problem):
            commit(first,chosen+[conflict['alternative_id'],conflict['id']])
        def final(state):
            return next(e for e in state['exams'] if e['id']==conflict['exam_id'])
        deferred=commit(first,chosen)
        self.assertFalse(final(deferred).get('date'))
        second=preview()
        date,=[c for c in second['changes'] if 'alternative_id' in c]
        selected=final(commit(second,[date['alternative_id']]))
        self.assertEqual(selected['date'],'2027-01-12')
        self.assertEqual(selected['field_sources']['date'],'e-Bridge')
        self.assertNotIn('date',selected.get('references',{}))
        self.assertFalse(preview()['changes'])
        raw['ebridge']['rows'][0][2]='2027-01-16'
        third=preview()
        self.assertEqual(next(c for c in third['changes'] if 'alternative_id' in c)['alternative']['value'],'2027-01-16')
        self.assertEqual(final(commit(third,[]))['date'],'2027-01-12')
        with self.assertRaises(app.Problem):
            commit(preview(),['not-a-source'])

    def test_changed_timetable_reopens_a_previously_confirmed_handbook_date(self):
        raw=school()
        self.import_data(raw)
        raw['ebridge']['rows'][0][2]='2027-01-16'
        state=fixture(app, '/api/schools/preview',{'snapshot':raw})
        choice,=[c for c in state['changes'] if 'alternative_id' in c]
        self.assertEqual((choice['before'],choice['after'],choice['alternative']['value']),
                         ('2027-01-13','2027-01-13','2027-01-16'))
        self.import_data(raw)
        self.assertEqual(self.import_data(raw)['applied'],0)

    def test_notice_matching_requires_a_unique_sitting_in_the_right_course(self):
        exams=[{'id':'a','course':'MAT101','title':'随堂测验'},{'id':'b','course':'MAT101','title':'期末考试'},
               {'id':'c','course':'MAT101','title':'Quiz 2'},{'id':'d','course':'BIO101','title':'期末'}]
        def target(title,body=''):
            return facts.notice_target(exams,{'course':'MAT101','title':title,'body':body})
        self.assertEqual(target('Final Exam Scope'),'b')
        self.assertEqual(target('通知','Quiz #2 coverage'),'c')
        self.assertFalse(target('Quiz coverage'))
        self.assertFalse(target('Final project','Weight: 20%'))
        self.assertFalse(target('期末作业要求'))
        self.assertFalse(target('Test results'))
        self.assertFalse(target('通知','考试范围：第 3 周'))
        self.assertFalse(target('Final and Midterm','考试占比：60%'))
        self.assertFalse(target('Quiz 1'))
        exams.append({'id':'e','course':'MAT101','title':'Final Exam'})
        self.assertFalse(target('期末考试安排'))

    def test_notice_and_pasted_unlabelled_content_never_inherit_selected_exam(self):
        self.store.save({'etag':self.store.view()['etag'],'fields':{'course':'MAT101','title':'随堂测验'}})
        raw=snapshot()
        post=raw['lm']['courses'][0]['notices'][0]
        post.update(title='期末考试范围与题型说明',body='考试占比：60%\n考试要求：闭卷')
        saved=self.import_data(raw)
        quiz,final=sorted(saved['exams'],key=lambda r:r['title']!='随堂测验')
        notice=next(r for r in saved['resources'] if r['kind']=='notice')
        self.assertEqual(notice['exam_id'],final['id'])
        wrong_course=app.route_post('/api/exams/evidence',{'exam_id':final['id'],
            'text':'Module code: BIO101\nFinal exam 60%\nExam scope: Weeks 1–5'})
        self.assertFalse(any(row['matches_exam'] for row in wrong_course['entries']))
        def extract(exam):
            return app.route_post('/api/exams/evidence',{'exam_id':exam['id'],'notice_id':notice['id'],'text':notice['body']})['entries'][0]
        self.assertFalse(extract(quiz)['matches_exam'])
        self.assertEqual(extract(quiz)['title'],'期末')
        self.assertTrue(extract(final)['matches_exam'])
        self.assertNotIn('weight',quiz)
        unknown=app.route_post('/api/exams/evidence',{'exam_id':quiz['id'],'text':notice['body']})['entries'][0]
        self.assertFalse(unknown['matches_exam'])
        self.assertEqual(unknown['title'],'场次待确认')

    def test_missing_timetable_only_has_supported_assessments(self):
        sample=school()
        parsed=self.import_data({'lm':sample['lm']})
        self.assertEqual(len(parsed['exams']),2)
        self.assertTrue(parsed['check_partial'])
        merged=self.import_data(sample)
        self.assertEqual(len(merged['exams']),2)
        self.assertEqual(self.import_data(sample)['applied'],0)

    def test_guide_mismatch_or_unlisted_reference_is_rejected(self):
        for text in [GUIDE.replace('MAT101','MTH202'),'Ordinary lecture 1','Mock exam 12 Jan 2027',
                     'Coursework 50%\nSubmission deadline 20 Nov 2027','Final exam 50%\nPassword: not an exam field']:
            with self.subTest(text=text),self.assertRaises(app.Problem):
                app.route_post('/api/schools/handbook',packet(text))
        sample=school()
        sample['lm']['courses'][0]['handbooks'][0]['id']=999
        saved=self.import_data(sample)
        self.assertEqual(saved['school_report']['lm']['rejected'],1)
        self.assertEqual(saved['school_report']['lm']['handbook'],0)
        self.assertEqual(len(saved['exams']),1)

    def test_ambiguous_dates_and_mixed_announcements(self):
        self.assertNotIn('date',facts.fields_for('Final exam 12/04/2027'))
        self.assertNotIn('date',facts.fields_for('Final exam 2027-01-15 or 2027-01-16'))
        self.assertNotIn('date',facts.fields_for('Final exam period 12 Jan 2027'))
        self.assertEqual(facts.fields_for('Quiz date: October 14th, 2027 9:00am')['start'],'09:00')
        sample=school()
        sample['lm']['courses'][0]['notices']=[
            {'id':11,'title':'Midterm arrangements','body':'Exam requirements: Open book'},
            {'id':10,'title':'Reading','body':'Exam weight: 40%'},
            {'id':12,'title':'Final arrangements','body':'考试要求：闭卷'}]
        data=self.import_data(sample)
        self.assertEqual({e['title']:e['requirements'] for e in data['exams']},{'期中':'Open book','期末':'闭卷'})

    def test_unlabelled_email_is_verbatim_and_counts_only_the_real_paper(self):
        text = ("The midterm examination covers Weeks 1–6, excluding Week 3. "
                "The sample paper contains three MCQs. The paper consists of 15 MCQs and one essay. "
                "Please review Tutorial 4.")
        with patch.object(app,'ask',side_effect=AssertionError('local extraction')):
            row, = app.route_post('/api/exams/evidence',{'text':text})['entries']
        self.assertEqual(row['title'],'期中')
        self.assertEqual(row['fields'],{'scope':'Weeks 1–6, excluding Week 3',
                         'question_types':'15 MCQs and one essay','instructions':'Please review Tutorial 4'})
        self.assertTrue(all(value in row['evidence'] for value in row['fields'].values()))
        self.assertEqual(facts.fields_for('本次考试范围为第1到6周，题型为十五道选择题和1篇作文。请复习 Tutorial 4。'),
                         {'scope':'第1到6周','question_types':'十五道选择题和1篇作文','instructions':'请复习 Tutorial 4'})
        self.assertFalse(facts.statements("The sample paper contains three MCQs. The exam may cover Week 6."))
        self.assertFalse(facts.statements("The exam covers Week 1. The exam covers Week 2."))
        self.assertFalse(facts.notice_fields("Final", "The midterm exam covers Weeks 1 to 6."))
        self.assertFalse(facts.notice_fields("Mock exam", "Exam scope: Week 2"))
        self.assertFalse(facts.notice_fields("Final and midterm", "Exam scope: Week 2"))
        self.assertFalse(facts.notice_fields("Final exam – provisional", "Exam scope: Week 2"))
        self.assertTrue(facts.notice_fields("Midterm test", "Exam scope: Week 2"))
        self.assertFalse(facts.notice_fields("Course news", "There are 15 MCQs."))

    def test_notice_preview_uses_the_specific_exam_and_does_not_count_a_sample(self):
        source = snapshot()
        source['lm']['courses'][0]['notices'] = [{
            'id':12,'title':'Final arrangements',
            'body':'The exam will cover Weeks 1–6. The sample paper contains 3 MCQs. '
                   'The exam will contain 15 MCQs and one essay. Please review all sample questions.'}]
        result = self.import_data(source)
        exam, = result['exams']
        self.assertEqual(exam['scope'],'Weeks 1–6')
        self.assertEqual(exam['question_types'],'15 MCQs and one essay')
        self.assertEqual(exam['instructions'],'Please review all sample questions')
        self.assertEqual(self.import_data(source)['applied'],0)

    def test_extract_only_student_approved_values_and_retain_evidence(self):
        body='Revision advice: Read the sample. \nExam format: 15 MCQs + one essay'
        first=self.store.save({'etag':self.store.view()['etag'],'fields':{'course':'MAT101','title':'Quiz'}})
        with patch.object(app,'ask',return_value={'scope':'invented fact','date':'2099-01-01','instructions':'Read the sample.'}) as ask:
            ordinary=app.route_post('/api/exams/evidence',{'text':body})
            ask.assert_not_called()
            assisted=app.route_post('/api/exams/evidence',{'text':body,'use_ai':True,'title':'Quiz'})
        self.assertEqual(assisted['entries'][0]['fields'],{'instructions':'Read the sample.'})
        self.assertEqual(ordinary['entries'][0]['fields']['question_types'],'15 MCQs + one essay')
        self.assertNotIn('instructions',self.store.view()['exams'][0])
        update={'id':first['saved_id'],'etag':first['etag'],'fields':assisted['entries'][0]['fields'],
                'reference':{'source':'老师邮件','evidence':body}}
        exam=app.route_post('/api/exams',update)['exams'][0]
        self.assertEqual(exam['instructions'],'Read the sample.')
        self.assertIn('instructions',exam['manual'])
        self.assertIn('Read the sample.',exam['references']['instructions']['evidence'])
        with self.assertRaises(app.Problem):
            app.route_post('/api/exams',update)

    def test_multiline_labels_chapters_sections_and_unambiguous_dates(self):
        multiline = (
            'Final Examination 2027/01/15 09:00-11:00\n'
            'Exam Scope:\n'
            'Chapters 1 to 6 (Lectures 1-10)\n'
            'Question Types:\n'
            '- Section A: 20 MCQs (40%)\n'
            '- Section B: 3 Short Answer Questions (60%)\n'
        )
        parsed = facts.fields_for(multiline)
        self.assertEqual(parsed['date'], '2027-01-15')
        self.assertEqual(parsed['start'], '09:00')
        self.assertEqual(parsed['end'], '11:00')
        self.assertEqual(parsed['scope'], 'Chapters 1 to 6 (Lectures 1-10)')
        self.assertIn('Section A: 20 MCQs (40%)', parsed['question_types'])
        self.assertIn('Section B: 3 Short Answer Questions (60%)', parsed['question_types'])

        prose = (
            'The final exam covers Chapters 1–5 and consists of 15 MCQs and 2 calculation questions.\n'
            'Section A: 15 MCQs.\n'
            'Section B: 2 calculation questions.'
        )
        extracted = facts.fields_for(prose)
        self.assertEqual(extracted['scope'], 'Chapters 1–5')
        self.assertEqual(extracted['question_types'], '15 MCQs and 2 calculation questions')

        sections_only = 'Section A: 10 MCQs.\nSection B: 3 case studies.'
        self.assertEqual(facts.fields_for(sections_only)['question_types'], 'Section A: 10 MCQs；Section B: 3 case studies')

        cn = '期末考试时间 2027.01.18 14:00，考试范围包括第1-5章和所有实验内容。'
        cn_parsed = facts.fields_for(cn)
        self.assertEqual(cn_parsed['date'], '2027-01-18')
        self.assertEqual(cn_parsed['scope'], '第1-5章和所有实验内容')

        wrapped = 'Final Exam\nCovers Lectures 1\nto 10\n20 MCQs'
        with patch.object(app, 'ask', return_value={'scope': 'Covers Lectures 1 to 10', 'question_types': 'invented'}):
            ai_entry = app.route_post('/api/exams/evidence', {'text': wrapped, 'use_ai': True, 'title': '期末'})['entries'][0]
        self.assertEqual(ai_entry['fields'], {'scope': 'Covers Lectures 1 to 10'})

    def test_structured_ai_extracts_schedule_scope_question_types_and_exam_sources(self):
        saved = self.import_data(snapshot())
        exam = saved['exams'][0]
        notice = (
            'Hi everyone, the final exam will take place on 18 Jan 2027 from 9:00 AM to 11:00 AM in FB235.\n'
            'Topics tested include Linear Algebra and Eigenvalues (Chapters 1 to 4).\n'
            'Part A has 10 multiple choice questions (40%), Part B has 3 problem solving questions (60%).'
        )
        llm_reply = {
            'fields': {
                'date': '2027-01-18',
                'start': '09:00',
                'end': '11:00',
                'location': 'FB235',
                'scope': 'Chapters 1–4（Linear Algebra, Eigenvalues）',
                'question_types': 'Part A: 10 道选择题 (40%)；Part B: 3 道解答题 (60%)',
                'weight': '99%',
            },
            'quotes': {
                'date': '18 Jan 2027',
                'start': '9:00 AM to 11:00 AM',
                'end': '9:00 AM to 11:00 AM',
                'location': 'in FB235',
                'scope': 'Topics tested include Linear Algebra and Eigenvalues (Chapters 1 to 4).',
                'question_types': 'Part A has 10 multiple choice questions (40%), Part B has 3 problem solving questions (60%).',
                'weight': 'totally made up quote',
            },
        }
        with patch.object(app, 'ask', return_value=llm_reply):
            res = app.route_post('/api/exams/evidence', {'exam_id': exam['id'], 'text': notice, 'use_ai': True})
        row = res['entries'][0]
        self.assertEqual(row['fields']['date'], '2027-01-18')
        self.assertEqual(row['fields']['start'], '09:00')
        self.assertEqual(row['fields']['end'], '11:00')
        self.assertEqual(row['fields']['location'], 'FB235')
        self.assertIn('Linear Algebra', row['fields']['scope'])
        self.assertIn('选择题', row['fields']['question_types'])
        self.assertNotIn('weight', row['fields'])

        source_reply = {
            'fields': {'scope': '第1-6周核心内容', 'question_types': '填空与计算'},
            'quotes': {'scope': '考试占比', 'question_types': '填空与计算'},
        }
        with patch.object(app, 'ask', return_value=source_reply):
            agg = app.route_post('/api/exams/evidence', {
                'exam_id': exam['id'], 'from_exam_sources': True, 'use_ai': True,
            })
        self.assertTrue(agg['entries'][0]['matches_exam'])
        self.assertEqual(agg['entries'][0]['fields']['question_types'], '填空与计算')

    def test_module_handbook_separate_syllabus_populates_final_exam_scope(self):
        handbook = (
            'Module Code: MAT101\n'
            'Module Title: Calculus and Linear Algebra\n'
            '1. Module Overview\n'
            'This module introduces foundational mathematics.\n'
            '2. Indicative Content\n'
            '- Limits, continuity and differentiation\n'
            '- Integration and differential equations\n'
            '- Matrices, determinants and eigenvalues\n'
            '3. Assessment\n'
            'Coursework 40% Week 8\n'
            'Final Examination\n'
            '60%\n'
            '2 hours\n'
            '4. Reading List\n'
            'Stewart, Calculus.\n'
        )
        raw = snapshot()
        row = raw['lm']['courses'][0]
        row['materials'].append({'kind': 'resource', 'id': 19, 'title': 'MAT101_Handbook.txt'})
        row['handbooks'] = [{'id': 19, **app.route_post('/api/schools/handbook', {
            'course': 'MAT101',
            'attachment': {'filename': 'MAT101_Handbook.txt', 'file': base64.b64encode(handbook.encode()).decode()},
        })}]
        merged = self.import_data(raw)
        exam = next(e for e in merged['exams'] if e['title'] == '期末')
        self.assertIn('Limits, continuity and differentiation', exam['scope'])
        self.assertIn('Matrices, determinants and eigenvalues', exam['scope'])
        self.assertEqual(exam['weight'], '60%')
        self.assertNotIn('Stewart', exam['scope'])

    def test_xjtlu_handbook_ignores_group_project_cw_na_toc_and_resit(self):
        handbook = (
            'Syllabus & Teaching Plan\n'
            'Assessment Details\n'
            'Syllabus & Teaching Plan\n'
            'Week Number\n'
            'Mode of Delivery\n'
            'Topic\n'
            'W1\n'
            'Lecture\n'
            'Data Types and Control Flow\n'
            'W2\n'
            'Lecture\n'
            'Objects, Classes and Inheritance\n'
            'Assessment Details\n'
            'Initial Assessment\n'
            'Final Group Project (35% of the module mark)\n'
            'Assessment Type: CW\n'
            'Duration: N/A\n'
            'Resit opportunity: S\n'
            'Weighting\n'
            '35%\n'
            'Final Exam (40% of the module mark)\n'
            'Assessment Type: EXAM\n'
            'Duration: 2.0 hours\n'
            'Resit opportunity: S\n'
            'Brief Description of the Assessment Task\n'
            'The exam will take place on exam week. Closed book.\n'
            'Resit Assessment\n'
            'Coursework (100% of the module mark)\n'
            'Assessment Type: CW\n'
            'Duration: N/A\n'
            'Exam (100% of the module mark)\n'
            'Assessment Type: EXAM\n'
            'Duration: 2.0 hours\n'
        )
        import exam_evidence
        rows = exam_evidence.candidates(handbook)
        self.assertEqual(len(rows), 1)
        final = rows[0]
        self.assertEqual(final['title'], '期末')
        fields = final['fields']
        self.assertEqual(fields.get('weight'), '40%')
        self.assertEqual(fields.get('duration'), '2.0 hours')
        self.assertNotIn('question_types', fields)
        self.assertIn('Data Types and Control Flow', fields.get('scope', ''))
        self.assertNotIn('& Teaching Plan', fields.get('scope', ''))
        self.assertNotEqual(fields.get('weight'), '35%')
        self.assertNotEqual(fields.get('weight'), '100%')
        self.assertNotEqual(fields.get('duration'), 'N/A')

    def test_timetable_final_blocks_ai_date_end_and_timing_and_sanitizes_on_read(self):
        raw = snapshot('2027-01-05')
        raw['ebridge']['handbooks'] = [{'course': 'MAT101', 'text': 'Syllabus\nWeek 1-12.\nAssessment\nFinal Exam 60%'}]
        merged = self.import_data(raw)
        final_id = merged['exams'][0]['id']
        # Seed previously leaked AI date_end (inverted) and timing onto the e-Bridge final
        doc, _, etag, _ = self.store.read()
        doc['exams'][final_id]['date_end'] = '2027-01-03'
        doc['exams'][final_id]['timing'] = '第一考试周（2026年12月28日至2027年1月3日）'
        doc['exams'][final_id].setdefault('field_sources', {}).update({
            'date_end': '课程手册与通知（AI 解析）',
            'timing': '课程手册与通知（AI 解析）',
        })
        self.store.write(doc, etag)
        # Exams.view() sanitizes on read immediately without touching disk
        viewed = next(e for e in self.store.view()['exams'] if e['id'] == final_id)
        self.assertEqual(viewed['date'], '2027-01-05')
        self.assertNotIn('date_end', viewed)
        self.assertNotIn('timing', viewed)
