// @ts-check
// DBA-M06 (owner-approved 2026-12-17, task 3): open an ASSIGNED workout from
// the client card and edit it in place. Reading uses plain selects under RLS
// (the client and their active trainer see the session); saving is one call
// to update_assigned_session (migration 20261218090000), which replaces the
// title, date and exercise list of the SAME session — never a copy.
import { unwrap } from './client.js';
import { templatePayloadFromDraftExercises } from './trainee-assign.js';

// DBA-M06 (правка 3): set ids (the client logs the fact per set) and the
// post-workout questionnaire (migration 20261218110000).
// Раунд 3, этап 2 (M17): scheduled_at — the start time (migration 20261220110000).
const DETAIL_SELECT = 'id, title, scheduled_on, scheduled_at, status, client_id, trainer_id, source, completed_at, '
  + 'energy_level, fatigue_level, next_load, client_notes, perceived_effort, reviewed_at, '
  + 'session_exercises(id, exercise_id, name, position, notes, recommendation, video_url, exercises(video_url), '
  + 'session_sets(id, set_number, target_reps, target_weight_kg, reps, weight_kg, rpe, is_completed))';

/**
 * @typedef {{ id?: string, set_number: number, target_reps: number | null, target_weight_kg: number | string | null,
 *   reps: number | null, weight_kg: number | string | null, rpe?: number | null, is_completed: boolean }} SessionSet
 * @typedef {{ id: string, exercise_id: string | null, name: string, position: number, notes: string | null,
 *   recommendation: string | null, video_url?: string | null, catalogue_video_url?: string | null, sets: SessionSet[] }} SessionExercise
 * @typedef {{ id: string, title: string, scheduled_on: string | null, scheduled_at?: string | null, status: string, client_id: string,
 *   trainer_id: string | null, source?: 'trainer' | 'client', exercises: SessionExercise[], completed_at?: string | null,
 *   feedback?: SessionFeedback | null, reviewed_at?: string | null }} SessionDetail
 * @typedef {{ energy: number | null, fatigue: number | null, next_load: string | null, notes: string | null, effort?: number | null }} SessionFeedback
 */

/**
 * Normalise a raw workout_sessions row with embedded exercises and sets:
 * exercises by position, sets by number, arrays always present.
 * @param {any} row
 * @returns {SessionDetail}
 */
export function normalizeSessionDetail(row) {
  const r = row && typeof row === 'object' ? row : {};
  const exercises = (Array.isArray(r.session_exercises) ? r.session_exercises : [])
    .map((/** @type {any} */ e) => ({
      id: e.id,
      exercise_id: e.exercise_id ?? null,
      name: String(e.name ?? ''),
      position: Number(e.position) || 0,
      notes: e.notes ?? null,
      recommendation: e.recommendation ?? null,
      video_url: e.video_url ?? null,
      catalogue_video_url: e.exercises?.video_url ?? null,
      sets: (Array.isArray(e.session_sets) ? e.session_sets : [])
        .map((/** @type {any} */ s) => ({
          ...(s.id ? { id: String(s.id) } : {}),
          set_number: Number(s.set_number) || 0,
          target_reps: s.target_reps ?? null,
          target_weight_kg: s.target_weight_kg ?? null,
          reps: s.reps ?? null,
          weight_kg: s.weight_kg ?? null,
          // раунд 4: how hard the set was (RPE 1..10, 0.5 steps), null when not rated.
          rpe: s.rpe === null || s.rpe === undefined ? null : Number(s.rpe),
          is_completed: !!s.is_completed,
        }))
        .sort((a, b) => a.set_number - b.set_number),
    }))
    .sort((a, b) => a.position - b.position);
  return {
    id: r.id,
    title: String(r.title ?? ''),
    scheduled_on: r.scheduled_on ?? null,
    scheduled_at: r.scheduled_at ?? null,
    status: String(r.status ?? ''),
    client_id: r.client_id,
    trainer_id: r.trainer_id ?? null,
    // правка 2: who made it — the trainer (assigned) or the client (own); older rows = trainer.
    source: r.source === 'client' ? 'client' : 'trainer',
    exercises,
    completed_at: r.completed_at ?? null,
    feedback: normalizeFeedback(r),
    // раунд 4 (DBA-M20): when the trainer marked the finished workout «Разобрано» (null = not yet).
    reviewed_at: r.reviewed_at ?? null,
  };
}

