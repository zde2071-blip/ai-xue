"""Detect supported local clients. Store selections and routes, never provider credentials."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import re

import ai_services
import agent_stream
import compatible_api
import local_model
import original_inputs


_API_MEMORY = {}  # Protected by the host lock. Mirrors the default API provider when active.
_API_POOL = {}    # {app.CONFIG: {pid: record}} - in-memory only, never written to disk.
_API_ROUTES = {}  # {app.CONFIG: {scope: pid}} - in-memory routes to API providers.
_DEFAULT_API = {} # {app.CONFIG: pid} - in-memory default when default is an API provider.

SCOPES = (
    ('learning', '讲课、追问与笔记'),
    ('evidence', '考纲提取与资料解析'),
    ('practice', '练习出题与复盘'),
    ('translation', '翻译与语境释义'),
)
SCOPE_IDS = {k for k, _ in SCOPES}


def _api_id(record):
    preset = record['preset']
    model = record['model']
    if preset == 'custom':
        tag = hashlib.sha256(f"{record['base_url']}|{model}".encode()).hexdigest()[:8]
        return f'api:custom:{tag}'
    return f'api:{preset}:{model}'


def _api_display(record):
    preset_label = compatible_api.PRESETS.get(record.get('preset'), ('API',))[0]
    model = record.get('model', '')
    return f'{preset_label} · {model}' if model and model.lower() != preset_label.lower() else (preset_label or model or 'API')


def _read_stored(app):
    try:
        stored = app.read_json(app.CONFIG.with_name('agent.json'))
        return stored if isinstance(stored, dict) else {}
    except (OSError, ValueError, AttributeError):
        return {}


def _sync_api_mirror(app):
    pool = _API_POOL.get(app.CONFIG) or {}
    default_api = _DEFAULT_API.get(app.CONFIG)
    if default_api and default_api in pool:
        _API_MEMORY[app.CONFIG] = pool[default_api]
    elif pool:
        first_id = next(iter(pool))
        _API_MEMORY[app.CONFIG] = pool[first_id]
    else:
        _API_MEMORY.pop(app.CONFIG, None)


def _snapshot_config(app, *, cloud_only=False):
    """Build the live multi-provider view under lock. Never includes API keys."""
    stored = _read_stored(app)
    pool = dict(_API_POOL.get(app.CONFIG) or {})
    # Support tests that directly clear or mutate _API_MEMORY.
    if app.CONFIG not in _API_MEMORY:
        pool.clear()
        _API_POOL.pop(app.CONFIG, None)
        _DEFAULT_API.pop(app.CONFIG, None)
        _API_ROUTES.pop(app.CONFIG, None)
    elif not pool and isinstance(_API_MEMORY.get(app.CONFIG), dict):
        rec = _API_MEMORY[app.CONFIG]
        pid = _api_id(rec)
        pool[pid] = rec

    raw_agent = stored.get('agent')
    if not isinstance(raw_agent, str) or raw_agent not in ai_services.AGENTS:
        raw_agent = None
    if cloud_only and raw_agent == 'ollama':
        raw_agent = None

    raw_providers = stored.get('providers')
    cli_ids = []
    if isinstance(raw_providers, list):
        for item in raw_providers:
            if isinstance(item, str) and item in ai_services.AGENTS and item not in cli_ids:
                if cloud_only and item == 'ollama':
                    continue
                cli_ids.append(item)
    if raw_agent and raw_agent not in cli_ids:
        cli_ids.insert(0, raw_agent)

    configured = []
    cli_extra = {}
    for cid in cli_ids:
        extra = {}
        if cid == 'ollama':
            model = stored.get('local_model')
            if not local_model.valid_name(model):
                continue
            extra = {'local_model': model, 'vision': stored.get('vision') is True}
            cli_extra[cid] = extra
        if not ai_services.executable(cid):
            continue
        configured.append({
            'id': cid,
            'kind': 'cli',
            'agent': cid,
            'name': ai_services.AGENTS[cid],
            'model': extra.get('local_model') or ai_services.AGENTS[cid],
            'has_key': False,
        })

    for pid, rec in pool.items():
        configured.append({
            'id': pid,
            'kind': 'api',
            'agent': 'api',
            'preset': rec['preset'],
            'name': compatible_api.PRESETS.get(rec['preset'], ('自定义',))[0],
            'model': rec['model'],
            'label': _api_display(rec),
            'has_key': True,
        })

    valid_ids = {row['id'] for row in configured}
    default_api = _DEFAULT_API.get(app.CONFIG)
    if default_api and default_api in valid_ids:
        default_id = default_api
    elif raw_agent and raw_agent in valid_ids:
        default_id = raw_agent
    elif configured:
        default_id = configured[0]['id']
    else:
        default_id = None

    for row in configured:
        row['is_default'] = (row['id'] == default_id)

    stored_routes = stored.get('routes') if isinstance(stored.get('routes'), dict) else {}
    mem_routes = _API_ROUTES.get(app.CONFIG) or {}
    routes = {}
    for scope_id, _ in SCOPES:
        chosen = mem_routes.get(scope_id) or stored_routes.get(scope_id) or ''
        routes[scope_id] = chosen if chosen in valid_ids else ''

    return configured, default_id, routes, pool, cli_extra


def active_ai(app, scope='learning', *, cloud_only=False):
    with app.LOCK:
        configured, default_id, routes, pool, cli_extra = _snapshot_config(app, cloud_only=cloud_only)
        target_id = routes.get(scope) or default_id
        target = next((row for row in configured if row['id'] == target_id), None)
        base_meta = {
            'configured': configured,
            'default_id': default_id,
            'routes': routes,
            'scopes': [{'id': k, 'label': v} for k, v in SCOPES],
        }
        if not target:
            return {
                'agent': None, 'model': '', 'connected': False,
                'translation_connected': False, 'has_key': False, **base_meta,
            }
        trans_id = routes.get('translation') or default_id
        trans_ok = any(row['id'] == trans_id for row in configured)
        if target['kind'] == 'api':
            return {
                'id': target['id'], 'agent': 'api', 'model': target['model'],
                'preset': target['preset'], 'connected': True,
                'translation_connected': trans_ok, 'has_key': True, **base_meta,
            }
        extra = cli_extra.get(target['agent'], {})
        return {
            'id': target['id'], 'agent': target['agent'],
            'model': extra.get('local_model') or ai_services.AGENTS.get(target['agent'], ''),
            'connected': True, 'translation_connected': trans_ok, 'has_key': False,
            **extra, **base_meta,
        }


def detect(agent):
    installed = bool(ai_services.executable(agent))
    row = {'id': agent, 'name': ai_services.AGENTS[agent], 'installed': installed, 'logged_in': False}
    if installed and agent == 'ollama':
        try:
            row['models'] = local_model.models()
            row['running'] = True
            row['logged_in'] = bool(row['models'])
        except ai_services.AIServiceError:
            row.update(models=[], running=False)
    elif installed and agent in ('codex', 'claude'):
        row['logged_in'] = ai_services.logged_in(agent)
    return row


def ai_state(app, cloud_only=False):
    # No prompts or credentials during discovery. Probe slow CLIs outside the vault lock.
    candidates = [agent for agent in ai_services.AGENTS if not cloud_only or agent != 'ollama']
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = list(pool.map(detect, candidates))
    cfg = app.active_ai(cloud_only=cloud_only)
    configured_cli = {item['agent'] for item in cfg.get('configured', []) if item.get('kind') == 'cli'}
    for row in rows:
        if row['id'] == cfg['agent'] or row['id'] in configured_cli:
            if row['id'] in ai_services.VERIFY_ON_CONNECT:
                row['verified'] = row['installed']
            elif row['id'] == 'ollama' and cfg.get('local_model') not in row.get('models', []):
                row['logged_in'] = False
    return {**cfg, 'agents': rows}


def api_record(app, data):
    preset = data.get('preset')
    allowed_keys = {'agent', 'preset', 'base_url', 'model', 'api_key', 'add_only'}
    required_keys = {'agent', 'preset', 'base_url', 'model', 'api_key'}
    if (not required_keys.issubset(data) or set(data) - allowed_keys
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
    return {'agent': 'api', 'preset': preset, 'base_url': base_url, 'model': model, 'api_key': key}


def _write_cli_state(app, selection, cli_default, cli_providers, cli_routes, ollama_extra=None):
    """Persist CLI selection/providers/routes to agent.json without ever writing API secrets."""
    payload = {'agent': cli_default}
    if cli_default == 'ollama' and ollama_extra:
        payload.update(ollama_extra)
    if len(cli_providers) > 1 or (cli_providers and cli_providers != [cli_default]):
        payload['providers'] = cli_providers
    clean_routes = {k: v for k, v in cli_routes.items() if k in SCOPE_IDS and v in cli_providers}
    if clean_routes:
        payload['routes'] = clean_routes
    app.write_json(selection, payload)


def ai_route(app, path, data):
    if path not in ('/api/ai/connect', '/api/ai/select', '/api/ai/disconnect', '/api/ai/default', '/api/ai/routes'):
        raise app.Problem('请在个人设置中连接 AI 服务。', 410)
    with app.LOCK:
        revision = app.AI_REVISION
    selection = app.CONFIG.with_name('agent.json')

    if path == '/api/ai/default':
        pid = data.get('id')
        if not isinstance(pid, str) or not pid:
            raise app.Problem('请选择要设为默认的 AI 服务。')
        with app.LOCK:
            if revision != app.AI_REVISION:
                raise app.Problem('AI 设置已更改，请重新操作。', 409)
            configured, _, routes, pool, cli_extra = _snapshot_config(app)
            target = next((r for r in configured if r['id'] == pid), None)
            if not target:
                raise app.Problem('未找到该已连接的 AI 服务。', 404)
            cli_providers = [r['agent'] for r in configured if r['kind'] == 'cli']
            cli_routes = {k: v for k, v in routes.items() if v in cli_providers}
            if target['kind'] == 'api':
                _DEFAULT_API[app.CONFIG] = pid
                _sync_api_mirror(app)
            else:
                _DEFAULT_API.pop(app.CONFIG, None)
                _write_cli_state(app, selection, target['agent'], cli_providers, cli_routes, cli_extra.get('ollama'))
            app.AI_REVISION += 1
        return app.ai_state(cloud_only=target['agent'] != 'ollama')

    if path == '/api/ai/routes':
        incoming = data.get('routes')
        if not isinstance(incoming, dict) or set(incoming) - SCOPE_IDS:
            raise app.Problem('功能分配参数无效。')
        with app.LOCK:
            if revision != app.AI_REVISION:
                raise app.Problem('AI 设置已更改，请重新操作。', 409)
            configured, default_id, current_routes, pool, cli_extra = _snapshot_config(app)
            valid_ids = {r['id'] for r in configured}
            merged = dict(current_routes)
            for scope_id, pid in incoming.items():
                if pid in ('', None):
                    merged[scope_id] = ''
                elif isinstance(pid, str) and pid in valid_ids:
                    merged[scope_id] = pid
                else:
                    raise app.Problem('所选 AI 服务不可用。', 404)
            cli_providers = [r['agent'] for r in configured if r['kind'] == 'cli']
            api_routes = {k: v for k, v in merged.items() if v in pool}
            cli_routes = {k: v for k, v in merged.items() if v in cli_providers}
            if api_routes:
                _API_ROUTES[app.CONFIG] = api_routes
            else:
                _API_ROUTES.pop(app.CONFIG, None)
            stored = _read_stored(app)
            cli_default = stored.get('agent') if stored.get('agent') in cli_providers else (cli_providers[0] if cli_providers else None)
            if cli_providers or selection.exists():
                _write_cli_state(app, selection, cli_default, cli_providers, cli_routes, cli_extra.get('ollama'))
            app.AI_REVISION += 1
        return app.ai_state(cloud_only=True)

    if path == '/api/ai/disconnect':
        target_id = data.get('id') if isinstance(data, dict) else None
        with app.LOCK:
            if revision != app.AI_REVISION:
                raise app.Problem('AI 设置已更改，请重新操作。', 409)
            if not target_id:
                # Disconnect all (legacy behavior)
                _API_POOL.pop(app.CONFIG, None)
                _API_MEMORY.pop(app.CONFIG, None)
                _DEFAULT_API.pop(app.CONFIG, None)
                _API_ROUTES.pop(app.CONFIG, None)
                if selection.exists():
                    app.write_json(selection, {'agent': None})
                app.AI_REVISION += 1
                return app.ai_state(cloud_only=True)
            configured, default_id, routes, pool, cli_extra = _snapshot_config(app)
            if target_id in pool:
                pool.pop(target_id, None)
                if pool:
                    _API_POOL[app.CONFIG] = pool
                else:
                    _API_POOL.pop(app.CONFIG, None)
                if _DEFAULT_API.get(app.CONFIG) == target_id:
                    _DEFAULT_API.pop(app.CONFIG, None)
                    if pool and not any(r['kind'] == 'cli' for r in configured):
                        _DEFAULT_API[app.CONFIG] = next(iter(pool))
                mem_routes = _API_ROUTES.get(app.CONFIG) or {}
                mem_routes = {k: v for k, v in mem_routes.items() if v != target_id}
                if mem_routes:
                    _API_ROUTES[app.CONFIG] = mem_routes
                else:
                    _API_ROUTES.pop(app.CONFIG, None)
                _sync_api_mirror(app)
            else:
                cli_providers = [r['agent'] for r in configured if r['kind'] == 'cli' and r['id'] != target_id]
                cli_routes = {k: v for k, v in routes.items() if v in cli_providers}
                stored = _read_stored(app)
                cli_default = stored.get('agent') if stored.get('agent') in cli_providers else (cli_providers[0] if cli_providers else None)
                if cli_providers or selection.exists():
                    _write_cli_state(app, selection, cli_default, cli_providers, cli_routes, cli_extra.get('ollama'))
                if not cli_providers and pool and not _DEFAULT_API.get(app.CONFIG):
                    _DEFAULT_API[app.CONFIG] = next(iter(pool))
                    _sync_api_mirror(app)
            app.AI_REVISION += 1
        return app.ai_state(cloud_only=True)

    # /api/ai/select or /api/ai/connect
    add_only = data.get('add_only') is True
    record = {'agent': None}
    agent = data.get('agent')
    base_fields = {'agent', 'local_model'} if agent == 'ollama' else {'agent'}
    allowed_fields = base_fields | {'add_only'}
    if agent == 'api' and path.endswith('/connect'):
        record = api_record(app, data)
    elif (not isinstance(agent, str) or agent not in ai_services.AGENTS
          or not base_fields.issubset(data) or set(data) - allowed_fields):
        raise app.Problem('请选择 AI 服务。')
    else:
        record['agent'] = agent
    try:
        if agent == 'ollama':
            if not ai_services.executable(agent):
                raise app.Problem('请先安装并打开 Ollama。')
            vision = local_model.capabilities(data['local_model'])
            record.update(local_model=data['local_model'], vision=vision)
        elif path.endswith('/select'):
            if agent in ai_services.VERIFY_ON_CONNECT:
                raise app.Problem('请先验证所选 CLI。')
            if not ai_services.logged_in(agent):
                raise app.Problem('未检测到登录状态，请先在终端完成登录，再重新检测。', 409)
        if path.endswith('/connect'):
            reply = ai_services.chat_messages(record, [{'role': 'user', 'content': 'Reply only OK'}],
                                              max_tokens=128 if agent != 'api' else 512)
            if agent != 'api' and reply.strip().upper().rstrip('.。') != 'OK':
                raise app.Problem('未通过连接测试，请检查所选模型和登录状态。', 502)
    except ai_services.AIServiceError as exc:
        raise app.Problem(str(exc), 502) from None

    with app.LOCK:
        if revision != app.AI_REVISION:
            raise app.Problem('AI 设置已更改，请重新操作。', 409)
        configured, current_default, routes, pool, cli_extra = _snapshot_config(app)
        if record['agent'] == 'api':
            pid = _api_id(record)
            pool[pid] = record
            _API_POOL[app.CONFIG] = pool
            if not add_only or not current_default:
                _DEFAULT_API[app.CONFIG] = pid
            _sync_api_mirror(app)
        else:
            cli_providers = [r['agent'] for r in configured if r['kind'] == 'cli']
            if record['agent'] not in cli_providers:
                cli_providers.append(record['agent'])
            cli_routes = {k: v for k, v in routes.items() if v in cli_providers}
            ollama_extra = ({'local_model': record['local_model'], 'vision': record['vision']}
                            if record['agent'] == 'ollama' else cli_extra.get('ollama'))
            if not add_only or not current_default:
                _DEFAULT_API.pop(app.CONFIG, None)
                cli_default = record['agent']
            else:
                stored = _read_stored(app)
                cli_default = stored.get('agent') if stored.get('agent') in cli_providers else cli_providers[0]
            _write_cli_state(app, selection, cli_default, cli_providers, cli_routes, ollama_extra)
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
            pool = _API_POOL.get(app.CONFIG) or {}
            rec = pool.get(cfg.get('id')) or _API_MEMORY.get(app.CONFIG)
            if not rec:
                cfg = {'connected': False}
            else:
                cfg = rec.copy()
                cfg['connected'] = True
    if not cfg['connected']:
        raise app.Problem('请先在个人设置的 AI 服务中连接本机 Agent。', 409)
    if originals is not None:
        messages = original_inputs.attach(cfg, messages, originals, app.Problem)
    try:
        if not json_mode and agent_stream.current():
            result = agent_stream.answer(cfg, messages)
        else:
            result = ai_services.chat_messages(cfg, messages, json_mode=json_mode, max_tokens=max_tokens)
    except ai_services.AIServiceError as exc:
        raise app.Problem(str(exc), 502) from None
    if json_mode:
        result = app.parse_json(result)
        if cfg.get('agent') == 'api' and contains_key(result, cfg['api_key']):
            raise app.Problem('API 回答包含凭证，已丢弃本次回答。', 502)
    return result
