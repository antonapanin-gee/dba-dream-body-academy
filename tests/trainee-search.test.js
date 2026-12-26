import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

function createSearch(){
  const window=/** @type {any} */({});
  runInNewContext(readFileSync(new URL('../js/trainee-search.js',import.meta.url),'utf8'),{window});
  return window.fitoTraineeSearch;
}
test('M04: search tolerates case, whitespace, ё and word order',()=>{
  const {matches}=createSearch();
  assert.ok(matches('Семёнов Михаил','  МИХ   семен '));
  assert.ok(matches('Клиент','  '));
  assert.ok(!matches('Клиент','.*'));
  assert.ok(!matches('Клиент','нет'));
});
test('M04: stable labels for namesakes across 100 rows without exposing email or IDs',()=>{
  const list=Array.from({length:100},(_,i)=>({id:'link-'+i,client:{id:'client-'+i,full_name:i%2?'Алёна':'  Алена ',email:'hidden'}}));
  const {labels,matches}=createSearch();
  const before=labels(list), after=labels([...list].reverse());
  assert.equal(before.size,100);
  assert.equal(new Set(before.values()).size,100);
  for(const [id,label] of before){
    assert.equal(after.get(id),label);
    assert.match(label,/^Тёзка · [0-9]{6}$/);
    assert.ok(matches('Алёна '+label,label.slice(-6)));
  }
  assert.equal(labels(list.slice(0,1)).size,0);
});

test('M04: identical numeric suffixes get distinct labels, including unnamed profiles',()=>{
  const {labels}=createSearch();
  // Aa и BB дают одинаковое значение при множителе 31.
  const links=[{id:'Aa',client_id:'first'},{id:'BB',client_id:'second'}];
  const result=labels(links);
  assert.equal(result.size,2);
  assert.notEqual(result.get('first'),result.get('second'));
  assert.equal(labels(links.reverse()).get('first'),result.get('first'));
});