/**
 * The client's post-workout questionnaire, or null when it was never filled.
 * @param {any} r
 * @returns {SessionFeedback | null}
 */
function normalizeFeedback(r) {
  const n = (/** @type {any} */ v) => (v === null || v === undefined ? null : Number(v));
  const fb = { energy: n(r.energy_level), fatigue: n(r.fatigue_level), next_load: r.next_load ?? null, notes: r.client_notes ?? null,
    effort: n(r.perceived_effort) };
  return fb.energy === null && fb.fatigue === null && !fb.next_load && !fb.notes && fb.effort === null ? null : fb;
}

/**
 * One assigned workout with its exercises and sets. Throws a readable error
 * when the session does not exist or is not visible to the caller.
 * @param {any} sb @param {string} sessionId
 * @returns {Promise<SessionDetail>}
 */
export async function getSessionDetail(sb, sessionId) {
  if (!sessionId) throw new Error('Не указана тренировка');
  const row = unwrap(await sb.from('workout_sessions').select(DETAIL_SELECT).eq('id', sessionId).maybeSingle());
  if (!row) throw new Error('Тренировка не найдена или недоступна');
  return normalizeSessionDetail(row);
}

/**
 * A workout may be edited while it has not been started: status «planned»
 * and no completed set. Who edits (правка 2): the trainer — workouts assigned
 * by a trainer; the client — only their own. The database checks the same.
 * @param {SessionDetail | null | undefined} detail
 * @param {'trainer' | 'client'} [viewer]
 */
export function canEditSession(detail, viewer = 'trainer') {
  if (!detail || detail.status !== 'planned') return false;
  if ((detail.source === 'client') !== (viewer === 'client')) return false;
  return !detail.exercises.some((e) => e.sets.some((s) => s.is_completed));
}

/** @param {unknown} v */
const numText = (v) => (v === null || v === undefined || v === '' ? '' : String(Number(v)));

/**
 * Session -> the workout constructor's draft (index.html keeps free-text
 * strings). Sets = number of set rows; reps / weight from the first set
 * ([ASSUMPTION] sessions built from templates are uniform; on save every set
 * gets the same target). A row whose catalogue exercise was deleted keeps
 * its name (keptName) so it can be saved again unchanged.
 * @param {SessionDetail} detail
 */
export function sessionToDraft(detail) {
  const exercises = detail.exercises.map((e) => {
    const first = e.sets[0];
    /** @type {{ name: string, sets: string, reps: string, weight: string, note: string, recommendation: string, videoUrl: string, exerciseId?: string, keptName?: string }} */
    const block = {
      name: e.name,
      sets: e.sets.length ? String(e.sets.length) : '',
      reps: first ? numText(first.target_reps) : '',
      weight: first ? numText(first.target_weight_kg) : '',
      note: e.notes || '',
      recommendation: e.recommendation || '',
      videoUrl: e.video_url || '',
    };
    if (e.exercise_id) block.exerciseId = e.exercise_id;
    else block.keptName = e.name;
    return block;
  });
  return { title: detail.title, scheduledOn: detail.scheduled_on || '', exercises };
}

/**
 * Constructor draft -> update_assigned_session exercises. Catalogue
 * exercises only (same rule and message as the assign flow), except an
 * unchanged row whose catalogue exercise was deleted.
 * @param {Array<{ exerciseId?: string, keptName?: string, name?: string, sets?: string, reps?: string, weight?: string, note?: string, recommendation?: string, videoUrl?: string }>} draft
 */
export function sessionPayloadFromDraft(draft) {
  const items = (draft || []).filter((e) => (e.name || '').trim());
  if (!items.length) throw new Error('Добавьте хотя бы одно упражнение');
  if (items.length > 50) throw new Error('В тренировке может быть не больше 50 упражнений');
  return items.map((e) => {
    const name = (e.name || '').trim();
    const kept = !e.exerciseId && !!e.keptName && e.keptName.trim().toLowerCase() === name.toLowerCase();
    const [row] = templatePayloadFromDraftExercises([kept ? { ...e, exerciseId: 'kept' } : e]);
    const payload = {
      exercise_id: kept ? null : row.exercise_id,
      sets: row.target_sets,
      reps: row.target_reps,
      weight_kg: row.target_weight_kg,
      notes: row.notes,
      ...(row.recommendation ? { recommendation: row.recommendation } : {}),
      ...(row.video_url ? { video_url: row.video_url } : {}),
    };
    return kept ? { ...payload, name } : payload;
  });
}

