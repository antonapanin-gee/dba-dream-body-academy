// @ts-check
// DBA-M04: pending client invitations for a signed-in client whose e-mail has
// been verified by Supabase Auth (they opened the invite or magic-link e-mail).
// Used by accept-invite when the `?invite=<token>` of the redirect URL did not
// survive the e-mail link. Plain JS so the same code runs in the Edge Function
// (Deno) and in the Node unit tests.

/**
 * @typedef {{ id: string, invited_by: string, token_hash: string, expires_at: string }} PendingRow
 */

/**
 * Who may use the token-less actions: a confirmed e-mail and a client account.
 * Returns null when allowed, otherwise `{ status, error }`.
 * @param {any} service  service-role client
 * @param {any} user     auth user from the request JWT
 */
export async function pendingInvitationsGate(service, user) {
  if (!user) return { status: 401, error: 'Откройте ссылку из письма ещё раз или войдите в аккаунт' };
  if (!user.email || !user.email_confirmed_at) {
    return { status: 403, error: 'Сначала подтвердите email по ссылке из письма' };
  }
  const { data: profile, error } = await service
    .from('profiles').select('account_role').eq('id', user.id).maybeSingle();
  if (error) throw error;
  if (profile?.account_role !== 'client') {
    return { status: 403, error: 'Принять приглашение тренера может только аккаунт клиента' };
  }
  return null;
}

/**
 * Pending invitations addressed to the user's verified e-mail, with trainer names.
 * @param {any} service
 * @param {string} email
 * @param {Date} [now]
 */
export async function loadPendingInvitations(service, email, now = new Date()) {
  const { data: rows, error } = await service
    .from('client_invitations')
    .select('id, invited_by, token_hash, expires_at')
    .eq('email', String(email).toLowerCase())
    .eq('status', 'pending')
    .order('last_invited_at', { ascending: false });
  if (error) throw error;
  /** @type {PendingRow[]} */
  const list = rows || [];
  const trainerIds = [...new Set(list.map((row) => row.invited_by))];
  /** @type {Map<string, string>} */
  const names = new Map();
  if (trainerIds.length) {
    const { data: trainers, error: trainerError } = await service
      .from('profiles').select('id, full_name').in('id', trainerIds);
    if (trainerError) throw trainerError;
    for (const t of trainers || []) names.set(t.id, t.full_name || '');
  }
  const active = list.filter((row) => Date.parse(row.expires_at) > now.getTime());
  return {
    rows: list,
    invitations: active.map((row) => ({
      id: row.id,
      trainer_name: names.get(row.invited_by) || 'Тренер',
      expires_at: row.expires_at,
    })),
    expired: list.length - active.length,
    names,
  };
}

/**
 * Accept every pending invitation for the user's verified e-mail through the
 * existing accept_client_invitation RPC (it re-checks e-mail, role and expiry
 * and marks expired rows).
 * @param {any} service
 * @param {{ id: string, email: string }} user
 * @param {Date} [now]
 */
export async function acceptPendingInvitations(service, user, now = new Date()) {
  const email = String(user.email).toLowerCase();
  const { rows, names } = await loadPendingInvitations(service, email, now);
  /** @type {{ invitation_id: string, trainer_name: string, trainer_client_id: string }[]} */
  const accepted = [];
  let expired = 0;
  let failed = 0;
  for (const row of rows) {
    const { data: result, error } = await service.rpc('accept_client_invitation', {
      p_token_hash: row.token_hash,
      p_client_id: user.id,
      p_client_email: email,
    });
    if (error) { failed += 1; continue; }
    if (result?.status === 'accepted') {
      accepted.push({
        invitation_id: row.id,
        trainer_name: names.get(row.invited_by) || 'Тренер',
        trainer_client_id: result.trainer_client_id,
      });
    } else if (result?.status === 'expired') {
      expired += 1;
    } else {
      failed += 1;
    }
  }
  return { accepted, expired, failed };
}
