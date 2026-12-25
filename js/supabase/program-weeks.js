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

export function openProgram(sb, client, templates, start, changed) {
  const dialog=document.createElement('dialog');
  dialog.className='card booking-dialog';
  dialog.setAttribute('aria-label','Программа по неделям');
  const days=[{template:templates[0].id,day:start,percent:100}];
  const close=()=>dialog.close();
  dialog.onclose=()=>{window.removeEventListener('hashchange',close);dialog.remove()};
  window.addEventListener('hashchange',close);
  document.body.append(dialog);
  let pending=false;
  dialog.oncancel=e=>{if(pending)e.preventDefault()};
  function draw(review=false) {
    const editor=days.map((d,i)=>`<fieldset style="min-width:0;margin-bottom:12px"><legend>Занятие ${i+1}</legend>
      <label>Дата<input required type="date" data-row="${i}" name="day" value="${esc(d.day)}"></label>
      <label>Тренировка<select data-row="${i}" name="template" style="width:100%">${templates.map(t=>`<option value="${esc(t.id)}" ${t.id===d.template?'selected':''}>${esc(t.title)}</option>`).join('')}</select></label>
      <label>Вес от шаблона, %<input type="number" required min="25" max="150" data-row="${i}" name="percent" value="${d.percent}"></label>
      ${days.length>1?`<button type="button" data-remove="${i}">Убрать занятие</button>`:''}</fieldset>`).join('');
    dialog.innerHTML=`<h2>Программа по неделям</h2><p>100% сохраняет вес из шаблона. Для разгрузки укажите, например, 80%. Повторы не изменятся.</p>
      <form><fieldset style="min-width:0;padding:0;border:0">${review?programCalendar(days,d=>templates.find(t=>t.id===d.template).title+' · '+d.percent+'% веса')+'<button type="button" data-edit>Изменить</button>':editor+'<button type="button" data-add>＋ Занятие</button> <button type="button" data-copy>Копировать последнюю неделю</button>'}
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
        const {data,error}=await sb.rpc('assign_program',{p_client:client,p_days:days,p_preview:!review});
        if(error)throw error;
        if(!dialog.open)return;
        if(!review&&!data){draw(true);dialog.scrollTop=0;return}
        close();changed();
      }catch(err){
        const code=/** @type {any} */(err)?.code;
        status.textContent=code==='23P01'?'На одну из дат уже назначена тренировка. Выберите другой день.':
          code==='42501'?'Проверьте связь с клиентом и доступ к шаблонам.':
          code==='22023'?'Выберите разные даты от сегодняшнего дня в пределах 12 недель.':'Не удалось подтвердить программу. Проверьте календарь и повторите.';
      }finally{pending=false;fields.disabled=false}
    };
  }
  draw();dialog.showModal();
}
