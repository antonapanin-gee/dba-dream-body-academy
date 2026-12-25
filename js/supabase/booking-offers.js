// DBA-M12. Realtime is only a wake-up signal. Read current offers under the
// signed-in user's identity, including after a missed event or tab suspension.
import { esc } from './catalogue-cards.js';

export function offerHtml(offers, now = Date.now()) {
  return offers.filter(o => Date.parse(o.cutoff) > now).map(o => {
    const time = new Date(o.start).toLocaleString('ru-RU', { dateStyle:'medium', timeStyle:'short' });
    return `<section class="card" data-booking-offer="${esc(o.id)}">
      <h2>Освободилось время</h2><p>${time} · по времени устройства</p>
      <button type="button" class="pri" data-open>Посмотреть окно</button>
      <button type="button" data-dismiss>Скрыть</button></section>`;
  }).join('');
}

export function watchBookingOffers(sb, markRead, mount, open, announce) {
  let items = /** @type {any[]} */ ([]);
  let version = 0, stopped = false;
  let timer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
  function draw() {
    if (stopped) return;
    const box = mount();
    if (!box) return;
    const html = offerHtml(items);
    if (box.innerHTML !== html) box.innerHTML = html;
    box.onclick = event => {
      const button = event.target instanceof Element && event.target.closest('button');
      if (!button) return;
      const id = button.closest('[data-booking-offer]')?.getAttribute('data-booking-offer');
      const item = items.find(o => o.id === id);
      if (!item) return;
      items = items.filter(o => o.id !== id);
      version++;
      draw();
      if (button.hasAttribute('data-open')) open(item);
      Promise.resolve(markRead(id)).catch(() => {
        if (!stopped) announce('Не удалось отметить уведомление прочитанным.');
      }).finally(() => refresh());
    };
  }
  async function refresh(eventId = '') {
    if (stopped || document.hidden) return;
    const request = ++version;
    clearTimeout(timer);
    let retry = false;
    try {
      const { data, error } = await sb.rpc('my_booking_offers');
      if (request !== version || stopped) return;
      if (error) throw error;
      items = data || [];
      if (eventId && items.some(o => o.id === eventId)) announce('Освободилось время. Откройте «Сегодня», чтобы записаться.');
    } catch {
      retry = true;
    }
    if (request !== version || stopped) return;
    items = items.filter(o => Date.parse(o.cutoff) > Date.now());
    draw();
    // Expire cards even if a delete event is missed. Avoid polling empty inboxes.
    if (items.length || retry) {
      const delay = Math.min(45000, ...items.map(o => Date.parse(o.cutoff) - Date.now()));
      timer = setTimeout(() => refresh(), Math.max(250, delay));
    }
  }
  const resume = () => { if (!document.hidden) void refresh(); };
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('online', resume);
  window.addEventListener('focus', resume);
  void refresh();
  return { draw, refresh, stop() {
    stopped = true;
    clearTimeout(timer);
    items = [];
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('online', resume);
    window.removeEventListener('focus', resume);
  } };
}
