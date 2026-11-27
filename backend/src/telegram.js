'use strict';
// Minimal Telegram Bot API client using long polling (no public webhook needed).
function makeTelegram(token, fetchImpl = fetch) {
  const base = `https://api.telegram.org/bot${token}`;
  async function call(method, body, signal) {
    const res = await fetchImpl(`${base}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal,
    });
    const j = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error(`Telegram ${method}: ${j.description || res.status}`);
    return j.result;
  }
  return {
    send(chatId, text, keyboard) {
      const body = { chat_id: chatId, text: String(text).slice(0, 4000) };
      if (keyboard) body.reply_markup = { inline_keyboard: keyboard };
      return call('sendMessage', body);
    },
    editMarkup(chatId, messageId) { return call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => {}); },
    answerCallback(id, text) { return call('answerCallbackQuery', { callback_query_id: id, text }).catch(() => {}); },
    me() { return call('getMe'); },
    // Runs until stop() is called.
    startPolling(onUpdate, onError = () => {}) {
      let stopped = false; let offset = 0; const ac = new AbortController();
      (async () => {
        while (!stopped) {
          try {
            const ups = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, ac.signal);
            for (const u of ups) { offset = u.update_id + 1; try { await onUpdate(u); } catch (e) { onError(e); } }
          } catch (e) {
            if (stopped) break;
            onError(e); await new Promise((r) => setTimeout(r, 3000));
          }
        }
      })();
      return { stop() { stopped = true; ac.abort(); } };
    },
  };
}
module.exports = { makeTelegram };
