"""Read one selection of a versioned, local original. The underlying paper stays untouched."""
import ctypes
import hashlib
import io
from pathlib import Path

from exam_practice import paper_box
from storage_core import Problem

SCALE = 10000


def original(rounds, paper, question):
    key = question.get('source_material_id') or (paper.get('sheet') and paper.get('material_id'))
    if not key:
        raise Problem('这道题没有关联原卷。')
    path, name = rounds.prep.file(key)
    try:
        content = rounds.h['vault_path'](path).read_bytes()
    except OSError:
        raise Problem('原卷已被移动，请重新打开。', 409) from None
    if hashlib.sha256(content).hexdigest() != key:
        raise Problem('原卷已被外部修改，未读取新内容。', 409)
    return name, content


def pdf_text(body, number, box):
    """The viewer scales the entire page. Ask PDFium to undo rotation and cropping."""
    import pypdfium2 as pdfium
    import source_preview
    try:
        with source_preview._pdf_lock, pdfium.PdfDocument(body) as doc:
            if not 1 <= number <= len(doc):
                raise Problem('无此页，请重新框选原卷。')
            page = doc[number-1]
            try:
                points = []
                for x, y in (box[:2],box[2:]):
                    px,py = ctypes.c_double(),ctypes.c_double()
                    if not pdfium.raw.FPDF_DeviceToPage(page,0,0,SCALE,SCALE,0,x,y,ctypes.byref(px),ctypes.byref(py)):
                        raise Problem('无法定位原卷选区。')
                    points.append((px.value, py.value))
                (left,right),(low,high) = [sorted(axis) for axis in zip(*points)]
                textpage = page.get_textpage()
                try:
                    return textpage.get_text_bounded(left, low, right, high).strip()
                finally:
                    textpage.close()
            finally:
                page.close()
    except (ValueError, pdfium.PdfiumError):
        raise Problem('无法读取这份 PDF，请检查原卷。') from None


def crop(body, box):
    from PIL import Image
    try:
        with Image.open(io.BytesIO(body)) as im:
            if im.width*im.height > 32000000:
                raise Problem('原卷图片过大，请缩小图片再试。')
            x1,y1,x2,y2 = (round(x * size / SCALE) for x,size in zip(box, im.size*2))
            if x2-x1 < 3 or y2-y1 < 3:
                raise Problem('框选范围太小，请重新选取。')
            area = im.crop((x1,y1,x2,y2)).convert('RGB')
            area.thumbnail((2000,2000))
            result = io.BytesIO()
            area.save(result, format='PNG')
            return result.getvalue()
    except (ValueError, OSError, Image.DecompressionBombError):
        raise Problem('无法读取原卷选区。') from None


def region(rounds, paper, data, include_image=False, *, question=None):
    import source_preview
    try:
        location = paper_box(data)
    except ValueError as error:
        raise Problem(str(error)) from None
    page,box = location['page'],location['box']
    name,raw = original(rounds, paper, question or {})
    if Path(name).suffix.lower() in ('.png','.jpg','.jpeg','.webp'):
        if page != 1:
            raise Problem('图片原卷只有一页。')
        text,bitmap = '',raw
    else:
        try:
            body,mime = source_preview.preview_bytes(name,raw)
            if mime!='application/pdf':
                raise Problem('请在原卷中选中文字。')
            text = pdf_text(body,page,box)
            bitmap = source_preview.pdf_page(body,page-1) if include_image else None
        except (ValueError, RuntimeError):
            raise Problem('暂时无法读取这一页原卷。') from None
    return text, crop(bitmap,box) if include_image else None


def selection(rounds, data):
    from practice_tools import live_question
    from paper_store import paper_for
    with rounds.h['LOCK']:
        _, _, item = rounds.load(data.get('exam_id'))
        draft, question = live_question(item, data)
        paper = paper_for(item,draft)
    text,_ = region(rounds,paper,data,question=question)
    return {'quote': text[:3000]}


def page_attachment(rounds,attempt,page,*,question=None):
    if type(page) is not int or not 1 <= page <= 10000:
        raise Problem('请确认需要附上的原卷页码。')
    source,raw = original(rounds,attempt,question or {})
    suffix = Path(source).suffix.lower()
    if suffix in ('.png','.jpg','.jpeg','.webp','.md','.txt'):
        if page != 1:
            raise Problem('这份原卷只有一页。')
        return {'filename':'原卷'+suffix,'raw':raw}
    import source_preview
    from original_inputs import select_pages
    try:
        body,mime = source_preview.preview_bytes(source,raw)
        if mime=='application/pdf':
            chosen = select_pages('original.pdf',body,str(page))
            return {'filename':f'原卷第{page}页.pdf','raw':chosen,'pages':str(page)}
    except (OSError, ValueError, IndexError, KeyError):
        pass
    raise Problem('无法定位该页，请核对原卷。')
