// @ts-check
// Runtime configuration for the browser. Only the PUBLIC anon/publishable key
// may ever reach the client. Service-role / secret keys are rejected.

/**
 * @typedef {{ url: string, anonKey: string }} DbaSupabaseConfig
 */

export const PROJECT_REF = 'yhojzgomqmqvudcmnnob';
export const VOICE_BUCKET = 'voice-messages';

/**
 * Decode the payload of a JWT without verifying it (only used to detect a
 * misconfigured service-role key).
 * @param {string} token
 * @returns {Record<string, unknown> | null}
 */
export function decodeJwtPayload(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = typeof atob === 'function'
      ? atob(padded)
      : Buffer.from(padded, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * Throws if the key is (or looks like) a privileged key.
 * @param {string} key
 */
export function assertPublicKey(key) {
  if (!key || typeof key !== 'string') throw new Error('Supabase anon key is missing');
  if (key.startsWith('sb_secret_')) {
    throw new Error('Refusing to use a Supabase SECRET key in client code. Use the publishable/anon key.');
  }
  const payload = decodeJwtPayload(key);
  if (payload && payload.role === 'service_role') {
    throw new Error('Refusing to use the service_role key in client code. Use the anon key.');
  }
}

/**
 * Validate and normalise the browser config.
 * @param {Partial<DbaSupabaseConfig> | undefined | null} raw
 * @returns {DbaSupabaseConfig}
 */
export function resolveConfig(raw) {
  if (!raw || !raw.url || !raw.anonKey) {
    throw new Error('Supabase is not configured: set window.DBA_SUPABASE_CONFIG = { url, anonKey } (see supabase-config.js)');
  }
  let url;
  try {
    url = new URL(raw.url);
  } catch {
    throw new Error('Supabase url is not a valid URL');
  }
  const isLocal = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !isLocal) throw new Error('Supabase url must use https');
  assertPublicKey(raw.anonKey);
  return { url: url.origin, anonKey: raw.anonKey };
}
