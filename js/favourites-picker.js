// «Избранные упражнения» shown first in the workout constructor («Мои тренировки»
// → create / edit). Fills <section data-fav-picker> with the trainer's favourite
// exercises from Supabase (same signed-in session as the rest of the page),
// most used first, with quick search by name and a muscle-group filter. Choosing
// one calls window.pickFavouriteExercise(exercise) from the prototype, which puts
// it into the first empty block (or a new one) and refuses duplicates.
import { favPickerHtml, favPickerResultsHtml, favFindLinkHtml, filterFavourites, rankFavourites, localUseCounts } from './supabase/favourites-view.js';

let dbaPromise = null;
const loadDba = () => (dbaPromise ??= import('./supabase/browser.js').then((m) => m.dba));
const win = () => /** @type {any} */ (window);

const st = { state: /** @type {'loading' | 'signin' | 'trainer-only' | 'unavailable' | 'error' | 'ready'} */ ('loading'),
  items: /** @type {any[]} */ ([]), query: '', muscle: '', error: '', seq: 0 };

const host = () => /** @type {HTMLElement | null} */ (document.querySelector('[data-fav-picker]'));
const inWorkout = (f) => (typeof win().workoutHasExercise === 'function' ? win().workoutHasExercise(-1, f) : 0);
const ranked = () => rankFavourites(st.items, localUseCounts(win().dbaLocalWorkouts?.()));

function paint() {
  const h = host();
  if (!h) return;
  h.dataset.state = st.state;
  h.innerHTML = favPickerHtml({ state: st.state, items: ranked(), query: st.query, muscle: st.muscle, error: st.error, inWorkout });
}

/** Only the rows and the «Найти в каталоге» link (keeps focus in the search box while typing). */
function paintResults() {
  const box = document.getElementById('dba-favpick-results');
  if (box) box.innerHTML = favPickerResultsHtml({ items: st.items, shown: filterFavourites(ranked(), st), inWorkout,
    query: st.query, muscle: st.muscle });
  const find = document.getElementById('dba-favpick-find');
  if (find) find.innerHTML = favFindLinkHtml(st.muscle);
}

async function load() {
  const seq = ++st.seq;
  if (!st.items.length && st.state !== 'ready') { st.state = 'loading'; paint(); }
  try {
    const dba = await loadDba();
    const session = await dba.auth.getSession();
    if (seq !== st.seq) return;
    if (!session) { st.state = 'signin'; st.items = []; paint(); return; }
    const profile = await dba.auth.getMyProfile().catch(() => null);
    if (seq !== st.seq) return;
    if (profile?.account_role !== 'trainer') { st.state = 'trainer-only'; st.items = []; paint(); return; }
    const items = await dba.workouts.listFavoriteExercises();
    if (seq !== st.seq) return;
    st.items = items; st.state = 'ready';
  } catch (err) {
    if (seq !== st.seq) return;
    const e = /** @type {any} */ (err);
    const missing = e?.cause?.code === 'PGRST202' || /Could not find the function|404/i.test(String(e?.message || ''));
    st.items = []; st.state = missing ? 'unavailable' : 'error'; st.error = String(e?.message || err);
  }
  paint();
}

// The prototype re-renders #app with innerHTML: repaint from the cache at once,
// and refresh from the server whenever the constructor is opened.
let present = false;
function onAppRender() {
  const h = host();
  if (!h) { present = false; return; }
  if (!present) { st.query = ''; st.muscle = ''; }
  paint();
  if (!present) { present = true; load(); }
}
const app = document.getElementById('app');
if (app) new MutationObserver(onAppRender).observe(app, { childList: true });
onAppRender();

window.addEventListener('dba:favourites-changed', () => { if (host()) load(); else present = false; });
// «Найти в каталоге» opens the catalogue in a new tab (the workout being built
// stays here): refresh the favourites when the trainer comes back.
window.addEventListener('focus', () => { if (host() && st.state === 'ready') load(); });
loadDba().then((dba) => dba.auth.onAuthChange(() => setTimeout(() => { if (host()) load(); else present = false; }, 0))).catch(() => {});

document.addEventListener('click', (e) => {
  const btn = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.('[data-favpick]'));
  if (!btn || !btn.closest('[data-fav-picker]')) return;
  const ex = st.items.find((f) => f.id === btn.dataset.favpick);
  const pick = win().pickFavouriteExercise;
  if (ex && typeof pick === 'function') pick(ex);   // re-renders the constructor on success
});

document.addEventListener('input', (e) => {
  const t = /** @type {HTMLInputElement} */ (e.target);
  if (!t.closest?.('[data-fav-picker]')) return;
  if (t.matches('[data-fav-search]')) st.query = t.value;
  else if (t.matches('[data-fav-muscle]')) st.muscle = t.value;
  else return;
  paintResults();
});
document.addEventListener('change', (e) => {
  const t = /** @type {HTMLSelectElement} */ (e.target);
  if (t.matches?.('[data-fav-picker] [data-fav-muscle]')) { st.muscle = t.value; paintResults(); }
});
