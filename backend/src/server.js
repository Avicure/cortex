'use strict';
const http = require('node:http');
const config = require('./config');
const { openDb, makeStore } = require('./db');
const { makeBridge } = require('./bridge');
const { makeGemini } = require('./gemini');
const { makeSafety } = require('./safety');
const { makeTelegram } = require('./telegram');
const { makeBrain } = require('./brain');
const { makeRouter } = require('./commands');

function main() {
  const store = makeStore(openDb(config.dbPath));
  const server = http.createServer((req, res) => {
    if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, service: 'cortex-brain' })); }
    res.writeHead(404); res.end();
  });
  const bridge = makeBridge(server, store, config);
  const tg = makeTelegram(config.telegramToken);
  const gemini = makeGemini(config, store);
  const safety = makeSafety(store, config);
  const brain = makeBrain({ store, config, bridge, gemini, safety, tg });
  const router = makeRouter({ store, config, bridge, brain, tg });
  bridge.listeners.onPaired = (userId) => {
    const u = store.getUser(userId);
    tg.send(u.telegram_id, 'Phone paired. It will show as online in /status once the app reconnects. Remember to turn on Cortex under Accessibility settings.').catch(() => {});
  };
  server.listen(config.port, () => console.log(`cortex-brain listening on ${config.port}`));
  if (config.telegramToken) {
    tg.startPolling((u) => router.onUpdate(u), (e) => console.error('telegram:', e.message));
    console.log('telegram polling started');
  } else console.warn('TELEGRAM_BOT_TOKEN not set: bot disabled');
}
if (require.main === module) main();
module.exports = { main };
