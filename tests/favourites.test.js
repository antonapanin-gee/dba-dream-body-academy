import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normName, timesWord, usesText, localUseCounts, rankFavourites, filterFavourites, muscleOptionsHtml, noGroupHintHtml,
  favPanelHtml, favResultsHtml, favBuildHtml, favPickerHtml, favPickerResultsHtml, favFindLinkHtml,
} from '../js/supabase/favourites-view.js';
import { listFavoriteExercises, setFavoriteExercise, buildWorkoutFromExercises } from '../js/supabase/workouts.js';
import { createFakeSupabase } from './fake-supabase.js';

// a, b: rows from the server after the muscle-group migration (codes + text);
// d: a row from before it (text only), mapped on the client; c: own, no group.
const FAVS = [
  { id: 'a', name: 'Жим лёжа', name_en: 'Bench Press', muscle_group: 'Грудь, Трицепс', muscle_groups: ['chest', 'triceps'], use_count: 1 },
  { id: 'b', name: 'Приседания', name_en: 'Back Squat', muscle_group: 'Квадрицепс, Ягодицы', muscle_groups: ['quads', 'glutes'], use_count: 4 },
  { id: 'c', name: 'Мой <жим>', owner_id: 'u1', default_sets: 4, default_reps: 12, muscle_group: null, muscle_groups: [], use_count: 0 },
  { id: 'd', name: 'Тяга штанги', name_en: 'Barbell Row', muscle_group: 'Спина', use_count: 1 },
];
const GROUPS = ['Шея', 'Трапеции', 'Плечи', 'Грудь', 'Спина', 'Поясница', 'Бицепс', 'Трицепс', 'Предплечья', 'Пресс',
  'Ягодицы', 'Квадрицепс', 'Задняя поверхность бедра', 'Приводящие', 'Икры'];
/** Labels of the options of the first <select> in html. @param {string} html */
const options = (html) => [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]);

test('Russian words and name normalisation', () => {
  assert.equal(normName('  Жим   ЛЁЖА '), 'жим лежа');
  assert.deepEqual([1, 2, 5, 12, 22].map(timesWord), ['раз', 'раза', 'раз', 'раз', 'раза']);
  assert.equal(usesText(0), 'Ещё не использовалось');
  assert.equal(usesText(3), 'Использовано 3 раза');
});

test('local use counts: by catalogue id, else by name', () => {
  const local = localUseCounts([
    { exercises: [{ name: 'Жим лёжа', exerciseId: 'a' }, { name: 'Тяга штанги' }, ['Тяга  штанги', '3×10']] },
    { exercises: [{ name: 'жим лежа', exerciseId: 'a' }, { name: '' }] },
  ]);
  assert.deepEqual(local, { byId: { a: 2 }, byName: { 'тяга штанги': 2 } });
  assert.deepEqual(localUseCounts(null), { byId: {}, byName: {} });
});

test('rankFavourites: most used first (server + constructor), ties by name', () => {
  assert.deepEqual(rankFavourites(FAVS).map((f) => [f.id, f.uses]), [['b', 4], ['a', 1], ['d', 1], ['c', 0]]);
  const local = localUseCounts([{ exercises: [{ name: 'Тяга штанги' }, { name: 'Тяга штанги' }, { name: 'Тяга штанги' }, { name: 'Тяга штанги' }] }]);
  assert.deepEqual(rankFavourites(FAVS, local).map((f) => [f.id, f.uses]), [['d', 5], ['b', 4], ['a', 1], ['c', 0]]);
});

