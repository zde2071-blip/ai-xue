"""Shared file and input helpers."""
import hashlib
import json
import os
import re
import uuid
from datetime import datetime


class Problem(Exception):
    def __init__(self, message, status=400):
        self.status = status
        super().__init__(message)


def now():
    return datetime.now().astimezone().isoformat(timespec='seconds')


def uid():
    return uuid.uuid4().hex[:16]


def write_json(path, value, *, writer=None):
    if writer is None:
        writer = write_text
    writer(path, json.dumps(value, ensure_ascii=False, indent=2))


def write_text(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + '.' + uid() + '.tmp')
    try:
        with tmp.open('w', encoding='utf-8') as stream:
            stream.write(value)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def valid_id(value):
    if not isinstance(value, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', value):
        raise Problem('无效的文件标识。')
    return value


def clean_text(value, limit=5000):
    return str(value or '').strip()[:limit]


def parse_json(text):
    fenced = re.search(r'```(?:json)?\s*(\{[\s\S]*?\})\s*```', text, re.I)
    if fenced:
        try:
            return json.loads(fenced.group(1))
        except ValueError:
            pass
    decoder = json.JSONDecoder()
    for match in re.finditer(r'\{', text):
        try:
            obj, _ = decoder.raw_decode(text, match.start())
            if isinstance(obj, dict):
                return obj
        except ValueError:
            continue
    match = re.search(r'\{[\s\S]*\}', text)
    if not match:
        raise Problem('AI 没有返回有效的结构化内容，请重试。', 502)
    try:
        return json.loads(match.group())
    except ValueError:
        raise Problem('AI 返回的结构暂时无法读取，请重试。', 502)
