"""One closed-book boundary for a course's originals, answer sheets and transcriptions."""
from calendar_store import course_identity


def course_exam_ids(exams, exam):
    course = course_identity(exam['course'])
    return {e['id'] for e in exams if course_identity(e['course']) == course}


def closed_drafts(doc, exam_ids, current=None):
    """A different edition or title must not bypass an active attempt on the same original."""
    from paper_store import paper_for

    workspaces = doc.get('workspaces', {})
    spaces = {eid: workspaces[eid] for eid in exam_ids if eid in workspaces}
    busy, blocked = {}, {}
    for eid, item in spaces.items():
        for draft in item.get('drafts', []):
            target = draft['id'], eid
            if draft['paper_id'] not in busy or eid == current:
                busy[draft['paper_id']] = target
            paper = paper_for(item, draft)
            # A mixed error set can include numbered questions from several scans.
            for mid in originals(paper):
                if mid and (mid not in blocked or eid == current):
                    blocked[mid] = target
    if blocked:
        for item in spaces.values():
            for group, key in (('mock_papers', 'id'), ('attempts', 'paper_id')):
                for paper in item.get(group, []):
                    for mid in originals(paper):
                        if mid in blocked:
                            busy.setdefault(paper[key], blocked[mid])
                            break
    return busy, set(blocked)


def originals(paper):
    yield paper.get('material_id')
    for question in paper.get('questions', []):
        yield question.get('source_material_id')


def closed_sources(doc, exam_ids):
    busy, blocked = closed_drafts(doc, exam_ids)
    return set(busy), blocked


def paper_metadata(row):
    """Only bibliographic fields. Do not copy file links, answers or internal identifiers."""
    return {k: row[k] for k in ('year', 'semester', 'paper_type', 'matched_code', 'origin') if row.get(k)}
