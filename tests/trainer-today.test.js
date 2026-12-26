import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as week from '../js/supabase/trainer-week.js';

const source=readFileSync(new URL('../js/design-v2.js',import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function mount(flags={},api={}) {
  const window=/** @type {any} */ ({
    DBA_FEATURES:{designV2:true,trainerToday:true,reviewQueue:true,trainerCalendar:true,checkins:true,...flags},
    dbaTrainerWeek:week,dbaTrainerWeekApi:{listTrainerWeek:async()=>[]},
    dbaListReviewQueue:async()=>[],dbaCheckinsApi:{listCheckinMisses:async()=>({})},...api
  });
  let html='',expire=()=>{};
  const button=/** @type {any} */ ({}),time={textContent:''};
  const list={children:/** @type {any[]} */ ([]),set innerHTML(value){
    this.children=Array.from(value.matchAll(/<div>(.*?)<\/div>/g),m=>({innerHTML:m[1]}));
  }};
  const root={isConnected:true,querySelector:s=>(s==='button'||s==='.day-update button')?button:s==='[data-today-list]'?list:time};
  const app={insertAdjacentHTML(){},querySelector:s=>s==='h1'?{insertAdjacentHTML:(_,text)=>{html=text}}:
    s==='[data-trainer-today]'&&html.includes('data-trainer-today')?root:null};
  const document={documentElement:{dataset:{},classList:{add(){}}},body:{prepend(){}},getElementById:id=>id==='app'?app:id==='v2-shell'?{}:null,
    querySelector:()=>null,createElement:()=>({}),addEventListener(){}};
  let instant=new Date(2026,11,26,12).getTime();
  class Clock extends Date {
    constructor(value){super(value??instant)}
    static now(){return instant}
  }
  runInNewContext(source,{window,document,location:{hash:''},Date:Clock,setTimeout:f=>{expire=f},clearTimeout(){}});
  return {window,button,time,age(){instant+=300001;expire()},
    render(id='a',verified=true,clients=/** @type {any[]} */ ([])){
      window.dbaV2.render({role:'trainer',route:{type:'trainer'},trainer:{id,verified,data:{status:'ready',clients,invitations:[]}}});
    },
    text:()=>html+list.children.map(x=>x.textContent||x.innerHTML).join(' ')};
}
test('M15 · флаг выключен, старая главная не запрашивает сводку',async()=>{
  let calls=0;
  const page=mount({trainerToday:false},{dbaListReviewQueue:async()=>{calls++;return []}});
  page.render();await tick();
  assert.match(page.text(),/data-v2-count/);
  assert.doesNotMatch(page.text(),/data-trainer-today/);
  assert.equal(calls,0);
});
test('M15 · реальная очередь, ближайшее время, истёкшие даты и чек-ины',async()=>{
  const row={client_id:'abc',client_name:'Тест',scheduled_on:'2026-12-26',status:'planned'};
  const page=mount({},{
    dbaListReviewQueue:async({limit})=>{assert.equal(limit,1);return [{kind:'workout',id:'x/y',client_id:'abc',
      client_name:'<img>',title:'Подходы',submitted_at:'2026-12-24T10:30:00',total_count:201}]},
    dbaTrainerWeekApi:{listTrainerWeek:async()=>[
      {...row,id:'later',scheduled_at:'2026-12-26T18:00:00'},
      {...row,id:'next',scheduled_at:'2026-12-26T13:00:00'},
      {...row,id:'past',scheduled_at:'2026-12-26T11:00:00'},
      {...row,id:'nodate',scheduled_on:null},
      {...row,id:'anytime'},
      {...row,id:'late',scheduled_on:'2026-12-25'},
      ...['cancelled','in_progress','completed','skipped'].map(status=>({...row,status,scheduled_on:'2026-12-24'}))
    ]},
    dbaCheckinsApi:{listCheckinMisses:async()=>({abc:{missed:2,last_missed:'2026-12-23'}})}
  });
  page.render('a',true,Array.from({length:100},(_,i)=>({client:{id:i===99?'abc':String(i),full_name:'Участник '+i}})));
  await tick();
  const text=page.text();
  for(const str of ['Ждут разбора · 201','&lt;img&gt;','sessions/x%2Fy','13:00','sessions/next','Просрочено за 14 дней · 1',
    'Сегодня без времени · 1','sessions/late','Пропуски чек-инов за 14 дней · 2','Участник 99'])assert.ok(text.includes(str),str);
  assert.doesNotMatch(text,/<img>|sessions\/(later|past|nodate)|Пригласить подопечного/);
});
test('M15 · ошибка одного источника, повтор, ноль и возраст данных',async()=>{
  const page=mount({trainerVerification:true},{dbaListReviewQueue:async()=>null,dbaTrainerWeekApi:{listTrainerWeek:async()=>{throw Error()}}});
  page.render('a',false);
  assert.match(page.text(),/загрузка…/);
  await tick();
  assert.match(page.text(),/Аккаунт на проверке/);
  assert.match(page.text(),/Календарь · не удалось загрузить/);
  assert.match(page.text(),/Нет пропусков/);
  assert.doesNotMatch(page.text(),/Всё разобрано|Нет просроченных/);
  page.age();assert.match(page.time.textContent,/устарели/);
  page.window.dbaListReviewQueue=async()=>[];
  page.button.onclick();await tick();
  assert.match(page.text(),/Всё разобрано/);
  assert.doesNotMatch(page.time.textContent,/устарели/);
});
test('M15 · запоздалый ответ другого тренера отброшен, чек-ин ведёт в очередь',async()=>{
  let release=()=>{};
  const page=mount({trainerCalendar:false,checkins:false},{dbaListReviewQueue:()=>new Promise(resolve=>{
    release=()=>resolve([{client_name:'Предыдущий'}]);
  })});
  page.render();await tick();
  page.window.dbaListReviewQueue=async()=>[{kind:'checkin',client_name:'Новый',total_count:1,submitted_at:'2026-12-25T11:00:00'}];
  page.render('b');await tick();release();await tick();
  assert.match(page.text(),/href="#\/review".*Новый/);
  assert.doesNotMatch(page.text(),/Предыдущий|Календарь|Пропуски/);
});

test('M15 · 1.54 показывает первые три разбора, общий итог, метки и время',async()=>{
  let limit=0;
  const page=mount({siteDesignV154:true,traineeSearch:true},{
    fitoTraineeSearch:{labels:()=>new Map([['c0','Тёзка · 001234']])},
    dbaListReviewQueue:async options=>{
      limit=options.limit;
      return Array.from({length:4},(_,i)=>({client_id:'c'+i,client_name:'Тест <имя>',total_count:201,
        kind:i===1?'checkin':'workout',id:'s/'+i,title:'Задание '+i,submitted_at:'2026-12-26T10:28:00'}));
    }
  });
  page.render();await tick();
  assert.equal(limit,3);
  const text=page.text();
  for(const item of ['201 разбор','Дольше всех ждёт Тест · Метка 001234 · 1\u00a0ч\u00a032\u00a0мин',
    'Ждут разбора','Тест &lt;имя&gt;','Метка 001234 · Задание 0','sessions/s%2F0','data-day-checkin',
    'sessions/s%2F2','Сегодня занятий нет','Пропусков чек-инов за 14 дней нет'])assert.ok(text.includes(item),item);
  assert.doesNotMatch(text,/Задание 3|<имя>|sessions\/s%2F1/);
  assert.equal(text.match(/href="#\/review"/g)?.length,1);
  page.window.dbaListReviewQueue=async()=>[];
  page.button.onclick();await tick();
  assert.match(page.text(),/Всё разобрано/);
  assert.doesNotMatch(page.text(),/Ждут разбора|Метка 001234/);
});
test('M15 · 1.54 сохраняет ссылки расписания и пропусков при ошибке очереди',async()=>{
  const page=mount({siteDesignV154:true},{
    dbaListReviewQueue:async()=>{throw Error()},
    dbaTrainerWeekApi:{listTrainerWeek:async()=>[{id:'plan',client_id:'abc',scheduled_on:'2026-12-26',status:'planned'}]},
    dbaCheckinsApi:{listCheckinMisses:async()=>({abc:{missed:2,last_missed:'2026-12-25'}})}
  });
  page.render();await tick();
  const text=page.text();
  for(const item of ['Разборы · не удалось загрузить','Открыть календарь','sessions/plan','Пропуски чек-инов за 14 дней · 2','href="#/trainees/abc"'])assert.ok(text.includes(item),item);
  assert.doesNotMatch(text,/Всё разобрано/);
});
