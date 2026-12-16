// @ts-check
// DBA-M02 «Анкета клиента»: answer dictionaries, form validation and HTML
// renderers (no I/O). Ranges mirror the CHECK constraints of client_intakes
// (migrations 20261211090100 and 20261216120000). All values are escaped.
import { esc } from './catalogue-cards.js';

export const GOALS = Object.freeze([
  { code: 'weight_loss', label: 'Похудение' },
  { code: 'muscle_gain', label: 'Набор массы' },
  { code: 'maintenance', label: 'Поддержание формы' },
  { code: 'definition', label: 'Рельеф' },
]);

export const EXPERIENCE = Object.freeze([
  { code: 'none', label: 'Нет опыта' },
  { code: 'lt_1y', label: 'До года' },
  { code: '1_3y', label: '1–3 года' },
  { code: 'gt_3y', label: 'Больше 3 лет' },
]);

export const LIMITS = Object.freeze({
  height: { min: 50, max: 260 },
  weight: { min: 20, max: 400 },
  text: 2000,
  perWeek: { min: 1, max: 7 },
  minBirthDate: '1900-01-02',
});

/** Columns the questionnaire writes (the old free-text goal/experience are left alone). */
export const INTAKE_FIELDS = Object.freeze([
  'birth_date', 'height_cm', 'weight_kg', 'goal_code', 'experience_level',
  'injuries', 'dietary_notes', 'workouts_per_week',
]);

/** @param {string} code */
export function goalLabel(code) { return GOALS.find((g) => g.code === code)?.label ?? ''; }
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

/**
 * Checks raw form values (strings from inputs) and returns the row to save,
 * or Russian error messages per field. Every answer is optional.
 * @param {Record<string, unknown>} raw
 * @param {{ now?: Date }} [opts]
 * @returns {{ ok: true, intake: Record<string, string | number | null> } | { ok: false, errors: Record<string, string> }}
 */
export function readIntakeForm(raw, { now = new Date() } = {}) {
  /** @type {Record<string, string>} */
  const errors = {};
  /** @type {Record<string, string | number | null>} */
  const intake = {};
  const str = (/** @type {string} */ k) => String(raw[k] ?? '').trim();

  const birth = str('birth_date');
  if (!birth) intake.birth_date = null;
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || Number.isNaN(Date.parse(`${birth}T00:00:00Z`))) errors.birth_date = 'Укажите дату в формате ДД.ММ.ГГГГ';
  else if (birth < LIMITS.minBirthDate || birth > isoDate(now)) errors.birth_date = 'Проверьте дату рождения';
  else intake.birth_date = birth;

  /** @param {string} key @param {{ min: number, max: number }} range @param {string} what */
  const measure = (key, range, what) => {
    const v = str(key).replace(',', '.');
    if (!v) { intake[key] = null; return; }
    const n = Number(v);
    if (!Number.isFinite(n) || n < range.min || n > range.max) errors[key] = `${what}: от ${range.min} до ${range.max}`;
    else intake[key] = Math.round(n * 10) / 10;
  };
  measure('height_cm', LIMITS.height, 'Рост в сантиметрах');
  measure('weight_kg', LIMITS.weight, 'Вес в килограммах');

  const goal = str('goal_code');
  if (goal && !GOALS.some((g) => g.code === goal)) errors.goal_code = 'Выберите цель из списка';
  else intake.goal_code = goal || null;

  const exp = str('experience_level');
  if (exp && !EXPERIENCE.some((g) => g.code === exp)) errors.experience_level = 'Выберите опыт из списка';
  else intake.experience_level = exp || null;

  const week = str('workouts_per_week');
  if (!week) intake.workouts_per_week = null;
  else if (!/^\d+$/.test(week) || Number(week) < LIMITS.perWeek.min || Number(week) > LIMITS.perWeek.max) {
    errors.workouts_per_week = 'Выберите от 1 до 7 тренировок';
  } else intake.workouts_per_week = Number(week);

  for (const key of ['injuries', 'dietary_notes']) {
    const v = str(key);
    if (v.length > LIMITS.text) errors[key] = `Не больше ${LIMITS.text} символов`;
    else intake[key] = v || null;
  }

  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, intake };
}

