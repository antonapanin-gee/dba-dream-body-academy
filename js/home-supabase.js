import { openProgram, programCalendar } from './supabase/program-weeks.js';
// Home page (index.html) <-> Supabase: header sign-in state and catalogue
// cards. Uses the same client/config as account.html, so the session is shared
// (supabase-js keeps it in localStorage under a project-specific key).
// Runs independently of the localStorage prototype in index.html.
import { exerciseCard, foodCard, favStarButton, groupEditorHtml, esc } from './supabase/catalogue-cards.js';
import { featureOn } from './supabase/features.js';
import { catalogueLabel } from './supabase/nav-items.js';
import { toolsHtml, ownFormHtml, defaultWorkoutTitle, exercisesWord } from './supabase/draft-view.js';
import { savedWorkoutsHtml, favPanelHtml, favResultsHtml, favBuildHtml, filterFavourites, rankFavourites, localUseCounts, muscleOptionsHtml } from './supabase/favourites-view.js';
import { MAX_OWN_GROUPS, NO_GROUP, bigGroupLabel, groupsOf, isMuscleCode, muscleLabel, nextGroupOrder, toBigFilter } from './supabase/muscle-groups.js';
import { authErrorMessage, completeRegistration, passwordProblem, registrationNeeds } from './supabase/auth-redirect.js';
import * as intakeView from './supabase/intake-view.js';
import * as chatView from './supabase/chat-view.js';
import * as clientCardView from './supabase/client-card-view.js';
import * as sessionView from './supabase/session-view.js';
import * as sessionRunView from './supabase/session-run-view.js';
import * as sessionRun from './supabase/session-run.js';
import * as ownWorkoutsView from './supabase/own-workouts-view.js';
import * as sessionListView from './supabase/session-list-view.js';
import * as avatarView from './supabase/avatar.js';
import * as progressPhotos from './supabase/progress-photos.js';
import * as progressPhotosView from './supabase/progress-photos-view.js';
import * as trainerVerification from './supabase/trainer-verification.js';
import * as packagesView from './supabase/packages.js';
import * as remindersView from './supabase/reminders.js';
import * as progressReportView from './supabase/progress-report.js';
import * as clubView from './supabase/club.js';
import * as workingWeightsView from './supabase/working-weights-view.js';
import * as progressWeeksView from './supabase/progress-weeks-view.js';
import * as traineeActivityView from './supabase/trainee-activity.js';
import * as reviewQueueView from './supabase/review-queue.js';
import * as reportLinksView from './supabase/report-links.js';
import * as checkinsView from './supabase/checkins.js';
import * as exerciseVideoView from './supabase/exercise-video.js';
import * as trainerWeekView from './supabase/trainer-week.js';
import * as packageTemplatesView from './supabase/package-templates.js';
import { installRollout } from './supabase/booking-rollout.js';
import { watchBookingOffers } from './supabase/booking-offers.js';
import { openBooking, bookingError } from './supabase/self-booking.js';
import * as packageAssignView from './supabase/package-assign.js';

const $ = (id) => document.getElementById(id);
const authBox = $('dba-auth');
const section = $('dba-catalogue');
$('dba-catalogue-title').textContent = catalogueLabel(featureOn('foodCatalogue'));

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
  /** @type {any} */ (window).dbaAuthRedirectFailed?.('unavailable');
  throw err;
}

// The single sign-in is account.html (Supabase Auth); it returns here after
// sign-in (?next=./). No second embedded login form on the home page.
const LOGIN_URL = 'account.html?next=./';

function signedOutView() {
  return `<div class="card" id="dba-signin-card">
    <p>${featureOn('foodCatalogue') ? 'Каталоги упражнений и продуктов открываются' : 'Каталог упражнений открывается'} после входа в аккаунт Fito — тот же вход открывает и приложение.</p>
    <p><a class="btnlink" id="dba-signin-link" href="${LOGIN_URL}">Войти</a></p>
    <p class="mut">Нет аккаунта? <a href="${LOGIN_URL}">Регистрация</a></p>
  </div>`;
}

