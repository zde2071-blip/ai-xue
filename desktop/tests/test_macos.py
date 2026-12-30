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
import uuid
from urllib.parse import urlsplit, parse_qs

import pypdf
from zipfile import ZipFile


def handbook():
    stream = io.BytesIO()
    with ZipFile(stream, 'w') as doc:
        doc.writestr('[Content_Types].xml',
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        doc.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        doc.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            '<w:body><w:p><w:r><w:t>Module Handbook · MAT101</w:t></w:r></w:p>'
            '<w:p><w:r><w:t>Final Examination (60%) 13 Jan 2027</w:t></w:r></w:p>'
            '<w:p><w:r><w:t>The following assessment arrangements are for the current academic session.</w:t></w:r></w:p></w:body></w:document>')
    return stream.getvalue()


HERE = Path(__file__).resolve().parent
RUNNER = HERE.parent / 'build/StudyTest.app/Contents/MacOS/Study'
HEADERS = ['Module Code', 'Module Title', 'Date', 'Day', 'Admission Time (UTC+8)',
           'Exam Start Time (UTC+8)', 'Exam Duration', 'Exam Room/Campus', 'Seat No.', 'Area', 'Entrance']
EXAM = ['MAT101', 'Calculus', '12 Jan 2027', 'Tuesday', '8:30', '09:00', '120 min', 'Demo Hall', '', '', '']


