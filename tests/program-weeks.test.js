import { test } from 'node:test';
import assert from 'node:assert/strict';
import {copyLastWeek,programCalendar} from '../js/supabase/program-weeks.js';
test('M05: copy only the last calendar week across New Year',()=>{
 const days=['2026-12-27','2026-12-30','2026-12-28'].map(day=>({day,percent:100}));
 const copy=copyLastWeek(days);
 assert.deepEqual(copy.map(d=>d.day),['2027-01-06','2027-01-04']);
 copy[0].percent=80;
 assert.equal(days[1].percent,100);
 const html=programCalendar(days,()=>'<x>');
 assert.equal(html.match(/Неделя с/g)?.length,2);
 assert.doesNotMatch(html,/<x>/);
});
