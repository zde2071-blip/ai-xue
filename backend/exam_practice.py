"""Normalize material-backed mock papers and record independent attempts."""

import hashlib
import json
import unicodedata


TYPES = {'single', 'multiple', 'blank', 'written'}
FORMATS = {'text', 'essay', 'code', 'table', 'diagram', 'math'}
DISPLAY = ('id', 'type', 'prompt', 'options', 'format', 'language', 'context', 'section', 'points',
           'template', 'number', 'topic', 'source_kind', 'page', 'original_number', 'source_material_id')
EXTRAS = {'context': 12000, 'section': 200, 'points': 90, 'language': 50, 'template': 4000,
          'topic': 150, 'number': 50, 'page': 50}


def clip(value, limit):
    return value.strip()[:limit] if isinstance(value, str) else ''


def identifier(*values):
    return hashlib.sha256(json.dumps(values, ensure_ascii=False).encode()).hexdigest()[:24]


def clean_papers(value, filenames, *, keep_variants=False):
    if not isinstance(value, list):
        raise ValueError('AI 没有返回可读取的模拟题清单。')
    papers = {}
    for row in value[:20]:
        if not isinstance(row, dict):
            continue
        source = clip(row.get('source'), 150)
        title = clip(row.get('title'), 160)
        questions = row.get('questions')
        if source not in filenames or not title or not isinstance(questions, list):
            continue
        paper_id = identifier(source, title.casefold())
        cleaned = []
        for question in questions[:150]:
            if not isinstance(question, dict):
                continue
            kind = question.get('type')
            output = question.get('format')
            if isinstance(kind, str) and kind in FORMATS:
                output, kind = kind, 'written'
            prompt = clip(question.get('prompt'), 12000)
            if not isinstance(kind, str) or kind not in TYPES or not prompt:
                continue
            position = len(cleaned)
            raw_options = question.get('options')
            options = [clip(option, 3000) for option in raw_options[:12]] if isinstance(raw_options, list) else []
            choices = kind in ('single', 'multiple')
            if choices and (len(options) < 2 or not all(options)):
                continue
            raw_answer = question.get('answer')
            answer = []
            if isinstance(raw_answer, list):
                if choices:
                    valid = all(type(option) is int and 0 <= option < len(options) for option in raw_answer)
                    if valid and (kind != 'single' or len(raw_answer) == 1):
                        answer = sorted(set(raw_answer))
                elif kind == 'blank':
                    answer = list(dict.fromkeys(filter(None, (clip(part, 1000) for part in raw_answer[:20]))))
            cleaned.append({
                'id': identifier(paper_id, position, prompt), 'type': kind, 'prompt': prompt,
                'options': options if choices else [], 'answer': answer,
                'explanation': clip(question.get('explanation'), 4000),
                **{k: (question[k][:n] if k=='template' and output=='code' else clip(question[k],n))
                   for k,n in EXTRAS.items() if clip(question.get(k), n)},
                **({'format': output} if kind == 'written' and isinstance(output, str) and output in FORMATS else {}),
            })
        if cleaned:
            paper = {'id': paper_id, 'title': title, 'source': source, 'questions': cleaned}
            stabilize(paper)
            # A selected PDF can contain several sittings under an identical heading.
            key = (paper_id, paper['version']) if keep_variants else paper_id
            papers[key] = paper
    return list(papers.values())


def stabilize(paper):
    # Inserting a question or correcting an answer must not rename later questions.
    # Count duplicate prompts locally, independent of their absolute position.
    seen = {}
    for q in paper['questions']:
        identity = (q['type'], normalize_answer(q['prompt']))
        if q.get('context'):
            identity += (normalize_answer(q['context']),)
        ordinal = seen.get(identity, 0)
        seen[identity] = ordinal + 1
        q['id'] = identifier(paper['id'], *identity, ordinal)
    paper['version'] = identifier(paper['questions'])


def public_paper(paper, *, closed=False):
    # Topics can give away the method. Keep them for set selection and post-attempt review only.
    visible = tuple(k for k in DISPLAY if k!='topic') if closed else DISPLAY
    meta = {k:v for k,v in paper.items() if not closed or k not in ('basis','sources')}
    return {**meta, 'questions': [
        {key: question[key] for key in visible if key in question}
        for question in paper['questions']
    ]}


def normalize_answer(text):
    return ' '.join(unicodedata.normalize('NFKC', text).casefold().split())


