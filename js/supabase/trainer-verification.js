// @ts-check
// Раунд 3, этап 1 (security review 2026-12-20), DBA-M01/M04: trainer verification and the
// safer invitation acceptance (migration 20261220090000).
//   * A trainer who signs up is NOT verified: he cannot invite clients and is not in the
//     trainer directory until a platform admin approves him (#/admin/trainers).
//   * A v2 invitation link opened without a session sends a confirmation e-mail to the
//     invited address (accept-invite answers { status: 'check_email' }).
// Service functions take the supabase client first; the rest are pure (browser.js PURE).
import { unwrap } from './client.js';

/** @param {string} s */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Is the signed-in user a platform admin? false on any error (e.g. before the migration).
 * @param {any} sb
 */
export async function amIPlatformAdmin(sb) {
  const { data, error } = await sb.rpc('is_platform_admin');
  return !error && data === true;
}

/**
 * Trainers for the admin page: pending first, then verified (newest first).
 * @param {any} sb
 * @returns {Promise<Array<{ trainer_id: string, full_name: string, email: string, created_at: string, verified_at: string | null }>>}
 */
export async function listTrainerVerifications(sb) {
  return unwrap(await sb.rpc('list_trainer_verifications')) || [];
}

/**
 * Approve (true) or withdraw (false). Returns the new verified_at (null when withdrawn).
 * @param {any} sb @param {string} trainerId @param {boolean} verified
 */
export async function setTrainerVerified(sb, trainerId, verified) {
  return unwrap(await sb.rpc('set_trainer_verified', { p_trainer_id: trainerId, p_verified: Boolean(verified) }));
}

/**
 * Is this profile a trainer who may invite? Non-trainers: true (not concerned). A profile
 * without the column (before the migration) counts as verified — the old rule.
 * @param {Record<string, any> | null | undefined} profile
 */
export function trainerVerifiedFromProfile(profile) {
  if (!profile || profile.account_role !== 'trainer') return true;
  if (!Object.prototype.hasOwnProperty.call(profile, 'trainer_verified_at')) return true;
  return Boolean(profile.trainer_verified_at);
}

/** The card an unverified trainer sees instead of «Пригласить клиента». */
export function pendingTrainerNoticeHtml() {
  return `<div class="card verify-pending" data-trainer-pending>
 <h2>Аккаунт тренера на проверке</h2>
 <p>Пока проверка не завершена, приглашать клиентов нельзя и вас не видно в каталоге тренеров.
 Всё остальное уже работает: профиль, свои упражнения, тренировки и пакеты.</p>
 <p class="mut">Обычно проверка занимает до одного рабочего дня. Если клиент уже прислал вам свой запрос — его можно принять.</p>
</div>`;
}

