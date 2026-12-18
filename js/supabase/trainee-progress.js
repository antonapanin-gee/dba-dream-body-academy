// @ts-check
// DBA-M08 trainee progress for the client card (step C): one call to the
// get_trainee_progress RPC (migration 20261217091000). Access is enforced in
// the database: only the client's ACTIVE trainer gets a result.
import { unwrap } from './client.js';

/** @param {any} s */
const withSource = (s) => ({ ...s, source: s?.source === 'client' ? 'client' : 'trainer' });

/**
 * Normalise the RPC payload so the card UI can rely on every section being
 * present (the RPC already guarantees this; the defaults keep the UI safe
 * while an older database is still being deployed).
 * @param {any} raw
 */
export function normalizeProgress(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const ww = p.working_weights && typeof p.working_weights === 'object' ? p.working_weights : {};
  return {
    client_id: p.client_id ?? null,
    weight: Array.isArray(p.weight) ? p.weight : [],
    // правка 2: every listed workout carries its source (older databases: trainer).
    upcoming: (Array.isArray(p.upcoming) ? p.upcoming : []).map(withSource),
    recent: (Array.isArray(p.recent) ? p.recent : []).map(withSource),
    weeks: (Array.isArray(p.weeks) ? p.weeks : []).map((/** @type {any} */ w) => ({ ...w, completed_self: Number(w?.completed_self) || 0 })),
    working_weights: {
      default_exercise_id: ww.default_exercise_id ?? null,
      exercises: Array.isArray(ww.exercises) ? ww.exercises : [],
    },
    streak_weeks: Number.isFinite(p.streak_weeks) ? p.streak_weeks : 0,
    last_activity_at: p.last_activity_at ?? null,
  };
}

/**
 * The full progress payload of one client for their active trainer.
 * @param {any} sb @param {string} clientId
 */
export async function getTraineeProgress(sb, clientId) {
  return normalizeProgress(unwrap(await sb.rpc('get_trainee_progress', { p_client_id: clientId })));
}
