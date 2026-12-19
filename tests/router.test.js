// DBA-M15 router: Supabase Auth redirect fragments must never reach the
// «Страница не найдена» route. The router lives inline in index.html (classic
// script), so its functions are extracted from the page source and run here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAuthRedirect } from '../js/supabase/auth-redirect.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

/** Source of `function <name>(…){…}` from index.html, by brace matching. @param {string} name */
function extract(name) {
  const start = html.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `index.html defines ${name}()`);
  let depth = 0;
  for (let i = html.indexOf('{', start); i < html.length; i += 1) {
    if (html[i] === '{') depth += 1;
    else if (html[i] === '}' && (depth -= 1) === 0) return html.slice(start, i + 1);
  }
  throw new Error(`unterminated ${name}()`);
}

const source = ['readAuthFragment', 'isAuthFragment', 'routeFromHash'].map(extract).join('\n');

/** @param {string} href */
function router(href) {
  const url = new URL(href);
  const location = { hash: url.hash, search: url.search };
  return new Function('location', `${source}\nreturn { readAuthFragment, isAuthFragment, routeFromHash };`)(location);
}

const BASE = 'https://dba.geepix.art/';
const TOKEN = 'a'.repeat(64);
const session = (type) => `#access_token=eyJ.a.b&expires_at=1799999999&expires_in=3600&refresh_token=r1&token_type=bearer&type=${type}`;
const expired = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';

test('auth fragments route to the auth callback, never to not-found', () => {
  for (const hash of [session('invite'), session('recovery'), session('magiclink'), expired, '#error=server_error']) {
    assert.equal(router(BASE + hash).routeFromHash().type, 'auth-callback', hash);
    assert.equal(router(`${BASE}?invite=${TOKEN}${hash}`).routeFromHash().type, 'auth-callback', `?invite ${hash}`);
  }
});

test('#/auth/complete is its own route, also with ?invite= kept in the URL', () => {
  assert.deepEqual(router(`${BASE}#/auth/complete`).routeFromHash(), { type: 'auth-complete', key: 'auth-complete' });
  assert.equal(router(`${BASE}?invite=${TOKEN}#/auth/complete`).routeFromHash().type, 'auth-complete');
});

test('existing routes are unchanged and unknown paths are still not-found', () => {
  assert.equal(router(`${BASE}#/home`).routeFromHash().type, 'home');
  assert.equal(router(`${BASE}#/trainees/abc`).routeFromHash().type, 'trainee');
  assert.equal(router(`${BASE}#/trainer`).routeFromHash().type, 'trainer');
  assert.equal(router(`${BASE}#/client`).routeFromHash().type, 'client');
  assert.equal(router(`${BASE}?invite=${TOKEN}`).routeFromHash().type, 'invite');
  assert.equal(router(`${BASE}#/invite/${TOKEN}`).routeFromHash().type, 'invite');
  assert.equal(router(`${BASE}#/does-not-exist`).routeFromHash().type, 'not-found');
  assert.equal(router(`${BASE}#nonsense`).routeFromHash().type, 'not-found');
});

test('the inline fragment parser agrees with parseAuthRedirect()', () => {
  const cases = [
    ['', ''], ['#', ''], ['#/home', ''], ['#/auth/complete', ''], [session('invite'), ''], [session('recovery'), ''],
    [session('magiclink'), ''], [session('bogus'), ''], ['#access_token=x', ''], [expired, ''], ['#error=server_error', ''],
    ['#/home', '?error=access_denied&error_code=otp_expired&error_description=x'], ['', `?invite=${TOKEN}`],
  ];
  const { readAuthFragment, isAuthFragment } = router(BASE);
  for (const [hash, search] of cases) {
    assert.deepEqual(readAuthFragment(hash, search), parseAuthRedirect(hash, search), `${hash} ${search}`);
    if (!search) assert.equal(isAuthFragment(hash), parseAuthRedirect(hash) !== null, `isAuthFragment ${hash}`);
  }
});

