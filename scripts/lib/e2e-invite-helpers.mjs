// Раунд 3, этап 1: helpers for the live e2e scripts that invite clients (e2e-invite, e2e-client-card,
// e2e-email, e2e-security). Only the service-role key passed in is used; nothing is printed.
//
//   verifyTestTrainer — a test trainer made with the admin API is NOT verified (migration
//     20261220090000); send-invite needs a verified one. Before that migration the column does
//     not exist: then nothing is needed and the 400 is ignored.
//   emailLink / sessionFromEmailLink — what the client's letter does: the Auth link for the
//     address (admin generate_link, no e-mail sent) and, for API-only scripts, the session the
//     click would give (e-mail confirmed).

/**
 * @param {string} url @param {Record<string, string>} adminHeaders @param {string} trainerId
 * @returns {Promise<'verified' | 'no-column'>}
 */
export async function verifyTestTrainer(url, adminHeaders, trainerId) {
  const res = await fetch(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(trainerId)}`, {
    method: 'PATCH',
    headers: { ...adminHeaders, Prefer: 'return=minimal' },
    body: JSON.stringify({ trainer_verified_at: new Date().toISOString() }),
  });
  if (res.ok) return 'verified';
  const text = await res.text().catch(() => '');
  if (res.status === 400 && /trainer_verified_at/.test(text)) return 'no-column';
  throw new Error(`cannot verify the test trainer: HTTP ${res.status}`);
}

/**
 * The link the client's letter carries, in the same order as send-invite / accept-invite
 * (_shared/invite-email.ts): an invite link for an address without a confirmed account,
 * otherwise a sign-in (magic) link.
 * @param {string} url @param {Record<string, string>} adminHeaders @param {string} email @param {string} redirectTo
 * @returns {Promise<{ actionLink: string, hashedToken: string, type: string }>}
 */
export async function emailLink(url, adminHeaders, email, redirectTo) {
  let last = 0;
  for (const type of ['invite', 'magiclink']) {
    const res = await fetch(`${url}/auth/v1/admin/generate_link`, {
      method: 'POST', headers: adminHeaders, body: JSON.stringify({ type, email, redirect_to: redirectTo }),
    });
    const body = await res.json().catch(() => ({}));
    const actionLink = body?.action_link || body?.properties?.action_link || '';
    const hashedToken = body?.hashed_token || body?.properties?.hashed_token || '';
    // For an address that is not confirmed yet, a «magiclink» is really a sign-up confirmation:
    // Auth reports the token's real type here.
    const verificationType = body?.verification_type || body?.properties?.verification_type || type;
    if (res.ok && actionLink && hashedToken) return { actionLink, hashedToken, type: verificationType };
    last = res.status;
  }
  throw new Error(`no e-mail link for the test address: HTTP ${last}`);
}

/**
 * The session a click on the e-mail link gives (the e-mail becomes confirmed).
 * @param {string} url @param {string} anonKey @param {{ hashedToken: string, type: string }} link
 * @returns {Promise<{ access_token: string, refresh_token: string, user: { id: string, email?: string } }>}
 */
export async function sessionFromEmailLink(url, anonKey, link) {
  // The token's own type first; «email» matches a confirmation or a sign-in token by its hash.
  const types = [...new Set([link.type, 'email'])];
  let last = 0;
  for (const type of types) {
    const res = await fetch(`${url}/auth/v1/verify`, {
      method: 'POST',
      headers: { apikey: anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, token_hash: link.hashedToken }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body?.access_token) return body;
    last = res.status;
  }
  throw new Error(`the e-mail link gave no session: HTTP ${last} (types ${types.join(', ')})`);
}
