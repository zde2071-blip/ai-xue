"""Only persist a verified agent name, never import old provider credentials."""
import ai_services
import original_inputs


def active_ai(app, scope='learning'):
    with app.LOCK:
        try:
            agent = app.read_json(app.CONFIG.with_name('agent.json')).get('agent')
        except (OSError, ValueError, AttributeError):
            agent = None
        if not isinstance(agent,str) or agent not in ai_services.AGENTS:
            agent = None
        connected = bool(agent and ai_services.executable(agent))
        return {'agent':agent, 'model':ai_services.AGENTS.get(agent,''),
                'connected':connected, 'translation_connected':connected}


def ai_state(app):
    return {**app.active_ai(), 'agents':[
        {'id':key,'name':name,'installed':bool(ai_services.executable(key))}
        for key,name in ai_services.AGENTS.items()]}


def ai_route(app, path, data):
    if path not in ('/api/ai/connect','/api/ai/disconnect'):
        raise app.Problem('请在个人设置中连接本机 Agent。',410)
    with app.LOCK:
        revision = app.AI_REVISION
    agent = None
    if path.endswith('/connect'):
        agent = data.get('agent')
        if not isinstance(agent,str) or agent not in ai_services.AGENTS or set(data) != {'agent'}:
            raise app.Problem('请选择本机 Agent。')
        try:
            reply = ai_services.chat_messages({'agent':agent},[{'role':'user','content':'Reply only OK'}])
        except ai_services.AIServiceError as exc:
            raise app.Problem(str(exc),502) from None
        if reply.strip().upper().rstrip('.。') != 'OK':
            raise app.Problem('Agent 未通过连接测试，请检查登录状态。',502)
    with app.LOCK:
        if revision != app.AI_REVISION:
            raise app.Problem('AI 设置已更改，请重新操作。',409)
        app.write_json(app.CONFIG.with_name('agent.json'), {'agent':agent})
        app.AI_REVISION += 1
        return app.ai_state()


def ask(app, messages, json_mode=False, scope='learning', max_tokens=6500, originals=None):
    cfg = app.active_ai(scope)
    if not cfg['connected']:
        raise app.Problem('请先在个人设置的 AI 服务中连接本机 Agent。',409)
    if originals is not None:
        messages = original_inputs.attach(cfg,messages,originals,app.Problem)
    try:
        result = ai_services.chat_messages(cfg,messages,json_mode=json_mode,max_tokens=max_tokens)
    except ai_services.AIServiceError as exc:
        raise app.Problem(str(exc),502) from None
    return app.parse_json(result) if json_mode else result
