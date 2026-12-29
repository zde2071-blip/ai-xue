from datetime import date, timedelta
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import server as app
from tests.legacy_school import fixture
from exam_store import Exams, reminders
from preparation import Preparation
from school_discovery import XJTLU, catalog, discover
from school_sync import HEADERS, parse_ebridge, parse_lm


def snapshot(day='2027-01-12', room='Lecture Hall'):
    return {
        'ebridge': {'headers': [k.replace(' (UTC', '\n(UTC') for k in HEADERS],
                    'rows': [['MAT101', 'Vectors', day, 'Tuesday', '08:30', '9:00 am',
                              '2 hours', room, '', 'East', 'North']]},
        'lm': {'courses': [{'shortname': 'MAT101-2627-S1', 'id': 1, 'materials': [
            {'id': 2, 'kind': 'resource', 'title': 'Slides'},
            {'id': 3, 'kind': 'folder', 'title': 'Examples'}],
            'notices': [{'id': 4, 'title': 'Final', 'body': 'Exam scope: Chapters 1–4\n题型：填空与计算'}]}]},
        'etd': {'papers': [{'title': 'Sample paper', 'course': 'MAT101', 'year': '2025',
                            'route': '/PaperDetail/1/past/2'}]},
    }


class ExamCases(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root / 'test', CONFIG=root / 'config/provider.json'))
        self.store = Exams(vars(app))

    def save(self, **fields):
        return self.store.save({'etag': self.store.view()['etag'], 'fields': fields})

    def preview(self, sample=None):
        sample = sample or snapshot()
        view = fixture(app, '/api/schools/preview', {'snapshot': sample})
        return {**view, 'snapshot': sample, 'selected': [c['id'] for c in view['changes'] if not c.get('locked')]}

    def merge(self, data):
        return fixture(app, '/api/schools/merge', data)

    def test_sparse_ebridge_rows_keep_undated_exams_and_localized_dates(self):
        sample = {'ebridge': {'headers': list(HEADERS), 'rows': [
            ['MAT101', 'Vectors', '', '', '', '', '', '', '', '', ''],
            ['BIO102', '', '2027年1月12日', '', '', '下午 2：30', '', '', '', '', ''],
        ]}}
        first = self.preview(sample)
        self.assertTrue(first['school_report']['ebridge']['partial'])
        saved = self.merge(first)
        by_course = {row['course']: row for row in saved['exams']}
        self.assertFalse(by_course['MAT101']['date'])
        self.assertEqual(by_course['BIO102']['date'], '2027-01-12')
        self.assertEqual(by_course['BIO102']['start'], '14:30')
        self.assertFalse(self.preview(sample)['changes'])

    def test_old_xjtlu_slug_is_read_without_fabricating_a_verified_sync(self):
        import json
        self.store.path.parent.mkdir(parents=True, exist_ok=True)
        row={'version':1,'exams':{},'resources':{},'school':'xjtlu',
             'preferred_school':'xjtlu','last_check':'2026-12-16T12:48:47+08:00'}
        raw=json.dumps(row)
        self.store.path.write_text(raw)
        current=self.store.view()
        self.assertEqual((current['school'],current['preferred_school']), (XJTLU,XJTLU))
        self.assertEqual(current['last_check'],row['last_check'])
        self.assertIsNone(current['school_report'])
        self.assertEqual(self.store.path.read_text(),raw)

    def test_report_counts_checked_sources_not_history_or_user_selection(self):
        sample=snapshot()
        sample['lm']['courses'].append({'id':8,'shortname':'BIO102: Biology'})
        check=self.preview(sample)
        self.assertEqual(check['school_report']['lm'],dict(courses=2,notice=1,material=2,handbook=0,partial=False))
        self.assertIsNone(self.store.view()['school_report'])
        saved=self.merge({**check,'selected':[],'school_report':{'fake':99}})
        self.assertEqual(saved['school_report'],check['school_report'])
        self.assertEqual(saved['resources'],[])
        saved=self.merge(self.preview({'etd':{'papers':[]}}))
        self.assertEqual(saved['school_report']['etd']['papers'],0)
        self.assertIsNone(saved['school_report']['lm'])
        self.assertTrue(saved['check_partial'])

    def test_school_choice_survives_restart_without_reporting_a_sync(self):
        view = self.save(course='MAT101', title='Final')
        choice = {'id': XJTLU, 'etag': view['etag']}
        saved = app.route_post('/api/schools/select', choice)
        self.assertEqual(saved['preferred_school'], XJTLU)
        self.assertTrue(saved['school_name'])
        self.assertEqual(saved['last_check'], '')
        self.assertEqual(saved['school'], '')
        self.assertEqual(saved['exams'], view['exams'])
        self.assertEqual(Exams(vars(app)).view(), saved)
        with self.assertRaises(app.Problem) as stale:
            app.route_post('/api/schools/select', choice)
        self.assertEqual(stale.exception.status, 409)
        with self.assertRaises(app.Problem):
            app.route_post('/api/schools/select', {'id': 'unknown', 'etag': saved['etag']})
        self.assertEqual(self.store.view(), saved)

    def test_complete_notice_and_verbatim_evidence_survive_merge_and_manual_change(self):
        sample = snapshot()
        notice = sample['lm']['courses'][0]['notices'][0]
        notice['body'] += '\n考试要求：闭卷，携带学生证\nExam weight: 60%\n' + 'Long body ' * 2400 + '\nLast line'
        result = self.merge(self.preview(sample))
        self.assertFalse(result['check_partial'])
        exam, = result['exams']
        self.assertEqual((exam['requirements'], exam['weight']), ('闭卷，携带学生证', '60%'))
        self.assertEqual(exam['field_sources']['requirements'], notice['title'])
        actual, = (item for item in result['resources'] if item['kind'] == 'notice')
        self.assertEqual(actual['body'], notice['body'])
        updated = self.store.save({'etag': result['etag'], 'id': exam['id'], 'fields': {'weight': '80%'}})
        self.assertNotIn('weight', updated['exams'][0]['field_sources'])
        self.assertEqual(updated['exams'][0]['field_sources']['requirements'], notice['title'])
        self.assertEqual(next(c for c in self.preview(sample)['changes'] if c.get('field') == 'weight')['locked'], True)

    def test_missing_notice_cannot_be_cleared_by_another_section_of_the_same_course(self):
        sample = snapshot()
        row = sample['lm']['courses'][0]
        row['notices'][0]['body'] = ''
        sample['lm']['courses'].append({'shortname': 'MAT101-2627-S2', 'id': 2, 'notices': []})
        items, covered = parse_lm(sample['lm'])
        self.assertNotIn('MAT101', covered)
        self.assertFalse(any(row['kind'] == 'notice' for row in items))
        check = self.preview(sample)
        self.assertEqual(check['verified'], [])
        self.assertTrue(self.merge(check)['check_partial'])

    def test_no_calendar_no_seed_and_visible_to_compatibility_api(self):
        app.initialize()
        self.assertEqual(app.course_records(), [])
        first = self.save(course='MAT 101', title='期末', date='2027-01-12', location='Test room')
        self.assertEqual(first['exams'][0]['course'], 'MAT101')
        prep = Preparation(vars(app))
        self.assertEqual(prep.view()['exams'][0]['id'], first['saved_id'])
        self.assertEqual(prep.context(first['saved_id'])['exam']['location'], 'Test room')
        self.assertFalse((app.VAULT / '学习日历.json').exists())
        self.save(course='ADS111', title='月考')
        with self.assertRaises(app.Problem) as error:
            self.store.save({'etag': first['etag'], 'fields': {'title': 'Changed'}, 'id': first['saved_id']})
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(self.store.view()['exams'][0]['title'], '期末')

    def test_legacy_overlay_keeps_file_and_id(self):
        prep = Preparation(vars(app))
        exam = prep.save_exams({'etag': prep.view()['calendar_etag'], 'assessments': [
            {'title': 'Final', 'course': 'MAT101', 'date': '2027-01-12', 'location': 'Original'}]})['exams'][0]
        path = app.VAULT / '学习日历.json'
        original = path.read_bytes()
        current = self.store.view()
        changed = self.store.save({'etag': current['etag'], 'fields': {'scope': 'Sets'}, 'id': exam['id']})
        self.assertEqual(len(changed['exams']), 1)
        self.assertEqual(prep.workspace_exam(exam['id'])['scope'], 'Sets')
        self.assertEqual(path.read_bytes(), original)
        self.assertTrue(next(c for c in self.preview()['changes'] if c.get('field') == 'location')['locked'])
        path.write_text('unreadable')
        self.assertTrue(self.store.view()['warning'])
        self.assertEqual(self.save(course='A', title='Quiz')['exams'][0]['scope'], 'Sets')
        self.assertEqual(path.read_text(), 'unreadable')

    def test_broken_or_empty_exam_file_is_never_replaced(self):
        app.VAULT.mkdir()
        for raw in ('', 'bad json', '{}', '[]'):
            self.store.path.write_text(raw)
            with self.assertRaises(app.Problem):
                self.save(course='M', title='test')
            self.assertEqual(self.store.path.read_text(), raw)

    def test_invalid_fields(self):
        for fields in ({'date': '2026-02-29'}, {'start': '24:10'}, {'title': ''}, {'other': 'x'},
                       {'end': '12:00', 'start': '12:00'}, {'date_end': '2027-02-02'}):
            with self.subTest(field=next(iter(fields))), self.assertRaises(app.Problem):
                self.save(**{'course': 'MAT101', 'title': 'Exam', **fields})

    def test_remote_course_filters_are_derived_before_download_without_a_sync_change(self):
        sample = snapshot()
        sample['lm']['courses'][0]['materials'][0]['title'] = 'Week 7 Tutorial · Matrices'
        merged = self.merge(self.preview(sample))
        item = next(row for row in merged['resources'] if row['title'].startswith('Week 7'))
        self.assertEqual((item['weeks'], item['class_type']), ([7], 'Tutorial'))
        self.assertEqual(self.preview(sample)['changes'], [])
        self.assertNotIn('weeks', self.store.read()[0]['resources'][item['id']])

    def test_merge_twice_diff_uses_stable_ids_and_no_changes_to_notes(self):
        preview = self.preview()
        self.assertFalse(app.VAULT.exists())
        self.assertEqual([c['kind'] for c in preview['changes']].count('material'), 2)
        note = app.VAULT / '笔记.md'
        app.write_text(note, '# My own work')
        saved = self.merge(preview)
        self.assertEqual(len(saved['resources']), 4)
        exam, = saved['exams']
        self.assertEqual((exam['scope'], exam['question_types']), ('Chapters 1–4', '填空与计算'))
        self.assertEqual(self.preview()['changes'], [])
        self.assertEqual(self.merge(self.preview())['applied'], 0)
        sample = snapshot(day='2027-01-13', room='New hall')
        sample['lm']['courses'][0]['notices'][0]['body'] = 'Exam scope: Chapter 2'
        diff = self.preview(sample)
        self.assertEqual({c.get('field') for c in diff['changes']}, {'date', 'scope', 'location', None})
        result = self.merge(diff)
        self.assertEqual([e['id'] for e in result['exams']], [exam['id']])
        self.assertEqual(result['exams'][0]['scope'], 'Chapter 2')
        self.assertEqual(note.read_text(), '# My own work')

    def test_manual_edit_and_clear_are_protected_and_stale_merge_fails(self):
        saved = self.merge(self.preview())
        stale = self.preview(snapshot(room='Room B'))
        self.store.save({'id': saved['exams'][0]['id'], 'etag': saved['etag'],
                         'fields': {'location': '', 'scope': 'Self-edited'}})
        with self.assertRaises(app.Problem) as error:
            self.merge(stale)
        self.assertEqual(error.exception.status, 409)
        preview = self.preview(snapshot(room='Room B'))
        self.assertEqual({c['field'] for c in preview['changes'] if c['locked']}, {'scope', 'location'})
        before = self.store.path.read_bytes()
        with self.assertRaises(app.Problem):
            self.merge({**preview, 'selected': [c['id'] for c in preview['changes']]})
        self.assertEqual(self.store.path.read_bytes(), before)
        self.assertEqual(self.merge(preview)['exams'][0]['location'], '')

    def test_snapshot_changed_after_preview_cannot_be_applied(self):
        preview = self.preview()
        preview['snapshot']['lm']['courses'][0]['notices'][0]['body'] = 'edited'
        with self.assertRaises(app.Problem) as caught:
            self.merge(preview)
        self.assertEqual(caught.exception.status, 409)
        self.assertFalse(self.store.path.exists())

    def test_reminder_windows_partial_and_complete(self):
        today = date.today()
        for delta, expected in [(15, []), (14, [14]), (8, [14]), (7, [7]), (1, [7]), (-1, [])]:
            self.assertEqual(reminders({'date': (today+timedelta(days=delta)).isoformat()}, today), expected)
        sample = snapshot(day=(today+timedelta(days=14)).isoformat())
        partial = self.merge(self.preview({'ebridge': sample['ebridge']}))
        self.assertEqual(partial['exams'][0]['reminders'], [14])
        sample['lm']['courses'][0]['partial'] = True
        self.assertEqual(self.merge(self.preview(sample))['exams'][0]['reminders'], [14])
        del sample['lm']['courses'][0]['partial']
        saved = self.merge(self.preview(sample))
        self.assertEqual(saved['exams'][0]['reminders'], [])
        self.assertEqual(self.store.view(today+timedelta(days=7))['exams'][0]['reminders'], [7])

    def test_manual_check_only_acknowledges_the_current_date_and_window(self):
        today = date.today()
        first = self.save(course='MAT101', title='期末', date=str(today+timedelta(days=12)))
        args = {'id':first['saved_id'], 'etag':first['etag'], 'window':14}
        for change in ({'window':7}, {'etag':'stale'}):
            with self.assertRaises(app.Problem) as error:
                app.route_post('/api/exams/checked', {**args, **change})
            self.assertEqual(error.exception.status, 409)
        updated = app.route_post('/api/exams/checked', args)
        self.assertEqual(updated['exams'][0]['reminders'], [])
        self.assertEqual(self.store.view(today+timedelta(days=5))['exams'][0]['reminders'], [7])
        moved = self.store.save({'id':first['saved_id'], 'etag':updated['etag'],
                                 'fields':{'date':str(today+timedelta(days=11))}})
        self.assertEqual(moved['exams'][0]['reminders'], [14])

    def test_reordered_headers_and_bad_school_records_preserve_valid_siblings(self):
        sample = snapshot()
        table = sample['ebridge']
        table['headers'].reverse()
        table['rows'][0].reverse()
        result, = parse_ebridge(table)
        self.assertEqual((result['date'], result['start'], result['admission']), ('2027-01-12', '09:00', '08:30'))
        sample['ebridge']['rows'].append(['missing columns'])
        sample['lm']['courses'].append({'id': 8, 'shortname': 'Academic writing seminar'})
        course = sample['lm']['courses'][0]
        course['notices'][0]['body'] += '\nReset your password before attending online.'
        course['notices'].extend([{'id': 9, 'title': 'Credentials', 'body': 'Set-Cookie: fixture=value'},
                                  {'id': 10, 'title': 51, 'body': 'Malformed notice'}])
        course['materials'].append({'id': 'broken', 'kind': 'folder', 'title': 'Broken item'})
        sample['etd']['papers'].append({'route': 'https://other.invalid/'})
        check = self.preview(sample)
        report = check['school_report']
        self.assertEqual(report['ebridge'], {'exams': 1, 'partial': True, 'rejected': 1})
        self.assertEqual((report['lm']['courses'], report['lm']['notice'], report['lm']['rejected']), (1, 1, 4))
        self.assertEqual(report['etd'], {'papers': 1, 'partial': True, 'rejected': 1})
        self.assertIn('password before attending', next(change['after']['body'] for change in check['changes'] if change['kind']=='notice'))
        self.assertTrue(self.merge(check)['check_partial'])

    def test_directory_and_public_discovery(self):
        for alias in ('西浦', '西交利物浦大学', 'xjtlu', 'xjtlu.edu.cn'):
            self.assertEqual(catalog().suggest(alias)[0]['id'], XJTLU)
        self.assertEqual(set(discover(XJTLU)['sites']), {'courses', 'papers', 'exams'})
        with self.assertRaises(app.Problem):
            discover('https://other.invalid')
        with patch('school_discovery.catalog') as mocked, patch('school_discovery.fetch_public') as fetch:
            mocked.return_value.records = {'school': []}
            mocked.return_value.choice.return_value = {}
            mocked.return_value.website.return_value = ('https://school.example/', 'school.example')
            fetch.return_value = ('https://school.example/', """
                <a href="https://external.example/">Exam timetable</a><a href="/exam">Exam schedule</a>
                <a href="https://learning.school.example/">Moodle</a><a href="/past">Past Exam Papers</a>""")
            result = discover('school')
            self.assertEqual(result['sites']['exams']['url'], 'https://school.example/exam')
            self.assertEqual(len(result['sites']), 3)
            self.assertEqual(result['connector'], '')

    def test_school_directory_keeps_provenance_from_nested_public_pages(self):
        site='https://uni.example/'
        pages={site:'<a href="/hub">Current students</a><a href="/news/">Exam timetable</a>',
               site+'hub':'<a href="/registry">Registry</a><a href="/library">Library</a>'
                          '<a href="https://moodle.uni.example/">Sign in</a>',
               site+'registry':'<a href="/exam"><img alt="Exam timetable"></a>',
               site+'library':'<a href="https://unrelated.invalid">Past papers</a><a href="/past">Past papers</a>'}
        with patch('school_discovery.catalog') as db, patch('school_discovery.fetch_public') as get:
            db.return_value.records={'uni':[]}
            db.return_value.website.return_value=(site,'uni.example')
            get.side_effect=lambda url,*_:(url,pages[url])
            found=discover('uni')
        self.assertEqual(found['connector'],'')
        self.assertEqual(found['sites']['exams']['source'],site+'registry')
        self.assertEqual(found['sites']['papers']['url'],site+'past')
        self.assertEqual(found['sites']['courses']['url'],'https://moodle.uni.example/')
        self.assertEqual(get.call_count,4)

    def test_incremental_announcements_prioritise_post_time_over_forum_sort(self):
        sample = snapshot()
        posts = sample['lm']['courses'][0]['notices']
        posts[0]['updated'] = '2026-12-01T09:00:00+08:00'
        self.merge(self.preview(sample))
        posts.append({'id': 7, 'title': 'Revised scope', 'body': 'Exam scope: Chapter 2',
                      'updated': '2026-12-05T01:00:00Z'})
        merged = self.merge(self.preview(sample))
        self.assertEqual(merged['exams'][0]['scope'],'Chapter 2')
        self.assertEqual([r['title'] for r in merged['resources'] if r['kind']=='notice'],
                         ['Revised scope','Final'])
        self.assertEqual(self.preview(sample)['changes'],[])

    def test_latest_announcement_wins_without_flipping_on_next_sync(self):
        sample = snapshot()
        notices = sample['lm']['courses'][0]['notices']
        notices.append({'id': 10, 'title': 'Draft', 'body': 'Exam scope: Old scope'})
        first = self.merge(self.preview(sample))
        self.assertEqual(first['exams'][0]['scope'], 'Chapters 1–4')
        self.assertFalse(self.preview(sample)['changes'])
        notices[0].update(body='Exam scope: Updated')
        changes = self.preview(sample)
        self.assertEqual([r['kind'] for r in changes['changes']], ['notice', 'field'])
        self.assertEqual(self.merge(changes)['exams'][0]['scope'], 'Updated')
        self.assertFalse(self.preview(sample)['changes'])

    def test_originals_need_approval_and_deduplicate_without_touching_local_files(self):
        import base64
        pending = self.preview()
        lesson = next(row['after'] for row in pending['changes'] if row['kind']=='material')
        data = {'id': lesson['id'], 'etag': pending['etag'],
                'attachment': {'filename':'lecture.md', 'file':base64.b64encode(b'Lecture 1').decode()}}
        upload = lambda: app.route_post('/api/schools/material',data)
        with self.assertRaises(app.Problem):
            upload()
        result = self.merge(pending)
        with self.assertRaises(app.Problem) as error:
            upload()
        self.assertEqual(error.exception.status,409)
        data['etag'] = result['etag']
        with patch.object(app,'ask',side_effect=AssertionError('Originals must not start AI')):
            first = upload()
            self.assertTrue(first['added'])
            self.assertEqual(upload(),{'item':first['item'],'added':False})
        material = app.find_library_item(first['item'])
        self.assertEqual(material['tags']['course'],'MAT101')
        self.assertFalse(app.course_records())
        path = app.library_path(material['relative_path'])
        path.write_text('Student edits')
        with self.assertRaises(app.Problem) as conflict:
            upload()
        self.assertEqual(conflict.exception.status,409)
        self.assertEqual(path.read_text(),'Student edits')
        data['attachment']['file'] = base64.b64encode(b'New revision').decode()
        self.assertTrue(upload()['added'])
        self.assertEqual(len(app.library_items()),2)
        self.assertEqual(path.read_text(),'Student edits')

    def test_unreadable_or_partial_moodle_keeps_exam_reminder(self):
        sample = snapshot(str(date.today()+timedelta(days=6)))
        sample['lm']['courses'][0]['partial'] = True
        first = self.merge(self.preview(sample))
        self.assertEqual(first['exams'][0]['reminders'], [7])
        sample['lm']['courses'][0]['partial'] = False
        self.assertEqual(self.merge(self.preview(sample))['exams'][0]['reminders'], [])

    def test_partial_paper_index_keeps_previous_years_and_reports_incomplete_check(self):
        sample = snapshot()
        self.merge(self.preview(sample))
        sample['etd'] = {'papers': [], 'partial': True}
        partial = self.merge(self.preview(sample))
        self.assertTrue(partial['check_partial'])
        self.assertEqual([r['year'] for r in partial['resources'] if r['kind']=='paper'], ['2025'])
        self.assertFalse(self.merge(self.preview(snapshot()))['check_partial'])
        bad = self.preview({'etd': {'papers': [], 'partial': 'no'}})
        self.assertEqual(bad['school_report']['etd'], {'papers': 0, 'partial': True, 'rejected': 1})

    def test_link_validation_only_discovers_public_official_pages(self):
        from school_discovery import safe_link
        for link in ('http://school.example/', 'https://school.example.invalid/',
                     'https://invalid@school.example/', 'https://private.invalid/',
                     'https://school.example:8080/', 'https://school.example/signout',
                     'https://school.example/portal?next=home'):
            self.assertFalse(safe_link(link,'school.example'))
        self.assertTrue(safe_link('https://library.school.example/past','school.example'))

    def test_lm_only_sync_respects_resolved_date_conflict(self):
        sample = snapshot('2027-01-12')
        self.merge(self.preview(sample))
        lm_only = {
            'lm': {'courses': [{'shortname': 'MAT101-2627-S1', 'id': 1, 'materials': [
                {'id': 2, 'kind': 'resource', 'title': 'Slides'},
                {'id': 9, 'kind': 'resource', 'title': 'Module Handbook'}],
                'handbooks': [{'id': 9, 'filename': 'Module Handbook.pdf',
                               'excerpts': ['Final Exam\nDate: 15 Jan 2027\nWeight: 60%']}],
                'notices': []}]}
        }
        first = self.preview(lm_only)
        date_change = next(c for c in first['changes'] if c.get('field') == 'date')
        self.assertEqual(date_change['alternative']['value'], '2027-01-12')
        chosen = [date_change['alternative_id']]
        merged = self.merge({**first, 'selected': chosen})
        self.assertEqual(merged['exams'][0]['date'], '2027-01-12')
        second = self.preview(lm_only)
        self.assertFalse(any(c.get('field') == 'date' for c in second['changes']))

    def test_check_partial_tracks_lm_only_empty_notice_and_deduplicates_ebridge_rows(self):
        dup = snapshot()
        dup['ebridge']['rows'].append(list(dup['ebridge']['rows'][0]))
        self.assertFalse(self.merge(self.preview(dup))['check_partial'])
        extra = snapshot()
        extra['lm']['courses'].append({'shortname': 'PHY101-2627-S1', 'id': 9, 'notices': [
            {'id': 99, 'title': 'Empty', 'body': ''}]})
        self.assertTrue(self.merge(self.preview(extra))['check_partial'])

    def test_override_locked_allows_explicit_opt_in_and_preserves_409_by_default(self):
        saved = self.merge(self.preview())
        exam_id = saved['exams'][0]['id']
        self.store.save({'id': exam_id, 'etag': saved['etag'],
                         'fields': {'scope': 'My custom scope'}})
        sample = snapshot(room='Room B')
        sample['lm']['courses'][0]['notices'][0]['body'] = 'Exam scope: Chapters 1-5'
        preview = self.preview(sample)
        locked_scope = next(c for c in preview['changes'] if c.get('field') == 'scope')
        self.assertTrue(locked_scope['locked'])
        # Bare selected without override_locked still fails with 409
        with self.assertRaises(app.Problem) as err:
            self.merge({**preview, 'selected': [locked_scope['id']]})
        self.assertEqual(err.exception.status, 409)
        # Explicit override_locked succeeds and clears 'scope' from manual
        updated = self.merge({**preview, 'selected': [locked_scope['id']],
                              'override_locked': [locked_scope['id']]})
        exam = updated['exams'][0]
        self.assertEqual(exam['scope'], 'Chapters 1-5')
        self.assertNotIn('scope', exam.get('manual', []))

    def test_plan_does_not_overwrite_ai_parsed_fields_with_handbook_regex(self):
        sample = snapshot()
        sample['ebridge']['handbooks'] = [{
            'course': 'MAT101',
            'text': 'Final Exam (60% of the module mark)\nScope: Raw English Scope\nWeight: 60%'
        }]
        saved = self.merge(self.preview(sample))
        doc, _, etag, _ = self.store.read()
        exam_id = saved['exams'][0]['id']
        doc['exams'][exam_id]['scope'] = '中文 AI 考纲：第1-12周'
        doc['exams'][exam_id].setdefault('field_sources', {})['scope'] = '课程手册与通知（AI 解析）'
        self.store.write(doc, etag)
        preview = self.preview(sample)
        self.assertFalse(any(c.get('field') == 'scope' for c in preview['changes']))

    def test_preview_reports_calendar_updated(self):
        sample = snapshot()
        sample['ebridge']['assessment_calendar'] = 'W1 (07/Sep-13/Sep) | Quiz'
        first = self.preview(sample)
        self.assertTrue(first['calendar_updated'])
        self.merge(first)
        second = self.preview(sample)
        self.assertFalse(second['calendar_updated'])
