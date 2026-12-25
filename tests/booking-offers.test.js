import assert from 'node:assert/strict';
import { offerHtml, watchBookingOffers } from '../js/supabase/booking-offers.js';

const offer = {
  id: 'notice', start: '2099-01-02T01:30:00Z', cutoff: '2099-01-02T00:30:00Z',
  session: 'private-session', slot: 'internal-slot', name: 'private-name',
};
const end = Date.parse(offer.cutoff);
const html = offerHtml([offer], end - 1);
assert.match(html, /Посмотреть окно/);
assert.match(html, /Скрыть/);
assert.doesNotMatch(html, /private-session|internal-slot|private-name/);
assert.equal(offerHtml([offer], end), '');
assert.equal(offerHtml([], end - 1), '');
assert.doesNotMatch(offerHtml([{ ...offer, id: '"><i>' }], end - 1), /<i>/);

const before = { window:globalThis.window, document:globalThis.document };
try {
  Reflect.set(globalThis, "window", new EventTarget());
  Reflect.set(globalThis, "document", new EventTarget());
  let data = [offer], calls = 0;
  const box = { innerHTML:'' };
  const watcher = watchBookingOffers({rpc:async()=>{calls++;return {data};}},()=>{},()=>box,()=>{},()=>{});
  try {
    await Promise.resolve();
    assert.match(box.innerHTML,/Посмотреть окно/);
    data = [];
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    assert.equal(box.innerHTML,'');
  } finally { watcher.stop(); }
  window.dispatchEvent(new Event('focus'));
  assert.equal(calls,2);
} finally {
  for (const [key,value] of Object.entries(before)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
}
