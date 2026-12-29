"""Normalize imported calendar, timetable and assessment records."""


def text(value, limit=150):
    if not isinstance(value, str) or len(value.strip()) > limit:
        raise ValueError('文字内容无效或过长。')
    return value.strip()


def row_color(row):
    from academic_import import re
    value=row.get('color','')
    meta={}
    if row.get('source_id'):
        source=row['source_id']
        if not isinstance(source,str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}',source):raise ValueError('日历来源无效。')
        meta['source_id']=source
    if not value:return meta
    if not isinstance(value,str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',value):
        raise ValueError('请选择有效的日历颜色。')
    return {**meta,'color':value.lower()}


def calendar_rows(values):
    from academic_import import date, re, row_color, text
    if not isinstance(values, list) or len(values) > 180:
        raise ValueError('校历最多支持 180 段日期。')
    rows = []
    for row in values:
        if not isinstance(row, dict):
            raise ValueError('校历格式有误。')
        kind, week = row.get('kind', 'teaching'), row.get('week')
        if kind not in ('teaching', 'break', 'exam', 'nonteaching'):
            raise ValueError('请选择教学、假期、考试或其他安排。')
        if week in ('', None):
            week = None
        if (week is not None and (type(week) is not int or not 1 <= week <= 60)) or (kind == 'teaching' and week is None):
            raise ValueError('教学周请填写 1–60 的整数；假期可以不填周次。')
        start, end = row.get('start'), row.get('end')
        try:
            if not all(isinstance(v, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}', v) for v in (start, end)):
                raise ValueError()
            first, last = date.fromisoformat(start), date.fromisoformat(end)
            if first > last:
                raise ValueError()
        except (ValueError, TypeError):
            raise ValueError('请填写有效的起止日期，结束日期不能早于开始日期。') from None
        if kind == 'teaching' and (last - first).days > 6:
            raise ValueError('每个教学周的日期最多为 7 天，请按周拆分。')
        if any(kind=='teaching' and old['kind']=='teaching' and start <= old['end'] and end >= old['start'] for old in rows):
            raise ValueError('教学周日期有重叠，请核对。')
        rows.append({'kind': kind, 'week': week, 'start': start, 'end': end, 'label': text(row.get('label', ''), 80), **row_color(row)})
    return sorted(rows, key=lambda row: row['start'])


def timetable_rows(values, *, keep_location=True):
    from academic_import import row_color, text
    if not isinstance(values, list) or len(values) > 300:
        raise ValueError('课表最多支持 300 项安排。')
    rows = []
    for row in values:
        if not isinstance(row, dict):
            raise ValueError('课表格式有误。')
        course, day, weeks = text(row.get('course', '')), row.get('weekday'), row.get('weeks', [])
        if not course or type(day) is not int or not 1 <= day <= 7:
            raise ValueError('请填写课程，并选择星期。')
        if not isinstance(weeks, list) or len(weeks) > 60 or any(type(w) is not int or not 1 <= w <= 60 for w in weeks):
            raise ValueError('上课周次请填写 1–60，可填写范围或单独的周次。')
        when = text(row.get('time', ''), 80)
        if not when:
            raise ValueError('请填写上课时间或节次。')
        rows.append({'course': course, 'class_type': text(row.get('class_type', ''), 60), 'weekday': day,
                     'time': when, 'weeks': sorted(set(weeks)), **row_color(row)})
        if keep_location:
            rows[-1]['location'] = text(row.get('location', ''), 120)
    return rows


def event_rows(values):
    from academic_import import date, re, row_color, text
    if not isinstance(values,list) or len(values)>5000:raise ValueError('日历安排最多支持 5000 项。')
    rows=[];ids=set()
    for row in values:
        if not isinstance(row,dict):raise ValueError('日历安排格式有误。')
        key=row.get('id');title=text(row.get('title',''));day=row.get('date','');kind=row.get('kind','event')
        if not isinstance(key,str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}',key) or key in ids or not title or kind not in ('exam','event'):raise ValueError('请填写安排名称，并选择考试或事项。')
        try:
            if not isinstance(day,str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}',day):raise ValueError()
            date.fromisoformat(day)
        except (ValueError,TypeError):raise ValueError('请选择有效日期。') from None
        start,end=row.get('start',''),row.get('end','')
        if not isinstance(start,str) or not isinstance(end,str):raise ValueError('时间格式有误。')
        if start or end:
            if not all(isinstance(v,str) and re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d',v) for v in (start,end)) or start>=end:raise ValueError('请填写有效的起止时间。')
        rows.append({'id':key,'title':title,'kind':kind,'date':day,'start':start,'end':end,'location':text(row.get('location',''),120),**row_color(row)})
        ids.add(key)
    return rows


def assessment_rows(values):
    """Keep undated assessments and explicit exam metadata, without invented dates."""
    from academic_import import date, re, text, uuid
    if not isinstance(values,list) or len(values)>300:
        raise ValueError('考试信息最多支持 300 项。')
    result=[]
    for value in values:
        if not isinstance(value,dict):raise ValueError('考试信息格式无效。')
        row={key:text(value.get(key,''),limit) for key,limit in (
            ('course',80),('title',150),('date',10),('date_end',10),('start',5),('end',5),
            ('timing',300),('location',150),('duration',100),('question_types',500),
            ('scope',1000),('requirements',2000),('weight',40),('category',40),('evidence',2000))}
        match=re.match(r'^([A-Za-z]{2,6})\s*(\d{2,4})(?![A-Za-z0-9])',row['course'])
        if match:row['course']=''.join(match.groups()).upper()
        if not row['course'] or not row['title']:raise ValueError('请填写课程代码和考核名称。')
        for key in ('date','date_end'):
            if row[key]:
                if not re.fullmatch(r'\d{4}-\d{2}-\d{2}',row[key]):raise ValueError('请使用完整的年月日。')
                date.fromisoformat(row[key])
        if row['date_end'] and (not row['date'] or row['date_end']<row['date']):raise ValueError('考试日期范围无效。')
        for key in ('start','end'):
            if row[key] and not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d',row[key]):raise ValueError('考试时间无效。')
        if row['start'] and row['end'] and row['start']>=row['end']:raise ValueError('结束时间应晚于开始时间。')
        row['id']=value.get('id') or uuid.uuid4().hex
        if not isinstance(row['id'],str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}',row['id']):raise ValueError('考试标识无效。')
        result.append(row)
    return result


def handbook_record(value):
    from academic_import import Path, text
    if not isinstance(value,dict) or not isinstance(value.get('entries'),list) or not 1<=len(value['entries'])<=50:
        raise ValueError('Module Handbook 考试信息格式无效。')
    course=text(value.get('course'));filename=text(value.get('filename'))
    if not course or not filename or Path(filename).name!=filename or '\\' in filename:
        raise ValueError('Module Handbook 的课程或文件名无效。')
    entries=[]
    for row in value['entries']:
        if not isinstance(row,dict):raise ValueError('考试信息格式无效。')
        entry={key:text(row.get(key,''),limit) for key,limit in [('name',150),('weight',40),('timing',300),('evidence',1000)]}
        if not entry['name'] or not entry['evidence']:raise ValueError('考试信息缺少名称或原文。')
        entries.append(entry)
    return {'course':course,'filename':filename,'entries':entries}


def handbook_date(value):
    from academic_import import datetime, re
    # Slash-only dates can be ambiguous. A year must be printed in the handbook.
    value=re.sub(r'(?<=\d)(st|nd|rd|th)\b','',value,flags=re.I)
    value=re.sub(r'(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日',r'\1年\2月\3日',value.strip())
    for pattern in ('%Y-%m-%d','%Y/%m/%d','%Y.%m.%d','%Y年%m月%d日','%d %B %Y','%d %b %Y','%B %d, %Y','%b %d, %Y','%B %d %Y','%b %d %Y'):
        try:return datetime.strptime(value,pattern).date().isoformat()
        except ValueError:continue
    return ''


def references(values, limit=50):
    from academic_import import IMAGE_SUFFIXES, KINDS, Path, re, text
    if not isinstance(values,list):
        raise ValueError('参考原件信息无效。')
    result = []
    for row in values:
        if not isinstance(row, dict) or row.get('kind') not in KINDS or not isinstance(row.get('id'), str) or not re.fullmatch('[a-f0-9]{64}', row['id']):
            raise ValueError('参考原件信息无效。')
        name = text(row.get('filename', ''), 150)
        if not name or Path(name).name != name or '\\' in name:
            raise ValueError('参考文件名称无效。')
        clean = {'id': row['id'], 'filename': name, 'kind': row['kind']}
        if 'mime' in row:
            if not isinstance(row['mime'], str) or row['mime'] not in IMAGE_SUFFIXES:
                raise ValueError('参考图片类型无效。')
            clean['mime'] = row['mime']
        if clean not in result:
            result.append(clean)
        if len(result)>limit:
            raise ValueError(f'最多保存 {limit} 份参考原件。')
    return result


def week_at(term, iso_date):
    """Explicit calendar lookup; never infer a material's week from its upload date."""
    from academic_import import date
    day = date.fromisoformat(iso_date).isoformat()
    row = next((row for row in term.get('calendar', []) if row['kind']=='teaching' and row['start'] <= day <= row['end']), None)
    return row['week'] if row and row['kind'] == 'teaching' else None
