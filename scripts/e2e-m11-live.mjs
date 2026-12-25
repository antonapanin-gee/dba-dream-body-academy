// Manual only. The runner has no action for changing the server mode.
import { existsSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';
import { closed, cleanup, requireOk, supervise } from './lib/m11-supervisor.mjs';
import { preparePair, pairChecks } from './lib/m11-pair.mjs';
import { stateQuery, bookingQuery, uuid } from './lib/m11-queries.mjs';

const env = process.env;
const site = 'https://app.fitoplatform.com';
const url = env.SUPABASE_URL;
const marker = env.M11_MARKER;
// Only public run metadata appears in the panel. Keep the random cleanup marker private.
const label = env.GITHUB_RUN_ID+'-'+env.GITHUB_RUN_ATTEMPT;
function signal(name) {
  writeFileSync(env.M11_SIGNALS+'/'+name, '', {flag:'wx',mode:0o600});
}
const roles = ['trainer','client'];
const emails = roles.map(role=>'dba-e2e-test+m11-'+marker+'-'+role+'@example.com');
const names = ['Тренер М11 ', 'Клиент М11 '];
const password = randomBytes(24).toString('hex');
const headers = { 'Content-Type':'application/json', apikey:env.SUPABASE_ADMIN_KEY, Authorization:'Bearer '+env.SUPABASE_ADMIN_KEY };
const sdk = key => createClient(url,key,{auth:{persistSession:false, autoRefreshToken:false}});
let browser, pair, checks, admin;

async function query(sql) {
  const res = await fetch('https://api.supabase.com/v1/projects/'+env.PROJECT_REF+'/database/query',{
    method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{ Authorization:'Bearer '+env.SUPABASE_ACCESS_TOKEN, 'Content-Type':'application/json' },
    body:JSON.stringify({query:sql})
  });
  requireOk(res.ok);
  return res.json();
}

async function read() {
  if (process.argv[2]==='test') checkCancellation();
  const rows = await query(stateQuery(pair?.link));
  requireOk(rows.length===1);
  return rows[0];
}

async function remove() {
  // app_metadata is set only by the admin API. The second pass also covers a lost create response.
  const list = () => query(`select id,email,raw_app_meta_data->>'m11_run' as marker
    from auth.users where email in ('${emails[0]}','${emails[1]}')`);
  await cleanup(list,async id=>{
    uuid(id);
    const { error } = await admin.deleteUser(id);
    requireOk(!error);
  },emails,marker);
  requireOk((await list()).length===0);
  console.log('Проверено отсутствие обоих временных аккаунтов.');
}

function checkCancellation() {
  requireOk(!existsSync(env.M11_SIGNALS+'/cancel'));
}

async function account(i) {
  checkCancellation();
  const email = emails[i];
  const { data, error } = await admin.createUser({ email, password, email_confirm:true,
    app_metadata:{m11_run:marker}, user_metadata:{account_role:roles[i],full_name:names[i]+label} });
  requireOk(!error && data.user.email===email && data.user.app_metadata.m11_run===marker);
  const id = data.user.id;
  uuid(id);
  if (i===0) requireOk(await verifyTestTrainer(url,headers,id)==='verified');
  const api = sdk(env.SUPABASE_ANON_KEY);
  const login = await api.auth.signInWithPassword({email,password});
  requireOk(!login.error && login.data.user.id===id);
  const page = await browser.newPage({ viewport:{width:i?360:1280,height:850},timezoneId:'UTC',serviceWorkers:'block' });
  page.setDefaultTimeout(12000);
  await page.goto(site+'/account.html');
  await page.waitForSelector('#status[data-state="signed-out"]');
  requireOk(new URL(page.url()).origin===site);
  await page.fill('#signin-email',email);
  await page.fill('#signin-password',password);
  await page.click('#signin-btn');
  await page.waitForSelector('#status[data-state="signed-in"]');
  return { api,id,page };
}

async function prepare() {
  const { chromium } = await import('playwright');
  browser = await chromium.launch({env:{PATH:env.PATH,HOME:env.HOME,LANG:'C.UTF-8'}});
  const t = await account(0), c = await account(1);
  pair = await preparePair(t.api,c.api,t.id,c.id);
  const verify = async slot => requireOk((await query(bookingQuery(pair,slot)))[0]?.ok===true);
  await verify(null);
  const access = await c.api.rpc('my_booking_access',{p_session:pair.session});
  requireOk(!access.error && access.data===false && closed(await read()));
  checks = pairChecks({trainerPage:t.page,clientPage:c.page,site,session:pair.session,client:c.api,verify});
  console.log('Пара М11 готова. Метка обоих участников: '+label);
}

async function run() {
  requireOk(env.GITHUB_EVENT_NAME==='workflow_dispatch' && env.GITHUB_REF==='refs/heads/main' &&
    env.PROJECT_REF==='yhojzgomqmqvudcmnnob' && url==='https://'+env.PROJECT_REF+'.supabase.co' &&
    /^[a-f0-9]{32}$/.test(marker) && env.SUPABASE_ACCESS_TOKEN && env.SUPABASE_ADMIN_KEY);
  admin = sdk(env.SUPABASE_ADMIN_KEY).auth.admin;
  if (process.argv[2]==='cleanup') {
    if (env.M11_SIGNALS) {
      signal('cancel');
      for (let i=0;i<25;i++) {
        if (['passed','failed'].some(s=>existsSync(env.M11_SIGNALS+'/'+s))) break;
        await sleep(1000);
      }
    }
    await remove();
    requireOk(closed(await read()));
    console.log('Проверено выключение записи и ожидания.');
    return;
  }
  requireOk(process.argv[2]==='test' && env.SUPABASE_ANON_KEY &&
    env.M11_SIGNALS && /^[0-9]+-[0-9]+$/.test(label));
  await supervise({now:Date.now,sleep,read,signal,log:console.log,prepare,remove,
    exercise:guard=>checks.exercise(guard), stopped:()=>checks.stopped()});
  console.log('Проверены запись, перенос, отмена, остановка и сохранность брони без списаний.');
}

try {
  await run();
} catch {
  console.error('M11: проверка не завершена. Проверьте остановку в панели и результат очистки.');
  process.exitCode=1;
} finally {
  await browser?.close().catch(()=>{process.exitCode=1;});
}
