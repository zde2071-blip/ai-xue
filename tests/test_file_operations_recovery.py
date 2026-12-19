import errno
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import server as app
from tests.study_fixture import complete_lecture


class Interrupted(BaseException):
    """Simulate process exit without invoking error handlers."""


class FileRecovery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.enterContext(patch.object(app,"CONFIG",self.root/"provider.json"))
        vault = patch.object(app, 'VAULT', self.root / 'vault')
        vault.start()
        self.addCleanup(vault.stop)
        self.store = app.file_store()
        self.item = app.upload_material({'filename': 'lecture.md', 'kind': 'originals',
                                         'text': 'lecture content'})['item']
        self.path = Path(self.item['path'])
        self.content = self.path.read_bytes()

    def trash(self):
        return self.store.manage({'action': 'trash', 'id': self.item['id']})['trashed']

    def interrupted(self, method, operation):
        with patch.object(self.store, method, side_effect=Interrupted), self.assertRaises(Interrupted):
            operation()
        return next(self.store.base().iterdir())

    def recover(self):
        for _ in range(2):
            app.file_store().reconcile()

    def test_pending_payload_finalizes_index(self):
        directory = self.interrupted('update_membership', self.trash)
        self.assertEqual(self.store.read_ticket(directory)['status'], 'pending')
        self.recover()
        self.assertEqual(self.store.read_ticket(directory)['status'], 'ready')
        self.assertEqual((directory / 'payload').read_bytes(), self.content)
        self.assertFalse(self.path.exists())
        self.assertEqual(app.library_index()['metadata'][self.item['id']]['trashed'], directory.name)
        self.assertEqual(app.library_index()['assets'], [])

    def test_unstarted_trash_discards_ticket(self):
        directory = self.interrupted('move', self.trash)
        self.recover()
        self.assertFalse(directory.exists())
        self.assertEqual(self.path.read_bytes(), self.content)
        self.assertTrue(app.find_library_item(self.item['id'])['available'])

    def test_conflict_preserves_both_files(self):
        directory = self.interrupted('update_membership', self.trash)
        self.path.write_bytes(b'external replacement')
        self.recover()
        self.assertEqual(self.store.listing()['items'][0]['status'], 'conflict')
        self.assertEqual(self.path.read_bytes(), b'external replacement')
        self.assertEqual((directory / 'payload').read_bytes(), self.content)

    def test_interrupted_link_pair_completes(self):
        directory = self.interrupted('move', self.trash)
        os.link(self.path, directory / 'payload')
        self.recover()
        self.assertFalse(self.path.exists())
        self.assertEqual(self.store.read_ticket(directory)['status'], 'ready')

    def test_restore_finishes_after_payload_move(self):
        identity = self.trash()
        directory = self.interrupted('update_membership', lambda: self.store.restore({'id': identity}))
        self.recover()
        self.assertEqual(self.store.read_ticket(directory)['status'], 'restored')
        self.assertEqual(app.find_library_item(self.item['id'])['relative_path'], self.item['relative_path'])
        self.assertEqual(self.path.read_bytes(), self.content)
        self.assertEqual(len(app.library_index()['assets']), 1)

    def test_unstarted_restore_can_retry(self):
        identity = self.trash()
        self.interrupted('move', lambda: self.store.restore({'id': identity}))
        self.recover()
        self.store.restore({'id': identity})
        self.assertEqual(self.path.read_bytes(), self.content)

    def test_rename_replays_index(self):
        directory = self.interrupted('save_renamed_asset', lambda: self.store.manage(
            {'action': 'rename', 'id': self.item['id'], 'name': 'new.md'}))
        self.recover()
        self.assertEqual(self.store.read_ticket(directory)['status'], 'renamed')
        self.assertEqual(Path(app.find_library_item(self.item['id'])['path']).read_bytes(), self.content)
        self.assertFalse(self.path.exists())

    def test_restore_rejects_tampered_payload(self):
        identity = self.trash()
        payload = self.store.base() / identity / 'payload'
        payload.write_bytes(b'tampered')
        with self.assertRaises(app.Problem) as error:
            self.store.restore({'id': identity})
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(payload.read_bytes(), b'tampered')
        self.assertFalse(self.path.exists())

    def test_restore_races_with_external_creator(self):
        identity = self.trash()
        link = os.link

        def create_first(src, dst, **options):
            Path(dst).write_bytes(b'external')
            return link(src, dst, **options)

        with patch('os.link', side_effect=create_first), self.assertRaises(app.Problem) as error:
            self.store.restore({'id': identity})
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(self.path.read_bytes(), b'external')
        self.assertEqual((self.store.base() / identity / 'payload').read_bytes(), self.content)

    def test_cross_device_copy_uses_exclusive_create(self):
        target = self.path.with_name('new.md')
        digest = self.store.digest(self.path)
        with patch('os.link', side_effect=OSError(errno.EXDEV, 'cross-device')):
            target.write_bytes(b'external')
            with self.assertRaises(FileExistsError):
                self.store.move(self.path, target, digest)
            self.assertEqual(target.read_bytes(), b'external')
            self.assertEqual(self.path.read_bytes(), self.content)
            target.unlink()
            self.store.move(self.path, target, digest)
        self.assertEqual(target.read_bytes(), self.content)
        self.assertFalse(self.path.exists())

    def test_generated_note_version_detects_metadata_only_rename(self):
        course = app.seed_demo()
        app.get_lesson(course, course['active'])
        course = app.course_command(course['id'], 'complete', {'block_id': course['active']})
        note = app.finish(complete_lecture(course), {})['note']
        ident = 'note-' + course['id'] + '-' + note['id']
        version = self.store.snapshot(app.find_library_item(ident))
        self.store.manage({'action': 'rename', 'id': ident, 'name': 'new title', 'version': version})
        for key in ('version', 'etag'):
            with self.assertRaises(app.Problem) as error:
                self.store.manage({'action': 'trash', 'id': ident, key: version})
            self.assertEqual(error.exception.status, 409)
        legacy = self.store.digest(Path(note['path']))
        self.store.manage({'action': 'trash', 'id': ident, 'version': legacy})
