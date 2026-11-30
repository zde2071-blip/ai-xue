import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import academic_import
import calendar_subscription
import material_extract
import original_inputs
import server as app
import source_preview


class ImportBoundaries(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=root / 'vault', CONFIG=root / 'provider.json'))
        self.importer = academic_import.Importer(vars(app))
        self.course = {'filename': 'course.md', 'text': 'Course material with enough text for the outline.'}

    def test_archive_symlinks_refused_for_read_and_publish(self):
        file = {'filename': 'term.txt', 'kind': 'calendar', 'file': 'YWJj'}
        ref = self.importer.files([file])[0]['reference']
        store = app.academic_store()
        store.save({**store.document(), 'terms': [{'stage': 'university', 'year': 1, 'semester': 1,
                    'references': [ref]}], 'reference_files': [file]})
        target, _ = self.importer.file(ref['id'])
        moved = target.with_suffix('.moved')
        target.rename(moved)
        target.symlink_to(moved)
        with self.assertRaises(app.Problem):
            self.importer.file(ref['id'])
        with self.assertRaises(app.Problem):
            academic_import.publish_original(target, b'abc', self.importer.fail)
        directory = target.parent
        relocated = directory.with_name('relocated')
        directory.rename(relocated)
        directory.symlink_to(relocated, target_is_directory=True)
        with self.assertRaises(app.Problem):
            self.importer.file(ref['id'])

    def test_encoded_length_checked_before_decode(self):
        with patch.object(academic_import, 'MAX_ATTACHMENT_BYTES', 3), patch('base64.b64decode') as decode:
            with self.assertRaises(app.Problem) as caught:
                self.importer.files([{'kind': 'calendar', 'filename': 'week.txt', 'file': 'YWJjZA=='}])
            self.assertEqual(caught.exception.status, 413)
            decode.assert_not_called()

    def test_failed_course_publish_leaves_no_source_or_record(self):
        with patch.object(app, 'ask', return_value={'blocks': [{'title': 'Intro'}]}), \
                patch.object(app, 'save_course', side_effect=OSError), self.assertRaises(OSError):
            app.import_course(self.course)
        self.assertEqual(list((app.VAULT / '课程').iterdir()), [])

    def test_index_must_resolve_inside_vault(self):
        app.VAULT.mkdir()
        other = app.VAULT.parent / 'fixture.json'
        other.write_text('{}')
        (app.VAULT / 'library.json').symlink_to(other)
        with self.assertRaises(app.Problem) as caught:
            app.library_index()
        self.assertEqual(caught.exception.status, 403)

    def test_failed_asset_index_write_removes_new_file(self):
        with patch.object(app, 'write_json', side_effect=OSError), self.assertRaises(OSError):
            app.upload_material({'kind': 'notes', 'text': 'note'})
        self.assertFalse(any(p.is_file() for p in app.VAULT.rglob('*')))

    def test_invalid_model_outline_is_upstream_error(self):
        with patch.object(app, 'ask', return_value=[]), self.assertRaises(app.Problem) as caught:
            app.import_course(self.course)
        self.assertEqual(caught.exception.status, 502)

    def test_presentation_budget_on_extract_and_page_selection(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w') as archive:
            archive.writestr('example.xml', 'ordinary text')
        for limit in ('MAX_PACKAGE_BYTES', 'MAX_PACKAGE_PARTS'):
            with self.subTest(limit=limit), patch.object(material_extract, limit, 0):
                for name in ('example.pptx', 'example.docx'):
                    with self.assertRaisesRegex(app.Problem, '过大'):
                        app.extract(name, stream.getvalue())
                    with patch.object(source_preview, 'office_executable', return_value='unused'), \
                            self.assertRaisesRegex(ValueError, '过大'):
                        source_preview.preview_bytes(name, stream.getvalue())
                with self.assertRaisesRegex(ValueError, '过大'):
                    original_inputs.select_pages('example.pptx', stream.getvalue(), '1')

    def test_unreadable_documents_and_calendar_return_input_errors(self):
        for name in ('notes.txt', 'handout.pdf', 'deck.pptx', 'week.docx'):
            with self.subTest(name=name), self.assertRaises(app.Problem) as caught:
                app.extract(name, b'\xff')
            self.assertEqual(caught.exception.status, 400)
        with patch.object(calendar_subscription, 'fetch_calendar', return_value=b'BEGIN:VCALENDAR\n\xff'):
            with self.assertRaises(app.Problem) as caught:
                calendar_subscription.subscribe(vars(app), {'url': 'https://example.com/schedule'})
            self.assertEqual(caught.exception.status, 422)
