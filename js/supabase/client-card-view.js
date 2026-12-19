// @ts-check
// DBA-M04 client card (bug fix 2026-12-17): pure HTML renderers (no I/O) for
// the signed-in client's own card header, its empty state and the trainer's
// public card. All values are HTML-escaped. The header is the client's name —
// NOT «Клиент · <имя>» — with «Тренер: <имя>» linking to #/trainers/<id> and
// the «Написать тренеру» action (opens the direct dialog, DBA-M09/M10).
import { esc } from './catalogue-cards.js';
import { avatarHtml } from './avatar.js';

/** Labels of the public trainer-card fields, in display order. */
export const TRAINER_DETAIL_LABELS = Object.freeze([
  ['info', 'Специализация'],
  ['work', 'Где работает'],
  ['credentials', 'Регалии'],
  ['social', 'Соцсети'],
  ['contact', 'Контакт'],
]);

/** @param {unknown} name @param {string} fallback */
export function displayName(name, fallback) {
  const s = String(name ?? '').trim();
  return s || fallback;
}

/** @param {unknown} url */
export function safePhotoUrl(url) {
  const s = String(url ?? '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

/**
 * «Написать тренеру» button. The trainer id travels in a data attribute, so no
 * value is ever interpolated into inline JavaScript.
 * @param {string} trainerId
 */
export function writeToTrainerButton(trainerId) {
  return `<button type="button" class="pri" data-trainer-id="${esc(trainerId)}" onclick="openChatWith(this.dataset.trainerId)">Написать тренеру</button>`;
}

/**
 * Header of the client's own card.
 * @param {{ name?: string, avatarUrl?: string | null, trainer?: { id: string, name?: string, avatarUrl?: string } | null }} p
 */
export function clientHeaderHtml({ name, avatarUrl = '', trainer }) {
  // правка 6: the client's avatar next to their name, the trainer's next to «Тренер: …».
  const title = `<h1 class="client-head-name">${avatarHtml({ name: displayName(name, ''), url: avatarUrl, size: 56, cls: 'client-head-avatar' })}<span>${esc(displayName(name, 'Моя карточка'))}</span></h1>`;
  if (!trainer?.id) {
    return `<header class="client-head">${title}<p class="client-head-trainer mut">Тренер пока не назначен</p></header>`;
  }
  return `<header class="client-head">${title}
 <p class="client-head-trainer">Тренер: ${avatarHtml({ name: trainer.name, url: trainer.avatarUrl, size: 28 })}<a href="#/trainers/${encodeURIComponent(trainer.id)}">${esc(displayName(trainer.name, 'ваш тренер'))}</a></p>
 <div class="client-head-actions">${writeToTrainerButton(trainer.id)}</div></header>`;
}

/**
 * The card while the trainer has assigned nothing: no package, workouts or progress.
 * @param {{ hasTrainer?: boolean }} [opts]
 */
export function clientEmptyHtml({ hasTrainer = true } = {}) {
  return `<div class="card client-empty"><h2>Пока пусто</h2>
 <p>${hasTrainer ? 'Тренер пока ничего не назначил' : 'Тренировки появятся, когда у вас будет тренер'}: тренировки, пакет и план питания появятся здесь.</p>
 <p class="mut">Прогресс начнёт считаться после первой выполненной тренировки.</p></div>`;
}

/**
 * A trainer's public card (#/trainers/<id>).
 * @param {{ id: string, name?: string, avatarUrl?: string, bio?: string, phone?: string, details?: Record<string, string> } | null} card
 * @param {{ canMessage?: boolean, backHref?: string, backLabel?: string }} [opts]
 */
export function trainerCardHtml(card, { canMessage = false, backHref = '#/client', backLabel = '← Моя карточка' } = {}) {
  if (!card) return '<h1>Тренер не найден</h1><div class="card"><p class="mut">Такого тренера нет или профиль недоступен.</p></div>';
  const name = displayName(card.name, 'Тренер');
  const photo = safePhotoUrl(card.avatarUrl);
  const details = card.details || {};
  const rows = TRAINER_DETAIL_LABELS
    .filter(([key]) => String(details[key] ?? '').trim())
    .map(([key, label]) => `<dt>${esc(label)}</dt><dd>${esc(details[key])}</dd>`);
  if (String(card.phone ?? '').trim()) rows.push(`<dt>Телефон</dt><dd>${esc(card.phone)}</dd>`);
  const bio = String(card.bio ?? '').trim();
  const empty = !rows.length && !bio && !photo;
  return `<h1>${esc(name)}</h1><div class="card trainer-card">
 ${photo ? `<img class="trainer-card-photo" src="${esc(photo)}" alt="Фото тренера ${esc(name)}">` : avatarHtml({ name, size: 96, cls: 'trainer-card-initials' })}
 ${bio ? `<p>${esc(bio)}</p>` : ''}
 ${rows.length ? `<dl class="trainer-card-list">${rows.join('')}</dl>` : ''}
 ${empty ? '<p class="mut">Тренер пока не заполнил профиль.</p>' : ''}
 ${canMessage ? `<div class="client-head-actions">${writeToTrainerButton(card.id)}</div>` : ''}
 <p><a class="trainer-card-back" href="${esc(backHref)}">${esc(backLabel)}</a></p></div>`;
}
