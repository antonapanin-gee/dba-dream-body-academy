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
    const [exercises, foods] = await Promise.all([dba.workouts.listExercises(), dba.nutrition.searchFoods()]);
    if (seq !== renderSeq) return;
    $('dba-catalogue-body').innerHTML = `
      <h2>Упражнения <span class="tag" id="dba-exercise-count">${exercises.length}</span></h2>
      <div class="dba-cards" id="dba-exercise-cards">${exercises.map(exerciseCard).join('')}</div>
      <h2>Продукты (КБЖУ) <span class="tag" id="dba-food-count">${foods.length}</span></h2>
      <div class="dba-cards" id="dba-food-cards">${foods.map(foodCard).join('')}</div>`;
    section.dataset.state = 'ready';
  } catch (err) {
    section.dataset.state = 'error';
    $('dba-catalogue-body').innerHTML = `<div class="card mut">Не удалось загрузить каталоги: ${esc(err?.message || err)}</div>`;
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

// Re-render when the session changes (also in other tabs). Defer work out of
// the auth callback, as recommended by supabase-js.
dba.auth.onAuthChange(() => setTimeout(render, 0));
render().catch((err) => setAuthState('error', `<span class="mut">Ошибка: ${esc(err?.message || err)}</span>`));
