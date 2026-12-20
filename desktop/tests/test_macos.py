"""Three synthetic origins and a hidden WebKit client. No university account required."""
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
from urllib.parse import urlsplit, parse_qs

import pypdf


HERE = Path(__file__).resolve().parent
RUNNER = HERE.parent / 'build/StudyTest.app/Contents/MacOS/Study'
HEADERS = ['Module Code', 'Module Title', 'Date', 'Day', 'Admission Time (UTC+8)',
           'Exam Start Time (UTC+8)', 'Exam Duration', 'Exam Room/Campus', 'Seat No.', 'Area', 'Entrance']
EXAM = ['MAT101', 'Calculus', '12 Jan 2027', 'Tuesday', '8:30', '09:00', '120 min', 'Demo Hall', '', '', '']


def handout():
    stream = io.BytesIO()
    writer = pypdf.PdfWriter()
    for _ in range(3):
        writer.add_blank_page(width=480, height=300)
    writer.write(stream)
    return stream.getvalue()


SITES = [
    {'/': '''<form id="login" action="/never-submit">
         <ul><li role="tab" aria-selected="true"><a href="#sso">SSO LOGIN</a></li>
             <li role="tab"><a href="#manual">MANUAL LOGIN</a></li></ul>
         <div id="sso" role="tabpanel"><input type="button" value="XJTLU Account" onclick="location.assign('/university-login')"></div>
         <div id="manual" role="tabpanel" hidden><input type="password"><input type="submit"></div></form>''',
     '/university-login': '<form id="login"><input type="password" aria-label="Mock single sign-in"></form>'
                          '<script>setTimeout(()=>location.assign("/student"),1600)</script>',
     '/student': '<button type="button" onclick="document.querySelector(\'div\').innerHTML=\'&lt;a href=/exams&gt;My Examination Timetable&lt;/a&gt;\'">Examinations</button><div></div>',
     '/exams': '<table><tr>' + ''.join('<th>'+s+'</th>' for s in HEADERS) + '</tr><tr>'
              + ''.join('<td>'+s+'</td>' for s in EXAM) + '</tr></table>'},
    {'/my': '<form id="login"></form><a hidden href="/auth/saml2/login.php?hidden=1">SSO</a>'
          '<a href="/auth/saml2/login.php">XJTLU Account</a>',
     '/auth/saml2/login.php': '<script>window.M={cfg:{sesskey:crypto.randomUUID()}}</script>',
     '/course/view.php': """
        <div id="region-main">
          <a href="/mod/resource/view.php?id=11"><span class="instancename">Lecture 1<span class="accesshide">File</span></span></a>
          <a href="/mod/folder/view.php?id=12">Exercises</a>
          <a href="/mod/resource/view.php?id=16">Module Handbook</a>
          <a href="/mod/forum/view.php?id=13">Announcements</a>
          <a href="https://example.invalid/mod/resource/view.php?id=7">Ignore</a>
        </div>""",
     '/mod/forum/view.php': '<a href="/mod/forum/discuss.php?d=14">Revision</a>'
                            '<a href="/mod/forum/view.php?id=13&amp;page=1">Next</a>',
     '/mod/forum/discuss.php': '<article data-post-id="1"><div data-region="post-content">'
                              '<p>Exam scope: Limits</p><p>题型：证明</p></div></article>',
     '/mod/resource/view.php': '<a href="/pluginfile.php/11/mod_resource/content/1/intro.md">File</a>',
     '/mod/folder/view.php': '<a href="/pluginfile.php/12/mod_folder/content/1/tutorial.txt">Practice</a>'
                             '<a href="/pluginfile.php/12/mod_folder/content/1/slides.pdf">Slides</a>',
     '/pluginfile.php/16/mod_resource/content/1/Guide.md': b'Module code: MAT101\nFinal Examination (60%) 13 Jan 2027',
     '/pluginfile.php/11/mod_resource/content/1/intro.md': b'# Lecture 1\nLimits',
     '/pluginfile.php/12/mod_folder/content/1/slides.pdf': handout(),
     '/pluginfile.php/12/mod_folder/content/1/tutorial.txt': b'Exercise 1'},
    {'/index.html': """
       <a href="#/SearchDetail/sample">Past Exam Papers</a>
       <div role="search"><input type="search" placeholder="Module code"><button>Search</button></div>
       <div class="el-pagination"><button class="btn-next" hidden>Next page</button></div>
       <div id="matches"><a href="#/PaperDetail/1/demo/3">OTHER101 2025 Final</a></div>
       <script>
       document.querySelector('button').onclick=()=>{
         if(document.querySelector('input').value==='BIO102'){
           document.getElementById('matches').textContent='No records';
           fetch('/lm-only-lookup');return;
         }
         if(document.querySelector('input').value!=='MAT101'||location.hash!=='#/SearchDetail/sample')return;
         const next=document.querySelector('.btn-next');
         next.hidden=false;next.disabled=false;
         next.onclick=()=>{
           document.getElementById('matches').innerHTML='<li><a href="#/PaperDetail/1/demo/1">MAT101 2023 Final</a></li>';
           next.disabled=true;
         };
         document.getElementById('matches').innerHTML=
           '<li><a href="#/PaperDetail/1/demo/2">MAT101 2025 Final</a></li>'+
           '<div class="result-item">MAT101 2024 Exam</div>'+
           '<a href="/unrequested.pdf">MAT101 PDF</a>';
       };
       </script>"""},
]


