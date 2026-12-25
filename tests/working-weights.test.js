import test from 'node:test';
import assert from 'node:assert/strict';
import { formatKg, setsWeight, planDelta, performedExercises, workingWeightsHtml } from '../js/supabase/working-weights-view.js';

const day = (d) => `D(${d})`;
const chart = (v) => `<svg data-points="${v.join(',')}"></svg>`;

test('formatKg / setsWeight use the Russian comma and drop trailing zeros', () => {
  assert.equal(formatKg(32.5), '32,5');
  assert.equal(formatKg('40.00'), '40');
  assert.equal(formatKg(null), '');
  assert.equal(setsWeight({ sets: 4, weight_kg: 32.5 }), '4×32,5');
  assert.equal(setsWeight({ sets: 3, weight_kg: null }), '3 подх.');
  assert.equal(setsWeight({ sets: 0, weight_kg: 50 }), '50 кг');
  assert.equal(setsWeight({}), '');
});

test('planDelta: weight decides, then sets; no plan → nothing', () => {
  assert.deepEqual(planDelta({ sets: 4, weight_kg: 30 }, { sets: 4, weight_kg: 32.5 }), { text: 'план 4×30 · факт 4×32,5 ↑', dir: 'up' });
  assert.equal(planDelta({ sets: 4, weight_kg: 30 }, { sets: 4, weight_kg: 27.5 }).dir, 'down');
  assert.equal(planDelta({ sets: 4, weight_kg: 30 }, { sets: 3, weight_kg: 30 }).dir, 'down');
  assert.equal(planDelta({ sets: 4, weight_kg: 30 }, { sets: 4, weight_kg: 30 }).text, 'план 4×30 · факт 4×30 =');
  assert.deepEqual(planDelta(null, { sets: 4, weight_kg: 30 }), { text: '', dir: null });
});

test('performedExercises: only executed ones, freshest first; old payloads (points only) still work', () => {
  const list = performedExercises([
    { exercise_id: 'a', name: 'Присед', last_on: '2026-12-10', last: { on: '2026-12-10', sets: 3, weight_kg: 60 } },
    { exercise_id: 'b', name: 'Жим', last_on: '2026-12-18', last: { on: '2026-12-18', sets: 4, weight_kg: 32.5 } },
    { exercise_id: 'c', name: 'Никогда', points: [] },
    { exercise_id: 'd', name: 'Старый формат', points: [{ on: '2026-12-01', max_weight_kg: 20 }, { on: '2026-12-12', max_weight_kg: 25 }] },
  ]);
  assert.deepEqual(list.map((e) => e.exercise_id), ['b', 'd', 'a']);
  assert.equal(list[1].last.weight_kg, 25);
  assert.deepEqual(list[1].history.map((h) => h.weight_kg), [25, 20]);
});

test('workingWeightsHtml: a block per exercise, no dropdown; the chart only in the opened block', () => {
  const exercises = [
    { exercise_id: 'b', name: 'Жим <лёжа>', last_on: '2026-12-18', last: { on: '2026-12-18', sets: 4, weight_kg: 32.5 },
      plan: { sets: 4, weight_kg: 30 }, history: [{ on: '2026-12-18', weight_kg: 32.5 }, { on: '2026-12-11', weight_kg: 30 }, { on: '2026-12-04', weight_kg: 30 }],
      points: [{ on: '2026-12-04', max_weight_kg: 30 }, { on: '2026-12-11', max_weight_kg: 30 }, { on: '2026-12-18', max_weight_kg: 32.5 }] },
    { exercise_id: 'a', name: 'Подтягивания', last_on: '2026-12-10', last: { on: '2026-12-10', sets: 3, weight_kg: null }, plan: null, history: [], points: [] },
  ];
  const closed = workingWeightsHtml(exercises, { onToggle: 'tg', dayLabel: day, chartHtml: chart });
  assert.doesNotMatch(closed, /<select/);
  assert.match(closed, /Жим &lt;лёжа&gt;/);
  assert.match(closed, /4×32,5 кг<\/b> <span class="mut">· D\(2026-12-18\)/);
  assert.match(closed, /план 4×30 · факт 4×32,5 ↑/);
  assert.match(closed, /D\(2026-12-18\) · 32,5 &nbsp;\|&nbsp; D\(2026-12-11\) · 30 &nbsp;\|&nbsp; D\(2026-12-04\) · 30/);
  assert.match(closed, /без плана тренера/);
  assert.match(closed, /3 подх\./);
  assert.doesNotMatch(closed, /data-ww-chart/);
  assert.ok(closed.indexOf('data-ww="b"') < closed.indexOf('data-ww="a"'), 'freshest first');
  const open = workingWeightsHtml(exercises, { openId: 'b', onToggle: 'tg', dayLabel: day, chartHtml: chart });
  assert.match(open, /data-ww-chart="b"><svg data-points="30,30,32.5">/);
  assert.match(open, /aria-expanded="true" onclick="tg\('b'\)"/);
  assert.equal(workingWeightsHtml([], { onToggle: 'tg', dayLabel: day, chartHtml: chart }), '');
});
test('M08: dated history excludes missing weights and keeps chart chronological',()=>{
 const ex={exercise_id:'a',last:{sets:1},points:[{on:'1',max_weight_kg:15},{on:'2',max_weight_kg:null},{on:'3',max_weight_kg:17.5}]};
 const options={openId:'a',onToggle:'show',dayLabel:day,chartHtml:chart};
 const html=workingWeightsHtml([ex],{...options,dated:true});
 assert.match(html,/15,17.5/);
 assert.match(html,/D\(3\).*17,5 кг.*D\(1\)/);
 assert.doesNotMatch(html,/D\(2\)/);
 assert.doesNotMatch(workingWeightsHtml([ex],options),/data-ww-dates/);
});
