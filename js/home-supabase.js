// Home page (index.html) <-> Supabase: header sign-in state and catalogue
// cards. Uses the same client/config as account.html, so the session is shared
// (supabase-js keeps it in localStorage under a project-specific key).
// Runs independently of the localStorage prototype in index.html.
import { exerciseCard, foodCard, addButton, esc } from './supabase/catalogue-cards.js';

const $ = (id) => document.getElementById(id);
const authBox = $('dba-auth');
const section = $('dba-catalogue');

function setAuthState(state, html) {
  authBox.dataset.state = state;
  authBox.innerHTML = html;
}

let dba;
try {
  ({ dba } = await import('./supabase/browser.js'));
} catch (err) {
  setAuthState('error', '<span class="mut">Supabase недоступен</span>');
  section.dataset.state = 'error';
  $('dba-catalogue-body').innerHTML = `<div class="card mut">Не удалось подключиться к базе: ${esc(err?.message || err)}</div>`;
  throw err;
}

function signedOutView() {
  return `<div class="card" id="dba-signin-card">
    <h2>Войдите, чтобы увидеть каталоги</h2>
    <p class="mut">Каталоги упражнений и продуктов доступны после входа в аккаунт.</p>
    <form id="dba-signin-form" class="row">
      <input id="dba-signin-email" type="email" placeholder="E-mail" autocomplete="email" required>
      <input id="dba-signin-password" type="password" placeholder="Пароль" autocomplete="current-password" required>
      <button class="pri" id="dba-signin-btn" type="submit">Войти</button>
    </form>
    <p class="mut" id="dba-signin-msg"></p>
    <p class="mut">Нет аккаунта? <a href="account.html">Регистрация</a></p>
  </div>`;
}

let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const session = await dba.auth.getSession();
  if (seq !== renderSeq) return;

  if (!session) {
    setAuthState('signed-out', '<a href="account.html" id="dba-auth-link">Войти / регистрация</a>');
    section.dataset.state = 'signed-out';
    $('dba-catalogue-body').innerHTML = signedOutView();
    $('dba-signin-form').addEventListener('submit', onSignIn);
    return;
  }

  const profile = await dba.auth.getMyProfile().catch(() => null);
  if (seq !== renderSeq) return;
  isTrainer = profile?.account_role === 'trainer';
  const name = profile?.full_name || session.user.email;
  setAuthState('signed-in',
    `<span id="dba-auth-user"><b>${esc(name)}</b> <span class="mut">${esc(session.user.email)}</span></span>`
    + ' <button id="dba-signout-btn" type="button">Выйти</button>');
  $('dba-signout-btn').addEventListener('click', async () => { await dba.auth.signOut(); render(); });

  section.dataset.state = 'loading';
  $('dba-catalogue-body').innerHTML = '<p class="mut">Загрузка каталогов…</p>';
  try {
    const [total, foods] = await Promise.all([dba.workouts.countExercises(), dba.nutrition.searchFoods(), loadDraft()]);
    if (seq !== renderSeq) return;
    $('dba-catalogue-body').innerHTML = `
      <h2>Упражнения <span class="tag" id="dba-exercise-count">${total}</span></h2>
      <div id="dba-draft" class="card dba-draft" ${canAdd() || !isTrainer ? '' : 'hidden'}></div>
      <div class="row"><input id="dba-exercise-search" type="search" placeholder="Поиск упражнения (по-русски или по-английски)" autocomplete="off"></div>
      <p class="mut" id="dba-exercise-shown"></p>
      <div class="dba-cards" id="dba-exercise-cards"></div>
      <button type="button" id="dba-exercise-more" hidden>Показать ещё</button>
      <p class="mut dba-credit">Часть каталога упражнений: данные <a href="https://movekit.com" rel="noopener">MoveKit</a>,
        лицензия <a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener nofollow">CC BY 4.0</a>
        (названия переведены на русский).</p>
      <h2>Продукты (КБЖУ) <span class="tag" id="dba-food-count">${foods.length}</span></h2>
      <div class="dba-cards" id="dba-food-cards">${foods.map(foodCard).join('')}</div>`;
    renderDraftPanel();
    const search = /** @type {HTMLInputElement} */ ($('dba-exercise-search'));
    let timer;
    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => loadExercises(search.value, true, seq), 300); });
    $('dba-exercise-more').addEventListener('click', () => loadExercises(search.value, false, seq));
    await loadExercises('', true, seq);
    if (seq !== renderSeq) return;
    section.dataset.state = 'ready';
  } catch (err) {
    section.dataset.state = 'error';
    $('dba-catalogue-body').innerHTML = `<div class="card mut">Не удалось загрузить каталоги: ${esc(err?.message || err)}</div>`;
  }
}

// Exercise cards are paged (the catalogue has ~700 rows): search runs on the
// server over the Russian and original names; "Показать ещё" loads the next page.
const PAGE = 24;
let exState = { query: '', loaded: 0, total: 0, seq: 0 };
async function loadExercises(query, reset, seq) {
  const cards = $('dba-exercise-cards');
  if (!cards) return;
  const q = query.trim();
  const mySeq = ++exState.seq;
  if (reset) exState = { query: q, loaded: 0, total: 0, seq: mySeq };
  const list = $('dba-exercise-cards');
  list.dataset.state = 'loading';
  const [rows, total] = await Promise.all([
    dba.workouts.listExercises(q, { limit: PAGE, offset: exState.loaded }),
    reset ? dba.workouts.countExercises(q) : Promise.resolve(exState.total),
  ]);
  if (mySeq !== exState.seq || seq !== renderSeq) return;
  if (reset) list.innerHTML = '';
  list.insertAdjacentHTML('beforeend', rows.map((ex) => exerciseCard(ex, { addable: canAdd(), added: draftItems.has(ex.id) })).join(''));
  exState.loaded += rows.length;
  exState.total = total;
  $('dba-exercise-shown').textContent = q
    ? `Найдено: ${total}. Показано ${exState.loaded}.`
    : `Показано ${exState.loaded} из ${total}.`;
  $('dba-exercise-more').hidden = exState.loaded >= total;
  list.dataset.state = 'ready';
}

