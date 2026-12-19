// @ts-check
// DBA-M02 «Анкета клиента»: questionnaire of 7 blocks (правка 3, раунд 2,
// владелец 2026-12-19) — answer dictionaries, per-step validation, the step
// form, the trainer's summary and the «красные флаги» of the medical block.
// No I/O. Ranges of the typed columns mirror the CHECK constraints of
// client_intakes; the other answers live in client_intakes.answers (jsonb),
// one object per block. All values are escaped.
import { esc } from './catalogue-cards.js';

/** @typedef {{ code: string, label: string }} Option */

/** @type {ReadonlyArray<Option>} */
export const GOALS = Object.freeze([
  { code: 'weight_loss', label: 'Похудение' },
  { code: 'muscle_gain', label: 'Набор массы' },
  { code: 'maintenance', label: 'Форма' },
  { code: 'health', label: 'Здоровье' },
]);
/** Codes of the first questionnaire: still valid, shown when present. */
export const LEGACY_GOALS = Object.freeze([{ code: 'definition', label: 'Рельеф' }]);

/** @type {ReadonlyArray<Option>} */
export const EXPERIENCE = Object.freeze([
  { code: 'none', label: 'Нет опыта' },
  { code: 'lt_1y', label: 'До года' },
  { code: '1_3y', label: '1–3 года' },
  { code: 'gt_3y', label: 'Больше 3 лет' },
]);

export const LIMITS = Object.freeze({
  height: { min: 50, max: 260 },
  weight: { min: 20, max: 400 },
  girth: { min: 20, max: 250 },
  sleep: { min: 3, max: 14 },
  text: 2000,
  line: 100,
  perWeek: { min: 1, max: 7 },
  minBirthDate: '1900-01-02',
});

/** Typed columns the questionnaire writes, plus the answers of the 7 blocks. */
export const INTAKE_FIELDS = Object.freeze([
  'birth_date', 'sex', 'height_cm', 'weight_kg', 'target_weight_kg', 'goal_code', 'experience_level',
  'injuries', 'dietary_notes', 'workouts_per_week', 'answers',
]);

const YES_NO = Object.freeze([{ code: 'no', label: 'Нет' }, { code: 'yes', label: 'Да' }]);
const opts = (/** @type {Array<[string, string]>} */ pairs) => Object.freeze(pairs.map(([code, label]) => ({ code, label })));
const range = (/** @type {number} */ from, /** @type {number} */ to, /** @type {(n: number) => string} */ label = String) =>
  Object.freeze(Array.from({ length: to - from + 1 }, (_, i) => ({ code: String(from + i), label: label(from + i) })));

export const SEX = opts([['female', 'Женский'], ['male', 'Мужской']]);
const SEX_LABELS = [...SEX, { code: 'other', label: 'Другой' }];
export const PAIN_AREAS = opts([['back', 'Спина, поясница'], ['knees', 'Колени'], ['shoulders', 'Плечи'], ['neck', 'Шея'], ['other', 'Другое']]);
export const PRESSURE = opts([['normal', 'Нормальное'], ['high', 'Повышенное'], ['low', 'Пониженное'], ['unknown', 'Не знаю']]);
export const PREGNANCY = opts([['no', 'Нет'], ['pregnant', 'Беременность'], ['postpartum', 'Послеродовой период (до года)']]);
export const PARQ = opts([
  ['parq_chest', 'Боль в груди при физической нагрузке'],
  ['parq_dizzy', 'Головокружения или обмороки'],
  ['parq_breath', 'Одышка при небольшой нагрузке'],
  ['parq_joints', 'Боль в суставах или костях, которая усиливается от нагрузки'],
]);

/**
 * @typedef {{
 *   name: string, label: string,
 *   kind: 'heading' | 'date' | 'number' | 'text' | 'tel' | 'textarea' | 'radio' | 'yesno' | 'checks',
 *   col?: boolean, options?: ReadonlyArray<Option>, range?: { min: number, max: number }, unit?: string,
 *   required?: boolean | ((ctx: { sex: string }) => boolean), parent?: string, showIf?: (ctx: { sex: string }) => boolean,
 *   max?: number, hint?: string, placeholder?: string, wide?: boolean, flag?: string,
 * }} Field
 * @typedef {{ key: string, title: string, short: string, lead: string, required?: boolean, fields: ReadonlyArray<Field> }} Step
 */

