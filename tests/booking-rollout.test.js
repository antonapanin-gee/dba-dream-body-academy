import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preview } from '../js/supabase/booking-rollout.js';
const pairs=[
  {id:'a',trainer:'Первый',client:'<Иван>',allowed:true,bookings:2,test:false},
  {id:'b',trainer:'Второй',client:'Тест',allowed:false,bookings:0,test:true},
  {id:'c',trainer:'Третий',client:'Исключён',blocked:true,allowed:false,bookings:0,test:true}
];
test('M11: возврат показывает изменение состава, исключения и сохранение броней',()=>{
  const html=preview({pairs,stableMode:'test',stableLinks:['a','b','c']},{p_action:'restore'});
  assert.match(html,/доступных пар 1/);
  assert.match(html,/Второй → Тест/);
  assert.match(html,/Первый → &lt;Иван&gt;/);
  assert.match(html,/исключаемых пар · 2/);
  assert.doesNotMatch(html,/Исключён|<Иван>/);
});
test('M11: общий доступ не снимает блокировку, пустой возврат закрыт',()=>{
  assert.match(preview({pairs},{p_action:'apply',p_mode:'all',p_links:[]}),/доступных пар 2/);
  assert.match(preview({pairs,stableMode:'pilot',stableLinks:['c']},{p_action:'restore'}),/Выключено/);
});
