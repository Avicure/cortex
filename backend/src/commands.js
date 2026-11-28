'use strict';
// Telegram message router: access control, commands, and hand-off to the brain.
function makeRouter({ store, config, bridge, brain, tg }) {
  async function onUpdate(u) {
    if (u.callback_query) {
      const cq = u.callback_query;
      const user = store.getUserByTelegram(cq.from.id);
      if (!user) return;
      return brain.handleCallback(user, cq.message.chat.id, cq.message.message_id, cq.data || '', cq.id);
    }
    const m = u.message;
    if (!m || !m.text || m.chat.type !== 'private') return;
    const chatId = m.chat.id;
    const text = m.text.trim();
    let user = store.getUserByTelegram(m.from.id);

    if (!user) {
      // Access: allowlist, or the single-use owner claim code. Everyone else is ignored politely.
      const claim = text.match(/^\/start\s+(\S+)$/);
      if (config.allowedTelegramIds.includes(String(m.from.id))) {
        user = store.addUser(m.from.id, m.from.first_name, store.ownerExists() ? 'user' : 'owner');
      } else if (claim && config.ownerClaimCode && !store.ownerExists() && claim[1] === config.ownerClaimCode) {
        user = store.addUser(m.from.id, m.from.first_name, 'owner');
        store.audit(user.id, 'owner_claimed', {});
      } else {
        store.audit(null, 'unknown_user_blocked', { telegram_id: String(m.from.id) });
        return tg.send(chatId, 'This is a private bot.');
      }
    }

    const [cmd, ...rest] = text.split(/\s+/);
    const arg = rest.join(' ');
    switch (cmd.split('@')[0].toLowerCase()) {
      case '/start':
      case '/help':
        return tg.send(chatId,
          'Cortex is ready.\n\n/pair  connect your Android phone\n/status  what is connected\n/remember key = value  teach me (e.g. usual_groceries = Amul milk, brown bread)\n/memory  show what I know\n/forget key\n/log  recent actions\n/screen  show what the phone screen looks like to Cortex (for debugging)\n/stop  KILL SWITCH: stop everything now\n/resume  turn Cortex back on\n/unpair  disconnect all phones\n\nOr just say what you want: "order 2 Amul milk and brown bread".');
      case '/pair': {
        const code = store.createPairCode(user.id, config.pairCodeTtlSec);
        return tg.send(chatId, `Pairing code: ${code}\nOpen the Cortex app on your phone and enter it. It works once, for ${Math.round(config.pairCodeTtlSec / 60)} minutes.`);
      }
      case '/status': {
        const devs = store.userDevices(user.id);
        const lines = devs.map((d) => `- ${d.label || d.id}: ${bridge.isOnline(d.id) ? 'online' : 'offline'}`);
        return tg.send(chatId, `Kill switch: ${user.killed ? 'ON (stopped)' : 'off'}\nPhones:\n${lines.join('\n') || '(none paired, send /pair)'}\nSpent today: Rs ${store.spentToday(user.id, config.timezoneOffsetMin)} of Rs ${config.dailyLimit}. Per-order limit Rs ${config.perOrderLimit}.`);
      }
      case '/stop': brain.kill(user); return tg.send(chatId, 'STOPPED. All work cancelled and the phone told to stop. Send /resume when you want Cortex back.');
      case '/resume': brain.resume(user); return tg.send(chatId, 'Cortex is back on.');
      case '/unpair': store.revokeDevices(user.id); bridge.disconnectUser(user.id); store.audit(user.id, 'unpaired', {}); return tg.send(chatId, 'All phones disconnected. Send /pair to connect again.');
      case '/remember': {
        const i = arg.indexOf('=');
        if (i < 1) return tg.send(chatId, 'Use: /remember key = value');
        store.setMemory(user.id, arg.slice(0, i).trim().toLowerCase().replace(/\s+/g, '_').slice(0, 40), arg.slice(i + 1).trim().slice(0, 500));
        return tg.send(chatId, 'Saved.');
      }
      case '/forget': store.delMemory(user.id, arg.trim().toLowerCase().replace(/\s+/g, '_')); return tg.send(chatId, 'Forgotten.');
      case '/memory': { const mm = store.allMemory(user.id); return tg.send(chatId, mm.length ? mm.map((x) => `${x.key}: ${x.value}`).join('\n') : 'Nothing saved yet.'); }
      case '/screen': return brain.screen(user, chatId);
      case '/log': {
        const rows = store.recentAudit(user.id, 15).reverse();
        return tg.send(chatId, rows.map((r) => `${new Date(r.ts + 330 * 60000).toISOString().slice(5, 16).replace('T', ' ')} ${r.kind}`).join('\n') || 'No activity yet.');
      }
      default:
        if (cmd.startsWith('/')) return tg.send(chatId, 'Unknown command. Send /help.');
        return brain.startOrder(user, chatId, text);
    }
  }
  return { onUpdate };
}
module.exports = { makeRouter };