/**
 * The client sees the questionnaire right after accepting a trainer's
 * invitation, once: not when it is already filled or was put off.
 * @param {{ role?: string, accepted?: boolean, dismissed?: boolean, filled?: boolean }} p
 */
export function shouldOfferIntake({ role, accepted, dismissed, filled }) {
  return role === 'client' && Boolean(accepted) && !dismissed && !filled;
}

/**
 * @param {{ name: string, legend: string, options: ReadonlyArray<{ code: string, label: string }>, value: unknown, error?: string }} p
 */
function radioGroup({ name, legend, options, value, error }) {
  const errId = `intake-err-${name}`;
  return `<fieldset class="dba-chips intake-choice" id="intake-${name}"${error ? ` aria-describedby="${errId}" aria-invalid="true"` : ''}>
    <legend>${esc(legend)}</legend>
    ${options.map((o) => `<label class="dba-chip"><input type="radio" name="${name}" value="${esc(o.code)}"${String(value ?? '') === o.code ? ' checked' : ''}>${esc(o.label)}</label>`).join('')}
    ${error ? `<p class="intake-error" id="${errId}">${esc(error)}</p>` : ''}
  </fieldset>`;
}

/**
 * @param {{ name: string, label: string, value: unknown, error?: string, type?: string, attrs?: string, hint?: string, multiline?: boolean }} p
 */
function field({ name, label, value, error, type = 'text', attrs = '', hint = '', multiline = false }) {
  const id = `intake-${name}`, errId = `intake-err-${name}`, hintId = `intake-hint-${name}`;
  const described = [hint ? hintId : '', error ? errId : ''].filter(Boolean).join(' ');
  const aria = `${described ? ` aria-describedby="${described}"` : ''}${error ? ' aria-invalid="true"' : ''}`;
  const input = multiline
    ? `<textarea id="${id}" name="${name}" rows="3" maxlength="${LIMITS.text}"${aria}${attrs}>${esc(value)}</textarea>`
    : `<input id="${id}" name="${name}" type="${type}" value="${esc(value)}"${aria}${attrs}>`;
  return `<div class="intake-field"><label for="${id}">${esc(label)}</label>${input}
    ${hint ? `<p class="mut intake-hint" id="${hintId}">${esc(hint)}</p>` : ''}
    ${error ? `<p class="intake-error" id="${errId}">${esc(error)}</p>` : ''}</div>`;
}

/**
 * The questionnaire form («Моя анкета» and the pop-up after registration).
 * @param {{ intake?: Record<string, any> | null, welcome?: boolean, busy?: boolean,
 *           errors?: Record<string, string>, message?: string, now?: Date }} p
 */
