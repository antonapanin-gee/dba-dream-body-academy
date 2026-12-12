// Home page (index.html) <-> Supabase: header sign-in state and catalogue
// cards. Uses the same client/config as account.html, so the session is shared
// (supabase-js keeps it in localStorage under a project-specific key).
// Runs independently of the localStorage prototype in index.html.
import { exerciseCard, foodCard, esc } from './supabase/catalogue-cards.js';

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
  const name = profile?.full_name || session.user.email;
  setAuthState('signed-in',
    `<span id="dba-auth-user"><b>${esc(name)}</b> <span class="mut">${esc(session.user.email)}</span></span>`
    + ' <button id="dba-signout-btn" type="button">Выйти</button>');
  $('dba-signout-btn').addEventListener('click', async () => { await dba.auth.signOut(); render(); });

  section.dataset.state = 'loading';
  $('dba-catalogue-body').innerHTML = '<p class="mut">Загрузка каталогов…</p>';
  try {
    const [total, foods] = await Promise.all([dba.workouts.countExercises(), dba.nutrition.searchFoods()]);
    if (seq !== renderSeq) return;
    $('dba-catalogue-body').innerHTML = `
      <h2>Упражнения <span class="tag" id="dba-exercise-count">${total}</span></h2>
      <div class="row"><input id="dba-exercise-search" type="search" placeholder="Поиск упражнения (по-русски или по-английски)" autocomplete="off"></div>
      <p class="mut" id="dba-exercise-shown"></p>
      <div class="dba-cards" id="dba-exercise-cards"></div>
      <button type="button" id="dba-exercise-more" hidden>Показать ещё</button>
      <p class="mut dba-credit">Часть каталога упражнений: данные <a href="https://movekit.com" rel="noopener">MoveKit</a>,
        лицензия <a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener nofollow">CC BY 4.0</a>
        (названия переведены на русский).</p>
      <h2>Продукты (КБЖУ) <span class="tag" id="dba-food-count">${foods.length}</span></h2>
      <div class="dba-cards" id="dba-food-cards">${foods.map(foodCard).join('')}</div>`;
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
  list.insertAdjacentHTML('beforeend', rows.map(exerciseCard).join(''));
  exState.loaded += rows.length;
  exState.total = total;
  $('dba-exercise-shown').textContent = q
    ? `Найдено: ${total}. Показано ${exState.loaded}.`
    : `Показано ${exState.loaded} из ${total}.`;
  $('dba-exercise-more').hidden = exState.loaded >= total;
  list.dataset.state = 'ready';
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

// Re-render when the session changes (also in other tabs). Defer work out of
// the auth callback, as recommended by supabase-js.
dba.auth.onAuthChange(() => setTimeout(render, 0));
render().catch((err) => setAuthState('error', `<span class="mut">Ошибка: ${esc(err?.message || err)}</span>`));
