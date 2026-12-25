// DBA-M11. Local inputs use the device zone. Always send absolute instants.
import { esc } from './catalogue-cards.js';

export function windowParams(start, end, notice, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const a = new Date(start), b = new Date(end);
  const matches = (d, raw) => Number.isFinite(+d) &&
    new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) === raw;
  if (!matches(a, start) || !matches(b, end) || b <= a || +b - +a > 86400000 ||
      !Number.isInteger(notice) || notice < 0 || notice > 43200 || +a <= Date.now() + notice * 60000) {
    throw new RangeError('Проверьте даты, длительность и срок записи.');
  }
  return { p_start: a.toISOString(), p_end: b.toISOString(), p_zone: zone, p_notice: notice };
}

const stamp = value => new Date(value).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const day = value => new Date(value).toLocaleDateString('ru-RU', { dateStyle: 'long' });
const time = value => new Date(value).toLocaleTimeString('ru-RU', { timeStyle: 'short' });
const hours = row => time(row.start) + ' — ' + (day(row.start) === day(row.end) ? time(row.end) : stamp(row.end));
const range = row => day(row.start) + ', ' + hours(row);

function days(rows, action) {
  const groups = new Map();
  for (const row of rows) {
    const date = day(row.start);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(`<div class="booking-slot"><div><strong>${hours(row)}</strong>
      <div class="mut">${row.busy ? 'Занято' : row.locked ? 'Запись закрыта' : 'Изменить до ' + stamp(row.cutoff)}</div></div>
      ${action(row)}</div>`);
  }
  return Array.from(groups, ([date, items]) =>
    `<section class="booking-day"><h4>${date}</h4>${items.join('')}</section>`).join('');
}
export function bookingHtml(rows, trainer, timed = false) {
  const current = rows.find(r => r.busy);
  const free = rows.filter(r => !r.busy && !r.locked);
  const zone = esc(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const header = '<p class="mut">Время на этом устройстве · ' + zone + '</p>';
  if (trainer) return header + `<form data-window>
    <label>Начало<input type="datetime-local" name="start" required></label>
    <label>Конец<input type="datetime-local" name="end" required></label>
    <label>За сколько минут до начала закрыть запись, перенос и отмену
      <input type="number" name="notice" min="0" max="43200" required value="60"></label>
    <button type="submit" class="pri">Открыть окно</button></form>
    <h3>Предстоящие окна</h3>` + (days(rows, r => r.busy ? '' : `<button data-remove="${esc(r.id)}">Убрать окно</button>`) || '<p>Окон пока нет.</p>');
  if (!current && timed) return header + '<p>Время назначил тренер. Для переноса напишите ему в чате.</p>';
  const summary = current ? `<p>Вы записаны на ${range(current)}</p>` : '';
  if (current?.locked) return header + summary + '<p>Срок изменения истёк. Для переноса напишите тренеру в чате.</p>';
  return header + summary + (current ? `<p>Изменить до ${stamp(current.cutoff)}. Перенос и отмена без списания занятия.</p>
    <button data-cancel>Отменить запись</button>` : '') +
    '<h3>Свободное время</h3>' + (days(free, r => `<button class="pri" data-select="${esc(r.id)}">${current ? 'Перенести сюда' : 'Записаться'}</button>`) ||
      '<p>Нет подходящих окон. Напишите тренеру в чате.</p>');
}

export function waitlistHtml(windows) {
  if (!windows.length) return '';
  const group = (title, waiting) => {
    const items = windows.filter(k => k.waiting === waiting);
    if (!items.length) return '';
    return `<h3>${title}</h3>` + items.map(k => `<div class="card">${range(k)}
      <p class="mut">${k.available ? 'Окно освободилось. ' : ''}Запись до ${stamp(k.cutoff)}</p>
      <button type="button" data-wait="${esc(k.id)}" data-join="${!waiting}">${waiting ?
        'Отменить ожидание' : 'Сообщить, если освободится'}</button></div>`).join('');
  };
  return '<p class="mut">Сообщим в приложении всем ожидающим. Место получит тот, кто первым подтвердит запись.</p>' +
    group('Вы ожидаете', true) + group('Занято', false);
}

export function bookingError(error) {
  if (error instanceof RangeError || error?.code === '22023') return 'Проверьте дату, время и срок записи. Окно должно быть в будущем и не длиннее суток.';
  if (error?.code === '23P01') return 'Время пересекается с другим окном или занятием. Для занятий с ручным временем укажите длительность в карточке тренировки.';
  if (error?.code === '42501') return 'Запись недоступна. Проверьте связь с тренером или обновите страницу.';
  if (error?.code === '55000') return 'Время уже занято или условия записи изменились. Проверьте актуальное расписание.';
  return 'Не удалось подтвердить действие. Обновите расписание и проверьте запись.';
}

// Keep the dialog outside the app root so a background calendar redraw keeps the draft.
export function openBooking(sb, session, timed, changed, waitlist = false, focusSlot = '') {
  const trainer = !session;
  const dialog = document.createElement('dialog');
  dialog.className = 'card booking-dialog';
  dialog.setAttribute('aria-labelledby', 'booking-title');
  dialog.innerHTML = `<button data-close style="float:right">Закрыть</button>
    <h2 id="booking-title">${trainer ? 'Окна для записи' : 'Запись на тренировку'}</h2>
    <p role="status"></p><div data-content></div><button data-refresh>Обновить расписание</button>`;
  document.body.append(dialog);
  const content = /** @type {HTMLElement} */ (dialog.querySelector('[data-content]'));
  const status = /** @type {HTMLElement} */ (dialog.querySelector('[role=status]'));
  let rows = /** @type {any[]} */ ([]), busy = false;
  // A lost response is ambiguous. Re-read this session, never replay the write.
  let pendingSlot = '';
  const reconnect = () => {
    if (pendingSlot && dialog.open && !busy) void run(refresh);
  };
  window.addEventListener('online', reconnect);
  const leave = () => dialog.close();
  window.addEventListener('hashchange', leave, { once: true });
  dialog.onclose = () => {
    window.removeEventListener('hashchange', leave);
    window.removeEventListener('online', reconnect);
    dialog.remove();
  };
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  dialog.showModal();
  async function rpc(name, params) {
    const { data, error } = await sb.rpc(name, params);
    if (error) throw error;
    return data;
  }
  async function refresh(resetForm = false) {
    rows = await rpc('booking_windows', { p_session: session });
    if (pendingSlot) {
      const confirmed = rows.find(r => r.busy && r.id === pendingSlot);
      pendingSlot = '';
      if (confirmed && dialog.open) {
        dialog.close();
        changed('Запись подтверждена · ' + stamp(confirmed.start));
        return;
      }
    }
    const html = bookingHtml(rows, trainer, timed);
    if (!waitlist || trainer) {
      // Keep the trainer's draft when checking the schedule after a failed request.
      const draft = trainer && !resetForm && content.querySelector('form[data-window]');
      content.innerHTML = html;
      if (draft) content.querySelector('form[data-window]')?.replaceWith(draft);
      return;
    }
    try {
      const windows = await rpc('waitlist_windows', { p_session: session });
      content.innerHTML = html + waitlistHtml(windows);
      if (focusSlot) {
        const target = Array.from(content.querySelectorAll('button')).find(b => b.dataset.select === focusSlot);
        if (target) {
          target.classList.add('pri');
          target.scrollIntoView({ block: 'center' });
        } else if (windows.some(k => k.id === focusSlot && k.waiting && !k.available)) {
          content.insertAdjacentHTML('afterbegin', '<p role="status">Это время уже занято. Сообщим, если оно освободится снова.</p>');
        } else {
          content.insertAdjacentHTML('afterbegin', '<p role="status">Предложение больше недоступно.</p>');
        }
      }
    } catch {
      // Basic booking remains available during a staged deployment or rollback.
      content.innerHTML = html;
    }
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    dialog.setAttribute('aria-busy', 'true');
    content.inert = true;
    status.textContent = 'Проверяем расписание…';
    try {
      const message = await action();
      status.textContent = message || '';
    } catch (err) {
      status.textContent = bookingError(err);
      if (!trainer) {
        const previous = rows.find(r => r.busy);
        try {
          await refresh();
          if (previous && rows.some(r => r.busy && r.id === previous.id)) {
            status.textContent += ' Ваша запись сохранена · ' + range(previous);
          }
        } catch { content.textContent = ''; }
        dialog.scrollTop = 0;
      }
    } finally {
      dialog.removeAttribute('aria-busy');
      content.inert = false;
      busy = false;
    }
  }
  dialog.onsubmit = e => {
    e.preventDefault();
    const form = new FormData(/** @type {HTMLFormElement} */ (e.target));
    void run(async () => {
      await rpc('publish_window', windowParams(form.get('start'), form.get('end'), Number(form.get('notice'))));
      await refresh(true);
      return 'Окно открыто';
    });
  };
  dialog.onclick = e => {
    const button = e.target instanceof Element && e.target.closest('button');
    if (!button) return;
    const d = button.dataset;
    if ('close' in d) return dialog.close();
    if (busy) return;
    if ('refresh' in d) void run(refresh);
    if (waitlist && !trainer && d.wait) void run(async () => {
      const join = d.join === 'true';
      await rpc('set_waitlist', { p_session: session, p_slot: d.wait, p_wait: join });
      focusSlot = '';
      await refresh();
      return join ? 'Сообщим, когда время освободится.' : 'Ожидание отменено.';
    });
    if (d.remove && confirm('Убрать свободное окно?')) void run(async () => {
      await rpc('remove_window', { p_slot: d.remove });
      await refresh();
      return 'Окно убрано';
    });
    if (d.select || 'cancel' in d) {
      const prev = rows.find(r => r.busy), next = rows.find(r => r.id === d.select);
      const question = next ? (prev ? 'Было: ' + range(prev) + '. Перенести на ' : 'Записаться на ') +
        range(next) + '?\nЗанятие не спишется.' : 'Отменить запись? Тренировка останется в плане без времени. Занятие не спишется. Вы сможете выбрать новое окно.';
      if (!confirm(question)) return;
      if (next) focusSlot = next.id;
      void run(async () => {
        pendingSlot = next?.id ?? '';
        await rpc('book_window', { p_session: session, p_slot: next?.id ?? null, p_previous: prev?.id ?? null });
        pendingSlot = '';
        if (!dialog.open) return;
        dialog.close();
        changed(next ? 'Запись подтверждена · ' + stamp(next.start) : 'Запись отменена. Выберите новое время.');
      });
    }
  };
  void run(refresh);
}
