// DBA-M05 exercise-library import (scripts/exercise-import): normalisation and
// duplicate rules, taxonomies, licences, source adapters, names files and the
// committed generated outputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  GROUP_CODES, LICENSES, dedupe, dedupeKey, lookup, nameTokens, parseDecisions, parseNames, pickEquipment,
  renderImportSql, ruNameProblems, seededExerciseNames, spdxFromLicense, spotSample, uniqueGroups,
} from '../scripts/exercise-import/lib.mjs';
import { fedbCandidates, wgerCandidates } from '../scripts/exercise-import/sources.mjs';
import { OUT_FEDB, OUT_WGER, build, renderOutputs, seedGroups } from '../scripts/exercise-import/build-migrations.mjs';
import { trimExercise } from '../scripts/exercise-import/wger/fetch-snapshot.mjs';

const url = (/** @type {string} */ p) => new URL(`../${p}`, import.meta.url);
const read = (/** @type {string} */ p) => readFileSync(url(p), 'utf8');
const json = (/** @type {string} */ p) => JSON.parse(read(p));
const fedbTax = json('scripts/exercise-import/free-exercise-db/taxonomy.json');
const wgerTax = json('scripts/exercise-import/wger/taxonomy.json');
const equip = json('scripts/exercise-import/equipment-codes.json');
const report = json('scripts/exercise-import/report.json');
const noDecisions = { merge: new Map(), keep: new Set() };
const cand = (/** @type {any} */ o) => ({ source: 'free-exercise-db', external_id: o.name_en.replace(/\W+/g, '_'), name_ru: '', groups: ['chest'], equip: 'barbell', ...o });

test('nameTokens unifies spelling, plurals, equipment words and synonyms', () => {
  const same = (a, b, e) => assert.deepEqual(nameTokens(a, e), nameTokens(b, e), `${a} = ${b}`);
  same('Alternate Hammer Curl', 'Alternating Hammer Curls');
  same('Chin-Up', 'Chin Ups');
  same('Pushups', 'Push-Up');
  same('Press-Up', 'Push Up');
  same('Barbell Curl', 'Curl');
  same('Decline Dumbbell Flyes', 'Dumbbell Decline Fly');
  same('Squats - With Bands', 'Band Squat', 'band');
  assert.notDeepEqual(nameTokens('Squat with Bands', 'barbell'), nameTokens('Barbell Squat', 'barbell'), 'banded barbell lift is a variant');
  assert.notDeepEqual(nameTokens('Incline Dumbbell Press'), nameTokens('Dumbbell Press'), 'qualifiers stay');
  assert.notDeepEqual(nameTokens('Single-Arm Row'), nameTokens('Row'));
  assert.deepEqual(nameTokens('One-Arm Dumbbell Row'), nameTokens('Single Arm Row'));
});

test('dedupeKey = name | main group | equipment', () => {
  assert.equal(dedupeKey(cand({ name_en: 'Barbell Curl', groups: ['biceps', 'forearms'] })), 'curl|biceps|barbell');
  assert.notEqual(dedupeKey(cand({ name_en: 'Curl', groups: ['biceps'] })), dedupeKey(cand({ name_en: 'Curl', groups: ['biceps'], equip: 'dumbbell' })));
});

test('taxonomy lookups throw on unknown values; group codes are validated', () => {
  assert.throws(() => lookup(fedbTax.muscleCodes, 'wings', 'muscle'), /no taxonomy entry for muscle "wings"/);
  assert.equal(lookup(fedbTax.muscleCodes, 'abductors', 'muscle'), 'glutes');
  assert.deepEqual(uniqueGroups(['quads', 'glutes', 'quads']), ['quads', 'glutes']);
  assert.throws(() => uniqueGroups(['legs']), /unknown muscle group code "legs"/);
  assert.equal(pickEquipment(['dumbbell', null, 'barbell']), 'barbell');
  assert.equal(pickEquipment([null, null]), 'bodyweight');
  assert.throws(() => pickEquipment(['hoverboard']), /unknown equipment/);
});

