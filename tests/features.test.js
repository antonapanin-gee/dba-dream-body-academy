// DBA-M07 правка 4 (2026-12-18): the KBJU food catalogue is hidden by a feature
// flag — code and data stay, one value in js/features.js brings it back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { featureOn } from '../js/supabase/features.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('js/features.js ships with the food catalogue off, frozen', () => {
  const ctx = { window: {} };
  vm.runInNewContext(read('../js/features.js'), ctx);
  assert.equal(ctx.window.DBA_FEATURES.foodCatalogue, false);
  assert.ok(Object.isFrozen(ctx.window.DBA_FEATURES));
});

test('M11: booking UI enabled with waitlist off', () => {
  const ctx = { window: {} };
  vm.runInNewContext(read('../js/features.js'), ctx);
  const flags = ctx.window.DBA_FEATURES;
  assert.equal(flags.rolloutControls, true);
  assert.equal(flags.selfBooking, true);
  assert.equal(flags.bookingWaitlist, false);
  assert.equal(flags.reviewUndo, true);
  assert.equal(flags.reviewReplies, true);
  assert.equal(flags.workoutVersions, true);
  assert.equal(flags.multiWeekPrograms, true);
  assert.equal(flags.clubTeamV21, true);
  assert.equal(flags.clientCardV21, true);
  assert.equal(flags.exerciseHistoryV21, true);
  assert.equal(flags.compactSets, true);
  assert.equal(flags.homeV21, true);
});

test('featureOn: only an explicit true turns a feature on', () => {
  assert.equal(featureOn('foodCatalogue', { foodCatalogue: true }), true);
  assert.equal(featureOn('foodCatalogue', { foodCatalogue: false }), false);
  assert.equal(featureOn('foodCatalogue', {}), false);
  assert.equal(featureOn('foodCatalogue', undefined), false);
});

test('both pages load the flags before their own scripts', () => {
  for (const page of ['../index.html', '../account.html']) {
    const html = read(page);
    const flags = html.indexOf('<script src="js/features.js?v=1.52.0"></script>');
    assert.ok(flags > 0 && flags < html.indexOf('</head>'), `${page}: flags in <head>`);
    assert.ok(flags < html.indexOf('<script', flags + 10), `${page}: before the other scripts`);
  }
});

test('the catalogue page asks for foods and renders their block only behind the flag; nutrition code stays', () => {
  const home = read('../js/home-supabase.js');
  assert.match(home, /showFoods \? dba\.nutrition\.searchFoods\(\) : Promise\.resolve\(\[\]\)/);
  assert.match(home, /\$\{showFoods \? `<h2>Продукты \(КБЖУ\)/);
  assert.match(read('../js/supabase/nutrition.js'), /export async function searchFoods/);
  assert.match(read('../js/supabase/catalogue-cards.js'), /export function foodCard/);
});
