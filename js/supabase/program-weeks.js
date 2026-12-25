import { esc } from './catalogue-cards.js';

export function shiftDay(day, offset) {
  const date = new Date(day + 'T12:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function copyLastWeek(days) {
  if(!days.length)return [];
  const last = days.map(d => d.day).sort().at(-1);
  const weekday = (new Date(last + 'T12:00Z').getUTCDay() + 6) % 7;
  const monday = shiftDay(last, -weekday);
  return days.filter(d => d.day >= monday).map(d => ({ ...d, day:shiftDay(d.day,7) }));
}

export function programCalendar(days, title) {
  let start = '';
  return days.slice().sort((a,b)=>a.day.localeCompare(b.day)).map(d => {
    const monday = shiftDay(d.day, -((new Date(d.day+'T12:00Z').getUTCDay()+6)%7));
    const heading = start===monday ? '' : `<h3>Неделя с ${monday.split('-').reverse().join('.')}</h3>`;
    start=monday;
    const date=new Date(d.day+'T12:00Z').toLocaleDateString('ru-RU',{timeZone:'UTC',weekday:'short',day:'numeric',month:'short'});
    return heading+`<p><b>${date}</b> · ${esc(title(d))}</p>`;
  }).join('');
}

/** Weight in whole hundredths, then PostgreSQL's positive half-up rounding. */
export function previewWeight(kg, percent) {
  return Math.round(Math.round(kg * 100) * percent / 100) / 100;
}

export function versionPreviewHtml(preview) {
  const title = d => preview.workouts[d.template].title;
  const calendar = programCalendar(preview.days, d => title(d) + ' · ' + d.percent + '% веса');
  const shown = new Set();
  const content = preview.days.map(d => {
    const key = d.template + ':' + d.percent;
    if (shown.has(key)) return '';
    shown.add(key);
    const workout = preview.workouts[d.template];
    const exercises = workout.exercises.map(x => {
      const values = [x.reps == null ? x.sets + ' подх.' : x.sets + ' × ' + x.reps];
      if (x.weight != null) values.push(previewWeight(x.weight, d.percent).toLocaleString('ru-RU') + ' кг');
      if (x.duration_seconds != null) values.push(x.duration_seconds + ' с');
      if (x.rest_seconds != null) values.push('отдых ' + x.rest_seconds + ' с');
      if (x.equipment) values.push(x.equipment);
      return `<li><b>${esc(x.name)}</b><br>${esc(values.join(' · '))}
        ${[x.recommendation,x.notes,x.video_url].filter(Boolean).map(v=>`<div class="mut">${esc(v)}</div>`).join('')}</li>`;
    }).join('');
    return `<details ${shown.size === 1 ? 'open' : ''}><summary>${esc(title(d))} · ${esc(d.percent)}% веса</summary>
      ${workout.description ? `<p>${esc(workout.description)}</p>` : ''}<ol>${exercises}</ol></details>`;
  }).join('');
  return calendar + '<h3>Состав и нагрузка</h3>' + content +
    '<p class="mut">Изменения шаблона после назначения не затронут эти занятия.</p>';
}

export function openProgram(sb, client, templates, start, changed, versions = false) {
  let preview = null;
  let command = '';
  const dialog=document.createElement('dialog');
  dialog.className='card booking-dialog';
  if(versions)dialog.classList.add('program-versions');
  dialog.setAttribute('aria-label','Программа по неделям');
  const days=[{template:templates[0].id,day:start,percent:100}];
  const close=()=>dialog.close();
  dialog.onclose=()=>{window.removeEventListener('hashchange',close);dialog.remove()};
  window.addEventListener('hashchange',close);
  document.body.append(dialog);
  let pending=false;
  dialog.oncancel=e=>{if(pending)e.preventDefault()};
  function draw(review=false) {
    if(!review){preview=null;command=''}
    const summary=review && versions ? versionPreviewHtml(preview) : null;
    const editor=days.map((d,i)=>`<fieldset style="min-width:0;margin-bottom:12px"><legend>Занятие ${i+1}</legend>
      <label>Дата<input required type="date" data-row="${i}" name="day" value="${esc(d.day)}"></label>
      <label>Тренировка<select data-row="${i}" name="template" style="width:100%">${templates.map(t=>`<option value="${esc(t.id)}" ${t.id===d.template?'selected':''}>${esc(t.title)}</option>`).join('')}</select></label>
      <label>Вес от шаблона, %<input type="number" required min="25" max="150" data-row="${i}" name="percent" value="${d.percent}"></label>
      ${days.length>1?`<button type="button" data-remove="${i}">Убрать занятие</button>`:''}</fieldset>`).join('');
    dialog.innerHTML=`<h2>Программа по неделям</h2><p>100% сохраняет вес из шаблона. Для разгрузки укажите, например, 80%. Повторы не изменятся.</p>
      <form><fieldset style="min-width:0;padding:0;border:0">${review?(summary??programCalendar(days,d=>templates.find(t=>t.id===d.template).title+' · '+d.percent+'% веса'))+'<button type="button" data-edit>Изменить</button>':editor+'<button type="button" data-add>＋ Занятие</button> <button type="button" data-copy>Копировать последнюю неделю</button>'}
      <p role="status"></p><button type="submit" class="pri">${review?'Подтвердить назначение':'Проверить календарь'}</button>
      <button type="button" data-close>Закрыть</button></fieldset></form>`;
    const form=dialog.querySelector('form');
    if(!form)return;
    const status=/** @type {HTMLElement} */(form.querySelector('[role=status]'));
    form.oninput=e=>{
      const t=/** @type {HTMLInputElement} */(e.target);
      const d=days[Number(t.dataset.row)];
      if(t.name==='percent')d.percent=t.valueAsNumber;
      if(t.name==='template')d.template=t.value;
      if(t.name==='day')d.day=t.value;
    };
    form.onclick=e=>{
      if(pending||!(e.target instanceof HTMLButtonElement))return;
      const a=e.target.dataset;
      if('close' in a)return close();
      if('edit' in a)return draw();
      if(a.remove!==undefined){days.splice(Number(a.remove),1);return draw()}
      if(!('copy' in a||'add' in a)||!form.reportValidity())return;
      const extra='copy' in a?copyLastWeek(days):[{...days.at(-1),day:shiftDay(days[days.length-1].day,1)}];
      if(days.length+extra.length>84){status.textContent='В программе может быть до 84 занятий.';return}
      days.push(...extra);draw();
      dialog.scrollTop=dialog.scrollHeight;
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(pending)return;
      pending=true;
      const fields=/** @type {HTMLFieldSetElement} */(form.querySelector('fieldset'));
      fields.disabled=true;
      status.textContent='Проверяем расписание…';
      try{
        const args={p_client:client,p_days:days};
        const {data,error}=versions
          ? await sb.rpc('versioned_program',review?{...args,p_command:command,p_preview:preview}:args)
          : await sb.rpc('assign_program',{...args,p_preview:!review});
        if(error)throw error;
        if(!dialog.open)return;
        if(versions&&!review){
          preview=data;
          command=crypto.randomUUID();
          draw(true);dialog.scrollTop=0;return;
        }
        if(versions&&!data?.plan_id)throw new Error('missing plan');
        if(!review&&!data){draw(true);dialog.scrollTop=0;return}
        close();changed();
      }catch(err){
        const code=/** @type {any} */(err)?.code;
        if(versions&&code==='40001'){
          draw();
          const message=dialog.querySelector('[role=status]');
          if(message)message.textContent='Шаблон изменился. Проверьте обновлённый состав перед назначением.';
          return;
        }
        status.textContent=code==='23P01'?'На одну из дат уже назначена тренировка. Выберите другой день.':
          code==='42501'?'Проверьте связь с клиентом и доступ к шаблонам.':
          code==='22003'?'После пересчёта вес превышает 1000 кг. Уменьшите процент.':
          code==='22023'?'Выберите разные даты от сегодняшнего дня в пределах 12 недель.':'Не удалось подтвердить программу. Проверьте календарь и повторите.';
      }finally{pending=false;fields.disabled=false}
    };
  }
  draw();dialog.showModal();
}
