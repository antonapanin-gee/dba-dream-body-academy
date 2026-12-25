import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewWeight,versionPreviewHtml } from '../js/supabase/program-weeks.js';

test('M05: округление совпадает с numeric(6,2) на границе половины сотой',()=>{
  assert.equal(previewWeight(42.55,80),34.04);
  assert.equal(previewWeight(1.01,50),0.51);
  assert.equal(previewWeight(0,150),0);
});

test('M05: обзор показывает каждый день и один состав на пару шаблон и процент',()=>{
  const html=versionPreviewHtml({
    days:[100,80,100].map((percent,index)=>({day:'2099-01-0'+(index+1),percent,template:'a'})),
    workouts:{a:{title:'Присед <А>',exercises:[{name:'Приседания',sets:3,reps:8,
      equipment:'<Штанга>',rest_seconds:60,weight:50,duration_seconds:20,notes:'<script>'}]}}
  });
  assert.equal(html.match(/<details/g)?.length,2);
  assert.match(html,/40 кг/);
  assert.match(html,/50 кг/);
  assert.match(html,/отдых 60 с/);
  assert.match(html,/20 с/);
  assert.match(html,/&lt;Штанга&gt;/);
  assert.doesNotMatch(html,/<script>|<А>/);
});
