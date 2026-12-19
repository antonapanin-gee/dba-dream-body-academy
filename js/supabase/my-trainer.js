// @ts-check
// DBA-M04 client card (bug fix 2026-12-17): the signed-in client's OWN card.
// Everything here is about auth.uid(): the client's active trainer for the
// header «Тренер: <имя>», the trainer's public card (#/trainers/<id>) and the
// client's own workouts/progress (get_trainee_progress with their own id —
// migration 20261217120000). Access is enforced by RLS and the RPC.
import { unwrap } from './client.js';
import { normalizeProgress } from './trainee-progress.js';

/** Public trainer-card fields kept in profiles.trainer_details. */
export const TRAINER_DETAIL_KEYS = /** @type {const} */ (['info', 'social', 'contact', 'work', 'credentials']);

/** @param {any} sb */
async function myId(sb) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Not signed in');
  return user.id;
}

/**
 * The client's ACTIVE trainer, or null while there is none.
 * @param {any} sb
 * @returns {Promise<{ linkId: string, id: string, name: string, avatarUrl: string, startedAt: string|null } | null>}
 */
export async function getMyTrainer(sb) {
  const me = await myId(sb);
  const rows = unwrap(await sb.from('trainer_clients')
    .select('id, started_at, created_at, trainer:profiles!trainer_clients_trainer_id_fkey(id, full_name, avatar_url)')
    .eq('client_id', me)
    .eq('status', 'active')
    .order('started_at', { ascending: false, nullsFirst: false })
    .limit(1)) || [];
  const row = rows[0];
  if (!row?.trainer?.id) return null;
  return {
    linkId: row.id,
    id: row.trainer.id,
    name: (row.trainer.full_name || '').trim(),
    avatarUrl: row.trainer.avatar_url || '',
    startedAt: row.started_at ?? null,
  };
}

/**
 * Keep only the known string fields of trainer_details.
 * @param {any} raw
 * @returns {Record<string, string>}
 */
export function cleanTrainerDetails(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  /** @type {Record<string, string>} */
  const out = {};
  for (const k of TRAINER_DETAIL_KEYS) {
    const v = typeof src[k] === 'string' ? src[k].trim().slice(0, 600) : '';
    if (v) out[k] = v;
  }
  return out;
}

/**
 * A trainer's public card (only trainer accounts).
 * @param {any} sb @param {string} trainerId
 */
export async function getTrainerCard(sb, trainerId) {
  // select('*'): works before and after migration 20261217120000 adds trainer_details.
  const row = unwrap(await sb.from('profiles')
    .select('*')
    .eq('id', trainerId)
    .eq('account_role', 'trainer')
    .maybeSingle());
  if (!row) return null;
  return {
    id: row.id,
    name: (row.full_name || '').trim(),
    avatarUrl: row.avatar_url || '',
    bio: row.bio || '',
    phone: row.phone || '',
    details: cleanTrainerDetails(row.trainer_details),
  };
}

/**
 * The signed-in client's own workouts and progress (empty for a new client).
 * @param {any} sb
 */
export async function getMyProgress(sb) {
  const me = await myId(sb);
  const progress = normalizeProgress(unwrap(await sb.rpc('get_trainee_progress', { p_client_id: me })));
  if (progress.client_id && progress.client_id !== me) throw new Error('Progress belongs to another user');
  return progress;
}

/**
 * Save the signed-in trainer's public card: name, bio, phone and the extra
 * fields; `photo` (an http(s) URL, '' = none) only when given — a photo that is
 * not an http(s) URL (e.g. a data: URL) is not written.
 * @param {any} sb
 * @param {{ name?: string, bio?: string, phone?: string, photo?: string, details?: Record<string, string> }} card
 */
export async function saveMyTrainerCard(sb, card) {
  const me = await myId(sb);
  /** @type {Record<string, any>} */
  const patch = {
    bio: String(card.bio ?? '').slice(0, 2000),
    phone: String(card.phone ?? '').slice(0, 32),
    trainer_details: cleanTrainerDetails(card.details),
  };
  const name = String(card.name ?? '').trim().slice(0, 120);
  if (name) patch.full_name = name;
  // правка 6: the photo is managed in «Фото профиля» (account.html) — without `photo`
  // the avatar is left as it is.
  if (card.photo !== undefined) {
    const photo = String(card.photo ?? '').trim();
    if (!photo) patch.avatar_url = null;
    else if (/^https?:\/\//i.test(photo) && photo.length <= 1024) patch.avatar_url = photo;
  }
  const res = await sb.from('profiles').update(patch).eq('id', me).select('*').single();
  // Before migration 20261217120000 the column does not exist yet: save the rest.
  if (res.error && /trainer_details/.test(String(res.error.message || ''))) {
    delete patch.trainer_details;
    return unwrap(await sb.from('profiles').update(patch).eq('id', me).select('*').single());
  }
  return unwrap(res);
}

/** The signed-in user's own trainer card (for the #/trainer edit form). @param {any} sb */
export async function getMyTrainerCard(sb) {
  return getTrainerCard(sb, await myId(sb));
}