/** @type {ReadonlyArray<Step>} */
export const STEPS = Object.freeze([
  {
    key: 'main', title: 'Основное и цели', short: 'Основное',
    lead: 'С чего начинаем и к чему идём.',
    fields: [
      { name: 'birth_date', label: 'Дата рождения', kind: 'date', col: true },
      { name: 'height_cm', label: 'Рост, см', kind: 'number', col: true, range: LIMITS.height, unit: 'см', placeholder: '170' },
      { name: 'weight_kg', label: 'Вес сейчас, кг', kind: 'number', col: true, range: LIMITS.weight, unit: 'кг', placeholder: '70',
        hint: 'Каждое изменение веса тренер увидит в динамике' },
      { name: 'target_weight_kg', label: 'Целевой вес, кг', kind: 'number', col: true, range: LIMITS.weight, unit: 'кг', placeholder: '65' },
      { name: 'sex', label: 'Пол', kind: 'radio', col: true, options: SEX },
      { name: 'goal_code', label: 'Цель', kind: 'radio', col: true, options: GOALS },
      { name: 'goal_term', label: 'За какой срок', kind: 'radio',
        options: opts([['1m', '1 месяц'], ['3m', '3 месяца'], ['6m', 'Полгода'], ['1y', 'Год'], ['none', 'Без срока']]) },
      { name: 'motivation', label: 'Мотивация: зачем вам это', kind: 'textarea', max: 1000,
        placeholder: 'Например: хочу без одышки подниматься на 5-й этаж' },
    ],
  },
  {
    key: 'medical', title: 'Здоровье', short: 'Здоровье', required: true,
    lead: 'Обязательный блок: тренер учтёт ограничения и не даст опасную нагрузку. Если чего-то нет — отметьте «Нет».',
    fields: [
      { name: 'chronic_any', label: 'Хронические заболевания', kind: 'yesno', required: true },
      { name: 'chronic', label: 'Какие', kind: 'textarea', parent: 'chronic_any', required: true, flag: 'Хронические заболевания' },
      { name: 'injuries_any', label: 'Травмы и операции', kind: 'yesno', required: true },
      { name: 'injuries', label: 'Что и когда', kind: 'textarea', col: true, parent: 'injuries_any', required: true,
        placeholder: 'Например: разрыв мениска правого колена, операция в 2022', flag: 'Травмы и операции' },
      { name: 'pain_any', label: 'Боли и ограничения в движении', kind: 'yesno', required: true },
      { name: 'pain_areas', label: 'Где', kind: 'checks', options: PAIN_AREAS, parent: 'pain_any', required: true },
      { name: 'pain_notes', label: 'Подробнее', kind: 'textarea', parent: 'pain_any', max: 1000 },
      { name: 'pressure', label: 'Давление', kind: 'radio', options: PRESSURE, required: true },
      { name: 'heart', label: 'Проблемы с сердцем', kind: 'yesno', required: true },
      { name: 'heart_notes', label: 'Что именно', kind: 'textarea', parent: 'heart', max: 1000 },
      { name: 'diabetes', label: 'Диабет', kind: 'yesno', required: true },
      { name: 'asthma', label: 'Астма', kind: 'yesno', required: true },
      { name: 'allergies_any', label: 'Аллергии', kind: 'yesno', required: true },
      { name: 'allergies', label: 'На что', kind: 'textarea', parent: 'allergies_any', required: true, max: 1000, flag: 'Аллергии' },
      { name: 'medications_any', label: 'Принимаете лекарства постоянно', kind: 'yesno', required: true },
      { name: 'medications', label: 'Какие', kind: 'textarea', parent: 'medications_any', required: true, max: 1000, flag: 'Лекарства' },
      { name: 'doctor_any', label: 'Есть ограничения от врача', kind: 'yesno', required: true },
      { name: 'doctor_limits', label: 'Какие', kind: 'textarea', parent: 'doctor_any', required: true, max: 1000, flag: 'Ограничения врача' },
      { name: 'parq', label: 'Скрининг перед нагрузкой (PAR-Q): бывает ли у вас…', kind: 'heading' },
      ...PARQ.map((q) => /** @type {Field} */ ({ name: q.code, label: q.label, kind: 'yesno', required: true })),
      { name: 'pregnancy', label: 'Для женщин: беременность или послеродовой период', kind: 'radio', options: PREGNANCY,
        showIf: ({ sex }) => sex !== 'male', required: ({ sex }) => sex === 'female' },
    ],
  },
  {
    key: 'experience', title: 'Опыт и возможности', short: 'Опыт',
    lead: 'Что уже умеете и где будете заниматься.',
    fields: [
      { name: 'experience_level', label: 'Стаж тренировок', kind: 'radio', col: true, options: EXPERIENCE },
      { name: 'sports', label: 'Чем занимались раньше', kind: 'textarea', max: 1000, placeholder: 'Например: плавание в школе, 2 года йоги' },
      { name: 'likes', label: 'Что нравится в тренировках', kind: 'textarea', max: 1000 },
      { name: 'dislikes', label: 'Что не нравится', kind: 'textarea', max: 1000 },
      { name: 'place', label: 'Где тренируетесь', kind: 'radio',
        options: opts([['gym', 'В зале'], ['home', 'Дома'], ['both', 'Зал и дом'], ['outdoor', 'На улице']]) },
      { name: 'equipment', label: 'Оборудование, которое есть', kind: 'checks',
        options: opts([['dumbbells', 'Гантели'], ['barbell', 'Штанга'], ['kettlebell', 'Гиря'], ['bands', 'Резинки'],
          ['pullup_bar', 'Турник'], ['bench', 'Скамья'], ['machines', 'Тренажёры'], ['mat', 'Коврик']]) },
      { name: 'workouts_per_week', label: 'Сколько раз в неделю реально', kind: 'radio', col: true, options: range(1, 7) },
      { name: 'session_minutes', label: 'Время на тренировку', kind: 'radio',
        options: opts([['30', 'До 30 минут'], ['45', '45 минут'], ['60', 'Час'], ['90', 'Полтора часа и больше']]) },
    ],
  },
  {
    key: 'lifestyle', title: 'Образ жизни', short: 'Образ жизни',
    lead: 'Восстановление зависит от сна, стресса и движения в течение дня.',
    fields: [
      { name: 'work', label: 'Работа', kind: 'radio', options: opts([['sitting', 'Сидячая'], ['standing', 'На ногах'], ['physical', 'Физическая']]) },
      { name: 'steps', label: 'Шагов в день', kind: 'radio',
        options: opts([['lt3', 'До 3 тысяч'], ['3_7', '3–7 тысяч'], ['7_10', '7–10 тысяч'], ['gt10', 'Больше 10 тысяч'], ['unknown', 'Не знаю']]) },
      { name: 'sleep_hours', label: 'Сон, часов в сутки', kind: 'number', range: LIMITS.sleep, unit: 'ч', placeholder: '7' },
      { name: 'sleep_quality', label: 'Качество сна', kind: 'radio', options: opts([['good', 'Хорошее'], ['ok', 'Среднее'], ['bad', 'Плохое']]) },
      { name: 'stress', label: 'Стресс: 1 — спокойно, 10 — очень сильный', kind: 'radio', options: range(1, 10) },
      { name: 'smoking', label: 'Курение', kind: 'radio', options: opts([['no', 'Не курю'], ['sometimes', 'Иногда'], ['yes', 'Курю']]) },
      { name: 'alcohol', label: 'Алкоголь', kind: 'radio',
        options: opts([['no', 'Не пью'], ['rare', 'Редко'], ['weekly', 'Каждую неделю'], ['often', 'Часто']]) },
    ],
  },
  {
    key: 'nutrition', title: 'Питание', short: 'Питание',
    lead: 'Без подсчётов: как вы едите сейчас.',
    fields: [
      { name: 'meals', label: 'Приёмов пищи в день', kind: 'radio', options: range(1, 6, (n) => (n === 6 ? '6+' : String(n))) },
      { name: 'water', label: 'Воды в день', kind: 'radio',
        options: opts([['lt1', 'Меньше 1 л'], ['1_2', '1–2 л'], ['2_3', '2–3 л'], ['gt3', 'Больше 3 л']]) },
      { name: 'dietary_notes', label: 'Аллергии и непереносимость продуктов', kind: 'textarea', col: true,
        placeholder: 'Например: без лактозы, аллергия на орехи' },
      { name: 'food_avoid', label: 'Что не едите', kind: 'textarea', max: 1000 },
      { name: 'diets', label: 'Диеты в прошлом и результат', kind: 'textarea', max: 1000 },
      { name: 'cook', label: 'Кто готовит', kind: 'radio',
        options: opts([['self', 'Сам(а)'], ['family', 'Кто-то в семье'], ['out', 'Ем вне дома'], ['mixed', 'По-разному']]) },
    ],
  },
  {
    key: 'measures', title: 'Замеры', short: 'Замеры',
    lead: 'Необязательно. Сантиметровой лентой, утром, по одним и тем же точкам.',
    fields: [
      { name: 'chest', label: 'Грудь, см', kind: 'number', range: LIMITS.girth, unit: 'см' },
      { name: 'waist', label: 'Талия, см', kind: 'number', range: LIMITS.girth, unit: 'см' },
      { name: 'belly', label: 'Живот, см', kind: 'number', range: LIMITS.girth, unit: 'см' },
      { name: 'hips', label: 'Бёдра (ягодицы), см', kind: 'number', range: LIMITS.girth, unit: 'см' },
      { name: 'arm', label: 'Рука (бицепс), см', kind: 'number', range: LIMITS.girth, unit: 'см' },
      { name: 'thigh', label: 'Бедро, см', kind: 'number', range: LIMITS.girth, unit: 'см' },
    ],
  },
  {
    key: 'contacts', title: 'Контакты', short: 'Контакты',
    lead: 'Видит только ваш тренер.',
    fields: [
      { name: 'phone', label: 'Телефон', kind: 'tel', placeholder: '+7 900 000-00-00' },
      { name: 'emergency_name', label: 'Экстренный контакт: имя', kind: 'text', placeholder: 'Например: Ольга, сестра' },
      { name: 'emergency_phone', label: 'Экстренный контакт: телефон', kind: 'tel' },
    ],
  },
]);

