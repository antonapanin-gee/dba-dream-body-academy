import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig, assertPublicKey } from '../js/supabase/config.js';

const jwt = (payload) => ['e30', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'sig'].join('.');

test('accepts project url + anon key', () => {
  const cfg = resolveConfig({ url: 'https://yhojzgomqmqvudcmnnob.supabase.co/', anonKey: jwt({ role: 'anon' }) });
  assert.equal(cfg.url, 'https://yhojzgomqmqvudcmnnob.supabase.co');
});

test('accepts publishable keys', () => {
  assert.doesNotThrow(() => assertPublicKey('sb_publishable_example'));
});

test('rejects service_role and secret keys in client code', () => {
  assert.throws(() => assertPublicKey(jwt({ role: 'service_role' })), /service_role/);
  assert.throws(() => assertPublicKey('sb_secret_example'), /SECRET/);
});

test('rejects missing config and plain http for remote hosts', () => {
  assert.throws(() => resolveConfig(undefined), /not configured/);
  assert.throws(() => resolveConfig({ url: 'http://example.com', anonKey: 'k' }), /https/);
  assert.doesNotThrow(() => resolveConfig({ url: 'http://127.0.0.1:54321', anonKey: 'k' }));
});
