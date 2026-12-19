// DBA-M02 «Анкета клиента» (правка 3: 7 блоков): validation, labels, HTML and the service calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GOALS, EXPERIENCE, INTAKE_FIELDS, STEPS, readIntakeStep, intakeSaveRow, medicalStatus, stepStatus, intakeOverallStatus,
  redFlags, intakeRedFlagsHtml, stepValues, ageFromBirthDate, yearsWord, workoutsWord, kg,
  shouldOfferIntake, intakeFormHtml, intakeSummaryHtml, goalLabel, experienceLabel,
} from '../js/supabase/intake-view.js';
import { getMyIntake, saveMyIntake, getClientIntake, listWeightHistory, dismissIntakePrompt, intakePromptDismissed } from '../js/supabase/intake.js';
import { createFakeSupabase } from './fake-supabase.js';

const NOW = new Date(2026, 11, 16, 12, 0, 0);
const migration = readFileSync(new URL('../supabase/migrations/20261216120000_client_intake_questionnaire.sql', import.meta.url), 'utf8');
const v2 = readFileSync(new URL('../supabase/migrations/20261219110000_intake_seven_blocks.sql', import.meta.url), 'utf8');

/** Every medical question answered «Нет», pressure normal. */
const MEDICAL_NO = Object.fromEntries(STEPS[1].fields.filter((f) => !f.parent && f.kind !== 'heading')
  .map((f) => [f.name, f.name === 'pressure' ? 'normal' : 'no']));

test('7 blocks in the owner\'s order; codes are the ones the database accepts', () => {
  assert.deepEqual(STEPS.map((s) => s.title),
    ['Основное и цели', 'Здоровье', 'Опыт и возможности', 'Образ жизни', 'Питание', 'Замеры', 'Контакты']);
  assert.deepEqual(STEPS.filter((s) => s.required).map((s) => s.key), ['medical'], 'only the medical block is required');
  const inList = (/** @type {string} */ sql, /** @type {string} */ constraint) => {
    const m = sql.match(new RegExp(`${constraint}\\s+check \\(\\w+ in \\(([^)]*)\\)`));
    assert.ok(m, constraint);
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };
  assert.deepEqual(GOALS.map((g) => g.code), inList(v2, 'client_intakes_goal_code_chk').filter((c) => c !== 'definition'));
  assert.deepEqual(GOALS.map((g) => g.label), ['Похудение', 'Набор массы', 'Форма', 'Здоровье']);
  assert.deepEqual(EXPERIENCE.map((g) => g.code), inList(migration, 'client_intakes_experience_level_chk'));
  assert.equal(goalLabel('definition'), 'Рельеф', 'old answers keep their label');
  const blocks = [...(v2.match(/array\[([^\]]*)\]/) ?? ['', ''])[1].matchAll(/'(\w+)'/g)].map((x) => x[1]);
  assert.deepEqual(blocks, [...STEPS.map((s) => s.key), 'legacy']);
  const names = STEPS.flatMap((s) => s.fields.map((f) => f.name));
  assert.equal(new Set(names).size, names.length, 'field names are unique across blocks (form ids)');
  for (const col of STEPS.flatMap((s) => s.fields.filter((f) => f.col).map((f) => f.name))) assert.ok(INTAKE_FIELDS.includes(col), col);
});

