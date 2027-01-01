"""Reproduce the release gallery with synthetic data and isolated agent-browser sessions."""
import argparse
import base64
from datetime import date, timedelta
import io
import json
import os
from pathlib import Path
import shlex
import signal
from contextlib import chdir
import struct
import subprocess
import sys
import tempfile
import threading
import uuid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SIZES = [(1280, 800), (1440, 900)]


def attachment(name, text):
    data = text if isinstance(text, bytes) else text.encode()
    return {'filename': name, 'file': base64.b64encode(data).decode()}


def original_paper():
    """A self-contained, typeset original without solutions or personal details."""
    from pypdf import PdfWriter
    from pypdf.generic import NameObject as N, DictionaryObject as D, DecodedStreamObject
    writer = PdfWriter()
    page = writer.add_blank_page(width=480, height=640)
    page[N('/Resources')] = D({N('/Font'): D({N('/F1'): D({
        N('/Type'): N('/Font'), N('/Subtype'): N('/Type1'), N('/BaseFont'): N('/Helvetica')})})})
    rows = [(590, 10, 'ADS102    /    SAMPLE EXAMINATION                                      2025 - 26'),
            (542, 24, 'Discrete Mathematics'), (515, 12, 'Practice paper    /    120 minutes'),
            (474, 11, 'Answer all questions. Show your reasoning for each step.'),
            (412, 15, '01    Relations'), (384, 12, 'Let A = {1, 2, 3} and let R be a relation on A.'),
            (360, 12, 'Write down a reflexive relation with exactly four pairs.'),
            (297, 15, '02    Functions'), (269, 12, 'Give an example of an injective function on the integers'),
            (245, 12, 'that is not surjective. Explain why your example works.'),
            (180, 15, '03    Probability'), (152, 12, 'Suppose P[A and B] = 0.12 and P[B] = 0.30.'),
            (128, 12, 'Find the probability of A conditional on B.'), (48, 10, 'END OF PAPER')]
    stream = DecodedStreamObject()
    commands = ['0.13 0.17 0.21 rg', '0.68 G 42 575 m 438 575 l S 42 71 m 438 71 l S']
    commands += [f'BT /F1 {size} Tf 42 {y} Td ({text}) Tj ET' for y, size, text in rows]
    stream.set_data('\n'.join(commands).encode('ascii'))
    page[N('/Contents')] = writer._add_object(stream)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def seed(app, *, test_agent=True):
    from exam_store import Exams
    from paper_store import Rounds
    from school_sync import HEADERS
    from tests.legacy_school import fixture
    store = Exams(vars(app))
    today = date.today()
    when = lambda n: (today + timedelta(days=n)).isoformat()
    for code, subject, days, start in [('EAP115', 'English for Academic Purposes', 0, '15:30'),
            ('MTH101', 'Calculus', 6, '13:00'), ('PHY102','Physics',6,'09:00'), ('ECO103', 'Microeconomics', 7, '09:00'),
            ('CPT111', 'Java Programming', 13, '15:30'), ('CCT105', 'Culture', -4, '10:00'),
            ('STA201', 'Statistics', 32, '09:00')]:
        title = {'EAP115':'写作考试','MTH101':'期末','ECO103':'期中','CPT111':'上机考试'}.get(code,'期末')
        store.save({'etag':store.view()['etag'], 'fields':{'course':code, 'title':title, 'module_title':subject,
                   'date':when(days), 'start':start, 'location':'教学楼 · 示例考场', 'duration':'120 分钟'}})
    store.save({'etag':store.view()['etag'], 'fields':{'course':'ADS102','title':'随堂测验','date':when(1),
                'scope':'Weeks 1–3','question_types':'3 MCQs','duration':'20 分钟','start':'13:30'}})
    snapshot = {
        'ebridge': {'headers': list(HEADERS), 'rows': [
            ['ADS102', 'Discrete Mathematics', when(3), '', '08:40', '09:00', '120 分钟', '教学楼 · 示例考场', '', '', '']]},
        'lm': {'courses':[{'shortname':'ADS102 · 离散数学', 'id':1, 'materials':[
            {'id':2,'kind':'resource','title':'Week 4 Lecture · Probability'},
            {'id':3,'kind':'resource','title':'Week 5 Tutorial · Counting'}],
            'notices':[
                {'id':4,'title':'期末考试范围与题型说明', 'updated':when(-1)+'T10:30:00+08:00',
                 'body':'同学们好，复习时请注意以下内容。\n\n考试范围：第 1–6 周，重点复习关系、函数与条件概率。\n'
                        '题型：8 道选择题、2 道填空题、1 道证明题\n考试占比：60%\n考试要求：闭卷，请携带学生证和黑色签字笔。\n\n'
                        '证明题要写明使用的定义和推理步骤。祝大家考试顺利！'},
                {'id':5,'title':'答疑时间调整', 'updated':when(-2), 'body':'本周答疑改到周五下午两点，请提前准备好问题。'}]}]},
        'etd':{'papers':[{'course':'ADS102','year':'2024','title':'ADS102 · Discrete Mathematics',
                         'route':'/PaperDetail/1/demo/2'}]}}
    changes = fixture(app, '/api/schools/preview', {'snapshot':snapshot})
    saved = fixture(app, '/api/schools/merge', {'snapshot':snapshot, 'etag':changes['etag'],
                  'revision':changes['revision'], 'selected':[r['id'] for r in changes['changes']]})
    exam = next(e for e in saved['exams'] if e['course']=='ADS102' and e['title']!='随堂测验')
    store.save({'id':exam['id'],'etag':saved['etag'],'fields':{'instructions':'优先练习 Tutorial 3 和 4。证明题写明定义与推理步骤。'}})
    saved=store.view()
    for row in saved['resources']:
        if row['kind'] != 'material':
            continue
        name, body = ('Week 4 Lecture.md', '# Conditional probability\n\nIf $P(B)>0$, then $P(A|B)=P(A\\cap B)/P(B)$.\n\n'
                      '## Example\n\nGiven $P(A\\cap B)=0.12$ and $P(B)=0.3$, find $P(A|B)$.') if 'Week 4' in row['title'] else (
                      'Week 5 Tutorial.md', '# Counting\n\nHow many ways can we choose three students from a group of six?')
        app.route_post('/api/schools/material', {'id':row['id'], 'etag':saved['etag'], 'attachment':attachment(name,body)})
    c = app.seed_unit_demo('concepts')
    first = c['active']
    app.write_text(app.folder(c['id'], '原始资料', c['source_file']),
        '# 关系与函数\n\nADS102　·　Week 3　·　Lecture\n\n## 1. 二元关系\n\n'
        '设 $A$ 和 $B$ 是两个集合。若 $R$ 是笛卡尔积 $A\\times B$ 的子集，就称 $R$ 为从 $A$ 到 $B$ 的一个二元关系。\n\n'
        '当 $(a,b)\\in R$ 时，记作 $aRb$。\n\n## 2. 关系的性质\n\n'
        '| 性质 | 判断条件 |\n| --- | --- |\n| 自反性 | 对任意 $a$，有 $aRa$ |\n'
        '| 对称性 | 若 $aRb$，则 $bRa$ |\n| 传递性 | 若 $aRb$ 且 $bRc$，则 $aRc$ |\n\n'
        '## 3. 课堂练习\n\n在集合 $A=\\{1,2,3\\}$ 上，写出“小于”关系，判断它是否具备上述三种性质。')
    app.course_command(c['id'], 'lesson', {'block_id':first})
    current = app.get_course(c['id'])
    from unittest.mock import patch
    # Keep the demonstration dialogue coherent, without billing a real provider.
    replies = ['在“小于”关系中，$(1,2)$ 表示 1 小于 2。交换后是 $(2,1)$，意思就变了。',
               '需要。两个位置分别代表起点和终点。只有对称关系才保证反过来的一对也在关系里。']
    with patch.object(app,'active_ai',return_value={'connected':True}),patch.object(app,'ask',side_effect=replies):
        app.chat(current, {'question':'为什么有序对里的两个元素不能交换？','block_id':first,'channel':'learning'})
        app.chat(current, {'question':'两个集合一样时，也需要保留顺序吗？','block_id':first,'channel':'learning'})
    app.course_command(c['id'], 'complete', {'block_id':first})
    for block in c['blocks'][1:]:
        app.course_command(c['id'], 'lesson', {'block_id':block['id']})
        app.course_command(c['id'], 'complete', {'block_id':block['id']})
    app.course_command(c['id'], 'finish', {'title':'关系与函数 · 学习笔记'})
    tutorial=app.seed_unit_demo('solutions')
    quiz=next(row for row in store.view()['exams'] if row['title']=='随堂测验')
    note=next(row['note'] for row in quiz['progress']['lessons'] if row['note'])
    store.review({'id':quiz['id'],'etag':store.view()['etag'],'reviewed':True,'notes':[note]})
    rounds = Rounds(vars(app))
    def act(action, **fields):
        ident = exam['id']
        return rounds.action(dict(exam_id=ident, action=action, etag=rounds.view(ident)['etag'], **fields))
    original, = act('upload', category='sample', attachments=[attachment('ADS102 Sample Paper.pdf', original_paper())])['materials']
    questions = [
        {'type':'single','prompt':'设集合 $A=\\{1,2,3\\}$，下列哪一个关系是自反的？',
         'options':['$\\{(1,1),(2,2),(3,3)\\}$','$\\{(1,2),(2,1)\\}$','$\\{(1,1),(2,2)\\}$','空关系'],
         'answer':[0],'explanation':'自反要求每个元素都与自己有关系，缺少任一对 $(x,x)$ 即不满足。'},
        {'type':'multiple','prompt':'下列哪些表达式定义了从实数集到实数集的函数？',
         'options':['$y=x$','$y=x^2$','$x=1$'],'answer':[0,1],'explanation':'每一个输入只能对应唯一一个输出。'},
        {'type':'blank','prompt':'已知 $P(A\\cap B)=0.12, P(B)=0.3$，求 $P(A|B)$。',
         'answer':['0.4'],'explanation':'代入条件概率公式。'},
        {'type':'written','prompt':'请说明反函数存在的条件，并举例。','explanation':'逐一确认单射与满射。'}]
    for i,q in enumerate(questions):
        q.update(section='A' if i<2 else 'B',topic=['关系的性质','函数','条件概率','函数'][i])
    paper, = act('paper',paper={'title':'2025 年期末卷','questions':questions})['papers']
    draft, = act('start', paper_id=paper['id'], paper_version=paper['version'], minutes=120)['drafts']
    ids = [q['id'] for q in paper['questions']]
    record, = act('submit',id=draft['id'],paper_version=paper['version'],
                  answers=dict(zip(ids, [[2],[0,1],'0.4','函数需要满足双射条件。'])),
                  review={ids[0]:{'starred':True,'marks':[
                      {'kind':'underline','quote':'设集合'}, {'kind':'doubt','quote':'自反','text':'是否每个元素都要检查？'}]},
                      ids[2]:{'marks':[{'kind':'translate','quote':'已知','text':'given'}]}},index=0)['attempts']
    act('cause', attempt_id=record['id'], question_id=ids[0], text='只检查了前两个元素，漏掉了最后一个。',
        target={'material_id':'source-'+c['id'],'version':app.file_store().snapshot(app.find_library_item('source-'+c['id']))})
    act('finish_review',attempt_id=record['id'])
    act('paper',paper={'title':'Tutorial 03 · 条件概率','category':'classroom','questions':[
        {'type':'single','prompt':'What is the conditional probability of A given B?',
         'context':'Suppose P(A ∩ B) = 0.12 and P(B) = 0.30.', 'section':'A', 'topic':'条件概率',
         'options':['0.04','0.4','0.7','0.9'],'answer':[1],'explanation':'计算 0.12 / 0.30 即可。'},
        {'type':'code','prompt':'Write a Python function to calculate conditional probability.',
         'language':'Python','template':'def conditional(joint, given):\n    ','topic':'条件概率'},
        {'type':'math','prompt':'证明事件独立时，条件概率等于原概率。','topic':'独立性'}]})
    act('paper',material_id=original['id'],paper={'title':'老师样卷 A','sheet':3})
    if test_agent:
        app.route_post('/api/ai/connect', {'agent':'codex'})
    else:
        from desktop.tests.agent_peer import example_set
        from unittest.mock import patch
        classroom, = (row for row in rounds.view(exam['id'])['papers'] if row.get('category')=='classroom')
        def synthetic(messages, **kwargs):
            request = json.loads(messages[-1]['content'])
            if request['requested']=={'written':1}:
                return {'title':'离散数学 · 证明题仿真','basis':'体验版示例。参考期末卷证明题与函数章节。',
                        'questions':[{'type':'math','prompt':'设 $f$ 和 $g$ 都是双射。证明 $g \\circ f$ 是双射，并写出它的逆函数。',
                         'explanation':'先证复合映射是单射和满射，再验证 $f^{-1} \\circ g^{-1}$ 是双侧逆。','topic':'函数复合',
                         'source_ids':['exam',paper['id']],'evidence':'期末卷第 4 题 · 逆函数'}]}
            data = example_set(request)
            return {**data,'basis':'体验版示例。'+data['basis']}
        with patch.object(app,'ask',side_effect=synthetic):
            act('simulate',mode='fresh',section='written',sample_ids=[paper['id']])
            act('shelf',paper_ids=[classroom['id']])
            act('simulate',mode='mix',section='choice',sample_ids=[paper['id']],classroom_ids=[classroom['id']],add_to_shelf=True)
    # Several distinct papers per source. Same-year sittings remain independent.
    examples = [
        ('past', '2025 年补考卷', [
            {'type':'single','prompt':'集合 $A$ 和 $B$ 分别有 8 和 5 个元素，并集有 10 个元素。求交集大小。',
             'options':['2','3','5','13'],'answer':[1],'topic':'容斥原理','explanation':'交集大小为 $8+5-10=3$。'},
            {'type':'blank','prompt':'4 个元素的集合有多少个子集？','answer':['16'],'topic':'集合'},
            {'type':'written','prompt':'说明为什么一个集合的恒等关系一定是等价关系。','topic':'二元关系'}]),
        ('past', '2024 年期末卷', [
            {'type':'single','prompt':'How many bijections exist between two sets of size 4?',
             'options':['4','12','16','24'],'answer':[3],'topic':'双射','explanation':'依次选择四个互异的像，共 $4!=24$ 种。'},
            {'type':'blank','prompt':'若 $A$ 与 $B$ 独立，且 $P(A)=0.5,P(B)=0.2$，求 $P(A\\cap B)$。','answer':['0.1']},
            {'type':'written','prompt':'举例说明一个函数可以是满射，但不是单射。'}]),
        ('sample', '老师样卷 B', [
            {'type':'single','prompt':'下列哪个条件能保证一个函数既是单射又是满射？',
             'options':['定义域是无限集','存在双侧逆函数','值域只有一个元素','所有输入的像都相同'],'answer':[1]},
            {'type':'written','prompt':'用集合语言证明，两个单射的复合仍为单射。','topic':'函数复合'}]),
        ('classroom', 'Tutorial 05 · 计数', [
            {'type':'blank','prompt':'How many ways can we choose three students from a group of six?',
             'answer':['20'],'explanation':'$\\binom{6}{3}=20$。','topic':'组合'}])]
    for category, title, rows in examples:
        act('paper',paper={'category':category,'title':title,'questions':rows})
    return exam['id'], 'source-'+c['id'], 'source-'+tutorial['id']


