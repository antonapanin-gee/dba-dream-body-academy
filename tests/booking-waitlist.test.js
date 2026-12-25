import assert from 'node:assert/strict';
import { waitlistHtml } from '../js/supabase/self-booking.js';
const occupied = { id:'slot', start:'2099-05-20T14:00Z', end:'2099-05-20T15:00Z',
  cutoff:'2099-05-20T12:00Z', waiting:false, available:false, client_id:'private-data' };
assert.equal(waitlistHtml([]),'');
assert.match(waitlistHtml([occupied]),/Сообщить, если освободится/);
assert.doesNotMatch(waitlistHtml([occupied]),/private-data|data-select/);
assert.match(waitlistHtml([{...occupied,waiting:true}]),/Отменить ожидание/);
assert.match(waitlistHtml([{...occupied,waiting:true,available:true}]),/Окно освободилось/);