/** @param {string} key */
export function stepByKey(key) { return STEPS.find((s) => s.key === key) ?? STEPS[0]; }

/** @param {string} code */
export function goalLabel(code) { return [...GOALS, ...LEGACY_GOALS].find((g) => g.code === code)?.label ?? ''; }
/** @param {string} code */
export function experienceLabel(code) { return EXPERIENCE.find((g) => g.code === code)?.label ?? ''; }

/** @param {Date} d */
function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Full years between a YYYY-MM-DD birth date and `now` (local calendar), or null.
 * @param {string | null | undefined} birthDate @param {Date} [now]
 */
export function ageFromBirthDate(birthDate, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthDate ?? ''));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < mo || (now.getMonth() + 1 === mo && now.getDate() < d)) age -= 1;
  return age >= 0 ? age : null;
}

/** «34 года», «21 год», «11 лет». @param {number} n */
export function yearsWord(n) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return `${n} лет`;
  if (b === 1) return `${n} год`;
  if (b >= 2 && b <= 4) return `${n} года`;
  return `${n} лет`;
}

/** «1 тренировка», «3 тренировки», «5 тренировок». @param {number} n */
export function workoutsWord(n) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return `${n} тренировок`;
  if (b === 1) return `${n} тренировка`;
  if (b >= 2 && b <= 4) return `${n} тренировки`;
  return `${n} тренировок`;
}