test('filters: quick search by name and muscle group code', () => {
  assert.deepEqual(filterFavourites(FAVS, { query: 'жим леж' }).map((f) => f.id), ['a']);
  assert.deepEqual(filterFavourites(FAVS, { query: 'squat' }).map((f) => f.id), ['b']);
  assert.deepEqual(filterFavourites(FAVS, { query: 'жим' }).map((f) => f.id), ['a', 'c']);
  assert.deepEqual(filterFavourites(FAVS, { muscle: 'triceps' }).map((f) => f.id), ['a']);
  assert.deepEqual(filterFavourites(FAVS, { muscle: 'chest' }).map((f) => f.id), ['a'], 'a two-group exercise is in each group');
  assert.deepEqual(filterFavourites(FAVS, { muscle: 'back' }).map((f) => f.id), ['d'], 'legacy text row mapped on the client');
  assert.deepEqual(filterFavourites(FAVS, { muscle: '_none' }).map((f) => f.id), ['c'], '«Без группы»');
  assert.deepEqual(filterFavourites(FAVS, { muscle: 'neck' }), []);
  assert.deepEqual(filterFavourites(FAVS, { query: 'жим', muscle: 'back' }), []);
  assert.equal(filterFavourites(FAVS, {}).length, 4);
});

test('muscle select: always all 15 groups in body order, with counts; «Без группы» only when needed', () => {
  const opts = options(muscleOptionsHtml({ emptyLabel: 'Выберите группу мышц', items: FAVS }));
  assert.deepEqual(opts[0], ['', 'Выберите группу мышц']);
  assert.deepEqual(opts.slice(1, 16).map(([, l]) => l.replace(/ · \d+$/, '')), GROUPS);
  assert.equal(opts.length, 17);
  assert.deepEqual(Object.fromEntries(opts.slice(1).map(([v, l]) => [v, l])), {
    neck: 'Шея · 0', traps: 'Трапеции · 0', shoulders: 'Плечи · 0', chest: 'Грудь · 1', back: 'Спина · 1', lower_back: 'Поясница · 0',
    biceps: 'Бицепс · 0', triceps: 'Трицепс · 1', forearms: 'Предплечья · 0', abs: 'Пресс · 0', glutes: 'Ягодицы · 1',
    quads: 'Квадрицепс · 1', hamstrings: 'Задняя поверхность бедра · 0', adductors: 'Приводящие · 0', calves: 'Икры · 0',
    _none: 'Без группы · 1',
  });
  const grouped = options(muscleOptionsHtml({ emptyLabel: 'x', items: FAVS.filter((f) => f.id !== 'c') }));
  assert.equal(grouped.length, 16, 'no «Без группы» when every favourite has a group');
  assert.equal(options(muscleOptionsHtml({ emptyLabel: 'x', items: [] })).length, 16, '15 groups even with no favourites');
  const plain = options(muscleOptionsHtml({ emptyLabel: 'Все группы мышц', muscle: 'calves', noGroup: true }));
  assert.deepEqual(plain.slice(1, 16).map(([, l]) => l), GROUPS, 'no counts without items (catalogue)');
  assert.deepEqual(plain[16], ['_none', 'Без группы']);
  assert.match(muscleOptionsHtml({ emptyLabel: 'x', muscle: 'calves' }), /<option value="calves" selected>Икры</);
  assert.match(muscleOptionsHtml({ emptyLabel: 'x', muscle: '_none' }), /<option value="_none" selected>Без группы</);
});

test('hint about own favourites without a muscle group', () => {
  assert.equal(noGroupHintHtml(FAVS.filter((f) => f.id !== 'c')), '');
  assert.match(noGroupHintHtml(FAVS), /1 своё упражнение без группы мышц — <a href="#\/catalogue\?muscle=_none">укажите группу<\/a>, чтобы оно появлялось/);
  const two = [...FAVS, { id: 'e', name: 'Моё 2', owner_id: 'u1', muscle_group: 'ноги' }];
  assert.match(noGroupHintHtml(two), /2 своих упражнения без группы мышц.*чтобы они появлялись/);
});

