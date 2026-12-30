"""Local discovery has no model prompts. Fixtures do not run a user's CLI."""
import io
import json
import socket
from pathlib import Path
import tempfile
from urllib.error import HTTPError
from unittest.mock import patch, Mock
import unittest

import server as app
import agent_stream
import ai_services
import compatible_api
import provider_settings
import local_model
import original_inputs


class LocalChoice(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path=root/'agent.json'
        self.enterContext(patch.object(app,'CONFIG',root/'provider.json'))
        self.enterContext(patch.object(ai_services,'executable',side_effect=lambda k:'/bin/'+k))
        self.login=self.enterContext(patch.object(ai_services,'logged_in',side_effect=lambda k:k=='codex'))
        self.models=self.enterContext(patch.object(local_model,'models',return_value=['math:1b']))

    def test_cloud_discovery_skips_the_local_provider(self):
        self.path.write_text(json.dumps({'agent':'ollama','local_model':'math:1b'}))
        state=app.ai_state(cloud_only=True)
        self.assertEqual({row['id'] for row in state['agents']},{'codex','claude','copilot','gemini','qwen','kimi'})
        self.assertFalse(state['connected'])
        self.assertNotIn('ollama',[call.args[0] for call in ai_services.executable.call_args_list])
        self.models.assert_not_called()

    def test_detect_select_disconnect_without_test_prompts(self):
        with patch.object(ai_services,'chat_messages') as send:
            state=app.ai_state()
            rows={r['id']:r for r in state['agents']}
            self.assertEqual(set(rows),set(ai_services.AGENTS))
            self.assertTrue(rows['codex']['logged_in'])
            self.assertFalse(rows['claude']['logged_in'])
            self.assertFalse(state['connected'])
            self.assertFalse(self.path.exists())
            app.ai_route('/api/ai/select',{'agent':'codex'})
            self.assertEqual(json.loads(self.path.read_text()),{'agent':'codex'})
            for data in [{'agent':'copilot'},{'agent':'claude'},{'agent':'shell'},
                         {'agent':'codex','token':'never stored'}]:
                with self.assertRaises(app.Problem):
                    app.ai_route('/api/ai/select',data)
            self.assertEqual(app.active_ai()['agent'],'codex')
            self.assertFalse(app.ai_route('/api/ai/disconnect',{})['connected'])
            send.assert_not_called()

    def test_cloud_embedding_and_unlisted_models_cannot_be_selected(self):
        for raw in ['../secret','coding:cloud','model:27b-cloud','a/b:cloud-latest','',None,1,{}]:
            self.assertFalse(local_model.valid_name(raw))
        with patch.object(local_model,'request',return_value={'capabilities':['embedding']}), self.assertRaises(app.Problem):
            app.ai_route('/api/ai/select',{'agent':'ollama','local_model':'math:1b'})
        with patch.object(local_model,'request',return_value={'capabilities':['completion','vision']}) as req:
            with self.assertRaises(app.Problem):
                app.ai_route('/api/ai/select',{'agent':'ollama','local_model':'not-here'})
            connected=app.ai_route('/api/ai/select',{'agent':'ollama','local_model':'math:1b'})
            self.assertEqual(connected['model'],'math:1b')
            self.assertEqual(json.loads(self.path.read_text()),{'agent':'ollama','local_model':'math:1b','vision':True})
            self.assertEqual(req.call_count,1)

    def test_chat_json_and_opaque_image_do_not_trigger_tools_or_fallbacks(self):
        def reply(path,data,timeout):
            if path=='show':
                return {'capabilities':['completion','vision']}
            self.assertEqual(path,'chat')
            self.assertEqual(data['messages'][0]['images'],['YWJj'])
            self.assertEqual(data['format'],'json')
            self.assertFalse(data['stream'])
            self.assertNotIn('tools',data)
            return {'message':{'content':'{"ok":true}'}}
        messages=[{'role':'user','content':[{'type':'image_url','image_url':{'url':'data:image/png;base64,YWJj'}}]}]
        with patch.object(local_model,'request',side_effect=reply):
            text=ai_services.chat_messages({'agent':'ollama','local_model':'math:1b'},messages,json_mode=True)
            self.assertEqual(json.loads(text),{'ok':True})
        with patch.object(local_model,'request',return_value={'capabilities':['completion']}):
            with self.assertRaisesRegex(ai_services.AIServiceError,'仅支持文字'):
                local_model.answer('math:1b',messages,60,False)

    def test_loopback_only_and_no_redirect(self):
        conn=Mock()
        conn.getresponse.return_value.status=302
        with patch.object(local_model,'HTTPConnection',return_value=conn) as http:
            with self.assertRaises(ai_services.AIServiceError):
                local_model.request('tags')
            http.assert_called_once_with('127.0.0.1',11434,timeout=2)
            conn.close.assert_called_once()

    def test_copilot_requires_explicit_verification_and_passes_history_via_stdin(self):
        def run(args,prompt,folder):
            self.assertNotIn('secret question', ' '.join(args))
            self.assertIn('--disable-builtin-mcps',args)
            self.assertIn('--sync-session=off',args)
            self.assertIn('--available-tools',args)
            self.assertEqual(args[args.index('--deny-tool')+1],'*')
            self.assertNotIn('--allow-all',args)
            return b'OK' if 'Reply only OK' in prompt else b'answer'
        with patch.object(ai_services,'run',side_effect=run):
            selected=app.ai_route('/api/ai/connect',{'agent':'copilot'})
            self.assertTrue(selected['connected'])
            event=Mock()
            with patch.object(agent_stream,'current',return_value=(None,event)):
                self.assertEqual(app.ask([{'role':'user','content':'secret question'}]),'answer')
            event.assert_called_with('delta',{'text':'answer'})

    def test_text_document_path_never_silently_discards_scans(self):
        materials=[{'filename':'guide.pdf','raw':b'synthetic'}]
        for model in ('claude','copilot','ollama'):
            with patch('material_extract.extract',return_value='【第 1 页】\nLecture 1'):
                result=original_inputs.attach({'agent':model},[{'role':'user','content':'ask'}],materials,app.Problem)
            self.assertIn('Lecture 1',result[0]['content'])
            with patch('material_extract.extract',return_value='【第 1 页】\n'), self.assertRaises(app.Problem):
                original_inputs.attach({'agent':model},[{'role':'user','content':'ask'}],materials,app.Problem)


class NewCloudClients(unittest.TestCase):
    def test_presence_is_not_login_and_verification_uses_stdin(self):
        for agent in ('gemini', 'qwen', 'kimi'):
            with self.subTest(agent=agent), tempfile.TemporaryDirectory() as root, \
                    patch.object(app,'CONFIG',Path(root)/'provider.json'), \
                    patch.object(ai_services.shutil,'which',side_effect=lambda name, **_: '/bin/'+name) as which:
                row = provider_settings.detect(agent)
                which.assert_called_once_with(agent, path=ai_services.search_path())
                self.assertTrue(row['installed'])
                self.assertFalse(row['logged_in'])
                self.assertFalse(ai_services.logged_in(agent))
                with self.assertRaises(app.Problem):
                    app.ai_route('/api/ai/select', {'agent':agent})
                output = b'{"response":"OK"}' if agent == 'gemini' else b'OK'
                with patch.object(ai_services,'run',return_value=output) as run:
                    state = app.ai_route('/api/ai/connect', {'agent':agent})
                    args, prompt, _ = run.call_args.args
                self.assertTrue(state['connected'])
                self.assertTrue(next(row for row in state['agents'] if row['id']==agent)['verified'])
                self.assertNotIn('Reply only OK', ' '.join(args))
                self.assertIn('Reply only OK', prompt)
                self.assertNotIn('--yolo', args)
                self.assertNotIn('--afk', args)
                self.assertIn({'gemini':'--approval-mode','qwen':'--safe-mode','kimi':'--agent-file'}[agent], args)


class APIChoice(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(app,'CONFIG',self.root/'provider.json'))
        self.enterContext(patch.dict(provider_settings._API_MEMORY, clear=True))
        self.enterContext(patch.object(ai_services,'executable',return_value=None))
        self.key = 'test-only-' + 'credential'
        self.data = {'agent':'api', 'preset':'deepseek', 'base_url':'https://api.deepseek.com/v1',
                     'model':'deepseek-chat', 'api_key':self.key}
        self.opener = self.enterContext(patch.object(compatible_api,'build_opener')).return_value
        self.messages = [{'role':'user','content':'Explain fractions.'}]

    def reply(self, text):
        raw = json.dumps({'choices':[{'message':{'content':text}}]}).encode()
        self.opener.open.side_effect = lambda *args, **kwargs: io.BytesIO(raw)

    def test_connect_ask_stream_restart_and_disconnect(self):
        self.reply('OK')
        state = app.ai_route('/api/ai/connect', self.data)
        self.assertTrue(state['connected'])
        self.assertTrue(state['has_key'])
        self.assertEqual(state['preset'],'deepseek')
        self.assertNotIn(self.key, json.dumps(state))
        self.assertNotIn('api_key', app.active_ai())
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertEqual(provider_settings._API_MEMORY[app.CONFIG]['api_key'], self.key)
        self.reply('{"answer":"One half"}')
        self.assertEqual(app.ask(self.messages, json_mode=True, max_tokens=100), {'answer':'One half'})
        request = self.opener.open.call_args.args[0]
        self.assertEqual(request.full_url,'https://api.deepseek.com/v1/chat/completions')
        self.assertEqual(request.method,'POST')
        self.assertEqual(request.get_header('Authorization'), 'Bearer '+self.key)
        self.assertEqual(json.loads(request.data)['messages'][-1], self.messages[0])
        self.assertEqual(json.loads(request.data)['max_tokens'], 100)
        self.assertNotIn(self.key, request.data.decode())
        self.reply('One half')
        emit = Mock()
        with patch.object(agent_stream,'current',return_value=(None,emit)):
            self.assertEqual(app.ask(self.messages), 'One half')
        emit.assert_called_with('delta',{'text':'One half'})
        with patch.dict(provider_settings._API_MEMORY, clear=True):
            self.assertFalse(app.active_ai()['has_key'])
            self.assertFalse(app.active_ai()['connected'])
        self.assertFalse(app.ai_route('/api/ai/disconnect',{})['has_key'])
        self.assertNotIn(app.CONFIG, provider_settings._API_MEMORY)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_errors_do_not_echo_credentials_or_replace_active_connection(self):
        self.reply('OK')
        app.ai_route('/api/ai/connect',self.data)
        new_key = self.key + '-new'
        for status in (302,401,429,500):
            with self.subTest(status=status):
                upstream = io.BytesIO(new_key.encode())
                self.opener.open.side_effect = HTTPError('https://api.deepseek.com',status,new_key,{},upstream)
                with self.assertRaises(app.Problem) as failure:
                    app.ai_route('/api/ai/connect',{**self.data,'api_key':new_key})
                self.assertNotIn(new_key,str(failure.exception))
                self.assertTrue(upstream.closed)
                self.assertEqual(provider_settings._API_MEMORY[app.CONFIG]['api_key'], self.key)
        self.reply(self.key)
        with self.assertRaises(app.Problem) as failure:
            app.ask(self.messages)
        self.assertNotIn(self.key, str(failure.exception))
        self.opener.open.side_effect = lambda *args, **kwargs: io.BytesIO(b'{"choices":[]}')
        with self.assertRaises(app.Problem):
            app.ask(self.messages)

    def test_invalid_urls_and_private_dns_are_rejected_before_connection(self):
        for url in ('file:///tmp/key','http://api.example.com','https://127.0.0.1',
                    'https://[::1]', 'https://api.local','https://user:pass@api.example.com',
                    'https://api.example.com/v1?token=foo'):
            with self.subTest(url=url), self.assertRaises(app.Problem):
                app.ai_route('/api/ai/connect',{**self.data,'preset':'custom','base_url':url})
        self.opener.open.assert_not_called()
        address = (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, '', ('192.168.1.1',443))
        with patch('calendar_subscription.socket.getaddrinfo',return_value=[address]), \
                patch('calendar_subscription.socket.socket') as dial:
            with self.assertRaises(ValueError):
                compatible_api._PublicHTTPSConnection('api.example.com').connect()
            dial.assert_not_called()

    def test_multiple_providers_default_and_per_scope_routes(self):
        with patch.object(ai_services, 'executable', side_effect=lambda k: '/bin/' + k if k in ('codex', 'claude') else None), \
                patch.object(ai_services, 'logged_in', return_value=True):
            # 1. Select Codex CLI as first (default)
            s1 = app.ai_route('/api/ai/select', {'agent': 'codex'})
            self.assertEqual(s1['default_id'], 'codex')
            self.assertEqual([c['id'] for c in s1['configured']], ['codex'])
            # 2. Add DeepSeek API without replacing default
            self.reply('OK')
            s2 = app.ai_route('/api/ai/connect', {**self.data, 'add_only': True})
            self.assertEqual(s2['default_id'], 'codex')
            api_id = next(c['id'] for c in s2['configured'] if c['kind'] == 'api')
            self.assertEqual({c['id'] for c in s2['configured']}, {'codex', api_id})
            # 3. Default routes follow codex for all scopes
            self.assertEqual(app.active_ai('learning')['agent'], 'codex')
            self.assertEqual(app.active_ai('evidence')['agent'], 'codex')
            # 4. Split 'evidence' scope to DeepSeek API while keeping 'learning' on default (codex)
            s3 = app.ai_route('/api/ai/routes', {'routes': {'evidence': api_id}})
            self.assertEqual(s3['routes']['evidence'], api_id)
            self.assertEqual(app.active_ai('learning')['agent'], 'codex')
            self.assertEqual(app.active_ai('evidence')['agent'], 'api')
            self.assertEqual(app.active_ai('evidence')['model'], 'deepseek-chat')
            # API credentials never written to disk
            disk_text = (self.root / 'agent.json').read_text(encoding='utf-8')
            self.assertNotIn(self.key, disk_text)
            self.assertNotIn('deepseek', disk_text)
            # 5. Switch global default to DeepSeek API
            s4 = app.ai_route('/api/ai/default', {'id': api_id})
            self.assertEqual(s4['default_id'], api_id)
            self.assertEqual(app.active_ai('learning')['agent'], 'api')
            # 6. Disconnect only API -> falls back cleanly to Codex CLI
            s5 = app.ai_route('/api/ai/disconnect', {'id': api_id})
            self.assertEqual([c['id'] for c in s5['configured']], ['codex'])
            self.assertEqual(s5['default_id'], 'codex')
            self.assertEqual(s5['routes']['evidence'], '')




class ModelList(unittest.TestCase):
    def test_tags_only_offer_installed_local_models(self):
        rows=[{'name':'math:1b'},{'name':'math:1b'},{'name':'other:cloud'},{'name':'net','remote_host':'net'},
              {'name':'secret','remote_model':'api'},None,{'name':object()}]
        with patch.object(local_model,'request',return_value={'models':rows}):
            self.assertEqual(local_model.models(),['math:1b'])