test('DBA-M05: #/catalogue?muscle=<code> opens the catalogue filtered by a muscle group', () => {
  assert.deepEqual(router(`${BASE}#/catalogue?muscle=neck`).routeFromHash(), { type: 'catalogue', key: 'catalogue', muscle: 'neck' });
  assert.deepEqual(router(`${BASE}#/catalogue?muscle=_none`).routeFromHash(), { type: 'catalogue', key: 'catalogue', muscle: '_none' });
  assert.deepEqual(router(`${BASE}#/catalogue?x=1`).routeFromHash(), { type: 'catalogue', key: 'catalogue', muscle: '' });
  assert.deepEqual(router(`${BASE}#/catalogue`).routeFromHash(), { type: 'catalogue', key: 'catalogue' });
  assert.equal(router(`${BASE}#/favorites?muscle=neck`).routeFromHash().type, 'not-found', 'only the catalogue takes a filter');
  assert.equal(router(`${BASE}#/catalogue/neck`).routeFromHash().type, 'not-found');
});

test('DBA-M02 «Моя анкета»: #/intake and the pop-up after an accepted invitation', () => {
  assert.deepEqual(router(`${BASE}#/intake`).routeFromHash(), { type: 'intake', key: 'intake', welcome: false, step: '' });
  assert.deepEqual(router(`${BASE}#/intake?welcome=1`).routeFromHash(), { type: 'intake', key: 'intake', welcome: true, step: '' });
  // правка 3: анкета по шагам.
  assert.deepEqual(router(`${BASE}#/intake?welcome=1&step=medical`).routeFromHash(), { type: 'intake', key: 'intake', welcome: true, step: 'medical' });
  assert.equal(router(`${BASE}#/intake?welcome=0`).routeFromHash().welcome, false);
  assert.equal(router(`${BASE}#/intake/extra`).routeFromHash().type, 'not-found');
  assert.equal(router(`${BASE}#/intakes`).routeFromHash().type, 'not-found');
});

test('DBA-M02: the client menu links to «Моя анкета», the trainee card no longer says the questionnaire is unavailable', () => {
  assert.match(extract('nav'), /\['#\/intake','Моя анкета'\]/);
  assert.doesNotMatch(html, /Подробная анкета пока недоступна/);
  assert.match(extract('trainerClientDetail'), /traineeIntakeBlock\(id\)/);
});

test('DBA-M04: #/trainers/<id> is the trainer\'s public card (from the client card header)', () => {
  const id = '22222222-2222-2222-2222-222222222222';
  assert.deepEqual(router(`${BASE}#/trainers/${id}`).routeFromHash(), { type: 'trainer-card', id, key: `trainer-card:${id}` });
  assert.equal(router(`${BASE}#/trainers`).routeFromHash().type, 'not-found');
  assert.equal(router(`${BASE}#/trainers/${id}/x`).routeFromHash().type, 'not-found');
});

test('DBA-M06 task 3: assigned workout opened from the trainee card / own client card', () => {
  const cid = '33333333-3333-3333-3333-333333333333';
  const sid = '44444444-4444-4444-4444-444444444444';
  assert.deepEqual(router(`${BASE}#/trainees/${cid}/sessions/${sid}`).routeFromHash(),
    { type: 'trainee-session', id: cid, sessionId: sid, key: `trainee-session:${cid}:${sid}` });
  assert.deepEqual(router(`${BASE}#/client/sessions/${sid}`).routeFromHash(),
    { type: 'my-session', sessionId: sid, key: `my-session:${sid}` });
  assert.equal(router(`${BASE}#/trainees/${cid}`).routeFromHash().type, 'trainee');
  assert.equal(router(`${BASE}#/trainees/${cid}/assign/workout`).routeFromHash().type, 'trainee-assign');
  assert.equal(router(`${BASE}#/trainees/${cid}/sessions`).routeFromHash().type, 'not-found');
  assert.equal(router(`${BASE}#/client/sessions`).routeFromHash().type, 'not-found');
});
