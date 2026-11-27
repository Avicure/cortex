const test = require('node:test'); const assert = require('node:assert');
const { openDb, makeStore } = require('../src/db'); const { makeSafety, cartHash, signCommand } = require('../src/safety');
const config = require('../src/config');
function setup() { const s = makeStore(openDb(':memory:')); const u = s.addUser(1, 'T', 'owner'); return { s, u, sf: makeSafety(s, config) }; }
test('per-order limit', () => { const { u, sf } = setup(); assert.ok(sf.checkTotal(u, 1500).ok); assert.ok(!sf.checkTotal(u, 1501).ok); assert.ok(!sf.checkTotal(u, null).ok); assert.ok(!sf.checkTotal(u, 0).ok); });
test('daily limit counts approved orders', () => {
  const { s, u, sf } = setup();
  for (const t of [1400, 1400]) { const id = s.createOrder(u.id, 'x'); s.updateOrder(id, { status: 'approved', total_inr: t }); }
  assert.ok(!sf.checkTotal(u, 300).ok); assert.ok(sf.checkTotal(u, 200).ok);
});
test('kill switch blocks', () => { const { s, u, sf } = setup(); s.setKilled(u.id, true); assert.ok(!sf.checkTotal(s.getUser(u.id), 100).ok); });
test('approval bound to cart hash', () => {
  const { s, u, sf } = setup(); const cart = { items: [{ name: 'Milk', price: 29, qty: 1 }], total: 29 };
  const id = s.createOrder(u.id, 'x'); const h = cartHash(cart); s.updateOrder(id, { status: 'awaiting_approval', cart_hash: h });
  assert.ok(sf.approvalValid(s.getOrder(id), cart, h).ok);
  assert.ok(!sf.approvalValid(s.getOrder(id), { ...cart, total: 99 }, h).ok);
  assert.ok(!sf.approvalValid(s.getOrder(id), cart, 'bad').ok);
});
test('signature is stable and secret-dependent', () => {
  const c = { id: 'a', action: 'click', args: { i: 1 }, exp: 1 };
  assert.equal(signCommand('s', c), signCommand('s', c)); assert.notEqual(signCommand('s', c), signCommand('t', c));
});
