// DBA-M05 exercise-library expansion: builds the free-exercise-db and wger
// catalogue migrations and the counts report from pinned, checksummed inputs.
//
//   node scripts/exercise-import/build-migrations.mjs [--movekit file] [--fedb file]
//   node scripts/exercise-import/build-migrations.mjs --worklist DIR [...]
//   node scripts/exercise-import/build-migrations.mjs --check [...]   (fails if a committed output differs)
//
// Without file options the pinned MoveKit and free-exercise-db files are
// downloaded (huggingface.co, raw.githubusercontent.com) and their SHA-256 is
// verified. wger is read from the committed wger/snapshot.json (written by
// wger/fetch-snapshot.mjs); without a snapshot the wger migration is not
// written and the report says so.
//
// Precedence: seed -> MoveKit -> free-exercise-db -> wger. Existing rows are
// never dropped or changed; a new row is dropped when its key (normalised
// English name | main muscle group | equipment) matches an earlier row, or by
// a reviewed decision in dedupe-decisions.txt. The build fails while any fuzzy
// near-duplicate is undecided, any two rows share a Russian name, or an
// imported row has no usable Russian name. --worklist writes those open items
// to DIR as JSON instead of failing (and writes no migration).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATASET as MK_DATASET, REVISION as MK_REVISION } from '../movekit/build-migration.mjs';
import {
  MUSCLE_GROUPS, clip, dedupe, parseDecisions, parseNames, ref, renderImportSql, ruNameProblems,
  seededExerciseNames, spotSample,
} from './lib.mjs';
import { FEDB, WGER, fedbCandidates, movekitExisting, wgerCandidates } from './sources.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
export const OUT_FEDB = 'supabase/migrations/20261216090100_free_exercise_db_exercises.sql';
export const OUT_WGER = 'supabase/migrations/20261216090200_wger_exercises.sql';

const read = (/** @type {string} */ p) => readFileSync(join(here, p), 'utf8');
const sha256 = (/** @type {Buffer|string} */ b) => createHash('sha256').update(b).digest('hex');

async function load(/** @type {string|undefined} */ path, /** @type {string} */ url, /** @type {string} */ expected, /** @type {string} */ what) {
  let buf;
  if (path) buf = readFileSync(path);
  else {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${what}: download failed ${res.status} ${url}`);
    buf = Buffer.from(await res.arrayBuffer());
  }
  const sha = sha256(buf);
  if (sha !== expected.trim()) throw new Error(`${what}: SHA-256 ${sha} does not match pinned ${expected.trim()}`);
  return JSON.parse(buf.toString('utf8'));
}

/** Loads every input. Paths override downloads (used by tests and offline runs). */
export async function loadInputs(/** @type {{movekit?: string, fedb?: string, wger?: string|null}} */ opts = {}) {
  const mk = await load(opts.movekit, `https://huggingface.co/datasets/${MK_DATASET}/resolve/${MK_REVISION}/data/exercises.json`,
    readFileSync(join(root, 'scripts/movekit/exercises.sha256'), 'utf8'), 'MoveKit');
  const fedbSrc = JSON.parse(read('free-exercise-db/source.json'));
  const fedb = await load(opts.fedb, `https://raw.githubusercontent.com/yuhonas/free-exercise-db/${fedbSrc.commit}/${fedbSrc.file}`,
    read('free-exercise-db/exercises.sha256'), 'free-exercise-db');
  let wger = null;
  const wgerPath = opts.wger === undefined ? join(here, 'wger/snapshot.json') : opts.wger;
  if (wgerPath && existsSync(wgerPath)) {
    const text = readFileSync(wgerPath, 'utf8');
    const shaFile = join(dirname(wgerPath), 'snapshot.sha256');
    if (existsSync(shaFile) && sha256(text) !== readFileSync(shaFile, 'utf8').trim()) throw new Error('wger snapshot SHA-256 mismatch');
    wger = JSON.parse(text);
  }
  return {
    movekit: mk.exercises, fedb, fedbCommit: fedbSrc.commit, wger,
    mkNames: parseNames(readFileSync(join(root, 'scripts/movekit/names-ru.txt'), 'utf8')),
    mkTax: JSON.parse(readFileSync(join(root, 'scripts/movekit/taxonomy-ru.json'), 'utf8')),
    seedSql: readFileSync(join(root, 'supabase/seed.sql'), 'utf8'),
    equipCodes: JSON.parse(read('equipment-codes.json')),
    fedbTax: JSON.parse(read('free-exercise-db/taxonomy.json')),
    fedbNames: parseNames(read('free-exercise-db/names-ru.txt')),
    wgerTax: JSON.parse(read('wger/taxonomy.json')),
    wgerNames: parseNames(read('wger/names-ru.txt')),
    decisions: parseDecisions(read('dedupe-decisions.txt')),
  };
}