def make_sample(target):
    """Generate the optional Mac sample from scratch, without credentials or a selected AI."""
    root=target.resolve()
    root.mkdir(mode=0o700,exist_ok=False)
    with tempfile.TemporaryDirectory(prefix='aixue-example-') as temporary:
        config=Path(temporary).resolve()
        os.environ.update(STUDY_VAULT=str(root/'知识库'), STUDY_CONFIG_DIR=str(config),
                          AI_XUE_DATA_HOME=str(root), PATH='/usr/bin:/bin:/usr/sbin:/sbin')
        sys.path.insert(0,str(ROOT))
        import server as app
        if app.VAULT.resolve()!=root/'知识库' or not app.CONFIG.resolve().is_relative_to(config):
            raise RuntimeError('Example storage was not isolated')
        app.initialize()
        seed(app,test_agent=False)
        if app.active_ai()['connected'] or list(root.iterdir())!=[root/'知识库']:
            raise RuntimeError('Unexpected sample data')
        for item in root.rglob('*'):
            if item.is_symlink() or (item.is_file() and any(token.encode() in item.read_bytes() for token in
                    (str(root),str(config),str(Path.home()),str(ROOT)))):
                raise RuntimeError('Unportable sample file: '+str(item.relative_to(root)))


def serve_demo(*, live=False):
    """This child processes only throwaway data and an offline protocol peer."""
    root = Path.cwd().resolve()
    assert root.name.startswith('aixue-preview-') and root != ROOT
    os.environ.update(STUDY_VAULT=str(root/'vault'), STUDY_CONFIG_DIR=str(root/'config'),
                      AI_XUE_DATA_HOME=str(root/'app'))
    for name in ['codex', 'claude']:
        path = root/name
        cmd = shlex.join([sys.executable, '-I', str(HERE/'agent_peer.py')])
        path.write_text('#!/bin/sh\n'+('exec '+cmd+' "$@"\n' if name=='codex' else 'exit 1\n'))
        path.chmod(0o700)
    os.environ['PATH'] = str(root)+':/usr/bin:/bin:/usr/sbin:/sbin'
    sys.path.insert(0,str(ROOT))
    import server as app
    import ai_services
    assert app.VAULT.resolve().is_relative_to(root) and app.CONFIG.resolve().is_relative_to(root)
    assert all(Path(ai_services.executable(k)) == root/k for k in ['codex','claude'])
    app.initialize()
    service = app.ThreadingHTTPServer(('127.0.0.1',0),app.Handler)
    thread = threading.Thread(target=service.serve_forever,daemon=True)
    thread.start()
    try:
        if live:
            stopped = threading.Event()
            signal.signal(signal.SIGTERM, lambda *_: stopped.set())
            seed(app)
            print(f'http://127.0.0.1:{service.server_port}/', flush=True)
            print('AI 学 · 模拟资料，刷新即可查看网页改动。按 Ctrl+C 结束。', file=sys.stderr)
            stopped.wait()
            return
        print(service.server_port,flush=True)
        if sys.stdin.readline().strip()=='seed':
            print(json.dumps(seed(app)),flush=True)
            sys.stdin.readline()
    finally:
        service.shutdown()
        service.server_close()
        thread.join()


