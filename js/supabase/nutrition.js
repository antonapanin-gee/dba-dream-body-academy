// @ts-check
// DBA-M07 KBJU (calories / protein / fat / carbs) plans and food diary.
import { unwrap } from './client.js';

/**
 * Macros for a portion of a catalogue food (values are per 100 g).
 * @param {{ calories_per_100g: number, protein_per_100g: number, fat_per_100g: number, carbs_per_100g: number }} food
 * @param {number} grams
 */
export function macrosForPortion(food, grams) {
  const g = Number(grams);
  if (!Number.isFinite(g) || g <= 0) throw new Error('grams must be > 0');
  const r = (/** @type {number} */ v) => Math.round(Number(v) * g / 10) / 10; // per 100 g, 1 decimal
  return {
    calories: r(food.calories_per_100g),
    protein_g: r(food.protein_per_100g),
    fat_g: r(food.fat_per_100g),
    carbs_g: r(food.carbs_per_100g),
  };
}

/** Calories implied by macros (4/9/4 kcal per gram). @param {{ protein_g: number, fat_g: number, carbs_g: number }} m */
export function caloriesFromMacros(m) {
  return Math.round(4 * m.protein_g + 9 * m.fat_g + 4 * m.carbs_g);
}

/**
 * Trainer creates a plan for a client with default daily targets and optional
 * weekday overrides (ISO day 1 = Monday ... 7 = Sunday).
 * @param {any} sb
 * @param {{ clientId: string, title: string, effectiveFrom: string, effectiveTo?: string | null, notes?: string,
 *           activate?: boolean,
 *           targets: { calories: number, protein_g: number, fat_g: number, carbs_g: number },
 *           overrides?: Array<{ day_of_week: number, calories: number, protein_g: number, fat_g: number, carbs_g: number }> }} p
 */
export async function createNutritionPlan(sb, { clientId, title, effectiveFrom, effectiveTo = null, notes, activate = false, targets, overrides = [] }) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Not signed in');
  const plan = unwrap(await sb.from('nutrition_plans').insert({
    client_id: clientId,
    trainer_id: user.id,
    title,
    notes: notes ?? null,
    effective_from: effectiveFrom,
    effective_to: effectiveTo,
    status: 'draft',
  }).select().single());

  const rows = [{ ...targets, day_of_week: null }, ...overrides].map((t) => ({ ...t, plan_id: plan.id }));
  unwrap(await sb.from('nutrition_daily_targets').insert(rows));

  return activate ? setNutritionPlanStatus(sb, plan.id, 'active') : plan;
}

/** @param {any} sb @param {string} planId @param {'draft'|'active'|'archived'} status */
export async function setNutritionPlanStatus(sb, planId, status) {
  return unwrap(await sb.from('nutrition_plans').update({ status }).eq('id', planId).select().single());
}

/** Plans visible to the caller for a client, newest first. @param {any} sb @param {string} clientId */
export async function listNutritionPlans(sb, clientId) {
  return unwrap(await sb.from('nutrition_plans')
    .select('*, nutrition_daily_targets(*)')
    .eq('client_id', clientId)
    .order('effective_from', { ascending: false }));
}

/** @param {any} sb @param {string} [query] */
export async function searchFoods(sb, query = '') {
  let q = sb.from('foods').select('*').order('name').limit(50);
  if (query.trim()) q = q.ilike('name', `%${query.trim()}%`);
  return unwrap(await q);
}

/**
 * Client logs a meal. Either pass a catalogue `food` + `grams`, or explicit macros.
 * @param {any} sb
 * @param {{ eatenOn: string, mealType?: string, planId?: string | null, food?: any, grams?: number, name?: string,
 *           calories?: number, protein_g?: number, fat_g?: number, carbs_g?: number, notes?: string }} p
 */
export async function logMeal(sb, p) {
  let row;
  if (p.food) {
    const m = macrosForPortion(p.food, /** @type {number} */ (p.grams));
    row = { food_id: p.food.id, name: p.name || p.food.name, quantity_g: p.grams, ...m };
  } else {
    if (!p.name) throw new Error('name is required');
    row = {
      name: p.name, quantity_g: p.grams ?? null,
      calories: p.calories ?? 0, protein_g: p.protein_g ?? 0, fat_g: p.fat_g ?? 0, carbs_g: p.carbs_g ?? 0,
    };
  }
  return unwrap(await sb.from('meal_entries').insert({
    ...row,
    eaten_on: p.eatenOn,
    meal_type: p.mealType ?? 'other',
    plan_id: p.planId ?? null,
    notes: p.notes ?? null,
  }).select().single());
}

/** @param {any} sb @param {string} clientId @param {string} date YYYY-MM-DD */
export async function listMeals(sb, clientId, date) {
  return unwrap(await sb.from('meal_entries').select('*')
    .eq('client_id', clientId).eq('eaten_on', date).order('created_at'));
}

/**
 * Targets vs. eaten totals for one day (RPC get_daily_nutrition).
 * @param {any} sb @param {string} clientId @param {string} date
 */
export async function getDailySummary(sb, clientId, date) {
  const rows = unwrap(await sb.rpc('get_daily_nutrition', { p_client_id: clientId, p_date: date }));
  const r = Array.isArray(rows) ? rows[0] : rows;
  if (!r) return null;
  /** @param {any} eaten @param {any} target */
  const pct = (eaten, target) => (target ? Math.round((Number(eaten) / Number(target)) * 100) : null);
  return {
    ...r,
    progress: {
      calories: pct(r.eaten_calories, r.target_calories),
      protein: pct(r.eaten_protein_g, r.target_protein_g),
      fat: pct(r.eaten_fat_g, r.target_fat_g),
      carbs: pct(r.eaten_carbs_g, r.target_carbs_g),
    },
  };
}
