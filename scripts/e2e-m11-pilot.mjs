// Local-only M11 pilot. Start via m11-pilot.sh. No hosted Supabase settings.
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const env=process.env;
const {chromium}=await import(env.DBA_TEST_CHROMIUM?'playwright-core':'playwright');
const [site,auth,rest]=[env.PILOT_ORIGIN,env.PILOT_AUTH,env.PILOT_REST];
for(const url of [site,auth,rest]) assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(env.PGHOST,/^\/tmp\/dba-pilot\.[A-Za-z0-9]+$/);
const sql=input=>execFileSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','-h',env.PGHOST,'-U','postgres','-d','postgres'],{input,encoding:'utf8'}).trim();
assert.equal(sql('show listen_addresses;'),'');
const password=randomBytes(24).toString('hex');
const sid='00000000-0000-0000-0000-0000000277a1', sid2=sid.slice(0,-1)+'2';
const accounts=[];
const flags=()=>sql('select enabled,waitlist_enabled from private.booking_settings');
const options={redirect:'error'};
async function signup(role,i){
  const email='dba-e2e-test+pilot'+i+'@example.com';
  const result=await fetch(auth+'/signup',{...options,method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email,password,data:{account_role:role,full_name:'Пилот '+i}})});
  const body=await result.json();
  assert(result.ok,'signup '+role+' '+result.status+' '+body.error_code);
  assert(body.access_token);
  assert.match(body.user.id,/^[0-9a-f-]{36}$/);
  accounts.push({email,id:body.user.id,token:body.access_token});
}
async function rpc(i,name,params,expected){
  const r=await fetch(rest+'/rpc/'+name,{...options,method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+accounts[i].token},body:JSON.stringify(params)});
  const data=r.status===204?null:await r.json();
  if(expected)assert.equal(data.code,expected,name+' expected '+expected+', got '+r.status+' '+data?.code);
  else assert(r.ok,name+' '+r.status+' '+data?.code);
  return data;
}
for(const role of ['trainer','client','client','trainer','client','club']) await signup(role,accounts.length);
console.log('Six synthetic accounts registered');
assert.equal(sql("select count(*) from public.profiles where account_role='club'"),'1');
const [trainer,client,second,other]=accounts.map(a=>a.id);
const as=(id,query)=>"begin; set local role authenticated; set local request.jwt.claims='{\"role\":\"authenticated\",\"sub\":\""+id+"\"}'; "+query+"; commit;";
sql(`update public.profiles set trainer_verified_at=now() where id in ('${trainer}','${other}');
${as(trainer,`insert into public.trainer_clients(trainer_id,client_id,requested_by) values ('${trainer}','${client}','${trainer}'),('${trainer}','${second}','${trainer}')`)}
${[client,second].map(id=>as(id,'select public.respond_trainer_client(id,true) from public.trainer_clients where client_id=auth.uid()')).join('\n')}
${as(trainer,`insert into public.workout_sessions(id,trainer_id,client_id,title,scheduled_on) values ('${sid}',auth.uid(),'${client}','Ноги',current_date),('${sid2}',auth.uid(),'${second}','Спина',current_date)`)}`);
assert.equal(flags(),'f|f');
await rpc(0,'booking_windows',{p_session:null},'42501');
sql(`insert into private.platform_admins(user_id) values ('${other}')`);
for(const i of [0,1,4,5]) await rpc(i,'booking_rollout_state',{},'42501');
for(const i of [2,3,4,5]) await rpc(i,'booking_windows',{p_session:sid},'42501');