// --- «+» on exercise cards: add to the trainer's draft workout ---------------
// The draft is a real workout_templates row (is_draft) in Supabase, so the
// added state survives reloads, paging and search. Only trainer accounts can
// own workouts (RLS), so only they get the button.
let isTrainer = false;
let draftAvailable = false;            // false if the draft table/RPC is not deployed
let draft = null;                       // { id, title, items: [{ id, exercise_id, name }] }
let draftItems = new Map();             // exercise_id -> draft item id
const canAdd = () => isTrainer && draftAvailable;

async function loadDraft() {
  if (!isTrainer) { draftAvailable = false; draft = null; draftItems = new Map(); return; }
  try {
    draft = await dba.workouts.getDraftWorkout();
    draftAvailable = true;
  } catch {
    draftAvailable = false;             // e.g. migration not deployed yet: hide the feature
    draft = null;
  }
  draftItems = new Map((draft?.items || []).map((i) => [i.exercise_id, i.id]));
}

function renderDraftPanel() {
  const box = $('dba-draft');
  if (!box) return;
  if (!isTrainer) {
    box.innerHTML = '<p class="mut">Собирать тренировки из каталога может аккаунт тренера.</p>';
    return;
  }
  const items = draft?.items || [];
  box.dataset.count = String(items.length);
  box.innerHTML = `<div class="dba-draft-head"><h3>Черновик тренировки <span class="tag" id="dba-draft-count">${items.length}</span></h3></div>`
    + (items.length
      ? `<ol id="dba-draft-list">${items.map((i, n) => `<li data-exercise-id="${esc(i.exercise_id)}"><span class="dba-draft-num">${n + 1}.</span><span class="dba-draft-name">${esc(i.name)}</span>`
        + `<button type="button" class="dba-draft-remove" data-remove-item="${esc(i.id)}" aria-label="Убрать из тренировки: ${esc(i.name)}" title="Убрать из тренировки">×</button></li>`).join('')}</ol>`
      : '<p class="mut" id="dba-draft-empty">Нажмите «+» на карточке упражнения, чтобы добавить его в тренировку.</p>');
}

function syncAddButtons() {
  document.querySelectorAll('#dba-exercise-cards .dba-add').forEach((btn) => {
    const el = /** @type {HTMLElement} */ (btn);
    const id = el.dataset.addExercise || '';
    const added = draftItems.has(id);
    if ((el.getAttribute('aria-pressed') === 'true') !== added) {
      el.outerHTML = addButton({ id, name: el.dataset.name || '' }, added);
    }
  });
}

function notify(text) {
  const t = /** @type {any} */ (window).toast;
  if (typeof t === 'function') t(text);
}

async function onCatalogueClick(e) {
  const target = /** @type {HTMLElement} */ (e.target);
  const add = /** @type {HTMLElement | null} */ (target.closest('.dba-add'));
  const remove = /** @type {HTMLElement | null} */ (target.closest('.dba-draft-remove'));
  if (add) {
    const id = add.dataset.addExercise || '';
    const name = add.dataset.name || '';
    if (draftItems.has(id)) { notify(`«${name}» уже в черновике тренировки`); return; }
    if (add.getAttribute('aria-busy') === 'true') return;
    add.setAttribute('aria-busy', 'true');
    try {
      const res = await dba.workouts.addExerciseToDraft(id);
      draftItems.set(id, res.item_id);
      await loadDraft();
      renderDraftPanel();
      syncAddButtons();
      const fresh = document.querySelector(`#dba-exercise-cards .dba-add[data-add-exercise="${CSS.escape(id)}"]`);
      fresh?.classList.add('dba-add--pop');
      notify(res.added ? `Добавлено в черновик тренировки: ${name}` : `«${name}» уже в черновике тренировки`);
    } catch (err) {
      add.removeAttribute('aria-busy');
      notify('Не удалось добавить: ' + (err?.message || err));
    }
  } else if (remove) {
    remove.setAttribute('disabled', '');
    try {
      await dba.workouts.removeDraftItem(remove.dataset.removeItem || '');
      await loadDraft();
      renderDraftPanel();
      syncAddButtons();
    } catch (err) {
      remove.removeAttribute('disabled');
      notify('Не удалось убрать: ' + (err?.message || err));
    }
  }
}

async function onSignIn(e) {
  e.preventDefault();
  const btn = $('dba-signin-btn');
  btn.disabled = true;
  try {
    await dba.auth.signIn({ email: $('dba-signin-email').value.trim(), password: $('dba-signin-password').value });
    await render();
  } catch (err) {
    $('dba-signin-msg').textContent = 'Ошибка входа: ' + (err?.message || err);
    btn.disabled = false;
  }
}

$('dba-catalogue-body').addEventListener('click', onCatalogueClick);

// Re-render when the session changes (also in other tabs). Defer work out of
// the auth callback, as recommended by supabase-js.
dba.auth.onAuthChange(() => setTimeout(render, 0));
render().catch((err) => setAuthState('error', `<span class="mut">Ошибка: ${esc(err?.message || err)}</span>`));
