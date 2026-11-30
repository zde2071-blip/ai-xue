import base64
import hashlib
import mimetypes
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import academic_import
import server as app
from preparation import Preparation


class PreparationHardening(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        vault = patch.object(app, 'VAULT', Path(folder.name).resolve())
        vault.start()
        self.addCleanup(vault.stop)
        self.store = Preparation(vars(app))
        result = self.store.save_exams({
            'etag': self.store.view()['calendar_etag'],
            'assessments': [{'course': 'ISA104', 'title': 'First'}, {'course': 'ISA104', 'title': 'Second'}],
        })
        self.exam, self.other = result['exams']

    def attachment(self, name, raw):
        return {'filename': name, 'file': base64.b64encode(raw).decode(), 'kind': 'exam'}

    def save_file(self, entry, attachment):
        doc = self.store.document()
        if entry == 'papers':
            return self.store.save_materials({
                'course': 'ISA104', 'action': entry, 'paper_kind': 'past',
                'etag': doc['etag'], 'attachments': [attachment],
            })['courses']['ISA104'][entry]
        if entry == 'materials':
            return self.store.save_workspace({
                'exam_id': self.exam['id'], 'action': entry,
                'etag': doc['etag'], 'attachments': [attachment],
            })['workspaces'][self.exam['id']][entry]
        store = app.academic_store()
        ref = academic_import.Importer(vars(app)).files([attachment])[0]['reference']
        return store.save({
            **store.document(), 'reference_files': [attachment],
            'terms': [{'stage': 'university', 'year': 1, 'semester': 1, 'references': [ref]}],
        })['terms'][0]['references']

    def test_atomic_publish_retry_and_corrupt_existing_file(self):
        for entry in ('materials', 'papers', 'references'):
            with self.subTest(entry=entry):
                raw = entry.encode()
                attachment = self.attachment('sample.txt', raw)
                directory = app.VAULT / ('学期参考' if entry == 'references' else '备考原件')
                target = directory / hashlib.sha256(raw).hexdigest()
                before = set(directory.glob('*'))

                def interrupt(staged, final):
                    self.assertEqual(Path(staged).parent, directory)
                    self.assertEqual(Path(staged).read_bytes(), raw)
                    self.assertFalse(target.exists())
                    raise OSError('interrupted')

                with patch('academic_import.os.link', side_effect=interrupt), self.assertRaises(OSError):
                    self.save_file(entry, attachment)
                self.assertEqual(set(directory.iterdir()), before)
                self.assertEqual(self.save_file(entry, attachment), self.save_file(entry, attachment))
                self.assertEqual(target.read_bytes(), raw)
                target.write_bytes(b'partial')
                with self.assertRaises(app.Problem) as conflict:
                    self.save_file(entry, attachment)
                self.assertEqual(conflict.exception.status, 409)
                self.assertEqual(target.read_bytes(), b'partial')

    def change_exam(self, exam):
        self.store.save_exams({
            'etag': self.store.view()['calendar_etag'], 'source_id': exam['source_id'],
            'assessments': [{**exam, 'location': 'New room'}],
        })

    def generate_during(self, change):
        def ask(*args, **kwargs):
            change()
            return {'markdown': 'result'}
        with patch.object(app, 'ask', side_effect=ask):
            return self.store.generate({'mode': 'summary', 'exam_id': self.exam['id'],
                                        'etag': self.store.document()['etag']})

    def assert_stale(self, change):
        before = self.store.path.read_bytes()
        with self.assertRaises(app.Problem) as conflict:
            self.generate_during(change)
        self.assertEqual(conflict.exception.status, 409)
        self.assertEqual(before, self.store.path.read_bytes())

    def test_selected_exam_or_original_changes_in_flight(self):
        ref, = self.save_file('materials', self.attachment('sample.txt', b'original'))
        self.assert_stale(lambda: self.change_exam(self.exam))
        source = self.store.material_path(ref['id'])
        self.assert_stale(lambda: source.write_bytes(b'changed'))
        self.assert_stale(source.unlink)

    def test_unrelated_exam_edit_allows_commit(self):
        self.save_file('materials', self.attachment('sample.txt', b'original'))
        state = self.generate_during(lambda: self.change_exam(self.other))
        self.assertEqual(state['workspaces'][self.exam['id']]['summary']['markdown'], 'result')

    def test_selected_note_edit_and_removal_in_flight(self):
        note = {'id': 'review', 'kind': 'notes', 'available': True, 'tags': {'course': 'ISA104'},
                'relative_path': 'review.md', 'filename': 'review.md'}
        path = app.VAULT / 'review.md'
        path.write_text('hello')
        with patch.object(app, 'library_items', return_value=[note]):
            self.store.save_workspace({'exam_id': self.exam['id'], 'action': 'notes',
                                       'notes': ['review'], 'etag': self.store.document()['etag']})
            self.assert_stale(lambda: path.write_text('later'))
            self.assert_stale(path.unlink)

    def test_image_reference_roundtrip_and_legacy_filename(self):
        examples = [(b'GIF89a', 'image/gif', '.svg'), (b'\xff\xd8\xff', 'image/jpeg', '.js'),
                    (b'RIFF1234WEBP', 'image/webp', '.htm'), (b'\x89PNG\r\n\x1a\n', 'image/png', '.html')]
        for raw, expected, suffix in examples:
            upload = self.attachment('sample'+suffix, raw)
            for entry in ('references', 'materials', 'papers'):
                with self.subTest(entry=entry, expected=expected):
                    ref = self.save_file(entry, upload)[-1]
                    self.assertEqual(ref['mime'], expected)
                    self.assertEqual(mimetypes.guess_type(ref['filename'])[0], expected)
        doc = self.store.document()
        paper = doc['courses']['ISA104']['papers'][-1]
        paper.pop('mime')
        paper['filename'] = 'legacy.html'
        app.write_json(self.store.path, doc)
        path, name = self.store.file(paper['id'])
        self.assertEqual(mimetypes.guess_type(name)[0], 'image/png')
        path.write_bytes(b'changed')
        with self.assertRaises(app.Problem) as conflict:
            self.store.file(paper['id'])
        self.assertEqual(conflict.exception.status, 409)
