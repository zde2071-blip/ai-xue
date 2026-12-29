"""Validate explicit, bounded references. No filename is interpreted as a local path."""
import base64
import io
from pathlib import Path
import re
from zipfile import BadZipFile

from PIL import Image

from material_extract import check_office_package
from original_inputs import MIMES, select_pages, local_limit, check_original
from source_preview import validate_pdf
from storage_core import Problem

MAX = 12 * 1024 * 1024


def page_range(value):
    if not isinstance(value, str) or len(value) > 120:
        raise Problem('请检查课件页码。')
    value = value.strip().replace('，', ',').replace('–', '-').replace('—', '-')
    if value:
        count = 0
        for part in value.split(','):
            m = re.fullmatch(r'\s*([1-9]\d{0,3})(?:\s*-\s*([1-9]\d{0,3}))?\s*', part)
            if not m or (m[2] and int(m[2]) < int(m[1])):
                raise Problem('页码可填写 1-3, 5。')
            count += int(m[2] or m[1]) - int(m[1]) + 1
        if count > 100:
            raise Problem('单次最多引用 100 页。')
    return value


def attachments(raw, *, maximum=MAX, legacy_office=False):
    if not isinstance(raw, list) or len(raw) > 4:
        raise Problem('一次最多附加 4 个文件。')
    size, files = 0, []
    for item in raw:
        if not isinstance(item, dict) or set(item) != {'filename', 'file'}:
            raise Problem('附件格式无效。')
        name, body = item['filename'], item['file']
        if (not isinstance(name, str) or not 1 <= len(name) <= 150 or name != Path(name).name
                or re.search(r'[\\/:\x00-\x1f]', name) or not isinstance(body, str)):
            raise Problem('附件名称不正确。')
        ext = Path(name).suffix.lower()
        legacy = legacy_office and ext in ('.doc', '.ppt')
        if not legacy and ext not in (*MIMES, '.md', '.txt'):
            raise Problem('仅支持 PDF、PPTX、DOCX、图片和 Markdown 或 TXT。')
        if not body or len(body) > ((maximum - size + 2) // 3) * 4:
            raise Problem(f'附件不能为空，合计不能超过 {maximum // (1024 * 1024)} MB。', 413)
        try:
            value = base64.b64decode(body, validate=True)
            size += len(value)
            if size > maximum:
                raise Problem(f'附件合计不能超过 {maximum // (1024 * 1024)} MB。', 413)
            if ext in ('.md', '.txt'):
                text = value.decode('utf-8-sig')
                if '\x00' in text or not text.strip():
                    raise ValueError
            elif ext in ('.pptx', '.docx'):
                from zipfile import ZipFile
                check_office_package(value)
                with ZipFile(io.BytesIO(value)) as pkg:
                    if ('ppt/presentation.xml' if ext == '.pptx' else 'word/document.xml') not in pkg.namelist():
                        raise ValueError
            elif legacy:
                if len(value) < 512 or not value.startswith(bytes.fromhex('d0cf11e0a1b11ae1')):
                    raise ValueError
            elif ext == '.pdf':
                validate_pdf(value)
            else:
                with Image.open(io.BytesIO(value)) as img:
                    if img.width * img.height > 25_000_000 or Image.MIME.get(img.format) != MIMES[ext]:
                        raise ValueError
                    img.verify()
        except (OSError, ValueError, SyntaxError, RuntimeError, BadZipFile, Image.DecompressionBombError):
            raise Problem('附件损坏或扩展名不匹配，请重新选择。') from None
        files.append({'filename': name, 'raw': value})
    return files


def inputs(app, course, data):
    extra = attachments(data.get('attachments', []))
    pages = page_range(data.get('pages', ''))
    if pages:
        # Scope the message to the original currently on screen, not every linked document.
        key = course['origin_material_id'] if course.get('source_ref') else 'source-' + course['id']
        item = app.find_library_item(key)
        name = item['filename']
        if Path(name).suffix.lower() not in ('.pdf', '.pptx'):
            raise Problem('当前文件不支持按页引用，请选择 PDF 或 PPTX。')
        try:
            path = app.library_path(item['relative_path'])
            if path.stat().st_size > local_limit(item):
                raise Problem('原课件过大。')
            raw = path.read_bytes()
            check_original(item, raw)
            selected = select_pages(name, raw, pages)
        except (OSError, ValueError, KeyError, IndexError):
            raise Problem('无法打开引用页，请检查页码和原课件。') from None
        originals = [{'filename': name, 'raw': selected, 'pages': pages}]
    else:
        originals = app.details_store().source_originals(course, data.get('note_id'))
    return originals + extra


def question_text(app, data):
    value = app.clean_text(data.get('question'), 6000)
    if not value:
        raise Problem('请输入你的问题。')
    parts = []
    if pages := page_range(data.get('pages', '')):
        parts.append('原课件第 ' + pages + ' 页')
    files = data.get('attachments', [])
    if files:
        if not isinstance(files, list) or len(files) > 4 or any(not isinstance(f, dict) for f in files):
            raise Problem('请检查附件。')
        parts.extend(app.clean_text(f.get('filename'), 150) for f in files)
    return value + ('\n\n引用 · ' + '、'.join(parts) if parts else '')