let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const session = await dba.auth.getSession();
  if (seq !== renderSeq) return;

  if (!session) {
    myId = '';
    isTrainer = false;
    ui = freshUi();
    setAuthState('signed-out', `<a href="${LOGIN_URL}" id="dba-auth-link">Войти / регистрация</a>`);
    section.dataset.state = 'signed-out';
    $('dba-catalogue-body').innerHTML = signedOutView();
    win().dbaSetSessionUser?.(null);
    return;
  }

  const profile = await dba.auth.getMyProfile().catch(() => null);
  if (seq !== renderSeq) return;
  if (myId !== session.user.id || profile?.account_role !== 'trainer') ui = freshUi();
  isTrainer = profile?.account_role === 'trainer';
  myId = session.user.id;
  const name = profile?.full_name || session.user.email;
  // DBA-M01: what the user still has to fill in after an e-mail link (index.html #/auth/complete).
  const flow = win().dbaAuthFlow?.();
  const needs = registrationNeeds({ redirectType: flow?.kind === 'session' ? flow.type : null, user: session.user });
  // Same session opens the app (prototype areas by account role).
  win().dbaSetSessionUser?.({
    id: session.user.id, role: profile?.account_role, name, email: session.user.email,
    fullName: profile?.full_name || '', avatarUrl: profile?.avatar_url || '', needs, intakeDismissed: dba.intake.intakePromptDismissed(session.user),
    // Раунд 3, этап 1: an unverified trainer cannot invite; a platform admin gets «Проверка тренеров».
    trainerVerified: trainerVerification.trainerVerifiedFromProfile(profile),
    emailConfirmed: Boolean(session.user.email_confirmed_at),
  });
  // Раунд 3, этап 2 (M17): a client's date-only reminders come at 18:00 the day before in his
  // zone — keep profiles.timezone equal to the browser's.
  if (featureOn('reminders') && profile?.account_role === 'client') {
    dba.reminders.syncMyTimezone(session.user.id, profile.timezone).catch(() => {});
  }
  // Only once the migration is applied (the profile row has the column): no 404 for a missing RPC
  // while the site is ahead of the database.
  if (featureOn('trainerVerification') && profile && 'trainer_verified_at' in profile) {
    dba.trainerVerification.amIPlatformAdmin().then((admin) => {
      if (seq === renderSeq) win().dbaSetPlatformAdmin?.(admin);
    });
  }
  setAuthState('signed-in',
    `<span id="dba-auth-user"><b>${esc(name)}</b> <span class="mut">${esc(session.user.email)}</span></span>`
    + ' <button id="dba-signout-btn" type="button">Выйти</button>');
  $('dba-signout-btn').addEventListener('click', async () => { await dba.auth.signOut(); render(); });

  section.dataset.state = 'loading';
  $('dba-catalogue-body').innerHTML = '<p class="mut">Загрузка каталога…</p>';
  // DBA-M07 правка 4 (2026-12-18): the food (KBJU) catalogue is behind the foodCatalogue flag
  // (js/features.js) — hidden, not deleted: no request, no block while it is off.
  const showFoods = featureOn('foodCatalogue');
  try {
    const [total, foods, groups] = await Promise.all([dba.workouts.countExercises(), showFoods ? dba.nutrition.searchFoods() : Promise.resolve([]),
      dba.workouts.hasMuscleGroups().catch(() => false), loadFavourites(), dba.workouts.hasBigGroups().then((ok) => { bigReady = ok; }, () => { bigReady = false; })]);
    groupsReady = groups;
    catalogueMuscle = validMuscle(requestedMuscle);
    if (seq !== renderSeq) return;
    $('dba-catalogue-body').innerHTML = `
      <h2>Упражнения <span class="tag" id="dba-exercise-count">${total}</span></h2>
      <div id="dba-tools" class="dba-tools"></div>
      <div id="dba-fav" class="card dba-draft dba-fav-panel" hidden></div>
      <div id="dba-own" class="card dba-own" hidden></div>
      <div class="row dba-ex-filters"><input id="dba-exercise-search" type="search" placeholder="Поиск упражнения (по-русски или по-английски)" autocomplete="off">
        ${groupsReady && bigReady ? `<select id="dba-exercise-muscle" aria-label="Группа мышц">${catalogueMuscleOptions()}</select>` : ''}</div>
      <p class="mut" id="dba-exercise-shown"></p>
      <div class="dba-cards" id="dba-exercise-cards"></div>
      <button type="button" id="dba-exercise-more" hidden>Показать ещё</button>
      <p class="mut dba-credit">Часть каталога упражнений: данные <a href="https://movekit.com" rel="noopener">MoveKit</a>,
        лицензия <a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener nofollow">CC BY 4.0</a>,
        и <a href="https://github.com/yuhonas/free-exercise-db" rel="noopener">free-exercise-db</a>
        (общественное достояние, <a href="https://unlicense.org/" rel="noopener nofollow">Unlicense</a>);
        названия переведены на русский, источник и лицензия указаны в описании каждого упражнения.</p>
      ${showFoods ? `<h2>Продукты (КБЖУ) <span class="tag" id="dba-food-count">${foods.length}</span></h2>
      <div class="dba-cards" id="dba-food-cards">${foods.map(foodCard).join('')}</div>` : ''}`;
    // A direct #/favorites link is resolved before the catalogue exists.
    // Read the current route here, including navigation during the async load.
    if (favoritesRoute) ui.favOpen = true;
    renderTools();
    if (ui.favOpen && canFav()) void loadSaved();
    const search = /** @type {HTMLInputElement} */ ($('dba-exercise-search'));
    let timer;
    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => loadExercises(search.value, true, seq), 300); });
    $('dba-exercise-muscle')?.addEventListener('change', (e) => {
      catalogueMuscle = requestedMuscle = /** @type {HTMLSelectElement} */ (e.target).value;
      loadExercises(search.value, true, seq);
    });
    $('dba-exercise-more').addEventListener('click', () => loadExercises(search.value, false, seq));
    await loadExercises('', true, seq);
    if (seq !== renderSeq) return;
    section.dataset.state = 'ready';
  } catch (err) {
    section.dataset.state = 'error';
    $('dba-catalogue-body').innerHTML = `<div class="card mut">Не удалось загрузить каталог: ${esc(err?.message || err)}</div>`;
  }
}

// Exercise cards are paged (the catalogue has ~700 rows): search runs on the
// server over the Russian and original names, the muscle-group select filters
// by group (DBA-M05); "Показать ещё" loads the next page.
const PAGE = 24;
let exState = { query: '', loaded: 0, total: 0, seq: 0 };
let myId = '';
/** The muscle-group migration is on the server (see workouts.hasMuscleGroups). */
let groupsReady = false;
/** exercises.big_group is on the server (правка 4): the catalogue filter needs it. */
let bigReady = false;
/** Catalogue muscle-group filter: a group code, NO_GROUP or '' (all); also set by #/catalogue?muscle=<code>. */
let catalogueMuscle = '';
/** Filter asked for by the URL / a link, applied once the catalogue knows the server has muscle groups. */
let requestedMuscle = '';
// правка 4: the filter holds a BIG group; an old detailed code in a link is mapped to its big group.
const validMuscle = (/** @type {string} */ m) => (groupsReady && bigReady ? toBigFilter(m) : '');
const catalogueMuscleOptions = () => muscleOptionsHtml({ muscle: catalogueMuscle, emptyLabel: 'Все группы мышц', noGroup: isTrainer });
const canEditGroups = (/** @type {any} */ ex) => groupsReady && isTrainer && !!ex.owner_id && ex.owner_id === myId;
// Раунд 4, п. 3 (v1.22.0, флаг exerciseDemoVideo): «▶ Видео-пример» on a card with a link; the owner of an
// own exercise sets / changes it in place (exercises.video_url, RLS: owner only).
const videoOn = () => featureOn('exerciseDemoVideo');
const canEditVideo = (/** @type {any} */ ex) => videoOn() && isTrainer && !!ex.owner_id && ex.owner_id === myId;
const cardExtra = (/** @type {any} */ ex) => !videoOn() ? ''
  : exerciseVideoView.cardVideoLinkHtml(ex.video_url)
    + (canEditVideo(ex) ? `<button type="button" class="dba-group-btn" data-own-video="${esc(ex.id)}">${ex.video_url ? 'Изменить видео-пример' : 'Добавить видео-пример'}</button>` : '');
