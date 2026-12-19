import base64
from http.client import HTTPConnection
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import agent_stream
import ai_services
import chat_input
import server as app

# Offline, deterministic stdio peer exercises the actual subprocess and framing code.
PEER = '''
import json, sys
def send(**payload):
    print(json.dumps(payload), flush=True)
for line in sys.stdin:
    msg = json.loads(line)
    method = msg.get('method')
    if method == 'initialize':
        send(id=msg['id'], result={})
    elif method == 'initialized':
        pass
    elif method in ('thread/start', 'thread/resume'):
        assert msg['params']['sandbox']=='read-only'
        assert msg['params']['approvalPolicy']=='never'
        if method=='thread/resume':
            assert msg['params']['threadId']=='thread-1'
        send(id=msg['id'],result={'thread':{'id':'thread-1'}})
    elif method == 'turn/start':
        args={'threadId':'thread-1','turnId':'turn-1','itemId':'item-1'}
        send(method='item/agentMessage/delta',params={**args,'delta':'答'})
        send(id=msg['id'],result={'turn':{'id':'turn-1'}})
        send(method='item/agentMessage/delta',params={**args,'threadId':'unrelated','delta':'ignored'})
        send(method='item/reasoning/textDelta',params={**args,'delta':'ignored'})
        send(method='item/agentMessage/delta',params={**args,'delta':'案'})
        send(method='item/completed',params={**args,'item':{'type':'agentMessage','text':'答案'}})
        send(method='turn/completed',params={'threadId':'thread-1','turn':{'id':'turn-1','status':'completed'}})
'''


