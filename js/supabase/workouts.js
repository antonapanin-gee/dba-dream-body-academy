// @ts-check
// DBA-M05 workout templates/programs and DBA-M06 workout logs.
import { unwrap } from './client.js';

/**
 * PostgREST `or()` filter matching the Russian or original (English) name.
 * Characters with a meaning in the filter syntax are dropped from the query.
 * @param {string} query
 */
export function exerciseSearchFilter(query, withEnglish = true) {
  const term = query.replace(/[,()*%\\:."]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!term) return '';
  return withEnglish ? `name.ilike.*${term}*,name_en.ilike.*${term}*` : `name.ilike.*${term}*`;
}

/**
 * Runs an exercises query with the name search applied. If the search that
 * includes name_en fails (the column does not exist before the catalogue
 * migration is deployed; HEAD/count requests carry no error code), it is
 * retried on the Russian name only, so search keeps working during a rollout.
 * @param {(filter: string) => any} build @param {string} query
 */
async function searchExercises(build, query) {
  const f = exerciseSearchFilter(query);
  const res = await build(f);
  if (f && res.error) return build(exerciseSearchFilter(query, false));
  return res;
}

/**
 * Global + own (+ trainer's, for clients) exercises visible under RLS, by name.
 * @param {any} sb @param {string} [query]
 * @param {{ limit?: number, offset?: number }} [page]
 */
export async function listExercises(sb, query = '', { limit = 100, offset = 0 } = {}) {
  return unwrap(await searchExercises((f) => {
    const q = sb.from('exercises').select('*').eq('is_archived', false).order('name').range(offset, offset + limit - 1);
    return f ? q.or(f) : q;
  }, query));
}

/** Number of exercises listExercises would page through. @param {any} sb @param {string} [query] */
export async function countExercises(sb, query = '') {
  const res = await searchExercises((f) => {
    const q = sb.from('exercises').select('id', { count: 'exact', head: true }).eq('is_archived', false);
    return f ? q.or(f) : q;
  }, query);
  unwrap(res);
  return res.count ?? 0;
}

/**
 * The caller's draft workout (the one the catalogue «+» adds to), with its
 * exercises in order, or null if there is none yet.
 * @param {any} sb
 * @returns {Promise<{ id: string, title: string, items: Array<{ id: string, exercise_id: string, position: number, name: string }> } | null>}
 */
export async function getDraftWorkout(sb) {
  const tpl = unwrap(await sb.from('workout_templates')
    .select('id, title, workout_template_exercises(id, exercise_id, position, exercises(name))')
    .eq('is_draft', true)
    .maybeSingle());
  if (!tpl) return null;
  const items = (tpl.workout_template_exercises || [])
    .map((/** @type {any} */ x) => ({ id: x.id, exercise_id: x.exercise_id, position: x.position, name: x.exercises?.name ?? '' }))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.position - b.position);
  return { id: tpl.id, title: tpl.title, items };
}

/**
 * Adds an exercise to the caller's draft workout (created on first use).
 * Adding an exercise that is already there is a no-op (added = false).
 * @param {any} sb @param {string} exerciseId
 * @returns {Promise<{ template_id: string, item_id: string, added: boolean }>}
 */
export async function addExerciseToDraft(sb, exerciseId) {
  return unwrap(await sb.rpc('add_exercise_to_draft_workout', { p_exercise_id: exerciseId }));
}

/** Removes one exercise row from the caller's draft workout. @param {any} sb @param {string} itemId */
export async function removeDraftItem(sb, itemId) {
  unwrap(await sb.from('workout_template_exercises').delete().eq('id', itemId));
}

/**
 * Trainer saves a workout from constructor blocks.
 * @param {any} sb
 * @param {{ title: string, description?: string,
 *           exercises: Array<{ exercise_id: string, target_sets?: number, target_reps?: number | null,
 *                              target_weight_kg?: number | null, rest_seconds?: number | null, notes?: string | null }> }} p
 */
export async function createWorkoutTemplate(sb, { title, description, exercises }) {
  if (!exercises?.length) throw new Error('A workout needs at least one exercise');
  const tpl = unwrap(await sb.from('workout_templates').insert({ title, description: description ?? null }).select().single());
  const rows = exercises.map((e, i) => ({ ...e, template_id: tpl.id, position: i + 1, target_sets: e.target_sets ?? 3 }));
  unwrap(await sb.from('workout_template_exercises').insert(rows));
  return tpl;
}

/** @param {any} sb */
export async function listMyTemplates(sb) {
  return unwrap(await sb.from('workout_templates')
    .select('*, workout_template_exercises(*, exercises(name))')
    .eq('is_archived', false)
    .order('updated_at', { ascending: false }));
}

/**
 * Trainer assigns a planned session to a client from a template.
 * @param {any} sb @param {{ templateId: string, clientId: string, scheduledOn?: string, planId?: string | null }} p
 * @returns {Promise<string>} session id
 */
export async function assignWorkout(sb, { templateId, clientId, scheduledOn, planId = null }) {
  return unwrap(await sb.rpc('create_session_from_template', {
    p_template_id: templateId,
    p_client_id: clientId,
    p_scheduled_on: scheduledOn ?? new Date().toISOString().slice(0, 10),
    p_plan_id: planId,
  }));
}

/** Sessions of a client (client or active trainer), newest first. @param {any} sb @param {string} clientId @param {{ from?: string, to?: string }} [range] */
export async function listSessions(sb, clientId, range = {}) {
  let q = sb.from('workout_sessions')
    .select('*, session_exercises(*, session_sets(*))')
    .eq('client_id', clientId)
    .order('scheduled_on', { ascending: false, nullsFirst: false });
  if (range.from) q = q.gte('scheduled_on', range.from);
  if (range.to) q = q.lte('scheduled_on', range.to);
  return unwrap(await q);
}

/** @param {any} sb @param {string} sessionId */
export async function startSession(sb, sessionId) {
  return unwrap(await sb.from('workout_sessions').update({ status: 'in_progress' }).eq('id', sessionId).select().single());
}

/**
 * Validate a logged set (mirrors DB checks so the UI can show errors early).
 * @param {{ reps?: number | null, weight_kg?: number | null, rpe?: number | null }} s
 */
export function validateSet(s) {
  if (s.reps != null && (!Number.isInteger(s.reps) || s.reps < 0 || s.reps > 1000)) throw new Error('reps must be 0..1000');
  if (s.weight_kg != null && (s.weight_kg < 0 || s.weight_kg > 1000)) throw new Error('weight must be 0..1000 kg');
  if (s.rpe != null && (s.rpe < 1 || s.rpe > 10 || Math.round(s.rpe * 2) !== s.rpe * 2)) throw new Error('RPE must be 1..10 in 0.5 steps');
}

/**
 * Log or update a set (completed by default).
 * @param {any} sb
 * @param {{ id?: string, session_exercise_id: string, set_number: number, reps?: number | null, weight_kg?: number | null,
 *           rpe?: number | null, duration_seconds?: number | null, notes?: string | null, is_completed?: boolean }} set
 */
export async function logSet(sb, set) {
  validateSet(set);
  const row = { is_completed: true, ...set };
  if (set.id) {
    const { id, ...patch } = row;
    return unwrap(await sb.from('session_sets').update(patch).eq('id', id).select().single());
  }
  return unwrap(await sb.from('session_sets').insert(row).select().single());
}

/** @param {any} sb @param {{ session_id: string, name: string, position: number, exercise_id?: string | null, notes?: string | null }} ex */
export async function addSessionExercise(sb, ex) {
  return unwrap(await sb.from('session_exercises').insert(ex).select().single());
}

/**
 * @param {any} sb @param {string} sessionId
 * @param {{ perceivedEffort?: number, clientNotes?: string }} [p]
 */
export async function completeSession(sb, sessionId, { perceivedEffort, clientNotes } = {}) {
  /** @type {Record<string, unknown>} */
  const patch = { status: 'completed' };
  if (perceivedEffort != null) patch.perceived_effort = perceivedEffort;
  if (clientNotes != null) patch.client_notes = clientNotes;
  return unwrap(await sb.from('workout_sessions').update(patch).eq('id', sessionId).select().single());
}

/** Trainer comment on a client's session. @param {any} sb @param {string} sessionId @param {string} notes */
export async function addTrainerNotes(sb, sessionId, notes) {
  return unwrap(await sb.from('workout_sessions').update({ trainer_notes: notes }).eq('id', sessionId).select().single());
}
