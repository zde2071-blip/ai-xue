"""A task owns its student work. Only its calendar appointments are repeatable."""
from copy import deepcopy
import json
from urllib.parse import urlsplit

from storage_core import Problem, digest, uid

# Older tasks carry a single appointment inline. For a multi-step task the
# same fields, evidence, manual protections and reminders live on each step.
SLOT_LIMITS = {
    'time_type': 12, 'date': 10, 'date_end': 10, 'timing': 300, 'start': 5, 'end': 5,
    'admission': 5, 'duration': 100, 'release_date': 10, 'release_time': 5, 'release_note': 200,
    'period_days': 4, 'due_time': 5, 'submission': 500, 'online_url': 2000,
    'location': 200, 'seat': 50, 'area': 100, 'entrance': 100,
}
SCHEDULE_STATE = ('checked', 'school_resolution', 'date_resolution')
CLOCK = ('date', 'date_end', 'start', 'end', 'admission', 'due_time', 'time_type',
         'release_date', 'release_time', 'period_days')


COMPONENT_FIELDS = ('component', 'component_weight', 'component_rule')


def component_view(doc, row):
    """Read the approved group facts into a copy, preserving per-task evidence."""
    key = row.get('component_id')
    if key:
        groups = doc.get('assessment_components', {})
        group = groups.get(key) if isinstance(key, str) and isinstance(groups, dict) else None
        if (not isinstance(group, dict) or not isinstance(group.get('fields'), dict)
                or group.get('course') != row.get('course')):
            raise Problem('考核项目无法读取，原文件已保留。', 409)
        row.update({k: v for k, v in group['fields'].items() if k in COMPONENT_FIELDS})
    return row


def store_components(doc):
    """Share identical confirmed rules within a course/term/round.

    Independently approved changes can coexist. Editing one task must never
    change any sibling that the student didn't select in the preview.
    """
    rows = doc['exams'].copy()
    groups = dict(doc.get('assessment_components', {}))
    changed = False
    for key, item in rows.items():
        if not any(k in item for k in COMPONENT_FIELDS):
            continue
        changed = True
        row = rows[key] = dict(item)
        fields = {k: row.pop(k) for k in COMPONENT_FIELDS if k in row}
        row.pop('component_id', None)
        if not any(fields.values()):
            continue
        group = {k: row.get(k, '') for k in ('course', 'school_term', 'attempt')}
        group['fields'] = fields
        ident = digest(json.dumps(group, sort_keys=True))[:32]
        groups[ident] = group
        row['component_id'] = ident
    if not changed:
        return doc
    active = {row.get('component_id') for row in rows.values()}
    return {**doc, 'exams': rows, 'assessment_components': {k: v for k, v in groups.items() if k in active}}


def check_link(value):
    try:
        url = urlsplit(value)
        if (url.scheme == 'https' and url.hostname and url.username is None
                and '\\' not in value and not any(c.isspace() for c in value)
                and url.port != 0):
            return
    except ValueError:
        pass
    raise Problem('请填写完整的 HTTPS 入口链接。')


def reset_clock(row, changed):
    if changed.intersection(CLOCK):
        row.pop('school_resolution', None)
    if 'date' in changed:
        row.pop('checked', None)
        row.pop('date_resolution', None)


def take_schedule(row):
    """Move, never copy, inline scheduling state to the first named appointment."""
    slot = {k: row.pop(k) for k in (*SLOT_LIMITS, *SCHEDULE_STATE) if k in row}
    for bag in ('references', 'field_sources'):
        refs = row.get(bag, {})
        slot[bag] = {k: refs.pop(k) for k in SLOT_LIMITS if k in refs}
    manual = set(row.get('manual', []))
    slot['manual'] = sorted(manual.intersection(SLOT_LIMITS))
    row['manual'] = sorted(manual.difference(SLOT_LIMITS))
    return slot


def edit_arrangements(row, data):
    """Only edit appointments owned by this task, never accept client metadata."""
    from exam_store import clean_fields, field

    items = data['arrangements']
    if not isinstance(items, list) or not items:
        raise Problem('至少保留一次安排。')
    previous = {s['key']: s for s in row.get('arrangements', [])}
    inline = not previous
    if inline:
        previous['main'] = take_schedule(row)
    result = []
    removed = data.get('removed_arrangements', [])
    if not isinstance(removed, list) or not all(isinstance(k, str) for k in removed):
        raise Problem('请检查移除的安排。')
    for i, item in enumerate(items):
        if not isinstance(item, dict) or set(item) - {'key', 'label', 'fields'}:
            raise Problem('请检查安排内容。')
        key = item.get('key', '')
        if not isinstance(key, str) or key and key not in previous:
            raise Problem('安排已变化，请重新打开后再保存。', 409)
        # The first appointment of an existing single task keeps its sources.
        if inline and not i and not key and 'main' not in removed:
            key = 'main'
        slot = deepcopy(previous.pop(key)) if key else {'key': uid(), 'manual': []}
        label = field(item.get('label', ''), 150)
        if not label and len(items) > 1:
            raise Problem('请填写每次安排的名称。')
        values = clean_fields(item.get('fields'))
        if values.keys() - SLOT_LIMITS.keys():
            raise Problem('请将考核内容填写在任务中。')
        values['label'] = label
        changed = {k for k, v in values.items() if slot.get(k, '') != v}
        for bag in ('references', 'field_sources'):
            for k in changed:
                slot.get(bag, {}).pop(k, None)
        slot.update(values, key=key or slot['key'], manual=sorted(set(slot.get('manual', [])) | changed))
        reset_clock(slot, changed)
        result.append(slot)
    if set(removed) != previous.keys():
        raise Problem('安排清单有变化，请确认要移除的安排。', 409)
    row['arrangements'] = result

