"""Detect supported local clients. Store a selection, never provider credentials."""
from concurrent.futures import ThreadPoolExecutor
import re

import ai_services
import agent_stream
import compatible_api
import local_model
import original_inputs


_API_MEMORY = {}  # Protected by the host lock. Never part of a public configuration.

def active_ai(app, scope='learning', *, cloud_only=False):
    with app.LOCK:
        memory = _API_MEMORY.get(app.CONFIG)
        if memory:
            return {'agent':'api', 'model':memory['model'], 'preset':memory['preset'],
                    'connected':True, 'translation_connected':True, 'has_key':True}
        try:
            stored = app.read_json(app.CONFIG.with_name('agent.json'))
            agent = stored.get('agent')
        except (OSError, ValueError, AttributeError):
            agent = None
        if not isinstance(agent,str) or agent not in ai_services.AGENTS:
            agent = None
        if cloud_only and agent == 'ollama':
            agent = None
        extra = {}
        if agent == 'ollama':
            model = stored.get('local_model')
            if local_model.valid_name(model):
                extra = {'local_model':model, 'vision':stored.get('vision') is True}
            else:
                agent = None
        connected = bool(agent and ai_services.executable(agent))
        return {'agent':agent, 'model':extra.get('local_model') or ai_services.AGENTS.get(agent,''),
                'connected':connected, 'translation_connected':connected, 'has_key':False, **extra}


def detect(agent):
    installed = bool(ai_services.executable(agent))
    row = {'id':agent,'name':ai_services.AGENTS[agent], 'installed':installed,'logged_in':False}
    if installed and agent=='ollama':
        try:
            row['models'] = local_model.models()
            row['running'] = True
            row['logged_in'] = bool(row['models'])
        except ai_services.AIServiceError:
            row.update(models=[],running=False)
    elif installed and agent in ('codex','claude'):
        row['logged_in'] = ai_services.logged_in(agent)
    return row


def ai_state(app, cloud_only=False):
    # No prompts or credentials during discovery. Probe slow CLIs outside the vault lock.
    candidates = [agent for agent in ai_services.AGENTS if not cloud_only or agent != 'ollama']
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = list(pool.map(detect, candidates))
    cfg = app.active_ai(cloud_only=cloud_only)
    for row in rows:
        if row['id']==cfg['agent']:
            if row['id'] in ai_services.VERIFY_ON_CONNECT:
                row['verified'] = row['installed']
            elif row['id']=='ollama' and cfg.get('local_model') not in row.get('models',[]):
                row['logged_in']=False
    return {**cfg, 'agents':rows}


def api_record(app, data):
    preset = data.get('preset')
    if (set(data) != {'agent','preset','base_url','model','api_key'}
            or not isinstance(preset, str) or preset not in compatible_api.PRESETS):
        raise app.Problem('请选择有效的 API 服务。')
    key, model = data['api_key'], data['model']
    if not isinstance(key, str) or not re.fullmatch(r'[!-~]{1,2048}', key.strip()):
        raise app.Problem('请输入有效的 API Key。')
    key = key.strip()
    if not isinstance(model, str) or not model.strip() or len(model) > 200:
        raise app.Problem('请输入模型名称。')
    model = model.strip()
    try:
        base_url = compatible_api.base_url(data['base_url'])
    except ValueError as error:
        raise app.Problem(str(error)) from None
    if preset != 'custom' and base_url != compatible_api.PRESETS[preset][1]:
        raise app.Problem('编辑接口地址时请选择自定义服务。')
    if key in base_url or key in model:
        raise app.Problem('请将 API Key 仅填入 API Key 字段。')
    return {'agent':'api', 'preset':preset, 'base_url':base_url, 'model':model, 'api_key':key}


def ai_route(app, path, data):
    if path not in ('/api/ai/connect','/api/ai/select','/api/ai/disconnect'):
        raise app.Problem('请在个人设置中连接 AI 服务。',410)
    with app.LOCK:
        revision = app.AI_REVISION
    record = {'agent':None}
    if not path.endswith('/disconnect'):
        agent = data.get('agent')
        fields = {'agent','local_model'} if agent=='ollama' else {'agent'}
        if agent == 'api' and path.endswith('/connect'):
            record = api_record(app, data)
        elif not isinstance(agent,str) or agent not in ai_services.AGENTS or set(data) != fields:
            raise app.Problem('请选择 AI 服务。')
        else:
            record['agent'] = agent
        try:
            if agent == 'ollama':
                if not ai_services.executable(agent):
                    raise app.Problem('请先安装并打开 Ollama。')
                vision = local_model.capabilities(data['local_model'])
                record.update(local_model=data['local_model'],vision=vision)
            elif path.endswith('/select'):
                if agent in ai_services.VERIFY_ON_CONNECT:
                    raise app.Problem('请先验证所选 CLI。')
                if not ai_services.logged_in(agent):
                    raise app.Problem('未检测到登录状态，请先在终端完成登录，再重新检测。',409)
            if path.endswith('/connect'):
                reply = ai_services.chat_messages(record,[{'role':'user','content':'Reply only OK'}],
                                                  max_tokens=128 if agent != 'api' else 512)
                if agent != 'api' and reply.strip().upper().rstrip('.。') != 'OK':
                    raise app.Problem('未通过连接测试，请检查所选模型和登录状态。',502)
        except ai_services.AIServiceError as exc:
            raise app.Problem(str(exc),502) from None
    with app.LOCK:
        if revision != app.AI_REVISION:
            raise app.Problem('AI 设置已更改，请重新操作。',409)
        selection = app.CONFIG.with_name('agent.json')
        if record['agent'] == 'api':
            _API_MEMORY[app.CONFIG] = record
        else:
            if record['agent'] or app.CONFIG not in _API_MEMORY or selection.exists():
                app.write_json(selection, record)
            _API_MEMORY.pop(app.CONFIG, None)
        app.AI_REVISION += 1
    return app.ai_state(cloud_only=record['agent'] != 'ollama')


def contains_key(value, key):
    if isinstance(value, dict):
        return any(key in name or contains_key(item, key) for name, item in value.items())
    if isinstance(value, list):
        return any(contains_key(item, key) for item in value)
    return isinstance(value, str) and key in value


def ask(app, messages, json_mode=False, scope='learning', max_tokens=6500, originals=None):
    with app.LOCK:
        cfg = app.active_ai(scope)
        if cfg.get('agent') == 'api':
            cfg = _API_MEMORY[app.CONFIG].copy()
            cfg['connected'] = True
    if not cfg['connected']:
        raise app.Problem('请先在个人设置的 AI 服务中连接本机 Agent。',409)
    if originals is not None:
        messages = original_inputs.attach(cfg,messages,originals,app.Problem)
    try:
        if not json_mode and agent_stream.current():
            result = agent_stream.answer(cfg, messages)
        else:
            result = ai_services.chat_messages(cfg,messages,json_mode=json_mode,max_tokens=max_tokens)
    except ai_services.AIServiceError as exc:
        raise app.Problem(str(exc),502) from None
    if json_mode:
        result = app.parse_json(result)
        if cfg.get('agent') == 'api' and contains_key(result, cfg['api_key']):
            raise app.Problem('API 回答包含凭证，已丢弃本次回答。',502)
    return result
