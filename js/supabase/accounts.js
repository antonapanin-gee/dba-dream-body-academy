// @ts-check
// DBA-M03 clubs/memberships and DBA-M04 trainer-client relationships.
import { unwrap } from './client.js';

/** @param {any} sb */
async function me(sb) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Not signed in');
  return user.id;
}

/** Club directory. @param {any} sb @param {{ city?: string, country?: string }} [f] */
export async function listClubs(sb, f = {}) {
  let q = sb.from('clubs').select('*').eq('is_active', true).order('name');
  if (f.city) q = q.eq('city', f.city);
  if (f.country) q = q.eq('country', f.country);
  return unwrap(await q);
}

/** Club account creates a club (becomes owner via trigger). @param {any} sb @param {Record<string, unknown>} club */
export async function createClub(sb, club) {
  return unwrap(await sb.from('clubs').insert(club).select().single());
}

/** @param {any} sb @param {{ clubId: string, userId: string, role: 'trainer'|'client'|'admin' }} p */
export async function inviteToClub(sb, { clubId, userId, role }) {
  const uid = await me(sb);
  return unwrap(await sb.from('club_memberships')
    .insert({ club_id: clubId, user_id: userId, role, status: 'invited', invited_by: uid }).select().single());
}

/** @param {any} sb @param {{ clubId: string, role: 'trainer'|'client' }} p */
export async function requestToJoinClub(sb, { clubId, role }) {
  const uid = await me(sb);
  return unwrap(await sb.from('club_memberships')
    .insert({ club_id: clubId, user_id: uid, role, status: 'requested' }).select().single());
}

/** @param {any} sb @param {string} membershipId @param {boolean} accept */
export async function respondClubMembership(sb, membershipId, accept) {
  return unwrap(await sb.rpc('respond_club_membership', { p_membership_id: membershipId, p_accept: accept }));
}

/** @param {any} sb @param {string} membershipId */
export async function endClubMembership(sb, membershipId) {
  return unwrap(await sb.rpc('end_club_membership', { p_membership_id: membershipId }));
}

/**
 * Trainer invites a client, client requests a trainer, or a club admin pairs them.
 * @param {any} sb
 * @param {{ trainerId: string, clientId: string, clubId?: string | null }} p
 */
export async function requestTrainerClient(sb, { trainerId, clientId, clubId = null }) {
  const uid = await me(sb);
  return unwrap(await sb.from('trainer_clients')
    .insert({ trainer_id: trainerId, client_id: clientId, club_id: clubId, status: 'pending', requested_by: uid })
    .select().single());
}

/** @param {any} sb @param {string} linkId @param {boolean} accept */
export async function respondTrainerClient(sb, linkId, accept) {
  return unwrap(await sb.rpc('respond_trainer_client', { p_link_id: linkId, p_accept: accept }));
}

/** @param {any} sb @param {string} linkId */
export async function endTrainerClient(sb, linkId) {
  return unwrap(await sb.rpc('end_trainer_client', { p_link_id: linkId }));
}

/** Trainer's active clients with profiles. @param {any} sb */
export async function listMyClients(sb) {
  const uid = await me(sb);
  return unwrap(await sb.from('trainer_clients')
    .select('id, status, started_at, client:profiles!trainer_clients_client_id_fkey(id, full_name, avatar_url)')
    .eq('trainer_id', uid).eq('status', 'active')
    .order('started_at', { ascending: false }));
}

/** Trainer's pending invitation metadata; token material is never selected. @param {any} sb */
export async function listMyClientInvitations(sb) {
  const uid = await me(sb);
  return unwrap(await sb.from('client_invitations')
    .select('id, email, status, invited_at, last_invited_at, invite_count, expires_at, delivery_status, created_at, link_available')
    .eq('invited_by', uid).eq('status', 'pending')
    .order('last_invited_at', { ascending: false }));
}

/**
 * Create or refresh an invitation and return its one-time link.
 * @param {any} sb
 * @param {string} email
 */
export async function sendClientInvite(sb, email) {
  return invokeFunction(sb, 'send-invite', { email });
}

/**
 * Retrieve the original pending invite link without sending another email.
 * @param {any} sb
 * @param {string} invitationId
 */
export async function getClientInviteLink(sb, invitationId) {
  return invokeFunction(sb, 'send-invite', { action: 'copy-link', invitation_id: invitationId });
}

/**
 * Accept a client invitation. First-time acceptance may include credentials;
 * an already signed-in client only needs the token.
 * @param {any} sb
 * @param {{ token: string, email?: string, password?: string, full_name?: string }} invitation
 */
export async function acceptClientInvite(sb, invitation) {
  return invokeFunction(sb, 'accept-invite', invitation);
}

/**
 * Pending trainer invitations for the signed-in client's verified e-mail
 * (used when the invite link's `?invite=<token>` did not survive the e-mail).
 * @param {any} sb
 * @returns {Promise<{ eligible: boolean, invitations: { id: string, trainer_name: string, expires_at: string }[], expired: number, reason?: string }>}
 */
export async function listPendingInvitations(sb) {
  return invokeFunction(sb, 'accept-invite', { action: 'list-pending' });
}

/**
 * Accept every pending, unexpired invitation for the signed-in client's
 * verified e-mail.
 * @param {any} sb
 * @returns {Promise<{ status: 'accepted' | 'none', accepted: { trainer_name: string, trainer_client_id: string }[], expired: number, failed: number }>}
 */
export async function acceptPendingInvitations(sb) {
  return invokeFunction(sb, 'accept-invite', { action: 'accept-pending' });
}

/** @param {any} sb @param {string} name @param {Record<string, unknown>} body */
async function invokeFunction(sb, name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (!error) return data;

  const response = error.context;
  if (response instanceof Response) {
    const payload = await response.clone().json().catch(() => null);
    if (typeof payload?.error === 'string') {
      throw new Error(payload.error, { cause: error });
    }
  }
  throw error;
}
