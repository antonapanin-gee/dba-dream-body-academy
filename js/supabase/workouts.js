// @ts-check
// DBA-M05 workout templates/programs and DBA-M06 workout logs.
import { unwrap } from './client.js';
import { NO_GROUP, normalizeGroups, toBigFilter } from './muscle-groups.js';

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
 * Is the muscle-group migration (20261215090000) on the server? Until it is,
 * the UI keeps the full 15-group list in the favourites filters (mapped from
 * the text) but hides what needs the new column: the catalogue filter, group
 * chips on own exercises and «Указать группу мышц».
 * @param {any} sb
 */
export async function hasMuscleGroups(sb) {
  const { error } = await sb.from('muscle_groups').select('code').limit(1);
  return !error;
}

/**
 * Whether exercises.big_group (правка 4, migration 20261219120000) is on the
 * server: until it is, the catalogue shows no muscle filter.
 * @param {any} sb
 */
export async function hasBigGroups(sb) {
  const { error } = await sb.from('exercises').select('big_group').limit(1);
  return !error;
}

/**
 * Muscle-group filter on an exercises query (правка 4): a BIG group code
 * (column big_group), NO_GROUP (no big group) or '' (no filter); an old
 * detailed code is mapped to its big group. Unknown values are ignored.
 * @param {any} q @param {string} [muscle]
 */
export function withMuscleFilter(q, muscle = '') {
  const big = toBigFilter(muscle);
  if (big === NO_GROUP) return q.is('big_group', null);
  if (big) return q.eq('big_group', big);
  return q;
}

/**
 * Global + own (+ trainer's, for clients) exercises visible under RLS, by name
 * and optionally by muscle group (`muscle` = code or NO_GROUP).
 * @param {any} sb @param {string} [query]
 * @param {{ limit?: number, offset?: number, muscle?: string }} [page]
 */
export async function listExercises(sb, query = '', { limit = 100, offset = 0, muscle = '' } = {}) {
  return unwrap(await searchExercises((f) => {
    const q = withMuscleFilter(sb.from('exercises').select('*').eq('is_archived', false), muscle).order('name').range(offset, offset + limit - 1);
    return f ? q.or(f) : q;
  }, query));
}

/**
 * Number of exercises listExercises would page through.
 * @param {any} sb @param {string} [query] @param {{ muscle?: string }} [filter]
 */
export async function countExercises(sb, query = '', { muscle = '' } = {}) {
  const res = await searchExercises((f) => {
    const q = withMuscleFilter(sb.from('exercises').select('id', { count: 'exact', head: true }).eq('is_archived', false), muscle);
    return f ? q.or(f) : q;
  }, query);
  unwrap(res);
  return res.count ?? 0;
}

/**
 * The caller's draft workout (the one the catalogue «+» adds to), with its
 * exercises in order (and their sets/reps/notes), or null if there is none yet.
 * @param {any} sb
 * @returns {Promise<{ id: string, title: string, items: Array<{ id: string, exercise_id: string, position: number, name: string,
 *   sets: number | null, reps: number | null, notes: string | null, own: boolean }> } | null>}
 */
export async function getDraftWorkout(sb) {
  const tpl = unwrap(await sb.from('workout_templates')
    .select('id, title, workout_template_exercises(id, exercise_id, position, target_sets, target_reps, notes, exercises(name, owner_id))')
    .eq('is_draft', true)
    .maybeSingle());
  if (!tpl) return null;
  return { id: tpl.id, title: tpl.title, items: templateItems(tpl) };
}

/** @param {any} tpl */
function templateItems(tpl) {
  return (tpl.workout_template_exercises || [])
    .map((/** @type {any} */ x) => ({
      id: x.id, exercise_id: x.exercise_id, position: x.position, name: x.exercises?.name ?? '',
      sets: x.target_sets ?? null, reps: x.target_reps ?? null, notes: x.notes ?? null, own: !!x.exercises?.owner_id,
    }))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.position - b.position);
}

/**
 * «Собрать тренировку»: the draft becomes a saved workout with this title
 * (an empty title gets a dated default). The draft is then empty.
 * @param {any} sb @param {string} [title]
 * @returns {Promise<{ template_id: string, title: string, exercises: number }>}
 */
export async function buildWorkoutFromDraft(sb, title = '') {
  return unwrap(await sb.rpc('build_workout_from_draft', { p_title: title }));
}

/**
 * The caller's saved (non-draft) workouts, newest first, with exercises.
 * @param {any} sb @param {number} [limit]
 */
export async function listSavedWorkouts(sb, limit = 5) {
  const rows = unwrap(await sb.from('workout_templates')
    .select('id, title, updated_at, workout_template_exercises(id, exercise_id, position, target_sets, target_reps, notes, exercises(name, owner_id))')
    .eq('is_draft', false).eq('is_archived', false)
    .order('updated_at', { ascending: false }).limit(limit));
  return rows.map((/** @type {any} */ t) => ({ id: t.id, title: t.title, updated_at: t.updated_at, items: templateItems(t) }));
}