export function intakeFormHtml({ intake = null, welcome = false, busy = false, errors = {}, message = '', now = new Date() } = {}) {
  const v = intake || {};
  const week = Array.from({ length: 7 }, (_, i) => ({ code: String(i + 1), label: String(i + 1) }));
  return `<form id="intake-form" class="intake-form" novalidate onsubmit="saveIntake(event)">
    <h2>Тело и цель</h2>
    <div class="intake-grid">
      ${field({ name: 'birth_date', label: 'Дата рождения', value: v.birth_date, error: errors.birth_date, type: 'date',
        attrs: ` min="${LIMITS.minBirthDate}" max="${isoDate(now)}" autocomplete="bday"` })}
      ${field({ name: 'height_cm', label: 'Рост, см', value: kg(v.height_cm), error: errors.height_cm,
        attrs: ' inputmode="decimal" placeholder="170"' })}
      ${field({ name: 'weight_kg', label: 'Вес, кг', value: kg(v.weight_kg), error: errors.weight_kg,
        attrs: ' inputmode="decimal" placeholder="70"', hint: 'Каждое изменение веса тренер увидит в динамике' })}
    </div>
    ${radioGroup({ name: 'goal_code', legend: 'Цель', options: GOALS, value: v.goal_code, error: errors.goal_code })}
    ${radioGroup({ name: 'experience_level', legend: 'Опыт тренировок', options: EXPERIENCE, value: v.experience_level, error: errors.experience_level })}
    ${radioGroup({ name: 'workouts_per_week', legend: 'Сколько тренировок в неделю готовы делать', options: week,
      value: v.workouts_per_week == null ? '' : String(v.workouts_per_week), error: errors.workouts_per_week })}
    <h2>Здоровье и питание</h2>
    ${field({ name: 'injuries', label: 'Травмы и ограничения', value: v.injuries, error: errors.injuries, multiline: true,
      attrs: ' placeholder="Например: правое колено, без прыжков"' })}
    ${field({ name: 'dietary_notes', label: 'Питание и аллергии', value: v.dietary_notes, error: errors.dietary_notes, multiline: true,
      attrs: ' placeholder="Например: без лактозы, аллергия на орехи"' })}
    <div class="intake-actions">
      <button class="pri" id="intake-save" type="submit"${busy ? ' disabled aria-busy="true"' : ''}>${busy ? 'Сохраняем…' : 'Сохранить анкету'}</button>
      ${welcome ? `<button type="button" id="intake-later" onclick="skipIntake()"${busy ? ' disabled' : ''}>Заполнить позже</button>` : ''}
    </div>
    <p class="intake-error" id="intake-message" role="alert">${esc(message)}</p>
  </form>`;
}

/**
 * Read-only questionnaire for the trainer's trainee card.
 * @param {Record<string, any> | null | undefined} intake @param {{ now?: Date }} [opts]
 */
export function intakeSummaryHtml(intake, { now = new Date() } = {}) {
  if (!intake) {
    return `<div class="card intake-summary intake-summary--empty"><h2>Анкета</h2>
      <p><span class="tag intake-status">Анкета не заполнена</span></p>
      <p class="mut">Клиент может заполнить её в разделе «Моя анкета» — она появится здесь.</p></div>`;
  }
  const age = ageFromBirthDate(intake.birth_date, now);
  const dash = '<span class="mut">не указано</span>';
  /** @param {string} label @param {string} html */
  const row = (label, html) => `<div class="intake-row"><dt>${esc(label)}</dt><dd>${html || dash}</dd></div>`;
  const text = (/** @type {unknown} */ v) => (v ? `<span class="intake-text">${esc(v)}</span>` : '');
  const updated = intake.updated_at ? new Date(intake.updated_at) : null;
  const updatedText = updated && !Number.isNaN(updated.getTime())
    ? new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium' }).format(updated) : '';
  return `<div class="card intake-summary"><h2>Анкета</h2>
    <dl class="intake-list">
      ${row('Возраст', age == null ? '' : esc(yearsWord(age)))}
      ${row('Рост', intake.height_cm == null ? '' : `${esc(kg(intake.height_cm))} см`)}
      ${row('Вес', intake.weight_kg == null ? '' : `${esc(kg(intake.weight_kg))} кг`)}
      ${row('Цель', esc(goalLabel(intake.goal_code)))}
      ${row('Опыт', esc(experienceLabel(intake.experience_level)))}
      ${row('Тренировок в неделю', intake.workouts_per_week == null ? '' : esc(workoutsWord(intake.workouts_per_week)))}
      ${row('Травмы и ограничения', text(intake.injuries))}
      ${row('Питание и аллергии', text(intake.dietary_notes))}
    </dl>
    ${updatedText ? `<p class="mut">Обновлено: ${esc(updatedText)}</p>` : ''}</div>`;
}
