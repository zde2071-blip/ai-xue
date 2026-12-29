import os
from pathlib import Path
import subprocess
import sys
import tempfile
import textwrap
import unittest
from unittest.mock import patch

import server
import storage_core


ROOT = Path(server.__file__).resolve().parent


class ServerArchitectureTests(unittest.TestCase):
    def test_domain_modules_import_independently_without_writes(self):
        script = textwrap.dedent("""
            import importlib
            import os
            import sys

            def audit(event, args):
                if event == 'open':
                    if args[2] & (os.O_CREAT | os.O_TRUNC | os.O_RDWR | os.O_WRONLY):
                        raise AssertionError((event, args[0]))
                if event in ('os.mkdir', 'os.rename', 'os.remove', 'os.rmdir'):
                    raise AssertionError((event, args))

            sys.addaudithook(audit)
            sys.path.insert(0, sys.argv[1])
            importlib.import_module(sys.argv[2])
            assert 'server' not in sys.modules, 'domain module imported the composition root'
        """)
        for name in ('material_extract', 'provider_settings', 'course_workflow',
                     'library_service', 'http_handler'):
            with self.subTest(module=name), tempfile.TemporaryDirectory() as tmp:
                result = subprocess.run(
                    [sys.executable, '-B', '-c', script, str(ROOT / 'backend'), name],
                    cwd=tmp, env={**os.environ, 'STUDY_VAULT': str(Path(tmp) / 'vault')},
                    capture_output=True, text=True,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_composition_root_and_public_entry_points(self):
        self.assertLess(len(Path(server.__file__).read_text().splitlines()), 350)
        self.assertIs(server.Problem, storage_core.Problem)
        self.assertTrue(issubclass(server.Handler, server.BaseHTTPRequestHandler))
        self.assertTrue(callable(server.route_post))
        self.assertTrue(callable(server.initialize))

    def test_server_accepts_initial_styles_and_scripts_in_one_burst(self):
        page = (ROOT / 'web/index.html').read_text(encoding='utf-8')
        count = page.count('<script ') + page.count('rel="stylesheet"')
        self.assertGreaterEqual(server.ThreadingHTTPServer.request_queue_size, count)

    def test_live_configuration_and_write_hook(self):
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp) / 'vault'
            config = Path(tmp) / 'settings' / 'provider.json'
            with patch.multiple(server, VAULT=vault, CONFIG=config):
                self.assertEqual(server.folder('example'), vault / '课程' / 'example')
                self.assertFalse(server.active_ai()['connected'])
                # A fresh or API-only installation has no CLI choice to clear.
                with patch.object(server, 'write_text') as writer:
                    server.route_post('/api/ai/disconnect', {})
                    writer.assert_not_called()
                server.write_json(config.with_name('agent.json'), {'agent': 'codex'})
                with patch.object(server, 'write_text') as writer:
                    server.route_post('/api/ai/disconnect', {})
                    self.assertEqual(writer.call_args.args[0], config.with_name('agent.json'))

    def test_verification_uses_live_cli(self):
        clients = {'codex': '/fake/codex'}
        self.enterContext(patch.object(server.ai_services, 'executable', side_effect=clients.get))
        self.enterContext(patch.object(server.ai_services, 'logged_in', return_value=True))
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(
            server, CONFIG=Path(tmp) / 'provider.json', AI_REVISION=0
        ), patch.object(server.ai_services,'chat_messages',return_value='OK') as ask:
            self.assertEqual(server.route_post('/api/ai/connect', {'agent':'codex'})['agent'],'codex')
            ask.assert_called_once()
            self.assertEqual(ask.call_args.args[0]['agent'], 'codex')
            self.assertEqual(server.AI_REVISION, 1)
