"""Exercise the actual child executable in two isolated launches with a restored exam and draft."""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import wave
from tempfile import TemporaryDirectory
from urllib.request import build_opener, ProxyHandler, Request

import pypdf


def _vault_snapshot(folder):
    root = Path(folder)/'知识库'
    result = {p.relative_to(root):hashlib.sha256(p.read_bytes()).digest() for p in root.rglob('*') if p.is_file()}
    assert Path('考试.json') in result and Path('备考.json') in result
    return result


def check(command, previous_command=None):
    http = build_opener(ProxyHandler({}))
    env = {k: v for k, v in os.environ.items() if k.upper() in (
        'HOME', 'TMPDIR', 'LANG', 'PATH', 'LC_ALL', 'SYSTEMROOT', 'APPDATA', 'LOCALAPPDATA',
        'TEMP', 'TMP', 'USERPROFILE', 'COMSPEC', 'PATHEXT')}
    with TemporaryDirectory() as temp:
        env['AI_XUE_DATA_HOME'] = temp
        for launch in range(2):
            active = previous_command if launch == 0 and previous_command else command
            process = subprocess.Popen(active, cwd=temp, env=env, stdout=subprocess.PIPE, stdin=subprocess.PIPE)
            try:
                port = int(process.stdout.readline())
                if launch == 0:
                    first = port
                assert first == port
                base = f'http://127.0.0.1:{port}'

                def request(path, data=None):
                    query = Request(base+path, data=json.dumps(data).encode() if data else None,
                                    headers={'Content-Type':'application/json', 'X-Study-App':'1'})
                    with http.open(query, timeout=45) as response:
                        if response.headers.get_content_type() == 'application/json':
                            return json.load(response)
                        return response.read()

                assert request('/api/health') == {'ready': True, 'app': 'ai-xue'}
                index = request('/').decode()
                assert '/desktop.js' in index and '/learning-home.js' not in index
                for asset in re.findall(r'(?:src|href)="(/[^"]+)"', index):
                    assert request(asset), asset
                assert request('/api/schools?q=xjtlu')['schools'][0]['id'] == '03zmrmn05'
                exams = request('/api/exams')
                if launch == 0:
                    study = request('/api/study')
                    assert not exams['exams'] and not study['courses']
                    abilities = study['capabilities']
                    if abilities.get('translate'):
                        hit = request('/api/reading/translate',{'text':'reflexive'})
                        assert hit['engine']=='ECDICT' and hit['text']
                        for sentence, target in [('What is the probability of this event?', 'zh'), ('这个函数有反函数吗？','en')]:
                            result = request('/api/reading/translate', {'text':sentence})
                            assert result['target']==target and result['text']!=sentence
                            assert re.search(r'[\u3400-\u9fff]' if target=='zh' else r'[A-Za-z]',result['text'])
                        print('PASS local dictionary and bidirectional sentence translation without an AI provider')
                    if abilities.get('pronounce'):
                        for sentence, lang in [('conditional probability','en'), ('条件概率','zh')]:
                            audio = request('/api/reading/pronounce',{'text':sentence})
                            assert audio['language']==lang
                            with wave.open(io.BytesIO(base64.b64decode(audio['audio']))) as clip:
                                assert clip.getnframes()>1000 and len(set(clip.readframes(200000)))>10
                        print('PASS English and Chinese speech generation, valid non-silent WAVs, no playback')
                    exams = request('/api/exams', {'fields':{'course':'MAT101','title':'Final'},'etag':exams['etag']})
                    duplicate = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                               cwd=temp,env=env,timeout=15)
                    assert duplicate.stdout.strip() == b'busy'
                exam, = exams['exams']
                key = exam['id']
                if launch == 0:
                    from pptx import Presentation
                    deck = Presentation()
                    for title in ('Relations', 'Functions'):
                        slide = deck.slides.add_slide(deck.slide_layouts[0])
                        slide.shapes.title.text = title
                    raw = io.BytesIO()
                    deck.save(raw)
                    asset = request('/api/exams/material', {
                        'exam_id':key, 'etag':exams['etag'],
                        'attachment':{'filename':'Lecture.pptx','file':base64.b64encode(raw.getvalue()).decode()}})
                    assert not request('/api/study')['courses']
                    if sys.platform == 'darwin' and Path('/Applications/LibreOffice.app/Contents/MacOS/soffice').is_file():
                        url = '/api/library/'+asset['id']+'/preview'
                        assert b'id="page-2"' in request(url)
                        assert request(url+'/pages/1').startswith(b'\x89PNG')
                        print('PASS slides imported without creating notes, converted and rendered page 2')
                bridge = Path(__file__).resolve().parents[2]/'tools'/'preparation_mcp.py'
                msg = {'jsonrpc':'2.0', 'id':1, 'method':'tools/call',
                       'params':{'name':'get_exam', 'arguments':{'exam_id':key}}}
                result = subprocess.run([sys.executable, str(bridge), '--desktop'],
                                        input=json.dumps(msg).encode()+b'\n', cwd=temp, env=env,
                                        capture_output=True, timeout=10, check=True)
                reply = json.loads(result.stdout)['result']
                assert not reply['isError'] and json.loads(reply['content'][0]['text'])['exam']['id']==key
                practice = request('/api/exams/'+key+'/practice')

                def action(name, **fields):
                    return request('/api/practice', dict(exam_id=key, action=name, etag=practice['etag'], **fields))

                if launch == 0:
                    pdf = pypdf.PdfWriter()
                    pdf.add_blank_page(width=540, height=720)
                    raw = io.BytesIO()
                    pdf.write(raw)
                    practice = action('upload', attachments=[{'filename':'sample.pdf',
                                      'file':base64.b64encode(raw.getvalue()).decode()}])
                    material, = practice['materials']
                    preview = '/api/preparation/files/'+material['id']+'/preview'
                    assert b'id="page-1"' in request(preview)
                    assert request(preview+'/pages/0').startswith(b'\x89PNG')
                    practice = action('paper', material_id=material['id'], paper={'title':'Test', 'sheet':2})
                    paper, = practice['papers']
                    start = {'paper_id':paper['id'], 'paper_version':paper['version'], 'minutes':5}
                    qid = paper['questions'][0]['id']
                    if previous_command:
                        practice = action('start', **start)
                        previous, = practice['drafts']
                        practice = action('submit', id=previous['id'], paper_version=paper['version'],
                                          answers={qid:'First attempt'}, review={qid:{'starred':True}}, index=0)
                        original, = practice['attempts']
                    practice = action('start', **start)
                    draft, = practice['drafts']
                    draft_id, exam_id = draft['id'], key
                    practice = action('draft', id=draft['id'], paper_version=paper['version'],
                                      answers={qid:'Synthetic answer'}, review={qid:{'starred':True}}, index=1)
                else:
                    draft, = practice['drafts']
                    assert draft['index'] == 1 and draft['answers'][qid] == 'Synthetic answer'
                    assert draft['id'] == draft_id and draft['paper_version'] == paper['version']
                    assert exam['id'] == exam_id and exam['course'] == 'MAT101'
                    assert practice['materials'][0]['id'] == material['id']
                    assert _vault_snapshot(temp) == saved, 'Reading the previous workspace rewrote existing data'
                    assert draft['review'][qid]['starred']
                    if previous_command:
                        print('PASS upgrade, previous exam, PDF, answer, mark and position restored without rewriting the vault')
                    practice = action('submit', **{k:draft[k] for k in ('id','paper_version','answers','review','index')})
                    assert not practice['drafts']
                    attempts = {a['id']:a for a in practice['attempts']}
                    assert attempts[draft_id]['answered'] == 1
                    assert attempts[draft_id]['questions'][0]['response'] == 'Synthetic answer'
                    if previous_command:
                        assert attempts[original['id']] == original
                        assert attempts[draft_id]['round'] == 2
                        practice = action('finish_review', attempt_id=original['id'])
                        note_id = practice['review_notes'][paper['id']]['id']
                        practice = action('finish_review', attempt_id=draft_id)
                        assert practice['review_notes'][paper['id']]['id'] == note_id
                        notes = request('/api/exams/'+key+'/notebook')['notes']
                        assert len(notes) == 1
                        assert all(a.get('reviewed_at') for a in practice['attempts'])
                        print('PASS previous answer sheet intact, both rounds reviewed into one notebook entry')
                print('PASS launch', launch+1, 'assets, directory, exam, desktop MCP, PDF, practice')
            finally:
                process.stdin.close()
                try:
                    assert process.wait(timeout=7) == 0
                finally:
                    if process.poll() is None:
                        process.kill()
                        process.wait()
                    process.stdout.close()
            if launch == 0:
                saved = _vault_snapshot(temp)
        print('PASS exclusive lock, draft recovery, submission and child shutdown')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--upgrade-from', type=Path, help='macOS service executable used to create the initial workspace')
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    check(args.command or [sys.executable, str(Path(__file__).resolve().parents[1]/'backend.py')],
          [str(args.upgrade_from.resolve())] if args.upgrade_from else None)
