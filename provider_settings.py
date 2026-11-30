"""Provider profiles, in-memory credentials and revision-guarded verification."""
import ai_services
from urllib.parse import urlparse


def ask(app, messages, json_mode=False, scope='learning', max_tokens=6500, originals=None):
    cfg=app.active_ai(scope)
    if not cfg['key']:
        raise app.Problem('请先在个人设置的 AI 服务中连接模型。',409)
    if originals is not None:
        import original_inputs
        messages=original_inputs.attach(cfg,messages,originals,app.Problem)
    try:result=ai_services.chat_messages(cfg,messages,json_mode=json_mode,max_tokens=max_tokens)
    except ai_services.AIServiceError as e:raise app.Problem(str(e),502) from None
    return app.parse_json(result) if json_mode else result


def check_ai_revision(app, revision):
    if revision != app.AI_REVISION:
        raise app.Problem('AI 设置已更改，请重新操作。', 409)


AI_PROFILE_FIELDS = ('id', 'name', 'provider', 'base', 'models', 'model_names')


def public_profile(app, profile):
    return {field: profile[field] for field in app.AI_PROFILE_FIELDS if field in profile}


def public_ai_document(app, doc):
    result = {field: doc[field] for field in ('base_url', 'model') if field in doc}
    result['services'] = [app.public_profile(profile) for profile in doc['services']]
    defaults = doc.get('defaults', {})
    result['defaults'] = {
        scope: {field: choice[field] for field in ('id', 'model') if field in choice} if choice else None
        for scope, choice in defaults.items() if scope in ('learning', 'translation')
    }
    return result


def same_endpoint(profile, provider, base):
    return profile and profile['provider'] == provider and profile['base'].rstrip('/') == base.rstrip('/')


def ai_document(app):
    try:
        doc = app.read_json(app.CONFIG) if app.CONFIG.exists() else {}
    except (ValueError, OSError):
        doc = {}
    if 'services' not in doc:
        services = []
        if doc.get('base_url') and doc.get('model'):
            provider = ai_services.infer_provider(doc['base_url'])
            services = [{'id':'legacy','name':ai_services.PROVIDERS[provider]['name'], 'provider':provider,
                         'base':doc['base_url'],'models':[doc['model']],'model_names':{}}]
        doc.update({'services':services,'defaults':{'learning':{'id':'legacy','model':doc['model']} if services else None,'translation':None}})
    memory = app.AI_MEMORY.setdefault(str(app.CONFIG.resolve()), {})
    if any(p['id']=='legacy' for p in doc['services']) and 'legacy' not in memory:
        memory['legacy']={'key':app.KEY,'verified':set([app.PROVIDER['model']]) if app.VERIFIED and app.KEY else set()}
    return app.public_ai_document(doc)

def ai_memory(app):
    return app.AI_MEMORY.setdefault(str(app.CONFIG.resolve()), {})

def active_ai(app, scope='learning'):
    with app.LOCK:
        doc = app.ai_document()
        choice = doc['defaults'].get(scope) or doc['defaults'].get('learning')
        if not choice:
            return {'provider':ai_services.infer_provider(app.PROVIDER['base_url']),'base':app.PROVIDER['base_url'],'model':app.PROVIDER['model'],'key':app.KEY,'connected':app.VERIFIED}
        profile = next((p for p in doc['services'] if p['id']==choice['id']),None)
        if not profile:
            raise app.Problem('所选 AI 服务已不存在，请重新设置。')
        memory=app.ai_memory().get(profile['id'],{})
        return {**profile,'model':choice['model'],'key':memory.get('key',''),
                'connected':bool(memory.get('key')) and choice['model'] in memory.get('verified',set())}

def ai_state(app):
    with app.LOCK:
        doc=app.ai_document();memory=app.ai_memory();profiles=[]
        for p in doc['services']:
            secret=memory.get(p['id'],{})
            profiles.append({**app.public_profile(p),'has_key':bool(secret.get('key')),'verified_models':sorted(secret.get('verified',set())),
                             'connected':bool(secret.get('key')) and bool(secret.get('verified'))})
        return {'services':profiles,'defaults':doc['defaults'],'providers':ai_services.PROVIDERS}

