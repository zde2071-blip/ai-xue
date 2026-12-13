import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import ai_services
import server as app


class LocalWorkspace(unittest.TestCase):
    def test_new_workspace_has_no_account_database(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / 'provider.json'
            with patch.object(app, 'CONFIG', config):
                self.assertEqual(app.workspace_profile(), {'id': 'local', 'name': '', 'avatar': ''})
                self.assertEqual(list(config.parent.iterdir()), [])

    def test_legacy_profile_preserves_id_and_never_rewrites_accounts(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / 'provider.json'
            legacy = config.with_name('accounts.db')
            with sqlite3.connect(legacy) as db:
                db.execute('CREATE TABLE users (id, name, avatar, legacy, email, password)')
                db.execute('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)',
                           ('legacy-id', '旧昵称', '', 1, 'local@example.test', 'legacy hash'))
                db.execute('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)',
                           ('other-id', '其他旧资料', '', 0, 'other@example.test', 'legacy hash'))
            before = legacy.read_bytes()
            with patch.object(app, 'CONFIG', config):
                self.assertEqual(app.workspace_profile(), {'id': 'legacy-id', 'name': '旧昵称', 'avatar': ''})
                self.assertEqual(app.save_workspace_profile({'name': '新昵称'})['user']['name'], '新昵称')
                self.assertEqual(app.workspace_profile()['id'], 'legacy-id')
                self.assertEqual(legacy.read_bytes(), before)

    def test_invalid_profile_photo_does_not_replace_current_profile(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / 'provider.json'
            with patch.object(app, 'CONFIG', config):
                app.save_workspace_profile({'name': '本机用户'})
                with self.assertRaises(app.Problem):
                    app.save_workspace_profile({'name': '其他', 'avatar': 'https://example.test/photo.png'})
                self.assertEqual(app.workspace_profile()['name'], '本机用户')


class AIServices(unittest.TestCase):
    def setUp(self):
        folder=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(app,'CONFIG',folder/'provider.json'))
        self.enterContext(patch.object(ai_services,'executable',return_value='codex'))

    def test_failed_probe_preserves_active_and_disconnect_disables_calls(self):
        with patch.object(ai_services,'chat_messages',side_effect=['OK','unexpected']) as send:
            app.ai_route('/api/ai/connect',{'agent':'codex'})
            with self.assertRaises(app.Problem):
                app.ai_route('/api/ai/connect',{'agent':'claude'})
            self.assertEqual(app.active_ai('translation')['agent'],'codex')
            app.ai_route('/api/ai/disconnect',{})
            with self.assertRaises(app.Problem):
                app.ask([])
            self.assertEqual(send.call_count,2)

    def test_cli_receives_history_only_on_stdin_and_tempdir_is_removed(self):
        paths=[]
        def run(args,body,folder):
            self.assertNotIn('private question',' '.join(args))
            self.assertIn('private question',body)
            self.assertIn('earlier answer',body)
            self.assertIn('read-only',args)
            paths.append(folder)
            (folder/'answer.txt').write_text('OK')
            return b'ignored'
        with patch.object(ai_services,'run',side_effect=run):
            result=ai_services.chat_messages({'agent':'codex'},[
                {'role':'assistant','content':'earlier answer'},{'role':'user','content':'private question'}])
        self.assertEqual(result,'OK')
        self.assertFalse(paths[0].exists())

    def test_claude_final_only_and_no_tools(self):
        def run(args,body,folder):
            self.assertEqual(args[args.index('--tools')+1],'')
            self.assertIn('--strict-mcp-config',args)
            return b'{"type":"result","result":"answer"}'
        with patch.object(ai_services,'run',side_effect=run):
            self.assertEqual(ai_services.chat_messages({'agent':'claude'},[]),'answer')

    def test_direct_explanations_preserve_math_and_do_not_echo_message_envelopes(self):
        lesson = '## 向量\n\n第一行\n\n$$a + b = \\begin{pmatrix}2\\\\3\\end{pmatrix}$$'
        envelope = json.dumps({'id':'123abc','content':lesson}, ensure_ascii=False)
        self.assertEqual(ai_services.final_answer(envelope, False),lesson)
        self.assertEqual(ai_services.final_answer(envelope, True),envelope)
        for example in ('普通回答', '```json\n'+envelope+'\n```', '{"content":"example"}',
                        '{"role":"user","content":"request"}', '{"id":1,"content":"sample","other":2}'):
            self.assertEqual(ai_services.final_answer(example,False),example)
        with self.assertRaises(ai_services.AIServiceError):
            ai_services.final_answer('{"role":"assistant","content":""}',False)

    def test_output_format_matches_the_current_learning_stage(self):
        for stage in ('lesson','question','notes','overview'):
            structured=stage in ('overview','notes')
            instructions=app.template_store().prompt('concepts',stage)
            self.assertEqual('JSON 格式' in instructions,structured)
            self.assertEqual('Markdown 正文' in instructions,not structured)
            prompt,_=ai_services.packet([{'role':'system','content':instructions}],structured)
            self.assertEqual('只输出要求的合法 JSON' in prompt,structured)
