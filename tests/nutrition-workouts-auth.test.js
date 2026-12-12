import { test } from 'node:test';
import assert from 'node:assert/strict';
import { macrosForPortion, caloriesFromMacros, createNutritionPlan, logMeal, getDailySummary } from '../js/supabase/nutrition.js';
import { validateSet, logSet, createWorkoutTemplate, assignWorkout, completeSession } from '../js/supabase/workouts.js';
import { signUp } from '../js/supabase/auth.js';
import { createFakeSupabase } from './fake-supabase.js';

const chicken = { id: 'f1', name: 'Куриная грудка', calories_per_100g: 165, protein_per_100g: 31, fat_per_100g: 3.6, carbs_per_100g: 0 };

test('macrosForPortion scales per-100g values', () => {
  assert.deepEqual(macrosForPortion(chicken, 200), { calories: 330, protein_g: 62, fat_g: 7.2, carbs_g: 0 });
  assert.throws(() => macrosForPortion(chicken, 0), /grams/);
  assert.equal(caloriesFromMacros({ protein_g: 170, fat_g: 70, carbs_g: 220 }), 2190);
});

test('createNutritionPlan inserts plan, default + override targets, then activates', async () => {
  const sb = createFakeSupabase({ results: {
    'from:nutrition_plans': [{ data: { id: 'p1' }, error: null }, { data: { id: 'p1', status: 'active' }, error: null }],
  } });
  const plan = await createNutritionPlan(sb, {
    clientId: 'c1', title: 'Сушка', effectiveFrom: '2026-12-14', activate: true,
    targets: { calories: 2200, protein_g: 170, fat_g: 70, carbs_g: 220 },
    overrides: [{ day_of_week: 6, calories: 2500, protein_g: 170, fat_g: 70, carbs_g: 290 }],
  });
  assert.equal(plan.status, 'active');
  const planInsert = sb.calls[0].chain.find(([op]) => op === 'insert')[1];
  assert.equal(planInsert.status, 'draft');
  assert.equal(planInsert.trainer_id, '00000000-0000-0000-0000-0000000000aa');
  const targets = sb.calls[1].chain.find(([op]) => op === 'insert')[1];
  assert.deepEqual(targets.map((t) => [t.plan_id, t.day_of_week]), [['p1', null], ['p1', 6]]);
});

test('logMeal computes macros from a catalogue food', async () => {
  const sb = createFakeSupabase({ results: { 'from:meal_entries': { data: { id: 'e1' }, error: null } } });
  await logMeal(sb, { eatenOn: '2026-12-11', mealType: 'lunch', food: chicken, grams: 150 });
  const row = sb.calls[0].chain.find(([op]) => op === 'insert')[1];
  assert.equal(row.calories, 247.5);
  assert.equal(row.food_id, 'f1');
  assert.equal(row.meal_type, 'lunch');
});

test('getDailySummary adds progress percentages', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:get_daily_nutrition': { data: [{
    target_calories: 2000, target_protein_g: 150, target_fat_g: 60, target_carbs_g: 200,
    eaten_calories: 1000, eaten_protein_g: 75, eaten_fat_g: 30, eaten_carbs_g: 50 }], error: null } } });
  const s = await getDailySummary(sb, 'c1', '2026-12-11');
  assert.deepEqual(s.progress, { calories: 50, protein: 50, fat: 50, carbs: 25 });
});

test('validateSet mirrors DB constraints', () => {
  assert.doesNotThrow(() => validateSet({ reps: 10, weight_kg: 60, rpe: 7.5 }));
  assert.throws(() => validateSet({ rpe: 7.3 }), /RPE/);
  assert.throws(() => validateSet({ reps: -1 }), /reps/);
  assert.throws(() => validateSet({ weight_kg: 2000 }), /weight/);
});

test('workout flow: template, assignment, set log, completion', async () => {
  const sb = createFakeSupabase({ results: {
    'from:workout_templates': { data: { id: 't1' }, error: null },
    'rpc:create_session_from_template': { data: 's1', error: null },
  } });
  await createWorkoutTemplate(sb, { title: 'Ноги', exercises: [{ exercise_id: 'x1', target_reps: 10 }, { exercise_id: 'x2', target_sets: 4 }] });
  const rows = sb.calls[1].chain.find(([op]) => op === 'insert')[1];
  assert.deepEqual(rows.map((r) => [r.position, r.target_sets]), [[1, 3], [2, 4]]);
  assert.equal(await assignWorkout(sb, { templateId: 't1', clientId: 'c1', scheduledOn: '2026-12-12' }), 's1');
  await logSet(sb, { id: 'set1', session_exercise_id: 'se1', set_number: 1, reps: 10, weight_kg: 60, rpe: 8 });
  const upd = sb.calls.at(-1).chain;
  assert.equal(upd[0][0], 'update');
  assert.equal(upd[0][1].is_completed, true);
  assert.deepEqual(upd[1], ['eq', 'id', 'set1']);
  await completeSession(sb, 's1', { perceivedEffort: 8 });
  assert.deepEqual(sb.calls.at(-1).chain[0][1], { status: 'completed', perceived_effort: 8 });
  await assert.rejects(createWorkoutTemplate(sb, { title: 'x', exercises: [] }), /at least one/);
});

test('signUp sends role in metadata and validates it', async () => {
  const sb = createFakeSupabase();
  await signUp(sb, { email: 'a@b.c', password: 'secret123', fullName: 'Данил', accountRole: 'trainer' });
  assert.deepEqual(sb.calls[0].args.options.data, { account_role: 'trainer', full_name: 'Данил', locale: 'ru' });
  await assert.rejects(signUp(sb, { email: 'a@b.c', password: 'x', accountRole: /** @type {any} */ ('admin') }), /Unknown account role/);
});
