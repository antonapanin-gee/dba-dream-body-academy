// DBA-M15 (правка 2): one list of drawer destinations per role. account.html
// renders it; index.html's inline nav() must give the same list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { navDestinations, navLinksHtml } from '../js/supabase/nav-items.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const account = readFileSync(new URL('../account.html', import.meta.url), 'utf8');
function extract(name) {
  const start = html.indexOf(`function ${name}(`);
  let depth = 0;
  for (let i = html.indexOf('{', start); i < html.length; i += 1) {
    if (html[i] === '{') depth += 1;
    else if (html[i] === '}' && (depth -= 1) === 0) return html.slice(start, i + 1);
  }
  throw new Error(name);
}
/** index.html nav() for a role: [href, plain label] without «Аккаунт». @param {string} role */
function indexNav(role, foodCatalogue = false, progressPhotos = false, reviewQueue = false, trainerCalendar = false) {
  const el = { innerHTML: '' };
  new Function('user', '$', 'routeFromHash', 'window', `${extract('nav')}\nnav();`)(
    role ? { role } : null, () => el, () => ({ key: 'home' }), { DBA_FEATURES: { foodCatalogue, progressPhotos, reviewQueue, trainerCalendar } });
  return [...el.innerHTML.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/g)]
    .map(([, href, label]) => ({ href, label: label.replace(/<[^>]+>/g, '').trim() }))
    .filter((i) => i.label !== 'Аккаунт');
}

test('index.html nav() and navDestinations() list the same items for every role', () => {
  for (const role of ['trainer', 'client', 'club', '']) {
    for (const foodCatalogue of [false, true]) {
      for (const progressPhotos of [false, true]) {
        for (const reviewQueue of [false, true]) {
          for (const trainerCalendar of [false, true]) {
            assert.deepEqual(indexNav(role, foodCatalogue, progressPhotos, reviewQueue, trainerCalendar),
              navDestinations(role, { foodCatalogue, progressPhotos, reviewQueue, trainerCalendar }),
              `${role || 'signed out'} foods=${foodCatalogue} photos=${progressPhotos} review=${reviewQueue} calendar=${trainerCalendar}`);
          }
        }
      }
    }
  }
});

test('a client never gets the trainer items', () => {
  const labels = navDestinations('client').map((i) => i.label);
  for (const t of ['Мои подопечные', 'Мои пакеты', 'Избранные упражнения', 'Мой профиль']) assert.ok(!labels.includes(t), t);
  assert.deepEqual(navDestinations('client').find((i) => i.label === 'Мои тренировки'), { href: '#/client', label: 'Мои тренировки' });
  assert.ok(navDestinations('trainer').some((i) => i.label === 'Мои подопечные'));
});

test('navLinksHtml prefixes app routes for account.html and ends with «Аккаунт»', () => {
  const h = navLinksHtml('client');
  assert.match(h, /^<a href="\.\/#\/home">О приложении<\/a>/);
  assert.match(h, /<a href="\.\/#\/client">Мои тренировки<\/a>/);
  assert.match(h, /<a href="account\.html" aria-current="page">Аккаунт<\/a>$/);
  assert.doesNotMatch(h, /trainees|packages/);
});

test('account.html has no static trainer links in its drawer', () => {
  const drawer = account.slice(account.indexOf('<aside id="dba-drawer"'), account.indexOf('</aside>'));
  assert.doesNotMatch(drawer, /#\/trainees|#\/packages|#\/favorites/);
});

test('DBA-M07 правка 4: the catalogue item drops «КБЖУ» while the food catalogue is hidden', () => {
  assert.equal(navDestinations('client', { foodCatalogue: false }).at(-1)?.label, 'Каталог упражнений');
  assert.equal(navDestinations('client', { foodCatalogue: true }).at(-1)?.label, 'Каталоги упражнений и КБЖУ');
  assert.equal(navDestinations('trainer').at(-1)?.label, 'Каталог упражнений', 'no flags loaded = hidden');
  assert.match(account, /<a href="\.\/#\/catalogue">Каталог упражнений<\/a>/);
});

test('раунд 2, правка 7: «Мои фотографии» only for a client, only with the progressPhotos flag', () => {
  assert.deepEqual(navDestinations('client', { progressPhotos: true }).find((i) => i.href === '#/photos'), { href: '#/photos', label: 'Мои фотографии' });
  assert.ok(!navDestinations('client', { progressPhotos: false }).some((i) => i.href === '#/photos'));
  assert.ok(!navDestinations('trainer', { progressPhotos: true }).some((i) => i.href === '#/photos'));
});

test('раунд 4, п. 7 (DBA-M11): «Календарь» only for a trainer, only with the trainerCalendar flag, before «Мои тренировки»', () => {
  const t = navDestinations('trainer', { trainerCalendar: true }).map((i) => i.href);
  assert.equal(t[t.indexOf('#/calendar') + 1], '#/workouts');
  assert.ok(!navDestinations('trainer', { trainerCalendar: false }).some((i) => i.href === '#/calendar'));
  assert.ok(!navDestinations('client', { trainerCalendar: true }).some((i) => i.href === '#/calendar'));
});
