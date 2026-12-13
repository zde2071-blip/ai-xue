"""Reviewed XJTLU student dates. No account login or AI is needed for this public calendar."""
from datetime import date, datetime, timedelta
from datetime import timezone

XJTLU = '03zmrmn05'
PDF = 'https://www.xjtlu.edu.cn/wp-content/uploads/2026/08/ACADEMIC-CALENDAR-2026-27-FOR-STUDENT-XJTLU.pdf'

# The non-teaching week between weeks 3 and 4 in S1 is intentional.
STARTS = {
    '2026-1': (date(2026,9,7), date(2026,9,14), date(2026,9,21),
               *(date(2026,10,5)+timedelta(weeks=i) for i in range(10))),
    '2026-2': tuple(date(2027,2,22)+timedelta(weeks=i) for i in range(13)),
}


def today():
    return datetime.now(timezone(timedelta(hours=8))).date()


def current_term():
    day = today()
    if date(2026,8,31) <= day < date(2027,2,15):
        return '2026-1'
    if date(2027,2,15) <= day <= date(2027,9,5):
        return '2026-2'
    return ''  # Never project a past calendar into an unpublished year.


def teaching_day(semester, week, weekday):
    if (semester not in STARTS or type(week) is not int or not 1 <= week <= 13
            or type(weekday) is not int or not 1 <= weekday <= 7):
        raise ValueError
    return STARTS[semester][week-1]+timedelta(days=weekday-1)


def calendar(semester):
    if semester not in STARTS:
        return None
    weeks = []

    def add(label, start, end, closed=True):
        weeks.append({'label':label, 'start_date':start.isoformat(), 'end_date':end.isoformat(),
                      'is_break':closed})

    for index, monday in enumerate(STARTS[semester],start=1):
        start, end = monday, monday+timedelta(days=6)
        if semester=='2026-1' and index==3:
            end = date(2026,9,24)
            add('Mid-Autumn Festival', date(2026,9,25), date(2026,9,25))
            add('National Day break', date(2026,9,28), date(2026,10,4))
        if semester=='2026-2' and index==7:
            add('Qingming Festival', monday, monday)
            start = date(2027,4,6)
        if semester=='2026-2' and index==10:
            end = date(2027,4,30)
            add('Labour Day break',date(2027,5,1),date(2027,5,4))
        if semester=='2026-2' and index==11:
            start = date(2027,5,5)
        add('Week '+str(index),start,end,False)
    if semester=='2026-1':
        add('Reading weeks', date(2026,12,14), date(2026,12,27))
        add('Examinations',date(2026,12,28),date(2026,12,31))
        add('New Year',date(2027,1,1),date(2027,1,1))
        add('Examinations',date(2027,1,4),date(2027,1,8))
        add('Spring Festival break',date(2027,2,4),date(2027,2,12))
    else:
        add('Reading week',date(2027,5,24),date(2027,5,30))
        add('Examinations',date(2027,5,31),date(2027,6,11))
        add('Dragon Boat Festival',date(2027,6,12),date(2027,6,12))
        add('Reading weeks (resits)',date(2027,7,19),date(2027,8,1))
        add('Resit examinations',date(2027,8,2),date(2027,8,7))
    return {'title':'XJTLU · 2026/27 S'+semester[-1],
            'weeks':sorted(weeks,key=lambda w:w['start_date'])}
