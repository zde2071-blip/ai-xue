"""Read just the modular structure from SITS programme specifications.

First-column ownership matters: separate text on a prerequisites line can
look exactly like a module code. Older landscape PDFs even concatenate rows
in their text stream, so read the printed columns in page coordinates.
"""
import base64
from contextlib import closing
import re

from school_sync import COURSE, shape, text
from storage_core import Problem

YEAR = re.compile(r'Level\s*\d+\s*[-–—:]?\s*(?:Year|Stage)\s*([1-9])\b', re.I)
SCHOOL_YEAR = re.compile(r'(20\d\d)/(\d\d)')
PRIOR_YEARS = 3


def programme_years(current):
    """The current specification followed by the three preceding academic years."""
    start = int(current[:4])
    return [f'{start - i}/{(start - i + 1) % 100:02d}' for i in range(PRIOR_YEARS + 1)]


def _lines(page, content):
    import pypdfium2 as pdfium
    turns = page.get_rotation() // 90
    chars = []
    for index in range(content.count_chars()):
        char = chr(pdfium.raw.FPDFText_GetUnicode(content, index))
        if not char.isprintable() or char.isspace():
            continue
        left, bottom, right, top = content.get_charbox(index, loose=True)
        for _ in range(turns):
            left, bottom, right, top = bottom, -right, top, -left
        chars.append((-(bottom + top) / 2, left, right, char))

    def cells(line):
        result = []
        end = None
        for _, left, right, char in sorted(line, key=lambda part: part[1]):
            if end is None or left - end > 6:
                result.append([left, ''])
            elif left - end > 1.1:
                result[-1][1] += ' '
            result[-1][1] += char
            end = right
        return result

    line = []
    for part in sorted(chars):
        if line and part[0] - line[0][0] > 3.2:
            yield cells(line)
            line = []
        line.append(part)
    if line:
        yield cells(line)


def _table(lines, state, page):
    # The header or stage can be on the previous page. Year 2 is Stage 2,
    # not the "Level 1" or FHEQ number which precedes/follows it.
    for index, cells in enumerate(lines):
        x, first = cells[0]
        stage = YEAR.match(first)
        if stage:
            state['year'] = 'Year ' + stage[1]
            state.pop('columns', None)
            continue
        if first.casefold() == 'module code':
            positions = {word: next((col for col, value in cells
                                     if value.casefold().startswith(word)), None)
                         for word in ('module title', 'credit', 'semester')}
            if positions['module title'] and positions['credit']:
                state['columns'] = x, positions['credit'], positions['semester']
            else:
                state.pop('columns', None)
            continue
        code = first.replace(' ', '')
        if 'columns' not in state or not COURSE.fullmatch(code):
            continue
        left, credit, semester = state['columns']
        if abs(x - left) > 12:
            continue
        credits = next((value for col, value in cells if abs(col - credit) < 22
                        and re.fullmatch(r'\d{1,2}(?:\.\d+)?', value)), '')
        if not credits:
            continue
        term = next((value for col, value in cells if semester and abs(col - semester) < 24
                     and re.fullmatch(r'[12](?: and 2)?', value)), '')
        # Multi-line titles may straddle a vertically centred code and credit.
        def title_at(line):
            return ' '.join(value for col, value in line if left + 34 < col < credit - 12)
        title = title_at(cells)
        if not title or title.isdigit():
            fragments = []
            for j in (index - 1, index, index + 1):
                if j == index or (0 <= j < len(lines) and lines[j][0][0] > left + 34):
                    fragments.append(title_at(lines[j]))
            title = ' '.join(filter(None, fragments))
        elif index+1 < len(lines) and len(lines[index+1]) == 1:
            tail = title_at(lines[index+1])
            next_title = (index+2 < len(lines) and COURSE.fullmatch(lines[index+2][0][1])
                          and not title_at(lines[index+2]))
            if tail and not next_title and not COURSE.fullmatch(tail):
                title += ' ' + tail
        if any(c.isalpha() for c in title) and not COURSE.fullmatch(title):
            yield {'code': code, 'title': text(title, 240), 'credits': credits,
                   'term': term, 'year': state.get('year', ''), 'page': page}


def pdf_rows(encoded):
    import pypdfium2 as pdfium
    from source_preview import _pdf_lock
    if not isinstance(encoded, str) or len(encoded) > 8*1024*1024:
        raise Problem('培养方案文件过大。')
    try:
        raw = base64.b64decode(encoded, validate=True)
        if not raw.startswith(b'%PDF-'):
            raise ValueError
        rows, state = [], {}
        with _pdf_lock, pdfium.PdfDocument(raw) as doc:
            if not 1 <= len(doc) <= 160:
                raise ValueError
            for i in range(len(doc)):
                with closing(doc[i]) as page, closing(page.get_textpage()) as content:
                    if content.count_chars() > 60000:
                        raise ValueError
                    if not state and not re.search(r'module\s+code|level\s*\d+\s*[-–—]?\s*(?:stage|year)',
                                                   content.get_text_bounded(), re.I):
                        continue
                    rows.extend(_table(list(_lines(page, content)), state, i+1))
                    if len(rows) > 500:
                        raise ValueError
        return rows
    except (ValueError, IndexError, pdfium.PdfiumError):
        raise Problem('无法读取培养方案的课程表。') from None


def html_rows(rows):
    if not isinstance(rows, list) or len(rows) > 500:
        raise Problem('培养方案课程表格式异常。')
    result = []
    for row in rows:
        shape(row, ('code', 'title', 'credits', 'year', 'term'))
        item = {k: text(row.get(k, ''), n) for k, n in
                (('code', 16), ('title', 240), ('year', 30), ('term', 30), ('credits', 16))}
        if not COURSE.fullmatch(item['code']) or not item['title']:
            raise Problem('培养方案缺少课程代码或名称。')
        result.append(item)
    return result
