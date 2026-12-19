import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import note_export as export


class SvgTests(unittest.TestCase):
    def test_local_fragment_and_gradient(self):
        self.assertTrue(export.safe_svg(b'<svg xmlns="http://www.w3.org/2000/svg"><use href="#p"/><path fill="url(#g)"/></svg>'))

    def test_rejects_declarations_and_invalid_documents(self):
        for data in (b'<!DOCTYPE svg><svg/>', b'<!DOCTYPE svg [<!ENTITY x "a">]><svg/>',
                     b'<?xml-stylesheet href="a.css"?><svg/>', b'<svg>', b'<html/>'):
            with self.subTest(data=data):
                self.assertFalse(export.safe_svg(data))

    def test_rejects_active_content_and_external_references(self):
        for child in ('<script/>', '<foreignObject/>', '<g onload="x"/>', '<g onclick="x"/>',
                      '<use href="other.svg"/>', '<use xlink:href="https://example.invalid/x"/>',
                      '<style>@import "a.css"</style>', '<path fill="url(http://example.invalid/g)"/>'):
            data = f'<svg xmlns:xlink="http://www.w3.org/1999/xlink">{child}</svg>'.encode()
            with self.subTest(child=child):
                self.assertFalse(export.safe_svg(data))


class NoteImagesTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.vault = Path(temp.name)
        (self.vault / 'notes').mkdir()
        (self.vault / 'notes/pic.png').write_bytes(b'abc')
        self.images = export.NoteImages(self.vault, 'notes/doc.md')

    def test_relative_and_wiki_lookup_share_budget_by_resolved_file(self):
        (self.vault / 'other.png').write_bytes(b'de')
        (self.vault / 'excess.png').write_bytes(b'x')
        with patch.object(export, 'MAX_IMAGE_BYTES', 5):
            images = export.NoteImages(self.vault, 'notes/doc.md')
        self.assertEqual(images.embed('pic.png', False), 'data:image/png;base64,YWJj')
        self.assertEqual(images.embed('notes/pic.png', True), 'data:image/png;base64,YWJj')
        self.assertIsNone(images.embed('other.png', False))
        self.assertEqual(images.embed('other.png', True), 'data:image/png;base64,ZGU=')
        self.assertIsNone(images.embed('excess.png', True))
        self.assertEqual(images.remaining, 0)

    def test_remote_schemes_never_reach_local_resolution(self):
        with patch.object(export.markdown_files, 'resolve') as lookup:
            for ref in ('http://example.invalid/pic.png', 'https://example.invalid/pic.png',
                        'data:image/png;base64,YWJj', '//example.invalid/pic.png'):
                self.assertIsNone(self.images.embed(ref, True))
            lookup.assert_not_called()

    def test_wiki_dimensions_and_figure_unwrap(self):
        for label, dimensions in (('300x200', [['width', '300px'], ['height', '200px']]),
                                  ('400', [['width', '400px']])):
            with self.subTest(label=label):
                image = {'t': 'Image', 'c': [['id', ['wikilink', 'other'], []],
                                             [{'t': 'Str', 'c': label}], ['pic.png', 'caption']]}
                figure = {'t': 'Figure', 'c': [[], [], [{'t': 'Plain', 'c': [image]}]]}
                self.assertEqual(self.images.visit(figure), {'t': 'Para', 'c': [
                    {'t': 'Image', 'c': [['id', ['other'], dimensions], [{'t': 'Str', 'c': 'pic.png'}],
                                         ['data:image/png;base64,YWJj', 'caption']]}]})

    def test_unsafe_svg_retains_alt_in_placeholder(self):
        (self.vault / 'notes/x.svg').write_bytes(b'<svg><script/></svg>')
        alt = [{'t': 'Str', 'c': 'diagram'}]
        result = self.images.image(['', [], []], alt, ['x.svg', ''])
        self.assertEqual(result, {'t': 'Span', 'c': [['', [], []], [{'t': 'Str', 'c': '图片：'}, *alt]]})


class ExportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.vault = Path(temp.name)
        self.note = {'path': self.vault / 'note.md', 'content': '笔记'}
        self.docx = b'PK\x03\x04document'

    def run_export(self, fmt):
        return export.export(self.note, self.vault, fmt)

    def test_unsupported_format(self):
        with self.assertRaisesRegex(ValueError, '导出格式'):
            self.run_export('html')

    def test_missing_pandoc(self):
        with patch.object(Path, 'is_file', return_value=False), patch.object(export.shutil, 'which', return_value=None):
            self.assertEqual(export.formats(), ['md'])
            with self.assertRaisesRegex(ValueError, '导出组件'):
                self.run_export('docx')

    def test_installed_converters_control_formats(self):
        with patch.object(export, 'pandoc_command', return_value='pandoc'):
            with patch.object(export.source_preview, 'office_executable', return_value=None):
                self.assertEqual(export.formats(), ['md','docx'])
            with patch.object(export.source_preview, 'office_executable', return_value='soffice'):
                self.assertIn('pdf', export.formats())

    def converters(self, output):
        self.enterContext(patch.object(export, 'pandoc_command', return_value='pandoc'))
        return self.enterContext(patch.object(export, 'convert', side_effect=[b'{"blocks":[]}', output]))

    def test_invalid_docx(self):
        self.converters(b'<html/>')
        with self.assertRaisesRegex(ValueError, 'Word'):
            self.run_export('docx')

    def test_missing_office(self):
        self.converters(self.docx)
        with patch.object(export.source_preview, 'office_executable', return_value=None):
            with self.assertRaisesRegex(ValueError, 'LibreOffice'):
                self.run_export('pdf')

    def test_docx_conversion_pipeline(self):
        convert = self.converters(self.docx)
        self.assertEqual(self.run_export('docx'), self.docx)
        first, second = [call.args for call in convert.call_args_list]
        self.assertEqual(first, ('pandoc', '笔记'.encode(), export.INPUT, 'json'))
        command, data, source, destination = second
        self.assertEqual((command, source, destination), ('pandoc', 'json', 'docx'))
        self.assertEqual(json.loads(data), {'blocks': [], 'meta': {'lang': {'t': 'MetaString', 'c': 'zh-CN'}}})

    def test_pdf_returns_converted_document(self):
        self.converters(self.docx)
        with patch.object(export.source_preview, 'office_executable', return_value='office'), patch.object(
                export.source_preview, 'preview_bytes', return_value=(b'%PDF-test', 'application/pdf')) as preview:
            self.assertEqual(self.run_export('pdf'), b'%PDF-test')
            preview.assert_called_once_with('笔记.docx', self.docx)