await rpc(1,'waitlist_windows',{p_session:sid},'42501');
console.log('RPC role denials and switches OK');
const browser=await chromium.launch({executablePath:env.DBA_TEST_CHROMIUM||undefined,args:['--disable-background-networking','--no-proxy-server']});
let ui=true, lost=false, writes=0;
const errors=[];
async function login(i,width){
  const page=await browser.newPage({viewport:{width,height:850},serviceWorkers:'block',timezoneId:'UTC'});
  page.setDefaultTimeout(6500);
  page.on('dialog',d=>d.accept());
  page.on('pageerror',e=>errors.push(e.name));
  await page.routeWebSocket('**/*',ws=>ws.close());
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==site) return route.abort();
    const path=url.pathname;
    if(path.startsWith('/auth/v1/')||path.startsWith('/rest/v1/')){
      const target=(path.startsWith('/auth/')?auth:rest)+path.slice(8)+url.search;
      const response=await route.fetch({url:target,maxRedirects:0});
      if(path.endsWith('/rpc/book_window')){
        writes++;
        if(lost&&response.ok()){lost=false;return route.abort('connectionreset');}
      }
      return route.fulfill({response});
    }
    const js=body=>route.fulfill({contentType:'text/javascript',body});
    if(path==='/supabase-config.js')return js('window.DBA_SUPABASE_CONFIG='+JSON.stringify({url:site,anonKey:'local-only'}));
    if(path==='/js/features.js')return js(readFileSync('js/features.js','utf8').replace('selfBooking: true','selfBooking: '+ui));
    if(path==='/js/supabase/browser.js')return js(readFileSync('js/supabase/browser.js','utf8').replace("import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';","import '/pilot-sdk.js'; const {createClient}=window.supabase;"));
    if(path==='/pilot-sdk.js')return js(readFileSync('node_modules/@supabase/supabase-js/dist/umd/supabase.js','utf8')+'\nwindow.supabase=supabase;');
    if(path==='/')return route.fulfill({path:'index.html'});
    if(/^\/(account\.html|(?:js|assets)\/[\w./-]+)$/.test(path)){
      try{return await route.fulfill({path:'.'+path});}catch{return route.abort();}
    }
    return route.abort();
  });
  await page.goto(site+'/account.html');
  await page.waitForSelector('#status[data-state="signed-out"]');
  await page.fill('#signin-email',accounts[i].email);
  await page.fill('#signin-password',password);
  await page.click('#signin-btn');
  await page.waitForSelector('#status[data-state="signed-in"]');
  console.log('Login OK',i,width);
  return page;
}
try{
  const mobile=env.PILOT_TRAINER==='mobile';
  const admin=await login(3,mobile?320:390);
  await admin.goto(site+'/#/admin/trainers');
  await admin.locator('a[href="#/admin/rollout"]').click();
  const panel=admin.locator('[data-rollout]');
  const capture=async name=>{
    if(env.PILOT_SHOTS && !mobile){
      const viewport=admin.viewportSize();
      await admin.setViewportSize({...viewport,height:1700});
      await admin.evaluate(()=>window.scrollTo(0,0));
      await panel.screenshot({path:env.PILOT_SHOTS+'/'+name+'.png'});
      await admin.setViewportSize(viewport);
    }
  };
  const click=action=>panel.locator('[data-action="'+action+'"]').click();
  const wait=rev=>panel.getByText('Версия №'+rev+' ·',{exact:false}).waitFor();
  await wait(0);
  assert(await admin.evaluate(()=>window.DBA_FEATURES.rolloutControls && window.DBA_FEATURES.selfBooking && !window.DBA_FEATURES.bookingWaitlist));
  assert.equal(flags(),'f|f');
  await panel.getByText('Самозапись · Выключено',{exact:true}).waitFor();
  for(const role of [0,1,5]){
    const page=await login(role,mobile?360:1280);
    await page.goto(site+'/#/admin/rollout');
    await page.waitForSelector('#dba-auth[data-state="signed-in"]',{state:'attached'});
    await page.getByText('Раздел доступен администратору платформы.',{exact:true}).waitFor({state:'attached'});
    assert.equal(await page.locator('[data-rollout]').count(),0);
    await page.unrouteAll({behavior:'wait'}); await page.close();
  }
  console.log('Admin link, closed server, trainer/client/club denied OK');

  assert(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth));
  for(const [role,path] of [[0,'calendar'],[1,'client/sessions/'+sid]]){
    const page=await login(role,360);
    const res=page.waitForResponse(r=>r.url().includes('/rpc/my_booking_access') && r.request().method()==='POST');
    await page.goto(site+'/#/'+path);
    await page.waitForSelector('[data-booking-access]',{state:'attached'});
    assert.equal(await (await res).json(),false);
    assert.equal(await page.evaluate(()=>window.DBA_FEATURES.selfBooking),true);
    assert.equal(await page.locator('[data-booking-access]:visible').count(),0);
    await page.unrouteAll({behavior:'wait'}); await page.close();
  }
  assert.equal(flags(),'f|f');
  console.log('Server off, UI on: trainer and client denied, controls hidden');
  const apply=async (mode,rev)=>{
    await panel.locator('select').selectOption(mode);
    if(mode==='test') await panel.locator('input').first().check();
    if(mode==='pilot') for(const input of await panel.locator('input').all()) await input.check();
    await click('apply');
    await click('confirm');
    await wait(rev);
  };
  await apply('test',1);
  await rpc(3,'change_booking_rollout',{p_action:'apply',p_revision:0,p_command:crypto.randomUUID(),p_mode:'all'},'40001');
  await click('stable');
  await wait(2);
  await apply('pilot',3);
  await capture('pilot');
  await apply('all',4);
  await click('restore');
  await capture('restore');
  await click('confirm');
  await wait(5);
  const restored=await rpc(3,'booking_rollout_state',{});
  assert.equal(restored.mode,'test');
  assert.equal(restored.pairs.filter(p=>p.allowed).length,1);
  await rpc(2,'booking_windows',{p_session:sid2},'42501');
  assert.equal(flags(),'t|f');
  await apply('pilot',6);
  for(const i of [2,3,4,5]) await rpc(i,'booking_windows',{p_session:sid},'42501');
  assert.deepEqual(await rpc(1,'booking_windows',{p_session:sid}),[]);
  console.log('Admin: test, stable, pilot, all, restore, pilot OK');
  const t=await login(0,mobile?390:1280);
  const c=await login(1,mobile?1280:360);
  sql(`insert into public.exercises(owner_id,name) values('${trainer}','Пилот без группы');
    insert into public.favorite_exercises(owner_id,exercise_id)
      select '${trainer}',id from public.exercises
      where (owner_id='${trainer}' and name='Пилот без группы') or (source='movekit' and external_id='327')`);
  await t.goto(site+'/#/catalogue');
  await t.waitForFunction(()=>document.querySelector('#dba-fav-toggle')?.textContent.includes('2'));
  await t.click('#dba-fav-toggle');
  await t.waitForSelector('#dba-fav-muscle');
  const named=await t.locator('#dba-fav-muscle option').evaluateAll(opts=>opts.find(o=>
    o.value && o.value!=='_none' && o.textContent.endsWith(' · 1'))?.value);
  assert(named);
  await t.selectOption('#dba-fav-muscle',named);
  await t.waitForFunction(()=>document.querySelectorAll('#dba-fav-list .dba-draft-name').length===1);
  await t.selectOption('#dba-fav-muscle','_none');
  await t.waitForFunction(()=>document.querySelector('#dba-fav-muscle')?.value==='_none' &&
    document.querySelector('#dba-fav-list .dba-draft-name')?.textContent==='Пилот без группы');
  console.log('Favourites: ungrouped entry OK');
  const started=Date.now();
  await t.goto(site+'/#/calendar');
  await t.waitForSelector('[data-cal-item="'+sid+'"]');
  console.log('Week shown ms',Date.now()-started);
  const filterStarted=Date.now();
  for(const id of [client,second,'',client]){
    await t.selectOption('[data-cal-client]',id);
    await t.waitForFunction(({id,session})=>{
      const items=document.querySelectorAll('[data-cal-item]');
      return document.querySelector('[data-cal-client]')?.value===id &&
        document.querySelectorAll('[data-cal-add]').length===(id?7:0) &&
        (id ? items.length===1 && items[0].dataset.calItem===session : items.length===2);
    },{id,session:id===client?sid:sid2});
  }
  console.log('Four filter transitions ms',Date.now()-filterStarted);
  await t.getByText('Окна для записи',{exact:true}).click();
  const date=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  for(const h of [10,12,14]){
    await t.fill('[name=start]',date+'T'+h+':00');
    await t.fill('[name=end]',date+'T'+(h+1)+':00');
    await t.click('form[data-window] button[type=submit]');
    await t.waitForFunction(n=>document.querySelectorAll('[data-remove]').length===n,(h-8)/2);
  }
  console.log('Three windows published');
  await c.goto(site+'/#/client/sessions/'+sid);
  await c.getByText('Выбрать время',{exact:true}).click();
  await c.waitForSelector('[data-select]');
  assert.equal(await c.locator('[data-select]').count(),3);
  console.log('Client sees windows');
  const slots=await rpc(1,'booking_windows',{p_session:sid});
  const [a,b,d]=slots.map(k=>k.id);
  const bind=(session,slot,previous=null)=>({p_session:session,p_slot:slot,p_previous:previous});
  const pkg=sql(as(trainer,`select (public.create_client_package('${client}','Пилот',3,current_date,current_date+3)).id`));
  assert.match(pkg,/^[a-f0-9-]{36}$/);
  sql(`begin;set local dba.package_assign_rpc='on';update public.workout_sessions set assigned_package_id='${pkg}' where id='${sid}';commit;`);
  const used=()=>sql(`select sessions_used from public.client_packages where id='${pkg}'`);
  const booked=session=>sql(`select id from public.booking_slots where session_id='${session}'`);
  const select=async slot=>{
    await c.click('[data-select="'+slot+'"]');
    await c.waitForSelector('dialog.booking-dialog',{state:'detached'});
    assert.equal(booked(sid),slot);
  };
  const reopen=async()=>c.getByText('Моя запись',{exact:true}).click();
  lost=true;
  await select(a);
  assert(!lost && writes===1);
  await reopen();
  await select(b);
  await reopen();
  await c.click('[data-cancel]');
  await c.waitForSelector('dialog.booking-dialog',{state:'detached'});
  assert.equal(booked(sid),'');
  assert.equal(used(),'0');
  console.log('Lost response reconciled, transfer + cancel OK');
  const contenders=[sid,sid2];
  const race=await Promise.allSettled(contenders.map((s,i)=>rpc(i+1,'book_window',bind(s,a))));
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  const winner=race.findIndex(r=>r.status==='fulfilled');
  assert.match(race[1-winner].reason.message,/55000/);
  assert.equal(booked(contenders[winner]),a);
  assert.equal(booked(contenders[1-winner]),'');
  await rpc(winner+1,'book_window',bind(contenders[winner],null,a));
  console.log('Two clients, one winner OK');
  await rpc(1,'book_window',bind(sid,a));
  await rpc(2,'book_window',bind(sid2,d));
  sql(`insert into public.notifications(user_id,kind,workout_session_id,reminder_threshold,reminder_for)
      select client_id,'workout_reminder',id,'day',scheduled_at from public.workout_sessions where id='${sid}'`);
  await rpc(1,'book_window',bind(sid,d,a),'55000');
  const reminder=()=>sql(`select count(*) from public.notifications n join public.workout_sessions w on w.id=n.workout_session_id where w.id='${sid}' and w.assigned_package_id='${pkg}' and n.reminder_for=w.scheduled_at`);
  assert.equal(booked(sid),a);
  assert.equal(reminder(),'1');
  assert.equal(used(),'0');
  await rpc(1,'book_window',bind(sid,b,a));
  assert.equal(sql(`select count(*) from public.notifications where workout_session_id='${sid}' and kind='workout_reminder'`),'0');
  sql(`update public.workout_sessions set status='in_progress' where id='${sid}';
    update public.workout_sessions set status='completed',completed_at=now() where id='${sid}';
    update public.workout_sessions set status='completed' where id='${sid}'`);
  assert.equal(used(),'1');
  console.log('Package + reminders OK');
  // Hold an actual transfer open while another connection requests the stop.
  const writer=spawn('psql',['-XqAt','-v','ON_ERROR_STOP=1','-h',env.PGHOST,'-U','postgres','-d','postgres']);
  const done=once(writer,'exit');
  try {
    const ready=once(writer.stdout,'data',{signal:AbortSignal.timeout(10000)});
    writer.stdin.write(`begin; set local role authenticated; set local request.jwt.claims='{"role":"authenticated","sub":"${second}"}';
      do $$ begin perform public.book_window('${sid2}','${a}','${d}'); end $$;
      select pg_backend_pid();
`);
    const [pidOut]=await ready;
    const pid=Number(String(pidOut).trim());
    assert(Number.isInteger(pid)&&pid>0);
    await click('stop');
    let waiting=false;
    for(let retry=0;retry<50&&!waiting;retry++){
      waiting=sql(`select exists(select from pg_stat_activity where ${pid}=any(pg_blocking_pids(pid)))`)==='t';
      if(!waiting)await new Promise(resolve=>setTimeout(resolve,40));
    }
    assert(waiting,'stop must wait for the pending transfer');
    writer.stdin.end('commit;\n');
    assert.equal((await done)[0],0);
  } finally { if(writer.exitCode===null) writer.kill(); }
  await wait(7);
  await capture('stopped');
  assert.equal((await rpc(3,'booking_rollout_state',{})).mode,'off');
  console.log('Stop serialized with pending transfer');
  await t.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await t.waitForSelector('dialog.booking-dialog',{state:'detached'});
  await t.waitForSelector('[data-booking-access][hidden]',{state:'attached'});
  console.log('Emergency stop hides controls on existing tab');
  ui=false;
  assert.equal(flags(),'f|f');
  await rpc(2,'book_window',bind(sid2,null,a),'42501');
  await rpc(0,'booking_windows',{p_session:null},'42501');
  assert.equal(booked(sid2),a);
  await t.reload();
  await t.waitForSelector('[data-cal-day]');
  assert.equal(await t.evaluate(()=>window.DBA_FEATURES.selfBooking),false);
  await t.waitForSelector('[data-cal-client]');
  await t.selectOption('[data-cal-client]','');
  await t.waitForSelector('[data-cal-next]');
  await t.waitForFunction(()=>document.querySelector('[data-cal-client]')?.value==='' && !document.querySelector('[data-cal-add]'));
  if(!await t.locator('[data-cal-day="'+date+'"]').count()) await t.click('[data-cal-next]');
  await t.waitForSelector('[data-cal-item="'+sid2+'"]');
  assert.equal(await t.getByText('Окна для записи',{exact:true}).count(),0);
  const nextDay=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
  await rpc(0,'reschedule_assigned_session',{p_session_id:sid2,p_on:nextDay});
  assert.equal(booked(sid2),'');
  assert.equal(sql(`select scheduled_on from public.workout_sessions where id='${sid2}'`),nextDay);
  assert.deepEqual(errors,[]);
  console.log('Rollback, trainer visibility and reschedule OK');
}catch(error){
  for(const p of browser.contexts().flatMap(ctx=>ctx.pages())){
    console.log('Diagnostic',await p.evaluate(()=>({
      calendar:!!document.querySelector('[data-calendar]'),
      filtered:!!document.querySelector('[data-cal-client]')?.value,
      days:document.querySelectorAll('[data-cal-day]').length,
      rows:document.querySelectorAll('[data-cal-item]').length,
      dialog:!!document.querySelector('dialog[open]')
    })).catch(()=>null));
  }
  throw error;
}finally{
  await browser.close();
  sql("delete from auth.users where email like 'dba-e2e-test+pilot%@example.com'");
  assert.equal(sql('select count(*) from auth.users'),'0');
  console.log('Accounts removed');
}
