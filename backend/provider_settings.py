"""Detect supported local clients. Store a selection, never provider credentials."""
from concurrent.futures import ThreadPoolExecutor

import ai_services
import agent_stream
import local_model
import original_inputs


def active_ai(app, scope='learning', *, cloud_only=False):
    with app.LOCK:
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
                'connected':connected, 'translation_connected':connected, **extra}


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
            if row['id']=='copilot':
                row['verified'] = row['installed']
            elif row['id']=='ollama' and cfg.get('local_model') not in row.get('models',[]):
                row['logged_in']=False
    return {**cfg, 'agents':rows}


def ai_route(app, path, data):
    if path not in ('/api/ai/connect','/api/ai/select','/api/ai/disconnect'):
        raise app.Problem('请在个人设置中连接本机 Agent。',410)
    with app.LOCK:
        revision = app.AI_REVISION
    record = {'agent':None}
    if not path.endswith('/disconnect'):
        agent = data.get('agent')
        fields = {'agent','local_model'} if agent=='ollama' else {'agent'}
        if not isinstance(agent,str) or agent not in ai_services.AGENTS or set(data) != fields:
            raise app.Problem('请选择本机 AI 服务。')
        record['agent'] = agent
        try:
            if agent == 'ollama':
                if not ai_services.executable(agent):
                    raise app.Problem('请先安装并打开 Ollama。')
                vision = local_model.capabilities(data['local_model'])
                record.update(local_model=data['local_model'],vision=vision)
            elif path.endswith('/select'):
                if agent=='copilot':
                    raise app.Problem('请先验证 Copilot CLI。')
                if not ai_services.logged_in(agent):
                    raise app.Problem('未检测到登录状态，请先在终端完成登录，再重新检测。',409)
            if path.endswith('/connect'):
                reply = ai_services.chat_messages(record,[{'role':'user','content':'Reply only OK'}])
                if reply.strip().upper().rstrip('.。') != 'OK':
                    raise app.Problem('未通过连接测试，请检查所选模型和登录状态。',502)
        except ai_services.AIServiceError as exc:
            raise app.Problem(str(exc),502) from None
    with app.LOCK:
        if revision != app.AI_REVISION:
            raise app.Problem('AI 设置已更改，请重新操作。',409)
        app.write_json(app.CONFIG.with_name('agent.json'), record)
        app.AI_REVISION += 1
    return app.ai_state(cloud_only=record['agent'] != 'ollama')


def ask(app, messages, json_mode=False, scope='learning', max_tokens=6500, originals=None):
    cfg = app.active_ai(scope)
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
    return app.parse_json(result) if json_mode else result
