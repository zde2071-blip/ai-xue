"""HTTPS-only transport for OpenAI-compatible chat completions."""
import http.client
import json
import re
import ssl
from urllib.error import HTTPError
from urllib.parse import urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, ProxyHandler, Request, build_opener

from calendar_subscription import _PublicHTTPSConnection


PRESETS = {
    'deepseek': ('DeepSeek', 'https://api.deepseek.com/v1', 'deepseek-chat'),
    'doubao': ('豆包', 'https://ark.cn-beijing.volces.com/api/v3', 'doubao-1-5-pro-32k-250115'),
    'qwen': ('通义千问', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen-plus'),
    'kimi': ('Kimi', 'https://api.moonshot.cn/v1', 'moonshot-v1-8k'),
    'glm': ('智谱 GLM', 'https://open.bigmodel.cn/api/paas/v4', 'glm-4-flash'),
    'custom': ('自定义', '', ''),
}
_LABEL = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
_DOMAIN = re.compile(rf'(?:{_LABEL}\.)+{_LABEL}', re.I | re.ASCII)
_MAX_RESPONSE = 2 * 1024 * 1024


def base_url(value):
    if isinstance(value, str) and len(value) <= 2048 and re.fullmatch(r'[!-~]+', value):
        try:
            url = urlsplit(value)
            host = url.hostname or ''
            if (url.scheme == 'https' and len(host) <= 253 and _DOMAIN.fullmatch(host)
                    and host.rsplit('.', 1)[-1][0].isalpha()
                    and re.fullmatch(r'[a-z0-9.-]+(?::[0-9]+)?', url.netloc, re.I)
                    and not host.endswith(('.local', '.localhost', '.internal', '.home.arpa'))
                    and (url.port is None or url.port > 0) and not any(c in value for c in '\\?#')):
                path = url.path.rstrip('/')
                return urlunsplit(('https', url.netloc.lower(), path, '', ''))
        except ValueError:
            pass
    raise ValueError('接口地址必须是 HTTPS 公网域名，且不能包含凭证、查询参数或片段。')


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class _PublicHTTPS(HTTPSHandler):
    def https_open(self, req):
        # The shared dialer checks every DNS answer and connects to that same
        # numeric address. TLS still verifies the original hostname.
        return self.do_open(_PublicHTTPSConnection, req, context=self._context)


def answer(cfg, messages, max_tokens, json_mode):
    from ai_services import AIServiceError, final_answer

    key = cfg['api_key']
    if json_mode:
        messages = [{'role':'system','content':'只输出要求的合法 JSON，不要代码围栏。'}, *messages]
    body = json.dumps({'model':cfg['model'], 'messages':messages,
                       'max_tokens':max_tokens, 'stream':False}, ensure_ascii=False).encode()
    request = Request(base_url(cfg['base_url']) + '/chat/completions', data=body,
                      headers={'Authorization':'Bearer ' + key, 'Content-Type':'application/json',
                               'Accept':'application/json'}, method='POST')
    # Construct TLS explicitly so SSLKEYLOGFILE cannot enable TLS key logging.
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    try:
        import certifi
        context.load_verify_locations(cafile=certifi.where())
    except Exception:
        context.load_default_certs()
    opener = build_opener(ProxyHandler({}), _NoRedirect(), _PublicHTTPS(context=context))
    try:
        with opener.open(request, timeout=60) as response:
            raw = response.read(_MAX_RESPONSE + 1)
        if len(raw) > _MAX_RESPONSE:
            raise AIServiceError('API 回答过长，请缩小范围后重试。')
        result = json.loads(raw)
        text = final_answer(result['choices'][0]['message']['content'], json_mode)
        if key in text:
            raise AIServiceError('API 回答包含凭证，已丢弃本次回答。')
        return text
    except HTTPError as error:
        error.close()
        if error.code in (401, 403):
            message = 'API 认证失败，请检查 Key 和模型访问权限。'
        elif error.code == 429:
            message = 'API 请求受限，请检查额度或稍后重试。'
        elif 300 <= error.code < 400:
            message = 'API 接口要求重定向，请填写最终 HTTPS 接口地址。'
        else:
            message = 'API 请求失败，请检查接口地址、模型和服务状态。'
        raise AIServiceError(message) from None
    except (OSError, http.client.HTTPException, ValueError, KeyError, IndexError, TypeError, RecursionError):
        raise AIServiceError('无法取得 API 回答，请检查公网 HTTPS 地址、模型和网络。') from None
