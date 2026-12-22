// @ts-check
// Раунд 5, DBA-M16, v1.25.0 (флаг packageTemplates): «Мои тренировки» и «Мои пакеты» в базе.
// Services over workout_templates (save_workout_template) and package_templates (save / active /
// duplicate), the row → prototype-shape mappers index.html renders with, and the one-time move of the
// prototype's localStorage workouts and packages into the account (owner's В2: only workouts whose
// exercises all come from the catalogue; the rest is listed).
import { unwrap } from './client.js';
import { listMyTemplates } from './workouts.js';
import { templatePayloadFromDraftExercises } from './trainee-assign.js';

/**
 * @typedef {{ name: string, exerciseId?: string, sets: string, reps: string, weight: string, note: string, recommendation: string, videoUrl: string }} DraftExercise
 * @typedef {{ id: string, title: string, exercises: DraftExercise[] }} Workout
 * @typedef {{ id: string, name: string, workoutIds: string[], active: boolean, sessionsTotal: number, validDays: number | null, note: string }} PackageTemplate
 */

const missing = (/** @type {any} */ err) => !!err && ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(err.code);

/** «60.00» → «60», «62.50» → «62.5» (shown as «60 кг», like the prototype). @param {any} v */
function numText(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : String(v);
}

/**
 * A workout_templates row (with workout_template_exercises and exercises(name)) → the constructor shape.
 * @param {any} row @returns {Workout}
 */
export function workoutFromTemplate(row) {
  const items = [...(row?.workout_template_exercises || [])].sort((a, b) => (a.position || 0) - (b.position || 0));
  return {
    id: row.id,
    title: row.title || '',
    exercises: items.map((e) => ({
      name: e.exercises?.name || '',
      exerciseId: e.exercise_id,
      sets: e.target_sets ? String(e.target_sets) : '',
      reps: e.target_reps ? String(e.target_reps) : '',
      weight: numText(e.target_weight_kg) ? `${numText(e.target_weight_kg)} кг` : '',
      note: e.notes || '',
      recommendation: e.recommendation || '',
      videoUrl: e.video_url || '',
    })),
  };
}

/** A package_templates row (with package_template_workouts) → the «Мои пакеты» shape. @param {any} row @returns {PackageTemplate} */
export function packageFromRow(row) {
  const items = [...(row?.package_template_workouts || [])].sort((a, b) => (a.position || 0) - (b.position || 0));
  return {
    id: row.id,
    name: row.title || '',
    workoutIds: items.map((w) => w.workout_template_id),
    active: row.is_active !== false,
    sessionsTotal: Number(row.sessions_total) || items.length,
    validDays: row.valid_days ?? null,
    note: row.note || '',
  };
}

/** A readable message for the template errors. @param {any} err */
export function templateErrorMessage(err) {
  const code = err?.cause?.code || err?.code;
  if (code === '42501') return 'Нет доступа: тренировки и пакеты может менять только их автор-тренер; упражнения — только из вашего каталога.';
  if (code === '23514' || code === '22P02') return 'Проверьте числа: подходы 1–50, повторения 1–1000, вес 0–1000 кг.';
  if (code === '22023') return err?.cause?.message || err?.message || 'Проверьте поля';
  return err?.message || String(err);
}

/** @param {any} err @returns {never} */
function rethrow(err) {
  const e = new Error(templateErrorMessage(err));
  /** @type {any} */ (e).cause = err?.cause || err;
  throw e;
}

/** «Мои тренировки» from the database (not archived, not the constructor's draft), newest first. @param {any} sb @returns {Promise<Workout[]>} */
export async function listWorkouts(sb) {
  return (await listMyTemplates(sb) || []).filter((/** @type {any} */ t) => !t.is_draft).map(workoutFromTemplate);
}

/**
 * Create (id = null) or replace a workout; the exercises must come from the catalogue.
 * @param {any} sb @param {{ id?: string | null, title: string, exercises: any[] }} p @returns {Promise<string>} the id
 */
export async function saveWorkout(sb, { id = null, title, exercises }) {
  const payload = templatePayloadFromDraftExercises(exercises); // throws a readable message for hand-typed exercises
  try {
    return unwrap(await sb.rpc('save_workout_template', { p_id: id, p_title: title, p_exercises: payload }));
  } catch (err) { return rethrow(err); }
}

/** «Мои пакеты»; null when the server has no package templates yet. @param {any} sb @returns {Promise<PackageTemplate[] | null>} */
export async function listPackages(sb) {
  const res = await sb.from('package_templates').select('*, package_template_workouts(position, workout_template_id)').order('updated_at', { ascending: false });
  if (missing(res?.error)) return null;
  return (unwrap(res) || []).map(packageFromRow);
}

/**
 * @param {any} sb
 * @param {{ id?: string | null, name: string, workoutIds: string[], sessionsTotal?: number | null, validDays?: number | null, note?: string }} p
 * @returns {Promise<string>}
 */
export async function savePackage(sb, { id = null, name, workoutIds, sessionsTotal = null, validDays = null, note = '' }) {
  try {
    return unwrap(await sb.rpc('save_package_template', {
      p_id: id, p_title: name, p_sessions_total: sessionsTotal, p_valid_days: validDays, p_note: note || null, p_workout_ids: workoutIds,
    }));
  } catch (err) { return rethrow(err); }
}

/** @param {any} sb @param {string} id @param {boolean} active @returns {Promise<boolean>} */
export async function setPackageActive(sb, id, active) {
  try { return unwrap(await sb.rpc('set_package_template_active', { p_id: id, p_active: active })); } catch (err) { return rethrow(err); }
}

