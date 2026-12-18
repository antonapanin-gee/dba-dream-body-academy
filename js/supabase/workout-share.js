// @ts-check
// DBA-M09 / DBA-M06 правка 2(в) (owner-approved 2026-12-18): «Показать тренеру».
// The client shares their OWN workout in the direct thread with their active
// trainer: a text message (the card text) with messages.workout_session_id.
// The database (migration 20261218130000) allows it only for the sender's own
// workout and their active trainer; the trainer answers in the same thread.
import { unwrap } from './client.js';
import { sessionDateText } from './session-view.js';

/**
 * The message text of a shared workout: «Моя тренировка: «<название>» · <дата>».
 * @param {{ title?: string, scheduled_on?: string | null }} detail
 */
export function shareCardText(detail) {
  const title = String(detail?.title || '').trim() || 'Без названия';
  const day = detail?.scheduled_on ? ` · ${sessionDateText(detail.scheduled_on)}` : '';
  return `Моя тренировка: «${title}»${day}`.slice(0, 4000);
}

/**
 * Whether «Показать тренеру» can be pressed, and the hint when not.
 * @param {{ source?: string } | null | undefined} detail
 * @param {{ id?: string } | null | undefined} trainer the client's active trainer
 * @returns {{ can: boolean, hint: string }}
 */
export function shareState(detail, trainer) {
  if (!detail || detail.source !== 'client') return { can: false, hint: '' };
  if (!trainer?.id) return { can: false, hint: 'Показать тренировку можно, когда у вас есть тренер.' };
  return { can: true, hint: '' };
}

/** @param {any} err */
function readableError(err) {
  const msg = String(err?.message || err || '');
  if (err?.code === '42501' || /only the client|active trainer|row-level security/i.test(msg)) {
    return 'Показать можно только свою тренировку и только своему тренеру';
  }
  return `Не удалось отправить тренировку тренеру: ${msg}`;
}

/**
 * Open (or reuse) the direct thread with the trainer and post the workout card.
 * @param {any} sb
 * @param {{ trainerId: string, detail: { id: string, title?: string, scheduled_on?: string | null, source?: string } }} p
 * @returns {Promise<{ conversationId: string, messageId: string }>}
 */
export async function shareWorkoutWithTrainer(sb, { trainerId, detail }) {
  if (!trainerId) throw new Error('Показать тренировку можно, когда у вас есть тренер.');
  if (!detail?.id || detail.source !== 'client') throw new Error('Показать тренеру можно только свою тренировку');
  try {
    const conversationId = unwrap(await sb.rpc('start_direct_conversation', { p_other_user_id: trainerId }));
    const row = unwrap(await sb.from('messages')
      .insert({ conversation_id: conversationId, kind: 'text', body: shareCardText(detail), workout_session_id: detail.id })
      .select('id').single());
    return { conversationId, messageId: row.id };
  } catch (err) {
    const e = new Error(readableError(err));
    /** @type {any} */ (e).cause = err;
    throw e;
  }
}
