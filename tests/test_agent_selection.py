"""Local discovery has no model prompts. Fixtures do not run a user's CLI."""
import json
from pathlib import Path
import tempfile
from unittest.mock import patch, Mock
import unittest

import agent_stream
import ai_services
import local_model
import original_inputs
import server as app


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
        self.assertEqual({row['id'] for row in state['agents']},{'codex','claude','copilot'})
        self.assertFalse(state['connected'])
        self.assertNotIn('ollama',[call.args[0] for call in ai_services.executable.call_args_list])
        self.models.assert_not_called()

    def test_detect_select_disconnect_without_test_prompts(self):
        with patch.object(ai_services,'chat_messages') as send:
            state=app.ai_state()
            rows={r['id']:r for r in state['agents']}
            self.assertEqual(set(rows),{'codex','claude','copilot','ollama'})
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


class ModelList(unittest.TestCase):
    def test_tags_only_offer_installed_local_models(self):
        rows=[{'name':'math:1b'},{'name':'math:1b'},{'name':'other:cloud'},{'name':'net','remote_host':'net'},
              {'name':'secret','remote_model':'api'},None,{'name':object()}]
        with patch.object(local_model,'request',return_value={'models':rows}):
            self.assertEqual(local_model.models(),['math:1b'])
