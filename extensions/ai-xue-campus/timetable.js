// Strict visible-text parser. Unclear dates, multi-course cells, marks and exam schedules
// cannot become classes. Never relay a page, a whole cell or a navigation URL to AI 学.
const campusTimetable = (() => {
  const course = /\b([A-Z]{2,6})[ -]?(\d{3}[A-Z]?)\b/g;
  const weekday = /\b(mon|tue|wed|thu|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?\b|(?:星期|周)([一二三四五六日天])/i;
  const slots = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:-|–|—|~|至|to|\s)\s*([01]?\d|2[0-3])[:.]([0-5]\d)\b/i;
  const invalid = /\b(?:password|sign[ -]?in|student id|student number|exam(?:ination)?s?|marks?|grades?|results?|transcript|tuition|payment|fee|login|email)\b|密码|学号|考试|成绩|缴费|@|https?:|[?&][\w-]+=|\d{8}/i;
  const days = ['mon','tue','wed','thu','fri','sat','sun'];
  const datePattern = /\b(20\d\d)[-/](\d{1,2})[-/](\d{1,2})\b|\b(\d{1,2})[/-](\d{1,2})[/-](20\d\d)\b/;
  const pad = x=>String(x).padStart(2,'0');
  const visible = e=>e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' &&
    !e.closest('[hidden],[aria-hidden=true]');
  function cellText(e) {
    if (!e || !visible(e) || e.querySelector('input,textarea,select,table,[contenteditable]')) return '';
    return e.innerText.trim().slice(0,800);
  }
  function weekList(value) {
    const input = value.replace(/[–—~至]/g,'-').replace(/[，、]/g,',').trim();
    const match = /(?:\bweeks?\b\s*[:：#]?|第)\s*([0-9][0-9, -]*)(?:周)?/i.exec(input);
    if (!match) return [];
    const values = new Set();
    for (const segment of match[1].trim().replace(/\s*-\s*/g,'-').split(/[, ]+/)) {
      if (!/^\d{1,2}(-\d{1,2})?$/.test(segment)) return [];
      const [first,last=first] = segment.split('-').map(Number);
      if (first < 1 || last > 13 || first > last) return [];
      for (let i=first;i<=last;i++) {
        if (/\bodd\b|单周/i.test(input) && !(i%2)) continue;
        if (/\beven\b|双周/i.test(input) && i%2) continue;
        values.add(i);
      }
    }
    return [...values].sort((a,b)=>a-b);
  }
  function parse(text, hints={}) {
    if (!text || text.length>1600 || invalid.test(text)) return null;
    // Room codes such as AB123 can look identical to module codes.
    text = text.replace(/(?:\broom|\blocation|\bvenue|教室|地点)\s*[:：]?\s*[\w\u4e00-\u9fff.-]+/gi,'');
    const matches = [...text.matchAll(course)].filter(m=>!/^(BLOCK|WEEK|GROUP|ROOM|TABLE|YEAR|COHORT|LEVEL|TERM)$/.test(m[1]));
    const first = matches[0];
    if (!first || matches.some(m=>m[1]+m[2]!==first[1]+first[2])) return null;
    const times = slots.exec(text) || slots.exec(hints.time || '');
    if (!times || slots.test(text.slice(times.index+times[0].length)) && slots.test(text)) return null;
    const start = pad(times[1])+':'+times[2], end = pad(times[3])+':'+times[4];
    if (start>=end) return null;
    const item = {code:first[1]+first[2], start,end};
    const weekText = hints.weeks ? 'Weeks '+hints.weeks.replace(/^weeks?[: ]*/i,'') : text;
    const weeks = weekList(weekText);
    const day = weekday.exec(hints.day || '') || weekday.exec(text);
    const dated = datePattern.exec(hints.date || hints.day || '') || datePattern.exec(text);
    if (weeks.length && day) {
      item.weekday = day[1] ? days.indexOf(day[1].toLowerCase())+1 : Math.min(7,'一二三四五六日天'.indexOf(day[2])+1);
      item.weeks = weeks;
    } else if (dated && !weeks.length && !/\bweeks?\b|第\s*\d+周/i.test(text)) {
      item.date = [dated[1]||dated[6],pad(dated[2]||dated[5]),pad(dated[3]||dated[4])].join('-');
      const parsed = new Date(item.date+'T12:00Z');
      if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0,10)!==item.date) return null;
    } else return null;
    const room = hints.room || /(?:\broom|\blocation|\bvenue|教室|地点)\s*[:：]?\s*([\w\u4e00-\u9fff.-]+(?: [A-Z]?\d[\w.-]*)?)/i.exec(text)?.[1] ||
      /\b(?:[A-Z]{1,3}[- ]?)\d{2,3}(?:[A-Z]|\.\d+)?\b/.exec(text.replace(course,''))?.[0];
    const kind = /\b(lecture|tutorial|lab(?:oratory)?|seminar|workshop|practical|studio|lec|tut)\b|讲座|实验课|研讨课/i.exec(text)?.[0];
    const title = hints.title || /^(?:\s*[-:·–]\s*|\s+)([^\n|]{2,110})/.exec(text.slice(first.index+first[0].length))?.[1];

    if (kind) item.kind = kind;
    if (title && title.length<=150 && !invalid.test(title) && !weekday.test(title) && !slots.test(title) &&
        !/week|第\s*\d+周|^\d+|^(room|location|venue)\b/i.test(title) && title!==room && title!==kind) {
      item.title = title.trim();
    }
    return item;
  }
  function read(doc) {
    if (doc.querySelector('input[type=password]')) return [];
    const output = new Map();
    const take = row=>{
      if (row && output.size<500) output.set(JSON.stringify(row),row);
    };
    for (const table of doc.querySelectorAll('table')) {
      if (!visible(table)) continue;
      const rows = Array.from(table.rows).slice(0,520);
      const header = rows.find(row=>/week|time|module|course|周次|课程|时间/i.test(row.innerText) ||
        [...row.cells].filter(cell=>weekday.test(cell.innerText)).length>=2);
      if (!header || invalid.test(header.innerText) || invalid.test(table.caption?.innerText || '')) continue;
      const labels = [...header.cells].map(cellText);
      const grid = labels.filter(v=>weekday.test(v)).length>=2;
      for (const row of rows) {
        if (!visible(row)) continue;
        const cells = [...row.cells].map(cellText);
        const text = cells.filter((_,i)=>!/^(room|location|venue|教室|地点)$/i.test(labels[i]||'')).join('\n');
        if (grid) {
          const leading = cells[0] || '';
          for (let j=0;j<cells.length;j++) {
            if (weekday.test(labels[j]||'')) take(parse(cells[j],{day:labels[j],time:leading}));
          }
        } else {
          const col = re=>cells[labels.findIndex(l=>re.test(l.trim()))] || '';
          take(parse(text,{
            day:col(/^(?:day|weekday|星期)$/i), date:col(/^(?:date|日期)$/i),
            weeks:col(/^(?:teaching )?week(?:s| no\.?)?$|^周次$/i),
            title:col(/^(?:module |course )?(?:title|name)$|^课程名称$/i),
            room:col(/^(room|location|venue|教室|地点)$/i)
          }));
        }
      }
    }
    for (const card of doc.querySelectorAll('.timetable .event,.timetable .activity,.timetable-event,.fc-event,[role=grid] [role=row]')) {
      take(parse(cellText(card)));
    }
    return [...output.values()];
  }
  function nextLink(doc) {
    if (doc.querySelector('input[type=password]')) return '';
    const schedule = /^(?:(?:my|personal|student|view) )?(?:(?:class|teaching|personal) )?(?:timetable|class schedule)(?: plus)?$|^(?:我的|个人)?课(?:程)?表$/i;
    const hub = /^(?:my programme|my studies|student home|academic information|my modules|我的学习)$/i;
    const links = [...doc.querySelectorAll('a[href]')].filter(a=>visible(a) && !a.hasAttribute('download') &&
      a.origin===location.origin && a.href!==location.href && !a.username && !a.password &&
      !/logout|signout|delete|cancel|withdraw|submit|register|enrol|exam|change|\.pdf/i.test(a.pathname));
    for (const pattern of [schedule,hub]) {
      const hits = links.filter(a=>pattern.test(a.innerText.trim().replace(/\s+/g,' ')));
      if (hits.length===1) return hits[0].href;
    }
    return '';
  }
  return {read,nextLink};
})();
