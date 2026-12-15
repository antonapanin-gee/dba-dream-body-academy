import test from 'node:test';
import assert from 'node:assert/strict';
import { failureRecord, logFailure, logWarning, redact } from '../supabase/functions/_shared/failure-log.js';

test('failureRecord keeps stage, code and message only', () => {
  const record = failureRecord('profile', {
    code: '42501',
    message: 'permission denied for table profiles',
    details: 'Failing row contains (client@example.com, secret)',
    hint: 'GRANT SELECT ON public.profiles TO service_role;',
  });
  assert.deepEqual(record, { stage: 'profile', code: '42501', message: 'permission denied for table profiles' });
});

test('redact masks e-mails, invitation tokens and JWTs', () => {
  const token = 'ab'.repeat(32);
  // Built from parts so the repository secrets scan does not flag a fake test token.
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1In0', 'c2lnbmF0dXJl'].join('.');
  assert.equal(
    redact(`User Client.Name+x@Example.org invited with ${token} using ${jwt}`),
    'User <email> invited with <token> using <jwt>',
  );
});

test('failureRecord handles non-Error values and truncates long messages', () => {
  assert.deepEqual(failureRecord('auth', 'boom'), { stage: 'auth', message: 'boom' });
  assert.deepEqual(failureRecord('auth', null), { stage: 'auth', message: 'null' });
  assert.equal(failureRecord('issue', new Error('x'.repeat(1000))).message.length, 300);
  assert.equal(failureRecord('issue', { code: 7, message: 'm' }).code, '7');
});

test('logFailure and logWarning write one sanitised JSON line', (t) => {
  const lines = [];
  t.mock.method(console, 'error', (...args) => lines.push(['error', ...args]));
  t.mock.method(console, 'warn', (...args) => lines.push(['warn', ...args]));
  logFailure('send-invite', 'issue', { code: 'PGRST202', message: 'no function for a@b.co' });
  logWarning('send-invite', 'email', { code: 'over_email_send_rate_limit', message: 'rate limit' });
  assert.deepEqual(lines, [
    ['error', 'send-invite failed', '{"stage":"issue","code":"PGRST202","message":"no function for <email>"}'],
    ['warn', 'send-invite degraded', '{"stage":"email","code":"over_email_send_rate_limit","message":"rate limit"}'],
  ]);
});
