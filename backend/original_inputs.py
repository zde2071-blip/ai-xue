"""Preserve text and images, render selected document pages without OCR."""
import base64
import copy
from pathlib import Path

MIMES={'.pdf':'application/pdf','.pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif'}
MAX_BYTES=15*1024*1024
SCHOOL_MAX_BYTES=64*1024*1024


def local_limit(item):
    return SCHOOL_MAX_BYTES if item and item.get('school_source') else MAX_BYTES


def check_original(item, raw):
    """A local edit after sync must not silently change the file sent to AI."""
    from hashlib import sha256
    from storage_core import Problem
    stamp = (item.get('school_source') or {}).get('digest')
    if stamp and sha256(raw).hexdigest() != stamp:
        raise Problem('这份学校原件已在外部修改，请核对后重新选择。', 409)



def attach(cfg,messages,originals,fail):
    result=copy.deepcopy(messages)
    parts=[];total=0
    for file in originals:
        name=Path(file['filename']).name;raw=file['raw'];suffix=Path(name).suffix.lower()
        total+=len(raw)
        # Only the internal local-original paths can set this marker. Chat
        # uploads keep their normal single-file and aggregate limits.
        limit = SCHOOL_MAX_BYTES if file.get('school_original') else MAX_BYTES
        if not raw or len(raw)>limit or total>max(limit,30*1024*1024):
            raise fail('原件为空或过大，请缩小关联材料范围后重试。')
        heading='原件：'+name+('；原件页码：'+file['pages'] if file.get('pages') else '')
        if suffix in ('.md','.txt'):
            try:text=raw.decode('utf-8-sig')
            except UnicodeError:raise fail('文字原件需要 UTF-8 编码。') from None
            parts.append({'type':'text','text':heading+'\n'+text});continue
        if suffix in ('.doc', '.ppt'):
            import source_preview
            try:
                raw,_=source_preview.preview_bytes(name,raw)
            except ValueError as error:
                raise fail(str(error)) from None
            name=Path(name).with_suffix('.pdf').name
            suffix='.pdf'
        mime=MIMES.get(suffix)
        if not mime:raise fail('当前尚不支持直传这种原件格式，请使用 PDF、PPTX、DOCX、图片或文字文件。')
        if cfg.get('agent') in ('claude', 'copilot', 'gemini', 'qwen', 'kimi', 'api') or (cfg.get('agent')=='ollama' and not cfg.get('vision')):
            if mime.startswith('image/'):
                raise fail('当前 AI 仅支持文字，请换用支持图片的模型。')
            import re
            import material_extract
            from types import SimpleNamespace
            text = material_extract.extract(SimpleNamespace(Problem=fail), name, raw)
            readable = re.sub(r'【第 \d+ 页】', '', text).strip()
            if not readable:
                raise fail('无法提取原件文字，请切换到支持图片的模型读取扫描页。')
            if len(text)>180000:
                raise fail('原件文字过长，请先缩小关联的页码范围。')
            parts.append({'type':'text','text':heading+'\n[仅提取文字，不含图形和版式，不推断图示。]\n'+text})
            continue
        if mime.startswith('image/'):
            pages=[raw]
        else:
            import source_preview
            import pypdfium2 as pdfium
            try:
                pdf,_=source_preview.preview_bytes(name,raw)
                with source_preview._pdf_lock, pdfium.PdfDocument(pdf) as doc:
                    count=len(doc)
                if not count or count>100:
                    raise fail('请按页关联 1–100 页课件。')
                pages=(source_preview.pdf_page(pdf,i) for i in range(count))
                mime='image/png'
            except ValueError as error:
                raise fail(str(error)) from None
            except pdfium.PdfiumError:
                raise fail('无法打开原件，请检查文件。') from None
        parts.append({'type':'text','text':heading})
        try:
            for page in pages:
                total+=len(page)
                if total>80*1024*1024:
                    raise fail('课件页面过大，请减少关联页数。')
                encoded=base64.b64encode(page).decode()
                parts.append({'type':'image_url','image_url':{'url':f'data:{mime};base64,{encoded}'}})
        except (ValueError, RuntimeError):
            raise fail('无法渲染课件页面，请检查文件。') from None
    if not parts:raise fail('没有可发送的课件原件，请检查关联材料。')
    last=next((row for row in reversed(result) if row['role']=='user'),None)
    if last is None:raise fail('缺少本次学习要求。')
    if isinstance(last['content'],str) and all(part['type']=='text' for part in parts):
        last['content']+='\n\n'+'\n\n'.join(part['text'] for part in parts)
    else:
        last['content']=([{'type':'text','text':last['content']}] if isinstance(last['content'],str) else last['content'])+parts
    return result


def select_pages(name,raw,pages):
    """Only send pages explicitly linked by the user; keep their original numbering."""
    if not pages:return raw
    import io
    wanted=[]
    for span in pages.split(','):
        pair=[int(x.strip()) for x in span.split('-')]
        wanted.extend(range(pair[0],pair[-1]+1))
    wanted=sorted(set(wanted));suffix=Path(name).suffix.lower()
    out=io.BytesIO()
    if suffix=='.pdf':
        from pypdf import PdfReader,PdfWriter
        from pypdf.errors import PyPdfError
        try:
            reader=PdfReader(io.BytesIO(raw));writer=PdfWriter()
            if not wanted or wanted[0]<1 or wanted[-1]>len(reader.pages):raise ValueError('关联页码超出原件范围。')
            for number in wanted:writer.add_page(reader.pages[number-1])
            writer.write(out)
        except (PyPdfError, UnicodeError, RecursionError):
            raise ValueError('无法读取引用页，请检查 PDF 文件。') from None
    elif suffix=='.pptx':
        from pptx import Presentation
        from material_extract import check_office_package
        check_office_package(raw)
        deck=Presentation(io.BytesIO(raw))
        if not wanted or wanted[0]<1 or wanted[-1]>len(deck.slides):raise ValueError('关联页码超出原件范围。')
        for index in reversed(range(len(deck.slides))):
            if index+1 not in wanted:
                slide_id=deck.slides._sldIdLst[index];deck.part.drop_rel(slide_id.rId);deck.slides._sldIdLst.remove(slide_id)
        deck.save(out)
    else:raise ValueError('这种原件不支持按页关联。')
    return out.getvalue()
