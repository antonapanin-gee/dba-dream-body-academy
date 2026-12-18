// @ts-check
// DBA-M06/M08/M12 (правка 3, владелец 2026-12-18): the client RUNS a workout.
// Every exercise opens its own screen: the trainer's plan, the trainer's
// recommendation, «В прошлый раз» (the last fact of the same exercise), a
// fact field per set and a rest timer. A ticked set is saved at once
// (session_sets, RLS: the client's own session), so nothing is lost on
// reload. «Завершить тренировку» sends the questionnaire through
// complete_my_session (migration 20261218110000); a trigger notifies the
// active trainer. Pure helpers are exported for tests and the views.
import { unwrap } from './client.js';

/** Rest presets between sets, seconds (owner: 60 / 90 / 120). */
export const REST_PRESETS = Object.freeze([60, 90, 120]);
export const DEFAULT_REST = 90;
export const NOTES_MAX = 2000;
/** «В следующий раз» answers of the questionnaire. */
export const NEXT_LOAD = Object.freeze([
  { value: 'easier', label: 'Легче' },
  { value: 'same', label: 'Так же' },
  { value: 'harder', label: 'Тяжелее' },
]);

/** @param {unknown} v */
export function restPreset(v) {
  const n = Number(v);
  return REST_PRESETS.includes(n) ? n : DEFAULT_REST;
}

/** «1:30» for 90 seconds. @param {number} seconds */
export function formatRest(seconds) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The rest timer at a moment: how much is left and whether it ran out.
 * Pure (time is passed in), so the screen can redraw it every second.
 * @param {{ endsAt: number | null, duration: number }} timer @param {number} now ms
 */
export function restTimerState(timer, now) {
  if (!timer || !timer.endsAt) return { running: false, done: false, remaining: 0, text: formatRest(timer?.duration || 0) };
  const remaining = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
  return { running: remaining > 0, done: remaining === 0, remaining, text: formatRest(remaining) };
}

/**
 * Parse what the client typed for one set. Empty = not given. Comma or dot
 * decimals for the weight (step 0.25 kg like the database allows any).
 * @param {{ reps?: string | number | null, weight?: string | number | null }} input
 * @returns {{ reps: number | null, weight_kg: number | null }}
 */
export function parseSetFact(input) {
  const raw = (/** @type {unknown} */ v) => (v === null || v === undefined ? '' : String(v).trim().replace(',', '.'));
  const r = raw(input?.reps), w = raw(input?.weight);
  /** @type {number | null} */
  let reps = null;
  /** @type {number | null} */
  let weight = null;
  if (r) {
    reps = Number(r);
    if (!Number.isInteger(reps) || reps < 0 || reps > 1000) throw new Error('Повторы — целое число от 0 до 1000');
  }
  if (w) {
    weight = Number(w);
    if (!Number.isFinite(weight) || weight < 0 || weight > 1000) throw new Error('Вес — число от 0 до 1000 кг');
    weight = Math.round(weight * 100) / 100;
  }
  return { reps, weight_kg: weight };
}

/**
 * The fact to save when the client ticks a set: what was typed, and for an
 * empty field the trainer's plan (ticking without typing = done as planned).
 * @param {{ target_reps: any, target_weight_kg: any }} set
 * @param {{ reps?: string | number | null, weight?: string | number | null }} [input]
 */
export function factForTick(set, input = {}) {
  const blank = (/** @type {unknown} */ v) => v === null || v === undefined || String(v).trim() === '';
  return parseSetFact({
    reps: blank(input.reps) ? set?.target_reps ?? null : input.reps,
    weight: blank(input.weight) ? set?.target_weight_kg ?? null : input.weight,
  });
}

/**
 * Done sets of one exercise: «2 из 3».
 * @param {{ sets: Array<{ is_completed: boolean }> }} ex
 */
export function exerciseProgress(ex) {
  const total = ex?.sets?.length || 0;
  const done = (ex?.sets || []).filter((s) => s.is_completed).length;
  return { done, total, complete: total > 0 && done === total };
}

/**
 * Totals of the whole workout for the screen and the finish button.
 * @param {{ exercises: Array<{ sets: Array<{ is_completed: boolean }> }> }} detail
 */
export function sessionProgress(detail) {
  let done = 0, total = 0, exercisesDone = 0;
  for (const e of detail?.exercises || []) {
    const p = exerciseProgress(e);
    done += p.done; total += p.total;
    if (p.complete) exercisesDone += 1;
  }
  return { done, total, exercisesDone, exercises: detail?.exercises?.length || 0 };
}

/**
 * The client may log sets and finish while the workout is planned or running.
 * @param {{ status: string } | null | undefined} detail
 */
export function canRunSession(detail) {
  return !!detail && (detail.status === 'planned' || detail.status === 'in_progress');
}

/**
 * Neighbours of an exercise in the workout (for «← / →» on its screen).
 * @param {{ exercises: Array<{ id: string }> }} detail @param {string} exerciseId
 */
export function exerciseNeighbours(detail, exerciseId) {
  const list = detail?.exercises || [];
  const i = list.findIndex((e) => e.id === exerciseId);
  return {
    index: i,
    prev: i > 0 ? list[i - 1].id : null,
    next: i >= 0 && i < list.length - 1 ? list[i + 1].id : null,
  };
}