def sync_active_ai(app, doc=None):
    with app.LOCK:
        app.AI_REVISION += 1
        if doc is not None:
            doc=app.public_ai_document(doc)
            app.write_json(app.CONFIG,doc)
        cfg=app.active_ai()
        app.KEY=cfg['key'];app.PROVIDER={'base_url':cfg['base'],'model':cfg['model']};app.VERIFIED=cfg['connected']
        if doc is not None:
            doc.update(app.PROVIDER);app.write_json(app.CONFIG,doc)

def ai_draft(app, data,require_model=True):
    doc=app.ai_document();ident=data.get('id') or ''
    old=next((p for p in doc['services'] if p['id']==ident),None)
    if ident and not old:raise app.Problem('AI 服务不存在，请重新打开设置。',404)
    provider=data.get('provider') or (old or {}).get('provider') or 'deepseek'
    if provider not in ai_services.PROVIDERS:raise app.Problem('请选择服务商。')
    base=app.clean_text(data.get('base') or (old or {}).get('base') or ai_services.PROVIDERS[provider]['base'],500).rstrip('/')
    parsed=urlparse(base)
    if parsed.path.endswith(('/chat/completions','/messages','/models')):
        raise app.Problem('请填写 API 基础地址，不包含 /chat/completions、/messages 或 /models。')
    raw_key=data.get('key')
    if raw_key is not None and (not isinstance(raw_key,str) or len(raw_key)>8192):raise app.Problem('API Key 格式无效。')
    same=app.same_endpoint(old,provider,base)
    key=raw_key.strip() if isinstance(raw_key,str) and raw_key.strip() else app.ai_memory().get(ident,{}).get('key','') if same else ''
    cfg={'provider':provider,'base':base,'key':key,'model':app.clean_text(data.get('model'),200)}
    try:ai_services.validate(cfg,model=require_model)
    except ai_services.AIServiceError as e:raise app.Problem(str(e)) from None
    return cfg,old

def ai_route(app, path,data):
    if path=='/api/ai/models':
        with app.LOCK:
            cfg,_=app.ai_draft(data,False)
        try:models=ai_services.list_models(cfg)
        except ai_services.AIServiceError as e:raise app.Problem(str(e),502) from None
        return {'models':list(models),'model_names':models.names}
    if path in ('/api/ai/test','/api/ai/save'):
        with app.LOCK:
            revision = app.AI_REVISION
            cfg,old=app.ai_draft(data)
            models=data.get('models') or [cfg['model']]
            if not isinstance(models,list) or len(models)>100 or any(not isinstance(m,str) or not m.strip() or len(m)>200 for m in models):raise app.Problem('请启用 1 至 100 个有效模型。')
            models=list(dict.fromkeys(m.strip() for m in models))
            if cfg['model'] not in models:raise app.Problem('所选模型未启用。')
            doc=app.ai_document()
            if old:
                for scope,choice in doc['defaults'].items():
                    if choice and choice['id']==old['id'] and choice['model'] not in models:
                        raise app.Problem('请先更换默认模型，再停用它。')
        try:ai_services.chat_messages(cfg,[{'role':'user','content':'Reply only: OK'}],max_tokens=128)
        except ai_services.AIServiceError as e:raise app.Problem(str(e),502) from None
        if path=='/api/ai/test':
            with app.LOCK:
                app.check_ai_revision(revision)
                return {'ok':True,'model':cfg['model']}
        name=app.clean_text(data.get('name') or ai_services.PROVIDERS[cfg['provider']]['name'],60)
        names=data.get('model_names',{})
        if not isinstance(names,dict):raise app.Problem('模型名称格式无效。')
        profile={'id':old['id'] if old else app.uid(),'name':name,'provider':cfg['provider'],'base':cfg['base'],
                 'models':models,'model_names':{m:app.clean_text(names.get(m),200) for m in models if names.get(m)}}
        with app.LOCK:
            app.check_ai_revision(revision)
            doc=app.ai_document()
            if not old and len(doc['services'])>=20:raise app.Problem('最多保存 20 个 AI 服务。')
            previous=app.ai_memory().get(profile['id'],{})
            verified=set(previous.get('verified',set())) if previous.get('key')==cfg['key'] and old and old['base']==cfg['base'] and old['provider']==cfg['provider'] else set()
            verified.add(cfg['model']);verified.intersection_update(models)
            app.ai_memory()[profile['id']]={'key':cfg['key'],'verified':verified}
            doc['services']=[profile if p['id']==profile['id'] else p for p in doc['services']]
            if not old:doc['services'].append(profile)
            if not doc['defaults'].get('learning'):doc['defaults']['learning']={'id':profile['id'],'model':cfg['model']}
            # An edited default connection continues to use the same explicitly selected model.
            app.sync_active_ai(doc)
        return {**app.ai_state(),'saved_id':profile['id']}
    if path=='/api/ai/default':
        scope=data.get('scope')
        if scope not in ('learning','translation'):raise app.Problem('默认模型用途无效。')
        with app.LOCK:
            doc=app.ai_document()
            if scope=='translation' and not data.get('id'):
                doc['defaults'][scope]=None;app.sync_active_ai(doc);return app.ai_state()
            profile=next((p for p in doc['services'] if p['id']==data.get('id')),None)
            if not profile or data.get('model') not in profile['models']:raise app.Problem('请选择已启用的模型。')
            revision = app.AI_REVISION
            cfg={**profile,'key':app.ai_memory().get(profile['id'],{}).get('key',''),'model':data['model']}
        try:ai_services.chat_messages(cfg,[{'role':'user','content':'Reply only: OK'}],max_tokens=128)
        except ai_services.AIServiceError as e:raise app.Problem(str(e),502) from None
        with app.LOCK:
            app.check_ai_revision(revision)
            doc=app.ai_document();app.ai_memory()[profile['id']]['verified'].add(cfg['model'])
            doc['defaults'][scope]={'id':profile['id'],'model':cfg['model']};app.sync_active_ai(doc)
        return app.ai_state()
    if path in ('/api/ai/remove','/api/ai/disconnect'):
        with app.LOCK:
            doc=app.ai_document();ident=data.get('id')
            if not any(p['id']==ident for p in doc['services']):raise app.Problem('AI 服务不存在。',404)
            if path.endswith('/remove'):
                if any(c and c['id']==ident for c in doc['defaults'].values()):raise app.Problem('请先更换使用此服务的默认模型，再移除服务。')
                doc['services']=[p for p in doc['services'] if p['id']!=ident]
                app.ai_memory().pop(ident, None)
            else:
                app.ai_memory()[ident]={'key':'','verified':set()}
            app.sync_active_ai(doc)
        return app.ai_state()
    raise app.Problem('接口不存在。',404)


