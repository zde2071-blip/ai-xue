const {test}=require('node:test');const assert=require('node:assert/strict');const {code,when}=require('../web/exam-preparation.js');
test('preparation groups equivalent course codes and preserves date ranges',()=>{for(const label of ['ADS102','ADS 102','ADS102 离散数学'])assert.equal(code(label),'ADS102');assert.equal(when({date:'2026-12-28',date_end:'2027-01-10'}),'2026-12-28 至 2027-01-10');assert.equal(when({timing:'Week 10 Tuesday'}),'Week 10 Tuesday');assert.equal(when({}),'日期待确认');});

const calendar=require('../web/legacy/semester-calendar.js');
test('semester calendar retains two-week exam blocks and filters other semesters',()=>{const t={calendar:[{kind:'teaching',week:1,start:'2026-09-14',end:'2026-09-20',source_id:'school'},{kind:'teaching',week:1,start:'2027-02-22',end:'2027-02-28',source_id:'school'}],sources:[{id:'school',kind:'calendar'},{id:'first',kind:'exam',semester:'2026-1',assessments:[{id:'final',course:'ADS102',title:'Final',date:'2026-12-28',date_end:'2027-01-10',category:'exam'}]},{id:'second',kind:'exam',semester:'2026-2',assessments:[{id:'later',course:'ISA104',title:'Later',date:'2027-04-20'}]}]};assert.deepEqual(calendar.periods(t).map(p=>p.key),['2026-1','2026-2']);const html=calendar.grid(t,'2026-1');assert.match(html,/rowspan="2"/);assert.match(html,/ADS102/);assert.doesNotMatch(html,/ISA104|Later|原件/);});

test('preparation marks the current week at both boundaries and leaves settings unmarked',()=>{const t={sources:[{id:'school',kind:'calendar',school_year:2026}],calendar:[{kind:'teaching',week:1,start:'2026-09-14',end:'2026-09-20',source_id:'school'},{kind:'teaching',week:9,start:'2026-11-09',end:'2026-11-15',source_id:'school'}]};for(const today of ['2026-11-09','2026-11-15']){const html=calendar.grid(t,'2026-1',{preparation:true,today});assert.equal((html.match(/class="exam-current-week"/g)||[]).length,1);assert.match(html,/第 9 周/);assert.doesNotMatch(html,/当前|第 9 教学周/);}for(const options of [{preparation:true,today:'2026-11-16'},{today:'2026-11-09'}])assert.doesNotMatch(calendar.grid(t,'2026-1',options),/exam-current-week/);});

test('current time advances proportionally through the week',()=>{assert.equal(calendar.weekProgress('2026-11-09',new Date('2026-11-09T00:00:00')),0);assert.equal(calendar.weekProgress('2026-11-09',new Date('2026-11-12T12:00:00')),0.5);assert.equal(calendar.weekProgress('2026-11-09',new Date('2026-11-16T00:00:00')),1);});

const {remaining,agendaGroups}=require('../web/exam-preparation.js');
test('countdowns use calendar days and do not invent dates for ranges or unscheduled exams',()=>{
 const today='2026-10-31';
 assert.equal(remaining({date:today},today),'今天');
 for(let days=1;days<=15;days++){
  const date='2026-11-'+String(days).padStart(2,'0');
  assert.equal(remaining({date},today),[1,3,7].includes(days)?days+' 天':'');
 }
 assert.equal(remaining({date:'2026-11-07',date_end:'2026-11-09'},today),'');
 assert.equal(remaining({date:'2026-10-30'},today),'');
 assert.equal(remaining({date:today,date_end:'2026-11-02'},today),'');
 assert.equal(remaining({timing:'Reading week'},today),'');
});

test('exam agenda keeps ongoing ranges, separates past entries, sorts times and leaves inputs intact',()=>{
 const rows=[
  {id:'evening',date:'2026-12-30',start:'18:00'},
  {id:'unknown',timing:'Week 13'},
  {id:'last',date:'2026-11-15'},
  {id:'morning',date:'2026-12-30',start:'09:00'},
  {id:'old',date:'2026-10-01'},
  {id:'ongoing',date:'2026-11-30',date_end:'2026-12-02'}
 ];
 const snapshot=structuredClone(rows);
 const {groups,past}=agendaGroups(rows,'2026-12-02');
 assert.deepEqual([...groups.keys()],['2026-11','2026-12','']);
 assert.deepEqual(groups.get('2026-12').map(r=>r.id),['morning','evening']);
 assert.deepEqual(past.map(r=>r.id),['last','old']);
 assert.deepEqual(rows,snapshot);
});
