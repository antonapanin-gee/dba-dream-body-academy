import { requestTrainerClient, respondTrainerClient } from '../../js/supabase/accounts.js';
import { listExercises } from '../../js/supabase/workouts.js';
import { saveWorkout, savePackage } from '../../js/supabase/package-templates.js';
import { assignPackage, proposeSchedule, addDays } from '../../js/supabase/package-assign.js';
import { requireOk } from './m11-supervisor.mjs';

export async function preparePair(trainer, client, trainerId, clientId) {
  const link = await requestTrainerClient(trainer, { trainerId, clientId });
  await respondTrainerClient(client, link.id, true);
  const ex = (await listExercises(trainer, '', { limit:40 })).find(e => !e.owner_id && e.name && e.name.length <= 60);
  const workout = await saveWorkout(trainer, { title:'Тест М11', exercises:[
    { name:ex.name, exerciseId:ex.id, sets:'2', reps:'10', weight:'', note:'' }
  ] });
  const workoutIds = [workout], sessionsTotal = 1;
  const startsOn = new Date().toISOString().slice(0,10);
  const templateId = await savePackage(trainer, { name:'Тест М11', workoutIds, sessionsTotal, validDays:14, note:'' });
  const schedule = proposeSchedule({ workoutIds, sessionsTotal, startsOn, everyDays:2 });
  const result = await assignPackage(trainer, { templateId, clientIds:[clientId], title:'Тест М11',
    sessionsTotal, startsOn, endsOn:addDays(startsOn,13), paid:false, note:'', schedule });
  const packageId = result.packages[0].package_id;
  const { data, error } = await client.from('workout_sessions').select('id').eq('assigned_package_id',packageId).single();
  requireOk(!error && data?.id && result.sessions === 1);
  return { link:link.id, session:data.id, packageId };
}

export function pairChecks({ trainerPage:t, clientPage:c, site, session, client, verify }) {
  let first, second;
  const bind = (slot, previous) => ({ p_session:session, p_slot:slot, p_previous:previous });
  const select = async (id, guard) => {
    await guard();
    await c.click('[data-select="'+id+'"]');
    await c.waitForSelector('dialog.booking-dialog',{state:'detached'});
    await verify(id);
  };
  return {
    async exercise(guard) {
      await t.goto(site+'/#/calendar');
      await t.getByText('Окна для записи',{exact:true}).click();
      const date = new Date(Date.now()+2*86400000).toISOString().slice(0,10);
      for (const hour of [10,12]) {
        await t.fill('[name=start]',date+'T'+hour+':00');
        await t.fill('[name=end]',date+'T'+(hour+1)+':00');
        await guard();
        await t.click('form[data-window] button[type=submit]');
        await t.waitForFunction(n=>document.querySelectorAll('[data-remove]').length===n,(hour-8)/2);
      }
      await c.goto(site+'/#/client/sessions/'+session);
      await c.getByText('Выбрать время',{exact:true}).click();
      await c.waitForSelector('[data-select]');
      const ids = await c.locator('[data-select]').evaluateAll(els=>els.map(e=>e.dataset.select));
      requireOk(ids.length===2 && ids[0]!==ids[1]);
      [first,second] = ids;
      await select(first,guard);
      await c.getByText('Моя запись',{exact:true}).click();
      await select(second,guard);
      await c.getByText('Моя запись',{exact:true}).click();
      await guard();
      await c.click('[data-cancel]');
      await c.waitForSelector('dialog.booking-dialog',{state:'detached'});
      await verify(null);
      await c.getByText('Выбрать время',{exact:true}).click();
      await select(first,guard);
    },
    async stopped() {
      const { error } = await client.rpc('book_window',bind(second,first));
      requireOk(error?.code==='42501');
      await verify(first);
      for (const page of [t,c]) {
        await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
        await page.waitForSelector('[data-booking-access][hidden]',{state:'attached'});
      }
    }
  };
}