def paper_box(mark):
    page,box = mark.get('page'),mark.get('box')
    if (type(page) is not int or not 1 <= page <= 10000 or
            not isinstance(box,list) or len(box)!=4 or
            any(type(v) is not int or not 0 <= v <= 10000 for v in box) or
            box[0]>=box[2] or box[1]>=box[3]):
        raise ValueError('原卷页码或标记范围无效。')
    return {'page':page,'box':box}


def clean_marks(raw):
    if not isinstance(raw, list) or len(raw) > 120:
        raise ValueError('每题最多保存 120 处标记。')
    result = []
    for mark in raw:
        if not isinstance(mark, dict) or mark.get('kind') not in ('highlight', 'underline', 'translate', 'doubt'):
            raise ValueError('题目标记无效。')
        quote, text = mark.get('quote'), mark.get('text', '')
        area = mark.get('area', 'prompt')
        if not isinstance(area, str) or area not in ('context', 'prompt', 'paper', *(str(i) for i in range(12))):
            raise ValueError('标记位置无效。')
        start = mark.get('start', 0)
        if (not isinstance(quote, str) or not quote.strip() or len(quote) > 3000 or
                type(start) is not int or not 0 <= start <= 1000000 or not isinstance(text, str) or len(text) > 4000):
            raise ValueError('请选择有效的题干或选项进行标记。')
        region = paper_box(mark) if area=='paper' and ('box' in mark or 'page' in mark) else {}
        result.append({'kind': mark['kind'], 'quote': quote, 'text': text, 'area': area, 'start': start, **region})
    return result


def clean_review(review, question_ids):
    if review is None:
        return {}
    if not isinstance(review, dict) or not review.keys() <= question_ids:
        raise ValueError('备注与当前试卷不符，请重新打开试卷。')
    result = {}
    for question_id, entry in review.items():
        if not isinstance(entry, dict):
            raise ValueError('题目备注格式无效。')
        note, starred = entry.get('note', ''), entry.get('starred', False)
        if not isinstance(note, str) or type(starred) is not bool or len(note) > 4000:
            raise ValueError('请检查题目备注，最多可写 4000 字。')
        marks = clean_marks(entry.get('marks', []))
        images = entry.get('images', [])
        if (not isinstance(images, list) or len(images) > 4 or
                not all(isinstance(x, dict) and set(x) == {'id', 'filename'} and isinstance(x['id'], str)
                        and isinstance(x['filename'], str) and len(x['filename']) <= 150 for x in images)):
            raise ValueError('请检查本题手写附件。')
        if note.strip() or starred or marks or images:
            result[question_id] = {'note': note, 'starred': starred,
                                   **({'marks': marks} if marks else {}), **({'images': images} if images else {})}
    return result


def grade(paper, answers, review=None):
    question_ids = {q['id'] for q in paper['questions']}
    if not isinstance(answers, dict) or not answers.keys() <= question_ids:
        raise ValueError('作答与当前试卷不符，请重新打开试卷。')
    review = clean_review(review, question_ids)
    rows = []
    for q in paper['questions']:
        if not (paper.get('sheet') or q.get('source_material_id')) and any(
                m.get('area') == 'paper' for m in review.get(q['id'], {}).get('marks', [])):
            raise ValueError('这张试卷没有可标注的原卷。')
        expected = q['answer']
        value = answers.get(q['id'], [] if q['options'] else '')
        if q['options']:
            if (not isinstance(value, list) or len(value) > len(q['options'])
                    or any(type(n) is not int or not 0 <= n < len(q['options']) for n in value)
                    or q['type'] == 'single' and len(value) > 1):
                raise ValueError('选择题的作答格式有误。')
            value = sorted(set(value))
            correct = value == expected if expected else None
        else:
            if not isinstance(value, str):
                raise ValueError('作答必须是文字。')
            value = value[:12000] if q.get('format')=='code' and value.strip() else clip(value,12000)
            correct = normalize_answer(value) in {normalize_answer(x) for x in expected} if expected else None
        if review.get(q['id'], {}).get('images') and not value:
            correct = None
        rows.append({**q, 'response': value, 'correct': correct})
    return {
        'questions': rows,
        'review': review,
        'correct': sum(row['correct'] is True for row in rows),
        'graded': sum(row['correct'] is not None for row in rows),
        'answered': sum(bool(row['response'] or review.get(row['id'], {}).get('images')) for row in rows),
    }