/**
 * The questionnaire problem shown before the call, or '' when it is fine.
 * @param {{ energy?: unknown, fatigue?: unknown, nextLoad?: unknown, notes?: unknown }} q
 */
export function questionnaireProblem(q) {
  const scale = (/** @type {unknown} */ v) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 5 && v !== '' && v !== null && v !== undefined;
  if (!scale(q?.energy)) return 'Оцените энергию от 1 до 5';
  if (!scale(q?.fatigue)) return 'Оцените усталость от 1 до 5';
  if (!NEXT_LOAD.some((o) => o.value === q?.nextLoad)) return 'Выберите, какой нагрузка должна быть в следующий раз';
  if (String(q?.notes ?? '').trim().length > NOTES_MAX) return `Комментарий — не больше ${NOTES_MAX} символов`;
  return '';
}

/** @param {any} err @param {string} fallback */
function readable(err, fallback) {
  const code = err?.cause?.code || err?.code || '';
  if (code === '42501') return 'Отмечать подходы и завершать тренировку может только клиент, которому она назначена';
  if (code === '55000') return 'Тренировка уже завершена или отменена';
  if (code === '22023' && /at least one set/i.test(err?.message || '')) return 'Отметьте хотя бы один выполненный подход';
  return fallback + ': ' + (err?.message || String(err));
}

/** @param {any} err @param {string} fallback */
function rethrow(err, fallback) {
  const e = new Error(readable(err, fallback));
  /** @type {any} */ (e).cause = err;
  return e;
}

/**
 * Mark the workout as started (first ticked set). Planned only — a running
 * workout is left as it is.
 * @param {any} sb @param {{ id: string, status: string }} detail
 */
export async function startMySession(sb, detail) {
  if (!detail || detail.status !== 'planned') return detail?.status || '';
  try {
    const row = unwrap(await sb.from('workout_sessions').update({ status: 'in_progress' })
      .eq('id', detail.id).eq('status', 'planned').select('id, status').maybeSingle());
    return row?.status || 'in_progress';
  } catch (err) {
    throw rethrow(err, 'Не удалось начать тренировку');
  }
}

/**
 * Save the fact of one set — what the client did — and tick or untick it.
 * @param {any} sb
 * @param {{ setId: string, reps?: string | number | null, weight?: string | number | null, done?: boolean }} p
 */
export async function saveSetFact(sb, { setId, reps, weight, done = true }) {
  if (!setId) throw new Error('Не указан подход');
  const fact = parseSetFact({ reps, weight: typeof weight === 'number' ? String(weight) : weight });
  try {
    return unwrap(await sb.from('session_sets')
      .update({ ...fact, is_completed: !!done })
      .eq('id', setId)
      .select('id, set_number, reps, weight_kg, is_completed').single());
  } catch (err) {
    throw rethrow(err, 'Не удалось сохранить подход');
  }
}

/**
 * Finish the workout with the questionnaire. One call: the database checks
 * the owner, the status, the ranges and that at least one set is ticked.
 * @param {any} sb
 * @param {{ sessionId: string, energy: unknown, fatigue: unknown, nextLoad: unknown, notes?: string }} p
 * @returns {Promise<{ session_id: string, completed_sets: number }>}
 */
export async function completeMySession(sb, { sessionId, energy, fatigue, nextLoad, notes = '' }) {
  if (!sessionId) throw new Error('Не указана тренировка');
  const problem = questionnaireProblem({ energy, fatigue, nextLoad, notes });
  if (problem) throw new Error(problem);
  try {
    return unwrap(await sb.rpc('complete_my_session', {
      p_session_id: sessionId,
      p_energy: Number(energy),
      p_fatigue: Number(fatigue),
      p_next_load: nextLoad,
      p_notes: String(notes || '').trim() || null,
    }));
  } catch (err) {
    throw rethrow(err, 'Не удалось завершить тренировку');
  }
}

/**
 * @typedef {{ on: string | null, done_at: string | null,
 *   sets: Array<{ set_number: number, reps: number | null, weight_kg: number | null }> }} LastFact
 */

/**
 * «В прошлый раз»: the client's last completed sets of the same catalogue
 * exercise in another workout, or null.
 * @param {any} sb @param {string} sessionExerciseId
 * @returns {Promise<LastFact | null>}
 */
export async function getLastExerciseFact(sb, sessionExerciseId) {
  if (!sessionExerciseId) return null;
  const raw = unwrap(await sb.rpc('get_last_exercise_fact', { p_session_exercise_id: sessionExerciseId }));
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sets) || !raw.sets.length) return null;
  return {
    on: raw.on ?? null,
    done_at: raw.done_at ?? null,
    sets: raw.sets.map((/** @type {any} */ s) => ({
      set_number: Number(s.set_number) || 0,
      reps: s.reps === null || s.reps === undefined ? null : Number(s.reps),
      weight_kg: s.weight_kg === null || s.weight_kg === undefined ? null : Number(s.weight_kg),
    })).sort((/** @type {any} */ a, /** @type {any} */ b) => a.set_number - b.set_number),
  };
}
