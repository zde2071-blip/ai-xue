"""Offline user journeys over the production loopback HTTP handler."""
import base64
import json
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import academic_import
import server as app


class HttpJourneys(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root / 'vault', CONFIG=root / 'provider.json',
                                         COURSE_LOCKS={}))
        app.initialize()
        server = ThreadingHTTPServer(('127.0.0.1', 0), app.Handler)
        self.port = server.server_port
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': 0.02})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

    def api(self, path, data=None, status=200, **headers):
        connection = HTTPConnection('127.0.0.1', self.port, timeout=5)
        try:
            connection.request('GET' if data is None else 'POST', '/api/' + path,
                               None if data is None else json.dumps(data),
                               {'Content-Type': 'application/json', 'X-Study-App': '1', **headers})
            response = connection.getresponse()
            result = json.load(response)
            self.assertEqual(response.status, status, result)
            if status >= 400:
                self.assertTrue(result['error'])
            return result
        finally:
            connection.close()

    def test_import_and_inspect_course_material(self):
        self.assertEqual(self.api('state')['courses'], [])
        original = 'Lecture notes on vectors and coordinate addition.'
        with patch.object(app, 'ask', return_value={'blocks': [{'title': 'Vectors'}]}):
            course = self.api('import', {'filename': 'vectors.md', 'text': original})
        material = self.api('library/source-' + course['id'])
        self.assertEqual(material['text'], original)
        self.assertIn(course['id'], [c['id'] for c in self.api('state')['courses']])

    def test_learn_create_note_edit_and_resolve_conflict(self):
        course = self.api('demo', {})
        prefix = 'courses/' + course['id'] + '/'
        block = {'block_id': course['active']}
        self.assertEqual(self.api(prefix + 'lesson', block)['course']['completed'], [])
        self.api(prefix + 'finish', {}, status=400)
        self.api(prefix + 'finish', {'confirmed_only': False}, status=400)
        self.api(prefix + 'complete', block)
        self.api(prefix + 'finish', {}, status=400)
        for remaining in course['blocks'][1:]:
            self.api(prefix+'lesson', {'block_id': remaining['id']})
            self.api(prefix+'complete', {'block_id': remaining['id']})
        note = self.api(prefix + 'finish', {})['note']
        edit = {'etag': note['etag'], 'note_id': note['id'], 'content': 'First edit'}
        saved = self.api(prefix + 'save-note', edit)
        self.api(prefix + 'save-note', {**edit, 'content': 'Stale edit'}, status=409)
        latest = self.api(prefix + 'notes/' + note['id'])
        self.assertEqual(latest['content'], 'First edit')
        self.assertEqual(saved['etag'], latest['etag'])
        merged = self.api(prefix + 'save-note', {**edit, 'etag': latest['etag'], 'content': 'Merged'})
        self.assertEqual(merged['content'], 'Merged')

    def test_generate_submit_and_reopen_graded_exam(self):
        view = self.api('preparation')
        view = self.api('preparation/exams', {'etag': view['calendar_etag'], 'assessments': [
            {'course': 'MAT101', 'title': 'Quiz', 'date': '2026-12-05'}]})
        exam = view['exams'][0]['id']
        file = {'filename': 'quiz.txt', 'file': base64.b64encode(b'2 + 2 = ?').decode()}
        view = self.api('preparation/workspace', {'exam_id': exam, 'etag': view['etag'],
                        'action': 'materials', 'attachments': [file]})
        question = {'type': 'single', 'prompt': '2 + 2?', 'options': ['3', '4'], 'answer': [1]}
        with patch.object(app, 'ask', return_value={'mock_papers': [
                {'title': 'Quiz', 'source': 'quiz.txt', 'questions': [question]}]}):
            view = self.api('preparation/generate', {'exam_id': exam, 'etag': view['etag'], 'mode': 'mock'})
        paper = view['workspaces'][exam]['mock_papers'][0]
        public = paper['questions'][0]
        self.assertNotIn('answer', public)
        self.api('preparation/workspace', {'action': 'attempt', 'exam_id': exam, 'etag': view['etag'],
                 'paper_id': paper['id'], 'paper_version': paper['version'],
                 'attempt_id': 'attempt-1', 'answers': {public['id']: [1]}})
        attempt, = self.api('preparation')['workspaces'][exam]['attempts']
        self.assertEqual((attempt['correct'], attempt['graded']), (1, 1))

    def test_settings_and_request_errors(self):
        before = self.api('state')['settings']
        self.api('settings', {'base_url': 'invalid', 'model': 'm'}, status=410)
        self.assertEqual(before, self.api('state')['settings'])
        self.api('missing', {}, status=404)
        self.api('settings', {}, status=403, **{'X-Study-App': '0'})
        self.api('settings', {}, status=413, **{'Content-Length': str(24 * 1024 * 1024)})

    def test_archived_reference_read_limit(self):
        file = {'filename': 'date.txt', 'kind': 'calendar', 'file': 'YWJj'}
        ref = academic_import.Importer(vars(app)).files([file])[0]['reference']
        self.api('calendar', {**self.api('calendar'), 'references': [ref], 'reference_files': [file]})
        with patch.object(academic_import, 'MAX_ATTACHMENT_BYTES', 2):
            self.api('academic-references/' + ref['id'], status=413)

    def test_study_pack(self):
        from urllib.parse import unquote
        course = self.api('demo', {})
        prefix = 'courses/' + course['id'] + '/'
        block = {'block_id': course['active']}
        self.api(prefix + 'lesson', block)
        self.api(prefix + 'complete', block)
        self.api(prefix + 'finish', {}, status=400)
        for remaining in course['blocks'][1:]:
            self.api(prefix+'lesson', {'block_id': remaining['id']})
            self.api(prefix+'complete', {'block_id': remaining['id']})
        note = self.api(prefix + 'finish', {})['note']
        payload = '<img src=x onerror=alert(1)>'
        self.api(prefix + 'save-note', {'etag': note['etag'], 'note_id': note['id'], 'content': payload})
        course = app.get_course(course['id'])
        course.update(title='../MAT101?<unsafe>', course_label='MAT101')
        app.save_course(course)
        view = self.api('preparation')
        view = self.api('preparation/exams', {'etag': view['calendar_etag'], 'assessments': [
            {'course': 'MAT101', 'title': 'Quiz', 'date': '2026-12-05'}]})
        self.api('preparation/workspace', {'exam_id': view['exams'][0]['id'], 'etag': view['etag'],
                 'action': 'practice', 'practice': {'question': 'Test vectors?', 'feedback': 'Check direction'}})
        conn = HTTPConnection('127.0.0.1', self.port)
        self.addCleanup(conn.close)
        conn.request('GET', '/api/' + prefix + 'study-pack')
        response = conn.getresponse()
        self.assertEqual(response.status, 200)
        name = unquote(response.getheader('Content-Disposition'))
        self.assertTrue(name.startswith("attachment; filename*=UTF-8''"))
        self.assertNotRegex(name, r'[./<>?].*学习包')
        body = response.read().decode()
        for content in (course['overview'], '[x] ' + course['blocks'][0]['title'], note['title'],
                        payload, 'Test vectors?', 'Check direction'):
            self.assertIn(content, body)

    def test_unopened_lesson_block_returns_404(self):
        course = self.api('demo', {})
        unopened = course['blocks'][-1]['id']
        conn = HTTPConnection('127.0.0.1', self.port)
        self.addCleanup(conn.close)
        conn.request('GET', f'/api/courses/{course["id"]}/lessons/{unopened}')
        response = conn.getresponse()
        response.read()
        self.assertEqual(response.status, 404)
