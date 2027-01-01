"""Offline CLI peer for the hidden WebKit test. It only accepts synthetic course requests."""
import json
from pathlib import Path
import sys


def respond(**body):
    print(json.dumps(body, ensure_ascii=True), flush=True)


def example_set(data):
    """Deterministic illustrative content shared by the preview and the offline sample."""
    assert data['exam']['course']=='ADS102' and data['requested']=={'choice':8}
    assert data['mode']=='mix' and len(data['samples'])==1 and len(data['classroom_sets'])==1
    assert not data['sample_files'] and not data['materials']
    second=data.get('batch', {}).get('index')==2
    if second:
        assert len(data['classroom'])==2 and all(q['type']!='single' for q in data['classroom'])
    else:
        assert data['classroom'][0]['type']=='single' and len(data['classroom'])==3
    assert all('answer' not in q for q in data['classroom']+data['samples'][0]['questions'])
    authored = [
        ('有 4 个元素的集合上，最少包含几个有序对才能满足自反性？',['1','2','4','16'],2,'每个元素都需要一个对应自身的有序对。','自反性'),
        ('非空集合上的空关系满足以下哪个条件？',['自反','对称','全序','等价'],1,'不存在违反对称性的有序对。','对称性'),
        ('从一个二元集合到三元集合有多少个不同的函数？',['6','8','9','12'],2,'定义域中两个元素各有三种独立选择。','函数计数'),
        ('以下哪项保证函数存在反函数？',['单射','满射','常值','双射'],3,'每个目标元素恰有一个原像。','双射'),
        ('如果 A 与 B 相互独立且 P(B) 大于零，则 P(A | B) 等于什么？',['P(A)','P(B)','1','0'],0,'独立事件的条件概率等于其边缘概率。','条件概率'),
        ('包含三个元素的集合共有多少个子集？',['3','6','8','9'],2,'每个元素均可选择保留或不保留。','集合'),
        ('下面哪个性质要求从 aRb 和 bRc 推得 aRc？',['自反性','对称性','反对称性','传递性'],3,'按传递性的定义判断。','传递性')]
    if second:
        assert len(data['batch']['avoid'])==8
        authored = [
            ('三个元素的集合上共有多少种自反关系？',['3','8','64','512'],2,'固定三个对角元素，剩下六个有序对逐个选择。','自反性'),
            ('在整数上用 x 与 y 同奇偶定义关系，这是什么关系？',['严格偏序','等价关系','非自反关系','全序'],1,'同奇偶满足自反、对称和传递。','等价关系'),
            ('从三元集到四元集有多少个单射？',['7','12','24','64'],2,'按顺序选三个不同的像，4 × 3 × 2 = 24。','单射'),
            ('若 f 的逆函数为 g，则 g(f(x)) 的值是什么？',['x','g(x)','f(x)','0'],0,'复合得到定义域上的恒等映射。','逆函数'),
            ('已知 P(A)=0.25，P(B)=0.4，A、B 独立，求交集的概率。',['0.1','0.15','0.25','0.65'],0,'用独立性将交集的概率写成两个概率的乘积。','独立性'),
            ('含有两个元素的集合一共有几个真子集？',['1','2','3','4'],2,'从 4 个子集中去掉全集。','集合'),
            ('四个元素的集合有几个含有两个元素的子集？',['4','6','8','12'],1,'从四个元素中选两个，忽略顺序有六种。','组合'),
            ('五名学生中选出一名组长和一名副组长，有多少种选法？',['5','10','15','20'],3,'先选组长再选副组长，有 5 × 4 种选择。','计数')]
    questions = [] if second else [{'reuse_id':data['classroom'][0]['id']}]
    questions.extend({'type':'single','prompt':prompt,'options':opts,'answer':[correct],'explanation':why,
                      'topic':topic,'source_ids':['exam',data['samples'][0]['id']],'evidence':'第 1–6 周 · '+topic}
                     for prompt,opts,correct,why,topic in authored)
    return {'title':'离散数学 · 选择题仿真','questions':questions,
            'basis':'按期末选择题的题量，参考样卷另编八题。' if second else '按期末选择题的题量，保留一道条件概率课堂题，参照样卷另编七题。'}