test('block 1: typed columns are normalised, other answers go into the block', () => {
  const r = readIntakeStep('main', {
    birth_date: '1995-04-20', sex: 'female', height_cm: '168,5', weight_kg: ' 80 ', target_weight_kg: '70', goal_code: 'health',
    goal_term: '6m', motivation: '  Хочу бегать  ',
  }, { now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual(r.ok && r.columns, { birth_date: '1995-04-20', height_cm: 168.5, weight_kg: 80, target_weight_kg: 70, sex: 'female', goal_code: 'health' });
  assert.deepEqual(r.ok && r.block, { goal_term: '6m', motivation: 'Хочу бегать' });
  const empty = readIntakeStep('main', {}, { now: NOW });
  assert.equal(empty.ok, true, 'everything outside the medical block is optional');
  assert.ok(empty.ok && Object.values(empty.columns).every((v) => v === null) && Object.keys(empty.block).length === 0);
});

test('out-of-range answers get Russian messages per field', () => {
  const r = readIntakeStep('main', { birth_date: '2027-01-01', height_cm: '400', weight_kg: 'восемьдесят', goal_code: 'bulk' }, { now: NOW });
  assert.equal(r.ok, false);
  const errors = r.ok ? {} : r.errors;
  assert.deepEqual(Object.keys(errors).sort(), ['birth_date', 'goal_code', 'height_cm', 'weight_kg']);
  assert.match(errors.height_cm, /от 50 до 260/);
  assert.match(errors.weight_kg, /от 20 до 400/);
  assert.equal(readIntakeStep('main', { birth_date: '2026-12-16' }, { now: NOW }).ok, true, 'today is allowed');
  assert.equal(readIntakeStep('experience', { workouts_per_week: '8' }).ok, false);
  assert.equal(readIntakeStep('lifestyle', { sleep_hours: '20' }).ok, false);
  assert.equal(readIntakeStep('measures', { waist: '10' }).ok, false);
  assert.equal(readIntakeStep('contacts', { phone: 'позвоните мне' }).ok, false);
  assert.equal(readIntakeStep('contacts', { phone: '+7 (900) 000-00-00', emergency_phone: '8 900 1234567' }).ok, true);
  assert.equal(readIntakeStep('nutrition', { dietary_notes: 'x'.repeat(2001) }).ok, false);
  const exp = readIntakeStep('experience', { workouts_per_week: '3', equipment: ['bands', 'dumbbells'], place: 'home' });
  assert.deepEqual(exp.ok && exp.columns.workouts_per_week, 3);
  assert.deepEqual(exp.ok && exp.block.equipment, ['dumbbells', 'bands'], 'checks in the list order');
  assert.equal(readIntakeStep('experience', { equipment: ['rocket'] }).ok, false);
});

test('medical block is required: every question, details after «Да», pregnancy for women only', () => {
  const none = readIntakeStep('medical', {}, { intake: { sex: 'female' } });
  assert.equal(none.ok, false);
  const missing = Object.keys(none.ok ? {} : none.errors);
  for (const k of ['chronic_any', 'injuries_any', 'pain_any', 'pressure', 'heart', 'diabetes', 'asthma', 'allergies_any',
    'medications_any', 'doctor_any', 'parq_chest', 'parq_dizzy', 'parq_breath', 'parq_joints', 'pregnancy']) assert.ok(missing.includes(k), k);
  assert.equal(readIntakeStep('medical', MEDICAL_NO, { intake: { sex: 'female' } }).ok, true);
  const { pregnancy, ...noPregnancy } = MEDICAL_NO;
  assert.equal(readIntakeStep('medical', noPregnancy, { intake: { sex: 'male' } }).ok, true, 'men are not asked');
  assert.equal(readIntakeStep('medical', noPregnancy, { intake: { sex: 'female' } }).ok, false);
  assert.equal(readIntakeStep('medical', noPregnancy, { intake: {} }).ok, true, 'sex unknown: the question is optional');

  const yes = readIntakeStep('medical', { ...MEDICAL_NO, injuries_any: 'yes', medications_any: 'yes', pain_any: 'yes' });
  assert.deepEqual(Object.keys(yes.ok ? {} : yes.errors).sort(), ['injuries', 'medications', 'pain_areas']);
  const ok = readIntakeStep('medical', { ...MEDICAL_NO, injuries_any: 'yes', injuries: 'Мениск, 2022', pain_any: 'yes',
    pain_areas: ['knees'], heart: 'yes', chronic: 'забыто' });
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.columns.injuries, 'Мениск, 2022', '«Травмы» stays in its column');
  assert.deepEqual(ok.ok && ok.block.pain_areas, ['knees']);
  assert.equal(ok.ok && ok.block.chronic, undefined, 'details of a «Нет» are dropped');
  const cleared = readIntakeStep('medical', { ...MEDICAL_NO, injuries: 'старое' });
  assert.equal(cleared.ok && cleared.columns.injuries, null, '«Нет» clears the injuries text');
});

test('save row: the block replaces only itself; measurements get their date', () => {
  const intake = { sex: 'female', answers: { main: { goal_term: '3m' }, legacy: { goal: 'старое' } } };
  const checked = readIntakeStep('medical', MEDICAL_NO, { intake });
  assert.ok(checked.ok);
  const row = checked.ok ? intakeSaveRow(intake, 'medical', checked, NOW) : {};
  assert.deepEqual(row.answers.main, { goal_term: '3m' });
  assert.deepEqual(row.answers.legacy, { goal: 'старое' }, 'first-questionnaire answers are kept');
  assert.equal(row.answers.medical.pressure, 'normal');
  assert.equal(row.injuries, null);
  const m = readIntakeStep('measures', { waist: '80,5' });
  const r1 = m.ok ? intakeSaveRow(intake, 'measures', m, NOW) : {};
  assert.deepEqual(r1.answers.measures, { waist: 80.5, on: '2026-12-16' });
  const later = new Date(2027, 0, 5);
  assert.equal(m.ok && intakeSaveRow({ answers: r1.answers }, 'measures', m, later).answers.measures.on, '2026-12-16', 'same values keep their date');
  const m2 = readIntakeStep('measures', { waist: '79' });
  assert.equal(m2.ok && intakeSaveRow({ answers: r1.answers }, 'measures', m2, later).answers.measures.on, '2027-01-05');
  const e = readIntakeStep('contacts', {});
  assert.equal(e.ok && 'contacts' in intakeSaveRow({ answers: { contacts: { phone: '1' } } }, 'contacts', e, NOW).answers, false, 'an emptied block is removed');
});

test('status: medical, blocks and the whole questionnaire; old questionnaires are kept', () => {
  assert.equal(intakeOverallStatus(null), 'не заполнена');
  const old = { birth_date: '1995-04-20', height_cm: 168, weight_kg: 80, goal_code: 'definition', injuries: 'Колено', answers: {} };
  assert.equal(medicalStatus(old).complete, false);
  assert.equal(stepStatus(old, 'medical'), 'partial', 'an old «Травмы» text counts as «Да»');
  assert.equal(stepValues(old, 'medical').injuries_any, 'yes');
  assert.equal(stepValues(old, 'main').weight_kg, '80');
  assert.equal(stepStatus(old, 'main'), 'partial');
  assert.equal(intakeOverallStatus(old), 'заполнена частично');
  const medical = { ...MEDICAL_NO };
  const full = { sex: 'male', birth_date: '1990-01-01', height_cm: 180, weight_kg: 80, target_weight_kg: 75, goal_code: 'health',
    experience_level: 'none', workouts_per_week: 3, dietary_notes: 'нет',
    answers: { main: { goal_term: '3m', motivation: 'да' }, medical,
      experience: { sports: 'нет', likes: 'бег', dislikes: 'нет', place: 'gym', equipment: ['mat'], session_minutes: '60' },
      lifestyle: { work: 'sitting', steps: 'lt3', sleep_hours: 7, sleep_quality: 'ok', stress: '5', smoking: 'no', alcohol: 'no' },
      nutrition: { meals: '3', water: '1_2', food_avoid: 'нет', diets: 'нет', cook: 'self' },
      contacts: { phone: '+79000000000', emergency_name: 'Оля', emergency_phone: '+79000000001' } } };
  assert.equal(medicalStatus(full).complete, true, 'pregnancy is not asked of men');
  assert.equal(stepStatus(full, 'measures'), 'empty');
  assert.equal(intakeOverallStatus(full), 'заполнена', 'measurements are optional');
});

test('red flags: injuries, pressure, medications, doctor, PAR-Q «да»', () => {
  assert.match(intakeRedFlagsHtml(null), /медблок анкеты не заполнен/);
  const clean = { sex: 'male', answers: { medical: MEDICAL_NO } };
  assert.deepEqual(redFlags(clean), []);
  assert.match(intakeRedFlagsHtml(clean), /красных флагов нет/);
  const risky = { sex: 'female', injuries: 'Грыжа L5 <b>', answers: { medical: { ...MEDICAL_NO, injuries_any: 'yes', pressure: 'high',
    medications_any: 'yes', medications: 'Эналаприл', doctor_any: 'yes', doctor_limits: 'Без осевой нагрузки', parq_dizzy: 'yes',
    pregnancy: 'postpartum' } } };
  const labels = redFlags(risky).map((f) => f.label);
  assert.deepEqual(labels.slice(0, 4), ['Травмы и операции', 'Давление', 'Лекарства', 'Ограничения врача']);
  assert.ok(labels.includes('PAR-Q: «да»') && labels.includes('Беременность'));
  const html = intakeRedFlagsHtml(risky);
  assert.match(html, /Красные флаги здоровья/);
  assert.match(html, /Грыжа L5 &lt;b&gt;/);
  assert.match(html, /Повышенное/);
  assert.match(html, /головокружения или обмороки/);
  const partial = intakeRedFlagsHtml({ injuries: 'Колено', answers: {} });
  assert.match(partial, /Травмы и операции/);
  assert.match(partial, /заполнен не до конца/, 'an old questionnaire shows its injuries and asks for the rest');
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
  assert.equal(kg('восемьдесят'), 'восемьдесят', 'a wrong entry stays in the field');
});

test('the questionnaire pops up once, only for a client who just accepted an invitation', () => {
  assert.equal(shouldOfferIntake({ role: 'client', accepted: true, dismissed: false, filled: false }), true);
  assert.equal(shouldOfferIntake({ role: 'client', accepted: true, dismissed: true, filled: false }), false, '«Заполнить позже»');
  assert.equal(shouldOfferIntake({ role: 'client', accepted: true, dismissed: false, filled: true }), false, 'already filled');
  assert.equal(shouldOfferIntake({ role: 'client', accepted: false, dismissed: false, filled: false }), false, 'no invitation accepted');
  assert.equal(shouldOfferIntake({ role: 'trainer', accepted: true, dismissed: false, filled: false }), false);
});

test('form: steps with progress, draft wins over saved values, errors linked, details boxes', () => {
  const intake = { goal_code: 'definition', weight_kg: 78.5, injuries: '<b>колено</b>', answers: { main: { goal_term: '1y' } } };
  const html = intakeFormHtml({ intake, step: 'main', welcome: true, errors: { height_cm: 'Рост: от 50 до 260' }, now: NOW });
  assert.match(html, /Шаг 1 из 7/);
  assert.equal((html.match(/class="intake-step /g) || []).length, 7);
  assert.match(html, /data-step="main" aria-current="step"/);
  assert.match(html, /Заполнить позже/);
  assert.match(html, /value="definition" checked/, 'an old goal stays chosen');
  assert.match(html, /value="1y" checked/);
  assert.match(html, /value="78,5"/);
  assert.match(html, /id="intake-height_cm"[^>]*aria-describedby="intake-err-height_cm"[^>]*aria-invalid="true"/);
  assert.match(html, /max="2026-12-16"/);
  assert.match(html, /id="intake-save" type="submit" value="next"/);
  assert.match(html, /id="intake-exit"/);
  assert.doesNotMatch(html, /intake-back/, 'no «Назад» on the first block');
  assert.match(html, /обязательно/, 'the medical block is marked while not filled');
  const draft = intakeFormHtml({ intake, step: 'main', draft: { weight_kg: '77' }, now: NOW });
  assert.match(draft, /id="intake-weight_kg" name="weight_kg" type="text" value="77"/);
  const med = intakeFormHtml({ intake, step: 'medical', now: NOW });
  assert.match(med, /Шаг 2 из 7/);
  assert.match(med, /id="intake-back"/);
  assert.match(med, /name="injuries_any" value="yes" checked/);
  assert.match(med, /&lt;b&gt;колено&lt;\/b&gt;/);
  assert.doesNotMatch(med, /<b>колено/);
  assert.match(med, /<div class="intake-details" data-details-of="pain_any">[\s\S]*intake-pain_areas[\s\S]*intake-pain_notes[\s\S]*?<\/div><\/div>/);
  assert.match(med, /PAR-Q/);
  assert.match(med, /name="pregnancy"/, 'sex unknown: the question is shown');
  assert.doesNotMatch(intakeFormHtml({ intake: { sex: 'male' }, step: 'medical' }), /name="pregnancy"/);
  const last = intakeFormHtml({ step: 'contacts', now: NOW });
  assert.match(last, /Сохранить анкету/);
  assert.doesNotMatch(last, /intake-exit/);
  assert.doesNotMatch(last, /Заполнить позже/, '«Моя анкета» has no skip button');
  assert.match(intakeFormHtml({ step: 'measures', photosHref: '#/photos' }), /«Мои фотографии»/);
  assert.doesNotMatch(intakeFormHtml({ step: 'measures' }), /Мои фотографии/);
});

test('trainer card: «Анкета не заполнена» or the blocks with Russian labels', () => {
  assert.match(intakeSummaryHtml(null), /Анкета не заполнена/);
  const html = intakeSummaryHtml({
    birth_date: '1995-04-20', height_cm: 168, weight_kg: 78, goal_code: 'muscle_gain', experience_level: '1_3y',
    workouts_per_week: 3, injuries: 'Колено <script>', dietary_notes: null, updated_at: '2026-12-15T10:00:00Z',
    answers: { medical: { injuries_any: 'yes', pressure: 'high' }, lifestyle: { stress: '7', sleep_hours: 6.5 },
      measures: { waist: 80, on: '2026-12-10' }, legacy: { goal: 'Старая цель', activity_level: 'moderate' } },
  }, { now: NOW });
  for (const text of ['31 год', '168 см', '78 кг', 'Набор массы', '1–3 года', '3 тренировки', 'Колено &lt;script&gt;', 'Повышенное',
    'Основное и цели', 'Здоровье', 'не заполнен', 'Стресс', '6,5 ч', '80 см', 'Дата замеров', 'Из прежней анкеты', 'Старая цель', 'Средняя', 'Обновлено:']) {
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
  const saved = await saveMyIntake(sb, { weight_kg: 80, goal_code: 'weight_loss', goal: 'старый текст', client_id: 'someone-else', answers: { main: {} } });
  assert.equal(saved.weight_kg, 80);
  const upsert = sb.calls[1].chain.find(([op]) => op === 'upsert');
  assert.deepEqual(upsert[1], { client_id: '00000000-0000-0000-0000-0000000000aa', weight_kg: 80, goal_code: 'weight_loss', answers: { main: {} } });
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
