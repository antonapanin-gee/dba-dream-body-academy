// @ts-check
// DBA-M05 assignment flow from the client card (step C): the trainer picks
// one of their saved templates and a date; the assignment itself is the
// existing create_session_from_template snapshot mechanism (assignWorkout).
import { videoUrlProblem } from './exercise-video.js';
import { assignWorkout, listMyTemplates } from './workouts.js';

/**
 * The trainer's saved workouts that can be assigned: non-draft templates
 * with at least one exercise, newest first.
 * @param {any} sb
 * @returns {Promise<Array<{ id: string, title: string, exercises: number }>>}
 */
export async function listAssignableTemplates(sb) {
  const templates = await listMyTemplates(sb);
  return (templates || [])
    .filter((/** @type {any} */ t) => !t.is_draft)
    .map((/** @type {any} */ t) => ({
      id: t.id,
      title: t.title,
      exercises: (t.workout_template_exercises || []).length,
    }))
    .filter((t) => t.exercises > 0);
}

/**
 * Assign a template to a client on a date (snapshot session).
 * @param {any} sb @param {{ templateId: string, clientId: string, scheduledOn: string }} p
 * @returns {Promise<string>} the created session id
 */
export async function assignTemplate(sb, { templateId, clientId, scheduledOn }) {
  if (!templateId) throw new Error('Выберите тренировку');
  if (!clientId) throw new Error('Не указан клиент');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledOn || '')) throw new Error('Укажите дату тренировки');
  return assignWorkout(sb, { templateId, clientId, scheduledOn });
}

/**
 * Convert constructor-draft exercises (the index.html workout constructor
 * keeps free-text strings) into createWorkoutTemplate rows. Every exercise
 * must come from the catalogue (exerciseId): a template row cannot exist
 * without a catalogue exercise, so a hand-typed exercise is refused with a
 * message the trainer can act on.
 * @param {Array<{ exerciseId?: string, name?: string, sets?: string, reps?: string, weight?: string, note?: string, recommendation?: string, videoUrl?: string }>} draft
 * @returns {Array<{ exercise_id: string, target_sets: number, target_reps: number | null, target_weight_kg: number | null, notes: string | null, recommendation?: string, video_url?: string }>}
 */
export function templatePayloadFromDraftExercises(draft) {
  const items = (draft || []).filter((e) => (e.name || '').trim());
  if (!items.length) throw new Error('Добавьте хотя бы одно упражнение');
  return items.map((e) => {
    if (!e.exerciseId) {
      throw new Error(`Упражнение «${(e.name || '').trim()}» не выбрано из каталога — для назначения клиенту соберите тренировку из каталога упражнений`);
    }
    const sets = parseCount(e.sets, 'подходов', 1, 50) ?? 3;
    const reps = parseCount(e.reps, 'повторений', 1, 1000);
    const weight = parseWeight(e.weight);
    // DBA-M05 правка 3(в): the per-exercise advice for the client; sent only when
    // filled, so the payload stays valid for older databases.
    const recommendation = (e.recommendation || '').trim();
    if (recommendation.length > 1000) throw new Error(`Рекомендация к «${(e.name || '').trim()}» — не больше 1000 символов`);
    // Раунд 4, п. 3 (v1.22.0): «Видео-пример» — sent only when filled, like the recommendation.
    const videoUrl = (e.videoUrl || '').trim();
    const videoProblem = videoUrlProblem(videoUrl);
    if (videoProblem) throw new Error(`${videoProblem} (упражнение «${(e.name || '').trim()}»)`);
    return {
      exercise_id: e.exerciseId,
      target_sets: sets,
      target_reps: reps,
      target_weight_kg: weight,
      notes: (e.note || '').trim() || null,
      ...(recommendation ? { recommendation } : {}),
      ...(videoUrl ? { video_url: videoUrl } : {}),
    };
  });
}

/** @param {string | undefined} value @param {string} label @param {number} min @param {number} max */
function parseCount(value, label, min, max) {
  const text = (value || '').trim();
  if (!text) return null;
  if (!/^\d+$/.test(text)) throw new Error(`Число ${label} должно быть целым: «${text}»`);
  const n = Number(text);
  if (n < min || n > max) throw new Error(`Число ${label} должно быть от ${min} до ${max}: «${text}»`);
  return n;
}

/** @param {string | undefined} value */
function parseWeight(value) {
  // The constructor's placeholder is «60 кг»: a trailing «кг» / «kg» is fine.
  const text = (value || '').trim().replace(/\s*(кг|kg)\.?$/i, '').replace(',', '.');
  if (!text) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0 || n > 1000) throw new Error(`Вес должен быть от 0 до 1000 кг: «${value}»`);
  return n;
}
