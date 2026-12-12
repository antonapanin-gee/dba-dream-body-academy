// Exercise-name autocomplete for the workout constructor («Мои тренировки» →
// create/edit). Any <input data-exercise-autocomplete data-ex-index="i"> gets a
// combobox dropdown that searches the Supabase exercise catalogue (Russian and
// original names) with the same signed-in session as the rest of the page.
// Choosing a row calls window.pickCatalogExercise(i, exercise) from the
// prototype, which fills that block (keeping sets/reps/weight) and refuses
// duplicates. Without a Supabase session the dropdown shows a sign-in hint.
import { dropdownHtml, AC_LIMIT, AC_MIN_CHARS } from './supabase/autocomplete-view.js';

let dbaPromise = null;
const loadDba = () => (dbaPromise ??= import('./supabase/browser.js').then((m) => m.dba));

let uid = 0;
/** @type {null | { input: HTMLInputElement, box: HTMLUListElement, rows: any[], active: number, seq: number, timer: any, query: string }} */
let cur = null;

function win() { return /** @type {any} */ (window); }
const inWorkoutFor = (input) => (ex) => {
  const fn = win().workoutHasExercise;
  return typeof fn === 'function' ? fn(Number(input.dataset.exIndex), ex) : 0;
};

function ensureBox(input) {
  if (cur && cur.input === input && cur.box.isConnected) return cur;
  close();
  const listId = `dba-ac-${++uid}`;
  const box = document.createElement('ul');
  box.id = listId;
  box.className = 'dba-ac';
  box.setAttribute('role', 'listbox');
  box.setAttribute('aria-label', 'Упражнения из каталога');
  box.hidden = true;
  input.insertAdjacentElement('afterend', box);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', listId);
  input.setAttribute('aria-expanded', 'false');
  box.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the input
  box.addEventListener('click', onBoxClick);
  cur = { input, box, rows: [], active: -1, seq: 0, timer: null, query: '' };
  return cur;
}

function show(state, extra = {}) {
  if (!cur) return;
  cur.box.innerHTML = dropdownHtml({ state, listId: cur.box.id, inWorkout: inWorkoutFor(cur.input), ...extra });
  cur.box.hidden = false;
  cur.box.dataset.state = state;
  cur.input.setAttribute('aria-expanded', 'true');
  setActive(state === 'results' && cur.rows.length ? 0 : -1);
}

function close() {
  if (!cur) return;
  clearTimeout(cur.timer);
  cur.seq++;
  cur.box.remove();
  if (cur.input.isConnected) {
    cur.input.setAttribute('aria-expanded', 'false');
    cur.input.removeAttribute('aria-activedescendant');
  }
  cur = null;
}

function setActive(i) {
  if (!cur) return;
  const opts = [...cur.box.querySelectorAll('.dba-ac-opt')];
  cur.active = opts.length ? Math.max(-1, Math.min(i, opts.length - 1)) : -1;
  opts.forEach((o, k) => o.setAttribute('aria-selected', String(k === cur.active)));
  const el = opts[cur.active];
  if (el) { cur.input.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); }
  else cur.input.removeAttribute('aria-activedescendant');
}

async function search(input) {
  const st = ensureBox(input);
  const q = input.value.trim();
  st.query = q;
  const seq = ++st.seq;
  if (q.length < AC_MIN_CHARS) { st.box.hidden = true; input.setAttribute('aria-expanded', 'false'); return; }
  show('loading');
  try {
    const dba = await loadDba();
    const session = await dba.auth.getSession();
    if (seq !== st.seq) return;
    if (!session) { st.rows = []; show('signin'); return; }
    const [rows, total] = await Promise.all([
      dba.workouts.listExercises(q, { limit: AC_LIMIT }),
      dba.workouts.countExercises(q),
    ]);
    if (seq !== st.seq || cur !== st) return;
    st.rows = rows;
    if (!rows.length) show('empty', { query: q });
    else show('results', { rows, total, query: q });
  } catch (err) {
    if (seq !== st.seq) return;
    st.rows = [];
    show('error', { error: err?.message || String(err) });
  }
}

function choose(i) {
  if (!cur) return;
  const ex = cur.rows[i];
  if (!ex) return;
  const input = cur.input;
  const index = Number(input.dataset.exIndex);
  const pick = win().pickCatalogExercise;
  if (typeof pick !== 'function') { input.value = ex.name; close(); return; }
  const ok = pick(index, ex);       // re-renders the constructor on success
  if (ok) close();
  else show('results', { rows: cur.rows, total: undefined, query: cur.query });
}

function onBoxClick(e) {
  const t = /** @type {HTMLElement} */ (e.target);
  if (t.closest('[data-ac-signin]')) {
    e.preventDefault();
    close();
    const form = document.getElementById('dba-signin-email') || document.getElementById('dba-catalogue');
    form?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (form instanceof HTMLInputElement) form.focus({ preventScroll: true });
    return;
  }
  const opt = /** @type {HTMLElement | null} */ (t.closest('.dba-ac-opt'));
  if (opt) choose(Number(opt.dataset.index));
}

document.addEventListener('input', (e) => {
  const input = /** @type {HTMLElement} */ (e.target);
  if (!(input instanceof HTMLInputElement) || !input.matches('[data-exercise-autocomplete]')) return;
  const st = ensureBox(input);
  clearTimeout(st.timer);
  st.timer = setTimeout(() => search(input), 220);
});

document.addEventListener('keydown', (e) => {
  if (!cur || e.target !== cur.input) return;
  const open = !cur.box.hidden;
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (!open) { search(cur.input); return; }
    setActive(cur.active + 1 >= cur.rows.length ? 0 : cur.active + 1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (open) setActive(cur.active <= 0 ? cur.rows.length - 1 : cur.active - 1);
  } else if (e.key === 'Enter') {
    if (open && cur.active >= 0) { e.preventDefault(); choose(cur.active); }
  } else if (e.key === 'Escape') {
    if (open) { e.preventDefault(); close(); }
  }
});

document.addEventListener('pointerdown', (e) => {
  if (!cur) return;
  const t = /** @type {Node} */ (e.target);
  if (!cur.box.contains(t) && t !== cur.input) close();
});

document.addEventListener('focusout', (e) => {
  if (cur && e.target === cur.input) setTimeout(() => { if (cur && document.activeElement !== cur.input) close(); }, 150);
});
