import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normName, timesWord, usesText, localUseCounts, rankFavourites, muscleGroups, filterFavourites,
  favPanelHtml, favResultsHtml, favBuildHtml, favPickerHtml,
} from '../js/supabase/favourites-view.js';
import { listFavoriteExercises, setFavoriteExercise, buildWorkoutFromExercises } from '../js/supabase/workouts.js';
import { createFakeSupabase } from './fake-supabase.js';

const FAVS = [
  { id: 'a', name: 'Жим лёжа', name_en: 'Bench Press', muscle_group: 'грудь, трицепс', use_count: 1 },
  { id: 'b', name: 'Приседания', name_en: 'Back Squat', muscle_group: 'квадрицепсы, ягодицы', use_count: 4 },
  { id: 'c', name: 'Мой <жим>', owner_id: 'u1', default_sets: 4, default_reps: 12, muscle_group: null, use_count: 0 },
  { id: 'd', name: 'Тяга штанги', name_en: 'Barbell Row', muscle_group: 'Спина', use_count: 1 },
];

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

test('muscle groups and filters (quick search by name, muscle group)', () => {
  assert.deepEqual(muscleGroups(FAVS), ['грудь', 'квадрицепсы', 'спина', 'трицепс', 'ягодицы']);
  assert.deepEqual(filterFavourites(FAVS, { query: 'жим леж' }).map((f) => f.id), ['a']);
  assert.deepEqual(filterFavourites(FAVS, { query: 'squat' }).map((f) => f.id), ['b']);
  assert.deepEqual(filterFavourites(FAVS, { query: 'жим' }).map((f) => f.id), ['a', 'c']);
  assert.deepEqual(filterFavourites(FAVS, { muscle: 'трицепс' }).map((f) => f.id), ['a']);
  assert.deepEqual(filterFavourites(FAVS, { muscle: 'спина' }).map((f) => f.id), ['d']);
  assert.deepEqual(filterFavourites(FAVS, { query: 'жим', muscle: 'спина' }), []);
  assert.equal(filterFavourites(FAVS, {}).length, 4);
});

test('panel: title, count, filters, sorted rows with use counts, ticks and build', () => {
  const items = rankFavourites(FAVS);
  const html = favPanelHtml({ items, picked: ['a'] });
  assert.match(html, /Избранные упражнения <span class="tag" id="dba-fav-count">4</);
  assert.doesNotMatch(html, /Черновик|черновик/);
  assert.match(html, /id="dba-fav-search"[^>]*placeholder="Быстрый поиск по названию"/);
  assert.match(html, /<option value="">Все группы мышц<\/option><option value="грудь">/);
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
  const html = favPickerHtml({ state: 'ready', items: rankFavourites(FAVS), muscle: 'грудь',
    inWorkout: (f) => (f.id === 'a' ? 2 : 0) });
  assert.match(html, /Избранные упражнения <span class="tag">4</);
  const ids = [...html.matchAll(/data-favpick="(\w)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['a']);
  assert.match(html, /class="dba-favpick-item is-added" data-favpick="a" title="Уже в тренировке \(упражнение 2\)"/);
  assert.match(html, /aria-label="Уже в тренировке \(упражнение 2\): Жим лёжа"/);
  assert.match(html, /id="dba-favpick-search"/);
  const searched = favPickerHtml({ state: 'ready', items: rankFavourites(FAVS), query: 'жим' });
  assert.deepEqual([...searched.matchAll(/data-favpick="(\w)"/g)].map((m) => m[1]), ['a', 'c']);
  assert.match(searched, /грудь, трицепс/);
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
