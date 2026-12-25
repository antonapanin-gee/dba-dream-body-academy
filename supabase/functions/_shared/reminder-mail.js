// DBA-M17 workout-reminder e-mail builder (pure; unit-tested from Node).
//
// One e-mail per reminder (a day / an hour before a trainer workout). It carries the
// workout title, the trainer's name, when it starts (in the client's time zone) and a link
// to the workout — nothing from the workout's contents or the client's data.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {string} s */
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** A valid IANA zone or UTC. @param {string | null | undefined} tz */
export function safeZone(tz) {
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone: String(tz || 'UTC') });
    return String(tz || 'UTC');
  } catch {
    return 'UTC';
  }
}

/** YYYY-MM-DD of an instant in a zone. @param {Date} d @param {string} tz */
function localDay(d, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/**
 * «сегодня в 18:00», «завтра», «23 декабря в 09:30».
 * @param {{ startsAt: string | Date, hasTime: boolean, timezone?: string, now?: Date }} p
 */
export function whenLabel({ startsAt, hasTime, timezone, now = new Date() }) {
  const tz = safeZone(timezone);
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) throw new Error('startsAt must be a date');
  const dayMs = 86400000;
  const today = localDay(now, tz);
  const tomorrow = localDay(new Date(now.getTime() + dayMs), tz);
  const day = localDay(start, tz);
  const dayText = day === today ? 'сегодня' : day === tomorrow ? 'завтра'
    : new Intl.DateTimeFormat('ru-RU', { timeZone: tz, day: 'numeric', month: 'long' }).format(start);
  if (!hasTime) return dayText;
  const time = new Intl.DateTimeFormat('ru-RU', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(start);
  return `${dayText} в ${time}`;
}

/**
 * @param {{ threshold: 'day' | 'hour', startsAt: string | Date, hasTime: boolean, title: string,
 *   trainerName?: string | null, timezone?: string, sessionId: string, appUrl?: string, now?: Date }} input
 * @returns {{ subject: string, text: string, html: string }}
 */
export function buildReminderEmail({ threshold, startsAt, hasTime, title, trainerName, timezone, sessionId, appUrl = 'https://app.fitoplatform.com', now }) {
  if (threshold !== 'day' && threshold !== 'hour') throw new Error('threshold must be day or hour');
  if (!UUID_RE.test(sessionId)) throw new Error('sessionId must be a uuid');
  const when = whenLabel({ startsAt, hasTime, timezone, now });
  const name = String(title || 'Тренировка').slice(0, 120);
  const trainer = trainerName ? String(trainerName).slice(0, 120) : '';
  const link = `${String(appUrl).replace(/\/+$/, '')}/#/client/sessions/${sessionId}`;
  const lead = threshold === 'hour' ? 'Через час тренировка' : 'Напоминаем: тренировка';
  const subject = threshold === 'hour' ? `DBA: через час тренировка «${name}»` : `DBA: тренировка ${when} — «${name}»`;
  const text = [
    `${lead} «${name}» — ${when}.`,
    trainer ? `Тренер: ${trainer}.` : '',
    '',
    `Открыть тренировку: ${link}`,
    '',
    'Напоминания о тренировках настраивает ваш тренер — напишите ему в DBA, если они не нужны.',
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');
  const html = [
    `<p>${esc(lead)} <strong>«${esc(name)}»</strong> — ${esc(when)}.</p>`,
    trainer ? `<p>Тренер: ${esc(trainer)}.</p>` : '',
    `<p><a href="${esc(link)}">Открыть тренировку</a></p>`,
    '<p style="color:#666;font-size:13px">Напоминания о тренировках настраивает ваш тренер — ' +
      'напишите ему в DBA, если они не нужны.</p>',
  ].filter(Boolean).join('\n');
  return { subject, text, html };
}
