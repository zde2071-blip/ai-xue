import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import academic_import
import academic_rows
import course_import
import course_workflow
import server
import study_discovery as discovery


class DiscoveryTests(unittest.TestCase):
    def test_reexports_respect_existing_patch_points(self):
        self.assertIs(course_workflow.import_course, course_import.import_course)
        self.assertIs(academic_import.calendar_rows, academic_rows.calendar_rows)
        with patch.object(academic_import, 'text', side_effect=ValueError('patched')):
            with self.assertRaisesRegex(ValueError, 'patched'):
                academic_import.handbook_record({'course': 'MAT101', 'entries': [{}]})

    def test_limits_and_unsafe_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'vault'
            root.mkdir()
            (Path(tmp) / 'outside').write_text('secret')
            (root / 'alias').symlink_to(Path(tmp))
            (root / 'file').symlink_to(Path(tmp) / 'outside')
            for name in ('alias/outside', '../outside', 'file', str(root / 'alias')):
                with self.subTest(name=name), self.assertRaises(server.Problem):
                    discovery.read_vault(root, name, 20)
            (root / 'oversized').write_text('012345')
            with self.assertRaises(server.Problem) as limit:
                discovery.read_vault(root, 'oversized', 5)
            self.assertEqual(limit.exception.status, 413)
            with self.assertRaises(server.Problem):
                discovery.search(server, 'x'*161)

    def test_changed_note_is_visible_to_subsequent_queries(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / 'note.md'
            path.write_text('before')
            self.assertEqual(discovery.read_vault(root, path.name, 100, prefix=True), 'before')
            path.write_text('after')
            self.assertEqual(discovery.read_vault(root, path.name, 100, prefix=True), 'after')

    def test_pack_rejects_cumulative_overflow_and_linked_note(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, 'VAULT', Path(tmp)):
            course = server.seed_demo()
            course['notes'] = [{'id': str(i), 'title': 'Note'} for i in range(3)]
            server.save_course(course)
            notes = server.folder(course['id'], '笔记')
            notes.mkdir(exist_ok=True)
            for i in range(3):
                (notes / f'{i}.md').write_text('x' * 2000)
            with patch.object(discovery, 'PACK_LIMIT', 5500), self.assertRaises(server.Problem) as limit:
                discovery.study_pack(server, course['id'])
            self.assertEqual(limit.exception.status, 413)
            (notes / '1.md').unlink()
            (notes / '1.md').symlink_to(notes / '0.md')
            with self.assertRaises(server.Problem) as unsafe:
                discovery.study_pack(server, course['id'])
            self.assertEqual(unsafe.exception.status, 403)
