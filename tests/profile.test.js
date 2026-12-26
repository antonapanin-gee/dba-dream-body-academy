// DBA-M01/M02 (правка 1): editable profile — name, e-mail change, password change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import {
  changePassword, cleanName, emailProblem, emailState, nameProblem, profileErrorMessage, requestEmailChange, updateMyName,
} from '../js/supabase/profile.js';

const auth = (sb, op) => sb.calls.filter((c) => c.type === 'auth' && c.op === op);

test('name: trimmed, required, at most 120 characters', () => {
  assert.equal(cleanName('  Анна   Петрова '), 'Анна Петрова');
  assert.equal(nameProblem('   '), 'Введите имя');
  assert.match(nameProblem('я'.repeat(121)), /не длиннее 120/);
  assert.equal(nameProblem('Анна'), '');
});

test('updateMyName writes the profile row and the auth metadata', async () => {
  const sb = createFakeSupabase({ results: { 'from:profiles': { data: { id: 'u', full_name: 'Анна' }, error: null } } });
  assert.equal(await updateMyName(sb, '  Анна  '), 'Анна');
  const upd = sb.calls.find((c) => c.type === 'from' && c.table === 'profiles');
  assert.deepEqual(upd.chain[0], ['update', { full_name: 'Анна' }]);
  assert.deepEqual(auth(sb, 'updateUser')[0].args, { data: { full_name: 'Анна' } });
});

test('updateMyName refuses an empty name before any request', async () => {
  const sb = createFakeSupabase();
  await assert.rejects(updateMyName(sb, ' '), /Введите имя/);
  assert.equal(sb.calls.length, 0);
});

test('emailProblem: format, same address, empty', () => {
  assert.equal(emailProblem(''), 'Введите новый e-mail');
  assert.match(emailProblem('anna@'), /ошибка/);
  assert.match(emailProblem('Anna@Example.com ', 'anna@example.com'), /текущий/);
  assert.equal(emailProblem('new@example.com', 'anna@example.com'), '');
});

test('requestEmailChange sends the lower-cased address with the redirect back to the profile', async () => {
  const sb = createFakeSupabase();
  const to = await requestEmailChange(sb, { email: ' New@Example.com ', currentEmail: 'a@example.com', redirectTo: 'https://dba.geepix.art/account.html?email=changed' });
  assert.equal(to, 'new@example.com');
  const [call] = auth(sb, 'updateUser');
  assert.deepEqual(call.args, { email: 'new@example.com' });
  assert.deepEqual(call.options, { emailRedirectTo: 'https://dba.geepix.art/account.html?email=changed' });
});

test('requestEmailChange: same address refused locally; taken address and rate limit in Russian', async () => {
  const same = createFakeSupabase();
  await assert.rejects(requestEmailChange(same, { email: 'a@example.com', currentEmail: 'A@example.com' }), /текущий/);
  assert.equal(same.calls.length, 0);
  const taken = createFakeSupabase({ results: { 'auth:updateUser': { data: null, error: { code: 'email_exists', message: 'A user with this email address has already been registered' } } } });
  await assert.rejects(requestEmailChange(taken, { email: 'b@example.com' }), /уже занят/);
  const limited = createFakeSupabase({ results: { 'auth:updateUser': { data: null, error: { code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' } } } });
  await assert.rejects(requestEmailChange(limited, { email: 'b@example.com' }), /Слишком много/);
});

test('changePassword: weak, mismatched or unchanged passwords are refused before the network', async () => {
  const sb = createFakeSupabase();
  await assert.rejects(changePassword(sb, { email: 'a@x.io', current: '', next: 'abcd1234', confirm: 'abcd1234' }), /текущий пароль/);
  await assert.rejects(changePassword(sb, { email: 'a@x.io', current: 'old12345', next: 'short1', confirm: 'short1' }), /не менее 8/);
  await assert.rejects(changePassword(sb, { email: 'a@x.io', current: 'old12345', next: 'abcd1234', confirm: 'abcd12345' }), /не совпадают/);
  await assert.rejects(changePassword(sb, { email: 'a@x.io', current: 'abcd1234', next: 'abcd1234', confirm: 'abcd1234' }), /отличаться/);
  assert.equal(sb.calls.length, 0);
});

test('changePassword: a wrong current password changes nothing', async () => {
  const sb = createFakeSupabase({ results: { 'auth:signIn': { data: {}, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } } } });
  await assert.rejects(changePassword(sb, { email: 'a@x.io', current: 'wrong123', next: 'abcd1234', confirm: 'abcd1234' }), /Текущий пароль неверный/);
  assert.deepEqual(auth(sb, 'signIn')[0].args, { email: 'a@x.io', password: 'wrong123' });
  assert.equal(auth(sb, 'updateUser').length, 0);
});

test('changePassword: checks the current password, then saves the new one once', async () => {
  const sb = createFakeSupabase();
  assert.equal(await changePassword(sb, { email: 'a@x.io', current: 'old12345', next: 'abcd1234', confirm: 'abcd1234' }), true);
  assert.deepEqual(auth(sb, 'updateUser').map((c) => c.args), [{ password: 'abcd1234' }]);
});

test('emailState shows a pending change only when it differs', () => {
  assert.deepEqual(emailState({ email: 'a@x.io', new_email: 'b@x.io' }), { email: 'a@x.io', pending: 'b@x.io' });
  assert.deepEqual(emailState({ email: 'a@x.io' }), { email: 'a@x.io', pending: '' });
  assert.deepEqual(emailState(null), { email: '', pending: '' });
});

test('profileErrorMessage: built-in mailer refusing a non-team address', () => {
  assert.match(profileErrorMessage({ code: 'email_address_not_authorized', message: 'Email address "x@y.io" cannot be used as it is not authorized' }), /почта Fito ещё не настроена/);
  assert.match(profileErrorMessage({ code: 'email_address_invalid', message: 'Email address "x@example.com" is invalid' }), /в адресе ошибка/);
});

test('profileErrorMessage falls back to the password messages', () => {
  assert.match(profileErrorMessage({ code: 'same_password', message: 'x' }), /отличаться/);
  assert.equal(profileErrorMessage(new Error('boom')), 'boom');
});
