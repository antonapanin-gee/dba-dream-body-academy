import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  CIPHERTEXT_PATTERN, IV_PATTERN, TOKEN_HASH_PATTERN, TOKEN_PATTERN,
  CURRENT_TOKEN_VERSION, currentTokenKey, hashInvitationToken, issueInvitationArgs, newInvitationToken,
  openInvitationToken, sealInvitationToken, tokenKeyForVersion,
} from '../supabase/functions/_shared/invitation-token.js';

const SECRET = 'local-test-service-role-key';
const KEY_HEX = 'ab'.repeat(32);
const env = (vars) => (name) => vars[name];
const KEY = currentTokenKey(env({ INVITATION_TOKEN_KEY: KEY_HEX }));
const LEGACY = tokenKeyForVersion(env({ SUPABASE_SERVICE_ROLE_KEY: SECRET }), 1);

/** What send-invite did before round 3: AES-GCM (key = SHA-256 of the service-role key) over the raw bytes. */
async function sealLegacy(token) {
  const key = await crypto.subtle.importKey(
    'raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SECRET)), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.from(token, 'hex')));
  return { ciphertext: Buffer.from(ct).toString('hex'), iv: Buffer.from(iv).toString('hex') };
}
const TRAINER = '00000000-0000-0000-0000-000000000002';

test('the module patterns are the database checks of issue_client_invitation', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261213110000_client_invitation_resend_and_links.sql', import.meta.url), 'utf8');
  const check = (param) => new RegExp(`${param} !~ '([^']+)'`).exec(sql)?.[1];
  assert.equal(check('p_token_hash'), TOKEN_HASH_PATTERN.source);
  assert.equal(check('p_token_ciphertext'), CIPHERTEXT_PATTERN.source);
  assert.equal(check('p_token_iv'), IV_PATTERN.source);
});

test('issueInvitationArgs builds the payload the RPC accepts', async () => {
  const token = newInvitationToken();
  assert.match(token, TOKEN_PATTERN);
  const args = await issueInvitationArgs({
    invitedBy: TRAINER, email: 'dba-e2e-test+client-1-abc123@example.com', token, key: KEY,
  });
  assert.deepEqual(Object.keys(args), ['p_invited_by', 'p_email', 'p_token_hash', 'p_token_ciphertext', 'p_token_iv']);
  assert.equal(args.p_token_hash, createHash('sha256').update(token).digest('hex'));
  assert.match(args.p_token_hash, TOKEN_HASH_PATTERN);
  assert.match(args.p_token_ciphertext, CIPHERTEXT_PATTERN, `ciphertext is ${args.p_token_ciphertext.length} hex chars`);
  assert.match(args.p_token_iv, IV_PATTERN);
  assert.equal(await hashInvitationToken(token), args.p_token_hash);
});

test('a sealed token opens to the same token (copy-link) and only with the right key', async () => {
  const token = newInvitationToken();
  const sealed = await sealInvitationToken(token, KEY);
  assert.equal(await openInvitationToken(sealed.ciphertext, sealed.iv, KEY), token);
  await assert.rejects(openInvitationToken(sealed.ciphertext, sealed.iv, currentTokenKey(env({ INVITATION_TOKEN_KEY: 'cd'.repeat(32) }))));
  await assert.rejects(openInvitationToken(sealed.ciphertext, sealed.iv, LEGACY), 'a v2 row does not open with the legacy key');
  await assert.rejects(openInvitationToken(sealed.ciphertext.slice(2), sealed.iv, KEY), /Invalid encrypted/);
  await assert.rejects(sealInvitationToken('not-a-token', KEY), /Invalid invitation token/);
});

test('round 3: INVITATION_TOKEN_KEY is required, 64 hex characters, and is the only sealing key', async () => {
  assert.throws(() => currentTokenKey(env({})), /INVITATION_TOKEN_KEY/);
  assert.throws(() => currentTokenKey(env({ INVITATION_TOKEN_KEY: 'short' })), /INVITATION_TOKEN_KEY/);
  assert.throws(() => currentTokenKey(env({ SUPABASE_SERVICE_ROLE_KEY: SECRET })), /INVITATION_TOKEN_KEY/,
    'the service-role key is never a substitute');
  assert.deepEqual(currentTokenKey(env({ INVITATION_TOKEN_KEY: ` ${KEY_HEX.toUpperCase()} ` })), { version: 2, key: KEY_HEX });
  assert.equal(CURRENT_TOKEN_VERSION, 2);
  await assert.rejects(sealInvitationToken(newInvitationToken(), LEGACY), /INVITATION_TOKEN_KEY/);
  await assert.rejects(issueInvitationArgs({ invitedBy: TRAINER, email: 'a@b.cd', token: newInvitationToken(), key: LEGACY }),
    /INVITATION_TOKEN_KEY/);
});

test('round 3: rows issued before the release (token_version 1) still open with the legacy key', async () => {
  const token = newInvitationToken();
  const legacy = await sealLegacy(token);
  assert.match(legacy.ciphertext, CIPHERTEXT_PATTERN);
  const both = env({ INVITATION_TOKEN_KEY: KEY_HEX, SUPABASE_SERVICE_ROLE_KEY: SECRET });
  assert.equal(await openInvitationToken(legacy.ciphertext, legacy.iv, tokenKeyForVersion(both, 1)), token);
  assert.equal(await openInvitationToken(legacy.ciphertext, legacy.iv, tokenKeyForVersion(both, undefined)), token,
    'no token_version column yet (before the migration) = version 1');
  await assert.rejects(openInvitationToken(legacy.ciphertext, legacy.iv, tokenKeyForVersion(both, 2)));
  await assert.rejects(openInvitationToken(legacy.ciphertext, legacy.iv, tokenKeyForVersion(env({}), 1)), /SUPABASE_SERVICE_ROLE_KEY/);
  assert.throws(() => tokenKeyForVersion(both, 3), /Unknown invitation token version/);
});

test('regression: encrypting the token TEXT (the 2026-12-15 live payload) breaks the contract', async () => {
  // What send-invite did up to d05f69e: AES-GCM over the 64-character hex text.
  const token = newInvitationToken();
  const key = await crypto.subtle.importKey(
    'raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SECRET)), 'AES-GCM', false, ['encrypt']);
  const legacy = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: crypto.getRandomValues(new Uint8Array(12)) }, key, new TextEncoder().encode(token)));
  assert.equal(legacy.length * 2, 160);
  assert.doesNotMatch(Buffer.from(legacy).toString('hex'), CIPHERTEXT_PATTERN);
});