/**
 * Checks the «Создать своё упражнение» form; returns cleaned values or throws
 * an Error with a Russian message for the user.
 * @param {{ name?: unknown, sets?: unknown, reps?: unknown, notes?: unknown, groups?: unknown }} f
 * @returns {{ name: string, sets: number | null, reps: number | null, notes: string | null, groups: string[] }}
 */
export function validateOwnExercise(f) {
  const name = String(f.name ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 2) throw new Error('Введите название упражнения (минимум 2 символа).');
  if (name.length > 120) throw new Error('Название слишком длинное (до 120 символов).');
  /** @param {unknown} v @param {number} max @param {string} what */
  const int = (v, max, what) => {
    const t = String(v ?? '').trim();
    if (!t) return null;
    const n = Number(t);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${what}: целое число от 1 до ${max}.`);
    return n;
  };
  const sets = int(f.sets, 50, 'Подходы');
  const reps = int(f.reps, 1000, 'Повторы');
  const notes = String(f.notes ?? '').trim() || null;
  if (notes && notes.length > 1000) throw new Error('Заметка слишком длинная (до 1000 символов).');
  const groups = normalizeGroups(f.groups);
  return { name, sets, reps, notes, groups };
}

/**
 * The owner's exercise with exactly this name (case-insensitive), or null.
 * Lets the UI refuse a duplicate before calling the server (which also refuses it).
 * @param {any} sb @param {string} ownerId @param {string} name
 */
export async function findOwnExercise(sb, ownerId, name) {
  const pattern = name.replace(/\s+/g, ' ').trim().replace(/[\\%_]/g, (c) => '\\' + c);
  const rows = unwrap(await sb.from('exercises').select('id, name').eq('owner_id', ownerId).ilike('name', pattern).limit(1));
  return rows?.[0] ?? null;
}

/**
 * Saves an exercise in the caller's personal catalogue (trainers only; the
 * server refuses an exact duplicate name with code 23505).
 * Muscle groups are sent only when picked, so the call also works against a
 * server without the muscle-group migration.
 * @param {any} sb @param {{ name?: unknown, sets?: unknown, reps?: unknown, notes?: unknown, groups?: unknown }} f
 */
export async function createOwnExercise(sb, f) {
  const v = validateOwnExercise(f);
  /** @type {Record<string, unknown>} */
  const args = { p_name: v.name, p_sets: v.sets, p_reps: v.reps, p_notes: v.notes };
  if (v.groups.length) args.p_muscle_groups = v.groups;
  return unwrap(await sb.rpc('create_own_exercise', args));
}

/**
 * Sets the muscle groups of one of the caller's own exercises (RLS: owner only;
 * at most 3, the first is the main group). Returns the updated row.
 * @param {any} sb @param {string} exerciseId @param {unknown} groups
 */
export async function setOwnExerciseGroups(sb, exerciseId, groups) {
  const codes = normalizeGroups(groups);
  return unwrap(await sb.from('exercises').update({ muscle_groups: codes }).eq('id', exerciseId)
    .not('owner_id', 'is', null).select().single());
}

/**
 * Раунд 4, п. 3 (v1.22.0): sets / clears the «Видео-пример» link of one of the caller's own exercises
 * (RLS: owner only; the server keeps https and 500 characters). Returns the updated row.
 * @param {any} sb @param {string} exerciseId @param {string} url
 */
export async function setOwnExerciseVideo(sb, exerciseId, url) {
  const v = String(url || '').trim() || null;
  return unwrap(await sb.from('exercises').update({ video_url: v }).eq('id', exerciseId)
    .not('owner_id', 'is', null).select().single());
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
 * «Избранные упражнения»: the caller's favourite exercises with `use_count`
 * (how many times each was placed in the caller's saved workouts), most used first.
 * @param {any} sb
 * @returns {Promise<Array<{ id: string, name: string, name_en: string | null, muscle_group: string | null, muscle_groups?: string[] | null, equipment: string | null,
 *   owner_id: string | null, default_sets: number | null, default_reps: number | null, default_notes: string | null,
 *   use_count: number, favorited_at: string }>>}
 */
export async function listFavoriteExercises(sb) {
  return unwrap(await sb.rpc('list_favorite_exercises')) || [];
}

/**
 * ★ on a catalogue card: adds (`favorite` = true) or removes an exercise from favourites.
 * @param {any} sb @param {string} exerciseId @param {boolean} favorite
 * @returns {Promise<{ exercise_id: string, favorite: boolean }>}
 */
export async function setFavoriteExercise(sb, exerciseId, favorite) {
  return unwrap(await sb.rpc('set_favorite_exercise', { p_exercise_id: exerciseId, p_favorite: !!favorite }));
}

/**
 * «Собрать тренировку» from exercises picked in favourites (in this order).
 * Favourites are not changed. An empty title gets a dated default.
 * @param {any} sb @param {string} title @param {string[]} exerciseIds
 * @returns {Promise<{ template_id: string, title: string, exercises: number }>}
 */
export async function buildWorkoutFromExercises(sb, title, exerciseIds) {
  if (!exerciseIds?.length) throw new Error('Отметьте хотя бы одно упражнение');
  return unwrap(await sb.rpc('build_workout_from_exercises', { p_title: title ?? '', p_exercise_ids: exerciseIds }));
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
