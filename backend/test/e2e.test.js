// Full flow with a fake phone (real WebSocket bridge), fake Telegram and fake Gemini.
const test = require('node:test'); const assert = require('node:assert'); const http = require('node:http'); const WebSocket = require('ws');
const config = { ...require('../src/config'), deviceReplyTimeoutMs: 3000 };
const { openDb, makeStore } = require('../src/db'); const { makeBridge } = require('../src/bridge'); const { makeSafety, signCommand } = require('../src/safety');
const { makeBrain } = require('../src/brain'); const { makeRouter } = require('../src/commands');

const N = (i, p, t, c = false) => ({ i, p, t, c });
const SEARCH = [N(0, -1, ''), N(1, 0, 'Amul Taaza Toned Milk'), N(2, 0, '500 ml'), N(3, 0, '₹29'), N(4, 0, 'ADD', true), N(5, -1, 'search'), N(6, -1, 'Instamart')];
const CART = [N(0, -1, 'Amul Taaza Toned Milk'), N(1, -1, '₹29'), N(2, -1, 'Bill details'), N(3, -1, 'To Pay'), N(4, -1, '₹29'), N(5, -1, 'Proceed to Pay', true)];

async function boot({ cartNodes = CART } = {}) {
  const store = makeStore(openDb(':memory:'));
  const server = http.createServer(); await new Promise((r) => server.listen(0, r)); const port = server.address().port;
  const bridge = makeBridge(server, store, config);
  const sent = []; const tg = { send: async (c, t, k) => { sent.push({ c, t, k }); }, editMarkup: async () => {}, answerCallback: async () => {} };
  const gemini = { generateJson: async (p) => (/shopper/.test(p) ? { index: 0, reason: 'cheapest toned' } : { items: [{ query: 'milk', qty: 1 }] }) };
  const safety = makeSafety(store, config);
  const brain = makeBrain({ store, config, bridge, gemini, safety, tg });
  const router = makeRouter({ store, config: { ...config, ownerClaimCode: 'CLAIM1' }, bridge, brain, tg });
  const log = []; global.__incart = false;
  // fake phone
  async function connectPhone() {
    const code = store.createPairCode(store.getUserByTelegram(1).id, 60);
    const w1 = new WebSocket(`ws://127.0.0.1:${port}/ws`); await new Promise((r) => w1.on('open', r));
    const creds = await new Promise((res) => { w1.on('message', (m) => { const j = JSON.parse(m); if (j.type === 'paired') res(j); }); w1.send(JSON.stringify({ type: 'pair', code, label: 'test' })); });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); await new Promise((r) => ws.on('open', r));
    const dev = store.getDevice(creds.deviceId);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw); if (m.type !== 'command') return;
      assert.equal(m.sig, signCommand(dev.secret, m)); log.push(m.action);
      let data = {};
      if (m.action === 'click' && JSON.parse(m.argsRaw).i === 4 && !global.__incart) global.__incart = true;
      if (m.action === 'snapshot') data = { nodes: global.__incart ? cartNodes : SEARCH };
      ws.send(JSON.stringify({ type: 'result', id: m.id, ok: true, data }));
    });
    await new Promise((r) => { ws.send(JSON.stringify({ type: 'hello', deviceId: creds.deviceId, secret: creds.secret })); ws.once('message', r); });
    return { ws, creds };
  }
  const say = (text, id = 1) => router.onUpdate({ message: { chat: { id, type: 'private' }, from: { id, first_name: 'T' }, text } });
  return { store, bridge, server, sent, say, connectPhone, brain, log, close: () => { bridge.close(); server.close(); } };
}

test('stranger is blocked, claim code works once', async () => {
  const t = await boot();
  await t.say('hello', 99); assert.match(t.sent.at(-1).t, /private bot/);
  await t.say('/start WRONG', 99); assert.match(t.sent.at(-1).t, /private bot/);
  await t.say('/start CLAIM1', 1); assert.match(t.sent.at(-1).t, /ready/);
  await t.say('/start CLAIM1', 2); assert.match(t.sent.at(-1).t, /private bot/);
  t.close();
});

test('order flow stops at approval, then opens payment and stops', async () => {
  const t = await boot(); await t.say('/start CLAIM1'); const { ws } = await t.connectPhone();
  
  await t.say('order milk');
  const cartMsg = t.sent.at(-1); assert.match(cartMsg.t, /Cart ready/); assert.match(cartMsg.t, /Rs 29/);
  assert.ok(!t.log.includes('click_pay'));
  const data = cartMsg.k[0][0].callback_data;
  const user = t.store.getUserByTelegram(1);
  await t.brain.handleCallback(user, 1, 5, data, 'cb');
  assert.match(t.sent.at(-1).t, /Payment screen opened/);
  assert.equal(t.store.spentToday(user.id), 29);
  ws.close(); t.close();
});

test('over-limit cart is blocked before approval', async () => {
  const t = await boot({ cartNodes: [N(0, -1, 'Rice'), N(1, -1, '₹2000'), N(2, -1, 'Bill details'), N(3, -1, 'To Pay'), N(4, -1, '₹2000')] });
  await t.say('/start CLAIM1'); const { ws } = await t.connectPhone(); 
  await t.say('order rice'); assert.match(t.sent.at(-1).t, /over your Rs 1500/); assert.ok(!t.sent.at(-1).k);
  ws.close(); t.close();
});

test('kill switch blocks new orders and commands', async () => {
  const t = await boot(); await t.say('/start CLAIM1'); const { ws } = await t.connectPhone();
  await t.say('/stop'); assert.match(t.sent.at(-1).t, /STOPPED/);
  await t.say('order milk'); assert.match(t.sent.at(-1).t, /Kill switch/);
  await t.say('/resume'); assert.match(t.sent.at(-1).t, /back on/);
  ws.close(); t.close();
});

test('wrong device secret is rejected', async () => {
  const t = await boot(); await t.say('/start CLAIM1'); const { creds, ws } = await t.connectPhone();
  const bad = new WebSocket(`ws://127.0.0.1:${t.server.address().port}/ws`); await new Promise((r) => bad.on('open', r));
  const reply = await new Promise((r) => { bad.on('message', (m) => r(JSON.parse(m))); bad.send(JSON.stringify({ type: 'hello', deviceId: creds.deviceId, secret: 'nope' })); });
  assert.equal(reply.type, 'auth_failed'); ws.close(); t.close();
});
