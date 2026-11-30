import contextlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from tools import doctor


class DoctorTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.requirements = self.root / 'requirements.txt'
        self.requirements.write_text('Pillow>=9.1\n', encoding='utf-8')
        self.translation = self.root / 'models'
        self.speech = self.root / 'speech'
        self.vendor = self.root / 'web/vendor'
        self.run = Mock(return_value=subprocess.CompletedProcess([], 0, stdout=b'v18.0.0\n'))

    def write(self, path, content=''):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf-8')

    def health(self, root, node):
        return doctor.health(root, node=node, run=self.run, probe=lambda _: None,
                             pandoc=lambda: sys.executable, office=lambda: sys.executable,
                             speech=self.speech, translation=self.translation)

    def test_supported_runtime_boundaries(self):
        for version, bits, status in [((3, 10), 64, 'fail'), ((3, 11), 64, 'ok'),
                                      ((3, 14), 64, 'ok'), ((3, 15), 64, 'fail'),
                                      ((3, 12), 32, 'fail')]:
            with self.subTest(version=version, bits=bits):
                self.assertEqual(doctor.runtime(version, bits)['status'], status)

    def test_requirements_mapping_and_comments(self):
        source = '# deps\nPillow>=9\nPYTHON_pptx == 1\nrecurring-ical-events<4 # comment\nPillow\nother-lib'
        self.assertEqual(doctor.required_modules(source),
                         ['PIL', 'pptx', 'recurring_ical_events', 'dateutil.rrule', 'other_lib'])

    def test_dependency_errors_include_transitive_names(self):
        self.requirements.write_text('recurring-ical-events')
        check = doctor.dependencies(self.root, lambda _: 'six')
        self.assertEqual(check['status'], 'fail')
        self.assertEqual(check['details']['failed_imports']['dateutil.rrule'], 'six')
        self.assertIn('six', check['summary'])
        self.requirements.unlink()
        self.assertEqual(doctor.dependencies(self.root, None)['status'], 'fail')
        self.requirements.write_text('-r broken.txt')
        self.assertEqual(doctor.dependencies(self.root, None)['status'], 'fail')

    def test_real_import_probe(self):
        self.assertIsNone(doctor.import_problem('json'))
        self.assertEqual(doctor.import_problem('missing_doctor_test_module'), 'missing_doctor_test_module')

    def test_optional_assets_and_virtual_environment(self):
        checks = {c['name']: c for c in self.health(self.root, None)}
        for name in ['翻译模型和词典', '语音模型', 'Mermaid', 'KaTeX / Lucide', '.venv', 'Node.js']:
            self.assertEqual(checks[name]['status'], 'warn')
            self.assertTrue(checks[name]['hint'])
        for directory, paths in [(self.speech, doctor.SPEECH), (self.translation, doctor.TRANSLATION),
                                 (self.vendor, doctor.MERMAID + ['lucide.min.js', 'katex.min.js'])]:
            for path in paths:
                self.write(directory / path)
        self.write(self.vendor / 'katex.min.css', 'url(fonts/test.woff2)')
        self.assertIn('fonts/test.woff2', next(c for c in self.health(self.root, None)
                      if c['name'] == 'KaTeX / Lucide')['details']['missing'])
        self.write(self.vendor / 'fonts/test.woff2')
        (self.root / '.venv').mkdir()
        self.assertTrue(all(c['status'] == 'ok' for c in self.health(self.root, 'node')))

    def test_missing_runtimes(self):
        for locate in [lambda: None, Mock(side_effect=ValueError())]:
            check = doctor.binary('runtime', locate, 'install command')
            self.assertEqual(check['status'], 'warn')
            self.assertEqual(check['hint'], 'install command')
        for output in [b'v16.9.1', b'invalid']:
            self.run.return_value.stdout = output
            self.assertEqual(doctor.node_version('node', self.run)['status'], 'warn')
        self.run.side_effect = OSError()
        self.assertEqual(doctor.node_version('node', self.run)['status'], 'warn')

    def test_config_and_reports_never_reveal_secrets(self):
        folder = self.root / '.local/sub'
        file = folder / 'settings.json'
        for obj in [{'api_key': 'my-private-value'}, [{'apiKey': 'my-private-value'}],
                    {'other': 'Bearer sk-my-private-value'}]:
            self.write(file, json.dumps(obj))
            original = file.read_bytes()
            for args in [[], ['--json']]:
                with contextlib.redirect_stdout(io.StringIO()) as out:
                    code = doctor.main(args, root=self.root, check=self.health, which=lambda _: None)
                self.assertEqual(code, 1)
                self.assertNotIn('my-private-value', out.getvalue())
            self.assertEqual(file.read_bytes(), original)
        self.write(file, '{"apiKey": "", "has_key": true}')
        self.assertEqual(doctor.config_safety(self.root)['status'], 'ok')
        self.write(file, '{broken sk-my-private-value')
        check = doctor.config_safety(self.root)
        self.assertEqual(check['status'], 'fail')
        self.assertNotIn('private', str(check))

    def test_verify_uses_isolated_copy_and_checks_every_file(self):
        for path in ['web/b.js', 'web/a.js', 'web/sub/skip.js', 'tests/a.cjs', 'tests/b.cjs',
                     '知识库/private', '.local/private.json']:
            self.write(self.root / path)
        def simulate(command, cwd, **kwargs):
            self.assertNotEqual(cwd, self.root)
            self.assertFalse((cwd / '.local/private.json').exists())
            self.assertFalse((cwd / '知识库/private').exists())
            self.assertTrue((cwd / 'web/a.js').exists())
            return subprocess.CompletedProcess(command, int('web/a.js' in command))
        self.run.side_effect = simulate
        checks = doctor.verify(self.root, 'node', self.run)
        commands = [call.args[0] for call in self.run.call_args_list]
        self.assertEqual(commands, [[sys.executable, '-m', 'unittest', 'discover', '-s', 'tests', '-q'],
                                    ['node', '--check', 'web/a.js'], ['node', '--check', 'web/b.js'],
                                    ['node', '--test', 'tests/a.cjs', 'tests/b.cjs']])
        self.assertEqual([c['status'] for c in checks], ['ok', 'fail', 'ok'])
        self.run.side_effect = OSError()
        self.assertEqual([c['status'] for c in doctor.verify(self.root, None, self.run)], ['fail'])

    def test_cli_schema_and_exit_codes(self):
        verify = Mock(return_value=[doctor.result('验证', 'fail', '失败')])
        def invoke(args):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                code = doctor.main(args, root=self.root, check=self.health, verification=verify,
                                   which=lambda _: None)
            return code, json.loads(out.getvalue())
        code, report = invoke(['--json'])
        self.assertEqual(code, 0)
        self.assertTrue(report['ok'])
        verify.assert_not_called()
        for check in report['checks']:
            self.assertEqual(set(check), {'name', 'status', 'summary', 'hint', 'details'})
            self.assertIn(check['status'], {'warn', 'ok'})
        code, report = invoke(['--json', '--verify'])
        self.assertEqual(code, 1)
        self.assertFalse(report['ok'])
        verify.assert_called_once_with(self.root, None)


if __name__ == '__main__':
    unittest.main()
