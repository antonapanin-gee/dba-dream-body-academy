// DBA-M15. The shell only renders existing data and routes. No data writes.
(() => {
  'use strict';
  const flags = window.DBA_FEATURES;
  if (!flags?.designV2) return;
  const clarity = !!flags.siteDesignV154;
  const paths = {
    review:'M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3M9 2h6v5H9Z M8 14l3 3 5-6',
    home:'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
    cal:'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h2m4 0h2m-8 3h2',
    chart:'M4 20V11m7 9V4m7 16V8',
    chat:'M21 11a9 9 0 0 1-13 8L3 21l1-5a9 9 0 1 1 17-5M8 10h8m-8 4h5',
    user:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
    team:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21a8 7 0 0 1 16 0M17 4q6 4 0 8m2 3q4 2 3 6',
    list:'M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1',
    gym:'M3 10l11 11M10 3l11 11M2 14l8 8M14 2l8 8M8 16l8-8',
    play:'M7 4l13 8-13 8z', check:'M4 12l5 5L20 6',
    book:'M12 6Q8 3 3 4v15q5-1 9 2 4-3 9-2V4q-5-1-9 2v15',
    club:'M4 21V3h12v18m0-12h5v12H2M8 7h4M8 11h4M8 15h4'
  };
  const icon = key => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
  const safe = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  const iso = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const label = d => d.toLocaleDateString('ru-RU',{day:'numeric',month:'long'});
  const url = item => '#/client/sessions/' + encodeURIComponent(item.id);
  const cta = (href,text,key) => `<a class="v2-cta" href="${safe(href)}">${icon(key)}${safe(text)}</a>`;
  const dateLine = () => `<div class="v2-date">${new Date().toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'})}</div>`;
  function upcoming(items, today) {
    const rank = s => s.status === 'in_progress' ? 0 : !s.scheduled_on ? 3 : s.scheduled_on < today ? 2 : 1;
    return items.filter(s => s.id && ['planned','in_progress'].includes(s.status)).sort((a,b) =>
      rank(a)-rank(b) || (rank(a)===2?-1:1)*String(a.scheduled_on).localeCompare(String(b.scheduled_on)));
  }
  function clientDashboard(progress, now = new Date()) {
    const today=iso(now), sessions=upcoming(progress.upcoming,today), next=sessions[0];
    const moment=flags.homeV21 && next?.scheduled_at ? new Date(next.scheduled_at) : null;
    const clock=moment && Number.isFinite(+moment) ? moment.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}) : '';
    const run=next?.status==='in_progress', when=clock?iso(moment):next?.scheduled_on;
    const caption=run?'В процессе':!next?'Мой план':!when?'Без даты':when===today?'Сегодня':(when<today?'Пропущена дата · ':'')+label(new Date(when+'T12:00:00'));
    const days=Array.from({length:7},(_,i)=>new Date(now.getFullYear(),now.getMonth(),now.getDate()-(now.getDay()+6)%7+i));
    const items=[...sessions,...progress.recent.filter(s=>s.status==='completed')];
    const forDay=d=>items.filter(s=>(s.status==='completed'&&s.completed_at?iso(new Date(s.completed_at)):flags.homeV21&&s.scheduled_at?iso(new Date(s.scheduled_at)):s.scheduled_on)===d);
    const week=days.map(d=>{
      const day=iso(d), rows=forDay(day);
      return `<button type="button" data-v2-day="${day}" aria-label="${label(d)}, занятий: ${rows.length}" aria-pressed="${day===today}"><span>${d.toLocaleDateString('ru-RU',{weekday:'short'})}</span>${d.getDate()}<i class="${rows.length?'marked':''}"></i></button>`;
    }).join('');
    const lists=days.map(d=>{
      const day=iso(d);
      const rows=forDay(day).map(s=>`<a href="${safe(url(s))}">${icon(s.status==='completed'?'check':'gym')}<span>${safe(s.title||'Тренировка')}<small>${s.status==='completed'?'Выполнено':s.status==='in_progress'?'В процессе':'По плану'}</small></span></a>`).join('');
      return `<div data-v2-list="${day}" ${day===today?'':'hidden'}>${rows||'<p class="mut">На этот день занятий нет</p>'}</div>`;
    }).join('');
    const weeks=(progress.weeks||[]).filter(w=>!w.is_future).slice(-4);
    const count=weeks.reduce((n,w)=>n+(Number(w.completed)||0),0);
    return `<div class="v2-grid${flags.homeV21?' home-v21':''}"><section class="v2-hero">
      <div class="v2-label">${icon('gym')}${safe(caption)}${clock?' · '+clock:''}</div>
      <h2>${safe(next?.title || (next?'Тренировка':'Нет назначений'))}</h2>
      ${next?cta(url(next),run?'Продолжить':'Открыть тренировку','play'):cta('#/client/workouts/new','Создать тренировку','gym')}
      </section><section class="v2-week"><h2>Моя неделя</h2><div class="v2-days">${week}</div>${lists}
      ${weeks.length===4?`<div class="v2-stat">За 4 недели выполнено <b>${count}</b></div>`:''}</section></div>`;
  }
  function links(role,clubReady) {
    const chat=['chat','Чат','#/chat'],more=['list','Ещё','menu'];
    if(role==='client')return [['home','Сегодня','#/client'],['cal','План','#/client?panel=plan'],['chart','Прогресс','#/client?panel=progress'],chat,more];
    if(clarity&&role==='trainer'&&flags.reviewQueue)return [
      ['home','Сегодня','#/trainer'],['team','Клиенты','#/trainees'],['review','Разборы','#/review'],
      flags.trainerCalendar?['cal','Календарь','#/calendar']:['gym','Занятия','#/workouts'],chat
    ];
    if(role==='trainer')return [['home','Сегодня','#/trainer'],['team','Клиенты','#/trainees'],flags.trainerCalendar?['cal','Календарь','#/calendar']:['gym','Занятия','#/workouts'],chat,more];
    if(role==='club')return [['home','Клуб','#/club'],...(clubReady?[['team','Тренеры','trainers'],['user','Клиенты','clients']]:[['club','Каталог','#/clubs']]),chat,more];
    return [['home','Главная','#/home'],['club','Клубы','#/clubs'],['gym','Упражнения','#/catalogue'],['user','Войти','account.html?next=./']];
  }
  function landing(role) {
    const home=({client:'#/client',trainer:'#/trainer',club:'#/club'})[role];
    if(flags.siteDesignV154){
      const waves=Array.from({length:32},(_,i)=>
        `<path d="M${10+i*4} 240 C${124+i*4} ${118+i*2} ${84+i*2} ${12+i*4} 251 ${-22+i*5}" stroke-opacity="${.23+i*.012}"/>`).join('');
      const roles=[
        ['team','Тренерам','Назначайте тренировки, ведите календарь и отвечайте клиентам текстом или голосом.'],
        ['gym','Клиентам','Открывайте план, записывайте подходы и отслеживайте прогресс вместе с тренером.'],
        ['club','Клубам','Собирайте команду, приглашайте тренеров и следите за работой клуба.']
      ];
      return `<section class="hero entry-hero">
        <svg class="entry-waves" viewBox="0 0 220 220" preserveAspectRatio="none" fill="none" stroke="#c7fa78" stroke-width="1.2" aria-hidden="true">${waves}</svg>
        <div class="entry-badge">Бесплатно</div>
        <h1>Тренировки и прогресс<br> в одном месте</h1>
        <p>План занятий, календарь и чат для тренеров, клиентов и клубов.</p>
        <div class="entry-actions">
          ${home?cta(home,'Мой кабинет','user'):'<button type="button" class="pri v2-cta" onclick="goLogin()">Войти в приложение</button>'}
          <a class="v2-directory" href="#/clubs">Посмотреть клубы</a>
        </div>
      </section>
      <div class="card entry-roles">${roles.map(([key,title,text])=>
        `<section>${icon(key)}<div><h2>${title}</h2><p>${text}</p></div></section>`).join('')}</div>`;
    }
    return `<section class="hero v2-hero v2-landing"><div class="v2-label">${icon('gym')} Персональные тренировки</div>
      <h1>Dream Body<br>Academy</h1><p>Тренировки, прогресс и общение с тренером в одном приложении.</p>
      ${home?cta(home,'Мой кабинет','user'):'<button type="button" class="pri v2-cta" onclick="goLogin()">Войти в приложение</button>'}
      <a class="v2-directory" href="#/clubs">Посмотреть клубы</a></section>
      <div class="grid v2-features">${[['team','Тренерам','Планируйте занятия, ведите пакеты и разбирайте результаты клиентов.'],['gym','Клиентам','Смотрите план, отмечайте подходы и следите за прогрессом.'],['club','Клубам','Собирайте команду тренеров и координируйте работу клуба.']].map(([k,h,t])=>`<section class="card">${icon(k)}<h2>${h}</h2><p>${t}</p></section>`).join('')}</div>`;
  }
  // M15. A read-only snapshot independent of the queue's pagination and filters.
  const sessionUrl = row => '#/trainees/'+encodeURIComponent(row.client_id)+'/sessions/'+encodeURIComponent(row.id);
  const clock = d => d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  const todayLink = (href,heading,detail) =>
    `<a class="today-link" href="${safe(href)}"><strong>${safe(heading)}</strong><span>${safe(detail)}</span></a>`;

  function oldestReview(rows) {
    const item=rows[0];
    if(!item)return todayLink('#/review','Всё разобрано','Открыть очередь');
    const at=new Date(item.submitted_at);
    const kind=item.kind==='checkin'?'Чек-ин':'Тренировка';
    const text=[item.client_name||'Клиент',item.title||kind,label(at)+' в '+clock(at)].join(' · ');
    return todayLink(item.kind==='workout'?sessionUrl(item):'#/review',
      'Ждут разбора · '+item.total_count,text)+(item.kind==='workout'?'<a class="today-all" href="#/review">Вся очередь →</a>':'');
  }

  const waves154='<svg class="day-waves" viewBox="0 0 220 220" preserveAspectRatio="none" aria-hidden="true">'+
    Array.from({length:32},(_,i)=>`<path d="M${10+i*4} 240 C ${124+i*4} ${118+i*2}, ${84+i*2} ${12+i*4}, 251 ${-22+i*5}" fill="none" stroke="#c7fd83" stroke-opacity="${.23+i*.012}" stroke-width="1.2"/>`).join('')+'</svg>';
  const dayArrow = path => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  const chevron154 = dayArrow('M9 6l6 6-6 6');
  function elapsed154(item,now) {
    const minutes=Math.max(0,Math.floor((now-Date.parse(item.submitted_at))/60000));
    if(!Number.isFinite(minutes))return '';
    if(minutes>=1440)return Math.floor(minutes/1440)+' дн.';
    const h=Math.floor(minutes/60), m=minutes%60;
    return [h?h+' ч':'',m?m+' мин':''].filter(Boolean).join(' ')||'только что';
  }
  function reviews154(rows,now,data) {
    const first=rows[0], count=Number(first?.total_count)||rows.length;
    const plural=new Intl.PluralRules('ru').select(count);
    const title=first?count+' '+({one:'разбор',few:'разбора',many:'разборов'}[plural]||'разборов'):'Всё разобрано';
    const labels=flags.traineeSearch&&window.fitoTraineeSearch?.labels(data.clients);
    const nameOf=r=>r.client_name?.trim()||'Клиент';
    const tag=r=>labels&&labels.get(r.client_id)?.replace(/^Тёзка · /,'Метка ');
    const caption=first?['Дольше всех ждёт '+nameOf(first).split(/\s+/)[0],tag(first),elapsed154(first,now).replaceAll(' ','\u00a0')]
      .filter(Boolean).join(' · '):'Новых ответов пока нет';
    const hero=`<div class="day-hero">${waves154}<strong>${safe(title)}</strong>
      <div class="day-caption">${safe(caption)}</div>
      <a href="#/review">Открыть очередь ${dayArrow('M4 12h16m-6-6 6 6-6 6')}</a></div>`;
    if(!first)return hero;
    return hero+'<h3>Ждут разбора</h3><div class="day-panel">'+rows.slice(0,3).map(item=>{
      const workout=item.kind==='workout',name=nameOf(item);
      const initials=name.split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
      const detail=[tag(item),item.title||(workout?'Тренировка':'Чек-ин')].filter(Boolean).join(' · ');
      const body=`<span class="day-face" aria-hidden="true">${safe(initials)}</span>
        <span class="day-main"><b>${safe(name)}</b><small>${safe(detail)}</small></span>
        <span class="day-wait">${elapsed154(item,now)}</span>${chevron154}`;
      return workout?`<a class="day-row" href="${safe(sessionUrl(item))}">${body}</a>`:
        `<button class="day-row" type="button" data-day-checkin>${body}<span class="day-sr">Открыть очередь чек-инов и тренировок</span></button>`;
    }).join('')+'</div>';
  }
  function schedule154(href,title,detail) {
    return `<a class="day-row" href="${safe(href)}"><span class="day-glyph">${icon('cal')}</span>
      <span class="day-main"><b>${safe(title)}</b><small>${safe(detail)}</small></span>${chevron154}</a>`;
  }

  function todayCalendar(rows,now) {
    const link=flags.siteDesignV154?schedule154:todayLink;
    const day=iso(now), W=window.dbaTrainerWeek;
    const localDay=r=>r.scheduled_at?iso(new Date(r.scheduled_at)):r.scheduled_on;
    const from=W.isoDay(now,-14),to=W.isoDay(now,6);
    const pending=rows.filter(r=>(r.status==='planned'||r.status==='in_progress')&&
      localDay(r)>=from&&localDay(r)<=to);
    const next=pending.filter(r=>r.status==='planned'&&r.scheduled_at&&Date.parse(r.scheduled_at)>=now.getTime())
      .sort((a,b)=>Date.parse(a.scheduled_at)-Date.parse(b.scheduled_at))[0];
    const today=pending.filter(r=>localDay(r)===day);
    const running=today.find(r=>r.status==='in_progress');
    const untimed=today.filter(r=>!r.scheduled_at&&r.status==='planned');
    const late=pending.filter(r=>r.status==='planned'&&localDay(r)<day)
      .sort((a,b)=>localDay(a).localeCompare(localDay(b)));
    const detail=r=>(r.client_name||'Клиент')+' · '+r.title;
    const entry=r=>link(sessionUrl(r),r.status==='in_progress'?'Сейчас идёт':
      'Ближайшее · '+(localDay(r)===day?'сегодня':label(new Date(r.scheduled_at)))+' в '+clock(new Date(r.scheduled_at)),detail(r));
    let html=running?entry(running):'';
    if(next)html+=entry(next);
    if(untimed.length)html+=link(sessionUrl(untimed[0]),'Сегодня без времени · '+untimed.length,detail(untimed[0]));
    if(!html){
      const future=pending.find(r=>r.status==='planned'&&!r.scheduled_at&&r.scheduled_on>day);
      html=future?link(sessionUrl(future),W.dayText(future.scheduled_on)+' · без времени',detail(future)):
        flags.siteDesignV154?'':link('#/calendar','Календарь','Нет предстоящих занятий на 7 дней');
    }
    if(flags.siteDesignV154){
      const summary=[today.length?'Сегодня в плане и в работе · '+today.length:'Календарь на неделю',
        late.length?'Просрочено за 14 дней · '+late.length:''].filter(Boolean).join(' · ');
      const calendar=link('#/calendar',today.length?'Открыть календарь':'Сегодня занятий нет',summary);
      const overdue=late.length?link(sessionUrl(late[0]),'Срок прошёл · '+W.dayText(localDay(late[0])),detail(late[0])):'';
      return '<h3>Расписание</h3><div class="day-panel">'+calendar+html+overdue+'</div>';
    }
    html+=link('#/calendar','Сегодня в плане и в работе · '+today.length,
      late.length?'Просрочено за 14 дней · '+late.length:'Нет просроченных за 14 дней');
    if(late.length)html+=link(sessionUrl(late[0]),'Срок прошёл · '+W.dayText(localDay(late[0])),detail(late[0]));
    return html;
  }

  function todayMisses(map,clients) {
    const missed=Object.entries(map).filter(([,r])=>r.missed>0)
      .sort((a,b)=>String(b[1].last_missed).localeCompare(String(a[1].last_missed)));
    if(flags.siteDesignV154&&!missed.length)return '<a class="day-misses" href="#/trainees">Пропусков чек-инов за 14 дней нет</a>';
    if(!missed.length)return todayLink('#/trainees','Чек-ины','Нет пропусков за 14 дней');
    const [id,last]=missed[0], client=clients.find(link=>link.client?.id===id)?.client;
    const count=missed.reduce((sum,[,r])=>sum+r.missed,0);
    return todayLink('#/trainees/'+encodeURIComponent(id),'Пропуски чек-инов за 14 дней · '+count,
      'Последний · '+(client?.full_name||'Клиент')+' · '+label(new Date(last.last_missed+'T12:00:00')));
  }

  let snapshot=null, staleTimer;
  function mountToday(root,trainer,refresh=false) {
    if(!snapshot||snapshot.actor!==trainer.id||refresh){
      const now=new Date(), W=window.dbaTrainerWeek;
      const sources=[];
      function add(title,load,format){
        const result=Promise.resolve().then(load).catch(()=>null);
        sources.push({title,result,format});
      }
      if(flags.reviewQueue)add('Разборы',()=>window.dbaListReviewQueue({limit:flags.siteDesignV154?3:1}),flags.siteDesignV154?reviews154:oldestReview);
      if(flags.trainerCalendar)add('Календарь',
        ()=>window.dbaTrainerWeekApi.listTrainerWeek(W.isoDay(now,-15),W.isoDay(now,7)),todayCalendar);
      if(flags.checkins)add('Чек-ины',()=>window.dbaCheckinsApi.listCheckinMisses(14),
        (rows,_,data)=>todayMisses(rows,data.clients));
      snapshot={actor:trainer.id,now,sources};
    }
    const current=snapshot, {now,sources}=current;
    const stamp=root.querySelector('[data-today-time]');
    const refreshButton=root.querySelector(flags.siteDesignV154?'.day-update button':'button');
    refreshButton.onclick=()=>mountToday(root,trainer,true);
    const valid=()=>root.isConnected&&snapshot===current;
    function stampTime(){
      stamp.textContent=(Date.now()-now.getTime()>=300000||iso(new Date())!==iso(now)?'Данные устарели · ':'На ')+clock(now);
    }
    stampTime();
    clearTimeout(staleTimer);
    staleTimer=setTimeout(()=>{if(valid())stampTime()},Math.max(0,300000-(Date.now()-now.getTime())));
    const list=root.querySelector('[data-today-list]');
    list.innerHTML=sources.map(s=>`<div>${s.title} · загрузка…</div>`).join('');
    sources.forEach(({result,title,format},i)=>result.then(rows=>{
      if(!valid())return;
      const box=list.children[i];
      if(rows==null)box.textContent=title+' · не удалось загрузить. Нажмите «Обновить».';
      else {
        box.innerHTML=format(rows,now,trainer.data);
        if(format===reviews154)box.querySelectorAll?.('[data-day-checkin]').forEach(button=>{
          button.onclick=()=>{location.hash='/review'};
        });
      }
    }));
  }

  function trainerDashboard(trainer) {
    const actions=`<div class="v2-actions">${cta('#/trainees','Клиенты','team')}${flags.trainerCalendar?cta('#/calendar','Календарь','cal'):''}${cta('#/workouts',flags.homeV21?'Планирование':'Тренировки','gym')}${cta('#/packages','Пакеты','book')}</div>`;
    if(flags.trainerToday&&trainer){
      const data=trainer.data;
      const start=flags.trainerVerification&&!trainer.verified?
        todayLink('#/trainees','Аккаунт на проверке','Пока можно подготовить тренировку. Условия проверки →'):
        data.status==='ready'&&!data.clients.length?todayLink('#/trainees',data.invitations.length?'Проверить приглашения':'Пригласить подопечного','Перейти к клиентам →'):'';
      if(flags.siteDesignV154)return `<section class="trainer-today day154" data-trainer-today aria-label="Сегодня">
        <h2 class="day-sr">Сегодня</h2>${start}<div data-today-list aria-live="polite"></div>
        <div class="day-update"><span data-today-time></span><button type="button">Обновить</button></div></section>`+actions;
      return `<section class="card trainer-today" data-trainer-today aria-label="Сегодня">
        <header><h2>Сегодня</h2><span data-today-time></span><button type="button">Обновить</button></header>
        ${start}<div data-today-list aria-live="polite"></div></section>`+actions;
    }
    return `<section class="v2-hero v2-stripe${flags.homeV21?' home-v21':''}"><div class="v2-label">${flags.homeV21?'Дела на сегодня':'Рабочий день'}</div>
      ${flags.reviewQueue?`<h2>Ждут разбора <span data-v2-count></span></h2>${cta('#/review','Открыть разборы','list')}`:`<h2>Мои подопечные</h2>${cta('#/trainees','Открыть список','team')}`}
      </section>`+actions;
  }
  function clubDashboard(overview) {
    const trainers=(overview?.members||[]).filter(m=>m.role==='trainer');
    const count=status=>trainers.filter(m=>m.status===status).length;
    return `<section class="v2-hero v2-stripe"><div class="v2-label">Заявок в команду · ${count('requested')}</div>
      <h2>Тренеров в клубе · ${count('active')}</h2><button class="v2-cta" type="button" data-v2-action="trainers">${icon('team')}Команда клуба</button></section>`;
  }
  function highlight(target) {
    if(!target)return;
    if(!target.hasAttribute('tabindex'))target.tabIndex=-1;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
  }
  let lastHash='', lastPanel='', menuSource=null;
  function render({role,route,progress,club,trainer,account=false}) {
    const app=document.getElementById('app');
    const root=document.getElementById('v2-shell');
    if(!root)return;
    const type=route.type;
    const clubReady=role==='club' && type==='club' && !!app?.querySelector('[data-club-trainers]');
    const panel=type==='client'?new URLSearchParams(route.query).get('panel'):null;
    const primary=links(role,clubReady);
    if(clarity){
      const html=document.documentElement;
      html.dataset.screen=type;
      html.dataset.role=role||'guest';
      const title=account?'Аккаунт':type==='home'?'':type==='chat-thread'?'Чат':
        type==='catalogue'?'Упражнения':type==='favorites'?'Избранное':
        primary.find(item=>item[2]==='#/'+type)?.[1]||'Кабинет';
      document.title=title?title+' · Fito':'Fito Platform';
    }
    const nested=clarity&&(type==='trainee-session'&&app?.querySelector('[data-session-review-done]')?'#/review':{
      'chat-thread':'#/chat','trainee-photos':'#/trainees','trainee-report':'#/trainees',
      'my-session-exercise':'#/client?panel=plan','my-report':'#/client?panel=progress',
      'club-report':'#/club',review:'#/review',favorites:'#/catalogue'
    })[type];
    const current=nested||(account?'':panel==='plan'?'#/client?panel=plan':panel==='progress'?'#/client?panel=progress':
      ({'my-session':'#/client?panel=plan','my-workout-new':'#/client?panel=plan','trainee':'#/trainees','trainee-session':'#/trainees','trainee-assign':'#/trainees',review:'#/trainer'})[type]||'#/'+type);
    const prefix=account?'./':'';
    const logo=primary[0][2];
    root.innerHTML=`<a class="v2-brand" href="${prefix+logo}" aria-label="${clarity?'Fito':'DBA'} · Главная"><i></i>${clarity?'Fito':'DBA'}</a>
      <nav aria-label="Быстрый доступ">${primary.map(([k,n,d])=>{
        const button=['menu','trainers','clients'].includes(d);
        const attrs=button?'type="button" data-v2-action="'+d+'"':'href="'+(d.startsWith('#')?prefix:'')+d+'"';
        return `<${button?'button':'a'} ${attrs}${d===current?' aria-current="page"':''}>${icon(k)}<span>${n}</span>${k==='review'?'<b id="v2-waiting" hidden></b>':k==='chat'?'<b id="v2-unread" hidden></b>':''}</${button?'button':'a'}>`;
      }).join('')}</nav>`;
    if(account)return;
    if(type==='home' && app.querySelector('.hero')) app.innerHTML=landing(role);
    if(type==='client' && role==='client' && progress && app.querySelector('.client-head')){
      const header=app.querySelector('.client-head');
      header.insertAdjacentHTML('afterend',clientDashboard(progress));
      const sessions=app.querySelector('.client-workouts');
      if (panel==='progress' && sessions && !sessions.nextElementSibling) {
        sessions.insertAdjacentHTML('afterend','<section class="card"><h2>Прогресс</h2><p>Графики появятся после первой тренировки.</p></section>');
      }
      const target=panel==='plan'?sessions:panel==='progress'?sessions?.nextElementSibling:null;
      if(target && lastPanel!==location.hash){
        lastPanel=location.hash;
        requestAnimationFrame(()=>{if(target.isConnected)highlight(flags.exerciseHistoryV21&&panel==='progress'?target.querySelector('[data-ww].is-open')||target:target)});
      }
    }
    if(type==='trainer'&&role==='trainer'){
      app.querySelector('h1')?.insertAdjacentHTML('afterend',trainerDashboard(trainer));
      const today=app.querySelector('[data-trainer-today]');
      if(today)mountToday(today,trainer);
    }else if(snapshot){
      snapshot=null;
      clearTimeout(staleTimer);
    }
    if(clubReady && club)app.querySelector('h1')?.insertAdjacentHTML('afterend',clubDashboard(club));
    if(['trainer','client','club'].includes(type)&&type===role)app.insertAdjacentHTML('afterbegin',dateLine());
    if(!panel)lastPanel='';
    if(location.hash!==lastHash && !panel && primary.some(item=>item[2]===location.hash))window.scrollTo(0,0);
    lastHash=location.hash;
    badges();
  }
  function badges(){
    const read=document.getElementById('chat-nav-badge'), tag=document.getElementById('v2-unread');
    if(tag){tag.hidden=!read||read.hidden||!read.textContent;tag.textContent=read?.textContent||''}
    const original=document.getElementById('review-nav-badge'),dest=document.querySelector('[data-v2-count]');
    const waiting=clarity&&document.getElementById('v2-waiting');
    if(waiting){
      waiting.hidden=!original||original.hidden||!original.textContent;
      waiting.textContent=waiting.hidden?'':original.textContent;
    }
    if(dest)dest.textContent=original&&!original.hidden?original.textContent:'';
  }
  function init(){
    const root=document.createElement('div');
    root.id='v2-shell';
    document.body.prepend(root);
    const nav=document.getElementById('nav');
    if(nav)new MutationObserver(badges).observe(nav,{subtree:true,childList:true,attributes:true,characterData:true});
    const drawer=document.getElementById('dba-drawer');
    if(drawer)new MutationObserver(()=>{
      root.inert=drawer.classList.contains('is-open');
      if(!root.inert&&menuSource){if(menuSource.isConnected)menuSource.focus();menuSource=null}
    }).observe(drawer,{attributes:true,attributeFilter:['class']});
    document.addEventListener('click',e=>{
      const btn=e.target.closest('[data-v2-action]');
      if(btn){
        const action=btn.dataset.v2Action;
        if(action==='menu'){menuSource=btn;document.getElementById('menu-toggle').click()}
        else if(['trainers','clients'].includes(action))highlight(document.querySelector('[data-club-'+action+']'));
      }
      const day=e.target.closest('[data-v2-day]');
      if(day){
        document.querySelectorAll('[data-v2-day]').forEach(el=>el.setAttribute('aria-pressed',String(el===day)));
        document.querySelectorAll('[data-v2-list]').forEach(el=>el.hidden=el.dataset.v2List!==day.dataset.v2Day);
      }
      const link=e.target.closest('#v2-shell a');
      if(link && link.href===location.href){
        const plan=document.querySelector('.client-workouts');
        if(link.hash.endsWith('panel=plan'))highlight(plan);
        else if(link.hash.endsWith('panel=progress'))highlight(plan?.nextElementSibling||plan);
        else window.scrollTo(0,0);
      }
    });
  }
  window.dbaV2={render,clientDashboard,links,upcoming};
  document.documentElement.classList.add('design-v2');
  if(clarity)document.documentElement.classList.add('ux154');
  init();
})();

