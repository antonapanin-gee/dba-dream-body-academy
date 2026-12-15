import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAuthRedirect, registrationNeeds, passwordProblem, authErrorMessage,
  completeRegistration, markRegistrationCompleted,
} from '../js/supabase/auth-redirect.js';
import { requestPasswordReset } from '../js/supabase/auth.js';
import { createFakeSupabase } from './fake-supabase.js';

const sessionHash = (type) => `#access_token=eyJ.a.b&expires_at=1799999999&expires_in=3600&refresh_token=r1&token_type=bearer&type=${type}`;

test('parseAuthRedirect recognises invite, recovery and magic-link sessions', () => {
  assert.deepEqual(parseAuthRedirect(sessionHash('invite')), { kind: 'session', type: 'invite' });
  assert.deepEqual(parseAuthRedirect(sessionHash('recovery')), { kind: 'session', type: 'recovery' });
  assert.deepEqual(parseAuthRedirect(sessionHash('magiclink')), { kind: 'session', type: 'magiclink' });
  assert.deepEqual(parseAuthRedirect(sessionHash('signup')), { kind: 'session', type: 'signup' });
  assert.deepEqual(parseAuthRedirect('#access_token=x&refresh_token=y'), { kind: 'session', type: 'unknown' });
  assert.deepEqual(parseAuthRedirect(sessionHash('something-else')), { kind: 'session', type: 'unknown' });
});

test('parseAuthRedirect reports expired or reused links as errors', () => {
  assert.deepEqual(
    parseAuthRedirect('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'),
    { kind: 'error', type: 'unknown', code: 'otp_expired', description: 'Email link is invalid or has expired' },
  );
  assert.deepEqual(parseAuthRedirect('#error=server_error'), { kind: 'error', type: 'unknown', code: 'server_error', description: '' });
  assert.deepEqual(
    parseAuthRedirect('#/home', '?error=access_denied&error_code=otp_expired&error_description=x'),
    { kind: 'error', type: 'unknown', code: 'otp_expired', description: 'x' },
  );
});

test('parseAuthRedirect leaves app routes and empty hashes alone', () => {
  for (const hash of ['', '#', '#/home', '#/trainees/abc', '#/auth/complete', null, undefined]) {
    assert.equal(parseAuthRedirect(hash), null, String(hash));
  }
  assert.equal(parseAuthRedirect('', '?invite=' + 'a'.repeat(64)), null);
});

test('registrationNeeds: invite asks for password and name, recovery for a password', () => {
  const invited = { id: 'u', invited_at: '2026-12-15T10:00:00Z', user_metadata: { account_role: 'client' } };
  assert.deepEqual(registrationNeeds({ redirectType: 'invite', user: invited }), { mode: 'invite', password: true, name: true });
  assert.deepEqual(registrationNeeds({ redirectType: 'recovery', user: invited }), { mode: 'recovery', password: true, name: false });
  // Tab closed before the password was set: any later sign-in resumes the form.
  assert.deepEqual(registrationNeeds({ redirectType: 'magiclink', user: invited }), { mode: 'invite', password: true, name: true });
  assert.deepEqual(registrationNeeds({ redirectType: null, user: invited }), { mode: 'invite', password: true, name: true });
});

test('registrationNeeds: finished or ordinary accounts have nothing to fill in', () => {
  const done = { id: 'u', invited_at: '2026-12-15T10:00:00Z', user_metadata: { registration_completed_at: '2026-12-15T10:05:00Z' } };
  const ordinary = { id: 'u', user_metadata: { account_role: 'client' } };
  const none = { mode: 'none', password: false, name: false };
  assert.deepEqual(registrationNeeds({ redirectType: 'magiclink', user: done }), none);
  assert.deepEqual(registrationNeeds({ redirectType: 'invite', user: done }), none);
  assert.deepEqual(registrationNeeds({ redirectType: 'magiclink', user: ordinary }), none);
  assert.deepEqual(registrationNeeds({ redirectType: null, user: ordinary }), none);
  assert.deepEqual(registrationNeeds({ redirectType: 'invite', user: null }), none);
  // Recovery always asks for a new password, even for finished accounts.
  assert.equal(registrationNeeds({ redirectType: 'recovery', user: done }).mode, 'recovery');
});

