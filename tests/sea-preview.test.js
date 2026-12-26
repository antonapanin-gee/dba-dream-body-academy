import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const src=readFileSync(new URL('../js/sea-preview.js',import.meta.url),'utf8');
test('M15: preview stays in the tab and can be removed without leaving the workout',()=>{
  const storage=new Map();
  function load(query='',flag=true){
    const classes=new Set(), route='https://fito.invalid/?lang=ru'+query+'#/client/sessions/one';
    const state={route,off:/** @type {any} */(null)};
    const element=()=>({remove(){}});
    runInNewContext(src,{
      window:{DBA_FEATURES:{seaPreview:flag,siteDesignV154:true}}, URL,
      location:{href:route},history:{replaceState:(_state,_title,url)=>state.route=url.href},
      sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
      document:{createElement:element,head:{append(){}},body:{append:b=>state.off=b},
        documentElement:{classList:{add:c=>classes.add(c),remove:c=>classes.delete(c)}},
        addEventListener:(_name,fn)=>fn()}
    });
    return {classes,state};
  }
  assert.equal(load().state.off,null);
  assert.equal(load('&ui=sea',false).state.off,null);
  assert.ok(load('&ui=sea').classes.has('sea'));
  const next=load();
  assert.ok(next.classes.has('sea'));
  const entry=load('&ui=sea');
  entry.state.off.onclick();
  assert.equal(entry.state.route,'https://fito.invalid/?lang=ru#/client/sessions/one');
  assert.equal(entry.classes.size,0);
  assert.equal(load().state.off,null);
});