test('every source taxonomy is complete and maps only to the 15 DBA-M05 groups', () => {
  assert.equal(GROUP_CODES.size, 15);
  for (const tax of [fedbTax, wgerTax]) {
    assert.deepEqual(Object.keys(tax.muscleCodes).sort(), Object.keys(tax.muscles).sort());
    for (const c of Object.values(tax.muscleCodes)) assert.ok(GROUP_CODES.has(c), c);
  }
  assert.equal(Object.keys(fedbTax.muscleCodes).length, 17, 'all 17 free-exercise-db muscles');
  assert.deepEqual(Object.keys(equip['free-exercise-db']).sort(), Object.keys(fedbTax.equipment).sort());
  assert.deepEqual(Object.keys(equip.wger).sort(), Object.keys(wgerTax.equipment).sort());
  assert.deepEqual(Object.keys(wgerTax.categoryCodes).sort(), Object.keys(wgerTax.categories).sort());
  for (const c of Object.values(wgerTax.categoryCodes)) assert.ok(c === null || GROUP_CODES.has(c));
  // Owner-approved mapping assumptions (2026-12-15).
  assert.equal(wgerTax.muscleCodes['Serratus anterior'], 'chest');
  assert.equal(wgerTax.muscleCodes.Brachialis, 'biceps');
  assert.deepEqual(['Arms', 'Legs', 'Cardio'].map((c) => wgerTax.categoryCodes[c]), [null, null, null]);
});