def once():
    history = json.loads(sys.stdin.read().splitlines()[1])
    final = history[-1]['content']
    if final == 'Reply only OK':
        answer = 'OK'
    elif '值得参考的往年试卷' in history[0]['content']:
        data = json.loads(final)
        assert data['history'][0][1:3] == ['CPT107', 'Introductory Calculus']
        assert 'Private student detail' not in final and 'WRONG101' not in final
        answer = json.dumps({'matches':[{'course':'MAT101', 'ref':1, 'reason':'均为微积分课程，学期一致。'}]})
    elif '西浦考核信息核对员' in history[0]['content']:
        data=json.loads(final)
        sources=data['sources']
        assert not any(name in str(sources) for name in ('slides.pdf','intro.pdf','tutorial.pdf','paper-2025.pdf'))
        guide,=[s for s in sources if s['kind']=='handbook']
        assert any(s['kind']=='calendar' and 'Final review' in s['body'] for s in sources)
        assert any(s['kind']=='timetable' and 'Demo Hall' in s['body'] for s in sources)
        scope,=[s for s in sources if s['kind']=='notice' and 'Limits' in s['body']]
        rules,=[s for s in sources if s['kind']=='notice' and 'Last paragraph' in s['body']]
        quote='Final Examination (60%) 13 Jan 2027'
        ref={'source':guide['id'],'quote':quote}
        answer=json.dumps({'papers':[],'assessments':[{'key':'final','title':'期末考试','time_type':'fixed','attempt':'normal',**ref,
            'fields':{'scope':{'value':'Limits','source':scope['id'],'quote':'Exam scope: Limits'},
                      'requirements':{'value':'No calculator','source':rules['id'],'quote':'No calculator'},
                      'weight':{'value':'60%',**ref}},'times':[{'date':'2027-01-13',**ref}]}],
            'notices':[{'id':scope['id'],'status':'related','targets':['final'],'zh':'考试范围为极限。题型为证明。'},
                       {'id':rules['id'],'status':'related','targets':['final'],'zh':'考试要求为禁止使用计算器。最后一段。'}]})
    elif '你整理一个人的考试复习笔记' in history[0]['content']:
        data=json.loads(final)
        assert '词汇' in data['request'] and len(data['notes'])==2
        assert any('自反' in n['content'] for n in data['notes'])
        answer=json.dumps({'moves':[],'create':[{
            'title':'离散数学 · 常用词汇','folder':'词汇','sources':[n['id'] for n in data['notes']],
            'content':'# 离散数学 · 常用词汇\n\n- **reflexive**　自反的。检查每个元素是否都与自己有关。\n- **relation**　关系。有序对构成的集合。\n- **function**　函数。同一输入对应唯一输出。'}]})
    elif '挑选需要读的资料' in history[0]['content']:
        data = json.loads(final)
        assert all('excerpt' not in row and 'key' not in row for row in data['catalogue'])
        rows = [r for r in data['catalogue'] if r['kind']=='lesson']
        chosen = data['selected'] or [r['ref'] for r in rows if 'Probability' in r['title']][:1]
        if data['question']=='请讲解 2025 年期末卷':
            paper, = [r for r in data['catalogue'] if r['kind']=='paper' and r['title']=='2025 年期末卷']
            chosen = [paper['ref']]
        answer = json.dumps({'refs':chosen,'terms':['probability'],
                             'write_note':data['question']=='帮我生成笔记'})
    elif '陪学生学习一门课' in history[0]['content']:
        data = json.loads(final)
        previous = data['history']['recent']
        reply = ('先看条件概率，再用一道题检查理解。\n\n'
                 '**已知 B 发生**，只看属于 B 的情况。在这些情况里，同时发生 A 的比例就是条件概率。')
        result = {'title':'条件概率','stage':'理解条件概率','outline':['理解条件概率','代入数值','独立性判断'],'answer':reply}
        if previous:
            result.update(stage='代入数值',answer='假设共有 100 人，其中 30 人符合 B，12 人同时符合 A 和 B。已知 B 发生，分母就变为 30，结果是 $12/30=0.4$。')
        if '另返回 note' in history[0]['content']:
            result.update(answer='笔记已生成，标出了分母变化的原因。',note={
                'title':'条件概率 · 学习笔记',
                'content':'# 条件概率\n\n## 1. 分母的选择\n\n已知 B 发生，样本范围缩小为 B。30 人符合 B，12 人同时符合 A 和 B，条件概率为 $12/30=0.4$。',
                'marks':[{'anchor':'分母的选择','reason':'容易把所有 100 人当作分母，忽略条件 B 已经成立。'}]})
        answer = json.dumps(result)
    elif '你是组卷规划助手' in history[0]['content']:
        data = json.loads(final)
        assert data['exam']['course'] == 'ADS102'
        assert 'How many ways' not in final and 'P(A|B)' not in final
        assert all('id' not in row and 'body' not in row for row in data['catalogue'])
        lesson, = [row for row in data['catalogue'] if row['kind']=='lesson' and 'Week 5' in row['name']]
        revised = len(data['dialogue']) > 1
        if revised:
            assert data['selected'] == [lesson['ref']]
        answer = json.dumps({'action':'classroom', 'ready':True, 'title':'Week 5 · 课堂原题',
                             'reply':'已调整限时。' if revised else '找到了第五周的 Tutorial。',
                             'focus':'按原顺序保留题目。', 'minutes':30 if revised else 0,
                             'refs':[lesson['ref']]})
    elif '只摘录所选课件' in history[0]['content']:
        data, _ = json.JSONDecoder().raw_decode(final)
        material, = data['materials']
        assert data['exam']['course'] == 'ADS102'
        if 'Conditional probability' in final:
            prompt = r'Given $P(A\cap B)=0.12$ and $P(B)=0.3$, find $P(A|B)$.'
            title = 'Week 4 · 条件概率'
        else:
            prompt = 'How many ways can we choose three students from a group of six?'
            title = 'Week 5 · 组合计数'
        assert prompt in final
        answer = json.dumps({'title':title, 'questions':[{'type':'written', 'prompt':prompt,
                             'source_ids':[material['id']], 'evidence':material['filename']}]})
    elif '目标是按本次实际考试仿真练习' in history[0]['content']:
        answer = json.dumps(example_set(json.loads(final)))
    elif 'annotations' in history[0]['content']:
        assert 'NOTES_MARKER' in history[0]['content'] and 'STUDY_MARKER' not in history[0]['content']
        payload = json.loads(final)
        assert [b['title'] for b in payload['blocks']] == ['Limits','Derivatives']
        thread, = payload['discussions']
        assert len(thread['messages']) == 4
        answer = json.dumps({'blocks': [{'id':b['id'], 'summary':b['title']+' section.'} for b in payload['blocks']],
                             'annotations': [{'id':thread['id'], 'summary':'A side question.'}]})
    else:
        assert 'STUDY_MARKER' in history[0]['content'] and 'NOTES_MARKER' not in history[0]['content']
        assert 'blocks' in history[0]['content'] and 'slides.pdf' in final
        assert sys.argv.count('--image') == 3
        answer = json.dumps({'title':'Synthetic slides', 'overview':'Two sections',
                             'blocks':[{'title':title, 'description':'Read the example.', 'points':['First', 'Second']}
                                       for title in ('Limits', 'Derivatives')]})
    Path('answer.txt').write_text(answer, encoding='utf-8')