class Handler(BaseHTTPRequestHandler):
    def handle(self):
        # Skipping a station or closing its WebView may cancel a speculative connection.
        try:
            super().handle()
        except (ConnectionResetError, BrokenPipeError):
            pass

    def log_message(self, *args):
        pass

    def reply(self, raw, content_type, status=200):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(raw)))
        self.send_header('Cache-Control', 'no-store')
        if self.path=='/student':
            self.send_header('Set-Cookie','simulated_session=active; HttpOnly; Path=/; SameSite=Lax')
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/favicon.ico':
            return self.reply(b'', 'image/x-icon', 204)
        self.server.routes.append(path)
        html = self.server.pages.get(path)
        query = parse_qs(urlsplit(self.path).query)
        if path=='/lm-only-lookup':
            return self.reply(b'', 'text/plain', 204)
        if path=='/course/view.php' and query.get('id')==['2']:
            html='<div id="region-main">Course without a scheduled final</div>'
        if 'hidden' in query:
            return self.reply(b'Wrong sign-in link', 'text/plain', 400)
        if path in ('/auth/saml2/login.php','/index.html') and 'simulated_session=active' not in self.headers.get('Cookie',''):
            return self.reply(b'<form id="login">Verification needed</form>', 'text/html')
        if path == '/my' and 'simulated_session=active' in self.headers.get('Cookie',''):
            html = self.server.pages['/auth/saml2/login.php']
        if path=='/mod/resource/view.php' and query.get('id')==['16']:
            self.send_response(303)
            self.send_header('Location','/pluginfile.php/16/mod_resource/content/1/Guide.md')
            self.send_header('Content-Length','0')
            self.end_headers()
            return
        if path == '/mod/forum/view.php' and query.get('page') == ['1']:
            html = '<a href="/mod/forum/discuss.php?d=15">Instructions</a><a href="/mod/forum/view.php?id=13&amp;page=0">Previous</a>'
        if path == '/mod/forum/discuss.php' and query.get('d') == ['15']:
            html = '<article><div class="posting">Exam requirements: No calculator<br>Last paragraph</div></article>'
        if html is None:
            return self.reply(b'', 'text/plain', 404)
        if isinstance(html, bytes):
            return self.reply(html, 'application/pdf' if path.endswith('.pdf') else 'text/plain')
        # The remote window must not be able to reach the desktop command handler.
        header = '<!doctype html><meta charset="utf-8"><body>'
        check = '<script>if(window.webkit?.messageHandlers?.studySchool)fetch("/bridge-exposed")</script>'
        self.reply((header+check+html).encode(), 'text/html; charset=utf-8')

    def do_POST(self):
        path = urlsplit(self.path).path
        self.server.routes.append(path)
        packet, = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if path != '/lib/ajax/service.php' or packet['methodname'] != 'core_course_get_enrolled_courses_by_timeline_classification':
            return self.reply(b'', 'text/plain', 400)
        self.reply(json.dumps([{'data': {'courses': [{'id': 1, 'shortname': 'MAT101-2627-S1'},
                                                   {'id': 2, 'shortname': 'BIO102: Biology'}]}}]).encode(),
                   'application/json')


