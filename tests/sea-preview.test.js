import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const src=readFileSync(new URL('../js/sea-preview.js',import.meta.url),'utf8');
test('M15: sea is the default on all entry points and respects both flags',()=>{
  for(const page of ['index','account','report']){
    const html=readFileSync(new URL('../'+page+'.html',import.meta.url),'utf8');
    assert.ok(html.indexOf('js/sea-preview.js?v=1.54.2')>html.indexOf('js/features.js?v=1.54.2'));
  }
  for(const seaPreview of [true,false]) for(const siteDesignV154 of [true,false]){
    const classes=new Set(),links=new Set();
    runInNewContext(src,{
      window:{DBA_FEATURES:{seaPreview,siteDesignV154}},
      document:{createElement:()=>({}),head:{append:link=>links.add(link.href)},
        documentElement:{classList:{add:c=>classes.add(c)}}}
    });
    assert.equal(classes.has('sea'),seaPreview&&siteDesignV154);
    assert.equal(links.has('./assets/sea-preview.css?v=1.54.2'),seaPreview&&siteDesignV154);
  }
});
