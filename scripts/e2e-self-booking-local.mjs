// DBA-M11. Run from repo root with Playwright and Chromium installed.
// No accounts or credentials. All browser requests are handled locally.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const custom = process.env.DBA_TEST_CHROMIUM;
const { chromium } = await import(custom ? 'playwright-core' : 'playwright');
const browser = await chromium.launch(custom ? { executablePath: custom } : {});
const origin = 'https://dba.test';
const errors = [];
async function check(width, timezoneId) {
  const page = await browser.newPage({ viewport: { width, height: 760 }, timezoneId, serviceWorkers: 'block' });
  page.setDefaultTimeout(4000);
  page.on('dialog', d => d.accept());
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') return route.fulfill({
      contentType: 'text/html', body: readFileSync('index.html','utf8').split('<script src="supabase-config.js">')[0]
    });
    if (/^\/(assets\/design-v2\.css|js\/(features|design-v2|supabase\/[\w-]+)\.js)$/.test(url.pathname))
      return route.fulfill({ path: '.' + url.pathname });
    return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(async () => {
    const { installRollout } = await import('/js/supabase/booking-rollout.js');
    installRollout({rpc:async()=>({data:true})});
    const { openBooking } = await import('/js/supabase/self-booking.js');
    const rows = [];
    window.calls = [];
    window.confirmations = [];
    toast = message => confirmations.push(message);
    window.fail = '';
    const api = { rpc: async (name, p) => {
      calls.push({name, p});
      if (fail === 'offline') throw new TypeError('offline');
      if (name === 'publish_window')
        rows.push({ id:String(rows.length), start:p.p_start, end:p.p_end, cutoff:p.p_start, busy:false });
      if (name === 'book_window') {
        if (fail === 'occupied') {
          rows.splice(rows.findIndex(r => r.id === p.p_slot), 1);
          return { error:{code:'55000'} };
        }
        rows.forEach(r => r.busy = r.id === p.p_slot);
        if (fail === 'lost') {
          fail = window.innerWidth === 1200 ? '' : 'offline';
          throw new TypeError('response lost');
        }
      }
      return { data:structuredClone(rows) };
    }};
    // Render the actual two entry points with synthetic calendar/session state.
    window.dbaTrainerWeek = { isoDay:()=>'', weekFromParam:()=>'week', trainerWeekHtml:()=>'' };
    calUi = {week:'week', status:'ready', rows:[]};
    calendarClients = () => [];
    ensureSessionDetail = reloadSessionDetail = () => {};
    window.dbaSessionRunView = { runSessionHtml:()=>'' };
    window.dbaCanEditSession = () => true;
    window.dbaOpenBooking = (id, timed, changed) => openBooking(api, id, timed, changed, uiFlag('bookingWaitlist'));
    window.showView = trainer => {
      const current = rows.find(r => r.busy);
      sessionUi = {id:'session',status:'ready',detail:{id:'session',source:'trainer',scheduled_at:current?.start}};
      document.body.innerHTML = trainer ? calendarView({}) : mySessionView('session');
      window.dispatchEvent(new Event('dba:route'));
    };
    document.documentElement.classList.add('design-v2');
  });
  const dialog = page.locator('dialog.booking-dialog');
  const button = name => page.getByRole('button', {name,exact:true});
  const view = trainer => page.evaluate(t => showView(t),trainer);
  const close = async () => {
    await dialog.locator('[data-close]').click();
    await dialog.waitFor({state:'detached'});
  };
  for (const trainer of [true,false]) {
    await view(trainer);
    assert.equal(await page.locator('button').count(),0);
  }
  await page.evaluate(() => { window.DBA_FEATURES = {...DBA_FEATURES,selfBooking:true}; });
  await view(false);
  await button('Выбрать время').click();
  assert.match(await dialog.innerText(),/Нет подходящих окон/);
  await close();
  await view(true);
  await button('Окна для записи').click();
  const fill = async (start,end) => {
    await dialog.locator('[name=start]').fill(start);
    await dialog.locator('[name=end]').fill(end);
    await dialog.locator('[name=notice]').fill('15');
  };
  const start='2098-05-11T23:30', end='2098-05-12T00:15';
  await fill(start,end);
  await page.evaluate(() => { fail='offline'; });
  await button('Открыть окно').click();
  assert.match(await dialog.innerText(),/Не удалось/);
  await page.evaluate(() => { fail=''; });
  await button('Обновить расписание').click();
  assert.deepEqual(await dialog.locator('input').evaluateAll(nodes=>nodes.map(el=>el.value)),[start,end,'15']);
  await button('Открыть окно').click();
  assert.equal(await dialog.locator('[data-remove]').count(),1);
  assert.equal(await dialog.locator('[name=start]').inputValue(),'');
  await fill('2098-05-12T00:30','2098-05-12T01:00');
  await button('Открыть окно').click();
  assert.equal(await dialog.locator('.booking-day').count(),2);
  assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth &&
    [...el.querySelectorAll('input')].every(i=>parseFloat(getComputedStyle(i).fontSize)>=16) &&
    [...el.querySelectorAll('button')].every(b=>b.offsetHeight>=44)));
  await close();
  async function client(label) {
    await view(false);
    await button(label).click();
    assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  }
  await client('Выбрать время');
  assert.equal(await dialog.locator('.booking-day').count(),2);
  await page.evaluate(()=>{ fail='lost'; });
  await dialog.locator('[data-select="0"]').click();
  // Immediate reconciliation on desktop, automatic and manual recovery on mobile.
  if (width !== 1200) {
    assert.match(await dialog.innerText(),/Не удалось/);
    assert.deepEqual(await page.evaluate(()=>window.confirmations),[]);
    await page.evaluate(()=>{ fail=''; });
    if (width === 320) await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    else await button('Обновить расписание').click();
  }
  await dialog.waitFor({state:'detached'});
  const messages = await page.evaluate(()=>window.confirmations);
  assert.equal(messages.length,1);
  assert.match(messages[0],/Запись подтверждена.*23:30/);
  await client('Моя запись');
  await page.evaluate(()=>{ fail='occupied'; });
  await dialog.locator('[data-select="1"]').click();
  assert.match(await dialog.innerText(),/Ваша запись сохранена/);
  assert.equal(await dialog.locator('[data-select]').count(),0);
  await page.evaluate(()=>{ fail=''; });
  await button('Отменить запись').click();
  await dialog.waitFor({state:'detached'});
  await client('Выбрать время');
  await dialog.locator('[data-select="0"]').click();
  await dialog.waitFor({state:'detached'});
  const calls = await page.evaluate(()=>window.calls);
  assert.deepEqual(calls.filter(c=>c.name==='book_window').map(({p})=>[p.p_session,p.p_slot,p.p_previous]),
    [['session','0',null],['session','1','0'],['session',null,'0'],['session','0',null]]);
  assert(!calls.some(c=>c.name.includes('waitlist')));
  assert.deepEqual(errors,[]);
  console.log('M11 OK',width,timezoneId);
  await page.close();
}
try {
  await check(320,'Europe/Moscow');
  await check(360,'Asia/Tbilisi');
  await check(1200,'UTC');
} finally { await browser.close(); }
