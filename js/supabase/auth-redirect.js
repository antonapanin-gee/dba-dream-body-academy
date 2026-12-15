// @ts-check
// DBA-M01: landing from Supabase Auth e-mail links (invite, password recovery,
// magic link). supabase-js consumes the `#access_token=…` fragment itself
// (detectSessionInUrl); these helpers recognise the fragment before it is
// cleared, decide what the user still has to do («Завершение регистрации» /
// «Новый пароль») and save the result.
import { unwrap } from './client.js';
import { updateMyProfile } from './auth.js';

/** Link types GoTrue puts into `type=` of the redirect fragment. */
export const AUTH_LINK_TYPES = /** @type {const} */ (['invite', 'recovery', 'magiclink', 'signup', 'email_change']);

/**
 * @typedef {{ kind: 'session', type: string }
 *   | { kind: 'error', type: string, code: string, description: string }} AuthRedirect
 */

/**
 * Recognise a Supabase Auth redirect in the URL fragment (and, for errors, the
 * query string). Returns null for app routes such as `#/home` or an empty hash.
 * @param {string | null | undefined} hash  location.hash
 * @param {string | null | undefined} [search]  location.search
 * @returns {AuthRedirect | null}
 */
export function parseAuthRedirect(hash, search = '') {
  const raw = String(hash ?? '').replace(/^#/, '');
  const fragment = raw && !raw.startsWith('/') ? new URLSearchParams(raw) : null;
  const query = new URLSearchParams(String(search ?? '').replace(/^\?/, ''));
  const hasError = (/** @type {URLSearchParams | null} */ p) => Boolean(p && (p.get('error') || p.get('error_code') || p.get('error_description')));
  const errorParams = hasError(fragment) ? fragment : hasError(query) ? query : null;
  const linkType = (/** @type {URLSearchParams | null} */ p) => {
    const t = p?.get('type') || '';
    return /** @type {readonly string[]} */ (AUTH_LINK_TYPES).includes(t) ? t : 'unknown';
  };
  if (errorParams) {
    return {
      kind: 'error',
      type: linkType(errorParams),
      code: errorParams.get('error_code') || errorParams.get('error') || 'unknown',
      description: errorParams.get('error_description') || '',
    };
  }
  if (fragment?.get('access_token')) return { kind: 'session', type: linkType(fragment) };
  return null;
}

/**
 * What the signed-in user still has to do after landing from an e-mail link.
 * - invite: set a password and a name (role is fixed by the invitation);
 * - recovery: set a new password;
 * - an invited account that never finished registration (tab closed before
 *   the password was set) is sent back to the invite form on any sign-in;
 * - everything else: nothing to fill in.
 * @param {{ redirectType?: string | null, user?: any }} p
 * @returns {{ mode: 'invite' | 'recovery' | 'none', password: boolean, name: boolean }}
 */
export function registrationNeeds({ redirectType = null, user = null } = {}) {
  if (!user) return { mode: 'none', password: false, name: false };
  const completed = Boolean(user.user_metadata?.registration_completed_at);
  if (redirectType === 'recovery') return { mode: 'recovery', password: true, name: false };
  if ((redirectType === 'invite' || Boolean(user.invited_at)) && !completed) {
    return { mode: 'invite', password: true, name: true };
  }
  return { mode: 'none', password: false, name: false };
}

/**
 * Same rule as the accept-invite Edge Function: at least 8 characters with
 * letters and digits; both entries must match. Returns a Russian message or ''.
 * @param {string} password
 * @param {string} [confirm]
 */
export function passwordProblem(password, confirm = password) {
  const pw = String(password ?? '');
  if (pw.length < 8) return 'Пароль должен содержать не менее 8 символов';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Пароль должен содержать латинские буквы и цифры';
  if (pw !== String(confirm ?? '')) return 'Пароли не совпадают';
  return '';
}

/**
 * Russian text for Supabase Auth errors raised while saving a password.
 * @param {any} err
 */
export function authErrorMessage(err) {
  const code = err?.cause?.code || err?.code || '';
  const message = String(err?.message || err || '');
  if (code === 'same_password' || /different from the old password/i.test(message)) return 'Новый пароль должен отличаться от прежнего';
  if (code === 'weak_password' || /weak|password should/i.test(message)) return 'Пароль слишком простой: используйте не менее 8 символов, буквы и цифры';
  if (code === 'session_not_found' || code === 'session_expired' || /session/i.test(message)) {
    return 'Сессия по ссылке истекла. Откройте ссылку из письма ещё раз или запросите новую.';
  }
  return message || 'Не удалось сохранить пароль';
}

/**
 * Save the password (and name) of the user who came from an invite or
 * recovery link, and mark the registration as completed in user metadata.
 * @param {any} sb
 * @param {{ password: string, fullName?: string, now?: Date }} p
 */
export async function completeRegistration(sb, { password, fullName = '', now = new Date() }) {
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  const name = String(fullName ?? '').trim().slice(0, 120);
  /** @type {Record<string, string>} */
  const data = { registration_completed_at: now.toISOString() };
  if (name) data.full_name = name;
  const result = unwrap(await sb.auth.updateUser({ password, data }));
  if (name) await updateMyProfile(sb, { full_name: name });
  return result;
}

/**
 * An invited user who signs in with a password has evidently set one; record
 * that so the app stops offering the «Завершение регистрации» form.
 * @param {any} sb
 * @param {any} user
 * @param {Date} [now]
 * @returns {Promise<boolean>} whether the metadata was updated
 */
export async function markRegistrationCompleted(sb, user, now = new Date()) {
  if (!user?.invited_at || user.user_metadata?.registration_completed_at) return false;
  unwrap(await sb.auth.updateUser({ data: { registration_completed_at: now.toISOString() } }));
  return true;
}