class Browser:
    def __init__(self, launcher, output, size):
        self.command = [launcher, '--session', 'aixue-visual-'+uuid.uuid4().hex[:10]]
        self.output, self.size = output, size
        self.width, self.height = size
        self.frames = []

    def run(self, *args):
        process = subprocess.run([*self.command,*map(str,args)],timeout=28, text=True,
            env={**os.environ, 'AGENT_BROWSER_DEFAULT_TIMEOUT':'8500'}, capture_output=True)
        if process.returncode:
            raise RuntimeError(f'{args[0]} {str(args[1:])[:150]} {process.stderr[:250]}')
        return process.stdout.strip()

    def wait(self, expr):
        self.run('wait','--fn',expr)

    def evaluate(self, script):
        return self.run('eval',script)

    def click(self, selector, wait=None):
        self.run('click',selector)
        if wait:
            self.wait(wait)

    def check(self, expr):
        if self.evaluate(f'Boolean({expr})')!='true':
            raise AssertionError(expr)

    def shot(self, key):
        print(self.width,key,flush=True)
        self.run('mouse','move',1,1)
        self.evaluate('document.fonts.ready.then(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))))')
        self.check('document.documentElement.scrollWidth===innerWidth && document.documentElement.scrollHeight===innerHeight')
        self.check('document.querySelector(".desktop-status").getBoundingClientRect().height===24')
        self.check('document.querySelector(".desktop-status").getBoundingClientRect().bottom===innerHeight')
        self.check('!document.querySelector(".total-count,.review-index,.desk-drop")')
        self.wait('!document.querySelector("#toast.visible") && getComputedStyle(document.querySelector("#toast")).opacity==="0"')
        path=self.output/f'{self.width}-{key}.png'
        self.run('screenshot',path)
        assert struct.unpack('>II',path.read_bytes()[16:24])==self.size
        self.frames.append(key)

    def details(self, capture=False):
        """Exam tabs must never navigate or re-create the document below the dialog."""
        self.check('Array.from(document.querySelectorAll(".desk-tabs button"),el=>el.innerText).join(",")==="学习,练习,笔记"')
        self.evaluate('window.beforeDetails={hash:location.hash,view:S.view,body:document.querySelector(".desk-body"),area:document.querySelector(".desk-tabs [aria-current]")};true')
        self.click('.exam-switch [data-desk=info]','document.querySelector("#modal[open] .exam-info")')
        self.check('Array.from(document.querySelectorAll("#modal [role=tab]"),el=>el.innerText).join(",")==="考试大纲,老师提醒"')
        self.evaluate('window.detailsTop=document.querySelector(".exam-schedule").getBoundingClientRect().top')
        for tab,shot in [('assessment','assessment'),('notices','notices')]:
            if tab!='assessment':
                self.click('#exam-tab-'+tab)
            self.check(f'document.querySelector("#modal [role=tab][aria-selected=true]").id==="exam-tab-{tab}"')
            self.check(f'document.querySelector("#modal [role=tabpanel]:not([hidden])").id==="exam-panel-{tab}"')
            self.check('document.querySelectorAll("#modal [role=tabpanel]:not([hidden])").length===1')
            self.check('document.querySelector(".exam-schedule").getBoundingClientRect().top===window.detailsTop')
            self.check('Array.from(document.querySelectorAll("#modal[open],.exam-info,[role=tabpanel]:not([hidden])")).every(e=>e.scrollWidth<=e.clientWidth+1)')
            self.check('location.hash===beforeDetails.hash && S.view===beforeDetails.view && beforeDetails.area===document.querySelector(".desk-tabs [aria-current]")')
            if capture:
                self.shot(shot)
        if capture:
            self.check('document.querySelector("#exam-panel-notices").textContent.includes("祝大家考试顺利！")')
            self.click('.teacher-post summary')
            self.evaluate('var p=document.querySelector("#exam-panel-notices");p.scrollTop=100;window.noticeTop=p.scrollTop')
            self.click('#exam-tab-assessment')
            self.run('press','ArrowLeft')
            self.check('document.activeElement.id==="exam-tab-notices" && document.querySelector(".teacher-post[open]") && document.querySelector("#exam-panel-notices").scrollTop===noticeTop')
            self.click('.teacher-post [data-desk=evidence]')
            self.check('document.querySelector("#exam-evidence-form textarea").value.includes("祝大家考试顺利！")')
            self.click('#exam-evidence-form [data-action=close-modal]','document.querySelector("#modal[open] #exam-panel-notices:not([hidden]) .teacher-post[open]")')
            self.run('press','ArrowLeft')
            self.click('.exam-detail-bar [data-desk=edit]')
            self.click('#exam-form [data-action=close-modal]','document.querySelector("#modal[open] #exam-panel-assessment:not([hidden])")')
            self.run('press','Home')
            self.check('document.querySelector("#exam-tab-assessment[aria-selected=true]")')
        self.click('#modal .modal-head [data-action=close-modal]','!modal.open')
        self.check('location.hash===beforeDetails.hash && S.view===beforeDetails.view && beforeDetails.body===document.querySelector(".desk-body")')

    def calendar_controls(self):
        self.check('Array.from(document.querySelectorAll(".calendar-period button"),b=>b.dataset.step||b.dataset.desk).join(",")==="-1,today,1"')
        self.check('Array.from(document.querySelectorAll(".calendar-period button"),b=>b.getBoundingClientRect()).every((r,i,a)=>!i || (Math.abs(r.left-a[i-1].right)<=1 && r.top===a[i-1].top))')

    def milestones(self):
        self.check('Array.from(document.querySelectorAll(".calendar-week[data-window] [data-days-left]"),b=>b.dataset.daysLeft).join(",")==="1,3,7"')
        self.check('new Set(Array.from(document.querySelectorAll(".calendar-week[data-window] [data-days-left]"),b=>getComputedStyle(b).backgroundColor)).size===3')
        self.check('Array.from(document.querySelectorAll(".calendar-week[data-window] .cell-date")).every(b=>{const days=StudyDesktop.distance(b.dataset.date); const count=b.querySelector("[data-days-left]"); return count?Number(count.dataset.daysLeft)===days && count.getBoundingClientRect().width>0 && count.innerText.trim()===days+" 天":![1,3,7].includes(days)})')
        self.check('!document.querySelector(".calendar-canvas").innerText.match(/明天|天后|已结束/)')
        if self.width>680:
            self.check('Array.from(document.querySelectorAll(".month-cell")).every(n=>getComputedStyle(n).backgroundColor==="rgb(255, 255, 255)")')

    def calendar_scroll(self, exam=None):
        self.evaluate('window.initialGrid=document.querySelector(".exam-month-grid").dataset.start;window.initialTitle=document.querySelector(".calendar-canvas h2").innerText;window.controlLeft=document.querySelector(".calendar-period").getBoundingClientRect().left')
        self.run('mouse','move',self.width//2,self.height//2)
        grid='document.querySelector(".exam-month-grid")'
        if self.width<=680:
            self.evaluate(f'{grid}.scrollTop={grid}.scrollHeight')
        self.run('mouse','wheel',self.height)
        self.wait(f'{grid}.dataset.start>window.initialGrid && document.querySelector(".calendar-canvas h2").innerText!==window.initialTitle')
        self.check('Math.abs(document.querySelector(".calendar-period").getBoundingClientRect().left-window.controlLeft)<1')
        self.run('mouse','wheel',-self.height)
        self.wait(f'{grid}.dataset.start===window.initialGrid && document.querySelector(".calendar-canvas h2").innerText===window.initialTitle')
        if self.width>680:
            self.check('document.querySelectorAll(".calendar-week").length<=11')
            self.run('mouse','wheel',-self.height)
            self.wait(f'{grid}.dataset.start<window.initialGrid')
        self.click('.today-jump')
        self.wait(f'{grid}.dataset.start===window.initialGrid && StudyDesktop.data.anchor===StudyDesktop.day()')
        if exam and self.width>680:
            self.run('mouse','move',self.width//2,self.height//2)
            self.run('mouse','wheel',-85)
            self.wait('Math.abs(StudyDesktop.data.calendarWindow.fraction)>0.01 || StudyDesktop.data.anchor!==StudyDesktop.day()')
            self.evaluate('window.weekTop=()=>document.querySelector(`[data-monday="${window.initialGrid}"]`).getBoundingClientRect().top;window.originalTop=window.weekTop()')
            self.click(f'.day-exam[data-exam="{exam}"]','S.view==="materials" && !StudyDesktop.data.pending')
            self.click('[data-desk=calendar]','S.view==="calendar" && !StudyDesktop.data.pending')
            self.check('Math.abs(window.weekTop()-window.originalTop)<1.1')
            self.click('.today-jump')
        print('PASS vertical navigation, today and calendar position',flush=True)

    def open_grouping(self):
        self.click('.file-order summary','document.querySelector(".file-order[open]")')
        self.check('(()=>{const m=document.querySelector(".file-order>div").getBoundingClientRect(),d=document.querySelector(".side-directory").getBoundingClientRect();return m.left>=d.left && m.right<=d.right && m.bottom<innerHeight})()')
        self.check('!document.querySelector("[data-file-order=course]")')

    def lesson_directory(self):
        self.open_grouping()
        self.check('ExamFiles.order("lessons").join(",")==="week"')
        self.click('[data-file-order=type]')
        self.check('document.querySelector(".file-order[open]") && document.querySelectorAll(".tree-folder .tree-folder").length===4')
        self.check('Array.from(document.querySelectorAll(".tree-scroll>.tree-folder>summary"),s=>s.innerText.trim()).join(",")==="Week 3,Week 4,Week 5"')
        self.shot('file-order')
        self.run('drag','[data-file-order=type]','[data-file-order=week]')
        self.check('ExamFiles.order("lessons").join(",")==="type,week"')
        self.run('press','Alt+ArrowDown')
        self.check('ExamFiles.order("lessons").join(",")==="week,type"')
        self.click('[data-file-order=week]')
        self.click('[data-file-order=week]')
        self.check('ExamFiles.order("lessons").join(",")==="type,week"')
        self.check('Array.from(document.querySelectorAll(".tree-scroll>.tree-folder>summary"),s=>s.innerText.trim()).join(",")==="Lecture,Tutorial"')
        self.run('press','Escape')
        self.click('.tree-scroll>.tree-folder:first-child>summary')
        self.run('fill','#directory-search','Week 3')
        self.check('!document.querySelector(".tree-folder") && document.querySelectorAll(".lesson-item").length===2')
        self.run('fill','#directory-search','')
        self.check('!document.querySelector(".tree-scroll>.tree-folder").open && document.querySelector(".tree-scroll>.tree-folder:last-child").open')
        self.click('.tree-scroll>.tree-folder:first-child>summary')
        self.open_grouping()
        self.click('[data-file-order=type]')
        self.click('[data-file-order=week]')
        self.check('!document.querySelector(".tree-folder") && document.querySelectorAll(".lesson-item").length===4')
        self.click('[data-file-order=week]')
        self.run('press','Escape')
        self.check('!document.querySelector(".file-order[open]") && document.querySelectorAll(".tree-folder").length===3')
        print('PASS ordered classification, collapse, flat search and flat view',flush=True)

    def notebook_directory(self):
        self.check('ExamFiles.order("notes").join(",")==="folder,week" && document.querySelectorAll(".book-branch .tree-folder").length===1')
        self.click('[data-book=edit]','document.querySelector("#memo-content")')
        self.evaluate('window.editBox=document.querySelector("#memo-content");window.originalText=editBox.value;editBox.value+="草稿";editBox.dispatchEvent(new Event("input",{bubbles:true}));true')
        self.open_grouping()
        for key in ('folder','week'):
            self.click('[data-file-order='+key+']')
        self.check('!document.querySelector(".tree-folder,.book-folder") && document.querySelectorAll(".book-leaf").length===2')
        self.click('[data-file-order=folder]')
        self.click('[data-file-order=week]')
        self.click('[data-file-order=type]')
        self.check('document.querySelector(".book-branch .tree-folder .tree-folder>summary").innerText.includes("Lecture")')
        self.check('!document.querySelector(".book-branch:has([data-id=review]) .tree-folder")')
        self.click('[data-file-order=type]')
        self.run('fill','#notebook-search','关系')
        self.check('!document.querySelector(".book-folder,.tree-folder") && document.querySelectorAll(".book-leaf").length===1')
        self.run('fill','#notebook-search','')
        self.check('document.querySelectorAll(".book-folder").length===2 && editBox===document.querySelector("#memo-content") && editBox.value===originalText+"草稿"')
        self.evaluate('editBox.value=originalText;editBox.dispatchEvent(new Event("input",{bubbles:true}));true')
        self.click('[data-book=cancel]','!document.querySelector("#memo-content")')
        print('PASS folder arrangement keeps unsaved edits and original links',flush=True)

    def audit(self, process):
        query='document.querySelector'
        self.run('set','viewport',*self.size)
        origin='http://127.0.0.1:'+str(int(process.stdout.readline()))+'/'
        self.run('open',origin)
        self.wait('window.StudyDesktop && document.querySelector(".calendar-bar")')
        self.check('!document.querySelector(".calendar-bar [data-desk=school],.calendar-bar [data-desk=settings]")')
        self.check('document.querySelector(".calendar-bar").innerText.includes("从学校同步") && document.querySelector(".calendar-bar").innerText.includes("添加考试") && !document.querySelector(".calendar-bar [data-desk=agenda]")')
        self.shot('empty-calendar')
        self.click('.calendar-bar [data-desk=check]',f'{query}("#school-dialog [data-school=manage]")')
        self.check('!document.querySelector("#school-dialog [data-school=retry]")')
        self.shot('browser')
        self.click('#school-dialog [data-school=manage]',f'{query}("#school-query")')
        self.run('fill','#school-query','西浦')
        self.wait(f'{query}("[data-school=select]")')
        self.check('!document.querySelector("#school-dialog").open && document.body.innerText.includes("选择学校后")')
        self.shot('select-school')
        self.click('[data-school=select]','StudyDesktop.data.data.preferred_school && document.querySelector("#school-settings [data-school=manual]")')
        self.click('#school-settings [data-school=manual]','document.querySelector("#exam-form[data-new]")')
        self.check('Array.from(document.querySelectorAll("#exam-form [name]"),input=>input.name).join(",")==="course,title,date" && document.querySelectorAll("#exam-form :required").length===2')
        self.shot('add-exam')
        self.click('#exam-form [data-action=close-modal]','!document.querySelector("#modal").open')
        process.stdin.write('seed\n')
        process.stdin.flush()
        exam,source,tutorial = json.loads(process.stdout.readline())
        self.run('reload')
        self.wait('document.querySelector(".month-cell .day-exam") && S.settings.connected')
        self.check('document.querySelectorAll(".calendar-week[data-window] .month-cell").length===28 && !document.querySelector(".exam-now,.countdowns")')
        self.check('Array.from(document.querySelectorAll(".day-exams .day-exam")).every(row=>row.querySelectorAll("[role=progressbar]").length===1)')
        self.check('Array.from(document.querySelectorAll(".day-exams:has(>button)")).every(n=>n.scrollHeight<=n.clientHeight+1)')
        self.check('document.querySelector(".day-exams:has(>.day-exam:nth-child(2))")')
        self.check('Array.from(document.querySelectorAll(".day-exam strong")).every(n=>n.scrollWidth<=n.clientWidth+1)')
        self.calendar_controls()
        self.milestones()
        self.shot('four')
        self.calendar_scroll(exam)
        if self.width==1280:
            self.run('set','viewport',390,844)
            self.wait('!document.querySelector(".calendar-track.virtual")')
            self.check('StudyDesktop.data.anchor===StudyDesktop.day()')
            self.milestones()
            self.run('set','viewport',*self.size)
            self.wait('document.querySelector(".calendar-track.virtual")')
            self.check('StudyDesktop.data.anchor===StudyDesktop.day()')
            self.milestones()
        if self.width<=820:
            self.compact(exam)
            return self.verify()
        self.click('[data-desk=agenda]', 'document.querySelector(".countdown-entry")')
        self.check('Array.from(document.querySelectorAll("[data-agenda] [data-days-left]"),b=>b.dataset.daysLeft).join(",")==="1,3,7"')
        self.shot('agenda')
        self.check('document.querySelector(".desktop-status").innerText.includes("Codex CLI 已连接")')
        self.check('document.querySelector(".desktop-status").innerText.includes("上次同步")')
        self.check('Array.from(document.querySelectorAll(".countdown-entry")).every(row=>row.querySelectorAll("[role=progressbar]").length===1)')
        self.check('StudyDesktop.data.data.exams.filter(e=>e.course==="ADS102").length===2')
        self.click('[data-desk=formula]', 'document.querySelector("#modal[open]")')
        self.shot('formula')
        self.click('#modal [data-action=close-modal]')
        for mode, target in [('month','.day-exam'),('day','.timeline-event'),('week','.timeline-event'),('year','.year-day[data-exam]')]:
            self.click('.calendar-segments summary')
            self.click('.calendar-segments [data-mode='+mode+']',f'StudyDesktop.data.mode==="{mode}"')
            self.calendar_controls()
            if mode=='month':
                self.calendar_scroll()
            self.check('document.querySelectorAll(".calendar-segments button").length===5')
            self.check('document.querySelector(".calendar-canvas [aria-current=date]")')
            self.check('Array.from(document.querySelectorAll(".month-cell,.time-lane,.year-cell")).every(el=>getComputedStyle(el).backgroundColor==="rgb(255, 255, 255)")')
            if mode in ['day','week']:
                self.check('document.querySelector(".clock-now").innerText.includes(":") && document.querySelector(".now-line")')
                self.check(f'document.querySelectorAll(".time-lane").length==={7 if mode=="week" else 1}')
            if mode=='year':
                self.check('document.querySelectorAll(".year-month").length===12')
            self.shot(mode)
            self.click('.calendar-period [data-step="1"]')
            self.check('StudyDesktop.data.anchor!==StudyDesktop.day()')
            self.click('.calendar-period [data-step="-1"]')
            self.check('StudyDesktop.data.anchor===StudyDesktop.day()')
            self.click('.calendar-period [data-step="-1"]')
            self.click('.calendar-period [data-desk=today]')
            self.check('StudyDesktop.data.anchor===StudyDesktop.day()')
            self.evaluate(f'window.openedExam={query}(".calendar-canvas {target}").dataset.exam;{query}(".calendar-canvas {target}").click()')
            self.wait('S.view==="materials" && StudyDesktop.data.examId===window.openedExam && !StudyDesktop.data.pending')
            self.click('[data-desk=calendar]','S.view==="calendar" && !StudyDesktop.data.pending')
        self.click('.calendar-segments summary')
        self.click('.calendar-segments [data-mode=four]')
        self.click('.desktop-status [data-desk=ai]',f'{query}(".agent-list")')
        self.shot('ai')
        self.click('[data-preference=school]',f'{query}(".school-brand")')
        self.shot('school')
        self.click('[data-preference=templates]',f'{query}(".template-prompt")')
        self.shot('templates')
        self.click('[data-stage=notes_prompt]',f'{query}("[data-template-field=notes_prompt]")')
        self.shot('notes-prompt')
        self.click('[data-template-action=desktop-rules]',f'{query}("#template-type-rules select")')
        self.shot('defaults')
        self.click('[data-preference=back]')
        self.click('.calendar-bar [data-desk=check]',f'{query}("#school-dialog [data-school=manual]")')
        self.check('!document.querySelector("#sync-step,#school-dialog [data-school=retry]") && document.querySelector("#school-dialog").innerText.includes("普通浏览器")')
        self.click('#school-dialog [data-school=manual]','!document.querySelector("#school-dialog").open && document.querySelector("#exam-form[data-new]")')
        self.click('#exam-form [data-action=close-modal]','!document.querySelector("#modal").open')
        self.evaluate('document.querySelector(".day-exam[data-exam="+CSS.escape(StudyDesktop.data.data.exams.find(e=>e.title==="随堂测验"&&e.course==="ADS102").id)+"]").click()')
        self.wait('S.view==="materials" && !StudyDesktop.data.pending')
        self.click('.exam-switch [data-desk=info]')
        self.click('#exam-tab-notices')
        self.check('document.querySelector(".other-notices:not([open]) .teacher-post") && !document.querySelector("#exam-panel-notices > .teacher-post")')
        self.click('.other-notices > summary')
        self.click('.other-notices .teacher-post summary')
        self.shot('other-notices')
        self.evaluate('document.querySelector(".other-notices .teacher-post[open] [data-desk=evidence]").scrollIntoView({block:"center"})')
        self.click('.teacher-post [data-desk=evidence]')
        self.click('#exam-evidence-form button.primary','document.querySelector("#evidence-list input")')
        self.check('document.querySelector("#exam-evidence-choices select").selectedOptions[0].innerText.includes("期末") && !document.querySelector("#entry-warning").hidden && !document.querySelector("#evidence-list input:checked") && document.querySelector("#exam-evidence-choices button.primary").disabled')
        self.shot('other-preview')
        self.click('#modal .modal-head [data-action=close-modal]','document.querySelector("#modal[open] #exam-panel-notices .other-notices[open]")')
        self.click('#modal .modal-head [data-action=close-modal]','!modal.open')
        self.click('[data-desk=calendar]','S.view==="calendar" && !StudyDesktop.data.pending')
        self.click(f'.day-exam[data-exam="{exam}"]','S.view==="materials" && !StudyDesktop.data.pending')
        ready='!StudyDesktop.data.pending && !S.busy'
        def area(name):
            view='["note","memo","notebook"].includes(S.view)' if name=='notebook' else 'S.view==="'+name+'"'
            self.click('.desk-bar [data-desk='+name+']', view+' && '+ready)
        def back(name):
            area(name)
        def close():
            self.click('#modal [data-action=close-modal]', '!document.querySelector("#modal").open')
        def add(category):
            self.click('[data-room=addPaper]', 'document.querySelector("#sheet-picker:not([hidden])")')
            self.click('[data-room=category][data-key='+category+']', 'document.querySelector(".source-back")')
        def choose_paper(title):
            self.evaluate(f'Array.from(document.querySelectorAll("[data-room=selectPaper]")).find(b=>b.innerText.includes({json.dumps(title)})).click()')
            self.wait('document.querySelector(".paper-stage h1")?.innerText.includes('+json.dumps(title)+') && '+ready)
        self.check('!document.querySelector(".exam-next,.exam-rail,#modal[open] .exam-info")')
        self.details(capture=True)
        self.click('.exam-switch [data-desk=info]')
        self.click('#exam-tab-notices')
        self.click('.exam-detail-bar [data-desk=evidence]')
        self.run('fill','#exam-evidence-form textarea','考试范围：第 1–6 周\n题型：8 道选择题、2 道填空题、1 道证明题\n复习建议：重点看 Tutorial 3 和 Tutorial 4。')
        self.click('#exam-evidence-form button.primary','document.querySelector("#evidence-list input")')
        self.shot('evidence')
        self.click('#modal .modal-head [data-action=close-modal]','document.querySelector("#modal[open] #exam-panel-notices:not([hidden])")')
        close()
        area('materials')
        self.check('document.querySelector("#study-chat-question") && !document.querySelector(".lesson-document")')
        self.shot('study-chat')
        self.click('[data-study-chat=files]','document.querySelector(".lesson-directory")')
        self.check('document.querySelectorAll(".lesson-item").length===4 && document.querySelectorAll("[data-desk=import]").length===1')
        self.check('!document.querySelector("[data-filter]")')
        self.check('document.querySelector(".goal-meter").innerText.includes("已复习 0/4")')
        self.shot('materials')
        self.lesson_directory()
        self.click('.lesson-options summary')
        self.click('[data-study=scope]','document.querySelectorAll("#lesson-scope input").length===4')
        self.run('uncheck','#lesson-scope label:last-child input')
        self.check('document.querySelector(".lesson-scope-head").innerText.includes("3 份")')
        self.shot('lesson-scope')
        self.click('#lesson-scope [type=submit]','!document.querySelector("#modal").open && document.querySelectorAll(".lesson-item").length===3')
        self.click('.lesson-options summary')
        self.click('[data-study=scope]','document.querySelectorAll("#modal[open] #lesson-scope input:checked").length===3')
        self.click('.lesson-scope-head button')
        self.click('#lesson-scope [type=submit]','!document.querySelector("#modal").open && document.querySelectorAll(".lesson-item").length===4')
        self.click('[data-study=filters]')
        self.check('Array.from(document.querySelectorAll("[data-filter]"),s=>s.dataset.filter).join(",")==="week,type,status"')
        self.run('select','[data-filter=week]','3')
        self.run('select','[data-filter=type]','Tutorial')
        self.check('document.querySelectorAll(".lesson-item").length===1')
        self.shot('filters')
        self.click('[data-study=clear]')
        self.click('.lesson-item:has([data-study=receipt]) .lesson-open','S.view==="note" && '+ready)
        self.click(f'[data-study=source][data-id="{source}"]','document.querySelector(".original-document .source-markdown .katex")')
        self.check('!document.querySelector(".exam-rail,.desk-directory,[data-desk=tree]")')
        self.click('[data-desk=return-note]','S.view==="note" && '+ready)
        area('materials')
        self.click('[data-study=select][aria-current=page]')
        self.click(f'.lesson-focus [data-study=source][data-id="{tutorial}"]','document.querySelector(".original-document .source-markdown") && '+ready)
        self.check('document.querySelector("[data-study=begin]").innerText.includes("返回学习")')
        self.shot('original')
        self.click('[data-study=begin]', 'document.querySelector(".status-panel") && !S.busy')
        self.check('!document.querySelector(".learning-source,.exam-rail,.desk-directory,[data-desk=tree]")')
        self.shot('study')
        self.click('[data-desk=source-pane]','document.querySelector(".learning-source .source-markdown")')
        self.check('document.querySelector(".learning-source").getBoundingClientRect().x===0')
        self.shot('side-by-side')
        self.evaluate('window.sourceBeforeInfo=document.querySelector(".learning-source");true')
        self.run('fill','#main-question textarea','保留这个问题')
        self.details()
        self.check('document.querySelector("#main-question textarea").value==="保留这个问题" && window.sourceBeforeInfo===document.querySelector(".learning-source")')
        self.run('fill','#main-question textarea','')
        back('materials')
        self.click('[data-study=select][aria-current=page]')
        self.check('document.querySelector(".lesson-focus [data-study=begin]").innerText.includes("查看总览")')
        self.click(f'[data-study=begin][data-id="{tutorial}"]','document.querySelector(".status-panel") && !S.busy')
        self.check('document.querySelector("[data-note-kind]").value==="solutions"')
        self.check('document.querySelector(".status-panel").innerText.includes("开始第 1 题")')
        self.shot('tutorial')
        self.run('fill','#main-question textarea','这道题的第二步为什么能用条件概率？')
        self.evaluate('''(()=>{
            const input=document.querySelector("#main-question .agent-picker"),dt=new DataTransfer();
            dt.items.add(new File(["draft"],"步骤.txt",{type:"text/plain"}));
            input.files=dt.files;input.dispatchEvent(new Event("change",{bubbles:true}));
        })()''')
        area('papers')
        area('materials')
        self.click(f'[data-study=begin][data-id="{tutorial}"]','document.querySelector(".status-panel") && !S.busy && '+ready)
        self.details()
        self.check('document.querySelector("#main-question textarea").value==="这道题的第二步为什么能用条件概率？" && document.querySelector(".agent-files").innerText.includes("步骤.txt")')
        self.shot('question-restored')
        area('calendar')
        self.click(f'.day-exam[data-exam="{exam}"]','S.view==="materials" && '+ready)
        self.click('[data-study-chat=files]','document.querySelector(".lesson-directory")')
        self.click(f'[data-study=select][data-id="{tutorial}"]')
        self.click(f'[data-study=begin][data-id="{tutorial}"]','document.querySelector(".status-panel") && '+ready)
        self.check('!document.querySelector("#main-question textarea").value && !document.querySelector("#main-question [data-agent=remove]")')
        back('materials')
        self.click('.lesson-item:has([data-study=receipt]) .lesson-open','S.view==="note" && document.querySelector("#note-body") && !S.busy')
        self.wait('document.querySelector(".desk-actions [data-study=receipt][aria-pressed=true]") && '+ready)
        self.check('document.querySelector(".book-directory [data-book=read][aria-current]") && document.querySelector(".desk-tabs [data-desk=notebook][aria-current]")')
        self.click('.desk-actions [data-study=receipt]','StudyDesktop.current().progress.knowledge.done===0')
        self.details()
        self.check('StudyDesktop.current().progress.knowledge.done===0 && document.querySelector("#note-body")')
        self.evaluate('window.noteTop=document.querySelector(".content-scroll").scrollTop=160;window.lastNote=S.note.id;true')
        self.wait('document.querySelector(".content-scroll").scrollTop===noteTop')
        self.click('.desk-actions [data-study=source]','document.querySelector(".source-markdown") && '+ready)
        self.check('document.querySelector("[data-desk=return-note]").innerText.includes("返回笔记") && document.querySelector(".desk-tabs [data-desk=notebook][aria-current]")')
        self.shot('source-from-note')
        self.click('[data-desk=return-note]','S.view==="note" && document.querySelector(".content-scroll").scrollTop===noteTop && '+ready)
        self.check('S.note.id===lastNote && StudyDesktop.current().progress.knowledge.done===0')
        area('papers')
        area('notebook')
        self.wait('S.view==="note" && document.querySelector(".content-scroll").scrollTop===noteTop')
        self.check('S.note.id===lastNote && StudyDesktop.current().progress.knowledge.done===0')
        self.shot('note-restored')
        self.run('reload')
        self.wait('S.view==="note" && document.querySelector(".content-scroll")?.scrollTop===160 && '+ready)
        self.check('StudyDesktop.current().progress.knowledge.done===0 && document.querySelector(".desk-actions [data-study=receipt][aria-pressed=false]")')
        self.evaluate('window.lastNote=S.note.id;true')
        self.evaluate('document.querySelector(".content-scroll").scrollTop=0')
        self.check('StudyDesktop.current().progress.lessons[0].learned && StudyDesktop.data.data.exams.find(e=>e.title==="随堂测验").progress.knowledge.done===1')
        self.click('.book-directory [data-book=read][aria-current]', 'StudyDesktop.current().progress.knowledge.done===1 && '+ready)
        self.check('!document.querySelector(".main .reading-toolbar") && document.querySelector(".review-header-actions > [aria-label=编辑] + [aria-label=导出]")')
        self.shot('note')
        self.evaluate('''(()=>{
            const p=document.querySelectorAll("#note-body p")[3],range=document.createRange();
            range.selectNodeContents(p); getSelection().removeAllRanges(); getSelection().addRange(range);
            p.dispatchEvent(new MouseEvent("mouseup",{bubbles:true}));
        })()''')
        self.wait('document.querySelector("#selection-tools:not([hidden]) [data-review-tool=highlight]")')
        self.shot('selection')
        self.run('press','Escape')
        self.click('.review-header-actions [data-mode=edit]','S.editing && document.querySelector(".cm-editor")')
        self.click('.review-header-actions [data-mode=read]','!S.editing && document.querySelector("#note-body")')
        self.click('.review-header-actions [data-command=export]','document.querySelector("#modal[open] [data-export-format]")')
        close()
        self.click('.desk-bar [data-desk=notebook]')
        self.check('S.view==="note" && document.querySelector("#note-body") && '+ready)
        self.click('[data-action=review-panel]','document.querySelector(".review-annotations [data-action=review-thread]")')
        if self.evaluate('!!document.querySelector(".review-bubble")') != 'true':
            self.click('.review-annotations [data-action=review-thread]')
        self.wait('document.querySelectorAll(".review-bubble").length===4')
        self.check('document.querySelectorAll(".conversation-settings").length===1')
        self.shot('discussion')
        back('materials')
        self.check('StudyDesktop.current().progress.knowledge.done===1')
        area('notebook')
        self.check('document.querySelectorAll(".book-folder").length===2 && document.querySelectorAll(".book-leaf").length===2')
        self.check('S.view==="note" && S.note.id===lastNote')
        self.click('.book-branch:has([data-id=review]) .book-leaf [data-book=read]','S.view==="memo" && document.querySelector(".memo-links") && '+ready)
        self.check('document.querySelector(".desk-actions > [data-book=edit] + [data-book=export]")')
        self.shot('notebook')
        self.evaluate('document.querySelector(".memo-scroll").scrollTop=106')
        area('papers')
        area('notebook')
        self.wait('S.view==="memo" && document.querySelector(".memo-scroll").scrollTop===106')
        self.evaluate('document.querySelector(".memo-scroll").scrollTop=0')
        self.notebook_directory()
        self.click('[data-book=organize]')
        self.run('fill','#book-form textarea','把词汇整理成一篇笔记放入「词汇」，保留所有原笔记和出处。')
        self.shot('organize')
        self.click('#book-form [type=submit]','document.querySelector(".organize-preview")')
        self.check('document.querySelectorAll(".book-leaf").length===2')
        self.shot('organize-preview')
        self.click('#book-form [type=submit]','!document.querySelector("#modal").open && document.querySelectorAll(".book-leaf").length===3')
        self.check('document.querySelectorAll(".book-folder").length===3')
        self.shot('organized')
        self.click('.book-branch:has([data-id=review]) .book-leaf [data-book=read]','S.view==="memo" && document.querySelector(".memo-links") && '+ready)
        self.shot('recap')
        self.details()
        self.click('.memo-questions button:first-child','S.view==="review" && document.querySelector(".review-paper")')
        self.check('document.querySelector(".trace-doubt") && document.querySelector("mark[data-trace]")')
        back('papers')
        self.check('!document.querySelector(".bank-switch,.practice-nav") && document.querySelectorAll("[data-room=selectPaper]").length===1')
        self.shot('papers')
        self.check('document.querySelector(".goal-meter").innerText.includes("已复盘")')
        self.click('[data-room=paperInfo]','document.querySelector("[data-room=removePaper]")')
        self.click('[data-room=removePaper]','document.querySelector(".inline-picker") && !ExamRoom.R.busy')
        self.check('document.querySelector(".empty-history [data-desk=history]") && !document.querySelector(".paper-tree")')
        self.shot('empty-papers')
        self.click('[data-room=category][data-key=past]')
        self.click('.sheet-options-list [data-room=pickPaper]:first-child')
        self.click('[data-room=applyPapers]','document.querySelector(".paper-rounds [data-room=attempt]") && !ExamRoom.R.busy')
        self.click('[data-room=addPaper]')
        self.check('document.querySelectorAll("#sheet-picker [data-key]").length===4')
        self.shot('sources')
        self.click('[data-room=category][data-key=past]')
        self.check('document.querySelectorAll("[data-room=pickPaper]").length===3 && document.querySelectorAll("[data-room=pickPaper]:disabled").length===1')
        self.click('[data-room=allPapers]')
        self.check('document.querySelector(".sheet-actions") && document.querySelector("[data-room=applyPapers]").innerText.includes("2 套")')
        self.shot('pick-papers')
        self.click('.source-back')
        self.click('[data-key=simulation]')
        self.check('document.querySelector("[data-room=generate]:enabled") && !document.querySelector("[data-room-form=compose]") && document.querySelector("[data-room=applyPapers]").innerText.includes("2 套")')
        self.shot('generate-while-selected')
        self.click('.paper-stage h1')
        self.click('[data-room=addPaper]')
        self.check('document.querySelector("[data-key=past]").innerText.includes("已选 2 套") && document.querySelector("[data-key=simulation]:enabled")')
        self.shot('selection-restored')
        self.click('[data-room=clearPapers]')
        self.check('!document.querySelector("[data-room=applyPapers]")')
        self.click('[data-key=past]')
        self.click('[data-room=allPapers]')
        self.click('.source-back')
        self.click('[data-key=sample]')
        self.check('document.querySelectorAll("[data-room=pickPaper]").length===2')
        self.click('[data-room=allPapers]')
        self.click('.source-back')
        self.click('[data-key=classroom]')
        self.check('document.querySelector("[data-room=classroom]:enabled")')
        self.click('[data-room=allPapers]')
        self.check('document.querySelector("[data-room=applyPapers]").innerText.includes("6 套")')
        self.click('[data-room=applyPapers]','document.querySelectorAll("[data-room=selectPaper]").length===7 && !ExamRoom.R.busy')
        self.click('[data-room=addPaper]')
        self.check('!document.querySelector("[data-room=applyPapers]")')
        self.click('[data-room=addPaper]')
        self.run('reload')
        self.wait('document.querySelectorAll("[data-room=selectPaper]").length===7 && '+ready)
        self.check('new Set(ExamRoom.R.data.shelf).size===7')
        self.shot('library')
        self.click('.desktop-status [data-desk=ai]','document.querySelector("[data-action=agent-disconnect]")')
        self.click('[data-action=agent-disconnect]','!S.settings.connected && !aiBusy')
        self.click('[data-preference=back]','!DesktopSettings.tab()')
        add('simulation')
        self.check('!document.querySelector("[data-room-form=compose]") && !ExamRoom.R.data.papers.some(p=>p.category==="simulation")')
        self.click('[data-room=generate]','document.querySelector("[data-room-form=compose]")')
        self.click('[data-room=moreSets]')
        self.check('document.querySelector("input[name=quantity]").value==="2"')
        self.click('[data-room=lessSets]')
        self.check('document.querySelector("[data-room=lessSets]").disabled')
        self.click('[data-room=moreSets]')
        self.run('check','.choose-questions label:first-child input[name=sample]')
        self.click('[data-options=classroom] summary')
        self.run('check','.choose-questions label:first-child input[name=classroom]')
        self.run('select','#modal [name=section]','choice')
        self.check('document.querySelector("[data-options=classroom] small").innerText==="已选 1"')
        self.click('[data-options=classroom] summary')
        self.check('document.querySelector("#modal .modal-actions").getBoundingClientRect().right < document.querySelector("#modal").getBoundingClientRect().right - 18')
        self.check('document.querySelector(".room-form-fields").getBoundingClientRect().bottom <= document.querySelector("#modal .modal-actions").getBoundingClientRect().top+1')
        self.check('document.querySelector("#modal [data-connect-ai]") && !document.querySelector("#modal [type=submit]").getClientRects().length')
        self.shot('before-connection')
        self.click('#modal [data-connect-ai]','document.querySelector("[data-action=agent-connect][data-id=codex]")')
        self.click('[data-preference=back]','document.querySelector("#modal[open] [data-connect-ai]")')
        self.check('!S.settings.connected && document.querySelector("input[name=quantity]").value==="2"')
        self.click('#modal [data-connect-ai]','document.querySelector("[data-action=agent-connect][data-id=codex]")')
        self.click('[data-action=agent-connect][data-id=codex]','S.settings.connected && !aiBusy')
        self.click('[data-preference=back]','document.querySelector("#modal[open] [type=submit]:not([hidden])")')
        self.check('!document.querySelector("#modal [data-connect-ai]") && !ExamRoom.R.data.papers.some(p=>p.category==="simulation")')
        self.check('document.querySelector("[name=sample]:checked") && document.querySelector("[name=section]").value==="choice"')
        self.shot('simulation')
        self.check('document.querySelector("[data-room-form=compose] [type=submit]").innerText.includes("生成 2 套仿真卷")')
        self.check('document.querySelector("input[name=classroom]").checked')
        self.click('#modal [data-room-form=compose] [type=submit]','!document.querySelector("#modal[open]") && document.querySelectorAll("[data-room=selectPaper]").length===9')
        self.check('ExamRoom.R.data.papers.filter(p=>p.category==="simulation").length===2')
        self.click('[data-room=paperInfo]','document.querySelector(".paper-facts")')
        self.check('document.querySelector(".paper-facts").innerText.includes("8 题 · 1 道课堂原题")')
        self.check('document.querySelector(".paper-facts").innerText.includes("Tutorial 03")')
        self.shot('mixed-set')
        close()
        choose_paper('AI 仿真 02')
        self.shot('two-sets')
        add('classroom')
        self.click('[data-room=classroom]','document.querySelector("[data-room-form=compose] select[name=split]")')
        self.check('document.querySelector("[data-room-form=compose] [type=submit]").disabled')
        self.run('select','#modal [name=split]','each')
        self.evaluate('''Array.from(document.querySelectorAll("#modal input[name=material]")).filter(input=>
          /Week [45]/i.test(input.closest("label").innerText)).forEach(input=>input.click())''')
        self.check('document.querySelector("[data-room-form=compose] [type=submit]").innerText.includes("组 2 套")')
        self.shot('classroom-compose')
        self.click('#modal [data-room-form=compose] [type=submit]','!document.querySelector("#modal[open]") && document.querySelectorAll("[data-room=selectPaper]").length===11')
        self.check('new Set(ExamRoom.R.data.papers.filter(p=>p.category==="classroom").map(p=>p.id)).size===4')
        choose_paper('Week 5')
        self.check('document.querySelector(".question-prompt").innerText.includes("choose three students")')
        choose_paper('2025 年期末卷')
        self.click('[data-room=redoMistakes]','S.view==="mock" && '+ready)
        self.check('ExamRoom.R.draft.paper.questions.length===1')
        self.shot('select-questions')
        self.click('[data-room=turnin]')
        self.click('#modal [data-room=submit]','S.view==="review" && '+ready)
        self.evaluate('StudyDesktop.go("history")')
        self.wait('S.view==="history" && '+ready)
        self.shot('history')
        self.click('.paper-history-row','S.view==="review" && '+ready)
        self.check('document.querySelector(".desk-tools [data-desk=papers]") && !document.querySelector(".exam-rail,.practice-nav")')
        self.run('reload')
        self.wait('document.querySelector(".desk-tools [data-desk=papers]") && '+ready)
        self.evaluate('StudyDesktop.go("mistakes")')
        self.wait('S.view==="mistakes" && '+ready)
        self.shot('mistakes')
        self.evaluate('document.querySelector(".mistake-row").click()')
        self.wait('document.querySelector("#reference-body .source-markdown table")')
        self.shot('review')
        self.details()
        self.click('[data-room=redo]','S.view==="retry" && !ExamRoom.R.busy')
        self.check('document.querySelectorAll("[data-room=turnin]").length===1')
        self.check('!document.querySelector(".reference-pane,.practice-nav,.exam-rail")')
        self.shot('retry')
        back('papers')
        area('notebook')
        self.check('document.querySelector(".book-held[data-book=resume]") && !document.querySelector(".book-branch:has([data-id=review]) .book-leaf")')
        self.shot('paused-note')
        self.click('[data-book=resume]','S.view==="retry" && !ExamRoom.R.busy && !StudyDesktop.data.pending')
        self.click('.answer-option:first-child')
        self.click('[data-room=turnin]')
        self.click('#modal [data-room=submit]','S.view==="review" && !ExamRoom.R.busy')
        self.shot('result')
        back('papers')
        choose_paper('Tutorial 03')
        self.check('document.querySelector("article>footer [data-room=quick]")')
        self.shot('classroom')
        self.click('article>footer [data-room=quick]','S.view==="mock" && !ExamRoom.R.busy')
        self.click('.answer-option:nth-child(2)')
        self.check('document.querySelector(".answer-option.is-chosen input").value==="1"')
        self.click('[data-room=card]','document.querySelector(".mock-card:not([hidden])")')
        self.check('document.querySelector(".mock-card").getBoundingClientRect().top > document.querySelector("[data-room=card]").getBoundingClientRect().bottom')
        self.shot('answer-card')
        self.click('[data-room=card]')
        if self.evaluate('!!S.capabilities?.translate')=='true':
            self.evaluate("""(() => {
                const el=document.querySelector('[data-part="prompt"] p'),range=document.createRange();
                const start=el.firstChild.data.indexOf('given');
                range.setStart(el.firstChild,start);range.setEnd(el.firstChild,start+5);
                getSelection().removeAllRanges();getSelection().addRange(range);
                el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
            })()""")
            self.click('.question-selection [data-kind=translate]','document.querySelector(".trace-translate small")?.innerText.length>0 && !ExamRoom.R.busy')
            self.check('document.querySelector(".trace-translate").innerText.includes("given") && document.querySelector(".trace-translate small").innerText.includes("条件下") && !document.querySelector(".solution-block")')
        self.evaluate("""(() => {
            const el=document.querySelector('[data-part="prompt"] p'),range=document.createRange();
            range.setStart(el.firstChild,12);range.setEnd(el.firstChild,35);
            getSelection().removeAllRanges();getSelection().addRange(range);
            el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
        })()""")
        self.wait('document.querySelectorAll(".question-selection [data-room=trace]").length===4')
        self.shot('mark')
        self.click('[data-kind=underline]','document.querySelector("mark[data-trace]")')
        self.click('[data-room=next]','document.querySelector("textarea[name=response]")')
        self.check('document.querySelector(".paper-tree-list [aria-current] small").innerText==="2 / 3"')
        self.run('fill','textarea[name=response]','def conditional(joint, given):\n    if given <= 0:\n        raise ValueError("Check P(B)")\n    return joint / given')
        self.shot('code')
        back('papers')
        add('sample')
        self.click('[data-room=paperFiles]')
        self.click('[data-room=original]','document.querySelector("#modal iframe")?.contentDocument?.querySelector("main img")?.naturalWidth>0')
        self.shot('paper-original')
        close()
        self.run('press','Escape')
        self.run('press','Escape')
        choose_paper('老师样卷 A')
        self.click('article>footer [data-room=quick]','S.view==="mock" && !ExamRoom.R.busy')
        self.check('ExamRoom.R.data.drafts.length===2 && ExamRoom.R.data.drafts.some(d=>d.index===1&&Object.values(d.answers).some(v=>String(v).includes("conditional")))')
        self.wait('document.querySelector(".paper-original iframe")?.contentDocument?.querySelector("main img")?.naturalWidth>0')
        self.check('!document.querySelector(".exam-rail,.practice-nav,#main-question,.reference-pane,.solution-block")')
        frame='document.querySelector(".paper-original iframe").contentDocument'
        self.wait(frame+'.querySelector(".paper-ink-layer")')
        def mark_on_page(start,end,kind):
            coords=self.evaluate("""(() => {
                const frame=document.querySelector('.paper-original iframe'),inner=frame.contentDocument.querySelector('img').getBoundingClientRect(),outer=frame.getBoundingClientRect();
                const position=([x,y])=>[Math.round(outer.left+inner.left+inner.width*x),Math.round(outer.top+inner.top+inner.height*y)];
                return [position(%s),position(%s)];
            })()"""%(json.dumps(start),json.dumps(end)))
            a,b=json.loads(coords)
            self.run('mouse','move',*a)
            self.run('mouse','down')
            self.run('mouse','move',*b)
            self.run('mouse','up')
            self.click('[data-room=trace][data-kind='+kind+']')
        mark_on_page([.083,.379],[.57,.409],'underline')
        mark_on_page([.239,.418],[.333,.444],'doubt')
        self.run('fill','.question-selection input','这里是否要求每个元素都对应自己？')
        self.click('[data-kind=doubt][data-confirm]','document.querySelector(".trace-doubt")')
        self.run('fill','textarea[name=response]','R = {(1,1), (2,2), (3,3), (1,2)}')
        self.wait('document.querySelector("#save-label").innerText.includes("已保存")')
        self.check(frame+'.querySelectorAll(".paper-ink-pin").length===2')
        self.evaluate(frame+'.querySelector("#zoom-in").click()')
        self.check(frame+'.querySelectorAll(".paper-ink-pin").length===2')
        self.evaluate(frame+'.querySelector("#zoom-reset").click()')
        self.run('reload')
        self.wait('document.querySelector(".paper-original iframe")?.contentDocument?.querySelectorAll(".paper-ink-pin").length===2')
        self.shot('mock')
        self.click('[data-room=turnin]')
        self.click('#modal [data-room=submit]','S.view==="review" && !ExamRoom.R.busy')
        self.wait('document.querySelector("#reference-body iframe")?.contentDocument?.querySelectorAll(".paper-ink-pin").length===2')
        self.check('document.querySelector(".trace-doubt") && !document.querySelector("#reference-body iframe").contentDocument.querySelector(".paper-ink-toggle")')
        self.shot('annotated')
        back('papers')
        add('sample')
        self.click('[data-room=paperFiles]')
        self.click('[data-room=sheet]','document.querySelectorAll(".sheet-part").length===3')
        self.check('document.querySelector("#sheet-total").textContent==="共 11 题"')
        self.shot('sheet-parts')
        self.click('[data-room=addPart]','document.querySelectorAll(".sheet-part").length===4')
        self.click('.sheet-part:last-child [data-room=removePart]','document.querySelectorAll(".sheet-part").length===3')
        self.run('fill','[data-room-form=createSheet] [name=title]','Mixed practice')
        self.run('fill','.sheet-part:first-child [name=count]','1')
        self.run('select','.sheet-part:nth-child(2) [name=type]','essay')
        self.run('check','[data-room-form=createSheet] input[type=checkbox]')
        self.click('[data-room-form=createSheet] button[type=submit]','!document.querySelector("#modal").open && !ExamRoom.R.busy')
        self.check('document.querySelector(".paper-stage h1").innerText.includes("Mixed practice")')
        self.click('article>footer [data-room=quick]','S.view==="mock" && !ExamRoom.R.busy')
        self.click('.sheet-options .answer-option:nth-child(2)','document.querySelector(".answer-option.is-chosen")')
        self.click('[data-room=next]','document.querySelector("textarea[name=response]") && document.querySelector(".question-heading").innerText.includes("作文")')
        back('papers')
        area('calendar')
        # Only emulate a host in the isolated tab. Capture an actual unacknowledged deadline.
        self.evaluate("""window.webkit={messageHandlers:{studySchool:{postMessage(raw){
            const job=JSON.parse(raw);if(job.type==='connect')window.lastRequest=job.request;
        }}}}""")
        self.click('.calendar-bar [data-desk=check]', 'window.lastRequest && document.querySelector("#sync-step")')
        self.wait('document.querySelector("#school-dialog [data-school=retry]")')
        self.check('!document.querySelector("#sync-step") && document.querySelector("#school-dialog").innerText.includes("没有打开学校窗口")')
        self.shot('timeout')
        self.evaluate('window.priorRequest=window.lastRequest')
        self.click('#school-dialog [data-school=retry]','window.lastRequest!==window.priorRequest')
        self.evaluate('StudySchool.receive({type:"failed",request:window.priorRequest})')
        self.check('document.querySelector("#sync-step")')
        self.evaluate('StudySchool.receive({type:"progress",step:"lm",phase:"reading",request:window.lastRequest})')
        self.check('document.querySelector("#sync-step").innerText.includes("正在读取")')
        self.shot('stage')
        self.click('#school-dialog footer [data-school=close]','!document.querySelector("#school-dialog").open')
        self.evaluate('delete window.webkit')
        self.click('.desktop-status [data-desk=settings]', 'document.querySelector(".agent-list")')
        self.click('[data-preference=templates]', 'document.querySelector(".template-prompt")')
        self.click('[data-template-action=desktop-rules]', 'document.querySelector("#template-type-rules select")')
        self.run('select','#template-type-rules select[name=Tutorial]','concepts')
        self.click('#template-type-rules [type=submit]', 'S.classTypeDefaults.Tutorial==="concepts" && !document.querySelector("#template-type-rules .template-actions:not([hidden])")')
        self.click('[data-preference=back]')
        self.click(f'.day-exam[data-exam="{exam}"]','S.view==="materials" && !StudyDesktop.data.pending')
        self.check('S.view==="materials" && !StudyDesktop.data.pending')
        self.check('S.classTypeDefaults.Tutorial==="concepts"')
        self.click('[data-study-chat=files]','document.querySelector(".lesson-directory")')
        self.run('fill','#directory-search','Week 5')
        self.check('document.querySelectorAll(".lesson-item").length===1')
        self.run('fill','#directory-search','')
        self.check('document.querySelectorAll(".lesson-item").length===4')
        self.evaluate("""(() => {
          const files=new DataTransfer();
          files.items.add(new File(['# Tutorial\\n\\nA synthetic handout for the drop test.'],'Week 6 Tutorial.md',{type:'text/markdown'}));
          const host=document.querySelector('[data-study-drop]');
          host.dispatchEvent(new DragEvent('dragover',{dataTransfer:files,bubbles:true,cancelable:true}));
          host.dispatchEvent(new DragEvent('drop',{dataTransfer:files,bubbles:true,cancelable:true}));
        })()""")
        self.wait('S.view==="materials" && !StudyDesktop.data.pending && document.querySelector(".lesson-focus h1")?.innerText.includes("Week 6 Tutorial")')
        self.click('.lesson-focus [data-study=source]','S.view==="original" && !StudyDesktop.data.pending && document.querySelector(".source-markdown")')
        self.check('StudyDesk.original().filename==="Week 6 Tutorial.md" && document.querySelector("[data-note-kind]").value==="concepts"')
        self.check('S.courses.length===2 && S.resources.filter(r=>r.filename==="Week 6 Tutorial.md").length===1')
        self.run('select','[data-note-kind]','solutions')
        self.wait('!StudyDesktop.data.pending && StudyDesk.original().note_kind==="solutions"')
        self.run('reload')
        self.wait('S.view==="original" && !StudyDesktop.data.pending && document.querySelector(".source-markdown")')
        self.check('document.querySelector("[data-note-kind]").value==="solutions" && S.courses.length===2')
        back('materials')
        self.evaluate('StudyDesk.ingest(new File(["# Review"],"Week 8 Lecture.md",{type:"text/markdown"}))')
        self.wait('document.querySelector("#lesson-scope")?.innerText.includes("新上传")')
        self.click('#lesson-scope [type=submit]','S.view==="materials" && !StudyDesktop.data.pending && document.querySelector(".lesson-focus h1")?.innerText.includes("Week 8 Lecture")')
        self.click('.lesson-focus [data-study=source]','S.view==="original" && !StudyDesktop.data.pending && StudyDesk.original()?.filename==="Week 8 Lecture.md"')
        back('materials')
        self.check('StudyDesktop.current().progress.knowledge.total===6')
        area('calendar')
        self.click('.calendar-bar [data-desk=add]','document.querySelector("#exam-form")')
        for field,value in [('course','ADS102'),('title','跨场回看')]:
            self.run('fill',f'#exam-form [name={field}]',value)
        self.click('#exam-form [type=submit]','!document.querySelector("#modal").open && document.querySelector(".calendar-bar").innerText.includes("待定")')
        self.click('[data-desk=agenda]','document.body.innerText.includes("跨场回看")')
        self.evaluate('Array.from(document.querySelectorAll(".countdown-entry")).find(b=>b.innerText.includes("跨场回看")).click()')
        self.wait('S.view==="materials" && !StudyDesktop.data.pending')
        self.click('.exam-switch [data-desk=info]')
        self.click('.exam-detail-bar [data-desk=edit]','document.querySelector("#exam-form [name=scope]")')
        self.run('fill','#exam-form [name=scope]','Weeks 1–10')
        self.click('#exam-form [type=submit]','document.querySelector("#modal[open] #exam-panel-assessment:not([hidden])") && StudyDesktop.current().scope==="Weeks 1–10"')
        close()
        self.check('StudyDesktop.current().progress.knowledge.done===0')
        area('notebook')
        self.check('document.querySelector(".book-branch:has([data-id=review]) [data-book=read]").title.includes("期末")')
        self.click('.book-branch:has([data-id=review]) [data-book=read]','S.view==="memo" && document.querySelector(".memo-links") && '+ready)
        self.click('.memo-questions button:first-child','S.view==="review" && !StudyDesktop.data.pending')
        self.run('reload')
        self.wait('S.view==="review" && document.querySelector("[data-room=openRecap]")?.innerText==="返回复盘笔记"')
        self.click('.desk-actions [data-room=openRecap]','S.view==="memo" && !StudyDesktop.data.pending')
        self.check('StudyDesktop.current().title==="跨场回看" && StudyDesktop.current().progress.knowledge.done===0')
        print('PASS exam scope, note receipt, discussion, set selection, marks, directory search, actual form save, file drop, default type and per-file override on reload',flush=True)
        self.verify()

    def compact(self, exam):
        """Check the same documents on a small screen, including the drawer and draft handoff."""
        ready='!StudyDesktop.data.pending && !ExamRoom.R.busy'
        def tab(view):
            self.click('.desk-tabs [data-desk='+view+']','S.view==="'+view+'" && '+ready)
        def drawer():
            self.click('[data-desk=directory]','document.querySelector(".drawer-open .side-directory")?.offsetWidth>0')
        def close():
            self.click('#modal [data-action=close-modal]','!document.querySelector("#modal").open')
        self.click('.day-exam[data-exam="'+exam+'"]','S.view==="materials" && '+ready)
        self.check('!document.querySelector(".chat-directory").offsetWidth')
        self.shot('study-chat')
        drawer()
        self.click('[data-study-chat=files]','document.querySelector(".lesson-directory")')
        self.check('!document.querySelector(".lesson-directory").offsetWidth')
        self.shot('materials')
        self.details(capture=True)
        drawer()
        self.lesson_directory()
        self.check('document.querySelector(".drawer-open .lesson-directory")?.offsetWidth>0')
        self.click('[data-study=filters]')
        self.shot('filters')
        self.click('.lesson-item:has([data-study=receipt]) .lesson-open','S.view==="note" && StudyDesktop.current().progress.knowledge.done===1 && '+ready)
        self.check('!document.querySelector(".drawer-open")')
        self.shot('note')
        self.click('.desk-bar [data-desk=notebook]')
        self.check('S.view==="note" && document.querySelector("#note-body") && '+ready)
        self.click('[data-action=review-panel]')
        self.click('.review-annotations [data-action=review-thread]','document.querySelectorAll(".review-bubble").length===4')
        self.shot('discussion')
        tab('papers')
        self.shot('papers')
        drawer()
        self.click('[data-room=addPaper]')
        self.shot('sources')
        self.click('[data-key=past]')
        self.click('[data-room=allPapers]')
        self.shot('pick-papers')
        self.click('[data-room=applyPapers]','document.querySelectorAll("[data-room=selectPaper]").length===3 && '+ready)
        self.check('!document.querySelector(".drawer-open")')
        self.shot('library')
        drawer()
        self.click('[data-room=addPaper]')
        self.click('[data-key=simulation]')
        self.click('[data-room=generate]')
        self.click('[data-room=moreSets]')
        self.run('check','.choose-questions label:first-child input[name=sample]')
        self.shot('simulation')
        close()
        self.click('[data-desk=directory]')
        self.click('article>footer [data-room=quick]','S.view==="mock" && '+ready)
        self.click('.answer-option:nth-child(2)')
        self.click('[data-room=next]','document.querySelector("textarea[name=response]")')
        self.click('[data-room=card]','!document.querySelector(".mock-card").hidden')
        self.check('document.querySelector(".mock-card").getBoundingClientRect().right<=innerWidth')
        self.shot('answer-card')
        self.click('[data-room=card]')
        self.run('fill','textarea[name=response]','16')
        self.details()
        self.check('document.querySelector("textarea[name=response]").value==="16"')
        tab('materials')
        tab('papers')
        drawer()
        self.click('.paper-tree-list button:first-child','S.view==="papers" && '+ready)
        self.click('[data-room=resume]','S.view==="mock" && '+ready)
        self.check('document.querySelector("textarea[name=response]").value==="16"')
        self.click('[data-room=turnin]')
        self.click('#modal [data-room=submit]','S.view==="review" && '+ready)
        self.shot('result')
        self.click('.desk-tabs [data-desk=notebook]','S.view==="note" && '+ready)
        drawer()
        self.click('.book-branch:has([data-id=review]) [data-book=read]','S.view==="memo" && '+ready)
        self.shot('notebook')
        self.click('.memo-questions button:first-child','S.view==="review" && '+ready)
        self.shot('review')
        print('PASS compact picker, note, draft restoration, hand-in, annotated record',flush=True)

    def verify(self):
        for status in ['4xx','5xx']:
            assert not json.loads(self.run('network','requests','--status',status,'--json'))['data']['requests'],status
        assert not json.loads(self.run('errors','--json'))['data']['errors']
        logs=json.loads(self.run('console','--json'))['data']['messages']
        assert not any(entry.get('type')=='error' for entry in logs), 'Browser console reported an error'
        print('PASS',self.size,len(self.frames),'screens, no console or page errors or HTTP 4xx/5xx',flush=True)


def capture(launcher, output, size):
    with tempfile.TemporaryDirectory(prefix='aixue-preview-') as temporary:
        browser=Browser(launcher, output, size)
        with subprocess.Popen([sys.executable,'-E','-P',str(Path(__file__).resolve()),'--serve-demo'],cwd=temporary,
                              stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as process:
            try:
                browser.audit(process)
            except Exception:
                print(browser.evaluate('({view:S.view,screen:(document.querySelector("#modal[open]")||document.body).innerText.slice(-500),message:document.getElementById("toast")?.innerText})'))
                browser.run('screenshot', output/f'{size[0]}-diagnostic.png')
                raise
            finally:
                process.stdin.close()
                browser.run('close')


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--live', action='store_true', help='preview current UI with isolated example data')
    parser.add_argument('--serve-demo',action='store_true',help=argparse.SUPPRESS)
    parser.add_argument('--make-sample',type=Path,help='write only synthetic, portable records to a new folder')
    parser.add_argument('--output',type=Path,default=HERE.parent/'build'/'qa')
    parser.add_argument('--launcher',default=os.environ.get('BROWSER_BIN'))
    parser.add_argument('--width',type=int,choices=[390,768,1060,1280,1440])
    args=parser.parse_args()
    if args.live:
        with tempfile.TemporaryDirectory(prefix='aixue-preview-') as temp, chdir(temp):
            try:
                serve_demo(live=True)
            except KeyboardInterrupt:
                pass
        return
    if args.make_sample:
        make_sample(args.make_sample)
        return
    if args.serve_demo:
        serve_demo()
        return
    if not args.launcher:
        parser.error('Set BROWSER_BIN or provide --launcher for the standalone agent-browser launcher.')
    args.output.mkdir(exist_ok=True,parents=True)
    # At the minimum native window height some space belongs to the OS title bar.
    sizes={390:(390,844),768:(768,1024),1060:(1060,650),**{s[0]:s for s in SIZES}}
    for size in ([sizes[args.width]] if args.width else SIZES):
        capture(args.launcher,args.output.resolve(),size)


if __name__=='__main__':
    main()

