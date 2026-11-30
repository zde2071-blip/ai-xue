"""Create offline demonstration courses."""


def seed_demo(app, force=False):
    cid = app.uid() if force else 'demo-relations'
    if app.folder(cid, 'course.json').exists():
        return app.get_course(cid)
    blocks = [{'id': app.uid(), 'title': t, 'description': d, 'points': p, 'demo_index': i} for i, (t, d, p) in enumerate(app.DEMO_BLOCKS)]
    c = {'id': cid, 'title': '关系与函数', 'overview': '这一章研究元素之间如何建立联系。我们会从一对数字的关系出发，认识关系的性质，再理解函数和复合，把零散定义连成一条清楚的思路。',
         'blocks': blocks, 'method': app.METHOD, 'source_name': '离散数学 · 示例课件.md', 'source_file': 'source.md',
         'demo': True, 'status': 'planning', 'active': blocks[0]['id'], 'completed': [], 'session': app.uid(),
         'session_blocks': [], 'notes': [], 'created_at': app.now()}
    app.write_text(app.folder(cid, '原始资料', 'source.md'), '# 关系与函数\n\n离线示例资料，用于体验学习流程。\n\n' + '\n\n'.join(app.DEMO_LESSONS))
    app.save_course(c)
    return c


def seed_unit_demo(app, kind='concepts'):
    if kind not in ('concepts','solutions'):raise app.Problem('示例类型无效。')
    c=app.seed_demo(force=True);c['entity_type']='learning_unit';c['learning_kind']=kind
    c['tags']={'course':'ADS102 · 离散数学与统计','weeks':[3],'class_type':'Tutorial' if kind=='solutions' else 'Lecture','chapter':'第三章','topic':'条件概率' if kind=='solutions' else '关系与函数','custom':[]}
    c.update(week=3,weeks=[3],class_type=c['tags']['class_type'])
    if kind=='solutions':
        c['title']='条件概率 · Tutorial 03';c['source_name']='Week 3 Tutorial.md'
        questions=[('第 1 题 · 条件概率','已知 P(A∩B)=0.12，P(B)=0.3，求 P(A|B)。','先确认条件事件 B 的概率非零。','P(A|B)=P(A∩B)/P(B)=0.12/0.3=0.4。','0.4'),('第 2 题 · 判断独立性','已知 P(A)=0.4，P(B)=0.3，P(A∩B)=0.12，判断 A 与 B 是否独立。','比较交集概率与两个边缘概率的乘积。','P(A)P(B)=0.4×0.3=0.12=P(A∩B)，因此 A 与 B 独立。','A 与 B 独立')]
        c['blocks']=[];c['demo_lessons']={};c['demo_summaries']={};c['demo_answers']={};source=['# 条件概率 · Tutorial 03','']
        for title,question,intuition,steps,answer in questions:
            bid=app.uid();c['blocks'].append({'id':bid,'title':title,'description':question,'points':[title.split(' · ')[1]],'demo_index':0})
            text=f'### 题目\n\n{question}\n\n### 解析\n\n{intuition}\n\n{steps}\n\n### 答案\n\n**{answer}**'
            c['demo_lessons'][bid]=text;c['demo_summaries'][bid]=text;c['demo_answers'][bid]=intuition+'\n\n'+steps;source.extend([title,question,''])
        c['active']=c['blocks'][0]['id'];c['overview']='这份习题包含两道题：计算条件概率，以及判断事件独立性。逐题保留题干、解析与答案。'
        app.write_text(app.folder(c['id'], '原始资料', c['source_file']),'\n'.join(source));app.write_text(app.folder(c['id'], '原始资料', '提取文本.md'),'\n'.join(source))
    app.save_course(c);return c