/** «78,5»; text that is not a number is returned as typed (kept in the form after an error). @param {unknown} n */
export function kg(n) {
  if (n == null || n === '') return '';
  const x = Number(String(n).replace(',', '.'));
  return Number.isFinite(x) ? String(Math.round(x * 10) / 10).replace('.', ',') : String(n);
}

/** @param {any} intake */
function answersOf(intake) {
  const a = intake?.answers;
  return a && typeof a === 'object' && !Array.isArray(a) ? a : {};
}

/** @param {any} intake @param {string} stepKey @param {Field} f */
function storedValue(intake, stepKey, f) {
  if (!intake) return undefined;
  if (f.col) return intake[f.name];
  const v = answersOf(intake)[stepKey]?.[f.name];
  // A first-questionnaire «Травмы» text counts as «Да».
  if (v == null && f.name === 'injuries_any' && String(intake.injuries ?? '').trim()) return 'yes';
  return v;
}

/** @param {any} intake */
const ctxOf = (intake) => ({ sex: String(intake?.sex ?? '') });
/** @param {Field} f @param {{ sex: string }} ctx */
const shown = (f, ctx) => !f.showIf || f.showIf(ctx);
/** @param {Field} f @param {{ sex: string }} ctx */
const isRequired = (f, ctx) => (typeof f.required === 'function' ? f.required(ctx) : Boolean(f.required));
/** @param {unknown} v */
const blank = (v) => v == null || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * Values of one block for the form: the unsaved draft when there is one,
 * else what is saved (numbers in the Russian «78,5» style).
 * @param {any} intake @param {string} stepKey @param {Record<string, any> | null} [draft]
 * @returns {Record<string, any>}
 */
export function stepValues(intake, stepKey, draft = null) {
  if (draft) return draft;
  /** @type {Record<string, any>} */
  const out = {};
  for (const f of stepByKey(stepKey).fields) {
    if (f.kind === 'heading') continue;
    const v = storedValue(intake, stepKey, f);
    if (v == null) continue;
    out[f.name] = f.kind === 'number' ? kg(v) : f.kind === 'checks' ? (Array.isArray(v) ? v.map(String) : []) : String(v);
  }
  return out;
}

const PHONE = /^\+?[\d\s()-]{5,24}$/;

/**
 * Checks the raw values of one block (strings and string arrays from the
 * form). Returns the typed columns and the block's answers to save, or
 * Russian messages per field. The medical block requires every question;
 * a «Да» needs its details where the owner asked for them.
 * @param {string} stepKey @param {Record<string, unknown>} raw
 * @param {{ now?: Date, intake?: any }} [opts]
 * @returns {{ ok: true, columns: Record<string, any>, block: Record<string, any> } | { ok: false, errors: Record<string, string> }}
 */
