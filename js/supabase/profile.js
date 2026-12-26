// @ts-check
// DBA-M01/M02 (правка 1, 2026-12-18): the «Профиль» screen (account.html) edits
// the name, changes the e-mail (Supabase sends a confirmation link to the NEW
// address only — mailer_secure_email_change_enabled is off on the project) and
// changes the password after checking the current one. Every function validates
// before any network call and throws an Error with a Russian message.
import { unwrap } from './client.js';
import { passwordProblem, authErrorMessage } from './auth-redirect.js';

export const NAME_MAX = 120;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** @param {unknown} v */
export function cleanName(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

/** Russian message for a bad name, or ''. @param {string} name */
export function nameProblem(name) {
  const n = cleanName(name);
  if (!n) return 'Введите имя';
  if (n.length > NAME_MAX) return `Имя не длиннее ${NAME_MAX} символов`;
  return '';
}

/** @param {unknown} v */
export function normalizeEmail(v) {
  return String(v ?? '').trim().toLowerCase();
}

/**
 * Russian message for a bad new e-mail, or ''.
 * @param {string} email @param {string} [current]
 */
export function emailProblem(email, current = '') {
  const e = normalizeEmail(email);
  if (!e) return 'Введите новый e-mail';
  if (!EMAIL_RE.test(e) || e.length > 254) return 'Проверьте e-mail: похоже, в адресе ошибка';
  if (current && e === normalizeEmail(current)) return 'Это ваш текущий e-mail — укажите новый адрес';
  return '';
}

/**
 * Russian text for Supabase Auth errors of the profile forms.
 * @param {any} err
 */
export function profileErrorMessage(err) {
  const code = err?.cause?.code || err?.code || '';
  const message = String(err?.message || err || '');
  if (code === 'email_exists' || /already (been )?registered|already exists/i.test(message)) return 'Этот e-mail уже занят другим аккаунтом';
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || /rate limit|security purposes/i.test(message)) {
    return 'Слишком много запросов. Подождите пару минут и попробуйте снова.';
  }
  // Supabase's built-in mailer (no custom SMTP yet) only sends to the project team's addresses.
  if (code === 'email_address_not_authorized' || /not authorized/i.test(message)) {
    return 'Письмо на этот адрес сейчас отправить нельзя: почта Fito ещё не настроена. Попробуйте позже.';
  }
  if (code === 'email_address_invalid' || /invalid.*email|email.*invalid/i.test(message)) return 'Проверьте e-mail: похоже, в адресе ошибка';
  return authErrorMessage(err);
}

/**
 * Save the display name: the profile row (what trainers and clients see) and
 * the auth metadata (e-mails, the header) stay equal.
 * @param {any} sb @param {string} name
 * @returns {Promise<string>} the saved name
 */
export async function updateMyName(sb, name) {
  const problem = nameProblem(name);
  if (problem) throw new Error(problem);
  const full = cleanName(name);
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Войдите в аккаунт');
  unwrap(await sb.from('profiles').update({ full_name: full }).eq('id', user.id).select('id, full_name').single());
  const { error } = await sb.auth.updateUser({ data: { full_name: full } });
  if (error) throw new Error(profileErrorMessage(error));
  return full;
}

/**
 * Ask Supabase to change the e-mail. The address changes only after the user
 * opens the link sent to the new address; until then the old one signs in.
 * @param {any} sb
 * @param {{ email: string, currentEmail?: string, redirectTo?: string }} p
 * @returns {Promise<string>} the normalised new address
 */
export async function requestEmailChange(sb, { email, currentEmail = '', redirectTo }) {
  const problem = emailProblem(email, currentEmail);
  if (problem) throw new Error(problem);
  const next = normalizeEmail(email);
  const { error } = await sb.auth.updateUser({ email: next }, redirectTo ? { emailRedirectTo: redirectTo } : undefined);
  if (error) throw new Error(profileErrorMessage(error));
  return next;
}

/**
 * Change the password: the current one is checked by signing in with it
 * (same account — the session stays), then the new one is saved.
 * @param {any} sb
 * @param {{ email: string, current: string, next: string, confirm: string }} p
 */
export async function changePassword(sb, { email, current, next, confirm }) {
  if (!String(current ?? '')) throw new Error('Введите текущий пароль');
  const problem = passwordProblem(next, confirm);
  if (problem) throw new Error(problem);
  if (next === current) throw new Error('Новый пароль должен отличаться от прежнего');
  if (!email) throw new Error('Войдите в аккаунт');
  const check = await sb.auth.signInWithPassword({ email, password: current });
  if (check?.error) {
    const code = check.error.code || '';
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(String(check.error.message || ''))) {
      throw new Error('Текущий пароль неверный');
    }
    throw new Error(profileErrorMessage(check.error));
  }
  const { error } = await sb.auth.updateUser({ password: next });
  if (error) throw new Error(profileErrorMessage(error));
  return true;
}

/**
 * What the e-mail block shows: the current address and, while a change waits
 * for the link, the new one.
 * @param {any} user
 */
export function emailState(user) {
  return { email: user?.email || '', pending: user?.new_email && user.new_email !== user.email ? user.new_email : '' };
}
