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
  assert.match(exerciseCard({ id: "e5", name: "X", muscle_group: "грудь, кор" }), /<span class="tag">грудь<\/span><span class="tag">кор<\/span>/);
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

test('exerciseCard shows the «+» button only when addable, with Russian label', async () => {
  const { addButton } = await import('../js/supabase/catalogue-cards.js');
  const ex = { id: 'e9', name: 'Тяга <Пендлея>' };
  assert.doesNotMatch(exerciseCard(ex), /dba-add/);
  assert.doesNotMatch(exerciseCard(ex, /** @type {any} */ (3)), /dba-add/); // Array.map index is not an option bag
  const plus = exerciseCard(ex, { addable: true });
  assert.match(plus, /class="dba-card dba-card--add"/);
  assert.match(plus, /<button type="button" class="dba-add" data-add-exercise="e9"/);
  assert.match(plus, /aria-pressed="false" aria-label="Добавить в тренировку: Тяга &lt;Пендлея&gt;" title="Добавить в тренировку"/);
  assert.match(plus, /<path d="M12 5v14M5 12h14"\/>/);
  const added = addButton(ex, true);
  assert.match(added, /aria-pressed="true" aria-label="Добавлено в тренировку: Тяга &lt;Пендлея&gt;"/);
  assert.match(added, /<path d="M5 12.5l4.5 4.5L19 7.5"\/>/);
  assert.doesNotMatch(foodCard({ id: 'f', name: 'X', calories_per_100g: 1, protein_per_100g: 1, fat_per_100g: 1, carbs_per_100g: 1 }), /dba-add/);
});
