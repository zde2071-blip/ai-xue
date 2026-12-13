import base64
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import ai_services
import original_inputs
import server as app


class OriginalInputsTest(unittest.TestCase):
    def messages(self,provider,filename,raw):
        return original_inputs.attach({'agent':provider},[{'role':'user','content':'Explain it.'}],[{'filename':filename,'raw':raw}],app.Problem)
    def test_image_bytes_reach_cli_unchanged(self):
        raw=b'original-image-bytes'
        messages=self.messages('codex','diagram.png',raw)
        with tempfile.TemporaryDirectory() as tmp:
            args,prompt=ai_services.command('codex','codex',Path(tmp),*ai_services.packet(messages,False))
            self.assertEqual(Path(args[args.index('--image')+1]).read_bytes(),raw)
            self.assertIn('附图 1',prompt)
    def test_documents_are_rendered_page_by_page(self):
        from pypdf import PdfWriter
        writer=PdfWriter()
        for width in (200,300):writer.add_blank_page(width=width,height=100)
        out=io.BytesIO();writer.write(out)
        for name in ('slides.pdf','slides.pptx','notes.docx'):
            with patch('source_preview.preview_bytes',return_value=(out.getvalue(),'application/pdf')):
                prompt,images=ai_services.packet(self.messages('codex',name,b'original'),True)
                self.assertEqual(len(images),2)
                self.assertTrue(all(image.startswith('data:image/png;base64,') for image in images))
    def test_invalid_pdf_fails_before_call(self):
        with self.assertRaises(app.Problem):
            self.messages('codex','slides.pdf',b'broken')
    def test_plain_text_is_complete_original_not_a_summary(self):
        text='完整文字原件，保持公式 x² 和换行。\n第二行。'
        messages=self.messages('codex','lecture.md',text.encode())
        self.assertIn(text,messages[-1]['content'])
    def test_pdf_page_scope_does_not_send_other_pages(self):
        from pypdf import PdfWriter,PdfReader
        writer=PdfWriter();writer.add_blank_page(width=100,height=100);writer.add_blank_page(width=200,height=100);out=io.BytesIO();writer.write(out)
        selected=original_inputs.select_pages('pages.pdf',out.getvalue(),'2')
        reader=PdfReader(io.BytesIO(selected));self.assertEqual(len(reader.pages),1);self.assertEqual(reader.pages[0].mediabox.width,200)
        with self.assertRaises(ValueError):original_inputs.select_pages('pages.pdf',out.getvalue(),'3')
    def test_import_and_later_requests_read_original_without_extracting_binary(self):
        with tempfile.TemporaryDirectory() as directory,patch.object(app,'VAULT',Path(directory)/'vault'),patch.object(app,'CONFIG',Path(directory)/'provider.json'):
            raw=b'%PDF-a-scanned-document-with-no-text-layer'
            outline={'title':'Original','overview':'Read the image','blocks':[{'title':'Graph','points':['Chart']} ]}
            with patch.object(app,'extract',side_effect=AssertionError('must not extract')),patch.object(app,'ask',return_value=outline) as ask:
                course=app.import_course({'filename':'scan.pdf','file':base64.b64encode(raw).decode()})
                self.assertEqual(ask.call_args.kwargs['originals'][0]['raw'],raw)
            before=(app.folder(course['id'])/'原始资料'/'source.pdf').read_bytes()
            with patch.object(app,'ask',return_value='Read from original') as ask,patch.object(app.details_store().__class__,'source_context',side_effect=AssertionError('must not use old text')):
                app.get_lesson(course,course['active']);self.assertEqual(ask.call_args.kwargs['originals'][0]['raw'],raw)
                app.plan_chat(course,{'question':'What is the diagram?'});self.assertEqual(ask.call_args.kwargs['originals'][0]['raw'],raw)
                app.chat(course,{'block_id':course['active'],'question':'Explain the chart'});self.assertEqual(ask.call_args.kwargs['originals'][0]['raw'],raw)
            self.assertEqual(before,raw)
            (app.folder(course['id'])/'原始资料'/'source.pdf').unlink()
            with self.assertRaises(app.Problem):app.details_store().source_originals(course)
