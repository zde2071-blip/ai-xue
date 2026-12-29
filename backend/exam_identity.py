"""Identify a school sitting across timetable, handbook and current sync imports."""
from collections import defaultdict
import re

from calendar_store import course_identity


def attempt(row):
    # Only old imports lack a round. A resit opportunity in the syllabus
    # or grading notes says nothing about the scheduled sitting.
    return row.get('attempt') or ('resit' if re.search(
        r'补考|(?<![a-z])re[- ]?(?:sit|assessment)s?(?![a-z])', row.get('title', ''), re.I) else 'normal')


def title_identity(title):
    name = re.sub(r'[\s（）()_-]', '', title.casefold()).replace('补考', '')
    if name in ('期末', '期末考试', '期末笔试', '期末考试笔试', 'finalexam', 'finalexamination', 'finalwrittenexam'):
        return 'final'
    if name in ('期中', '期中考试', 'midtermexam'):
        return 'midterm'
    numbered = re.fullmatch(r'第(\d+|[一二三四五六七八九十])次(?:随堂|课堂)?(?:小测验|测验)', name)
    if numbered:
        number = numbered[1]
        return 'quiz' + (number if number.isdigit() else str('一二三四五六七八九十'.index(number) + 1))
    return re.sub(r'^(?:随堂|课堂)?(?:测验|小测验|quiz|classtest)', 'quiz', name)


def same_sitting(old, new):
    """Only pair one legacy school import with one compatible, dated school row."""
    if old.get('date_end') or new.get('date_end') or old.get('merged_from') or new.get('merged_from'):
        return False
    if any(old.get(k) and new.get(k) and old[k] != new[k]
           for k in ('school_term', 'assessment_key', 'weight', 'time_type', 'start', 'end', 'due_time', 'admission', 'seat')):
        return False
    if old.get('location') and new.get('location'):
        # Separate allocation instructions can follow the same list of rooms.
        def rooms(row):
            return re.sub(r'\s+', '', re.split('[，,]', row['location'], maxsplit=1)[0])
        if rooms(old) != rooms(new):
            return False
    left, right = title_identity(old['title']), title_identity(new['title'])
    if old['origin'] == 'ebridge':
        return (left == right == 'final' and new.get('assessment_key', 'final') == 'final'
                and new.get('time_type') != 'deadline' and bool(old.get('start'))
                and old['start'] == new.get('start'))
    if not old.get('weight') or old['weight'] != new.get('weight'):
        return False
    # Some handbook quizzes used end for a deadline before due_time existed.
    if new.get('time_type') == 'deadline':
        return (left in ('quiz', 'quiz1') and right == 'quiz' and not old.get('start')
                and '截止' in old.get('timing', '') and bool(old.get('end'))
                and old['end'] == new.get('due_time') and 'end' not in old.get('manual', []))
    return (left == right and bool(re.fullmatch(r'quiz\d+', left))
            and (bool(old.get('start') and new.get('start'))
                 or bool(old.get('location') and old['location'] == new.get('location'))))


def school_pairs(rows):
    buckets = defaultdict(list)
    for row in rows:
        if row.get('origin') in ('ebridge', 'handbook', 'school') and row.get('date'):
            title = title_identity(row.get('title', ''))
            if title == 'final' or re.fullmatch(r'quiz\d*', title):
                buckets[course_identity(row['course']), row['date'], attempt(row), title == 'final'].append(row)
    for group in buckets.values():
        # Multiple possible matches are ambiguous, not permission to discard one.
        if len(group) != 2:
            continue
        old, new = sorted(group, key=lambda r: r['origin'] == 'school')
        if old['origin'] != 'school' and new['origin'] == 'school' and same_sitting(old, new):
            yield old, new


def aliases(rows):
    return {r['merged_from']: r['id'] for r in rows if r.get('merged_from')}


def notice_ids(row, redirect):
    return list(dict.fromkeys(redirect.get(key, key) for key in row.get('exam_ids', [])))