def run():
    with ExitStack() as stack:
        origins = []
        servers = []
        for pages in SITES:
            server = stack.enter_context(ThreadingHTTPServer(('127.0.0.1', 0), Handler))
            server.pages = pages
            server.routes = []
            servers.append(server)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            stack.callback(server.shutdown)
            origins.append(f'http://127.0.0.1:{server.server_port}')
        temp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        env = {k: v for k, v in os.environ.items() if k in ('HOME', 'TMPDIR', 'LANG', 'PATH', 'LC_ALL')}
        env['AI_XUE_DATA_HOME'] = str(temp)
        if os.environ.get('AI_XUE_TEST_CAPTURE') == '1':
            env['AI_XUE_TEST_CAPTURE'] = '1'
        school_only = os.environ.get('AI_XUE_SCHOOL_ONLY') == '1'
        if school_only:
            env['AI_XUE_SCHOOL_ONLY'] = '1'
        # All CLI probes and AI calls stay offline. A system CLI must never pick them up.
        for name in ('codex', 'claude', 'copilot'):
            shim = temp/name
            target = shlex.join([sys.executable, '-I', str(HERE/'agent_peer.py')])
            shim.write_text('#!/bin/sh\n' + ('exec '+target+' "$@"\n' if name=='codex' else 'exit 1\n'))
            shim.chmod(0o700)
        env['PATH'] = str(temp) + ':/usr/bin:/bin:/usr/sbin:/sbin'
        assert Path(shutil.which('codex', path=env['PATH'])) == temp/'codex'
        subprocess.run([RUNNER, *origins], cwd=temp, env=env, check=True, timeout=100)
        if env.get('AI_XUE_TEST_CAPTURE'):
            output = HERE.parent/'build'/'qa'
            output.mkdir(exist_ok=True)
            for state in ('timeout', 'closed', 'network', 'preview', 'settings'):
                name = f'school-{state}.png'
                shutil.copyfile(temp/name, output/name)
        assert all(set(s.routes) <= set(s.pages) | {'/lib/ajax/service.php','/lm-only-lookup'} for s in servers)
        assert servers[0].routes.count('/university-login') >= 2
        assert '/never-submit' not in servers[0].routes
        assert set(servers[1].pages) <= set(servers[1].routes)
        assert servers[1].routes.count('/auth/saml2/login.php') >= 1
        assert servers[1].routes.count('/lib/ajax/service.php') >= 2
        assert servers[1].routes.count('/mod/forum/discuss.php') >= 4
        assert set(servers[2].routes) == {'/index.html','/lm-only-lookup'}
        vault = temp/'知识库'
        assert len(list(vault.rglob('*-intro.md'))) == 1 and len(list(vault.rglob('*-tutorial.txt'))) == 1
        assert len(list(vault.rglob('*-slides.pdf'))) == 1
        assert 'Limits' in (vault/'考试.json').read_text()
        data = json.loads((vault/'考试.json').read_text())
        papers = [r for r in data['resources'].values() if r['kind']=='paper']
        assert len(papers)==3 and {r['year'] for r in papers}=={'2023','2024','2025'}
        assert all(r['course']=='MAT101' and r['access']=='personal' for r in papers)
        assert not list(vault.rglob('讲义.md'))
        if school_only:
            print('PASS isolated school sites, activity redirects, original files and no remote bridge')
            return
        workspace, = json.loads((vault/'备考.json').read_text())['workspaces'].values()
        assert len({a['id'] for a in workspace['attempts']}) == 4
        assert [a['round'] for a in workspace['attempts']] == [1, None, None, 2]
        assert [a['hinted'] for a in workspace['attempts']] == [False, True, False, False]
        cause, = [e for e in workspace['events'] if e['kind'] == 'cause']
        assert cause['target']['page'] == 3
        assert (vault/'错题旁注'/(cause['id']+'.md')).read_text() == 'I counted a pair twice.'
        assert not workspace['drafts']
        note, = (vault/'课程').glob('*/笔记/*.md')
        assert 'Limits section.' in note.read_text() and 'Derivatives section.' in note.read_text()
        assert 'Question with attachment' not in note.read_text()
        discussion, = (vault/'课程').glob('*/旁注/*.json')
        messages = json.loads(discussion.read_text())['messages']
        assert len(messages) == 4 and 'supplement.md' in messages[0]['content']
        assert '第 2 页' in messages[0]['content']
        assert len(list((temp/'config/threads').glob('*.json'))) >= 1
        print('PASS isolated school sites, original files, no repeated writes, no remote bridge')


if __name__ == '__main__':
    run()
