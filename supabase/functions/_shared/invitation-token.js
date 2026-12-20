// Invitation token material, shared by send-invite / accept-invite (Deno) and the
// Node tests, so the payload the database receives is built by ONE piece of code.
//
// Database contract (supabase/migrations/20261213110000_client_invitation_resend_and_links.sql,
// issue_client_invitation and the client_invitations check constraints):
//   p_token_hash        ^[0-9a-f]{64}$  SHA-256 of the token text
//   p_token_ciphertext  ^[0-9a-f]{96}$  AES-256-GCM of the RAW 32 token bytes:
//                                       32 bytes + 16-byte tag = 48 bytes = 96 hex
//   p_token_iv          ^[0-9a-f]{24}$  12-byte GCM nonce
// The token itself is 32 random bytes, shared as 64 lowercase hex characters
// (`/?invite=<token>`). Encrypting the 64-character TEXT instead gives 80 bytes
// (160 hex) and the RPC rejects it with 22023 "invalid invitation data".
//
// Keys (round 3, stage 1 — security review 2026-12-20). client_invitations.token_version says
// which key sealed a row:
//   2  INVITATION_TOKEN_KEY: its own Edge Function secret, 64 hex characters = the raw
//      32-byte AES-256 key. Every invitation issued or re-sent from this release on.
//   1  legacy: SHA-256 of SUPABASE_SERVICE_ROLE_KEY. Only to OPEN rows issued before the
//      release (copy-link) until they expire (at most 7 days); never used to seal.
// A key is passed as { version: 2, key } or { version: 1, secret }.

const TOKEN_BYTES = 32;
const IV_BYTES = 12;
export const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
export const TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/;
export const CIPHERTEXT_PATTERN = /^[0-9a-f]{96}$/;
export const IV_PATTERN = /^[0-9a-f]{24}$/;
export const TOKEN_KEY_PATTERN = /^[0-9a-f]{64}$/;
export const CURRENT_TOKEN_VERSION = 2;

/** @typedef {{ version: 2, key: string } | { version: 1, secret: string }} TokenKey */

/** @param {Uint8Array} bytes */
function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** @param {string} value */
function fromHex(value) {
  if (!/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('Invalid hex value');
  return Uint8Array.from(value.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
}

/**
 * The key new invitations are sealed with, from the INVITATION_TOKEN_KEY secret.
 * @param {(name: string) => string | undefined} getEnv
 * @returns {TokenKey}
 */
export function currentTokenKey(getEnv) {
  const key = String(getEnv('INVITATION_TOKEN_KEY') || '').trim().toLowerCase();
  if (!TOKEN_KEY_PATTERN.test(key)) {
    throw new Error('Missing server configuration: INVITATION_TOKEN_KEY (64 hex characters)');
  }
  return { version: 2, key };
}

/**
 * The key that sealed a stored row: v2 from INVITATION_TOKEN_KEY, v1 (legacy) from the
 * service-role key. Unknown versions are refused.
 * @param {(name: string) => string | undefined} getEnv
 * @param {unknown} version client_invitations.token_version (missing before the migration = 1)
 * @returns {TokenKey}
 */
export function tokenKeyForVersion(getEnv, version) {
  const v = version == null ? 1 : Number(version);
  if (v === 2) return currentTokenKey(getEnv);
  if (v === 1) return { version: 1, secret: String(getEnv('SUPABASE_SERVICE_ROLE_KEY') || '') };
  throw new Error('Unknown invitation token version');
}

/** @param {TokenKey} spec */
async function encryptionKey(spec) {
  let keyBytes;
  if (spec?.version === 2) {
    if (!TOKEN_KEY_PATTERN.test(spec.key || '')) throw new Error('Missing server configuration: INVITATION_TOKEN_KEY (64 hex characters)');
    keyBytes = fromHex(spec.key);
  } else if (spec?.version === 1) {
    if (!spec.secret) throw new Error('Missing server configuration: SUPABASE_SERVICE_ROLE_KEY');
    keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(spec.secret));
  } else {
    throw new Error('Invalid invitation key');
  }
  return crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** A new invitation token: 32 random bytes as 64 lowercase hex characters. */
export function newInvitationToken() {
  return toHex(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
}

/**
 * SHA-256 of the token text, as stored in client_invitations.token_hash.
 * @param {string} token
 */
export async function hashInvitationToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return toHex(new Uint8Array(digest));
}

/**
 * Encrypt the raw token bytes for link recovery (copy-link).
 * @param {string} token 64 hex characters
 * @param {TokenKey} key only the current (v2) key seals
 * @returns {Promise<{ ciphertext: string, iv: string }>}
 */
export async function sealInvitationToken(token, key) {
  if (!TOKEN_PATTERN.test(token)) throw new Error('Invalid invitation token');
  if (key?.version !== CURRENT_TOKEN_VERSION) throw new Error('Invitations are sealed only with INVITATION_TOKEN_KEY');
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await encryptionKey(key),
    fromHex(token),
  );
  return { ciphertext: toHex(new Uint8Array(ciphertext)), iv: toHex(iv) };
}

/**
 * Decrypt a stored token. Throws unless the result is exactly 32 bytes.
 * @param {string} ciphertext
 * @param {string} iv
 * @param {TokenKey} key the key of the row's token_version (tokenKeyForVersion)
 */
export async function openInvitationToken(ciphertext, iv, key) {
  if (!CIPHERTEXT_PATTERN.test(ciphertext) || !IV_PATTERN.test(iv)) {
    throw new Error('Invalid encrypted invitation token');
  }
  const plain = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromHex(iv) },
    await encryptionKey(key),
    fromHex(ciphertext),
  ));
  if (plain.length !== TOKEN_BYTES) throw new Error('Invalid encrypted invitation token');
  return toHex(plain);
}

/**
 * The exact argument object send-invite passes to the issue_client_invitation RPC.
 * @param {{ invitedBy: string, email: string, token: string, key: TokenKey }} input
 */
export async function issueInvitationArgs({ invitedBy, email, token, key }) {
  const sealed = await sealInvitationToken(token, key);
  return {
    p_invited_by: invitedBy,
    p_email: email,
    p_token_hash: await hashInvitationToken(token),
    p_token_ciphertext: sealed.ciphertext,
    p_token_iv: sealed.iv,
  };
}
