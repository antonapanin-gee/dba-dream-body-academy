// DBA-M02 «Анкета клиента»: validation, labels, HTML and the service calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GOALS, EXPERIENCE, INTAKE_FIELDS, readIntakeForm, ageFromBirthDate, yearsWord, workoutsWord, kg,
  shouldOfferIntake, intakeFormHtml, intakeSummaryHtml, goalLabel, experienceLabel,
} from '../js/supabase/intake-view.js';
import { getMyIntake, saveMyIntake, getClientIntake, listWeightHistory, dismissIntakePrompt, intakePromptDismissed } from '../js/supabase/intake.js';
import { createFakeSupabase } from './fake-supabase.js';

const NOW = new Date(2026, 11, 16, 12, 0, 0);
const migration = readFileSync(new URL('../supabase/migrations/20261216120000_client_intake_questionnaire.sql', import.meta.url), 'utf8');

test('answer codes are exactly the ones the database accepts', () => {
  const inList = (/** @type {string} */ constraint) => {
    const m = migration.match(new RegExp(`${constraint}\\s+check \\(\\w+ in \\(([^)]*)\\)`));
    assert.ok(m, constraint);
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };
  assert.deepEqual(GOALS.map((g) => g.code), inList('client_intakes_goal_code_chk'));
  assert.deepEqual(EXPERIENCE.map((g) => g.code), inList('client_intakes_experience_level_chk'));
  assert.deepEqual(GOALS.map((g) => g.label), ['Похудение', 'Набор массы', 'Поддержание формы', 'Рельеф']);
  assert.deepEqual(EXPERIENCE.map((g) => g.label), ['Нет опыта', 'До года', '1–3 года', 'Больше 3 лет']);
  assert.equal(INTAKE_FIELDS.length, 8, 'the eight questions of the owner');
});

