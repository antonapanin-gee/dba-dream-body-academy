// @ts-check
// DBA-M01 / DBA-M02: Supabase Auth + profile/onboarding helpers.
import { unwrap } from './client.js';

export const ACCOUNT_ROLES = /** @type {const} */ (['trainer', 'client', 'club']);

/**
 * Sign up with email + password. The account role and name travel in user
 * metadata; the database trigger private.handle_new_user() creates the profile.
 * @param {any} sb
 * @param {{ email: string, password: string, fullName?: string, accountRole: 'trainer'|'client'|'club', locale?: string, redirectTo?: string }} p
 */
export async function signUp(sb, { email, password, fullName = '', accountRole, locale = 'ru', redirectTo }) {
  if (!ACCOUNT_ROLES.includes(accountRole)) throw new Error(`Unknown account role: ${accountRole}`);
  if (!email || !password) throw new Error('email and password are required');
  return unwrap(await sb.auth.signUp({
    email,
    password,
    options: {
      data: { account_role: accountRole, full_name: fullName, locale },
      ...(redirectTo ? { emailRedirectTo: redirectTo } : {}),
    },
  }));
}

/** @param {any} sb @param {{ email: string, password: string }} p */
export async function signIn(sb, { email, password }) {
  return unwrap(await sb.auth.signInWithPassword({ email, password }));
}

/** Passwordless e-mail link. @param {any} sb @param {{ email: string, redirectTo?: string }} p */
export async function signInWithMagicLink(sb, { email, redirectTo }) {
  return unwrap(await sb.auth.signInWithOtp({ email, options: redirectTo ? { emailRedirectTo: redirectTo } : {} }));
}

/**
 * Send a password-recovery e-mail. The link lands on the app, which opens the
 * «Новый пароль» screen (#/auth/complete).
 * @param {any} sb
 * @param {{ email: string, redirectTo?: string }} p
 */
export async function requestPasswordReset(sb, { email, redirectTo }) {
  const address = String(email ?? '').trim();
  if (!address) throw new Error('email is required');
  return unwrap(await sb.auth.resetPasswordForEmail(address, redirectTo ? { redirectTo } : {}));
}

/** @param {any} sb */
export async function signOut(sb) {
  const { error } = await sb.auth.signOut();
  if (error) throw error;
}

/** @param {any} sb */
export async function getSession(sb) {
  return unwrap(await sb.auth.getSession()).session;
}

/** @param {any} sb @param {(event: string, session: any) => void} cb */
export function onAuthChange(sb, cb) {
  const { data } = sb.auth.onAuthStateChange(cb);
  return () => data.subscription.unsubscribe();
}

/** Current user's profile row. @param {any} sb */
export async function getMyProfile(sb) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  return unwrap(await sb.from('profiles').select('*').eq('id', user.id).single());
}

/**
 * Update editable profile fields (role only before onboarding completes).
 * @param {any} sb
 * @param {{ full_name?: string, avatar_url?: string, bio?: string, phone?: string, locale?: string, timezone?: string, account_role?: string }} patch
 */
export async function updateMyProfile(sb, patch) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Not signed in');
  return unwrap(await sb.from('profiles').update(patch).eq('id', user.id).select().single());
}

/** @param {any} sb */
export async function completeOnboarding(sb) {
  return updateMyProfile(sb, /** @type {any} */ ({ onboarding_completed_at: new Date().toISOString() }));
}

/**
 * Save the client questionnaire (DBA-M02).
 * @param {any} sb
 * @param {Record<string, unknown>} intake
 */
export async function saveClientIntake(sb, intake) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Not signed in');
  return unwrap(await sb.from('client_intakes').upsert({ ...intake, client_id: user.id }).select().single());
}