test('passwordProblem matches the accept-invite rule and checks the repeat', () => {
  assert.match(passwordProblem('short1'), /8 символов/);
  assert.match(passwordProblem('onlyletters'), /буквы и цифры/);
  assert.match(passwordProblem('12345678'), /буквы и цифры/);
  assert.match(passwordProblem('abcd1234', 'abcd12345'), /не совпадают/);
  assert.equal(passwordProblem('abcd1234', 'abcd1234'), '');
  assert.equal(passwordProblem('abcd1234'), '');
});

test('authErrorMessage translates common Supabase password errors', () => {
  assert.match(authErrorMessage({ code: 'same_password', message: 'x' }), /отличаться/);
  assert.match(authErrorMessage({ cause: { code: 'weak_password' }, message: 'x' }), /простой/);
  assert.match(authErrorMessage(new Error('Auth session missing!')), /Сессия/);
  assert.equal(authErrorMessage(new Error('Что-то ещё')), 'Что-то ещё');
});

/** @param {{ updateError?: any }} [opts] */
function authFake({ updateError = null } = {}) {
  const sb = createFakeSupabase({ results: { 'from:profiles': { data: { id: 'u' }, error: null } } });
  /** @type {any} */ (sb.auth).updateUser = async (args) => {
    sb.calls.push({ type: 'auth', op: 'updateUser', args });
    return updateError ? { data: { user: null }, error: updateError } : { data: { user: { id: 'u' } }, error: null };
  };
  /** @type {any} */ (sb.auth).resetPasswordForEmail = async (email, options) => {
    sb.calls.push({ type: 'auth', op: 'resetPasswordForEmail', args: [email, options] });
    return { data: {}, error: null };
  };
  return sb;
}

test('completeRegistration saves password + name, marks completion, updates the profile', async () => {
  const sb = authFake();
  const now = new Date('2026-12-15T12:00:00Z');
  await completeRegistration(sb, { password: 'abcd1234', fullName: '  Мария  ', now });
  assert.deepEqual(sb.calls[0], {
    type: 'auth', op: 'updateUser',
    args: { password: 'abcd1234', data: { registration_completed_at: '2026-12-15T12:00:00.000Z', full_name: 'Мария' } },
  });
  const profile = sb.calls.find((c) => c.table === 'profiles');
  assert.deepEqual(profile.chain.slice(0, 2), [['update', { full_name: 'Мария' }], ['eq', 'id', '00000000-0000-0000-0000-0000000000aa']]);
});

test('completeRegistration without a name (recovery) does not touch the profile', async () => {
  const sb = authFake();
  await completeRegistration(sb, { password: 'abcd1234', now: new Date('2026-12-15T12:00:00Z') });
  assert.equal(sb.calls.length, 1);
  assert.deepEqual(sb.calls[0].args, { password: 'abcd1234', data: { registration_completed_at: '2026-12-15T12:00:00.000Z' } });
});

test('completeRegistration rejects weak passwords before calling Supabase and surfaces auth errors', async () => {
  const sb = authFake();
  await assert.rejects(completeRegistration(sb, { password: 'weak' }), /8 символов/);
  assert.equal(sb.calls.length, 0);
  const failing = authFake({ updateError: { message: 'New password should be different from the old password.', code: 'same_password' } });
  await assert.rejects(completeRegistration(failing, { password: 'abcd1234' }), (err) => authErrorMessage(err).includes('отличаться'));
});

test('markRegistrationCompleted only touches unfinished invited accounts', async () => {
  const sb = authFake();
  const now = new Date('2026-12-15T12:00:00Z');
  assert.equal(await markRegistrationCompleted(sb, { invited_at: '2026-12-15T10:00:00Z', user_metadata: {} }, now), true);
  assert.deepEqual(sb.calls[0].args, { data: { registration_completed_at: '2026-12-15T12:00:00.000Z' } });
  assert.equal(await markRegistrationCompleted(sb, { user_metadata: {} }, now), false);
  assert.equal(await markRegistrationCompleted(sb, { invited_at: 'x', user_metadata: { registration_completed_at: 'y' } }, now), false);
  assert.equal(sb.calls.length, 1);
});

test('requestPasswordReset sends the recovery e-mail back to the app', async () => {
  const sb = authFake();
  await requestPasswordReset(sb, { email: ' client@example.com ', redirectTo: 'https://dba.geepix.art/' });
  assert.deepEqual(sb.calls[0], { type: 'auth', op: 'resetPasswordForEmail', args: ['client@example.com', { redirectTo: 'https://dba.geepix.art/' }] });
  await assert.rejects(requestPasswordReset(sb, { email: ' ' }), /email/);
});
