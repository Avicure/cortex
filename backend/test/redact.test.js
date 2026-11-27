const test = require('node:test'); const assert = require('node:assert');
const { redact, redactTree } = require('../src/redact');
test('phones, emails, upi, pincode, names', () => {
  const o = redact('Call Rahul at +91 98765 43210 or rahul.k@gmail.com, pay rahul@oksbi, pin 800001', ['Rahul']);
  assert.ok(!/98765|gmail|oksbi|800001|Rahul/.test(o), o);
});
test('keeps rupee amounts and product text', () => {
  const o = redact('Amul Taaza Milk 500 ml ₹29 and Rs. 1,250 total');
  assert.match(o, /₹29/); assert.match(o, /1,250/); assert.match(o, /500 ml/);
});
test('drops address lines', () => {
  const o = redact('Deliver to\nFlat 402, Sunrise Apartments, Boring Road, Patna 800001\nAmul butter');
  assert.ok(!/Sunrise|Boring/.test(o)); assert.match(o, /Amul butter/);
});
test('redacts tree text', () => {
  const t = redactTree([{ i: 0, p: -1, t: 'Hi Shivam 9876543210' }], ['Shivam']);
  assert.ok(!/Shivam|9876/.test(t[0].t));
});