def handout(title='Slides'):
    stream = io.BytesIO()
    writer = pypdf.PdfWriter()
    writer.add_metadata({'/Title':title})
    if title == 'Large lecture':
        # A valid, uncompressed PDF larger than the historical 15 MB limit.
        from pypdf.generic import DecodedStreamObject, NameObject
        stream_object = DecodedStreamObject()
        stream_object.set_data(b' ' * (16 * 1024 * 1024))
        writer._root_object[NameObject('/TestData')] = writer._add_object(stream_object)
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
     '/student': '<button type="button" onclick="document.querySelector(\'div\').innerHTML=\'&lt;a href=/exams&gt;My Examination Timetable&lt;/a&gt;\'">Examinations</button><div></div>'
                 '<a href="/urd/sits.urd/run/siw_portal.url?view=registration">Registration</a>'
                 '<a href="/urd/sits.urd/run/siw_portal.url?view=modules">Programme and Module</a>',
     '/urd/sits.urd/run/siw_portal.url': '<a href="/urd/sits.urd/run/SIW_POD.start_url">Undergraduate Programme</a>',
     '/urd/sits.urd/run/SIW_POD.start_url':
        '<a class="course-link" href="/urd/sits.urd/run/SIW_YGSL.start_url"><span class="course-code">UMAT</span>BSc Mathematics</a>'
        '<a class="course-link" href="/urd/sits.urd/run/SIW_YGSL.start_url?view=wrong">BSc Unrelated</a>',
     '/urd/sits.urd/run/SIW_YGSL.start_url':
        '<a class="version-link" href="/urd/sits.urd/run/SIW_FILE_LOAD.start_url?view=expired">2022/23</a>'
        '<a class="version-link" href="/urd/sits.urd/run/SIW_FILE_LOAD.start_url?view=current">Current Version (2026/27)</a>'
        '<a class="version-link" href="/urd/sits.urd/run/SIW_FILE_LOAD.start_url?view=past">2025/26</a>',
     '/urd/sits.urd/run/SIW_FILE_LOAD.start_url': '',
     '/exams': '<h2>Program and Module</h2><table><tr><th>Module Code</th><th>Semester</th></tr>'
              '<tr><td>MAT101</td><td>Semester 1</td></tr></table>'
              '<h2>Programme Assessment Calendar</h2><table><tr><th>Week / Module Code</th><th>MAT101</th></tr>'
              '<tr><td>Week 12</td><td>Final review</td></tr></table>'
              '<h2>Examination Timetable</h2><table><tr>' + ''.join('<th>'+s+'</th>' for s in HEADERS) + '</tr><tr>'
              + ''.join('<td>'+s+'</td>' for s in EXAM) + '</tr></table>'},
    {'/my': '<form id="login"></form><a hidden href="/auth/saml2/login.php?hidden=1">SSO</a>'
          '<a href="/auth/saml2/login.php">XJTLU Account</a>',
     '/auth/saml2/login.php': '<script>window.M={cfg:{sesskey:crypto.randomUUID()}}</script>',
     '/course/view.php': """
        <div id="region-main">
          <div data-for="section"><h3 class="sectionname">Week 2</h3>
          <div class="modtype_label"><div class="contentwithoutlink">Lecture</div></div>
          <a href="/mod/resource/view.php?id=11"><span class="instancename">Lecture 1<span class="accesshide">File</span></span></a>
          <div class="modtype_label"><div class="contentwithoutlink"><h4>Tutorial</h4></div></div>
          <a href="/mod/folder/view.php?id=12">Exercises</a></div>
          <a href="/mod/resource/view.php?id=16" data-timemodified="123456">Module Handbook</a>
          <a href="/mod/forum/view.php?id=13">Announcements</a>
          <a href="https://example.invalid/mod/resource/view.php?id=7">Ignore</a>
        </div>""",
     '/mod/forum/view.php': '<a href="/mod/forum/discuss.php?d=14">Revision</a>'
                            '<a href="/mod/forum/view.php?id=13&amp;page=1">Next</a>',
     '/mod/forum/discuss.php': '<article data-post-id="1"><div data-region="post-content">'
                              '<p>Exam scope: Limits</p><p>题型：证明</p></div></article>',
     '/mod/resource/view.php': '<a href="/pluginfile.php/11/mod_resource/content/1/intro.pdf">File</a>',
     '/mod/folder/view.php': '<a href="/pluginfile.php/12/mod_folder/content/1/tutorial.pdf">Practice</a>'
                             '<a href="/pluginfile.php/12/mod_folder/content/1/slides.pdf">Slides</a>',
     '/pluginfile.php/16/mod_resource/content/1/Guide.docx': handbook(),
     '/pluginfile.php/11/mod_resource/content/1/intro.pdf': handout('Large lecture'),
     '/pluginfile.php/12/mod_folder/content/1/slides.pdf': handout(),
     '/pluginfile.php/12/mod_folder/content/1/tutorial.pdf': handout()},
    {'/index.html': """
       <div class="ivu-card"><div class="ivu-card-body"><p>Fixture student</p>
          <button class="login-btn">Logout</button></div></div>
       <button class="paper-item">Past Exam Papers</button>
       <div role="search"><input type="search" placeholder="Module code"><button>Search</button></div>
       <div class="el-pagination"><button class="btn-next" hidden>Next page</button></div>
       <div id="matches"><a href="#/PaperDetail/1/demo/3">OTHER101 2025 Final</a></div>
       <script>
       if(!location.hash){
         location.hash='/index';
         document.querySelector('.paper-item').onclick=()=>window.open('/index.html#/Policy/EXAMXJTLU');
       }else if(location.hash==='#/Policy/EXAMXJTLU'){
         // A legacy opt-in exists on the first visit only. Subsequent
         // sign-ins erase site storage, leaving only the native decision.
         async function digest(value){
           const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
           return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');
         }
         document.body.innerHTML='';
         (async()=>{
           const key='ai-xue.etd.EXAMXJTLU.v1';
           if(!localStorage.getItem('fixture-visited')){
             const identity=await digest(['etd-account','Fixture student']);
             localStorage.setItem(key,await digest([identity,JSON.stringify(['Fixture terms',[]])]));
             localStorage.setItem('fixture-visited','1');
           }else localStorage.removeItem(key);
           document.body.innerHTML='<div class="policy"><div class="policy-title">User Agreement</div>'+
             '<div class="policy-content">Fixture terms</div><div class="policy-btn"><button class="ivu-btn">Agree</button></div></div>';
           document.querySelector('button').onclick=()=>{location.hash='/SearchDetail/EXAMXJTLU';location.reload();};
         })();
       }else if(location.hash.startsWith('#/PaperDetail/')){
         const year=location.hash.endsWith('/2')?'2025':'2023';
         document.body.innerHTML='<h2>MAT101 '+year+' Final</h2>';
         if(year==='2025'){
           document.body.innerHTML+='<table><tr><td>Semester</td><td>S1</td></tr><tr><td>Type</td><td>F</td></tr></table><button class="download-btn">Download</button>';
           document.querySelector('button').onclick=()=>location.href='/api/v1/File/doc/1/demo/2/paper-2025.pdf';
         }else document.body.innerHTML+='<a download href="/paper-2023.pdf">Download PDF</a>';
       }else document.querySelector('[role=search] button').onclick=()=>{
         if(document.querySelector('input').value==='CPT107'){
           document.querySelector('.btn-next').disabled=true;
           document.getElementById('matches').innerHTML='<span class="ivu-page-total">Total 0 item</span>';
           return;
         }
         if(document.querySelector('input').value==='BIO102'){
           document.getElementById('matches').textContent='No records';
           fetch('/lm-only-lookup');return;
         }
         if(document.querySelector('input').value!=='MAT101'||location.hash!=='#/SearchDetail/EXAMXJTLU')return;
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
       </script>""", '/api/v1/File/doc/1/demo/2/paper-2025.pdf': handout('Final 2025'), '/paper-2023.pdf': handout('Final 2023')},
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
        # A background return to e-Bridge must use the same school session.
        # Keep the separate password fixtures on their explicit sign-in form.
        if path == '/' and getattr(self.server, 'resume_session', False) and 'simulated_session=active' in self.headers.get('Cookie',''):
            html = self.server.pages['/student']
        if query.get('view') == ['registration']:
            html = ('<table><tr><th>Registration ID</th><td>Private student detail</td></tr>'
                    '<tr><th>XJTLU Programme Title(EN)</th><td>BSc Mathematics</td></tr></table>')
        if query.get('view') == ['expired']:
            self.server.routes.append('/outside-programme-window')
            return self.reply(b'', 'text/plain', 404)
        if query.get('view') == ['wrong']:
            return self.reply(b'', 'text/plain', 400)
        if path.endswith('SIW_FILE_LOAD.start_url'):
            course, title = ('MAT101', 'Calculus') if query.get('view') == ['current'] else ('CPT107', 'Introductory Calculus')
            html = ('<h2>Level 1 – Stage 2</h2><table><tr><th>Module Code</th><th>Module Title</th>'
                    '<th>Pre-Requisites</th><th>Semester</th></tr>'
                    f'<tr><td>{course}</td><td>{title}</td><td>WRONG101</td><td>1</td></tr></table>')
        if path=='/lm-only-lookup':
            return self.reply(b'', 'text/plain', 204)
        if path=='/course/view.php' and query.get('id')==['2']:
            self.server.routes.append('/unlisted-course')
            html='<div id="region-main">Course without a scheduled final</div>'
        if 'hidden' in query:
            return self.reply(b'Wrong sign-in link', 'text/plain', 400)
        if path in ('/auth/saml2/login.php','/index.html') and 'simulated_session=active' not in self.headers.get('Cookie',''):
            return self.reply(b'<form id="login">Verification needed</form>', 'text/html')
        if path == '/my' and 'simulated_session=active' in self.headers.get('Cookie',''):
            html = getattr(self.server, 'second_check', self.server.pages['/auth/saml2/login.php'])
        if path=='/mod/resource/view.php' and query.get('id')==['16']:
            self.send_response(303)
            self.send_header('Location','/pluginfile.php/16/mod_resource/content/1/Guide.docx')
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
            return self.reply(html, 'application/pdf' if path.endswith('.pdf') else 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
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
        # Local, disposable origin. No submitted values are sent to the server.
        fixture = SITES[0]['/university-login']
        SITES[0]['/university-login'] = """<div aria-hidden="true"><input placeholder="Search">
            <form action="/never-submit"><input id="user" name="username" required>
            <input type="password" autocomplete="new-password" id="secret" required>
            <input id="code" autocomplete="one-time-code">
            <button id="submit" type="button" onclick="location.assign('/student')">Sign in</button></form></div>"""
        profile = str(uuid.uuid4())
        try:
            for phase in ('save', 'restore'):
                if phase == 'restore':
                    servers[1].second_check = f'<script>location.assign("{origins[0]}/university-login?verify=lm")</script>'
                subprocess.run([RUNNER, *origins], cwd=temp, env=dict(env, AIXUE_PASSWORD_TEST=phase,
                    AIXUE_PASSWORD_PROFILE=profile), check=True, timeout=45)
        finally:
            SITES[0]['/university-login'] = fixture
            if hasattr(servers[1], 'second_check'):
                del servers[1].second_check
        servers[0].resume_session = True
        subprocess.run([RUNNER, *origins], cwd=temp, env=env, check=True, timeout=175)
        if env.get('AI_XUE_TEST_CAPTURE'):
            output = HERE.parent/'build'/'qa'
            output.mkdir(exist_ok=True)
            for state in ('timeout', 'closed', 'network', 'preview', 'settings'):
                name = f'school-{state}.png'
                shutil.copyfile(temp/name, output/name)
        for s in servers:
            unexpected = set(s.routes) - set(s.pages) - {'/lib/ajax/service.php','/lm-only-lookup'}
            assert not unexpected, unexpected
        assert servers[0].routes.count('/university-login') >= 2
        assert '/never-submit' not in servers[0].routes
        assert servers[0].routes.count('/urd/sits.urd/run/SIW_FILE_LOAD.start_url') >= 2
        assert set(servers[1].pages) <= set(servers[1].routes)
        assert servers[1].routes.count('/auth/saml2/login.php') >= 1
        assert servers[1].routes.count('/lib/ajax/service.php') >= 2
        assert servers[1].routes.count('/mod/forum/discuss.php') >= 4
        # BIO102 was outside the roster. It must not be queried on ETD.
        assert set(servers[2].routes) == set(servers[2].pages), servers[2].routes
        assert all(servers[2].routes.count(p)==1 for p in servers[2].pages if p.endswith('.pdf'))
        vault = temp/'知识库'
        assert len(list(vault.rglob('intro.pdf'))) == 1 and len(list(vault.rglob('tutorial.pdf'))) == 1
        assert len(list(vault.rglob('slides.pdf'))) == 1
        intro, = vault.rglob('intro.pdf')
        assert intro.stat().st_size > 15*1024*1024 and len(pypdf.PdfReader(intro).pages)==3
        assert servers[1].routes.count('/pluginfile.php/11/mod_resource/content/1/intro.pdf')==1
        assert len(list(vault.rglob('Guide.docx'))) == 1
        assert servers[1].routes.count('/pluginfile.php/16/mod_resource/content/1/Guide.docx') == 1
        assert len(list(vault.rglob('ETD/MAT101/*/*.pdf'))) == 2
        assert 'Limits' in (vault/'考试.json').read_text()
        data = json.loads((vault/'考试.json').read_text())
        papers = [r for r in data['resources'].values() if r['kind']=='paper']
        assert len(papers)==3 and {r['year'] for r in papers}=={'2023','2024','2025'}
        assert all(r['course']=='MAT101' for r in papers)
        assert any(r.get('paper_type')=='F' and r.get('semester')=='S1' for r in papers)
        assert sorted(r['download'] for r in papers)==['catalog','saved','saved']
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