/** @param {any} sb @param {string} id @returns {Promise<string>} the copy's id */
export async function duplicatePackage(sb, id) {
  try { return unwrap(await sb.rpc('duplicate_package_template', { p_id: id })); } catch (err) { return rethrow(err); }
}

// ------------------------------------------------------------------ form helpers

/**
 * The «Число занятий» / «Срок, дней» fields: '' = default (the number of workouts / no term).
 * @param {{ sessions?: string, days?: string, workouts: number }} f
 * @returns {{ sessionsTotal: number | null, validDays: number | null, problem: string }}
 */
export function packageFieldsFromForm({ sessions = '', days = '', workouts }) {
  const s = String(sessions).trim(), d = String(days).trim();
  const sessionsTotal = s ? Number(s) : null;
  const validDays = d ? Number(d) : null;
  if (sessionsTotal !== null && !(Number.isInteger(sessionsTotal) && sessionsTotal >= 1 && sessionsTotal <= 500)) return { sessionsTotal, validDays, problem: 'Число занятий — от 1 до 500' };
  if (validDays !== null && !(Number.isInteger(validDays) && validDays >= 1 && validDays <= 730)) return { sessionsTotal, validDays, problem: 'Срок — от 1 до 730 дней' };
  if (!workouts) return { sessionsTotal, validDays, problem: 'Добавьте в пакет хотя бы одну тренировку' };
  return { sessionsTotal, validDays, problem: '' };
}

/** @param {number} n @param {[string, string, string]} f */
const plural = (n, f) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? f[2] : b === 1 ? f[0] : b > 1 && b < 5 ? f[1] : f[2]; };

/** «8 занятий · 14 дней» / «8 занятий · без срока». @param {{ sessionsTotal: number, validDays: number | null }} p */
export function packageTermsText({ sessionsTotal, validDays }) {
  return `${sessionsTotal} ${plural(sessionsTotal, ['занятие', 'занятия', 'занятий'])} · ${validDays ? `${validDays} ${plural(validDays, ['день', 'дня', 'дней'])}` : 'без срока'}`;
}

// ------------------------------------------------------------------ move the prototype's data

/**
 * What can be moved from this browser: a workout moves when every exercise was picked from the catalogue
 * (has exerciseId); a package moves when all its workouts move. Nothing is deleted locally.
 * @param {{ workouts: any[], packages: any[] }} local
 * @returns {{ workouts: Array<{ local: any, ok: boolean }>, packages: Array<{ local: any, ok: boolean }>, movable: number }}
 */
export function importPlan({ workouts = [], packages = [] }) {
  const ws = (workouts || []).map((w) => {
    const ex = (w.exercises || []).filter((e) => e && !Array.isArray(e) && String(e.name || '').trim());
    return { local: w, ok: ex.length > 0 && ex.length === (w.exercises || []).length && ex.every((e) => !!e.exerciseId) };
  });
  const okIds = new Set(ws.filter((w) => w.ok).map((w) => w.local.id));
  const ps = (packages || []).map((p) => ({ local: p, ok: (p.workoutIds || []).length > 0 && p.workoutIds.every((/** @type {string} */ id) => okIds.has(id)) }));
  return { workouts: ws, packages: ps, movable: ws.filter((w) => w.ok).length };
}

/**
 * Move the prototype's workouts and packages into the account (each workout once, even when a package
 * repeats it). Returns what moved and what stayed in the browser.
 * @param {any} sb @param {{ workouts: any[], packages: any[] }} local
 */
export async function importFromBrowser(sb, local) {
  const plan = importPlan(local);
  /** @type {Record<string, string>} */
  const ids = {};
  const skippedWorkouts = plan.workouts.filter((w) => !w.ok).map((w) => String(w.local.title || ''));
  for (const w of plan.workouts.filter((x) => x.ok)) {
    try { ids[w.local.id] = await saveWorkout(sb, { title: w.local.title, exercises: w.local.exercises }); } catch { skippedWorkouts.push(String(w.local.title || '')); }
  }
  let packagesMoved = 0;
  const skippedPackages = [];
  for (const p of plan.packages) {
    const mapped = (p.local.workoutIds || []).map((/** @type {string} */ id) => ids[id]);
    if (!p.ok || mapped.some((x) => !x)) { skippedPackages.push(String(p.local.name || '')); continue; }
    try {
      const id = await savePackage(sb, { name: p.local.name, workoutIds: mapped });
      if (p.local.active === false) await setPackageActive(sb, id, false);
      packagesMoved += 1;
    } catch { skippedPackages.push(String(p.local.name || '')); }
  }
  return { workoutsMoved: Object.keys(ids).length, packagesMoved, skippedWorkouts, skippedPackages };
}

/** The «Перенести» result in words. @param {{ workoutsMoved: number, packagesMoved: number, skippedWorkouts: string[], skippedPackages: string[] }} r */
export function importResultText(r) {
  const moved = `Перенесено: ${r.workoutsMoved} ${plural(r.workoutsMoved, ['тренировка', 'тренировки', 'тренировок'])}, ${r.packagesMoved} ${plural(r.packagesMoved, ['пакет', 'пакета', 'пакетов'])}.`;
  const left = [
    r.skippedWorkouts.length ? `Тренировки с упражнениями не из каталога остались в браузере: ${r.skippedWorkouts.map((t) => `«${t}»`).join(', ')}.` : '',
    r.skippedPackages.length ? `Пакеты с такими тренировками остались в браузере: ${r.skippedPackages.map((t) => `«${t}»`).join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  return left ? `${moved} ${left}` : moved;
}
