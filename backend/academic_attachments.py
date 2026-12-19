"""Identify and atomically publish academic originals."""


def image_mime(raw):
    if raw.startswith(b'\x89PNG\r\n\x1a\n'):return 'image/png'
    if raw.startswith(b'\xff\xd8\xff'):return 'image/jpeg'
    if raw[:6] in (b'GIF87a',b'GIF89a'):return 'image/gif'
    if raw.startswith(b'RIFF') and raw[8:12]==b'WEBP':return 'image/webp'
    return None


def image_filename(name, mime):
    from academic_import import IMAGE_SUFFIXES, Path
    name = name.replace(':', '_')
    suffixes = IMAGE_SUFFIXES[mime]
    if Path(name).suffix.lower() in suffixes:
        return name
    stem = Path(name).stem.strip('.') or 'image'
    return stem[:150 - len(suffixes[0])] + suffixes[0]


def publish_original(target, raw, fail):
    from academic_import import Path, os, tempfile
    if target.is_symlink():
        fail('原件路径无效。', 403)
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        staged = None
        try:
            with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as output:
                staged = Path(output.name)
                output.write(raw)
            try:
                os.link(staged, target)
            except FileExistsError:
                pass
        finally:
            if staged is not None:
                staged.unlink(missing_ok=True)
    if not target.is_file() or target.stat().st_size != len(raw) or target.read_bytes() != raw:
        fail('原件内容冲突，未保存。', 409)


def image_quote(value):
    from academic_import import re, unicodedata
    # Vision transcriptions can differ in spacing or dash glyphs; do not lose a
    # holiday simply because its evidence uses a typographically different dash.
    return re.sub(r'\W+','',unicodedata.normalize('NFKC',value).casefold()) if isinstance(value,str) else ''


class AcademicOriginals:
    """Prepare and retrieve original calendar and assessment attachments."""

    def __init__(self, host):
        self.h = host

    def fail(self, message, status=400):
        raise self.h['Problem'](message, status)

    @property
    def directory(self):
        path = self.h['VAULT'] / '学期参考'
        if path.is_symlink():
            self.fail('学期参考目录无效。', 403)
        return path

    def files(self, values, *, extract=True, max_bytes=None):
        # The public module owns configurable validation and compatibility hooks.
        from academic_import import (DOCUMENT_SUFFIXES, KINDS, MAX_ATTACHMENT_BYTES,
                                     Path, base64, hashlib, image_filename, image_mime)

        maximum = max_bytes or MAX_ATTACHMENT_BYTES
        mb = maximum // (1024 * 1024)
        limit=10 if extract else 15
        if not isinstance(values, list) or len(values)>limit:
            self.fail(f'每次最多处理 {limit} 份文件。')
        prepared = []
        for value in values:
            if not isinstance(value, dict) or value.get('kind') not in KINDS:
                self.fail('请选择校历或课表。')
            name=value.get('filename','');payload=value.get('file','')
            if not isinstance(name,str) or not name or len(name)>150 or Path(name).name!=name or '\\' in name or not isinstance(payload,str):self.fail('附件名称或内容无效。')
            if len(payload) > 4 * ((maximum + 2) // 3):
                self.fail(f'每份文件最多 {mb} MB。', 413)
            try:raw=base64.b64decode(payload,validate=True)
            except (ValueError,TypeError):self.fail('附件读取失败，请重新选择。')
            if not raw or len(raw)>maximum:self.fail(f'请选择 {mb} MB 内的非空文件。',413)
            mime=image_mime(raw)
            suffix=Path(name).suffix.lower()
            if mime:
                # A timetable is spatial data. Preserve pixels instead of flattening OCR lines.
                material={'filename':image_filename(name.strip(), mime),'text':''}
            elif suffix in ('.png','.jpg','.jpeg','.webp','.gif'):
                self.fail('图片格式无法读取，请从微信另存为原图后再试。',422)
            elif not extract:
                if suffix not in DOCUMENT_SUFFIXES:
                    self.fail('原件文件类型无效。')
                material={'filename':name,'text':''}
            else:material=self.h['template_store']().attachment(value)
            reference = {'id': hashlib.sha256(raw).hexdigest(), 'filename': material['filename'].strip(), 'kind': value['kind']}
            if mime:
                reference['mime'] = mime
            prepared.append({'reference': reference, 'raw': raw, 'text': material['text'],'mime':mime})
        if sum(len(row['text']) for row in prepared) > 60000:
            self.fail('文件文字过多，请拆分导入。', 413)
        return prepared

    def file(self, key):
        calendar=self.h.get('calendar_store')
        ref=next((r for r in calendar.Calendar(self.h).document()['references'] if r['id']==key),None) if calendar else None
        if not ref:
            doc=self.h['academic_store']().document()
            ref=next((r for term in doc['terms'] for r in term.get('references',[]) if r['id']==key),None)
        if not ref:
            self.fail('原始材料不存在。', 404)
        path = self.directory / key
        if path.is_symlink():
            self.fail('原件路径无效。', 403)
        if not path.is_file():
            self.fail('原始材料文件不存在。', 404)
        return path, ref['filename']