const cardHtml = (/** @type {any} */ ex) => exerciseCard(ex, { favable: canFav(), favorite: favIds.has(ex.id), editGroups: canEditGroups(ex), extraHtml: cardExtra(ex) });
/** Rows on screen by id (for the muscle-group editor on own cards). */
const shownExercises = new Map();
async function loadExercises(query, reset, seq) {
  const cards = $('dba-exercise-cards');
  if (!cards) return;
  const q = query.trim();
  const mySeq = ++exState.seq;
  if (reset) exState = { query: q, loaded: 0, total: 0, seq: mySeq };
  const list = $('dba-exercise-cards');
  list.dataset.state = 'loading';
  const muscle = catalogueMuscle;
  let rows, total;
  try {
    [rows, total] = await Promise.all([
      dba.workouts.listExercises(q, { limit: PAGE, offset: exState.loaded, muscle }),
      reset ? dba.workouts.countExercises(q, { muscle }) : Promise.resolve(exState.total),
    ]);
  } catch (err) {
    if (mySeq !== exState.seq) return;
    list.dataset.state = 'error';
    $('dba-exercise-shown').textContent = 'Не удалось загрузить упражнения: ' + friendlyError(err);
    return;
  }
  if (mySeq !== exState.seq || seq !== renderSeq) return;
  if (reset) { list.innerHTML = ''; shownExercises.clear(); }
  for (const ex of rows) shownExercises.set(ex.id, ex);
  list.insertAdjacentHTML('beforeend', rows.map(cardHtml).join(''));
  exState.loaded += rows.length;
  exState.total = total;
  const where = muscle === NO_GROUP ? ' без группы мышц' : muscle ? ` в группе «${bigGroupLabel(muscle)}»` : '';
  $('dba-exercise-shown').textContent = q || muscle
    ? `Найдено${where}: ${total}. Показано ${exState.loaded}.`
    : `Показано ${exState.loaded} из ${total}.`;
  if (!total && muscle === NO_GROUP) $('dba-exercise-shown').textContent = 'Все ваши упражнения разнесены по группам мышц.';
  $('dba-exercise-more').hidden = exState.loaded >= total;
  list.dataset.state = 'ready';
}

// --- «Избранные упражнения»: ★ on exercise cards + the favourites panel -----
// By the owner's decision the former «Черновик упражнений» is the trainer's list
// of favourite exercises (table favorite_exercises, DBA-M05). It is sorted by real
// use: placements in saved workouts (server) + in the constructor workouts kept
// in this browser (window.dbaLocalWorkouts from the prototype). Only trainer
// accounts have favourites (RLS), so only they get the stars.
let isTrainer = false;
let favAvailable = false;              // false until the favourites migration is deployed
let favourites = [];                    // rows of list_favorite_exercises()
let favIds = new Set();
const canFav = () => isTrainer && favAvailable;
const win = () => /** @type {any} */ (window);
const ranked = () => rankFavourites(favourites, localUseCounts(win().dbaLocalWorkouts?.()));

let favouritesRequest = 0;
async function loadFavourites() {
  const request = ++favouritesRequest;
  const owner = ui;
  if (!isTrainer) { favAvailable = false; favourites = []; favIds = new Set(); return; }
  try {
    const rows = await dba.workouts.listFavoriteExercises();
    if (request !== favouritesRequest || ui !== owner) return;
    favourites = rows;
    favAvailable = true;
  } catch {
    if (request !== favouritesRequest || ui !== owner) return;
    favAvailable = false;               // e.g. migration not deployed yet: hide the feature
    favourites = [];
  }
  favIds = new Set(favourites.map((f) => f.id));
}

const freshUi = () => ({ favOpen: false, ownOpen: false, building: false, buildTitle: '', busy: false, saved: null, lastBuiltId: null,
  query: '', muscle: '', picked: /** @type {string[]} */ ([]), ownGroups: /** @type {string[]} */ ([]) });
// UI state of the trainer tools (two buttons + their panels).
let ui = freshUi();
let favoritesRoute = false;

function renderTools() {
  const tools = $('dba-tools');
  const box = $('dba-fav');
  const own = $('dba-own');
  if (!tools || !box || !own) return;
  if (!isTrainer) {
    tools.innerHTML = '<p class="mut" id="dba-tools-hint">«Избранные упражнения» и «Создать своё упражнение» доступны аккаунту тренера.</p>';
    box.hidden = true; own.hidden = true;
    return;
  }
  ui.picked = ui.picked.filter((id) => favIds.has(id));
  tools.innerHTML = toolsHtml({ count: favourites.length, favOpen: ui.favOpen, ownOpen: ui.ownOpen, favourites: favAvailable });
  box.dataset.count = String(favourites.length);
  box.hidden = !(favAvailable && ui.favOpen);
  if (!box.hidden) {
    const title = /** @type {HTMLInputElement | null} */ ($('dba-build-title'));
    if (title) ui.buildTitle = title.value;
    box.innerHTML = favPanelHtml({ items: ranked(), query: ui.query, muscle: ui.muscle, picked: ui.picked, building: ui.building,
      title: ui.buildTitle, busy: ui.busy, saved: ui.saved, lastBuiltId: ui.lastBuiltId });
  }
  own.hidden = !ui.ownOpen;
  if (!ui.ownOpen) { own.innerHTML = ''; ui.ownGroups = []; }
  else if (!$('dba-own-form')) own.innerHTML = ownFormHtml({ groups: ui.ownGroups, chips: groupsReady });
}

/** Only the list (keeps focus in the search box while typing). */
function renderFavResults() {
  const box = $('dba-fav-results');
  if (box) box.innerHTML = favResultsHtml({ items: favourites, shown: filterFavourites(ranked(), ui), picked: ui.picked });
}
function renderFavBuild() {
  const box = $('dba-fav-build');
  if (box) box.innerHTML = favBuildHtml({ picked: ui.picked, building: ui.building, title: ui.buildTitle, busy: ui.busy });
}

let savedRequest = 0;
async function loadSaved() {
  const request = ++savedRequest;
  const owner = ui;
  const rows = await dba.workouts.listSavedWorkouts(5).catch(() => null);
  if (request !== savedRequest || ui !== owner) return;
  ui.saved = rows;
  // A late response must not replace the active select or search field.
  const saved = $('dba-fav-saved');
  if (saved && ui.favOpen) saved.innerHTML = savedWorkoutsHtml(rows, ui.lastBuiltId);
}

