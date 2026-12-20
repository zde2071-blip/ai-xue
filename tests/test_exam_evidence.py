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
        state=app.route_post('/api/schools/preview',{'snapshot':source})
        chosen=[r['id'] for r in state['changes'] if not r.get('locked')]
        return app.route_post('/api/schools/merge',{**state,'snapshot':source,'selected':chosen})

    def test_one_course_multiple_exams_guide_conflict_roundtrip(self):
        with patch.object(app,'ask',side_effect=AssertionError('automated sync stays local')):
            raw=school()
            preview=app.route_post('/api/schools/preview',{'snapshot':raw})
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
        check=app.route_post('/api/schools/preview',{'snapshot':raw})
        self.assertTrue(next(c for c in check['changes'] if c.get('field')=='date')['locked'])
        kept=self.import_data(raw)
        self.assertEqual(next(x for x in kept['exams'] if x['id']==f['id'])['date'],'2027-01-14')

    def test_two_choices_and_defer_do_not_implicitly_take_timetable(self):
        raw=school()
        def preview():
            return app.route_post('/api/schools/preview',{'snapshot':raw})
        def commit(p,choices):
            return app.route_post('/api/schools/merge',{**p,'snapshot':raw,'selected':choices})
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
        state=app.route_post('/api/schools/preview',{'snapshot':raw})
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
