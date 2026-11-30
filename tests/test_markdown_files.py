import tempfile
import unittest
from pathlib import Path

from markdown_files import resolve


class MarkdownFilesTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.vault = self.root / 'vault'
        self.vault.mkdir()

    def file(self, relative):
        path = self.vault / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
        return path

    def test_traversal_cannot_reach_existing_external_file(self):
        (self.root / 'outside.md').touch()
        (self.vault / 'a').mkdir()
        for ref in ('../outside.md', 'a/../../outside.md'):
            with self.subTest(ref=ref):
                self.assertIsNone(resolve(self.vault, ref))

    def test_invalid_reference_or_document(self):
        self.file('ok.md')
        for value in ('/etc/passwd', str(self.vault / 'ok.md'), 'a\0b.md',
                      'dir\\b.md', 'x:y.md', './' * 510 + 'ok.md'):
            for ref, doc in ((value, ''), ('ok.md', value)):
                with self.subTest(ref=ref, doc=doc):
                    self.assertIsNone(resolve(self.vault, ref, doc, wiki=True))

    def test_hidden_entries_excluded_from_direct_and_recursive_lookup(self):
        for name in ('.secret.md', '.local/config.md', '.git/readme.md'):
            self.file(name)
            for ref in (name, Path(name).name):
                with self.subTest(ref=ref):
                    self.assertIsNone(resolve(self.vault, ref, wiki=True))

    def test_symlink_to_external_file(self):
        outside = self.root / 'outside.md'
        outside.touch()
        (self.vault / 'nested').mkdir()
        (self.vault / 'nested/link.md').symlink_to(outside)
        self.assertIsNone(resolve(self.vault, 'nested/link.md'))
        self.assertIsNone(resolve(self.vault, 'link', wiki=True))

    def test_unique_wiki_basename_then_ambiguity_and_local_precedence(self):
        first = self.file('one/Chapter.md')
        self.assertEqual(resolve(self.vault, 'Chapter', wiki=True), first)
        self.assertIsNone(resolve(self.vault, 'Chapter'))
        self.file('two/Chapter.md')
        self.assertIsNone(resolve(self.vault, 'Chapter', wiki=True))
        self.assertEqual(resolve(self.vault, 'Chapter', 'one/notes.md', wiki=True), first)

    def test_attachment_allowlists(self):
        for name, general, image in (('a.PNG', True, True), ('a.pdf', True, False),
                                     ('a.md', True, False), ('a.exe', False, False)):
            path = self.file(name)
            with self.subTest(name=name):
                self.assertEqual(resolve(self.vault, name), path if general else None)
                self.assertEqual(resolve(self.vault, name, image=True), path if image else None)
