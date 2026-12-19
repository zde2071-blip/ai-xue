"""Text and document extraction for uploaded materials."""
import subprocess
import tempfile
import io
import zipfile
from pathlib import Path


# python-pptx loads related package parts into memory.
MAX_PACKAGE_BYTES = 64 * 1024 * 1024
MAX_PACKAGE_PARTS = 4096


def check_office_package(raw):
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
            if len(entries) > MAX_PACKAGE_PARTS or sum(e.file_size for e in entries) > MAX_PACKAGE_BYTES:
                raise ValueError('Office 文档解压后过大，请拆分文件。')
    except zipfile.BadZipFile:
        raise ValueError('Office 文档格式无效，请检查文件是否完整。') from None


def extract(app, name, raw):
    suffix = Path(name).suffix.lower()
    if suffix in ('.png','.jpg','.jpeg','.webp'):
        with tempfile.TemporaryDirectory(prefix='study-ocr-') as temp:
            image=Path(temp)/('upload'+suffix);image.write_bytes(raw)
            cache=Path(temp)/'cache';cache.mkdir()
            try:
                tool=app.ROOT/'tools'/'ocr-runtime'
                command=[str(tool),str(image)] if tool.is_file() else ['/usr/bin/swift','-module-cache-path',str(cache),str(app.ROOT/'tools'/'ocr.swift'),str(image)]
                result=subprocess.run(command,capture_output=True,text=True,timeout=60)
            except (OSError,subprocess.TimeoutExpired):raise app.Problem('图片识别暂时不可用。可以粘贴课表文字，或上传文字版文件。',422) from None
            if result.returncode or not result.stdout.strip():raise app.Problem('没有识别到清晰文字，请换清晰图片或粘贴文字。',422)
            return result.stdout[:100000]
    if suffix in ('.doc','.ppt'):
        from source_preview import preview_bytes
        try:return app.extract('converted.pdf',preview_bytes(name,raw)[0])
        except ValueError as error:raise app.Problem(str(error),422) from None
    if suffix in ('.md', '.txt'):
        try:
            return raw.decode('utf-8-sig')
        except UnicodeError:
            raise app.Problem('文本文件需要 UTF-8 编码。')
    if suffix in ('.docx', '.pptx'):
        try:
            check_office_package(raw)
        except ValueError as error:
            raise app.Problem(str(error)) from None
    if suffix=='.docx':
        import zipfile,xml.etree.ElementTree as ET
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                if archive.getinfo('word/document.xml').file_size>8000000:raise app.Problem('文档解压后内容过大。')
                tree=ET.fromstring(archive.read('word/document.xml'))
            return '\n'.join(''.join(p.itertext()) for p in tree.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p'))
        except app.Problem:raise
        except Exception:raise app.Problem('无法读取这个 Word 文档。') from None
    if suffix == '.pdf':
        from pypdf import PdfReader
        try:
            pdf = PdfReader(io.BytesIO(raw))
            if pdf.is_encrypted:
                raise app.Problem('请先解锁加密的 PDF。')
            return '\n\n'.join(f'【第 {i + 1} 页】\n{p.extract_text() or ""}' for i, p in enumerate(pdf.pages))
        except app.Problem:
            raise
        except Exception:
            raise app.Problem('无法读取这个 PDF，请检查文件是否完整。')
    if suffix == '.pptx':
        from pptx import Presentation
        try:
            prs = Presentation(io.BytesIO(raw))
            pages = []
            for i, slide in enumerate(prs.slides):
                texts = []
                for shape in slide.shapes:
                    if shape.has_text_frame:
                        texts.append(shape.text)
                    if shape.has_table:
                        texts.extend(' | '.join(cell.text for cell in row.cells) for row in shape.table.rows)
                pages.append(f'【第 {i + 1} 页】\n' + '\n'.join(texts))
            return '\n\n'.join(pages)
        except Exception:
            raise app.Problem('无法读取这个 PPTX，请检查文件是否完整。')
    raise app.Problem('目前支持 PDF、PPTX、Markdown 和 TXT。')
