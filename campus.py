"""XJTLU calendar and e-Bridge imports share one versioned calendar write."""
from datetime import date
from io import BytesIO
import re
from zipfile import ZipFile, ZIP_DEFLATED

import calendar_store
import xjtlu_calendar as school


def extension(root):
    output = BytesIO()
    with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
        for name in ('manifest.json','connect.js','worker.js','portal.js','timetable.js'):
            archive.writestr(name, (root/'extensions'/'ai-xue-campus'/name).read_bytes())
    return output.getvalue()


def dates():
    for term in school.STARTS:
        for row in school.calendar(term)['weeks']:
            label = row['label']
            kind = ('teaching' if not row['is_break'] else 'exam' if 'exam' in label.lower()
                    else 'nonteaching' if label.startswith('Reading') else 'break')
            yield {'kind':kind, 'label':label, 'start':row['start_date'], 'end':row['end_date'],
                   'week':int(label.split()[-1]) if kind=='teaching' else None}


def timetable(term, classes):
    if term not in school.STARTS or not isinstance(classes,list) or not 1 <= len(classes) <= 500:
        raise ValueError
    groups, titles = {}, {}
    for row in classes:
        if not isinstance(row,dict) or set(row)-{'code','title','kind','start','end','weekday','weeks','date'}:
            raise ValueError
        code, title, kind = (row.get(k,'') for k in ('code','title','kind'))
        if (not re.fullmatch('[A-Z]{2,6}[0-9]{3}(?:TC|[A-Z])?',code) or not isinstance(title,str)
                or len(title)>150 or not isinstance(kind,str) or len(kind)>60):
            raise ValueError
        start,end = row['start'],row['end']
        if not all(re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d',v) for v in (start,end)) or start>=end:
            raise ValueError
        if 'date' in row:
            if 'weeks' in row or 'weekday' in row:
                raise ValueError
            day = date.fromisoformat(row['date'])
            weekday = day.isoweekday()
            weeks = [i for i in range(1,14) if school.teaching_day(term,i,weekday)==day]
        else:
            weekday, weeks = row['weekday'],row['weeks']
        if not isinstance(weeks,list) or not 1 <= len(weeks) <= 13:
            raise ValueError
        for week in weeks:
            school.teaching_day(term,week,weekday)
        groups.setdefault((code,kind.strip(),weekday,start+'–'+end),set()).update(weeks)
        if title.strip():
            titles[code]=title.strip()
    return [{'course':code,'class_type':kind,'weekday':day,'time':time,'weeks':sorted(weeks),
             'semester':term} for (code,kind,day,time),weeks in groups.items()], titles


def options():
    return {'term':school.current_term(), 'terms':list(school.STARTS), 'pdf':school.PDF}


def import_school(app, data, save=False):
    store = calendar_store.Calendar(vars(app))
    doc = store.document()
    if doc['etag'] != data.get('etag'):
        raise app.Problem('日历已更改，请重新打开学习设置后再导入。',409)
    year_id = 'xjtlu-2026'
    sources = {s['id']:s for s in doc['sources']}

    def apply(key, kind, name, rows, **meta):
        source = sources.get(key)
        if source and (source['kind']!=kind or source['type']!='import' or source.get('reference_ids')):
            raise app.Problem('日历来源标识冲突，请检查已有来源。',409)
        sources[key] = {'id':key,'name':name,'kind':kind,'type':'import',**(source or {}),**meta}
        doc[kind] = [r for r in doc[kind] if r.get('source_id')!=key]+[dict(r,source_id=key) for r in rows]

    calendar = list(dates())
    existing = year_id in sources
    if not existing or 'classes' not in data:
        apply(year_id,'calendar','西浦 · 2026/27',calendar,school_year=2026)
    result = {'calendar':calendar, 'existing':existing, 'classes':[], 'titles':{}}
    if 'classes' in data:
        term = data.get('term')
        try:
            rows,titles = timetable(term,data['classes'])
        except (KeyError,TypeError,ValueError):
            raise app.Problem('课表日期、周次或课程信息不完整，请核对学期或改用文件导入。') from None
        key = 'ebridge-'+term
        result.update(classes=rows,titles=titles,existing=key in sources)
        apply(key,'timetable','e-Bridge · '+term,rows,semester=term,
              calendar_source_id=year_id,course_titles=titles)
    doc['sources']=list(sources.values())
    store.normalize(doc)
    if save:
        saved = store.save(doc)
        return {'courses':calendar_store.imported_courses(saved)}
    return result
