// Sanitised server-side logging for the invitation Edge Functions.
//
// Lines land in the project's function_logs (readable through the
// `diagnose-invites` task of the Supabase app check workflow). They carry the
// stage that failed and the error's code and message only: never `details`
// (constraint violations put row values there), request bodies, e-mails or
// invitation tokens.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const TOKEN = /\b[0-9a-f]{32,}\b/gi;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const MAX_MESSAGE = 300;

/** @param {string} text */
export function redact(text) {
  return text.replace(JWT, '<jwt>').replace(EMAIL, '<email>').replace(TOKEN, '<token>');
}

/**
 * @param {string} stage
 * @param {unknown} error
 * @returns {{ stage: string, code?: string, message: string }}
 */
export function failureRecord(stage, error) {
  const value = /** @type {{ code?: unknown, message?: unknown } | null} */ (
    error && typeof error === 'object' ? error : null
  );
  const rawCode = value?.code;
  const code = typeof rawCode === 'string' || typeof rawCode === 'number'
    ? redact(String(rawCode)).slice(0, 48)
    : undefined;
  const rawMessage = typeof value?.message === 'string' ? value.message : String(error);
  return {
    stage,
    ...(code ? { code } : {}),
    message: redact(rawMessage).slice(0, MAX_MESSAGE),
  };
}

/**
 * Log a request that ended in an error response.
 * @param {string} fn Edge Function name
 * @param {string} stage step that failed
 * @param {unknown} error
 */
export function logFailure(fn, stage, error) {
  console.error(`${fn} failed`, JSON.stringify(failureRecord(stage, error)));
}

/**
 * Log a degraded but successful request (e.g. the invitation e-mail was not sent).
 * @param {string} fn
 * @param {string} stage
 * @param {unknown} error
 */
export function logWarning(fn, stage, error) {
  console.warn(`${fn} degraded`, JSON.stringify(failureRecord(stage, error)));
}
