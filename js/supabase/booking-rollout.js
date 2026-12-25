// DBA-M11. Only the server grants access. An unavailable hint hides controls.
import { esc } from './catalogue-cards.js';

const modes = { off:'Выключено', test:'Тест', pilot:'Пилот', all:'Всем' };
const operations = {
  initial:'Начало', apply:'Изменение режима', stable:'Отмечено как стабильное',
  restore:'Возврат', stop:'Остановка', exclude:'Исключение', reinstate:'Снятие исключения'
};
const when = value => new Date(value).toLocaleString('ru-RU');
const who = pair => esc(pair.trainer) + ' → ' + esc(pair.client);

export function preview(state, command) {
  const restore = command.p_action === 'restore';
  const mode = restore ? state.stableMode : command.p_mode;
  const links = restore ? state.stableLinks : command.p_links;
  const included = p => !p.blocked && (mode === 'all' ||
    ((mode === 'pilot' || (mode === 'test' && p.test)) && links.includes(p.id)));
  const added = state.pairs.filter(p => !p.allowed && included(p));
  const removed = state.pairs.filter(p => p.allowed && !included(p));
  const count = state.pairs.filter(included).length;
  const list = pairs => pairs.map(who).join('<br>') || 'Нет';
  return `<h3>Проверка изменений</h3>
    <p>Режим «${modes[count || mode==='all' ? mode : 'off']}» · доступных пар ${count}</p>
    ${mode==='all'?'<p>Доступ получат также новые подходящие участники, кроме исключённых пар.</p>':''}
    <p>Получат доступ<br>${list(added)}</p><p>Потеряют доступ<br>${list(removed)}</p>
    <p>Сохранятся брони исключаемых пар · ${removed.reduce((n,p)=>n+p.bookings,0)}</p>
    <p>Лист ожидания останется выключенным.</p>`;
}

function panelHtml(s) {
  return `<h2>Самозапись · ${modes[s.mode]}</h2>
    <p>Версия №${s.revision} · доступных пар ${s.pairs.filter(p=>p.allowed).length} из ${s.pairs.length}</p>
    <p>Брони · ${s.pairs.reduce((n,p)=>n+p.bookings,0)}. Проверено ${when(s.checked)}.</p>
    <p>Лист ожидания выключен до запуска уведомлений.</p>
    <button data-action="stop">Остановить</button>
    <button data-action="refresh">Обновить</button>
    <p>Стабильная настройка №${s.stable} · ${modes[s.stableMode]}</p>
    <button data-action="stable">Отметить текущую как стабильную</button>
    <button data-action="restore">Вернуть стабильную настройку</button>
    <h3>Изменить режим</h3>
    <label>Новый режим
      <select data-mode>${['test','pilot','all'].map(m=>`<option value="${m}" ${s.mode===m?'selected':''}>${modes[m]}</option>`).join('')}</select>
    </label>
    <p>Для теста доступны только тестовые аккаунты. Для пилота выберите действующие пары.</p>
    ${s.pairs.map(p=>`<div class="rollout-pair"><label><input type="checkbox" value="${esc(p.id)}"
      ${s.links.includes(p.id)?'checked':''}> ${who(p)}${p.test?' · тест':''}${p.blocked?' · исключены':''}</label>
      <button data-action="${p.blocked?'reinstate':'exclude'}" data-link="${esc(p.id)}">${p.blocked?'Снять исключение':'Исключить'}</button></div>`).join('') || '<p>Нет доступных пар</p>'}
    <button class="pri" data-action="apply">Проверить изменения</button>
    <div data-preview></div>
    <details><summary>Последние изменения</summary>${s.history.map(h=>`<p>№${h.revision} · ${when(h.time)} · ${operations[h.operation]} · ${modes[h.mode]}</p>`).join('')}</details>`;
}

