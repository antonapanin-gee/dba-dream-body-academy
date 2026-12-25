// DBA-M15. The shell only renders existing data and routes. No data writes.
(() => {
  'use strict';
  const flags = window.DBA_FEATURES;
  if (!flags?.designV2) return;
  const paths = {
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
    if(role==='trainer')return [['home','Сегодня','#/trainer'],['team','Клиенты','#/trainees'],flags.trainerCalendar?['cal','Календарь','#/calendar']:['gym','Занятия','#/workouts'],chat,more];
    if(role==='club')return [['home','Клуб','#/club'],...(clubReady?[['team','Тренеры','trainers'],['user','Клиенты','clients']]:[['club','Каталог','#/clubs']]),chat,more];
    return [['home','Главная','#/home'],['club','Клубы','#/clubs'],['gym','Упражнения','#/catalogue'],['user','Войти','account.html?next=./']];
  }
  function landing(role) {
    const home=({client:'#/client',trainer:'#/trainer',club:'#/club'})[role];
    return `<section class="hero v2-hero v2-landing"><div class="v2-label">${icon('gym')} Персональные тренировки</div>
      <h1>Dream Body<br>Academy</h1><p>Тренировки, прогресс и общение с тренером в одном приложении.</p>
      ${home?cta(home,'Мой кабинет','user'):'<button type="button" class="pri v2-cta" onclick="goLogin()">Войти в приложение</button>'}
      <a class="v2-directory" href="#/clubs">Посмотреть клубы</a></section>
      <div class="grid v2-features">${[['team','Тренерам','Планируйте занятия, ведите пакеты и разбирайте результаты клиентов.'],['gym','Клиентам','Смотрите план, отмечайте подходы и следите за прогрессом.'],['club','Клубам','Собирайте команду тренеров и координируйте работу клуба.']].map(([k,h,t])=>`<section class="card">${icon(k)}<h2>${h}</h2><p>${t}</p></section>`).join('')}</div>`;
  }
  function trainerDashboard() {
    return `<section class="v2-hero v2-stripe${flags.homeV21?' home-v21':''}"><div class="v2-label">${flags.homeV21?'Дела на сегодня':'Рабочий день'}</div>
      ${flags.reviewQueue?`<h2>Ждут разбора <span data-v2-count></span></h2>${cta('#/review','Открыть разборы','list')}`:`<h2>Мои подопечные</h2>${cta('#/trainees','Открыть список','team')}`}
      </section><div class="v2-actions">${cta('#/trainees','Клиенты','team')}${flags.trainerCalendar?cta('#/calendar','Календарь','cal'):''}${cta('#/workouts',flags.homeV21?'Планирование':'Тренировки','gym')}${cta('#/packages','Пакеты','book')}</div>`;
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
  function render({role,route,progress,club,account=false}) {
    const app=document.getElementById('app');
    const root=document.getElementById('v2-shell');
    if(!root)return;
    const type=route.type;
    const clubReady=role==='club' && type==='club' && !!app?.querySelector('[data-club-trainers]');
    const panel=type==='client'?new URLSearchParams(route.query).get('panel'):null;
    const primary=links(role,clubReady);
    const current=account?'':panel==='plan'?'#/client?panel=plan':panel==='progress'?'#/client?panel=progress':
      ({'my-session':'#/client?panel=plan','my-workout-new':'#/client?panel=plan','trainee':'#/trainees','trainee-session':'#/trainees','trainee-assign':'#/trainees',review:'#/trainer'})[type]||'#/'+type;
    const prefix=account?'./':'';
    const logo=primary[0][2];
    root.innerHTML=`<a class="v2-brand" href="${prefix+logo}" aria-label="DBA · Главная"><i></i>DBA</a>
      <nav aria-label="Быстрый доступ">${primary.map(([k,n,d])=>{
        const button=['menu','trainers','clients'].includes(d);
        const attrs=button?'type="button" data-v2-action="'+d+'"':'href="'+(d.startsWith('#')?prefix:'')+d+'"';
        return `<${button?'button':'a'} ${attrs}${d===current?' aria-current="page"':''}>${icon(k)}<span>${n}</span>${k==='chat'?'<b id="v2-unread" hidden></b>':''}</${button?'button':'a'}>`;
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
    if(type==='trainer'&&role==='trainer')app.querySelector('h1')?.insertAdjacentHTML('afterend',trainerDashboard());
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
  init();
})();

