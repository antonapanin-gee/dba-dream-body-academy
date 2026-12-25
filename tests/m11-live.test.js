import test from 'node:test';
import assert from 'node:assert/strict';
import { supervise, cleanup, closed } from '../scripts/lib/m11-supervisor.mjs';

const off = { enabled:false, waitlist:false, mode:'off', revision:0 };
const on = { enabled:true, waitlist:false, mode:'test', revision:1, exact:true };
const end = { ...off, revision:2 };
function fixture(states) {
  const events = [];
  let clock = 0;
  return { events, read:async()=>states.shift() ?? off, now:()=>clock,
    sleep:async ms=>{clock+=ms;}, log:line=>events.push(line),
    prepare:async()=>events.push('prepare'), exercise:async guard=>{await guard(); events.push('exercise');},
    stopped:async()=>events.push('stopped'), remove:async()=>events.push('remove') };
}

test('M11: only the expected pair, then stop and cleanup', async()=>{
  const f=fixture([off,off,on,on,on,end,end]);
  await supervise(f);
  assert.ok(f.events.includes('exercise'));
  assert.deepEqual(f.events.slice(-2),['stopped','remove']);
});
for (const bad of [{exact:false},{mode:'pilot'},{waitlist:true},{revision:3}]) {
  test('M11: refuse '+JSON.stringify(bad),async()=>{
    const f=fixture([off,{...on,...bad},end]);
    await assert.rejects(supervise(f));
    assert.ok(!f.events.includes('exercise'));
    assert.equal(f.events.at(-1),'remove');
  });
}
test('M11: timeout and interruption before or after activation',async()=>{
  for(const stage of ['wait','prepare','exercise','stop']){
    const f=fixture([off,on,on]);
    if(stage==='wait') f.read=async()=>off;
    if(stage==='stop') f.read=async()=>f.events.includes('prepare')?on:off;
    if(stage==='prepare'||stage==='exercise') f[stage]=async()=>{throw Error('private details');};
    await assert.rejects(supervise(f));
    assert.equal(f.events.at(-1),'remove');
    assert.ok(!JSON.stringify(f.events).includes('private details'));
  }
});
test('M11: cleanup is repeatable and scoped to this run',async()=>{
  const own={id:'a',email:'own',marker:'run'}, other={id:'b',email:'other',marker:'run'};
  let rows=[own,other,{id:'c',email:'own',marker:'different'}];
  const remove=async id=>{rows=rows.filter(x=>x.id!==id);};
  for(let i=0;i<2;i++) await cleanup(async()=>rows,remove,['own'],'run');
  assert.deepEqual(rows.map(x=>x.id),['b','c']);
  assert.equal(closed({...off,waitlist:true}),false);
  assert.equal(closed({...off,enabled:null}),false);
});

test('M11: changed pair before mutation prevents the next operation',async()=>{
  const f=fixture([off,on,{...on,exact:false}]);
  await assert.rejects(supervise(f));
  assert.ok(!f.events.includes('exercise'));
  assert.equal(f.events.at(-1),'remove');
});

test('M11: cleanup reports leftovers, even after a successful response',async()=>{
  const rows=[{id:'a',email:'own',marker:'run'}];
  await assert.rejects(cleanup(async()=>rows,async()=>{},['own'],'run'));
});

test('M11: unexpected identifiers cannot enter verification queries',async()=>{
  const {stateQuery,bookingQuery}=await import('../scripts/lib/m11-queries.mjs');
  assert.throws(()=>stateQuery('invalid'));
  assert.throws(()=>bookingQuery({session:'',packageId:''},null));
});

test('M11: owner gets a signal only after preparation and before the stop check', async()=>{
  const f=fixture([off,on,on,end,end]);
  f.signal=name=>f.events.push(name);
  await supervise(f);
  assert.deepEqual(f.events.filter(s=>/^[a-z]+$/.test(s)),
    ['prepare','ready','active','exercise','stop','closed','stopped','remove']);
});

test('M11: distinguish owner timeout from a failed browser action', async()=>{
  for (const code of ['start-timeout','stop-timeout','exercise-failed','unexpected-mode']) {
    const f=fixture([off,on,on,end]);
    f.signal=name=>f.events.push(name);
    if(code==='start-timeout') f.read=async()=>off;
    if(code==='stop-timeout') f.read=async()=>f.events.includes('prepare')?on:off;
    if(code==='exercise-failed') f.exercise=async()=>{throw Error('private');};
    if(code==='unexpected-mode') f.read=async()=>f.events.includes('prepare')?{...on,exact:false}:off;
    await assert.rejects(supervise(f));
    assert.ok(f.events.includes(code),code);
    assert.ok(!f.events.includes('stopped'));
    assert.equal(f.events.at(-1),'remove');
  }
});