async function mount(root, sb) {
  const status = root.querySelector('[role=status]');
  const body = root.querySelector('[data-body]');
  let state, pending, loading = false;
  const mode = () => body.querySelector('[data-mode]').value;
  const inputs = () => Array.from(body.querySelectorAll('input'));
  function reset() {
    pending = null;
    body.querySelector('[data-preview]').innerHTML = '';
    inputs().forEach((el,i) => {
      const p=state.pairs[i];
      el.disabled=p.blocked || mode()==='all' || (mode()==='test' && !p.test);
    });
  }
  async function read(message='') {
    loading=true;
    body.inert=true;
    status.textContent=message || 'Проверяем состояние…';
    try {
      const {data,error}=await sb.rpc('booking_rollout_state');
      if(error || !data) throw error;
      state=data;
      body.innerHTML=panelHtml(state);
      reset();
      status.textContent=message;
    } catch {
      state=null;
      status.textContent='Состояние не подтверждено. Повторите проверку.';
      body.innerHTML='<button data-action="refresh">Повторить</button> <button data-action="stop">Остановить</button>';
    } finally { loading=false; body.inert=false; }
  }
  async function send(command) {
    loading=true;
    body.inert=true;
    status.textContent='Проверяем результат…';
    try {
      const {data,error}=await sb.rpc('change_booking_rollout',{
        ...command,p_revision:state?.revision??0,p_command:crypto.randomUUID()
      });
      if(error) throw error;
      await read('Изменение №'+data+' подтверждено сервером.');
    } catch(error) {
      await read(error && typeof error==='object' && 'code' in error && error.code==='40001'?'Настройки изменились. Проверьте их заново.':
        'Состояние операции не подтверждено. Проверьте режим и журнал.');
    }
  }
  root.onchange=reset;
  root.onclick=event=>{
    const button=event.target.closest('button[data-action]');
    if(!button || loading) return;
    const action=button.dataset.action;
    if(action==='refresh') return void read();
    if(action==='stop') return void send({p_action:'stop'});
    if(action==='confirm' && pending) return void send(pending);
    if(action==='stable'){
      if(confirm('Сохранить текущий режим для возврата?')) void send({p_action:action});
      return;
    }
    if(action==='exclude'||action==='reinstate'){
      const prompt=action==='exclude'?'Закрыть доступ для этой пары во всех режимах?':'Снять исключение? Доступ может открыться сразу.';
      if(confirm(prompt)) void send({p_action:action,p_links:[button.dataset.link]});
      return;
    }
    if(action!=='apply' && action!=='restore') return;
    const links=inputs().filter(el=>el.checked&&!el.disabled).map(el=>el.value);
    if(action==='apply' && mode()!=='all' && !links.length){
      status.textContent='Выберите хотя бы одну доступную пару.';
      return;
    }
    pending={p_action:action,p_mode:mode(),p_links:links};
    const area=body.querySelector('[data-preview]');
    area.innerHTML=preview(state,pending)+'<button data-action="confirm">Подтвердить</button>';
    area.scrollIntoView({block:'nearest'});
  };
  await read();
}

export function installRollout(sb) {
  let serial=0;
  async function refresh() {
    const run=++serial;
    const target=document.querySelector('[data-booking-access]');
    if(!target) return;
    const session=target.getAttribute('data-booking-access')||null;
    let allowed=false;
    try {
      const {data,error}=await sb.rpc('my_booking_access',{p_session:session});
      allowed=!error && data===true;
    } catch { /* keep closed */ }
    if(!target.isConnected || run!==serial) return;
    target.toggleAttribute('hidden',!allowed);
    const dialog=document.querySelector('dialog.booking-dialog');
    if(!allowed && navigator.onLine && dialog instanceof HTMLDialogElement) dialog.close();
  }
  function sync(){
    const root=document.querySelector('[data-rollout]');
    if(root && !root.hasAttribute('data-ready')){
      root.setAttribute('data-ready','');
      void mount(root,sb);
    }
    void refresh();
  }
  window.addEventListener('dba:route',sync);
  window.addEventListener('online',refresh);
  window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) void refresh();});
  window.setInterval(()=>{if(!document.hidden && document.querySelector('[data-booking-access]')) void refresh();},30000);
  sync();
}