def save_legacy_settings(app, data):
    base = app.clean_text(data.get('base_url'), 500).rstrip('/')
    parsed = urlparse(base)
    if parsed.scheme not in ('https', 'http') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise app.Problem('请输入有效的 API 根地址，例如 https://api.deepseek.com/v1。')
    if parsed.scheme == 'http' and parsed.hostname not in ('localhost', '127.0.0.1', '::1'):
        raise app.Problem('远程接口请使用 HTTPS；本机模型可以使用 HTTP。')
    model = app.clean_text(data.get('model'), 150)
    if not model:
        raise app.Problem('请输入模型名称。')
    with app.LOCK:
        profiles = app.ai_document()['services']
        if any(p['id'] != 'legacy' for p in profiles):
            raise app.Problem('请从个人设置管理 AI 服务。',409)
        provider = ai_services.infer_provider(base)
        old = profiles[0] if profiles else None
        if data.get('clear_key'):
            app.KEY = ''
        elif data.get('key'):
            app.KEY = app.clean_text(data['key'], 2000)
        elif not app.same_endpoint(old, provider, base) or app.PROVIDER['base_url'].rstrip('/') != base:
            app.KEY = ''
        app.PROVIDER = {'base_url': base, 'model': model}
        app.VERIFIED = False
        app.AI_REVISION += 1
        app.ai_memory().pop('legacy',None)
        app.write_json(app.CONFIG, app.PROVIDER)
        return {**app.PROVIDER, 'connected': app.VERIFIED, 'has_key': bool(app.KEY)}


def verify_legacy_settings(app):
    with app.LOCK:
        revision = app.AI_REVISION
    app.ask([{'role': 'user', 'content': '仅回复：连接成功。'}])
    with app.LOCK:
        app.check_ai_revision(revision)
        app.AI_REVISION += 1
        app.VERIFIED = True
        app.ai_memory().setdefault('legacy',{'key':app.KEY,'verified':set()})['verified'].add(app.PROVIDER['model'])
        return {'ok': True}
