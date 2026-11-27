const test = require('node:test'); const assert = require('node:assert');
const { extractCandidates, parseCart } = require('../src/adapters/tree');
const N = (i, p, t, c = false) => ({ i, p, t, c });
test('product cards from search results', () => {
  const nodes = [N(0, -1, ''), N(1, 0, ''), N(2, 1, 'Amul Taaza Toned Milk'), N(3, 1, '500 ml'), N(4, 1, '₹29'), N(5, 1, 'ADD', true),
    N(6, 0, ''), N(7, 6, 'Amul Gold Full Cream Milk'), N(8, 6, '1 L'), N(9, 6, '₹68'), N(10, 6, '₹72'), N(11, 6, 'ADD', true)];
  const c = extractCandidates(nodes);
  assert.equal(c.length, 2); assert.equal(c[0].price, 29); assert.match(c[0].name, /Taaza/); assert.equal(c[1].price, 68); assert.equal(c[1].mrp, 72); assert.equal(c[1].addIdx, 11);
});
test('cart total', () => {
  const nodes = [N(0, -1, 'Amul Taaza Toned Milk'), N(1, -1, '₹29'), N(2, -1, 'Brown Bread'), N(3, -1, '₹45'), N(4, -1, 'Bill details'), N(5, -1, 'To Pay'), N(6, -1, '₹74')];
  const c = parseCart(nodes); assert.equal(c.total, 74); assert.equal(c.items.length, 2);
});