test('licences: allow-list and mapping from Creative Commons URLs and titles', () => {
  assert.deepEqual(Object.keys(LICENSES).sort(), ['CC-BY-4.0', 'CC-BY-SA-3.0', 'CC-BY-SA-4.0', 'CC0-1.0', 'Unlicense']);
  assert.equal(spdxFromLicense({ url: 'https://creativecommons.org/licenses/by-sa/4.0/deed.en' }), 'CC-BY-SA-4.0');
  assert.equal(spdxFromLicense({ url: 'https://creativecommons.org/licenses/by-sa/3.0/deed.en' }), 'CC-BY-SA-3.0');
  assert.equal(spdxFromLicense({ short_name: 'CC-BY-SA 4' }), 'CC-BY-SA-4.0');
  assert.equal(spdxFromLicense({ url: 'https://creativecommons.org/licenses/by/4.0/' }), 'CC-BY-4.0');
  assert.equal(spdxFromLicense({ url: 'https://creativecommons.org/publicdomain/zero/1.0/' }), 'CC0-1.0');
  assert.equal(spdxFromLicense({ url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' }), null);
  assert.equal(spdxFromLicense({ full_name: 'All rights reserved' }), null);
});

test('dedupe: exact key drops, fuzzy pairs need a decision, Russian-name clashes are reported', () => {
  const existing = [cand({ source: 'movekit', external_id: '1', name_en: 'Barbell Bench Press', name_ru: 'Жим лёжа' })];
  const exact = cand({ name_en: 'Bench Press', name_ru: 'Жим штанги' });
  const fuzzy = cand({ name_en: 'Paused Barbell Bench Press', name_ru: 'Жим средним хватом' });
  const clash = cand({ name_en: 'Floor Press', name_ru: 'жим ЛЁЖА' });
  const other = cand({ name_en: 'Floor Press', name_ru: 'Жим на полу', equip: 'dumbbell', groups: ['triceps'] });
  const r = dedupe(existing, [exact, fuzzy, clash, other], noDecisions);
  assert.deepEqual(r.dropped.map((d) => [d.tier, d.row.name_en, d.winner.external_id]), [['exact', 'Bench Press', '1']]);
  assert.deepEqual(r.undecided.map((u) => u.row.name_en), ['Paused Barbell Bench Press']);
  assert.deepEqual(r.clashes.map((c) => c.row.name_en), ['Floor Press']);
  assert.equal(r.kept.length, 3);
  const decided = dedupe(existing, [fuzzy, clash], parseDecisions(
    `keep ${fuzzy.source}:${fuzzy.external_id} | movekit:1  # variant\nmerge ${clash.source}:${clash.external_id} = movekit:1`));
  assert.equal(decided.undecided.length, 0);
  assert.equal(decided.clashes.length, 0);
  assert.deepEqual(decided.dropped.map((d) => d.tier), ['decision']);
  assert.throws(() => dedupe(existing, [fuzzy], parseDecisions(`merge ${fuzzy.source}:${fuzzy.external_id} = wger:99`)), /winner is not an earlier kept row/);
});

test('parseDecisions rejects malformed and repeated lines', () => {
  assert.throws(() => parseDecisions('merge a:1 b:2'), /bad decision line/);
  assert.throws(() => parseDecisions('merge a:1 = b:2\nmerge a:1 = c:3'), /duplicate merge/);
  const d = parseDecisions('# c\nmerge a:1 = b:2  # note\nkeep b:3 | a:2\n');
  assert.equal(d.merge.get('a:1'), 'b:2');
  assert.ok(d.keep.has('a:2|b:3'));
});

test('renderImportSql: escaped, idempotent upsert that only touches its own source', () => {
  const sql = renderImportSql('free-exercise-db', '-- h', [{ external_id: "O'X", name: 'Жим «О’Нила»', name_en: "O'Neil Press", muscle_groups: ['chest'],
    equipment: null, description: "it's", source_url: 'https://x', license: 'Unlicense', license_url: 'https://unlicense.org/', attribution: 'a' }]);
  assert.match(sql, /\('O''X', 'Жим «О’Нила»', 'O''Neil Press', array\['chest'\]::text\[\], null, 'it''s'/);
  assert.match(sql, /on conflict \(source, external_id\) do update set/);
  assert.match(sql, /where public\.exercises\.source = 'free-exercise-db' and public\.exercises\.owner_id is null\n  and \(/);
  assert.match(sql, /is distinct from/);
  assert.match(sql, /lower\(e\.name\) = lower\(s\.name\)/);
});

test('free-exercise-db adapter: data fields only, approved mapping, attribution', () => {
  const rec = { id: 'Thigh_Abductor', name: 'Thigh Abductor', force: 'push', level: 'beginner', mechanic: 'isolation', equipment: 'machine',
    primaryMuscles: ['abductors'], secondaryMuscles: ['glutes'], instructions: ['Sit down.'], category: 'strength', images: ['Thigh_Abductor/0.jpg'] };
  const [c] = fedbCandidates([rec], new Map([['Thigh Abductor', 'Отведение бедра в тренажёре']]), fedbTax, equip['free-exercise-db'], 'abc');
  assert.deepEqual(c.groups, ['glutes']);
  assert.equal(c.equip, 'machine');
  assert.equal(c.equipment, 'тренажёр');
  assert.equal(c.license, 'Unlicense');
  assert.equal(c.source_url, 'https://github.com/yuhonas/free-exercise-db/blob/abc/exercises/Thigh_Abductor.json');
  assert.equal(c.description, 'Основные мышцы: отводящие мышцы бедра. Вспомогательные: ягодицы. Тип: силовое. Механика: изолирующее. Усилие: толкающее. Уровень: начальный. Данные: free-exercise-db (github.com/yuhonas/free-exercise-db), общественное достояние (Unlicense).');
  assert.doesNotMatch(JSON.stringify(c), /\.jpg|Sit down/, 'no images, no instructions');
  const [other] = fedbCandidates([{ ...rec, equipment: 'other' }], new Map(), fedbTax, equip['free-exercise-db'], 'abc');
  assert.equal(other.equipment, null);
  assert.equal(other.name_ru, '');
  assert.throws(() => fedbCandidates([{ ...rec, primaryMuscles: ['wings'] }], new Map(), fedbTax, equip['free-exercise-db'], 'abc'), /taxonomy/);
});

const wgerSnapshot = {
  api: 'https://wger.de/api/v2/', fetched_at: '2026-12-16', languages: { en: 2, ru: 5 },
  licenses: {
    1: { full_name: 'Creative Commons Attribution Share Alike 3', short_name: 'CC-BY-SA 3', url: 'https://creativecommons.org/licenses/by-sa/3.0/deed.en' },
    2: { full_name: 'Creative Commons Attribution Share Alike 4', short_name: 'CC-BY-SA 4', url: 'https://creativecommons.org/licenses/by-sa/4.0/deed.en' },
    3: { full_name: 'Some non-commercial licence', short_name: 'CC-BY-NC', url: 'https://creativecommons.org/licenses/by-nc/4.0/' },
  },
  exercises: [
    { id: 10, uuid: 'u', category: 'Arms', muscles: ['Brachialis'], muscles_secondary: ['Biceps brachii'], equipment: ['Dumbbell', 'Bench'],
      license_id: 1, license_author: 'alice', translations: { en: { name: 'Hammer  Curl ', license_id: 2, license_author: 'bob' }, ru: null } },
    { id: 11, uuid: 'u', category: 'Abs', muscles: [], muscles_secondary: [], equipment: [], license_id: 2, license_author: '',
      translations: { en: { name: 'Hollow Hold', license_id: 2, license_author: '' }, ru: { name: 'Лодочка', license_id: 2, license_author: 'ivan' } } },
    { id: 12, uuid: 'u', category: 'Legs', muscles: [], muscles_secondary: [], equipment: [], license_id: 2, license_author: '',
      translations: { en: { name: 'Leg Thing', license_id: 2, license_author: '' }, ru: null } },
    { id: 13, uuid: 'u', category: 'Chest', muscles: ['Serratus anterior'], muscles_secondary: [], equipment: [], license_id: 3, license_author: '',
      translations: { en: { name: 'NC Press', license_id: 3, license_author: '' }, ru: null } },
    { id: 14, uuid: 'u', category: 'Chest', muscles: ['Pectoralis major'], muscles_secondary: [], equipment: [], license_id: 2, license_author: '',
      translations: { en: null, ru: { name: 'Только русский', license_id: 2, license_author: '' } } },
    { id: 15, uuid: 'u', category: 'Legs', muscles: [], muscles_secondary: [], equipment: [], license_id: 2, license_author: '',
      translations: { en: { name: 'Overridden Lunge', license_id: 2, license_author: '' }, ru: null } },
  ],
};

test('wger adapter: filters, approved mapping, human Russian names, strictest licence, authors', () => {
  const tax = { ...wgerTax, groupOverrides: { 15: ['quads', 'glutes'] } };
  const { candidates, filtered, unmapped } = wgerCandidates(wgerSnapshot, new Map([['Hammer Curl', 'Молотки с гантелями']]), tax, equip.wger);
  assert.deepEqual(filtered.map((f) => [f.id, f.reason]), [[13, 'licence not on the allow-list'], [14, 'no English name']]);
  assert.deepEqual(unmapped, [{ id: 12, name: 'Leg Thing', category: 'Legs' }]);
  const [hammer, hollow, lunge] = candidates;
  assert.equal(hammer.name_en, 'Hammer Curl');
  assert.deepEqual(hammer.groups, ['biceps'], 'Brachialis -> biceps');
  assert.equal(hammer.equip, 'dumbbell');
  assert.equal(hammer.name_ru, 'Молотки с гантелями');
  assert.equal(hammer.license, 'CC-BY-SA-4.0', 'strictest of exercise (3.0) and translation (4.0)');
  assert.equal(hammer.attribution, 'wger (wger.de): alice, bob');
  assert.equal(hammer.source_url, 'https://wger.de/api/v2/exerciseinfo/10/');
  assert.match(hammer.description, /Данные: wger \(wger\.de\): alice, bob, CC BY-SA 4\.0\. Изменено: название переведено на русский\.$/);
  assert.deepEqual(hollow.groups, ['abs'], 'category fallback');
  assert.equal(hollow.name_ru, 'Лодочка');
  assert.equal(hollow.ru_from_wger, true);
  assert.equal(hollow.attribution, 'wger (wger.de): ivan');
  assert.deepEqual(lunge.groups, ['quads', 'glutes'], 'owner override');
  assert.throws(() => wgerCandidates({ ...wgerSnapshot, exercises: [{ ...wgerSnapshot.exercises[0], muscles: ['Wing muscle'] }] }, new Map(), wgerTax, equip.wger), /taxonomy/);
});

test('wger fetch-snapshot keeps only the fields the import uses', () => {
  const t = trimExercise({
    id: 1, uuid: 'u', last_update: 'x', category: { id: 8, name: 'Arms' }, muscles: [{ id: 1, name: 'Biceps brachii', name_en: 'Biceps' }],
    muscles_secondary: [], equipment: [{ id: 3, name: 'Dumbbell' }], license: { id: 2 }, license_author: 'a', images: [{ image: 'x.png' }], videos: [1],
    translations: [{ id: 9, name: 'Curl', language: 2, license: 2, license_author: 'b', description: '<p>long</p>' }, { id: 10, name: 'Curl DE', language: 1 }],
  }, { en: 2, ru: 5 });
  assert.deepEqual(t, { id: 1, uuid: 'u', last_update: 'x', category: 'Arms', muscles: ['Biceps brachii'], muscles_secondary: [],
    equipment: ['Dumbbell'], license_id: 2, license_author: 'a', translations: { en: { id: 9, name: 'Curl', license_id: 2, license_author: 'b' }, ru: null } });
});

test('Russian-name checks and the stable spot-check sample', () => {
  assert.deepEqual(ruNameProblems('Жим лёжа'), []);
  assert.deepEqual(ruNameProblems('Отжимания в петлях TRX'), []);
  assert.deepEqual(ruNameProblems(''), ['missing']);
  assert.deepEqual(ruNameProblems('Bench Press'), ['no Cyrillic', 'Latin: Bench Press']);
  const rows = Array.from({ length: 50 }, (_, i) => ({ source: 's', external_id: String(i) }));
  assert.equal(spotSample(rows, 0.1, 12).length, 12);
  assert.deepEqual(spotSample(rows, 0.1, 12), spotSample([...rows].reverse(), 0.1, 12), 'order-independent');
});

test('free-exercise-db names: complete for every imported row, valid, unique, glossary-consistent', () => {
  const names = parseNames(read('scripts/exercise-import/free-exercise-db/names-ru.txt'));
  const sql = read(OUT_FEDB);
  const rows = [...sql.matchAll(/^ {2}\('((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', array/gm)].map((m) => ({ id: m[1], ru: m[2].replace(/''/g, "'"), en: m[3].replace(/''/g, "'") }));
  assert.equal(rows.length, report.sources['free-exercise-db'].imported);
  for (const r of rows) {
    assert.equal(names.get(r.en), r.ru, `names-ru.txt line for ${r.en}`);
    assert.deepEqual(ruNameProblems(r.ru), [], r.ru);
  }
  const existing = new Set([...parseNames(read('scripts/movekit/names-ru.txt')).values()].filter(Boolean).map((n) => n.toLowerCase()));
  for (const n of seededExerciseNames(read('supabase/seed.sql'))) existing.add(n);
  const seen = new Set();
  for (const r of rows) {
    const k = r.ru.toLowerCase();
    assert.ok(!seen.has(k) && !existing.has(k), `Russian name used twice: ${r.ru}`);
    seen.add(k);
  }
  const g = json('scripts/exercise-import/glossary-ru.json');
  for (const r of rows) {
    if (g.exceptions[r.en]) continue;
    for (const [re, stems] of Object.entries(g.terms)) {
      if (new RegExp(re, 'i').test(r.en)) assert.ok(stems.some((s) => r.ru.toLowerCase().includes(s.toLowerCase())), `glossary «${re}»: ${r.en} => ${r.ru}`);
    }
  }
});

test('committed outputs agree with each other and keep licensing hygiene', () => {
  const sql = read(OUT_FEDB);
  const s = report.sources['free-exercise-db'];
  assert.equal(s.read, 887);
  assert.equal(s.read, s.imported + s.dropped_duplicates + s.filtered + s.unmapped);
  assert.match(sql, new RegExp(`-- ${s.read} exercises in the dataset; ${s.imported} imported as global catalogue rows;`));
  assert.doesNotMatch(sql, /\.jpg|\.png|\/images\//i, 'no images');
  assert.equal([...sql.matchAll(/'Unlicense', 'https:\/\/unlicense\.org\/'/g)].length, s.imported);
  assert.equal(report.total_global, 18 + 679 + s.imported + (report.sources.wger.imported || 0));
  assert.equal(report.coverage.length, 15);
  assert.equal(report.coverage.reduce((n, c) => n + c.main, 0), report.total_global, 'every row has exactly one main group');
  assert.ok(report.spot_check.length >= Math.max(120, Math.ceil(0.1 * s.imported)));
  const md = read('scripts/exercise-import/report.md');
  assert.match(md, /## Spot-check sample for the owner/);
  const decisions = parseDecisions(read('scripts/exercise-import/dedupe-decisions.txt'));
  for (const [dropped] of decisions.merge) assert.match(dropped, /^(free-exercise-db|wger):/);
  const home = read('js/home-supabase.js');
  assert.match(home, /free-exercise-db/);
  if (existsSync(url(OUT_WGER))) assert.match(home, /wger/, 'wger rows need the wger credit under the catalogue');
  assert.equal(seedGroups(read('supabase/seed.sql')).size, 18);
});

test('the build is deterministic', () => {
  const fixture = {
    movekit: [], fedb: [{ id: 'A_B', name: 'A B Press', force: 'push', level: 'beginner', mechanic: 'compound', equipment: 'barbell',
      primaryMuscles: ['chest'], secondaryMuscles: [], instructions: [], category: 'strength', images: [] }],
    fedbCommit: 'c', wger: wgerSnapshot, mkNames: new Map(), mkTax: json('scripts/movekit/taxonomy-ru.json'), seedSql: '',
    equipCodes: equip, fedbTax, fedbNames: new Map([['A B Press', 'Жим А Б']]), wgerTax, wgerNames: new Map([['Hammer Curl', 'Молотки'], ['Overridden Lunge', 'Выпад']]),
    decisions: noDecisions,
  };
  const a = renderOutputs(build(fixture), fixture).files;
  const b = renderOutputs(build(fixture), fixture).files;
  assert.deepEqual(a, b);
  assert.deepEqual(Object.keys(a).sort(), [OUT_FEDB, OUT_WGER, 'scripts/exercise-import/report.json', 'scripts/exercise-import/report.md'].sort());
});
