// Strict visible-text parser. Unclear dates, multi-course cells, marks and exam schedules
// cannot become classes. Never relay a page, a whole cell or a navigation URL to AI 学.
const campusTimetable = (() => {
  const course = /\b([A-Z]{2,6})[ -]?(\d{3}(?:TC|[A-Z])?)\b/g;
  const weekday = /\b(mon|tue|wed|thu|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?\b|(?:星期|周)([一二三四五六日天])/i;
  const slots = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:-|–|—|~|至|to|\s)\s*([01]?\d|2[0-3])[:.]([0-5]\d)\b/i;
  const invalid = /\b(?:password|sign[ -]?in|student id|student number|exam(?:ination)?s?|marks?|grades?|results?|transcript|tuition|payment|fee|login|email)\b|密码|学号|考试|成绩|缴费|@|https?:|[?&][\w-]+=|\d{8}/i;
  const days = ['mon','tue','wed','thu','fri','sat','sun'];
  const datePattern = /\b(20\d\d)[-/](\d{1,2})[-/](\d{1,2})\b|\b(\d{1,2})[/-](\d{1,2})[/-](20\d\d)\b/;
  const pad = x=>String(x).padStart(2,'0');
  const visible = e=>e.getClientRects().length && getComputedStyle(e).visibility === 'visible' &&
    !e.closest('[hidden],[aria-hidden=true]');
  function cellText(e) {
    if (!e || !visible(e) || e.querySelector('input,textarea,select,table,[contenteditable]')) return '';
    const value=(e.innerText||'').trim();
    return value.length<=800?value:'';
  }
  function weekList(value) {
    const input = value.replace(/[–—~至]/g,'-').replace(/[，、]/g,',').trim();
    const match = /(?:\bweeks?\b\s*[:：#]?|第)\s*(\d+(?:\s*-\s*\d+)?(?:\s*,\s*\d+(?:\s*-\s*\d+)?)*)/i.exec(input);
    if (!match || /^(?:\s*[-,]|[:.]\d\d)/.test(input.slice(match.index+match[0].length))) return [];
    const values = new Set();
    for (const segment of match[1].split(',')) {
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
    text = text.replace(/\b(?:SIP|TC|TCC|TAICANG|SUZHOU)[-– ]+[A-Z]{1,5}\d{1,4}[A-Z]?\b/g,'')
      .replace(/(?:\broom|\blocation|\bvenue|教室|地点)\s*[:：]?\s*[\w\u4e00-\u9fff.-]+/gi,'');
    const matches = [...text.matchAll(course)].filter(m=>!/^(BLOCK|WEEK|GROUP|ROOM|TABLE|YEAR|COHORT|LEVEL|TERM)$/.test(m[1]));
    const first = matches[0];
    if (!first || matches.some(m=>m[1]+m[2]!==first[1]+first[2])) return null;
    const range=slots.test(text)?text:hints.time||'';
    const times=slots.exec(range);
    if (!times || slots.test(range.slice(times.index+times[0].length))) return null;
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
    } else if (dated && !hints.weeks && !/\bweeks?\b|第\s*\d+周/i.test(text)) {
      item.date = [dated[1]||dated[6],pad(dated[2]||dated[5]),pad(dated[3]||dated[4])].join('-');
      const parsed = new Date(item.date+'T12:00Z');
      if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0,10)!==item.date) return null;
    } else return null;
    // Keep class type reusable for learning templates. Do not forward group codes or staff.
    const kind = /\b(lecture|tutorial|lab(?:oratory)?|seminar|workshop|practical|studio|lec|tut)\b|讲座|实验课|研讨课/i.exec(text)?.[0];
    if (kind) item.kind = ({lab:'Lab',laboratory:'Lab',lec:'Lecture',tut:'Tutorial'})[kind.toLowerCase()]||kind;
    const title=hints.title;
    if (title && title.length<=150 && !/[\r\n]/.test(title) && !invalid.test(title) &&
        !slots.test(title) && !weekday.test(title)) item.title=title.trim();
    return item;
  }
  const headings='h1,h2,h3,caption,[role=heading]';
  function pageLabels(doc){
    return [doc.title||'',...[...doc.querySelectorAll(headings)]
      .filter(el=>visible(el)&&!el.querySelector('a[href]')&&el.innerText.length<=180)
      .map(el=>el.innerText)];
  }
  function isSchedule(doc){
    return pageLabels(doc).some(s=>/\b(?:my timetable|class timetable|teaching timetable|class schedule)\b|个人课表|我的课表/i.test(s));
  }
  function mismatched(doc,term){
    return pageLabels(doc).some(label=>{
      if (/exam(?:ination)?s? (?:timetable|schedule)|考试(?:时间)?表/i.test(label)) return true;
      if (!term || !/semester|sem\s*\d|academic year|timetable|学年|学期|课表/i.test(label)) return false;
      const year=label.match(/\b(20\d\d)\s*[\/–-]\s*(?:20)?\d\d\b/)?.[1];
      const part=label.match(/\b(?:sem(?:ester)?\s*|S)([12])\b/i)?.[1]||
        label.match(/第\s*([一二12])\s*学期/)?.[1]?.replace('一','1').replace('二','2');
      return (year&&year!==term.slice(0,4))||(part&&part!==term.slice(-1));
    });
  }
  // One day may span several timetable columns. Locate the weekday by geometry.
  function dayAt(cell,columns){
    const rect=cell.getBoundingClientRect();
    const center=(rect.left+rect.right)/2;
    const hits=columns.filter(({box})=>box.top<rect.top && box.left<=center && center<box.right);
    return hits.length===1 ? hits[0].day : '';
  }
  function scanTable(table,take){
    if (!visible(table)||invalid.test(table.caption?.innerText||'')) return;
    const rows=[...table.rows].slice(0,521);
    const header=rows.find(row=>visible(row)&&row.cells.length>1&&(
      [...row.cells].filter(cell=>weekday.test(cellText(cell))).length>=2||
      /week|time|module|course|周次|课程|时间/i.test(row.innerText)));
    if (!header||invalid.test(header.innerText)) return;
    const labels=[...header.cells].map(cellText);
    const columns=[...header.cells].flatMap((cell,i)=>weekday.test(labels[i])?
      [{day:labels[i],box:cell.getBoundingClientRect()}]:[]);
    for (const row of rows) {
      if (row===header||!visible(row)) continue;
      const cells=[...row.cells].map(cellText);
      if (columns.length>1) {
        cells.forEach((text,i)=>{
          if (!text) return;
          const day=dayAt(row.cells[i],columns);
          if (day) take(parse(text,{day,time:cells[0]}));
        });
      } else {
        const col=pattern=>cells[labels.findIndex(label=>pattern.test(label))]||'';
        const text=cells.filter((_,i)=>!/^(?:room|location|venue|教室|地点)$/i.test(labels[i]||'')).join('\n');
        take(parse(text,{
          day:col(/^(?:day|weekday|星期)$/i),date:col(/^(?:date|日期)$/i),
          weeks:col(/^(?:(?:teaching )?week(?:s| no\.?)?|周次)$/i),
          title:col(/^(?:(?:module |course )?(?:title|name)|课程名称)$/i)
        }));
      }
    }
  }
  function positionedCards(doc,take){
    // e-Bridge also lays out classes independently of table cells. Use bounded,
    // visible elements only, dropping an ambiguous card rather than guessing.
    const walker=doc.createTreeWalker(doc.body,4); // SHOW_TEXT
    const seen=new Set(),columns=[],cards=new Set();
    for(let visited=0;visited<20000;visited++){
      const node=walker.nextNode();
      if (!node) break;
      const text=node.nodeValue.trim(),el=node.parentElement;
      if (!text||!el||el.closest('script,style,table,input,textarea,select,[contenteditable]')) continue;
      if (text.length<15 && text.match(weekday)?.[0]===text && visible(el)){
        let column=el;
        while(column.parentElement && column.parentElement!==doc.body &&
            column.parentElement.textContent.trim()===text) column=column.parentElement;
        if (!seen.has(column)){
          seen.add(column);
          columns.push({day:text,box:column.getBoundingClientRect()});
        }
      }
      if (!/\bweeks?\b|第\s*\d+/i.test(text)) continue;
      let card=el;
      for(let up=0;up<6 && card && card!==doc.body;up++,card=card.parentElement){
        if(card.textContent.length>800) break;
        if(slots.test(cellText(card))&&/\b[A-Z]{2,6}[ -]?\d{3}/.test(card.textContent)){
          cards.add(card);break;
        }
      }
    }
    if(columns.length<2||columns.length>50)return;
    for(const card of cards){
      const day=dayAt(card,columns);
      if(day)take(parse(cellText(card),{day}));
    }
  }
  function read(doc,term){
    if(!doc.body||doc.querySelector('input[type=password]')||mismatched(doc,term))return [];
    const output=new Map();
    const take=row=>{
      if(!row)return;
      const key=[row.code,row.kind,row.date||row.weekday,row.start,row.end,row.weeks].join('|');
      if(!output.has(key)||row.title)output.set(key,row);
    };
    for (const table of doc.querySelectorAll('table'))scanTable(table,take);
    for (const card of doc.querySelectorAll('.timetable .event,.timetable .activity,.timetable-event,.fc-event,[role=grid] [role=row]'))take(parse(cellText(card)));
    if(isSchedule(doc)||doc.querySelector('.timetable,[role=grid]'))positionedCards(doc,take);
    return output.size>500?[]:[...output.values()];
  }
  function nextLink(doc) {
    if (doc.querySelector('input[type=password]')||isSchedule(doc)) return '';
    const schedule = /^(?:view )?(?:(?:my|personal|student) )?(?:(?:class|teaching|personal) )?(?:timetable|class schedule)(?: plus)?$|^(?:我的|个人)?课(?:程)?表$/i;
    const hub = /^(?:my programme|my studies|student home|academic information|my modules|我的学习)$/i;
    const links = [...doc.querySelectorAll('a[href]')].filter(a=>visible(a) && !a.hasAttribute('download') &&
      a.origin===location.origin && a.href!==location.href && !a.username && !a.password &&
      !/logout|signout|delete|cancel|withdraw|submit|register|enrol|exam|change|password|\.pdf/i.test(a.pathname+a.search));
    for (const pattern of [schedule,hub]) {
      const hits=new Set(links.filter(a=>pattern.test(a.innerText.trim().replace(/\s+/g,' '))).map(a=>a.href));
      if(hits.size===1)return [...hits][0];
      if(hits.size>1)return '';
    }
    return '';
  }
  return {read,nextLink,isSchedule,mismatched};
})();
