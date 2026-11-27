const test = require('node:test'); const assert = require('node:assert');
const { openDb, makeStore } = require('../src/db'); const { makeGemini } = require('../src/gemini');
const base = { geminiKey: 'g', geminiModels: ['m'], geminiDailyCalls: 100, timezoneOffsetMin: 330, fallbackBaseUrl: 'https://fb.example/v1', fallbackKey: 'k', fallbackModel: 'x' };
const store = () => makeStore(openDb(':memory:'));
test('uses gemini and redacts the prompt', async () => {
  let body; const f = async (u, o) => { body = o.body; return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] }) }; };
  const r = await makeGemini(base, store(), f).generateJson('call 9876543210 Amul', []);
  assert.equal(r.a, 1); assert.ok(!body.includes('9876543210'));
});
test('falls back to OpenAI-compatible endpoint when gemini fails', async () => {
  const f = async (u) => u.includes('googleapis') ? { ok: false, status: 429 } : { ok: true, json: async () => ({ choices: [{ message: { content: '{"b":2}' } }] }) };
  assert.equal((await makeGemini(base, store(), f).generateJson('hi')).b, 2);
});
test('errors when both fail', async () => {
  await assert.rejects(makeGemini({ ...base, fallbackBaseUrl: '' }, store(), async () => ({ ok: false, status: 500 })).generateJson('hi'));
});