function friendlyError(err) {
  const c = err?.cause || {};
  const m = String(err?.message || err);
  if (c.code === 'PGRST202' || /Could not find the function/i.test(m)) return 'Функция ещё не включена на сервере. Попробуйте позже.';
  if (c.code === '42501') return 'Доступно только аккаунту тренера.';
  return m;
}

function favouritesChanged() {
  window.dispatchEvent(new CustomEvent('dba:favourites-changed'));
}

async function onBuild(e) {
  e.preventDefault();
  const title = /** @type {HTMLInputElement} */ ($('dba-build-title')).value.trim();
  if (!title) { notify('Введите название тренировки'); $('dba-build-title').focus(); return; }
  ui.buildTitle = title; ui.busy = true; renderTools();
  try {
    const res = await dba.workouts.buildWorkoutFromExercises(title, ui.picked);
    ui.building = false; ui.busy = false; ui.buildTitle = ''; ui.lastBuiltId = res.template_id; ui.picked = [];
    await Promise.all([loadFavourites(), loadSaved()]);
    renderTools();
    favouritesChanged();
    notify(`Тренировка «${res.title}» собрана: ${res.exercises} ${exercisesWord(res.exercises)}.`);
  } catch (err) {
    ui.busy = false; renderTools();
    notify('Не удалось собрать тренировку: ' + (err?.cause?.code === 'P0002' ? 'упражнения не найдены.' : friendlyError(err)));
  }
}

