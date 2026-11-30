import builtins
import io
import os
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import demo_content
import server as app
import storage_core


class ExtractionTests(unittest.TestCase):
    def test_modules_initialize_without_filesystem_access(self):
        for module in (storage_core, demo_content):
            with self.subTest(module=module.__name__):
                # Compile before installing the guards so source loading is allowed.
                source = compile(Path(module.__file__).read_text(), module.__file__, 'exec')
                with ExitStack() as guards:
                    for target, name in ((builtins, 'open'), (io, 'open'), (os, 'open'),
                                         (os, 'mkdir'), (os, 'stat'), (os, 'listdir')):
                        guards.enter_context(patch.object(target, name, side_effect=AssertionError(name)))
                    exec(source, {'__name__': module.__name__})

    def test_reexports_and_split_size(self):
        for name in ('Problem', 'now', 'uid', 'write_text', 'read_json', 'digest',
                     'valid_id', 'clean_text', 'parse_json'):
            self.assertIs(getattr(app, name), getattr(storage_core, name))
        for name in ('METHOD', 'DEMO_LESSONS', 'DEMO_SUMMARIES', 'DEMO_ANSWERS', 'DEMO_BLOCKS'):
            self.assertIs(getattr(app, name), getattr(demo_content, name))
        self.assertLess(len(Path(app.__file__).read_text().splitlines()), 1746 - 100)
        with patch.object(app, 'write_text') as writer:
            app.write_json(Path('example'), {'a': '一'})
            writer.assert_called_once_with(Path('example'), '{\n  "a": "一"\n}')

    def test_failed_sync_or_replace_preserves_file_and_cleans_up(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'value'
            path.write_text('before')
            for operation in ('fsync', 'replace'):
                with self.subTest(operation=operation), patch.object(os, operation, side_effect=OSError):
                    with self.assertRaises(OSError):
                        storage_core.write_text(path, 'after')
                    self.assertEqual(path.read_text(), 'before')
                    self.assertEqual(list(path.parent.iterdir()), [path])


class RevisionTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        isolation = patch.multiple(app, CONFIG=root / 'provider.json', VAULT=root / 'vault',
                                   AI_MEMORY={}, COURSE_LOCKS={}, KEY='', VERIFIED=False,
                                   PROVIDER={'base_url': 'https://example.test', 'model': 'a'})
        isolation.start()
        self.addCleanup(isolation.stop)

    def conflict(self, call, *args):
        with self.assertRaises(app.Problem) as raised:
            call(*args)
        self.assertEqual(raised.exception.status, 409)
        return str(raised.exception)

    def test_profile_conflict(self):
        old = app.workspace_profile(with_etag=True)['etag']
        updated = app.route_post('/api/profile', {'etag': old, 'name': 'first'})['user']
        self.assertNotEqual(updated['etag'], old)
        self.conflict(app.route_post, '/api/workspace/profile', {'etag': old, 'name': 'second'})
        self.assertEqual(app.workspace_profile(with_etag=True), updated)

    def test_outline_conflict(self):
        course = app.seed_demo()
        endpoint = '/api/courses/' + course['id'] + '/outline'
        data = {'blocks': course['blocks'], 'etag': course['etag'], 'method': 'first'}
        latest = app.route_post(endpoint, data)
        self.assertNotEqual(latest['etag'], data['etag'])
        self.conflict(app.route_post, endpoint, {**data, 'method': 'second'})
        self.assertEqual(app.get_course(course['id']), latest)
        self.assertEqual(app.state()['courses'][0]['etag'], latest['etag'])

    def test_change_of_note_kind_only_invalidates_tags(self):
        course = app.seed_demo()
        endpoint = '/api/units/' + course['id'] + '/tags'
        old = app.unit_store().item(course)
        data = {'tags': old['tags'], 'etag': old['tags_etag']}
        latest = app.route_post(endpoint, {**data, 'note_kind': 'solutions'})['unit']
        self.assertEqual(latest['tags'], old['tags'])
        self.assertNotEqual(latest['tags_etag'], old['tags_etag'])
        self.conflict(app.route_post, endpoint, data)

    def test_legacy_metadata_accepts_current_details_version_only(self):
        ident = 'source-' + app.seed_demo()['id']
        data = {'id': ident, 'etag': app.details_store().get(ident)['etag']}
        app.route_post('/api/library/metadata', {**data, 'week': '2'})
        self.conflict(app.route_post, '/api/library/metadata', {**data, 'week': '3'})
        self.assertEqual(app.find_library_item(ident)['week'], 2)

    def race(self, pending, change):
        at_network = threading.Event()
        release = threading.Event()
        def probe(*args, **kwargs):
            if not at_network.is_set():
                at_network.set()
                self.assertTrue(release.wait(5))
            return 'OK'

        with patch.object(app.ai_services, 'chat_messages', side_effect=probe), ThreadPoolExecutor(1) as pool:
            result = pool.submit(app.ai_route, *pending)
            try:
                self.assertTrue(at_network.wait(5))
                app.ai_route(*change)
            finally:
                release.set()
            self.assertEqual(self.conflict(result.result), 'AI 设置已更改，请重新操作。')

    def test_concurrent_model_or_service_changes(self):
        base = {'provider': 'custom', 'base': 'https://example.test', 'key': 'fixture',
                'model': 'a', 'models': ['a', 'b']}
        with patch.object(app.ai_services, 'chat_messages', return_value='OK'):
            app.ai_route('/api/ai/save', base)
        for pending in ('default', 'save', 'test'):
            for change in ('disconnect', 'save', 'remove'):
                with self.subTest(pending=pending, change=change):
                    with patch.object(app.ai_services, 'chat_messages', return_value='OK'):
                        ident = app.ai_route('/api/ai/save', base)['saved_id']
                    target = {**base, 'id': ident}
                    self.race(('/api/ai/' + pending, {**target, 'scope': 'translation', 'model': 'b'}),
                              ('/api/ai/' + change, {**target, 'name': 'new', 'key': 'replacement'}))
                    self.assertIsNone(app.ai_state()['defaults']['translation'])
                    profile = next((p for p in app.ai_state()['services'] if p['id'] == ident), None)
                    if change == 'remove':
                        self.assertIsNone(profile)
                        self.assertNotIn(ident, app.ai_memory())
                    elif change == 'disconnect':
                        self.assertFalse(profile['has_key'])
                        self.assertEqual(profile['verified_models'], [])
                    else:
                        self.assertEqual(profile['name'], 'new')
                        self.assertEqual(profile['verified_models'], ['a'])
                        self.assertEqual(app.ai_memory()[ident]['key'], 'replacement')
