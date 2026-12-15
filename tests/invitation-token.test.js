import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  CIPHERTEXT_PATTERN, IV_PATTERN, TOKEN_HASH_PATTERN, TOKEN_PATTERN,
  hashInvitationToken, issueInvitationArgs, newInvitationToken, openInvitationToken, sealInvitationToken,
} from '../supabase/functions/_shared/invitation-token.js';

const SECRET = 'local-test-service-role-key';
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
    invitedBy: TRAINER, email: 'dba-e2e-test+client-1-abc123@example.com', token, secret: SECRET,
  });
  assert.deepEqual(Object.keys(args), ['p_invited_by', 'p_email', 'p_token_hash', 'p_token_ciphertext', 'p_token_iv']);
  assert.equal(args.p_token_hash, createHash('sha256').update(token).digest('hex'));
  assert.match(args.p_token_hash, TOKEN_HASH_PATTERN);
  assert.match(args.p_token_ciphertext, CIPHERTEXT_PATTERN, `ciphertext is ${args.p_token_ciphertext.length} hex chars`);
  assert.match(args.p_token_iv, IV_PATTERN);
  assert.equal(await hashInvitationToken(token), args.p_token_hash);
});

test('a sealed token opens to the same token (copy-link) and only with the right secret', async () => {
  const token = newInvitationToken();
  const sealed = await sealInvitationToken(token, SECRET);
  assert.equal(await openInvitationToken(sealed.ciphertext, sealed.iv, SECRET), token);
  await assert.rejects(openInvitationToken(sealed.ciphertext, sealed.iv, 'another-secret'));
  await assert.rejects(openInvitationToken(sealed.ciphertext.slice(2), sealed.iv, SECRET), /Invalid encrypted/);
  await assert.rejects(sealInvitationToken('not-a-token', SECRET), /Invalid invitation token/);
  await assert.rejects(sealInvitationToken(token, ''), /SUPABASE_SERVICE_ROLE_KEY/);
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
