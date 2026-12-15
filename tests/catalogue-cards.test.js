import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esc, exerciseCard, foodCard } from '../js/supabase/catalogue-cards.js';

test('esc escapes HTML special characters', () => {
  assert.equal(esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(esc(null), '');
});

test('exerciseCard renders name, tags and description, escaped', () => {
  const html = exerciseCard({ id: 'e1', name: 'Присед <script>', muscle_group: 'Ноги', equipment: 'Штанга', description: 'Desc' });
  assert.match(html, /data-kind="exercise"/);
  assert.match(html, /data-id="e1"/);
  assert.match(html, /Присед &lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<span class="tag">Ноги<\/span><span class="tag">Штанга<\/span>/);
  assert.match(exerciseCard({ id: 'e5', name: 'X', muscle_group: 'грудь, кор' }), /<span class="tag">Грудь<\/span><span class="tag">Пресс<\/span>/, 'legacy text shown with the group names');
  assert.match(exerciseCard({ id: 'e6', name: 'Y', muscle_group: 'Квадрицепс, Ягодицы', muscle_groups: ['hamstrings', 'glutes'], equipment: 'штанга' }),
    /<span class="tag">Задняя поверхность бедра<\/span><span class="tag">Ягодицы<\/span><span class="tag">штанга<\/span>/, 'codes win over text');
  assert.match(html, /Desc/);
});

test('exerciseCard omits empty optional fields', () => {
  const html = exerciseCard({ id: 'e2', name: 'Планка', muscle_group: null, equipment: null, description: null });
  assert.doesNotMatch(html, /class="tag"/);
  assert.doesNotMatch(html, /class="mut"/);
});

test('foodCard renders KBJU per 100 g with comma decimals', () => {
  const html = foodCard({ id: 'f1', name: 'Овсянка', brand: null, calories_per_100g: 352, protein_per_100g: 12.3, fat_per_100g: 6.1, carbs_per_100g: 59.5 });
  assert.match(html, /data-kind="food"/);
  assert.match(html, /<b>352<\/b> ккал/);
  assert.match(html, /Б 12,3/);
  assert.match(html, /Ж 6,1/);
  assert.match(html, /У 59,5/);
  assert.match(html, /на 100 г/);
});

test('foodCard shows brand and a dash for non-numeric values', () => {
  const html = foodCard({ id: 'f2', name: 'X', brand: 'B&B', calories_per_100g: NaN, protein_per_100g: 1, fat_per_100g: 1, carbs_per_100g: 1 });
  assert.match(html, /B&amp;B/);
  assert.match(html, /<b>—<\/b>/);
});

test('exerciseCard shows the original English name and source when present', () => {
  const html = exerciseCard({ id: 'e3', name: 'Тяга Пендлея', name_en: 'Pendlay Row', source: 'movekit', muscle_group: 'спина', equipment: 'штанга' });
  assert.match(html, /data-source="movekit"/);
  assert.match(html, /<span class="mut" lang="en">Pendlay Row<\/span>/);
  assert.doesNotMatch(exerciseCard({ id: 'e4', name: 'Arc Trainer', name_en: 'Arc Trainer' }), /lang="en"/);
});

test('exerciseCard shows the ★ (favourites) button only when favable, with Russian label', async () => {
  const { favStarButton } = await import('../js/supabase/catalogue-cards.js');
  const ex = { id: 'e9', name: 'Тяга <Пендлея>' };
  assert.doesNotMatch(exerciseCard(ex), /dba-fav/);
  assert.doesNotMatch(exerciseCard(ex, /** @type {any} */ (3)), /dba-fav/); // Array.map index is not an option bag
  const star = exerciseCard(ex, { favable: true });
  assert.match(star, /class="dba-card dba-card--fav"/);
  assert.match(star, /<button type="button" class="dba-fav" data-fav-exercise="e9"/);
  assert.match(star, /aria-pressed="false" aria-label="Добавить в избранное: Тяга &lt;Пендлея&gt;" title="Добавить в избранное"/);
  const on = exerciseCard(ex, { favable: true, favorite: true });
  assert.match(on, /aria-pressed="true" aria-label="Убрать из избранного: Тяга &lt;Пендлея&gt;" title="Убрать из избранного"/);
  assert.equal(favStarButton(ex, true), on.match(/<button[^]*<\/button>/)?.[0]);
  assert.doesNotMatch(star, /dba-add|Добавить в тренировку/);
  assert.doesNotMatch(foodCard({ id: 'f', name: 'X', calories_per_100g: 1, protein_per_100g: 1, fat_per_100g: 1, carbs_per_100g: 1 }), /dba-fav/);
});