export function readIntakeStep(stepKey, raw, { now = new Date(), intake = null } = {}) {
  const step = stepByKey(stepKey);
  const ctx = { sex: String((stepKey === 'main' ? raw.sex : intake?.sex) ?? '') };
  /** @type {Record<string, string>} */
  const errors = {};
  /** @type {Record<string, any>} */
  const columns = {};
  /** @type {Record<string, any>} */
  const block = {};
  const str = (/** @type {string} */ k) => (Array.isArray(raw[k]) ? '' : String(raw[k] ?? '').trim());
  /** @param {Field} f @param {any} v */
  const put = (f, v) => {
    if (f.col) columns[f.name] = blank(v) ? null : v;
    else if (!blank(v)) block[f.name] = v;
  };

  for (const f of step.fields) {
    if (f.kind === 'heading' || !shown(f, ctx)) continue;
    if (f.parent && str(f.parent) !== 'yes') { put(f, null); continue; }
    let v = /** @type {any} */ (null);
    if (f.kind === 'date') {
      const d = str(f.name);
      if (d && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`)))) errors[f.name] = 'Укажите дату в формате ДД.ММ.ГГГГ';
      else if (d && (d < LIMITS.minBirthDate || d > isoDate(now))) errors[f.name] = 'Проверьте дату рождения';
      else v = d || null;
    } else if (f.kind === 'number') {
      const s = str(f.name).replace(',', '.');
      const r = f.range ?? { min: 0, max: 1e6 };
      if (s) {
        const n = Number(s);
        if (!Number.isFinite(n) || n < r.min || n > r.max) errors[f.name] = `${f.label.replace(/,.*$/, '')}: от ${r.min} до ${r.max}`;
        else v = Math.round(n * 10) / 10;
      }
    } else if (f.kind === 'radio' || f.kind === 'yesno') {
      const s = str(f.name);
      const options = f.kind === 'yesno' ? YES_NO : (f.options ?? []);
      const legacy = f.name === 'goal_code' ? LEGACY_GOALS : f.name === 'sex' ? SEX_LABELS : [];
      if (s && ![...options, ...legacy].some((o) => o.code === s)) errors[f.name] = 'Выберите ответ из списка';
      else v = s || null;
      if (v != null && f.name === 'workouts_per_week') v = Number(v);
    } else if (f.kind === 'checks') {
      const list = [raw[f.name] ?? []].flat().map((x) => String(x));
      if (list.some((c) => !(f.options ?? []).some((o) => o.code === c))) errors[f.name] = 'Выберите из списка';
      else v = (f.options ?? []).map((o) => o.code).filter((c) => list.includes(c));
    } else {
      const s = str(f.name);
      const max = f.max ?? (f.kind === 'textarea' ? LIMITS.text : LIMITS.line);
      if (s.length > max) errors[f.name] = `Не больше ${max} символов`;
      else if (s && f.kind === 'tel' && !PHONE.test(s)) errors[f.name] = 'Номер телефона: цифры, можно +, пробелы, скобки и дефисы';
      else v = s || null;
    }
    if (!errors[f.name] && blank(v) && isRequired(f, ctx)) {
      errors[f.name] = f.parent ? (f.kind === 'checks' ? 'Отметьте хотя бы одно' : 'Уточните, пожалуйста') : 'Выберите ответ';
    }
    if (!errors[f.name]) put(f, v);
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, columns, block };
}

/**
 * The row to upsert after a block is saved: the block's typed columns and
 * every saved answer with this block replaced. Changed girth measurements
 * get the date they were taken («on»).
 * @param {any} intake @param {string} stepKey
 * @param {{ columns: Record<string, any>, block: Record<string, any> }} checked @param {Date} [now]
 */
export function intakeSaveRow(intake, stepKey, checked, now = new Date()) {
  const answers = { ...answersOf(intake) };
  const block = { ...checked.block };
  if (stepKey === 'measures') {
    const prev = answers.measures ?? {};
    const keys = stepByKey('measures').fields.map((f) => f.name);
    const changed = keys.some((k) => (prev[k] ?? null) !== (block[k] ?? null));
    if (keys.some((k) => block[k] != null)) block.on = changed || !prev.on ? isoDate(now) : prev.on;
  }
  if (Object.keys(block).length) answers[stepKey] = block;
  else delete answers[stepKey];
  return { ...checked.columns, answers };
}

/**
 * Medical block: complete when every required question has an answer.
 * @param {any} intake @returns {{ complete: boolean, answered: number, missing: string[] }}
 */
export function medicalStatus(intake) {
  const ctx = ctxOf(intake);
  const missing = [];
  let answered = 0;
  for (const f of stepByKey('medical').fields) {
    if (f.kind === 'heading' || !shown(f, ctx)) continue;
    const v = storedValue(intake, 'medical', f);
    if (!blank(v) && !f.parent) answered += 1;
    const parent = f.parent ? stepByKey('medical').fields.find((p) => p.name === f.parent) : null;
    if (parent && storedValue(intake, 'medical', parent) !== 'yes') continue;
    if (isRequired(f, ctx) && blank(v)) missing.push(f.name);
  }
  return { complete: Boolean(intake) && missing.length === 0, answered, missing };
}

/**
 * «empty» / «partial» / «full» per block, for the step list and the trainer.
 * @param {any} intake @param {string} stepKey @returns {'empty' | 'partial' | 'full'}
 */
export function stepStatus(intake, stepKey) {
  if (stepKey === 'medical') {
    const m = medicalStatus(intake);
    return m.complete ? 'full' : m.answered ? 'partial' : 'empty';
  }
  const ctx = ctxOf(intake);
  const fields = stepByKey(stepKey).fields.filter((f) => f.kind !== 'heading' && !f.parent && shown(f, ctx));
  const filled = fields.filter((f) => !blank(storedValue(intake, stepKey, f))).length;
  return filled === 0 ? 'empty' : filled === fields.length ? 'full' : 'partial';
}

/**
 * Overall state for the trainer's «Анкета» row and the client's reminder.
 * @param {any} intake @returns {'не заполнена' | 'заполнена частично' | 'заполнена'}
 */
export function intakeOverallStatus(intake) {
  if (!intake) return 'не заполнена';
  const required = STEPS.filter((s) => s.key !== 'measures');
  return required.every((s) => stepStatus(intake, s.key) === 'full') ? 'заполнена' : 'заполнена частично';
}

/**
 * The client sees the questionnaire right after accepting a trainer's
 * invitation, once: not when it is already filled or was put off.
 * @param {{ role?: string, accepted?: boolean, dismissed?: boolean, filled?: boolean }} p
 */
export function shouldOfferIntake({ role, accepted, dismissed, filled }) {
  return role === 'client' && Boolean(accepted) && !dismissed && !filled;
}

/** @param {string} name @param {string | undefined} error @param {string} [hint] */
function aria(name, error, hint) {
  const described = [hint ? `intake-hint-${name}` : '', error ? `intake-err-${name}` : ''].filter(Boolean).join(' ');
  return `${described ? ` aria-describedby="${described}"` : ''}${error ? ' aria-invalid="true"' : ''}`;
}
/** @param {string} name @param {string | undefined} error */
const errorHtml = (name, error) => (error ? `<p class="intake-error" id="intake-err-${name}">${esc(error)}</p>` : '');

/** @param {Field} f @param {any} value @param {string | undefined} error @param {Date} now */
function fieldHtml(f, value, error, now) {
  const id = `intake-${f.name}`;
  if (f.kind === 'radio' || f.kind === 'yesno' || f.kind === 'checks') {
    let options = f.kind === 'yesno' ? YES_NO : (f.options ?? []);
    if (f.name === 'goal_code' && LEGACY_GOALS.some((g) => g.code === value)) options = [...options, ...LEGACY_GOALS];
    if (f.name === 'sex' && value === 'other') options = SEX_LABELS;
    const type = f.kind === 'checks' ? 'checkbox' : 'radio';
    const chosen = f.kind === 'checks' ? [value ?? []].flat().map(String) : [String(value ?? '')];
    const cls = `dba-chips intake-choice${f.kind === 'yesno' ? ' intake-yn' : ''}${f.parent ? ' intake-sub' : ''}`;
    const req = isRequired(f, { sex: '' }) && !f.parent ? ' <span class="intake-req" aria-hidden="true">*</span>' : '';
    const chips = options.map((o) => `<label class="dba-chip"><input type="${type}" name="${f.name}" value="${esc(o.code)}"${chosen.includes(o.code) ? ' checked' : ''}>${esc(o.label)}</label>`).join('');
    // «Да / Нет» questions are one compact row: the question on the left, the two chips on the right.
    if (f.kind === 'yesno') {
      return `<fieldset class="${cls}" id="${id}"${aria(f.name, error)}>
    <legend class="visually-hidden">${esc(f.label)}</legend>
    <div class="intake-yn-row"><span class="intake-yn-q" aria-hidden="true">${esc(f.label)}${req}</span><span class="intake-yn-opts">${chips}</span></div>
    ${errorHtml(f.name, error)}
  </fieldset>`;
    }
    return `<fieldset class="${cls}" id="${id}"${aria(f.name, error)}>
    <legend>${esc(f.label)}${req}</legend>
    ${chips}
    ${errorHtml(f.name, error)}
  </fieldset>`;
  }
  const hint = f.hint ?? '';
  const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : '';
  let input;
  if (f.kind === 'textarea') {
    input = `<textarea id="${id}" name="${f.name}" rows="3" maxlength="${f.max ?? LIMITS.text}"${aria(f.name, error, hint)}${ph}>${esc(value)}</textarea>`;
  } else {
    const type = f.kind === 'date' ? 'date' : f.kind === 'tel' ? 'tel' : 'text';
    const extra = f.kind === 'date' ? ` min="${LIMITS.minBirthDate}" max="${isoDate(now)}" autocomplete="bday"`
      : f.kind === 'number' ? ' inputmode="decimal"' : f.kind === 'tel' ? ` autocomplete="${f.name === 'phone' ? 'tel' : 'off'}" maxlength="24"`
        : ` maxlength="${f.max ?? LIMITS.line}"`;
    input = `<input id="${id}" name="${f.name}" type="${type}" value="${esc(value)}"${aria(f.name, error, hint)}${extra}${ph}>`;
  }
  return `<div class="intake-field${f.kind === 'textarea' ? ' intake-field--wide' : ''}${f.parent ? ' intake-sub' : ''}"><label for="${id}">${esc(f.label)}</label>${input}
    ${hint ? `<p class="mut intake-hint" id="intake-hint-${f.name}">${esc(hint)}</p>` : ''}${errorHtml(f.name, error)}</div>`;
}

const STATUS_TEXT = { full: 'заполнен', partial: 'частично', empty: 'пусто' };

/**
 * Step list with the state of every block, and the progress line.
 * @param {any} intake @param {string} current
 */
export function intakeStepsHtml(intake, current) {
  const index = STEPS.findIndex((s) => s.key === current);
  const done = STEPS.filter((s) => stepStatus(intake, s.key) === 'full').length;
  const medicalMissing = !medicalStatus(intake).complete;
  return `<div class="intake-progress">
    <p class="intake-progress-text">Шаг ${index + 1} из ${STEPS.length} · заполнено блоков: ${done} из ${STEPS.length}</p>
    <div class="intake-bar" role="progressbar" aria-label="Заполнено блоков анкеты" aria-valuemin="0" aria-valuemax="${STEPS.length}" aria-valuenow="${done}"><span style="width:${Math.round((done / STEPS.length) * 100)}%"></span></div>
    <ol class="intake-steps">${STEPS.map((s, i) => {
      const st = stepStatus(intake, s.key);
      const must = s.required && medicalMissing;
      return `<li><button type="button" class="intake-step intake-step--${st}${must ? ' intake-step--must' : ''}" data-step="${s.key}"${s.key === current ? ' aria-current="step"' : ''} onclick="goIntakeStep('${s.key}')">
        <span class="intake-step-n" aria-hidden="true">${st === 'full' ? '✓' : i + 1}</span><span class="intake-step-t">${esc(s.short)}</span>
        <span class="visually-hidden">: ${must ? 'обязательно, ' : ''}${STATUS_TEXT[st]}</span>${must ? '<span class="intake-step-must" title="Обязательный блок" aria-hidden="true"></span>' : ''}</button></li>`;
    }).join('')}</ol>
  </div>`;
}

/**
 * One block of the questionnaire («Моя анкета» and the pop-up after an invitation).
 * @param {{ intake?: any, step?: string, draft?: Record<string, any> | null, welcome?: boolean, busy?: boolean,
 *           errors?: Record<string, string>, message?: string, now?: Date, photosHref?: string }} p
 */
export function intakeFormHtml({ intake = null, step = 'main', draft = null, welcome = false, busy = false, errors = {},
  message = '', now = new Date(), photosHref = '' } = {}) {
  const s = stepByKey(step);
  const index = STEPS.indexOf(s);
  const last = index === STEPS.length - 1;
  const values = stepValues(intake, s.key, draft);
  const ctx = { sex: String((s.key === 'main' ? values.sex : intake?.sex) ?? '') };
  const parts = [];
  for (const f of s.fields) {
    if (!shown(f, ctx)) continue;
    if (f.kind === 'heading') { parts.push(`<h3 class="intake-sub-h">${esc(f.label)}</h3>`); continue; }
    const html = fieldHtml(f, values[f.name], errors[f.name], now);
    // Details of a «Да» answer sit in a box right after the question; CSS hides it until «Да» is chosen.
    if (f.parent) {
      const prev = parts.length - 1;
      if (parts[prev].startsWith('<div class="intake-details"')) parts[prev] = parts[prev].replace(/<\/div>$/, `${html}</div>`);
      else parts.push(`<div class="intake-details" data-details-of="${f.parent}">${html}</div>`);
    } else parts.push(html);
  }
  const photos = s.key === 'measures' && photosHref
    ? `<p class="intake-photos-link">Фото прогресса — в разделе <a href="${esc(photosHref)}">«Мои фотографии»</a>.</p>` : '';
  const grid = ['main', 'measures', 'contacts'].includes(s.key);
  return `${intakeStepsHtml(intake, s.key)}
  <form id="intake-form" class="intake-form" data-step="${s.key}" novalidate onsubmit="saveIntake(event)" oninput="intakeDraftInput(event)" onchange="intakeDraftInput(event)">
    <h2>${esc(s.title)}${s.required ? ' <span class="tag intake-must">обязательно</span>' : ''}</h2>
    <p class="mut intake-step-lead">${esc(s.lead)}</p>
    <div class="${grid ? 'intake-grid' : 'intake-stack'}">${parts.join('\n')}</div>
    ${photos}
    <div class="intake-actions">
      ${index > 0 ? `<button type="button" id="intake-back" onclick="goIntakeStep('${STEPS[index - 1].key}')"${busy ? ' disabled' : ''}>← Назад</button>` : ''}
      <button class="pri" id="intake-save" type="submit" value="${last ? 'done' : 'next'}"${busy ? ' disabled aria-busy="true"' : ''}>${busy ? 'Сохраняем…' : last ? 'Сохранить анкету' : 'Сохранить и дальше'}</button>
      ${last ? '' : `<button type="submit" id="intake-exit" value="exit"${busy ? ' disabled' : ''}>Сохранить и выйти</button>`}
      ${welcome ? `<button type="button" id="intake-later" onclick="skipIntake()"${busy ? ' disabled' : ''}>Заполнить позже</button>` : ''}
    </div>
    <p class="mut intake-draft-note">Черновик хранится на этом устройстве, пока вы не нажмёте «Сохранить».</p>
    <p class="intake-error" id="intake-message" role="alert">${esc(message)}</p>
  </form>`;
}

/** @param {ReadonlyArray<Option>} options @param {unknown} code */
const labelOf = (options, code) => options.find((o) => o.code === String(code))?.label ?? '';

/** @param {Field} f @param {any} v */
function answerText(f, v) {
  if (blank(v)) return '';
  if (f.name === 'goal_code') return goalLabel(v);
  if (f.name === 'sex') return labelOf(SEX_LABELS, v);
  if (f.name === 'workouts_per_week') return workoutsWord(Number(v));
  if (f.kind === 'yesno') return labelOf(YES_NO, v);
  if (f.kind === 'radio') return labelOf(f.options ?? [], v);
  if (f.kind === 'checks') return [v].flat().map((c) => labelOf(f.options ?? [], c)).filter(Boolean).join(', ');
  if (f.kind === 'number') return `${kg(v)}${f.unit ? ` ${f.unit}` : ''}`;
  return String(v);
}

const LEGACY_LABELS = { goal: 'Цель (текстом)', experience: 'Опыт (текстом)', activity_level: 'Активность' };
const ACTIVITY = opts([['sedentary', 'Сидячий образ жизни'], ['light', 'Лёгкая'], ['moderate', 'Средняя'], ['high', 'Высокая'], ['very_high', 'Очень высокая']]);

/**
 * Red flags of the medical block for the top of the trainer's client card.
 * @param {any} intake @returns {Array<{ label: string, text: string }>}
 */
export function redFlags(intake) {
  if (!intake) return [];
  const m = answersOf(intake).medical ?? {};
  /** @type {Array<{ label: string, text: string }>} */
  const flags = [];
  const yes = (/** @type {string} */ k) => m[k] === 'yes';
  const injuries = String(intake.injuries ?? '').trim();
  if (injuries && m.injuries_any !== 'no') flags.push({ label: 'Травмы и операции', text: injuries });
  if (m.pressure === 'high' || m.pressure === 'low') flags.push({ label: 'Давление', text: labelOf(PRESSURE, m.pressure) });
  if (yes('medications_any')) flags.push({ label: 'Лекарства', text: m.medications || 'да' });
  if (yes('doctor_any')) flags.push({ label: 'Ограничения врача', text: m.doctor_limits || 'да' });
  if (yes('pain_any')) {
    const areas = [m.pain_areas ?? []].flat().map((c) => labelOf(PAIN_AREAS, c)).filter(Boolean).join(', ');
    flags.push({ label: 'Боли и ограничения', text: [areas, m.pain_notes].filter(Boolean).join('. ') || 'да' });
  }
  if (yes('heart')) flags.push({ label: 'Сердце', text: m.heart_notes || 'есть проблемы' });
  if (yes('chronic_any')) flags.push({ label: 'Хронические заболевания', text: m.chronic || 'да' });
  if (yes('diabetes')) flags.push({ label: 'Диабет', text: 'да' });
  if (yes('asthma')) flags.push({ label: 'Астма', text: 'да' });
  const parq = PARQ.filter((q) => yes(q.code)).map((q) => q.label.toLowerCase());
  if (parq.length) flags.push({ label: 'PAR-Q: «да»', text: parq.join('; ') });
  if (m.pregnancy === 'pregnant' || m.pregnancy === 'postpartum') flags.push({ label: 'Беременность', text: labelOf(PREGNANCY, m.pregnancy) });
  if (yes('allergies_any')) flags.push({ label: 'Аллергии', text: m.allergies || 'да' });
  return flags;
}

/**
 * «Красные флаги» card at the top of the trainer's client card.
 * @param {any} intake
 */
export function intakeRedFlagsHtml(intake) {
  const status = medicalStatus(intake);
  const flags = redFlags(intake);
  if (!status.complete && !flags.length) {
    return `<section class="card red-flags red-flags--unknown" aria-label="Здоровье клиента"><h2>Здоровье: медблок анкеты не заполнен</h2>
      <p class="mut">Уточните у клиента травмы, давление, лекарства и ограничения врача до первой нагрузки.</p></section>`;
  }
  if (!flags.length) {
    return `<section class="red-flags red-flags--none" aria-label="Здоровье клиента"><p>✓ Медблок анкеты заполнен, красных флагов нет</p></section>`;
  }
  return `<section class="card red-flags" aria-label="Красные флаги здоровья"><h2>Красные флаги здоровья</h2>
    <ul class="red-flags-list">${flags.map((f) => `<li><strong>${esc(f.label)}:</strong> <span class="intake-text">${esc(f.text)}</span></li>`).join('')}</ul>
    ${status.complete ? '' : '<p class="mut">Медблок заполнен не до конца — уточните остальное у клиента.</p>'}</section>`;
}

/**
 * Read-only questionnaire for the trainer's trainee card: the 7 blocks, only
 * the answers given, plus the first questionnaire's free-text answers.
 * @param {any} intake @param {{ now?: Date }} [opts]
 */
export function intakeSummaryHtml(intake, { now = new Date() } = {}) {
  if (!intake) {
    return `<div class="card intake-summary intake-summary--empty"><h2>Анкета</h2>
      <p><span class="tag intake-status">Анкета не заполнена</span></p>
      <p class="mut">Клиент может заполнить её в разделе «Моя анкета» — она появится здесь.</p></div>`;
  }
  /** @param {string} label @param {string} html */
  const row = (label, html) => `<div class="intake-row"><dt>${esc(label)}</dt><dd>${html}</dd></div>`;
  const ctx = ctxOf(intake);
  const blocks = STEPS.map((s) => {
    const rows = [];
    for (const f of s.fields) {
      if (f.kind === 'heading' || !shown(f, ctx)) continue;
      const v = storedValue(intake, s.key, f);
      if (f.name === 'birth_date') {
        const age = ageFromBirthDate(v, now);
        if (age != null) rows.push(row('Возраст', esc(yearsWord(age))));
        continue;
      }
      const text = answerText(f, v);
      if (!text) continue;
      // «Да» with its details answered: one row «Травмы и операции — Мениск, 2022».
      const children = s.fields.filter((c) => c.parent === f.name);
      if (f.kind === 'yesno' && v === 'yes' && children.some((c) => !blank(storedValue(intake, s.key, c)))) continue;
      const parentLabel = s.fields.find((p) => p.name === f.parent)?.label ?? '';
      const siblings = s.fields.filter((c) => c.parent && c.parent === f.parent).length;
      const label = f.parent ? (siblings > 1 ? `${parentLabel}: ${f.label.toLowerCase()}` : parentLabel) : f.label.replace(/, (см|кг)$/, '');
      rows.push(row(label, `<span class="intake-text">${esc(text)}</span>`));
    }
    if (s.key === 'measures' && answersOf(intake).measures?.on) {
      rows.push(row('Дата замеров', esc(new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium' }).format(new Date(`${answersOf(intake).measures.on}T12:00:00`)))));
    }
    const st = stepStatus(intake, s.key);
    const badge = s.required && st !== 'full' ? ` <span class="tag intake-status">${st === 'empty' ? 'не заполнен' : 'заполнен не до конца'}</span>` : '';
    return `<section class="intake-block"><h3>${esc(s.title)}${badge}</h3>${rows.length
      ? `<dl class="intake-list">${rows.join('')}</dl>` : '<p class="mut">не заполнено</p>'}</section>`;
  });
  const legacy = answersOf(intake).legacy ?? {};
  const legacyRows = Object.entries(LEGACY_LABELS).filter(([k]) => legacy[k])
    .map(([k, label]) => row(label, `<span class="intake-text">${esc(k === 'activity_level' ? labelOf(ACTIVITY, legacy[k]) || legacy[k] : legacy[k])}</span>`));
  if (legacyRows.length) blocks.push(`<section class="intake-block"><h3>Из прежней анкеты</h3><dl class="intake-list">${legacyRows.join('')}</dl></section>`);
  const updated = intake.updated_at ? new Date(intake.updated_at) : null;
  const updatedText = updated && !Number.isNaN(updated.getTime())
    ? new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium' }).format(updated) : '';
  return `<div class="card intake-summary"><h2>Анкета</h2>${blocks.join('')}
    ${updatedText ? `<p class="mut">Обновлено: ${esc(updatedText)}</p>` : ''}</div>`;
}