class AgentCases(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(app, VAULT=self.root / 'vault', CONFIG=self.root / 'cfg/provider.json'))
        self.messages = [{'role': 'system', 'content': 'class'}, {'role': 'user', 'content': 'question'}]
        self.events = []
        self.send = lambda kind, data: self.events.append((kind, data))
        self.c = app.seed_demo()

    def peer(self, code=PEER):
        original = agent_stream.Lines
        return patch.object(agent_stream, 'Lines', side_effect=lambda cmd, cwd: original([sys.executable, '-c', code], cwd))

    def test_live_stdio_framing_and_durable_thread_identity(self):
        with self.peer(), patch.object(ai_services, 'executable', return_value='codex'):
            for action, scope in [('lesson', {}), ('chat', {'channel': 'learning'}), ('plan-chat', {})]:
                with agent_stream.channel(app, self.c, action, scope, self.send):
                    result = agent_stream.answer({'agent': 'codex'}, self.messages)
                    self.assertEqual(result, '答案')
        self.assertEqual([v['resumed'] for k, v in self.events if k == 'agent'], [False, True, False])
        self.assertEqual(''.join(v['text'] for k, v in self.events if k == 'delta'), '答案'*3)
        paths = list((self.root / 'cfg/threads').glob('*.json'))
        self.assertEqual(len(paths), 2)
        self.assertTrue(all(json.loads(p.read_text()) == {'thread': 'thread-1'} for p in paths))
        self.assertIsNone(agent_stream.current())

    def test_unsupported_fallback_but_never_double_send_interrupted_turn(self):
        with patch.object(ai_services, 'executable', return_value='codex'), \
             patch.object(agent_stream, 'command_stream', return_value='fallback') as command, \
             agent_stream.channel(app, self.c, 'lesson', {}, self.send):
            with self.peer('pass'):
                self.assertEqual(agent_stream.answer({'agent': 'codex'}, self.messages), 'fallback')
            with self.peer(PEER.split("        send(method='item/completed'")[0] + '        break'):
                with self.assertRaises(ai_services.AIServiceError):
                    agent_stream.answer({'agent': 'codex'}, self.messages)
            with self.peer(PEER.split("        args=")[0] + '        break'):
                with self.assertRaises(ai_services.AIServiceError):
                    agent_stream.answer({'agent': 'codex'}, self.messages)
            command.assert_called_once()

    def test_no_direct_upload_paths_or_files_with_wrong_signatures(self):
        good = {'filename': 'extra.md', 'file': base64.b64encode('课堂补充'.encode()).decode()}
        self.assertEqual(chat_input.attachments([good])[0]['raw'], '课堂补充'.encode())
        for row in ({**good, 'filename': '../unrelated.txt'}, {**good, 'filename': 'office.docx'},
                    {**good, 'filename': 'extra.png'}, {**good, 'path': 'other'}, {**good, 'file': '?'}):
            with self.assertRaises(app.Problem):
                chat_input.attachments([row])
        for value in ('-1', '4-1', '1-9999', '2,,3', '', None):
            if value == '':
                self.assertEqual(chat_input.page_range(value), '')
            else:
                with self.assertRaises(app.Problem):
                    chat_input.page_range(value)

    def test_pdf_mime_and_png_size_are_checked_before_publishing_any_bytes(self):
        bad_pdf = {'filename': 'damaged.pdf', 'file': base64.b64encode(b'%PDF-1.7 truncated').decode()}
        with self.assertRaises(app.Problem):
            chat_input.attachments([bad_pdf])
        with patch('chat_input.Image.open', side_effect=chat_input.Image.DecompressionBombError):
            with self.assertRaises(app.Problem):
                chat_input.attachments([{**bad_pdf,'filename':'too-large.png'}])

    def test_pdf_reference_sends_only_selected_page(self):
        import pypdf
        pdf = pypdf.PdfWriter()
        pdf.add_blank_page(width=100, height=100)
        pdf.add_blank_page(width=200, height=250)
        data = io.BytesIO()
        pdf.write(data)
        path = self.root / 'test.pdf'
        path.write_bytes(data.getvalue())
        with patch.object(app, 'find_library_item', return_value={'filename': path.name, 'relative_path': 'test.pdf'}), \
             patch.object(app, 'library_path', return_value=path):
            file, = chat_input.inputs(app, self.c, {'pages': '2'})
            doc = pypdf.PdfReader(io.BytesIO(file['raw']))
            self.assertEqual((len(doc.pages), doc.pages[0].mediabox.width), (1, 200))
            with self.assertRaises(app.Problem):
                chat_input.inputs(app, self.c, {'pages': '3'})

    def test_sse_routes_append_one_turn_and_reject_unsafe_requests(self):
        server = app.ThreadingHTTPServer(('127.0.0.1', 0), app.Handler)
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': .02})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

        def request(data, trusted=True):
            conn = HTTPConnection('127.0.0.1', server.server_port, timeout=5)
            self.addCleanup(conn.close)
            headers = {'X-Study-App': '1', 'Content-Type': 'application/json'}
            if not trusted:
                headers['Origin'] = 'https://external.invalid'
            conn.request('POST', '/api/courses/' + self.c['id'] + '/chat/stream', json.dumps(data), headers)
            response = conn.getresponse()
            if not trusted:
                self.assertEqual(response.status, 403)
                return
            self.assertEqual(response.headers.get_content_type(), 'text/event-stream')
            body = response.read().decode()
            return [(event[7:], json.loads(content[6:])) for event, content in
                    (frame.splitlines() for frame in body.strip().split('\n\n'))]

        app.get_lesson(self.c, self.c['active'])
        payload = {'question': 'Why?', 'channel': 'learning', 'attachments': [{'filename': 'note.md', 'file': 'YWJj'}]}
        with self.peer(), patch.object(ai_services, 'executable', return_value='codex'), \
             patch.object(app, 'active_ai', return_value={'agent': 'codex', 'connected': True}):
            frames = request(payload)
            self.assertEqual([k for k, v in frames], ['ready', 'agent', 'delta', 'delta', 'done'])
            history = frames[-1][1]['conversation']
            self.assertEqual(history[-1]['content'], '答案')
            self.assertIn('note.md', history[-2]['content'])
            self.assertNotIn('YWJj', str(history))
            self.assertEqual(request({**payload, 'pages': '-2'})[-1][0], 'error')
            request(payload, False)
        course = app.get_course(self.c['id'])
        self.assertEqual(course['completed'], [])
        self.assertEqual(app.conversation(course), history)
