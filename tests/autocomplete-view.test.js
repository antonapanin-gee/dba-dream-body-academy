import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlight, suggestionRow, dropdownHtml, AC_LIMIT } from '../js/supabase/autocomplete-view.js';

const ex = { id: 'e1', name: 'Присед со штангой', name_en: 'Barbell Squat', muscle_group: 'квадрицепсы', equipment: 'штанга' };

test('highlight escapes and marks case-insensitive matches', () => {
  assert.equal(highlight('Присед <b>', 'присед'), '<mark>Присед</mark> &lt;b&gt;');
  assert.equal(highlight('a&b', ''), 'a&amp;b');
  assert.equal(highlight('тяга тяга', 'ТЯГА'), '<mark>тяга</mark> <mark>тяга</mark>');
  assert.equal(highlight('x', '<'), 'x');
});

test('row has option role, «+» badge and meta line', () => {
  const html = suggestionRow(ex, 2, 'L', 'присед', 0);
  assert.match(html, /role="option" id="L-opt-2"/);
  assert.match(html, /data-id="e1"/);
  assert.match(html, /class="dba-ac-badge" aria-hidden="true">\+</);
  assert.match(html, /Barbell Squat · квадрицепсы · штанга/);
  assert.doesNotMatch(html, /is-added/);
});

test('row already in the workout shows a check and its number', () => {
  const html = suggestionRow(ex, 0, 'L', '', 3);
  assert.match(html, /is-added/);
  assert.match(html, /✓/);
  assert.match(html, /упражнение 3/);
});

test('row escapes hostile values', () => {
  const html = suggestionRow({ id: '"x', name: '<img src=x>' }, 0, 'L', '', 0);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /data-id="&quot;x"/);
});

test('dropdown states', () => {
  assert.match(dropdownHtml({ state: 'signin', listId: 'L' }), /после входа.*data-ac-signin/s);
  assert.match(dropdownHtml({ state: 'loading', listId: 'L' }), /Поиск…/);
  assert.match(dropdownHtml({ state: 'empty', query: 'zz<', listId: 'L' }), /Ничего не найдено по «zz&lt;»/);
  assert.match(dropdownHtml({ state: 'error', error: 'boom', listId: 'L' }), /boom/);
  const rows = Array.from({ length: AC_LIMIT }, (_, i) => ({ ...ex, id: 'e' + i }));
  const html = dropdownHtml({ state: 'results', rows, total: 30, query: 'присед', listId: 'L', inWorkout: (r) => (r.id === 'e1' ? 2 : 0) });
  assert.equal((html.match(/role="option"/g) || []).length, AC_LIMIT);
  assert.match(html, /Ещё 22 — уточните запрос/);
  assert.equal((html.match(/is-added/g) || []).length, 1);
  assert.doesNotMatch(dropdownHtml({ state: 'results', rows: [ex], total: 1, listId: 'L' }), /Ещё/);
});