test('a full questionnaire is normalised for saving', () => {
  const r = readIntakeForm({
    birth_date: '1995-04-20', height_cm: '168,5', weight_kg: ' 80 ', goal_code: 'weight_loss', experience_level: 'lt_1y',
    injuries: '  Правое колено ', dietary_notes: 'Без лактозы', workouts_per_week: '3',
  }, { now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual(r.ok && r.intake, {
    birth_date: '1995-04-20', height_cm: 168.5, weight_kg: 80, goal_code: 'weight_loss', experience_level: 'lt_1y',
    workouts_per_week: 3, injuries: 'Правое колено', dietary_notes: 'Без лактозы',
  });
});

test('every answer is optional: empty fields are saved as null', () => {
  const r = readIntakeForm({}, { now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.ok ? r.intake : {}).sort(), [...INTAKE_FIELDS].sort());
  assert.ok(Object.values(r.ok ? r.intake : {}).every((v) => v === null));
});

test('out-of-range answers get Russian messages per field', () => {
  const r = readIntakeForm({
    birth_date: '2027-01-01', height_cm: '400', weight_kg: 'восемьдесят', goal_code: 'bulk',
    experience_level: '10y', workouts_per_week: '8', injuries: 'x'.repeat(2001),
  }, { now: NOW });
  assert.equal(r.ok, false);
  const errors = r.ok ? {} : r.errors;
  assert.deepEqual(Object.keys(errors).sort(),
    ['birth_date', 'experience_level', 'goal_code', 'height_cm', 'injuries', 'weight_kg', 'workouts_per_week']);
  assert.match(errors.height_cm, /от 50 до 260/);
  assert.match(errors.weight_kg, /от 20 до 400/);
  assert.equal(readIntakeForm({ workouts_per_week: '0' }, { now: NOW }).ok, false);
  assert.equal(readIntakeForm({ workouts_per_week: '2.5' }, { now: NOW }).ok, false);
  assert.equal(readIntakeForm({ birth_date: '1899-12-31' }, { now: NOW }).ok, false);
  assert.equal(readIntakeForm({ birth_date: '2026-12-16' }, { now: NOW }).ok, true, 'today is allowed');
});

test('age, Russian plurals and kilograms', () => {
  assert.equal(ageFromBirthDate('1995-04-20', NOW), 31);
  assert.equal(ageFromBirthDate('1995-12-17', NOW), 30, 'birthday tomorrow');
  assert.equal(ageFromBirthDate('1995-12-16', NOW), 31, 'birthday today');
  assert.equal(ageFromBirthDate('', NOW), null);
  assert.deepEqual([1, 2, 5, 11, 21, 22, 34].map(yearsWord), ['1 год', '2 года', '5 лет', '11 лет', '21 год', '22 года', '34 года']);
  assert.deepEqual([1, 3, 5, 7].map(workoutsWord), ['1 тренировка', '3 тренировки', '5 тренировок', '7 тренировок']);
  assert.equal(kg(78.5), '78,5');
  assert.equal(kg('80.0'), '80');
  assert.equal(kg(null), '');
  assert.equal(kg('168,5'), '168,5');
  assert.equal(kg('восемьдесят'), 'восемьдесят', 'a wrong entry stays in the field');
});

test('the questionnaire pops up once, only for a client who just accepted an invitation', () => {
  assert.equal(shouldOfferIntake({ role: 'client', accepted: true, dismissed: false, filled: false }), true);
  assert.equal(shouldOfferIntake({ role: 'client', accepted: true, dismissed: true, filled: false }), false, '«Заполнить позже»');
  assert.equal(shouldOfferIntake({ role: 'client', accepted: true, dismissed: false, filled: true }), false, 'already filled');
  assert.equal(shouldOfferIntake({ role: 'client', accepted: false, dismissed: false, filled: false }), false, 'no invitation accepted');
  assert.equal(shouldOfferIntake({ role: 'trainer', accepted: true, dismissed: false, filled: false }), false);
});

test('form: welcome mode has «Заполнить позже», values are pre-filled and escaped, errors are linked', () => {
  const html = intakeFormHtml({
    intake: { goal_code: 'definition', workouts_per_week: 5, weight_kg: 78.5, injuries: '<b>колено</b>' },
    welcome: true, errors: { height_cm: 'Рост в сантиметрах: от 50 до 260' }, now: NOW,
  });
  assert.match(html, /Заполнить позже/);
  assert.match(html, /value="definition" checked/);
  assert.match(html, /name="workouts_per_week" value="5" checked/);
  assert.match(html, /value="78,5"/);
  assert.match(html, /&lt;b&gt;колено&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>колено/);
  assert.match(html, /id="intake-height_cm"[^>]*aria-describedby="intake-err-height_cm"[^>]*aria-invalid="true"/);
  assert.match(html, /max="2026-12-16"/);
  assert.equal((html.match(/type="radio"/g) || []).length, 4 + 4 + 7);
  assert.doesNotMatch(intakeFormHtml({ now: NOW }), /Заполнить позже/, '«Моя анкета» has no skip button');
});

test('trainer card: «Анкета не заполнена» or every answer with Russian labels', () => {
  assert.match(intakeSummaryHtml(null), /Анкета не заполнена/);
  const html = intakeSummaryHtml({
    birth_date: '1995-04-20', height_cm: 168, weight_kg: 78, goal_code: 'muscle_gain', experience_level: '1_3y',
    workouts_per_week: 3, injuries: 'Колено <script>', dietary_notes: null, updated_at: '2026-12-15T10:00:00Z',
  }, { now: NOW });
  for (const text of ['31 год', '168 см', '78 кг', 'Набор массы', '1–3 года', '3 тренировки', 'Колено &lt;script&gt;', 'не указано', 'Обновлено:']) {
    assert.ok(html.includes(text), text);
  }
  assert.doesNotMatch(html, /Анкета не заполнена/);
  assert.equal(goalLabel('nope'), '');
  assert.equal(experienceLabel('gt_3y'), 'Больше 3 лет');
});

test('service: read own / client questionnaire, save only questionnaire columns', async () => {
  const sb = createFakeSupabase({ results: {
    'from:client_intakes': [{ data: null, error: null }, { data: { client_id: 'me', weight_kg: 80 }, error: null }, { data: { client_id: 'c1' }, error: null }],
  } });
  assert.equal(await getMyIntake(sb), null, 'not filled');
  const saved = await saveMyIntake(sb, { weight_kg: 80, goal_code: 'weight_loss', goal: 'старый текст', client_id: 'someone-else' });
  assert.equal(saved.weight_kg, 80);
  const upsert = sb.calls[1].chain.find(([op]) => op === 'upsert');
  assert.deepEqual(upsert[1], { client_id: '00000000-0000-0000-0000-0000000000aa', weight_kg: 80, goal_code: 'weight_loss' });
  assert.deepEqual(upsert[2], { onConflict: 'client_id' });
  await getClientIntake(sb, 'c1');
  assert.deepEqual(sb.calls[2].chain.find(([op]) => op === 'eq'), ['eq', 'client_id', 'c1']);
});

test('service: weight history oldest first, numbers', async () => {
  const sb = createFakeSupabase({ results: {
    'from:body_measurements': { data: [{ measured_at: '2026-12-16', weight_kg: '78.0', source: 'intake' }, { measured_at: '2026-12-01', weight_kg: '80.0', source: 'intake' }], error: null },
  } });
  const rows = await listWeightHistory(sb, 'c1');
  assert.deepEqual(rows.map((r) => r.weight_kg), [80, 78]);
  assert.deepEqual(sb.calls[0].chain.find(([op]) => op === 'limit'), ['limit', 12]);
});

test('service: «Заполнить позже» is stored in user metadata', async () => {
  const sb = createFakeSupabase();
  /** @type {any[]} */
  const updates = [];
  /** @type {any} */ (sb.auth).updateUser = async (/** @type {any} */ args) => { updates.push(args); return { data: { user: {} }, error: null }; };
  await dismissIntakePrompt(sb, new Date('2026-12-16T10:00:00Z'));
  assert.deepEqual(updates, [{ data: { intake_prompt_dismissed_at: '2026-12-16T10:00:00.000Z' } }]);
  assert.equal(intakePromptDismissed({ user_metadata: { intake_prompt_dismissed_at: 'x' } }), true);
  assert.equal(intakePromptDismissed({ user_metadata: {} }), false);
  assert.equal(intakePromptDismissed(null), false);
});
