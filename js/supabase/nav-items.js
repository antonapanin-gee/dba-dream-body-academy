// @ts-check
// DBA-M15 (правка 2, 2026-12-18): the drawer destinations by account role.
// index.html builds its drawer inline (nav(), classic script); account.html
// builds it from this list. tests/nav-items.test.js keeps both equal, so a
// client never sees the trainer items «Мои подопечные» / «Мои пакеты».

/** @typedef {{ href: string, label: string }} NavItem */

/** @type {Record<string, NavItem[]>} */
const BY_ROLE = {
  trainer: [
    { href: '#/trainer', label: 'Мой профиль' },
    { href: '#/trainees', label: 'Мои подопечные' },
    { href: '#/workouts', label: 'Мои тренировки' },
    { href: '#/packages', label: 'Мои пакеты' },
    { href: '#/favorites', label: 'Избранные упражнения' },
  ],
  client: [
    { href: '#/client', label: 'Мои тренировки' },
    { href: '#/intake', label: 'Моя анкета' },
  ],
  club: [{ href: '#/club', label: 'Мой клуб' }],
};

import { featureOn } from './features.js';

/** DBA-M07 правка 4: «КБЖУ» is in the label only while the food catalogue is on. @param {boolean} foods */
export const catalogueLabel = (foods) => (foods ? 'Каталоги упражнений и КБЖУ' : 'Каталог упражнений');

/**
 * App destinations (hash routes of index.html) for a role; '' / unknown = signed out.
 * «Аккаунт» and «Выйти» are added by each page itself.
 * @param {string | null | undefined} role
 * @param {{ foodCatalogue?: boolean, progressPhotos?: boolean, reviewQueue?: boolean, trainerCalendar?: boolean }} [opts] defaults to the js/features.js flags
 * @returns {NavItem[]}
 */
export function navDestinations(role, { foodCatalogue = featureOn('foodCatalogue'), progressPhotos = featureOn('progressPhotos'), reviewQueue = featureOn('reviewQueue'), trainerCalendar = featureOn('trainerCalendar') } = {}) {
  const r = role || '';
  /** @type {NavItem[]} */
  const items = [{ href: '#/home', label: 'О приложении' }, { href: '#/clubs', label: 'Каталог клубов' }];
  items.push(...(BY_ROLE[r] || []));
  // Раунд 4, этап 2 (DBA-M20): «Ждут разбора» right after «Мои подопечные», behind the reviewQueue flag.
  if (r === 'trainer' && reviewQueue) items.splice(items.findIndex((i) => i.href === '#/trainees') + 1, 0, { href: '#/review', label: 'Ждут разбора' });
  // Раунд 4, этап 2 (п. 7, DBA-M11): «Календарь» right before «Мои тренировки», behind the trainerCalendar flag.
  if (r === 'trainer' && trainerCalendar) items.splice(items.findIndex((i) => i.href === '#/workouts'), 0, { href: '#/calendar', label: 'Календарь' });
  // Раунд 2, правка 7: «Мои фотографии» (progress photos) behind the progressPhotos flag.
  if (r === 'client' && progressPhotos) items.push({ href: '#/photos', label: 'Мои фотографии' });
  if (BY_ROLE[r]) items.push({ href: '#/chat', label: 'Сообщения' });
  items.push({ href: '#/catalogue', label: catalogueLabel(foodCatalogue) });
  return items.map((i) => ({ ...i }));
}

/** @param {string} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The drawer links of a page next to index.html (account.html): app routes
 * get the './' prefix, «Аккаунт» closes the list.
 * @param {string | null | undefined} role @param {{ accountHref?: string }} [opts]
 */
export function navLinksHtml(role, { accountHref = 'account.html' } = {}) {
  return navDestinations(role).map((i) => `<a href="./${esc(i.href)}">${esc(i.label)}</a>`).join('')
    + `<a href="${esc(accountHref)}" aria-current="page">Аккаунт</a>`;
}
