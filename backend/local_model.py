"""An explicit, loopback-only Ollama connection. No pulls, cloud models or redirects."""
import base64
from http.client import HTTPConnection, HTTPException
import json
import re

from ai_services import AIServiceError, final_answer

_MAX_RESPONSE = 8 << 20


def request(path, data=None, timeout=2):
    connection = HTTPConnection('127.0.0.1', 11434, timeout=timeout)
    body = json.dumps(data, ensure_ascii=False).encode() if data is not None else None
    try:
        connection.request('POST' if body else 'GET', '/api/'+path, body, {'Content-Type':'application/json'})
        response = connection.getresponse()
        if response.status != 200:
            raise AIServiceError('Ollama 无法处理请求，请检查所选模型、上下文长度和本机内存。')
        raw = response.read(_MAX_RESPONSE+1)
        result = json.loads(raw) if len(raw) <= _MAX_RESPONSE else None
        if not isinstance(result, dict) or result.get('error'):
            raise AIServiceError('Ollama 未返回有效答复，请尝试更小的材料范围。')
        return result
    except (OSError, HTTPException, ValueError, RecursionError):
        raise AIServiceError('无法连接本机 Ollama，请打开 Ollama 后重新检测。') from None
    finally:
        connection.close()


def valid_name(value):
    return (isinstance(value, str) and bool(re.fullmatch(r'[\w][\w./:-]{0,159}', value, re.ASCII))
            and '..' not in value and not re.search(r'(?:^|[-:/])cloud(?:$|[.:/-])', value.lower()))


def local(row):
    return (isinstance(row, dict) and not row.get('remote_host') and not row.get('remote_model')
            and not row.get('remote') and not row.get('cloud'))


def models():
    rows = request('tags', timeout=1).get('models')
    if not isinstance(rows, list):
        return []
    names = [r.get('name') or r.get('model') for r in rows if local(r)]
    return sorted({name for name in names if valid_name(name)})[:200]


def capabilities(name):
    if not valid_name(name) or name not in models():
        raise AIServiceError('请选择本机已有的 Ollama 模型。')
    model = request('show', {'model':name}, timeout=6)
    caps = model.get('capabilities', ['completion'])
    if not local(model) or not isinstance(caps, list) or 'completion' not in caps:
        raise AIServiceError('请选择支持对话的本地模型。')
    return 'vision' in caps


def answer(name, messages, max_tokens, json_mode):
    vision = capabilities(name)
    history = []
    for msg in messages:
        payload = msg['content']
        parts = [{'type':'text','text':payload}] if isinstance(payload,str) else payload
        text, images = [], []
        for part in parts:
            if part['type']=='text':
                text.append(part['text'])
            elif part['type']=='image_url':
                if not vision:
                    raise AIServiceError('此 Ollama 模型仅支持文字，请换用支持图像的模型。')
                header, _, data = part['image_url']['url'].partition(',')
                if not re.fullmatch('data:image/(png|jpeg|gif|webp);base64',header):
                    raise AIServiceError('请上传本机图片。')
                try:
                    base64.b64decode(data, validate=True)
                except ValueError:
                    raise AIServiceError('无法解码图片。') from None
                images.append(data)
            else:
                raise AIServiceError('无法处理这种附件。')
        row = {'role':msg['role'], 'content':'\n'.join(text)}
        if images:
            row['images'] = images
        history.append(row)
    data = {'model':name, 'messages':history, 'stream':False, 'think':False,
            'options':{'num_predict':max_tokens}, 'keep_alive':'2m'}
    if json_mode:
        data['format'] = 'json'
    result = request('chat', data, timeout=180)
    message = result.get('message')
    if not isinstance(message,dict) or message.get('tool_calls') or result.get('done_reason')=='length':
        raise AIServiceError('本机模型未完成回答，请缩小输入内容或切换模型。')
    return final_answer(message.get('content'), json_mode)
