// DBA-M15. Exercise the same classic script the two entry points include.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8');
function shell(flags) {
  const window = /** @type {any} */ ({DBA_FEATURES: flags});
  const document = {documentElement:{classList:{add(){}}},body:{prepend(){}},
    getElementById(){return null},createElement(){return {}},addEventListener(){}};
  runInNewContext(read('js/design-v2.js'),{window,document});
  return window.dbaV2;
}
test('M15: classic entry points survive missing/disabled design flag',()=>{
  for(const flags of [undefined,{}, {designV2:false}])assert.equal(shell(flags),undefined);
  for(const p of ['index.html','account.html']){
    const page=read(p);
    assert.ok(page.indexOf('js/features.js')<page.indexOf('js/design-v2.js'));
    assert.match(page,/window\.dbaV2\?\.render/);
  }
});
test('M15: navigation by role respects calendar and club availability',()=>{
  const v=shell({designV2:true});
  const links=(role,ready=false)=>JSON.stringify(v.links(role,ready));
  assert.doesNotMatch(links('client'),/trainees|calendar|admin|review/);
  assert.doesNotMatch(links('trainer'),/calendar/);
  assert.match(JSON.stringify(shell({designV2:true,trainerCalendar:true}).links('trainer')),/calendar/);
  assert.doesNotMatch(links('club'),/trainers|photos|intake/);
  assert.match(links('club',true),/trainers/);
  assert.doesNotMatch(links(''),/client|trainer|intake|chat/);
});
test('M15: current session wins over upcoming and overdue, no changes to response',()=>{
  const v=shell({designV2:true});
  const upcoming=[{id:'old',status:'planned',scheduled_on:'2026-11-10'},
    {id:'today',status:'planned',scheduled_on:'2026-12-23'},
    {id:'x/y',status:'in_progress',title:'<img onerror=bad>'}];
  const result=v.clientDashboard({upcoming,recent:[]},new Date(2026,11,23));
  assert.match(result,/sessions\/x%2Fy/);
  assert.doesNotMatch(result,/<img/);
  assert.match(result,/Продолжить/);
  assert.equal(result.match(/data-v2-day=/g).length,7);
  assert.equal(v.upcoming(upcoming.slice(0,2),'2026-12-23')[0].id,'today');
  assert.equal(upcoming[0].id,'old');
});
test('M15: no fabricated sessions, package, or progress for a new client',()=>{
  const html=shell({designV2:true}).clientDashboard({upcoming:[],recent:[],weeks:[]});
  assert.match(html,/Нет назначений/);
  assert.doesNotMatch(html,/sessions\/|За 4 недели|Пакет|undefined/);
});
test('M15: daily card shows local time and retains session link',()=>{
  const progress={upcoming:[{id:'abc',scheduled_on:'2026-12-25',scheduled_at:'2026-12-25T15:45:00',status:'planned'}],recent:[]};
  const html=shell({designV2:true,homeV21:true}).clientDashboard(progress,new Date(2026,11,25));
  assert.match(html,/Сегодня · 15:45/);
  assert.match(html,/#\/client\/sessions\/abc/);
  assert.doesNotMatch(shell({designV2:true}).clientDashboard(progress),/home-v21|15:45/);
});

test('M15: новая вкладка разборов относится только к тренеру, старое меню возвращается без флага',()=>{
  const flags={designV2:true,siteDesignV154:true,reviewQueue:true,trainerCalendar:true};
  const current=shell(flags);
  assert.deepEqual(Array.from(current.links('trainer'),x=>x[2]),['#/trainer','#/trainees','#/review','#/calendar','#/chat']);
  for(const role of ['client','club',''])assert.doesNotMatch(JSON.stringify(current.links(role)),/#\/review/);
  for(const off of [{siteDesignV154:false},{reviewQueue:false}]){
    assert.match(JSON.stringify(shell({...flags,...off}).links('trainer')),/Ещё/);
  }
});
test('M15: все публичные страницы подключают базовое оформление после флага',()=>{
  for(const file of ['index.html','account.html','report.html']){
    const page=read(file);
    const flag=page.indexOf('js/features.js?v=1.54.2');
    assert.ok(flag>=0&&page.indexOf('assets/ux-core.css?v=1.54.0')>flag);
    for(const m of page.matchAll(/href="(assets\/ux-[a-z]+\.css)\?v=1.54.0"/g))assert.match(read(m[1]),/\.ux154/);
  }
});