/** @param {any} err */
function readableError(err) {
  const code = err?.cause?.code || err?.code || '';
  const msg = String(err?.cause?.message || err?.message || '');
  if (code === '42501' && /client created/.test(msg)) return 'Клиент создал эту тренировку сам — редактировать её может только он';
  if (code === '42501' && /only a client/.test(msg)) return 'Свою тренировку может создать только клиент';
  if (code === '42501') return 'Редактировать тренировку может только активный тренер клиента';
  if (code === '55000') return 'Тренировка уже начата или выполнена — редактировать её нельзя';
  if (code === 'P0002') return 'Упражнение не найдено в каталоге — выберите его из списка подсказок';
  return 'Не удалось сохранить тренировку: ' + (err?.message || String(err));
}

/**
 * Save the edited workout into the SAME assigned session.
 * @param {any} sb
 * @param {{ sessionId: string, title: string, scheduledOn?: string, exercises: any[] }} p
 * @returns {Promise<{ session_id: string, title: string, exercises: number }>}
 */
export async function updateAssignedSession(sb, { sessionId, title, scheduledOn = '', exercises }) {
  if (!sessionId) throw new Error('Не указана тренировка');
  const t = (title || '').trim().replace(/\s+/g, ' ');
  if (!t) throw new Error('Введите название тренировки');
  if (t.length > 120) throw new Error('Название тренировки — не больше 120 символов');
  if (scheduledOn && !/^\d{4}-\d{2}-\d{2}$/.test(scheduledOn)) throw new Error('Дата тренировки указана неверно');
  const payload = sessionPayloadFromDraft(exercises);
  try {
    return unwrap(await sb.rpc('update_assigned_session', {
      p_session_id: sessionId,
      p_title: t,
      p_scheduled_on: scheduledOn || null,
      p_exercises: payload,
    }));
  } catch (err) {
    const e = new Error(readableError(err));
    /** @type {any} */ (e).cause = err;
    throw e;
  }
}

/**
 * правка 2: the client creates their OWN workout on a date (also «Повторить»:
 * the constructor is pre-filled from an earlier workout). One call to
 * create_my_session; the database sets source = client.
 * @param {any} sb
 * @param {{ title: string, scheduledOn?: string, exercises: any[] }} p
 * @returns {Promise<{ session_id: string, title: string, exercises: number }>}
 */
export async function createMySession(sb, { title, scheduledOn = '', exercises }) {
  const t = (title || '').trim().replace(/\s+/g, ' ');
  if (!t) throw new Error('Введите название тренировки');
  if (t.length > 120) throw new Error('Название тренировки — не больше 120 символов');
  if (scheduledOn && !/^\d{4}-\d{2}-\d{2}$/.test(scheduledOn)) throw new Error('Дата тренировки указана неверно');
  const payload = sessionPayloadFromDraft(exercises).map((e) => {
    const { name, ...rest } = /** @type {any} */ (e);
    return rest; // a new workout has no «kept» rows: catalogue exercises only
  });
  try {
    return unwrap(await sb.rpc('create_my_session', { p_title: t, p_scheduled_on: scheduledOn || null, p_exercises: payload }));
  } catch (err) {
    const e = new Error(readableError(err).replace('Не удалось сохранить тренировку', 'Не удалось создать тренировку'));
    /** @type {any} */ (e).cause = err;
    throw e;
  }
}

/**
 * «Повторить»: an earlier workout as a fresh constructor draft for a new date.
 * @param {SessionDetail} detail @param {string} day YYYY-MM-DD
 */
export function repeatDraft(detail, day) {
  const d = sessionToDraft(detail);
  return { ...d, scheduledOn: day, exercises: d.exercises.filter((e) => !e.keptName) };
}