test('panel: title, count, filters, sorted rows with use counts, ticks and build', () => {
  const items = rankFavourites(FAVS);
  const html = favPanelHtml({ items, picked: ['a'] });
  assert.match(html, /Избранные упражнения <span class="tag" id="dba-fav-count">4</);
  assert.doesNotMatch(html, /Черновик|черновик/);
  assert.match(html, /id="dba-fav-search"[^>]*placeholder="Быстрый поиск по названию"/);
  assert.match(html, /<option value="">Все группы мышц<\/option><option value="neck">Шея · 0<\/option>/);
  assert.match(html, /<option value="_none">Без группы · 1<\/option>/);
  assert.match(html, /data-fav-nogroup="1"/);
  assert.match(html, /<span>Грудь, Трицепс<\/span>/, 'row shows the group names');
  const names = [...html.matchAll(/class="dba-draft-name">([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(names, ['Приседания', 'Жим лёжа', 'Тяга штанги', 'Мой &lt;жим&gt;']);
  assert.match(html, /Использовано 4 раза/);
  assert.match(html, /Ещё не использовалось/);
  assert.match(html, /<li data-exercise-id="a" class="is-picked"><label class="dba-fav-pick"><input type="checkbox" data-fav-pick="a" checked/);
  assert.equal((html.match(/class="dba-fav dba-fav--row"[^>]*aria-pressed="true"/g) || []).length, 4, 'each row has a ★ to remove it');
  assert.match(html, /id="dba-build-btn">Собрать тренировку \(1 упражнение\)/);
  assert.match(html, /моё/);
  assert.match(favPanelHtml({ items: [] }), /Пока пусто\. Отмечайте упражнения звёздочкой ★/);
  assert.doesNotMatch(favPanelHtml({ items: [] }), /dba-fav-search|dba-build-btn/);
  assert.match(favResultsHtml({ items, shown: [], picked: [] }), /Ничего не найдено в избранном/);
});

test('build part: disabled with hint until ticked; form keeps the title', () => {
  assert.match(favBuildHtml({ picked: [] }), /id="dba-build-btn" disabled/);
  assert.match(favBuildHtml({ picked: [] }), /Отметьте упражнения галочкой/);
  const form = favBuildHtml({ picked: ['a', 'b'], building: true, title: 'Ноги "А"' });
  assert.match(form, /id="dba-build-title"[^>]*value="Ноги &quot;А&quot;"/);
  assert.match(form, /Сохранить тренировку \(2 упражнения\)/);
  assert.match(form, /Избранное не меняется/);
});

test('constructor picker: states, sorted buttons, already-added mark', () => {
  assert.match(favPickerHtml({ state: 'signin' }), /Войдите аккаунтом тренера/);
  assert.match(favPickerHtml({ state: 'unavailable' }), /после обновления сервера/);
  assert.match(favPickerHtml({ state: 'error', error: '<x>' }), /&lt;x&gt;/);
  const defaultHtml = favPickerHtml({ state: 'ready', items: rankFavourites(FAVS) });
  assert.match(defaultHtml, /<option value="">Выберите группу мышц<\/option>/);
  assert.match(defaultHtml, /Выберите группу мышц, чтобы увидеть избранные упражнения/);
  assert.doesNotMatch(defaultHtml, /data-favpick=/);
  assert.equal(options(defaultHtml).length, 17, 'picker select: all 15 groups + «Без группы»');
  const html = favPickerHtml({ state: 'ready', items: rankFavourites(FAVS), muscle: 'chest',
    inWorkout: (f) => (f.id === 'a' ? 2 : 0) });
  assert.match(html, /Избранные упражнения <span class="tag">4</);
  const ids = [...html.matchAll(/data-favpick="(\w)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['a']);
  assert.match(html, /class="dba-favpick-item is-added" data-favpick="a" title="Уже в тренировке \(упражнение 2\)"/);
  assert.match(html, /aria-label="Уже в тренировке \(упражнение 2\): Жим лёжа"/);
  assert.match(html, /id="dba-favpick-search"/);
  const searched = favPickerHtml({ state: 'ready', items: rankFavourites(FAVS), query: 'жим' });
  assert.deepEqual([...searched.matchAll(/data-favpick="(\w)"/g)].map((m) => m[1]), ['a', 'c']);
  assert.match(searched, /Грудь, Трицепс/);
  const empty = favPickerHtml({ state: 'ready', items: rankFavourites(FAVS), muscle: 'neck' });
  assert.match(empty, /data-fav-state="group-empty">В этой группе пока нет избранных упражнений\./);
  assert.match(empty, /<a href="#\/catalogue\?muscle=neck" target="_blank" rel="noopener" data-fav-find>Найти в каталоге: Шея<\/a>/);
  // Owner decision 2026-12-17: the link is under the rows for EVERY selected group, favourites or not.
  const withFavs = favPickerHtml({ state: 'ready', items: rankFavourites(FAVS), muscle: 'quads' });
  assert.match(withFavs, /data-favpick="b"/, 'the group has favourites');
  assert.match(withFavs, /<div id="dba-favpick-find"><p class="dba-favpick-find"><a href="#\/catalogue\?muscle=quads" target="_blank" rel="noopener" data-fav-find>Найти в каталоге: Квадрицепс<\/a>/);
  assert.ok(withFavs.indexOf('data-favpick="b"') < withFavs.indexOf('data-fav-find'), 'the link is under the cards');
  assert.ok(empty.indexOf('group-empty') < empty.indexOf('data-fav-find'), 'the link is under the empty state');
  assert.equal((empty.match(/data-fav-find/g) || []).length, 1, 'one link, not two');
  assert.doesNotMatch(defaultHtml, /data-fav-find/, 'no group selected: no link');
  assert.doesNotMatch(favPickerHtml({ state: 'ready', items: rankFavourites(FAVS), muscle: '_none' }), /data-fav-find/, '«Без группы»: no catalogue group');
  assert.match(favPickerHtml({ state: 'ready', items: [], muscle: 'abs' }), /Найти в каталоге: Пресс/, 'no favourites at all: still offered');
  assert.match(favPickerHtml({ state: 'ready', items: rankFavourites(FAVS), muscle: '_none' }), /data-favpick="c"/);
  assert.match(favPickerResultsHtml({ items: FAVS, shown: [], inWorkout: () => 0, muscle: '_none' }), /Все избранные упражнения разнесены по группам/);
  assert.match(favPickerHtml({ state: 'ready', items: [] }), /data-fav-state="empty"/);
  assert.match(favPickerHtml({ state: 'ready', items: FAVS, query: 'zzz' }), /Ничего не найдено в избранном/);
});

test('favourites API calls the RPCs', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:list_favorite_exercises': { data: FAVS, error: null } } });
  assert.equal((await listFavoriteExercises(sb)).length, 4);
  await setFavoriteExercise(sb, 'a', true);
  await setFavoriteExercise(sb, 'a', false);
  await buildWorkoutFromExercises(sb, 'Ноги', ['b', 'a']);
  await assert.rejects(buildWorkoutFromExercises(sb, 'Пусто', []), /Отметьте/);
  assert.deepEqual(sb.calls.map((c) => [c.fn, c.args]), [
    ['list_favorite_exercises', undefined],
    ['set_favorite_exercise', { p_exercise_id: 'a', p_favorite: true }],
    ['set_favorite_exercise', { p_exercise_id: 'a', p_favorite: false }],
    ['build_workout_from_exercises', { p_title: 'Ноги', p_exercise_ids: ['b', 'a'] }],
  ]);
});

test('favFindLinkHtml: «Найти в каталоге: <группа>» for every catalogue group, nothing otherwise', () => {
  for (const [code, name] of [['abs', 'Пресс'], ['quads', 'Квадрицепс'], ['hamstrings', 'Задняя поверхность бедра']]) {
    assert.match(favFindLinkHtml(code), new RegExp(`href="#/catalogue\\?muscle=${code}" target="_blank" rel="noopener" data-fav-find>Найти в каталоге: ${name}</a>`));
  }
  for (const none of ['', '_none', 'bogus', '"><x>']) assert.equal(favFindLinkHtml(none), '', JSON.stringify(none));
});
