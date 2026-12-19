import test from 'node:test';
import assert from 'node:assert/strict';
import { centeredWeeks, weeksStripHtml } from '../js/supabase/progress-weeks-view.js';

const week = (i, extra = {}) => ({ week_start: `2026-12-${String(1 + i).padStart(2, '0')}`, scheduled: 0, completed: 0, tonnage_kg: 0, is_current: i === 5, is_future: i > 5, ...extra });
const eleven = Array.from({ length: 11 }, (_, i) => week(i));
const day = (d) => `D${d}`;

test('centeredWeeks keeps 5 weeks on each side of the current one', () => {
  assert.equal(centeredWeeks(eleven).length, 11);
  const old12 = Array.from({ length: 12 }, (_, i) => ({ week_start: String(i), is_current: i === 11 }));
  assert.deepEqual(centeredWeeks(old12).map((w) => w.week_start), ['6', '7', '8', '9', '10', '11']);
  assert.equal(centeredWeeks([]).length, 0);
});

test('weeksStripHtml: current week in the middle of both rows, plan in future weeks, bars aligned', () => {
  const weeks = eleven.map((w, i) => ({ ...w, ...(i === 3 ? { scheduled: 2, completed: 1, tonnage_kg: 500 } : {}),
    ...(i === 5 ? { scheduled: 1, completed: 1, tonnage_kg: 1000 } : {}), ...(i === 7 ? { scheduled: 3 } : {}) }));
  const html = weeksStripHtml(weeks, { dayLabel: day });
  const cells = [...html.matchAll(/class="wk-cell wk-(\w+)"/g)].map((m) => m[1]);
  assert.equal(cells.length, 11);
  assert.equal(cells.indexOf('current'), 5);
  assert.equal(cells.filter((k) => k === 'future').length, 5);
  const bars = [...html.matchAll(/class="wk-bar wk-(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(bars, cells, 'one bar under every week, same order');
  assert.equal((html.match(/grid-template-columns:repeat\(11,minmax\(58px,1fr\)\)/g) || []).length, 2, 'the same grid for both rows');
  assert.match(html, /эта неделя<\/div><b>1\/1<\/b>/);
  assert.match(html, /<b>план 3<\/b>/);
  assert.match(html, /<b>1\/2<\/b>/);
  assert.match(html, /height:100%/);
  assert.match(html, /height:50%/);
  assert.equal((html.match(/data-wk-current/g) || []).length, 2);
  assert.equal((html.match(/data-wk-scroll/g) || []).length, 2);
  assert.equal(weeksStripHtml([], { dayLabel: day }), '');
});