/** Group codes of the 18 seeded rows, from seed.sql (explicit since DBA-M05). */
export function seedGroups(/** @type {string} */ seedSql) {
  const block = seedSql.split(/insert into public\.exercises/i)[1]?.split(/on conflict/i)[0] || '';
  return new Map([...block.matchAll(/\(\s*null\s*,\s*'([^']+)'\s*,\s*'\{([^}]*)\}'/g)].map((m) => [m[1], m[2].split(',').map((s) => s.trim())]));
}

/** Runs the whole pipeline in memory. */
export function build(/** @type {Awaited<ReturnType<typeof loadInputs>>} */ inp) {
  const seeded = seededExerciseNames(inp.seedSql);
  const existing = movekitExisting(inp.movekit, inp.mkNames, inp.mkTax, seeded, inp.equipCodes.movekit);
  const fedbAll = fedbCandidates(inp.fedb, inp.fedbNames, inp.fedbTax, inp.equipCodes[FEDB], inp.fedbCommit);
  const fedb = dedupe(existing, fedbAll, inp.decisions);
  let wger = null;
  if (inp.wger) {
    const w = wgerCandidates(inp.wger, inp.wgerNames, inp.wgerTax, inp.equipCodes[WGER]);
    wger = { ...w, ...dedupe([...existing, ...fedb.kept], w.candidates, inp.decisions), read: inp.wger.exercises.length };
  }
  const imported = [...fedb.kept, ...(wger?.kept || [])];
  const problems = imported.map((c) => ({ row: c, problems: ruNameProblems(c.name_ru) })).filter((p) => p.problems.length);
  const open = {
    undecided: [...fedb.undecided, ...(wger?.undecided || [])],
    clashes: [...fedb.clashes, ...(wger?.clashes || [])],
    names: problems,
  };
  return { existing, fedbAll, fedb, wger, open, seedCodes: seedGroups(inp.seedSql) };
}

const toRow = (/** @type {any} */ c) => ({
  external_id: c.external_id, name: clip(c.name_ru, 120), name_en: clip(c.name_en, 160), muscle_groups: c.groups,
  equipment: c.equipment ? clip(c.equipment, 60) : null, description: c.description, source_url: c.source_url,
  license: c.license, license_url: c.license_url, attribution: c.attribution,
});

const countBy = (/** @type {any[]} */ xs, /** @type {(x: any) => string} */ f) => {
  /** @type {Record<string, number>} */ const o = {};
  for (const x of xs) o[f(x)] = (o[f(x)] || 0) + 1;
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
};

/** The counts report (plan: rows per source, duplicates, total, coverage, unmapped, sample). */
export function makeReport(/** @type {ReturnType<typeof build>} */ b, /** @type {any} */ inp) {
  const seedRows = b.existing.filter((c) => c.source === 'seed');
  const mkRows = b.existing.filter((c) => c.source === 'movekit');
  const seedNames = [...b.seedCodes.keys()];
  /** @type {Record<string, string[][]>} */
  const groupsBySource = {
    seed: seedNames.map((n) => b.seedCodes.get(n) || []),
    movekit: mkRows.map((c) => c.groups),
    [FEDB]: b.fedb.kept.map((c) => c.groups),
    [WGER]: (b.wger?.kept || []).map((c) => c.groups),
  };
  const all = Object.values(groupsBySource).flat();
  const coverage = MUSCLE_GROUPS.map(([code, name]) => {
    const per = Object.fromEntries(Object.entries(groupsBySource).map(([s, gs]) => [s, gs.filter((g) => g[0] === code).length]));
    return { code, name, main: all.filter((g) => g[0] === code).length, any: all.filter((g) => g.includes(code)).length, main_by_source: per };
  });
  const droppedInfo = (/** @type {any[]} */ d) => d.map((x) => ({ tier: x.tier, dropped: ref(x.row), name_en: x.row.name_en, winner: ref(x.winner), winner_name_en: x.winner.name_en }));
  const imported = [...b.fedb.kept, ...(b.wger?.kept || [])];
  const latin = imported.filter((c) => /[A-Za-z]/.test(c.name_ru));
  const sample = spotSample(imported, 0.1, 120);
  const sampleRefs = new Set(sample.map(ref));
  return {
    generated_by: 'scripts/exercise-import/build-migrations.mjs',
    inputs: {
      movekit: `${MK_DATASET}@${MK_REVISION}`,
      [FEDB]: `yuhonas/free-exercise-db@${inp.fedbCommit}`,
      [WGER]: inp.wger ? `wger snapshot ${inp.wger.fetched_at} (${inp.wger.api})` : 'NOT AVAILABLE: wger/snapshot.json missing (run wger/fetch-snapshot.mjs)',
    },
    sources: {
      seed: { read: 18, imported: seedRows.length, note: 'existing, unchanged' },
      movekit: { read: inp.movekit.length, imported: mkRows.length, note: 'existing, unchanged; 18 records are the seeded rows' },
      [FEDB]: {
        read: inp.fedb.length, filtered: 0, unmapped: 0,
        dropped_duplicates: b.fedb.dropped.length,
        dropped_by_tier: countBy(b.fedb.dropped, (d) => d.tier),
        dropped_by_winner_source: countBy(b.fedb.dropped, (d) => d.winner.source),
        imported: b.fedb.kept.length,
        imported_by_category: countBy(b.fedb.kept, (c) => c.category),
      },
      [WGER]: b.wger ? {
        read: b.wger.read,
        filtered: b.wger.filtered.length,
        filtered_by_reason: countBy(b.wger.filtered, (f) => f.reason),
        unmapped: b.wger.unmapped.length,
        dropped_duplicates: b.wger.dropped.length,
        dropped_by_tier: countBy(b.wger.dropped, (d) => d.tier),
        dropped_by_winner_source: countBy(b.wger.dropped, (d) => d.winner.source),
        imported: b.wger.kept.length,
        russian_names_from_wger: b.wger.kept.filter((c) => c.ru_from_wger).length,
      } : { status: 'pending: no snapshot' },
    },
    total_global: seedRows.length + mkRows.length + imported.length,
    coverage,
    russian_names: {
      imported: imported.length,
      with_latin_tokens: latin.map((c) => ({ ref: ref(c), name_en: c.name_en, name_ru: c.name_ru })),
      kept_in_english: imported.filter((c) => !/[А-Яа-яЁё]/.test(c.name_ru)).length,
    },
    spot_check: [...sample, ...latin.filter((c) => !sampleRefs.has(ref(c)))].map((c) => ({ ref: ref(c), name_en: c.name_en, name_ru: c.name_ru, groups: c.groups })),
    dropped: { [FEDB]: droppedInfo(b.fedb.dropped), [WGER]: droppedInfo(b.wger?.dropped || []) },
    wger_filtered: b.wger?.filtered || [],
    unmapped: { [FEDB]: [], [WGER]: b.wger?.unmapped || [] },
  };
}

export function renderReportMd(/** @type {ReturnType<typeof makeReport>} */ r) {
  const s = r.sources;
  const f = s[FEDB]; const w = s[WGER];
  const lines = [
    '# DBA-M05 exercise library: counts report',
    '',
    '_Generated by `scripts/exercise-import/build-migrations.mjs`. Do not edit by hand. Details: `report.json`._',
    '',
    '## Inputs',
    ...Object.entries(r.inputs).map(([k, v]) => `- **${k}**: ${v}`),
    '',
    '## Rows per source',
    '| Source | Read | Filtered | Unmapped | Duplicates dropped | Imported |',
    '|---|---:|---:|---:|---:|---:|',
    `| seed (existing) | 18 | – | – | – | ${s.seed.imported} |`,
    `| MoveKit (existing) | ${s.movekit.read} | – | – | 18 (= seed rows) | ${s.movekit.imported} |`,
    `| free-exercise-db | ${f.read} | ${f.filtered} | ${f.unmapped} | ${f.dropped_duplicates} | ${f.imported} |`,
    w.read !== undefined
      ? `| wger | ${w.read} | ${w.filtered} | ${w.unmapped} | ${w.dropped_duplicates} | ${w.imported} |`
      : '| wger | – | – | – | – | **pending: no snapshot** |',
    `| **Total global catalogue** | | | | | **${r.total_global}** |`,
    '',
    `free-exercise-db duplicates by tier: ${JSON.stringify(f.dropped_by_tier)}; by winning source: ${JSON.stringify(f.dropped_by_winner_source)}.`,
    `free-exercise-db imported by category: ${JSON.stringify(f.imported_by_category)}.`,
    ...(w.read !== undefined ? [
      `wger filtered by reason: ${JSON.stringify(w.filtered_by_reason)}.`,
      `wger duplicates by tier: ${JSON.stringify(w.dropped_by_tier)}; by winning source: ${JSON.stringify(w.dropped_by_winner_source)}.`,
      `wger Russian names taken from wger's own translations: ${w.russian_names_from_wger}.`,
    ] : ['wger: `wger/snapshot.json` is not in the repository yet (wger.de is not reachable from the build environment). Run `node scripts/exercise-import/wger/fetch-snapshot.mjs`, then this build; it then writes `20261216090200_wger_exercises.sql`.']),
    '',
    '## Coverage per muscle group',
    '| Group | Main group | Any group | seed | MoveKit | free-exercise-db | wger |',
    '|---|---:|---:|---:|---:|---:|---:|',
    ...r.coverage.map((c) => `| ${c.name} (\`${c.code}\`) | ${c.main} | ${c.any} | ${c.main_by_source.seed} | ${c.main_by_source.movekit} | ${c.main_by_source[FEDB]} | ${c.main_by_source[WGER]} |`),
    '',
    '«Main group» counts each exercise once (its first code); «Any group» counts it in each of its groups.',
    '',
    '## Exercises that could not be mapped to a group',
    `- free-exercise-db: ${r.unmapped[FEDB].length}`,
    `- wger: ${w.read !== undefined ? r.unmapped[WGER].length : 'pending'}${r.unmapped[WGER].length ? '' : ''}`,
    ...r.unmapped[WGER].map((u) => `  - wger ${u.id} «${u.name}» (category ${u.category || '—'})`),
    '',
    '## Russian names',
    `- Imported rows: ${r.russian_names.imported}; kept in English: ${r.russian_names.kept_in_english}.`,
    `- Names with Latin tokens (all listed in the sample below): ${r.russian_names.with_latin_tokens.length}.`,
    '',
    `## Spot-check sample for the owner (${r.spot_check.length} names)`,
    'A stable 10 % sample (at least 120 names) of the imported names, plus every name that contains Latin letters.',
    'Corrections go into `free-exercise-db/names-ru.txt` (or `wger/names-ru.txt`); then re-run the build.',
    '',
    '| # | Source id | English | Русское название | Groups |',
    '|---:|---|---|---|---|',
    ...r.spot_check.map((x, i) => `| ${i + 1} | ${x.ref} | ${x.name_en} | ${x.name_ru} | ${x.groups.join(', ')} |`),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

const fedbHeader = (/** @type {any} */ r, /** @type {string} */ commit) => `-- GENERATED by scripts/exercise-import/build-migrations.mjs - do not edit by hand.
-- DBA-M05 exercise library: free-exercise-db (https://github.com/yuhonas/free-exercise-db),
-- commit ${commit}, file dist/exercises.json.
-- Exercise data released into the public domain under The Unlicense (https://unlicense.org/).
-- Changes: names translated to Russian; muscles mapped to the DBA-M05 muscle groups;
-- description composed from the structured fields. The images field is not used
-- (its provenance is unclear upstream); instructions are not included.
--
-- ${r.sources[FEDB].read} exercises in the dataset; ${r.sources[FEDB].imported} imported as global catalogue rows;
-- ${r.sources[FEDB].dropped_duplicates} skipped as duplicates of the seed / MoveKit catalogue
-- (list: scripts/exercise-import/report.json).
--
-- Idempotent: upsert by (source, external_id); only rows with source = 'free-exercise-db'
-- are ever updated. Rows whose name already exists as another global exercise
-- are skipped, so existing and user data are never overwritten or deleted.
`;

const wgerHeader = (/** @type {any} */ r, /** @type {any} */ snap) => `-- GENERATED by scripts/exercise-import/build-migrations.mjs - do not edit by hand.
-- DBA-M05 exercise library: wger (https://wger.de), API snapshot of ${snap.fetched_at}
-- (scripts/exercise-import/wger/snapshot.json).
-- Licensed per entry: every row carries its own licence (CC BY-SA 3.0 / 4.0, CC BY 4.0
-- or CC0 1.0), licence URL and authors (license, license_url, attribution) and a link to
-- the wger entry (source_url). Changes: names translated to Russian (an adaptation,
-- distributed under the row's licence); muscles mapped to the DBA-M05 muscle groups;
-- description composed from the structured fields. No wger descriptions, images or
-- videos are included.
--
-- ${r.sources[WGER].read} exercises in the snapshot; ${r.sources[WGER].imported} imported as global catalogue rows;
-- ${r.sources[WGER].filtered} filtered (no English name, unusable name or licence),
-- ${r.sources[WGER].unmapped} without a muscle group, ${r.sources[WGER].dropped_duplicates} duplicates
-- (lists: scripts/exercise-import/report.json).
--
-- Idempotent: upsert by (source, external_id); only rows with source = 'wger' are ever
-- updated. Rows whose name already exists as another global exercise are skipped.
`;

/** Renders every output file of a build; returns { path: content }. */
export function renderOutputs(/** @type {ReturnType<typeof build>} */ b, /** @type {any} */ inp) {
  const r = makeReport(b, inp);
  /** @type {Record<string, string>} */
  const out = {
    [OUT_FEDB]: renderImportSql(FEDB, fedbHeader(r, inp.fedbCommit), b.fedb.kept.map(toRow)),
    'scripts/exercise-import/report.json': `${JSON.stringify(r, null, 1)}\n`,
    'scripts/exercise-import/report.md': renderReportMd(r),
  };
  if (b.wger) out[OUT_WGER] = renderImportSql(WGER, wgerHeader(r, inp.wger), b.wger.kept.map(toRow));
  return { files: out, report: r };
}

function openItems(/** @type {ReturnType<typeof build>} */ b) {
  return {
    undecided: b.open.undecided.map((u) => ({ row: ref(u.row), name_en: u.row.name_en, other: ref(u.other), other_en: u.other.name_en, other_ru: u.other.name_ru, groups: u.row.groups, equip: [u.row.equip, u.other.equip] })),
    clashes: b.open.clashes.map((c) => ({ row: ref(c.row), name_en: c.row.name_en, name_ru: c.row.name_ru, other: ref(c.other), other_en: c.other.name_en })),
    names: b.open.names.map((n) => ({ row: ref(n.row), name_en: n.row.name_en, name_ru: n.row.name_ru, problems: n.problems })),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (/** @type {string} */ k) => { const i = args.indexOf(k); return i < 0 ? undefined : args[i + 1]; };
  const inp = await loadInputs({ movekit: opt('--movekit'), fedb: opt('--fedb') });
  const b = build(inp);
  const items = openItems(b);
  const worklist = opt('--worklist');
  if (worklist) {
    mkdirSync(worklist, { recursive: true });
    writeFileSync(join(worklist, 'open-items.json'), `${JSON.stringify(items, null, 1)}\n`);
    console.log(`worklist: ${items.undecided.length} undecided fuzzy pairs, ${items.clashes.length} Russian-name clashes, ${items.names.length} name problems -> ${worklist}`);
  } else {
    const n = items.undecided.length + items.clashes.length + items.names.length;
    if (n) {
      console.error(JSON.stringify(items, null, 1).slice(0, 4000));
      throw new Error(`open items: ${items.undecided.length} undecided fuzzy pairs, ${items.clashes.length} Russian-name clashes, ${items.names.length} name problems (run with --worklist DIR)`);
    }
    const { files, report } = renderOutputs(b, inp);
    if (args.includes('--check')) {
      const stale = Object.entries(files).filter(([p, text]) => !existsSync(join(root, p)) || readFileSync(join(root, p), 'utf8') !== text).map(([p]) => p);
      if (stale.length) throw new Error(`generated files are out of date: ${stale.join(', ')}`);
      console.log(`--check: ${Object.keys(files).length} generated files are up to date`);
      process.exit(0);
    }
    for (const [p, text] of Object.entries(files)) writeFileSync(join(root, p), text);
    const s = report.sources;
    console.log(`free-exercise-db: read ${s[FEDB].read}, duplicates ${s[FEDB].dropped_duplicates}, imported ${s[FEDB].imported}`);
    console.log(b.wger ? `wger: read ${s[WGER].read}, filtered ${s[WGER].filtered}, unmapped ${s[WGER].unmapped}, duplicates ${s[WGER].dropped_duplicates}, imported ${s[WGER].imported}`
      : 'wger: no snapshot (wger/snapshot.json) - wger migration not written');
    console.log(`total global catalogue: ${report.total_global}`);
    for (const p of Object.keys(files)) console.log(`wrote ${p}`);
  }
}
