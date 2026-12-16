// @ts-check
// DBA-M02 «Анкета клиента» and DBA-M08 weight history. Access is enforced by
// RLS: a client reads/writes only their own questionnaire; a trainer reads the
// questionnaires and weights of ACTIVE clients only.
import { unwrap } from './client.js';
import { INTAKE_FIELDS } from './intake-view.js';

const INTAKE_COLUMNS = `client_id, ${INTAKE_FIELDS.join(', ')}, created_at, updated_at`;

/** @param {any} sb */
async function myId(sb) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Not signed in');
  return user.id;
}

/** @param {any} sb @param {string} clientId */
async function intakeOf(sb, clientId) {
  return unwrap(await sb.from('client_intakes').select(INTAKE_COLUMNS).eq('client_id', clientId).maybeSingle()) ?? null;
}

/** The signed-in client's questionnaire, or null when not filled. @param {any} sb */
export async function getMyIntake(sb) {
  return intakeOf(sb, await myId(sb));
}

/**
 * Save (create or update) the signed-in client's questionnaire. Only the
 * questionnaire columns are written; a changed weight is added to the weight
 * history by the database.
 * @param {any} sb @param {Record<string, unknown>} intake
 */
export async function saveMyIntake(sb, intake) {
  const clientId = await myId(sb);
  /** @type {Record<string, unknown>} */
  const row = { client_id: clientId };
  for (const key of INTAKE_FIELDS) if (key in intake) row[key] = intake[key] ?? null;
  return unwrap(await sb.from('client_intakes').upsert(row, { onConflict: 'client_id' }).select(INTAKE_COLUMNS).single());
}

/** A client's questionnaire for their active trainer; null = «Анкета не заполнена». @param {any} sb @param {string} clientId */
export async function getClientIntake(sb, clientId) {
  return intakeOf(sb, clientId);
}

/**
 * Weight history (oldest first) of the signed-in client or of an active client.
 * @param {any} sb @param {string} clientId @param {number} [limit]
 * @returns {Promise<Array<{ measured_at: string, weight_kg: number, source: string }>>}
 */
export async function listWeightHistory(sb, clientId, limit = 12) {
  const rows = unwrap(await sb.from('body_measurements')
    .select('measured_at, weight_kg, source')
    .eq('client_id', clientId)
    .order('measured_at', { ascending: false })
    .limit(Math.min(Math.max(1, limit), 100)));
  return (rows || []).map((/** @type {any} */ r) => ({ ...r, weight_kg: Number(r.weight_kg) })).reverse();
}

/**
 * «Заполнить позже»: the questionnaire no longer pops up after sign-in (it
 * stays available under «Моя анкета»).
 * @param {any} sb @param {Date} [now]
 */
export async function dismissIntakePrompt(sb, now = new Date()) {
  return unwrap(await sb.auth.updateUser({ data: { intake_prompt_dismissed_at: now.toISOString() } }));
}

/** Whether «Заполнить позже» was chosen (user_metadata). @param {any} user */
export function intakePromptDismissed(user) {
  return Boolean(user?.user_metadata?.intake_prompt_dismissed_at);
}