async function onOwnSave(e) {
  e.preventDefault();
  const form = /** @type {HTMLFormElement} */ (e.target);
  const msg = $('dba-own-msg');
  const data = Object.fromEntries(new FormData(form));
  let values;
  try {
    values = dba.workouts.validateOwnExercise({ ...data, groups: ui.ownGroups });
  } catch (err) {
    msg.textContent = err.message;
    form.querySelector(/Повтор/.test(err.message) ? '#dba-own-reps' : /Подход/.test(err.message) ? '#dba-own-sets' : /Замет/.test(err.message) ? '#dba-own-notes' : '#dba-own-name')?.focus();
    return;
  }
  const btn = /** @type {HTMLButtonElement} */ ($('dba-own-save'));
  btn.disabled = true; msg.textContent = '';
  try {
    const session = await dba.auth.getSession();
    const existing = session ? await dba.workouts.findOwnExercise(session.user.id, values.name).catch(() => null) : null;
    if (existing) {
      btn.disabled = false;
      msg.textContent = `Упражнение «${existing.name}» уже есть в вашем каталоге.`;
      $('dba-own-name').focus();
      return;
    }
    const ex = await dba.workouts.createOwnExercise(values);
    ui.ownOpen = false;
    renderTools();
    notify(`Упражнение «${ex.name}» сохранено в ваш каталог`);
    const search = /** @type {HTMLInputElement} */ ($('dba-exercise-search'));
    search.value = ex.name;
    setCatalogueMuscle('');
    await loadExercises(ex.name, true, renderSeq);
    const count = $('dba-exercise-count');
    if (count) count.textContent = String(Number(count.textContent || 0) + 1);
    document.querySelector(`#dba-exercise-cards .dba-card[data-id="${CSS.escape(ex.id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } catch (err) {
    btn.disabled = false;
    msg.textContent = err?.cause?.code === '23505'
      ? `Упражнение «${values.name}» уже есть в вашем каталоге.`
      : 'Не удалось сохранить: ' + friendlyError(err);
  }
}

// --- Muscle groups of own exercises (DBA-M05) ---------------------------------
/** Chip ticked / unticked: keep the picking order (first = main group) and the limit. @param {HTMLInputElement} input */
function onGroupChip(input) {
  const box = /** @type {HTMLElement} */ (input.closest('[data-group-chips]'));
  const form = input.closest('form');
  const isOwnForm = form?.id === 'dba-own-form';
  const current = isOwnForm ? ui.ownGroups : (box.dataset.order || '').split(',').filter(Boolean);
  const order = nextGroupOrder(current, input.value, input.checked);
  if (input.checked && !order.includes(input.value)) input.checked = false;
  if (isOwnForm) ui.ownGroups = order; else box.dataset.order = order.join(',');
  const full = order.length >= MAX_OWN_GROUPS;
  box.querySelectorAll('input[type="checkbox"]').forEach((el) => {
    const cb = /** @type {HTMLInputElement} */ (el);
    const at = order.indexOf(cb.value);
    cb.checked = at >= 0;
    cb.disabled = at < 0 && full;
    cb.closest('label')?.classList.toggle('on', at >= 0);
    cb.closest('label')?.classList.toggle('main', at === 0);
  });
}

/** «Указать группу мышц» on an own card: show the chips in the card. @param {string} id */
function openGroupEditor(id) {
  const card = document.querySelector(`#dba-exercise-cards .dba-card[data-id="${CSS.escape(id)}"]`);
  const ex = shownExercises.get(id);
  if (!card || !ex) return;
  card.querySelector('.dba-group-edit')?.remove();
  const picked = groupsOf(ex);
  card.querySelector('[data-own-groups]')?.insertAdjacentHTML('afterend', groupEditorHtml(ex, picked));
  const box = /** @type {HTMLElement | null} */ (card.querySelector('[data-group-chips]'));
  if (box) box.dataset.order = picked.join(',');
  /** @type {HTMLElement | null} */ (card.querySelector('[data-own-groups]'))?.setAttribute('hidden', '');
  /** @type {HTMLElement | null} */ (card.querySelector('.dba-group-edit input:not([disabled])'))?.focus();
}

/** «Добавить видео-пример» on an own card: the link field in the card. @param {string} id */
function openVideoEditor(id) {
  const card = document.querySelector(`#dba-exercise-cards .dba-card[data-id="${CSS.escape(id)}"]`);
  const ex = shownExercises.get(id);
  if (!card || !ex) return;
  card.querySelector('.dba-video-edit')?.remove();
  card.querySelector('[data-own-video]')?.insertAdjacentHTML('afterend', exerciseVideoView.videoEditorHtml(ex));
  /** @type {HTMLElement | null} */ (card.querySelector('[data-own-video]'))?.setAttribute('hidden', '');
  /** @type {HTMLElement | null} */ (card.querySelector('.dba-video-edit input'))?.focus();
}

/** @param {HTMLFormElement} form */
async function onVideoSave(form) {
  const id = form.dataset.videoEdit || '';
  const url = String(/** @type {HTMLInputElement} */ (form.elements.namedItem('video_url')).value || '').trim();
  const msg = form.querySelector('.dba-own-msg');
  const problem = exerciseVideoView.videoUrlProblem(url);
  if (problem) { if (msg) msg.textContent = problem; return; }
  const btn = /** @type {HTMLButtonElement} */ (form.querySelector('button[type="submit"]'));
  btn.disabled = true;
  try {
    const ex = await dba.workouts.setOwnExerciseVideo(id, url);
    replaceCard(ex);
    document.querySelector(`#dba-exercise-cards .dba-card[data-id="${CSS.escape(id)}"] [data-own-video]`)?.focus();
    notify(url ? `Видео-пример сохранён: «${ex.name}»` : `Видео-пример убран: «${ex.name}»`);
  } catch (err) {
    btn.disabled = false;
    if (msg) msg.textContent = 'Не удалось сохранить: ' + friendlyError(err);
  }
}

/** Re-draws one card from a fresh row. @param {any} ex */
function replaceCard(ex) {
  shownExercises.set(ex.id, ex);
  const card = document.querySelector(`#dba-exercise-cards .dba-card[data-id="${CSS.escape(ex.id)}"]`);
  if (card) card.outerHTML = cardHtml(ex);
}

/** @param {HTMLFormElement} form */
async function onGroupSave(form) {
  const id = form.dataset.groupEdit || '';
  const box = /** @type {HTMLElement} */ (form.querySelector('[data-group-chips]'));
  const codes = (box.dataset.order || '').split(',').filter(isMuscleCode);
  const msg = form.querySelector('.dba-own-msg');
  const btn = /** @type {HTMLButtonElement} */ (form.querySelector('button[type="submit"]'));
  btn.disabled = true;
  try {
    const ex = await dba.workouts.setOwnExerciseGroups(id, codes);
    replaceCard(ex);
    document.querySelector(`#dba-exercise-cards .dba-card[data-id="${CSS.escape(id)}"] [data-own-groups]`)?.focus();
    if (favIds.has(id)) { await loadFavourites(); renderTools(); favouritesChanged(); }
    notify(codes.length ? `Группы мышц сохранены: ${codes.map(muscleLabel).join(', ')}` : `Упражнение «${ex.name}» теперь без группы мышц`);
  } catch (err) {
    btn.disabled = false;
    if (msg) msg.textContent = 'Не удалось сохранить: ' + friendlyError(err);
  }
}

/** Sets the catalogue filter (select + list), e.g. from #/catalogue?muscle=<code>. @param {string} muscle */
function setCatalogueMuscle(muscle) {
  requestedMuscle = muscle;
  const value = validMuscle(muscle);
  if (value === catalogueMuscle) return false;
  catalogueMuscle = value;
  const select = /** @type {HTMLSelectElement | null} */ ($('dba-exercise-muscle'));
  if (select) select.innerHTML = catalogueMuscleOptions();
  return true;
}

/** Card stars follow the favourites list. */
function syncStars() {
  document.querySelectorAll('#dba-exercise-cards .dba-fav').forEach((btn) => {
    const el = /** @type {HTMLElement} */ (btn);
    const id = el.dataset.favExercise || '';
    const on = favIds.has(id);
    if ((el.getAttribute('aria-pressed') === 'true') !== on) el.outerHTML = favStarButton({ id, name: el.dataset.name || '' }, on);
  });
}

function notify(text) {
  const t = win().toast;
  if (typeof t === 'function') t(text);
}

/** ★ clicked on a card or in the panel. @param {HTMLElement} star */
async function toggleFavourite(star) {
  const id = star.dataset.favExercise || '';
  const name = star.dataset.name || '';
  if (star.getAttribute('aria-busy') === 'true') return;
  const on = star.getAttribute('aria-pressed') !== 'true';
  star.setAttribute('aria-busy', 'true');
  try {
    await dba.workouts.setFavoriteExercise(id, on);
    if (on) favIds.add(id); else favIds.delete(id);
    await loadFavourites();
    renderTools();
    syncStars();
    if (on) {
      document.querySelector(`#dba-exercise-cards .dba-fav[data-fav-exercise="${CSS.escape(id)}"]`)?.classList.add('dba-add--pop');
      $('dba-fav-badge')?.classList.add('dba-count--pop');
    }
    favouritesChanged();
    notify(on ? `Добавлено в избранные упражнения: ${name}` : `Убрано из избранных упражнений: ${name}`);
  } catch (err) {
    star.removeAttribute('aria-busy');
    notify((on ? 'Не удалось добавить в избранное: ' : 'Не удалось убрать из избранного: ') + friendlyError(err));
  }
}

async function onCatalogueClick(e) {
  const target = /** @type {HTMLElement} */ (e.target);
  const star = /** @type {HTMLElement | null} */ (target.closest('.dba-fav'));
  if (target.closest('#dba-fav-toggle') || target.closest('[data-fav-close]')) {
    ui.favOpen = !ui.favOpen;
    if (!ui.favOpen) ui.building = false;
    renderTools();
    if (ui.favOpen) {
      $('dba-fav').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      await loadSaved();
    } else $('dba-fav-toggle')?.focus();
    return;
  }
  if (target.closest('#dba-own-toggle') || target.closest('[data-own-cancel]')) {
    ui.ownOpen = !ui.ownOpen;
    renderTools();
    if (ui.ownOpen) $('dba-own-name')?.focus(); else $('dba-own-toggle')?.focus();
    return;
  }
  if (target.closest('#dba-build-btn')) {
    if (!ui.picked.length) { notify('Отметьте галочкой упражнения для тренировки'); return; }
    ui.building = true; ui.buildTitle = ui.buildTitle || defaultWorkoutTitle();
    renderFavBuild();
    const t = /** @type {HTMLInputElement} */ ($('dba-build-title')); t.focus(); t.select();
    return;
  }
  if (target.closest('[data-build-cancel]')) { ui.building = false; renderFavBuild(); $('dba-build-btn')?.focus(); return; }
  if (target.closest('[data-fav-clear]')) { ui.picked = []; ui.building = false; renderFavResults(); renderFavBuild(); return; }
  const videoBtn = /** @type {HTMLElement | null} */ (target.closest('[data-own-video]'));
  if (videoBtn) { openVideoEditor(videoBtn.dataset.ownVideo || ''); return; }
  if (target.closest('[data-video-cancel]')) {
    const id = /** @type {HTMLElement} */ (target.closest('[data-video-edit]')).dataset.videoEdit || '';
    const ex = shownExercises.get(id);
    if (ex) replaceCard(ex);
    document.querySelector(`#dba-exercise-cards .dba-card[data-id="${CSS.escape(id)}"] [data-own-video]`)?.focus();
    return;
  }
  const groupBtn = /** @type {HTMLElement | null} */ (target.closest('[data-own-groups]'));
  if (groupBtn) { openGroupEditor(groupBtn.dataset.ownGroups || ''); return; }
  if (target.closest('[data-group-cancel]')) {
    const id = /** @type {HTMLElement} */ (target.closest('[data-group-edit]')).dataset.groupEdit || '';
    const ex = shownExercises.get(id);
    if (ex) replaceCard(ex);
    document.querySelector(`#dba-exercise-cards .dba-card[data-id="${CSS.escape(id)}"] [data-own-groups]`)?.focus();
    return;
  }
  if (star) await toggleFavourite(star);
}

/** Tick boxes, quick search and the muscle filter inside the favourites panel. */
function onCatalogueInput(e) {
  const t = /** @type {HTMLInputElement} */ (e.target);
  if (t.matches?.('[data-group-chips] input')) { if (e.type === 'change') onGroupChip(t); return; }
  if (!t.closest?.('#dba-fav')) return;
  if (t.matches('[data-fav-search]')) { ui.query = t.value; renderFavResults(); return; }
  if (t.matches('[data-fav-muscle]')) { ui.muscle = t.value; renderFavResults(); return; }
  if (t.matches('[data-fav-pick]')) {
    const id = t.dataset.favPick || '';
    ui.picked = t.checked ? [...ui.picked.filter((x) => x !== id), id] : ui.picked.filter((x) => x !== id);
    t.closest('li')?.classList.toggle('is-picked', t.checked);
    if (!ui.picked.length) ui.building = false;
    if (!ui.building) renderFavBuild();
    else { const save = $('dba-build-save'); if (save) save.textContent = `Сохранить тренировку (${ui.picked.length} ${exercisesWord(ui.picked.length)})`; }
  }
}

$('dba-catalogue-body').addEventListener('click', onCatalogueClick);
$('dba-catalogue-body').addEventListener('input', onCatalogueInput);
$('dba-catalogue-body').addEventListener('change', (e) => {
  if (/** @type {HTMLElement} */ (e.target).matches?.('[data-fav-muscle], [data-group-chips] input')) onCatalogueInput(e);
});
$('dba-catalogue-body').addEventListener('submit', (e) => {
  const form = /** @type {HTMLFormElement} */ (e.target);
  if (form.id === 'dba-build-form') onBuild(e);
  else if (form.id === 'dba-own-form') onOwnSave(e);
  else if (form.matches('[data-group-edit]')) { e.preventDefault(); onGroupSave(form); }
  else if (form.matches('[data-video-edit]')) { e.preventDefault(); onVideoSave(form); }
});

function syncNavigation(event) {
  // #/catalogue?muscle=<code> (e.g. «Найти в каталоге» in the constructor) filters the catalogue.
  if (event.detail?.type === 'catalogue' && event.detail.muscle !== undefined && setCatalogueMuscle(event.detail.muscle)) {
    const search = /** @type {HTMLInputElement | null} */ ($('dba-exercise-search'));
    if (search) loadExercises(search.value, true, renderSeq);
  }
  const next = event.detail?.type === 'favorites';
  if (next === favoritesRoute) return;
  favoritesRoute = next;
  ui.favOpen = next;
  if (!next) ui.building = false;
  renderTools();
  if (next && canFav() && $('dba-fav')) void loadSaved();
}
window.addEventListener('dba:route', syncNavigation);
{
  const m = location.hash.match(/^#\/catalogue\?(.*)$/);
  if (m) setCatalogueMuscle(new URLSearchParams(m[1]).get('muscle') || '');
}
syncNavigation({ detail: { type: location.hash === '#/favorites' ? 'favorites' : '' } });

// «Выйти» in the app menu signs out of Supabase (one session for app + catalogues).
win().dbaSignOut = () => dba.auth.signOut().catch(() => {}).finally(render);
win().dbaSendClientInvite = (email) => dba.accounts.sendClientInvite(email);
win().dbaListTrainerData = () => Promise.all([
  dba.accounts.listMyClients(),
  dba.accounts.listMyClientInvitations(),
]);
// Раунд 4 (пункт 5): the last activity of every active client — sort and «Неактивен» (null = no RPC yet).
win().dbaListClientsActivity = () => dba.traineeActivity.listMyClientsActivity();
win().dbaTraineeActivity = traineeActivityView;
// Раунд 4, этап 2 (DBA-M20): «Ждут разбора» — the queue, its count for the menu and «Разобрано».
win().dbaListReviewQueue = (opts) => dba.reviewQueue.listReviewQueue(opts);
win().dbaReviewQueueCount = () => dba.reviewQueue.reviewQueueCount();
win().dbaMarkReviewed = (id, kind) => dba.reviewQueue.markReviewed(id, kind);
win().dbaReviewQueue = reviewQueueView;
win().dbaCopyClientInviteLink = (invitationId) => dba.accounts.getClientInviteLink(invitationId);
win().dbaAcceptClientInvite = async (invitation) => {
  const result = await dba.accounts.acceptClientInvite(invitation);
  if (result.session) {
    const { error } = await dba.supabase.auth.setSession(result.session);
    if (error) throw error;
  }
  return result;
};

// DBA-M01: Supabase Auth e-mail links. supabase-js consumes #access_token=… during
// initialisation; the page shows «Проверяем ссылку…» meanwhile. If no session could be
// created (expired token, network), tell the page so it shows the error screen.
win().dbaCompleteRegistration = (values) => completeRegistration(dba.supabase, values);
win().dbaPasswordProblem = passwordProblem;
win().dbaAuthErrorMessage = authErrorMessage;
win().dbaListPendingInvitations = () => dba.accounts.listPendingInvitations();
win().dbaAcceptPendingInvitations = () => dba.accounts.acceptPendingInvitations();
// DBA-M02 «Анкета клиента»: views (pure) and data for #/intake and the trainee card.
win().dbaIntakeView = intakeView;
win().dbaGetMyIntake = () => dba.intake.getMyIntake();
win().dbaSaveMyIntake = (values) => dba.intake.saveMyIntake(values);
win().dbaGetClientIntake = (clientId) => dba.intake.getClientIntake(clientId);
win().dbaDismissIntakePrompt = () => dba.intake.dismissIntakePrompt();
// DBA-M08/M05 (step C): trainee-card progress and the assign-from-card flow.
win().dbaGetTraineeProgress = (clientId) => dba.traineeProgress.getTraineeProgress(clientId);
win().dbaListAssignableTemplates = () => dba.traineeAssign.listAssignableTemplates();
win().dbaProgramCalendar=programCalendar;
win().dbaOpenProgram=(client,templates,start,changed)=>openProgram(dba.supabase,client,templates,start,changed,featureOn('workoutVersions'));
// Проверяем только повтор после сбоя. Совпадение не доказывает, какой запрос создал запись.
win().dbaHasAssignment = async ({ trainerId, clientId, templateId, scheduledOn }) => {
  const { data, error } = await dba.supabase.from('workout_sessions').select('id')
    .eq('trainer_id', trainerId).eq('client_id', clientId).eq('template_id', templateId)
    .eq('scheduled_on', scheduledOn).is('plan_id', null).neq('status', 'cancelled').limit(1);
  if (error || !Array.isArray(data)) throw new Error('Не удалось проверить назначение');
  return data.length > 0;
};
win().dbaAssignTemplate = (args) => dba.traineeAssign.assignTemplate(args);
win().dbaCreateTemplateFromDraft = ({ title, exercises }) => dba.workouts.createWorkoutTemplate({
  title,
  exercises: dba.traineeAssign.templatePayloadFromDraftExercises(exercises),
});
// DBA-M04 client card (bug fix 2026-12-17): the signed-in client's OWN card,
// their trainer in the header and the trainer's public card.
win().dbaClientCardView = clientCardView;
win().dbaGetMyTrainer = () => dba.myTrainer.getMyTrainer();
win().dbaGetMyProgress = () => dba.myTrainer.getMyProgress();
win().dbaGetTrainerCard = (trainerId) => dba.myTrainer.getTrainerCard(trainerId);
win().dbaGetMyTrainerCard = () => dba.myTrainer.getMyTrainerCard();
win().dbaSaveMyTrainerCard = (card) => dba.myTrainer.saveMyTrainerCard(card);
// DBA-M06 (task 3): open an assigned workout from the client card; the trainer
// edits it in place (update_assigned_session keeps the same session id).
win().dbaSessionView = sessionView;
win().dbaGetSessionDetail = (sessionId) => dba.sessionEditor.getSessionDetail(sessionId);
win().dbaCanEditSession = (detail, viewer) => dba.sessionEditor.canEditSession(detail, viewer);
// правка 2: the client's own workouts — tabs, source tags, create / «Повторить».
win().dbaOwnWorkoutsView = ownWorkoutsView;
// раунд 2, правка 5: workout rows with the date on the left, «просрочена», sorted.
win().dbaSessionListView = sessionListView;
// раунд 2, правка 6: avatars (photo or initials) next to every name.
win().dbaAvatar = avatarView;
// Раунд 2, правка 7: «Мои фотографии» — pure helpers, HTML, services (RLS decides who sees what).
win().dbaPhotos = progressPhotos;
// Раунд 3, этап 1: trainer verification (admin page) and the «check your e-mail» invitation step.
win().dbaTrainerVerification = trainerVerification;
// Раунд 3, этап 2: M16 packages, M17 reminders (pure views + bound services).
win().dbaPackages = packagesView;
win().dbaPackagesApi = dba.packages;
win().dbaReminders = remindersView;
win().dbaRemindersApi = dba.reminders;
// Раунд 3, этап 3: M18 progress report (pure view + bound services).
win().dbaReport = progressReportView;
win().dbaReportApi = dba.progressReport;
// Раунд 4, этап 2 (п. 6): «Ссылка на отчёт» — create / list / revoke (the client).
win().dbaReportLinks = reportLinksView;
win().dbaReportLinksApi = dba.reportLinks;
// Раунд 4, этап 2 (п. 4, DBA-M21): check-ins — constructor, schedules, the client's form.
win().dbaCheckins = checkinsView;
win().dbaCheckinsApi = dba.checkins;
// Раунд 4, этап 2 (п. 7, DBA-M11): the trainer's week calendar «Календарь».
win().dbaTrainerWeek = trainerWeekView;
win().dbaTrainerWeekApi = dba.trainerWeek;
if (featureOn('rolloutControls') || featureOn('selfBooking')) installRollout(dba.supabase);
if (featureOn('selfBooking')) {
  win().dbaOpenBooking = (session, timed, changed, slot) =>
    openBooking(dba.supabase, session, timed, changed, featureOn('bookingWaitlist'), slot);
  if (featureOn('bookingWaitlist')) {
    win().dbaWatchOffers = (mount, open, announce) => watchBookingOffers(
      dba.supabase, id => dba.notifications.markNotificationRead(id), mount, open, announce);
  }
  win().dbaSaveDuration = async (session, minutes) => {
    const { error } = await dba.supabase.rpc('set_booking_length', { p_session: session, p_minutes: minutes });
    return error ? bookingError(error) : 'Длительность сохранена';
  };
}
// Раунд 5, v1.25.0 (DBA-M16): «Мои тренировки» и «Мои пакеты» в базе (флаг packageTemplates).
win().dbaTemplates = packageTemplatesView;
win().dbaTemplatesApi = dba.packageTemplates;
// Раунд 5, v1.26.0 (DBA-M16): назначение пакета клиенту (флаг packageAssign).
win().dbaPackageAssign = packageAssignView;
win().dbaPackageAssignApi = dba.packageAssign;
// Раунд 3, этап 3: M19-2 club mode (pure views + bound services).
win().dbaClub = clubView;
win().dbaClubApi = dba.club;
win().dbaTrainerVerificationApi = dba.trainerVerification;
win().dbaPhotosView = progressPhotosView;
win().dbaPhotoApi = dba.progressPhotos;
win().dbaPhotoNotificationText = async (n) => progressPhotos.photoNotificationText(await dba.progressPhotos.getPhotoNotification(n).catch(() => null));
win().dbaShrinkPhoto = (file) => import('./supabase/progress-photo-image.js').then((m) => m.shrinkPhoto(file));
// раунд 2, правка 1: «Рабочие веса» as a list of performed exercises.
win().dbaWorkingWeightsView = workingWeightsView;
// раунд 2, правка 2: the week strip and the tonnage chart centred on the current week.
win().dbaProgressWeeksView = progressWeeksView;
win().dbaCreateMySession = (args) => dba.sessionEditor.createMySession(args);
win().dbaRepeatDraft = (detail, day) => dba.sessionEditor.repeatDraft(detail, day);
// DBA-M09 правка 2(в): «Показать тренеру» — the client's own workout as a card in the trainer chat.
win().dbaShareState = (detail, trainer) => dba.workoutShare.shareState(detail, trainer);
win().dbaShareWorkout = (args) => dba.workoutShare.shareWorkoutWithTrainer(args);
win().dbaSessionToDraft = (detail) => dba.sessionEditor.sessionToDraft(detail);
win().dbaUpdateAssignedSession = (args) => dba.sessionEditor.updateAssignedSession(args);
// DBA-M06/M08/M12 (правка 3): the client runs a workout — exercise screen,
// fact per set, rest timer, «В прошлый раз», questionnaire.
win().dbaSessionRunView = sessionRunView;
win().dbaSessionRun = sessionRun; // pure helpers (REST_PRESETS, restTimerState, factForTick, …)
win().dbaStartMySession = (detail) => dba.sessionRun.startMySession(detail);
win().dbaSaveSetFact = (args) => dba.sessionRun.saveSetFact(args);
win().dbaCompleteMySession = (args) => dba.sessionRun.completeMySession(args);
win().dbaGetLastExerciseFact = (sessionExerciseId) => dba.sessionRun.getLastExerciseFact(sessionExerciseId);
// DBA-M09/M10/M12 (step B): live chat screens, voice recorder, notifications.
win().dbaChatView = chatView;
win().dbaGetChatInbox = () => dba.chat.getChatInbox();
win().dbaListConversations = () => dba.chat.listConversations();
win().dbaStartChatWith = (userId) => dba.chat.startDirectConversation(userId);
win().dbaListChatMessages = (conversationId, opts) => dba.chat.listMessages(conversationId, opts);
win().dbaSendChatText = (args) => dba.chat.sendTextMessage(args);
win().dbaSendChatVoice = (args) => dba.chat.sendVoiceMessage(args);
win().dbaChatVoiceUrl = (message) => dba.chat.getVoicePlaybackUrl(message);
win().dbaMarkChatRead = (conversationId) => dba.chat.markConversationRead(conversationId);
win().dbaChatUnreadTotal = async () => {
  const rows = await dba.chat.getUnreadCounts();
  return (rows || []).reduce((sum, r) => sum + Number(r.unread_count || 0), 0);
};
win().dbaSubscribeChat = (conversationId, onMessage) => dba.chat.subscribeToConversation(conversationId, onMessage);
win().dbaSubscribeNotifications = (onInsert) => dba.notifications.subscribeToNotifications(onInsert);
win().dbaNotificationSender = (notification) => dba.notifications.getNotificationSender(notification);
win().dbaWorkoutNotificationText = async (notification) => dba.notifications.workoutNotificationText(
  await dba.notifications.getWorkoutNotification(notification).catch(() => null));
let chatRecorder = null;
win().dbaStartVoiceRecording = async () => {
  const recorder = new dba.chat.VoiceRecorder();
  chatRecorder = recorder;
  try {
    await recorder.start();
    // Permission can resolve after the user has already changed dialogs.
    if (chatRecorder !== recorder) recorder.cancel();
  } catch (err) {
    recorder.cancel();
    if (chatRecorder === recorder) chatRecorder = null;
    throw err;
  }
};
win().dbaStopVoiceRecording = async () => {
  if (!chatRecorder) throw new Error('Recorder is not started');
  const recorder = chatRecorder;
  chatRecorder = null;
  try { return await recorder.stop(); }
  catch (err) { recorder.cancel(); throw err; }
};
win().dbaCancelVoiceRecording = () => {
  try { chatRecorder?.cancel?.(); } catch { /* recorder already stopped */ }
  chatRecorder = null;
};
if (win().dbaAuthFlow?.()?.kind === 'session') {
  const { error } = await dba.supabase.auth.initialize().catch((err) => ({ error: err }));
  if (error) win().dbaAuthRedirectFailed?.(error.code || error.name || 'session_failed');
}

// Re-render when the session changes (also in other tabs). Defer work out of
// the auth callback, as recommended by supabase-js.
dba.auth.onAuthChange((event) => {
  if (event === 'PASSWORD_RECOVERY') win().dbaNoteRecovery?.();
  setTimeout(render, 0);
});
render().catch((err) => setAuthState('error', `<span class="mut">Ошибка: ${esc(err?.message || err)}</span>`));

// DBA-M20. Read only the current user's accessible chat rows.
win().dbaUndoReview = async ({kind,id,at}) => {
  const {error}=await dba.supabase.rpc('undo_review',{p_kind:kind,p_id:id,p_at:at});
  if(error) throw error;
};
win().dbaReviewMessages = async (kind,id) => {
  const column=kind==='checkin'?'review_checkin_id':'review_workout_id';
  const {data,error}=await dba.supabase.from('messages')
    .select('conversation_id,body,kind,created_at').eq(column,id)
    .is('deleted_at',null).order('created_at',{ascending:false}).limit(10);
  if(error) throw error;
  return data;
};
