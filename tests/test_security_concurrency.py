import base64
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

import server as app
from preparation import Preparation
from tools.preparation_mcp import Bridge, MAX_RESPONSE_BYTES


class SecurityConcurrency(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        isolation = patch.multiple(
            app, VAULT=self.root / 'vault', CONFIG=self.root / 'provider.json',
            AI_MEMORY={}, COURSE_LOCKS={}, KEY='', VERIFIED=False,
            PROVIDER={'base_url': 'https://example.test/v1', 'model': 'm'},
        )
        isolation.start()
        self.addCleanup(isolation.stop)

    def test_legacy_key_is_bound_to_endpoint(self):
        for first, second in (('https://api.deepseek.com/v1', 'https://example.test/v1'),
                              ('https://example.test/v1', 'https://example.test/alternate')):
            with self.subTest(second=second):
                def settings(base, **fields):
                    return app.route_post('/api/settings', {'base_url': base, 'model': 'm', **fields})

                settings(first, key='fixture')
                self.assertTrue(settings(first + '/')['has_key'])
                with patch.object(app.ai_services, 'chat_messages', return_value='OK') as transport:
                    app.route_post('/api/test', {})
                    self.assertTrue(app.active_ai()['connected'])
                    self.assertFalse(settings(second)['has_key'])
                    self.assertEqual(app.KEY, '')
                    self.assertFalse(app.VERIFIED)
                    self.assertEqual(app.active_ai()['base'], second)
                    self.assertEqual(app.ai_memory()['legacy'], {'key': '', 'verified': set()})
                    with self.assertRaises(app.Problem):
                        app.route_post('/api/test', {})
                    self.assertEqual(transport.call_count, 1)
                    settings(second, key='replacement')
                    app.route_post('/api/test', {})
                    self.assertEqual(transport.call_args.args[0]['key'], 'replacement')

    def test_legacy_provider_change_at_same_base_clears_key(self):
        base = 'https://example.test/v1'
        app.route_post('/api/settings', {'base_url': base, 'model': 'm', 'key': 'fixture'})
        doc = app.ai_document()
        doc['services'][0]['provider'] = 'claude'
        app.sync_active_ai(doc)
        self.assertEqual(app.active_ai()['provider'], 'claude')
        app.route_post('/api/settings', {'base_url': base, 'model': 'm'})
        self.assertEqual(app.active_ai()['provider'], 'custom')
        self.assertEqual(app.active_ai()['key'], '')

    def test_old_probe_cannot_verify_changed_legacy_settings(self):
        app.route_post('/api/settings', {'base_url': 'https://first.test', 'model': 'm', 'key': 'fixture'})
        def change_settings(*args, **kwargs):
            app.route_post('/api/settings', {'base_url': 'https://second.test', 'model': 'm'})
            return 'OK'

        with patch.object(app.ai_services, 'chat_messages', side_effect=change_settings):
            with self.assertRaises(app.Problem) as error:
                app.route_post('/api/test', {})
        self.assertEqual(error.exception.status, 409)
        self.assertFalse(app.VERIFIED)
        self.assertFalse(app.active_ai()['connected'])

    def test_profile_allowlist_on_read_state_and_write(self):
        choice = {'id': 'legacy', 'model': 'm'}
        profile = {'id': 'legacy', 'model_names': {}, 'models': ['m'], 'name': 'Profile',
                   'provider': 'custom', 'base': 'https://example.test/v1'}
        injected = {'api_key': 'fixture', 'unexpected': 'fixture'}
        doc = {**injected, 'services': [{**profile, **injected}],
               'defaults': {'learning': {**choice, **injected}, 'translation': None}}
        app.write_json(app.CONFIG, doc)
        self.assertEqual(app.ai_document()['services'], [profile])
        self.assertNotIn('fixture', json.dumps(app.ai_state()))
        with patch.object(app, 'write_json', wraps=app.write_json) as writes:
            app.sync_active_ai(doc)
        for call in writes.call_args_list:
            self.assertNotIn('fixture', json.dumps(call.args[1]))
        self.assertEqual(app.read_json(app.CONFIG)['services'], [profile])
        self.assertNotIn('fixture', app.CONFIG.read_text())

    def test_parallel_course_tags_share_catalog_and_library_lock(self):
        courses = [app.seed_demo(force=True) for _ in range(2)]
        start = threading.Barrier(2)
        write = app.write_json
        thread_state = threading.local()

        def checked_write(path, value):
            if path.name in ('标签库.json', 'library.json'):
                self.assertTrue(app.LOCK._is_owned())
                self.assertTrue(app.COURSE_LOCKS[thread_state.cid]._is_owned())
            write(path, value)

        def update(course):
            thread_state.cid = course['id']
            start.wait(timeout=5)
            app.route_post('/api/units/' + course['id'] + '/tags',
                           {'tags': {'custom': [course['id']]}})

        with patch.object(app, 'write_json', side_effect=checked_write), ThreadPoolExecutor(2) as pool:
            list(pool.map(update, courses))
        catalog = app.read_json(app.VAULT / '标签库.json')
        for course in courses:
            cid = course['id']
            self.assertIn(cid, catalog['groups']['custom'])
            self.assertEqual(app.library_index()['metadata']['source-' + cid]['tags']['custom'], [cid])
            self.assertEqual(app.get_course(cid)['tags']['custom'], [cid])

    def test_academic_update_reads_progress_under_course_lock(self):
        course = app.seed_demo()
        cid = course['id']
        lock = app.course_lock(cid)
        get_course = app.get_course

        @contextmanager
        def after_confirmation(key):
            self.assertEqual(key, cid)
            with lock:
                latest = get_course(cid)
                latest['completed'].append(course['active'])
                app.save_course(latest)
            with lock:
                yield

        def checked_read(key):
            self.assertTrue(lock._is_owned())
            return get_course(key)

        with patch.object(app, 'course_lock', after_confirmation), patch.object(app, 'get_course', checked_read):
            result = app.route_post('/api/context/academic', {
                'course_id': cid, 'academic_stage': 'university', 'academic_year': 1, 'academic_semester': 1})
        self.assertEqual(get_course(cid), result)
        self.assertEqual(result['completed'], [course['active']])
        self.assertEqual(result['academic']['stage'], 'university')

    def test_course_directory_and_lesson_must_resolve_inside_vault(self):
        c = app.seed_demo()
        external = self.root / 'external'
        external.mkdir()
        (app.VAULT / '课程' / 'other').symlink_to(external)
        with self.assertRaises(app.Problem):
            app.save_course({**c, 'id': 'other'})
        self.assertFalse((external / 'course.json').exists())
        lesson_dir = app.folder(c['id']) / '讲解'
        lesson_dir.symlink_to(external)
        with self.assertRaises(app.Problem):
            app.get_lesson(c, c['active'])
        self.assertEqual(list(external.iterdir()), [])
        lesson_dir.unlink()
        lesson_dir.mkdir()
        outside = external / 'text'
        outside.write_text('fixture')
        (lesson_dir / (c['active'] + '.md')).symlink_to(outside)
        with self.assertRaises(app.Problem):
            app.conversation(c)

    def test_preparation_upload_rejects_external_directory(self):
        store = Preparation(vars(app))
        app.VAULT.mkdir()
        outside = self.root / 'outside'
        outside.mkdir()
        (app.VAULT / '备考原件').symlink_to(outside)
        with self.assertRaises(app.Problem) as error:
            store.save_materials({'etag': store.document()['etag'], 'course': 'ISA104',
                                  'action': 'papers', 'paper_kind': 'past',
                                  'attachments': [{'filename': 'paper.txt',
                                                   'file': base64.b64encode(b'fixture').decode()}]})
        self.assertEqual(error.exception.status, 403)
        self.assertEqual(list(outside.iterdir()), [])
        self.assertFalse(store.path.exists())

    def test_preparation_rejects_external_material_before_download_export_or_model(self):
        store = Preparation(vars(app))
        key = 'a' * 64
        reference = {'id': key, 'filename': 'material.txt'}
        doc = {'courses': {}, 'workspaces': {'exam': {'materials': [reference]}}}
        app.write_json(store.path, doc)
        outside = self.root / 'external.txt'
        outside.write_text('fixture')
        directory = app.VAULT / '备考原件'
        directory.mkdir()
        (directory / key).symlink_to(outside)
        with patch.object(store, 'workspace_exam', return_value={'id': 'exam'}), patch.object(app, 'ask') as model:
            for operation in (lambda: store.file(key), lambda: store.context('exam'),
                              lambda: store.analyze({'exam_id': 'exam', 'etag': store.document()['etag']})):
                with self.assertRaises(app.Problem) as error:
                    operation()
                self.assertEqual(error.exception.status, 403)
            model.assert_not_called()


class BridgeTests(unittest.TestCase):
    def test_limit_applies_before_binary_or_json_processing(self):
        bridge = Bridge('http://localhost')
        for binary in (False, True):
            with self.subTest(binary=binary):
                response = MagicMock()
                response.read.return_value = bytes(MAX_RESPONSE_BYTES + 1)
                with patch.object(bridge.opener, 'open') as opened:
                    opened.return_value.__enter__.return_value = response
                    with self.assertRaisesRegex(ValueError, '8 MB'):
                        bridge.api('/fixture', binary=binary)
                    response.read.assert_called_once_with(MAX_RESPONSE_BYTES + 1)

    def test_redirect_is_rejected_without_requesting_destination(self):
        paths = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                paths.append(self.path)
                self.send_response(302 if self.path == '/first' else 200)
                self.send_header('Location', '/destination')
                self.end_headers()

            def log_message(self, *args):
                pass

        with HTTPServer(('127.0.0.1', 0), Handler) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                bridge = Bridge('http://127.0.0.1:' + str(server.server_port))
                with self.assertRaises(HTTPError) as error:
                    bridge.api('/first')
                self.assertEqual(error.exception.code, 302)
                error.exception.close()
                self.assertEqual(paths, ['/first'])
            finally:
                server.shutdown()
                thread.join()
