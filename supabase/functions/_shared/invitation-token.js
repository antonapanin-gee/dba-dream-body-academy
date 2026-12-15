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
// The AES key is SHA-256 of a server-only secret (the service-role key).

const TOKEN_BYTES = 32;
const IV_BYTES = 12;
export const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
export const TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/;
export const CIPHERTEXT_PATTERN = /^[0-9a-f]{96}$/;
export const IV_PATTERN = /^[0-9a-f]{24}$/;

/** @param {Uint8Array} bytes */
function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** @param {string} value */
function fromHex(value) {
  if (!/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('Invalid hex value');
  return Uint8Array.from(value.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
}

/** @param {string} secret */
async function encryptionKey(secret) {
  if (!secret) throw new Error('Missing server configuration: SUPABASE_SERVICE_ROLE_KEY');
  const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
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
 * @param {string} secret server-only secret the AES key is derived from
 * @returns {Promise<{ ciphertext: string, iv: string }>}
 */
export async function sealInvitationToken(token, secret) {
  if (!TOKEN_PATTERN.test(token)) throw new Error('Invalid invitation token');
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await encryptionKey(secret),
    fromHex(token),
  );
  return { ciphertext: toHex(new Uint8Array(ciphertext)), iv: toHex(iv) };
}

/**
 * Decrypt a stored token. Throws unless the result is exactly 32 bytes.
 * @param {string} ciphertext
 * @param {string} iv
 * @param {string} secret
 */
export async function openInvitationToken(ciphertext, iv, secret) {
  if (!CIPHERTEXT_PATTERN.test(ciphertext) || !IV_PATTERN.test(iv)) {
    throw new Error('Invalid encrypted invitation token');
  }
  const plain = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromHex(iv) },
    await encryptionKey(secret),
    fromHex(ciphertext),
  ));
  if (plain.length !== TOKEN_BYTES) throw new Error('Invalid encrypted invitation token');
  return toHex(plain);
}

/**
 * The exact argument object send-invite passes to the issue_client_invitation RPC.
 * @param {{ invitedBy: string, email: string, token: string, secret: string }} input
 */
export async function issueInvitationArgs({ invitedBy, email, token, secret }) {
  const sealed = await sealInvitationToken(token, secret);
  return {
    p_invited_by: invitedBy,
    p_email: email,
    p_token_hash: await hashInvitationToken(token),
    p_token_ciphertext: sealed.ciphertext,
    p_token_iv: sealed.iv,
  };
}
