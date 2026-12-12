// @ts-check
import { resolveConfig } from './config.js';

/**
 * Create the Supabase client for the browser. `createClient` is injected so
 * the module works with a CDN build (see browser.js) and in unit tests.
 * @param {{ createClient: Function, config?: any }} opts
 */
export function createDbaClient({ createClient, config }) {
  const cfg = resolveConfig(config ?? /** @type {any} */ (globalThis).DBA_SUPABASE_CONFIG);
  return createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
}

/**
 * Unwrap a supabase-js `{ data, error }` result.
 * @template T
 * @param {{ data: T, error: any }} res
 * @returns {T}
 */
export function unwrap(res) {
  if (res.error) {
    const err = new Error(res.error.message || String(res.error));
    /** @type {any} */ (err).cause = res.error;
    throw err;
  }
  return res.data;
}