def stream():
    resumed = False
    for line in sys.stdin:
        msg = json.loads(line)
        method = msg['method']
        if method == 'initialize':
            respond(id=msg['id'], result={})
        elif method in ('thread/start','thread/resume'):
            resumed = method == 'thread/resume'
            if resumed:
                assert msg['params']['threadId'] == 'test-learning'
            respond(id=msg['id'], result={'thread':{'id':'test-learning'}})
        elif method == 'turn/start':
            inputs = msg['params']['input']
            prompt = inputs[0]['text']
            history = json.loads(prompt.splitlines()[1])
            assert 'STUDY_MARKER' in history[0]['content'] and 'NOTES_MARKER' not in history[0]['content']
            if '当前块' in history[-1]['content']:
                assert len(inputs) == 4
                text = 'A lesson on one section.'
            elif 'Question with attachment' in prompt:
                assert resumed and 'Extra handout' in prompt
                assert sum(i['type']=='image' for i in inputs) == 1
                text = 'One selected slide and an attachment.'
            elif 'Continue this discussion' in prompt:
                assert resumed
                text = 'Second answer in the same thread.'
            else:
                raise AssertionError('Unexpected fixture request')
            meta = {'threadId':'test-learning','turnId':'test-turn','itemId':'test-item'}
            respond(id=msg['id'], result={'turn':{'id':'test-turn'}})
            for token in text.split(' '):
                respond(method='item/agentMessage/delta', params={**meta,'delta':token+' '})
            respond(method='item/completed', params={**meta,'item':{'type':'agentMessage','text':text}})
            respond(method='turn/completed',
                    params={'threadId':'test-learning','turn':{'id':'test-turn','status':'completed'}})


if __name__ == '__main__':
    if sys.argv[1:]==['login','status']:
        sys.exit(0)
    if sys.argv[1]=='app-server':
        stream()
    elif sys.argv[1]=='exec':
        once()
    else:
        sys.exit(2)