/** @param {string | null | undefined} iso */
function dayText(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * The admin page «Проверка тренеров».
 * @param {{ status: 'idle' | 'loading' | 'ready' | 'error', rows: Array<{ trainer_id: string, full_name: string, email: string, created_at: string, verified_at: string | null }>, busyId?: string, error?: string, clubs?: boolean }} state
 */
export function verificationPageHtml(state) {
  const head = `<h1>Проверка тренеров</h1>${adminTabsHtml('trainers', !!state.clubs)}<p class="mut">Тренер может приглашать клиентов и виден в каталоге только после подтверждения.</p>`;
  if (state.status === 'error') return `${head}<div class="card"><p class="auth-error" role="alert">${esc(state.error || 'Не удалось загрузить список')}</p></div>`;
  if (state.status !== 'ready') return `${head}<div class="card"><p class="mut">Загрузка…</p></div>`;
  const pending = state.rows.filter((r) => !r.verified_at);
  const verified = state.rows.filter((r) => r.verified_at);
  const row = (/** @type {typeof state.rows[number]} */ r) => {
    const busy = state.busyId === r.trainer_id;
    const action = r.verified_at
      ? `<button type="button" data-verify-trainer="${esc(r.trainer_id)}" data-verify-value="false" ${busy ? 'disabled' : ''}>${busy ? 'Сохраняем…' : 'Отозвать'}</button>`
      : `<button type="button" class="pri" data-verify-trainer="${esc(r.trainer_id)}" data-verify-value="true" ${busy ? 'disabled' : ''}>${busy ? 'Сохраняем…' : 'Подтвердить'}</button>`;
    return `<li class="verify-row" data-verify-row="${esc(r.trainer_id)}">
  <div><b>${esc(r.full_name || 'Без имени')}</b> <span class="mut">${esc(r.email)}</span></div>
  <div class="mut">${r.verified_at ? `Подтверждён ${esc(dayText(r.verified_at))}` : `Зарегистрирован ${esc(dayText(r.created_at))}`}</div>
  ${action}</li>`;
  };
  return `${head}
<div class="card"><h2>Ждут проверки <span class="tag" data-verify-pending-count>${pending.length}</span></h2>
 ${pending.length ? `<ul class="verify-list">${pending.map(row).join('')}</ul>` : '<p class="mut">Новых тренеров нет.</p>'}</div>
<div class="card"><h2>Подтверждённые <span class="tag">${verified.length}</span></h2>
 ${verified.length ? `<ul class="verify-list">${verified.map(row).join('')}</ul>` : '<p class="mut">Пока никого.</p>'}</div>`;
}

// ------------------------------------------------------------------ DBA-M19-1: clubs

/**
 * @typedef {{ club_id: string, name: string, city: string | null, owner_id: string | null, owner_name: string | null,
 *   owner_email: string | null, created_at: string, verified_at: string | null, is_active: boolean }} ClubVerification
 */

/** Clubs for the admin page: pending first (migration 20261221100000). @param {any} sb @returns {Promise<ClubVerification[]>} */
export async function listClubVerifications(sb) {
  return unwrap(await sb.rpc('list_club_verifications')) || [];
}

/** Approve (true) or withdraw (false) a club. @param {any} sb @param {string} clubId @param {boolean} verified */
export async function setClubVerified(sb, clubId, verified) {
  return unwrap(await sb.rpc('set_club_verified', { p_club_id: clubId, p_verified: Boolean(verified) }));
}

/** The switch between the two admin pages. @param {'trainers' | 'clubs'} active @param {boolean} clubs */
export function adminTabsHtml(active, clubs) {
  if (!clubs) return '';
  const tab = (/** @type {string} */ key, /** @type {string} */ label) => `<a class="btnlink${active === key ? '' : ' btnlink--ghost'}" href="#/admin/${key}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<nav class="row admin-tabs" aria-label="Проверка">${tab('trainers', 'Тренеры')}${tab('clubs', 'Клубы')}</nav>`;
}

/**
 * The admin page «Проверка клубов».
 * @param {{ status: 'idle' | 'loading' | 'ready' | 'error', rows: ClubVerification[], busyId?: string, error?: string }} state
 */
export function clubVerificationPageHtml(state) {
  const head = `<h1>Проверка клубов</h1>${adminTabsHtml('clubs', true)}<p class="mut">Клуб виден в каталоге и может приглашать тренеров и клиентов только после подтверждения.</p>`;
  if (state.status === 'error') return `${head}<div class="card"><p class="auth-error" role="alert">${esc(state.error || 'Не удалось загрузить список')}</p></div>`;
  if (state.status !== 'ready') return `${head}<div class="card"><p class="mut">Загрузка…</p></div>`;
  const pending = state.rows.filter((r) => !r.verified_at);
  const verified = state.rows.filter((r) => r.verified_at);
  const row = (/** @type {ClubVerification} */ r) => {
    const busy = state.busyId === r.club_id;
    const action = r.verified_at
      ? `<button type="button" data-verify-club="${esc(r.club_id)}" data-verify-value="false" ${busy ? 'disabled' : ''}>${busy ? 'Сохраняем…' : 'Отозвать'}</button>`
      : `<button type="button" class="pri" data-verify-club="${esc(r.club_id)}" data-verify-value="true" ${busy ? 'disabled' : ''}>${busy ? 'Сохраняем…' : 'Подтвердить'}</button>`;
    return `<li class="verify-row" data-verify-club-row="${esc(r.club_id)}">
  <div><b>${esc(r.name)}</b>${r.city ? ` <span class="mut">· ${esc(r.city)}</span>` : ''}${r.is_active ? '' : ' <span class="tag">закрыт</span>'}</div>
  <div class="mut">Владелец: ${esc(r.owner_name || 'без имени')}${r.owner_email ? ` · ${esc(r.owner_email)}` : ''}</div>
  <div class="mut">${r.verified_at ? `Подтверждён ${esc(dayText(r.verified_at))}` : `Создан ${esc(dayText(r.created_at))}`}</div>
  ${action}</li>`;
  };
  return `${head}
<div class="card"><h2>Ждут проверки <span class="tag" data-verify-club-pending-count>${pending.length}</span></h2>
 ${pending.length ? `<ul class="verify-list">${pending.map(row).join('')}</ul>` : '<p class="mut">Новых клубов нет.</p>'}</div>
<div class="card"><h2>Подтверждённые <span class="tag">${verified.length}</span></h2>
 ${verified.length ? `<ul class="verify-list">${verified.map(row).join('')}</ul>` : '<p class="mut">Пока никого.</p>'}</div>`;
}

/**
 * What a client sees after opening a v2 invitation link without a session.
 * @param {{ status?: string, email_sent?: boolean, throttled?: boolean }} result
 * @param {string} email
 */
export function checkEmailHtml(result, email) {
  const to = email ? ` <b>${esc(email)}</b>` : '';
  if (result.throttled) {
    return `<div data-invite-check-email="throttled"><h2>Письмо уже отправлено</h2>
 <p>Мы недавно отправили письмо на${to}. Проверьте входящие и папку «Спам». Новое письмо можно запросить через 5 минут.</p></div>`;
  }
  if (result.email_sent === false) {
    return `<div data-invite-check-email="failed"><h2>Письмо не отправилось</h2>
 <p>Не удалось отправить письмо на${to}. Попробуйте через 5 минут или попросите тренера отправить приглашение ещё раз.</p></div>`;
  }
  return `<div data-invite-check-email="sent"><h2>Проверьте почту</h2>
 <p>Мы отправили письмо на${to}. Откройте ссылку из письма — она подтвердит, что это ваш e-mail. Затем вы зададите пароль, и приглашение будет принято.</p>
 <p class="mut">Так приглашением не сможет воспользоваться посторонний, даже если ссылка попала к нему.</p></div>`;
}
