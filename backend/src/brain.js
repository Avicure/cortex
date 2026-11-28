'use strict';
// The cloud brain: turns a Telegram message into a safe, approved shopping run.
const { redact, redactTree } = require('./redact');
const { cartHash } = require('./safety');
const adapters = require('./adapters');
const { dumpTree } = require('./adapters/tree');

class Stopped extends Error {}

function makeBrain({ store, config, bridge, gemini, safety, tg, adapter = adapters.default }) {
  const runs = new Map(); // userId -> {orderId, cancelled}
  const carts = new Map(); // orderId -> cart shown to the user (kept in memory only)

  const namesFor = (user) => {
    const names = [user.display_name];
    for (const m of store.allMemory(user.id)) if (/name|family|wife|husband|mother|father/i.test(m.key)) names.push(m.value);
    return names.filter(Boolean);
  };

  // ---- understanding the request ----
  function simpleParse(text, user) {
    const mem = Object.fromEntries(store.allMemory(user.id).map((m) => [m.key, m.value]));
    let items = [];
    if (/\b(usual|regular|weekly)\b/i.test(text) && mem.usual_groceries) {
      items = mem.usual_groceries.split(/[,\n;]+/).map((s) => s.trim()).filter(Boolean).map((q) => ({ query: q, qty: 1 }));
    } else {
      const body = text.replace(/^(please\s+)?(order|buy|get|add)\s+(me\s+)?(my\s+)?/i, '');
      items = body.split(/,| and |\n/).map((s) => s.trim()).filter(Boolean).map((q) => {
        const m = q.match(/^(\d+)\s*x?\s+(.*)$/i);
        return m ? { query: m[2], qty: Math.min(parseInt(m[1], 10), 10) } : { query: q, qty: 1 };
      });
    }
    return items.slice(0, 12).map((i) => ({ preference: '', ...i }));
  }

  async function parseRequest(text, user) {
    const mem = store.allMemory(user.id).map((m) => `${m.key}: ${m.value}`).join('\n');
    const prompt = redact(
      `You turn a grocery request into JSON. Use the user's saved notes when the request refers to "usual" items.\n` +
      `Saved notes:\n${mem || '(none)'}\n\nRequest: ${text}\n\n` +
      `Reply as JSON: {"items":[{"query":"short search term","preference":"what the user cares about","qty":1}]}. Max 12 items.`,
      namesFor(user));
    try {
      const j = await gemini.generateJson(prompt, namesFor(user));
      const items = (j.items || []).filter((i) => i && i.query).slice(0, 12)
        .map((i) => ({ query: String(i.query).slice(0, 80), preference: String(i.preference || '').slice(0, 160), qty: Math.min(Math.max(parseInt(i.qty, 10) || 1, 1), 10) }));
      if (items.length) return items;
    } catch (e) { store.audit(user.id, 'parse_fallback', e.message); }
    return simpleParse(text, user);
  }

  // ---- the personal shopper: choose the best product ----
  async function decide(user, item, candidates) {
    const mem = store.allMemory(user.id).map((m) => `${m.key}: ${m.value}`).join('\n');
    const list = candidates.map((c, i) => `${i}: ${c.name} | ${c.size} | Rs ${c.price}${c.mrp ? ` (MRP ${c.mrp})` : ''}`).join('\n');
    const prompt =
      `You are a careful personal shopper. Choose the single best product for the request.\n` +
      `Request: ${item.query}${item.qty > 1 ? ` x${item.qty}` : ''}. Preference: ${item.preference || 'none stated'}.\n` +
      `What we know about the shopper:\n${mem || '(nothing yet)'}\n\nOptions:\n${list}\n\n` +
      `Rules: respect price limits and dietary notes; prefer the exact thing asked for over a similar one; ` +
      `prefer better value per unit when equal; never pick an option that does not match the request.\n` +
      `Reply as JSON: {"index":<number>,"reason":"one short sentence"}`;
    try {
      const j = await gemini.generateJson(redact(prompt, namesFor(user)), namesFor(user));
      const idx = Number(j.index);
      if (Number.isInteger(idx) && idx >= 0 && idx < candidates.length) return { index: idx, reason: String(j.reason || '').slice(0, 200) };
    } catch (e) { store.audit(user.id, 'decide_fallback', e.message); }
    // Fallback without AI: first option whose name contains the query words, else the first one.
    const words = item.query.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
    const idx = candidates.findIndex((c) => words.every((w) => c.name.toLowerCase().includes(w)));
    return { index: idx >= 0 ? idx : 0, reason: 'AI unavailable, picked best name match' };
  }

  function makeCtx(user, device, run) {
    return {
      exec: (action, args) => bridge.execOn(device.id, action, args),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      snapshot: async () => {
        const r = await bridge.execOn(device.id, 'snapshot', {});
        run.lastTree = r.nodes || [];
        return run.lastTree;
      },
      assertActive: async () => {
        if (run.cancelled || store.getUser(user.id).killed) throw new Stopped('Stopped');
      },
      decide: async (item, cands) => { const r = await decide(user, item, cands); run.reasons.push(`${item.query}: ${r.reason}`); return r.index; },
    };
  }

  async function startOrder(user, chatId, text) {
    if (user.killed) return tg.send(chatId, 'Kill switch is on. Send /resume to turn Cortex back on.');
    if (runs.has(user.id)) return tg.send(chatId, 'I am already working on an order. Send /stop to cancel it.');
    const device = bridge.onlineDeviceFor(user.id);
    if (!device) return tg.send(chatId, 'Your phone is not connected. Open the Cortex app on your phone, check it says Connected, then try again. (/status shows details.)');
    const items = await parseRequest(text, user);
    if (!items.length) return tg.send(chatId, 'I could not tell what to order. Try: "order 2 Amul milk, brown bread".');
    const orderId = store.createOrder(user.id, redact(text, namesFor(user)));
    const run = { orderId, cancelled: false, reasons: [] };
    runs.set(user.id, run);
    store.audit(user.id, 'order_started', { orderId, items: items.map((i) => i.query) });
    await tg.send(chatId, `On it. Looking for: ${items.map((i) => (i.qty > 1 ? `${i.qty} x ` : '') + i.query).join(', ')}. This takes a minute or two.`);
    const ctx = makeCtx(user, device, run);
    try {
      await adapter.openInstamart(ctx);
      const picked = [];
      for (const item of items) {
        const r = await adapter.addItem(ctx, item);
        picked.push(`${item.query} -> ${r.chosen.name}${r.chosen.size ? ' ' + r.chosen.size : ''} (Rs ${r.chosen.price})`);
      }
      await ctx.assertActive();
      const cart = await adapter.readCart(ctx);
      const check = safety.checkTotal(store.getUser(user.id), cart.total);
      if (!check.ok) {
        store.updateOrder(orderId, { status: 'blocked', total_inr: cart.total ?? null });
        store.audit(user.id, 'order_blocked', check.reason);
        return tg.send(chatId, `I stopped before payment. ${check.reason}\nI left the cart as it is. Nothing was paid.`);
      }
      const hash = cartHash(cart);
      carts.set(orderId, cart);
      store.updateOrder(orderId, { status: 'awaiting_approval', total_inr: cart.total, cart_hash: hash });
      store.audit(user.id, 'approval_requested', { orderId, total: cart.total, hash });
      const lines = cart.items.length ? cart.items.map((i) => `- ${i.name}: Rs ${i.price}`).join('\n') : picked.map((p) => `- ${p}`).join('\n');
      await tg.send(chatId,
        `Cart ready.\n${lines}\n\nTotal: Rs ${cart.total}\n\nWhy I chose these:\n${run.reasons.map((r) => '- ' + r).join('\n') || '- (matched by name)'}\n\n` +
        `Approve to let me open the payment screen. You will then enter your UPI PIN yourself. I never touch the PIN.`,
        [[{ text: `Approve Rs ${cart.total}`, callback_data: `ap:${orderId}:${hash}` }, { text: 'Cancel', callback_data: `no:${orderId}` }]]);
    } catch (e) {
      const msg = e instanceof Stopped ? 'Stopped.' : `I hit a problem: ${e.message}`;
      store.updateOrder(orderId, { status: e instanceof Stopped ? 'cancelled' : 'failed' });
      store.audit(user.id, 'order_error', e.message);
      await tg.send(chatId, `${msg} Nothing was paid.`);
      if (!(e instanceof Stopped)) {
        try {
          const t = (await makeCtx(user, device, run).snapshot());
          const d = dumpTree(t);
          store.audit(user.id, 'screen_dump', d.slice(0, 4000));
          await tg.send(chatId, 'Screen at the failure (for debugging):\n' + d.slice(0, 3800));
        } catch (_) { /* phone may be gone */ }
      }
    } finally {
      runs.delete(user.id);
    }
  }

  async function handleCallback(user, chatId, messageId, data, cbId) {
    const [kind, orderId, hash] = data.split(':');
    const order = store.getOrder(orderId);
    if (!order || order.user_id !== user.id) return tg.answerCallback(cbId, 'Unknown order');
    await tg.editMarkup(chatId, messageId);
    if (kind === 'no') {
      store.updateOrder(orderId, { status: 'cancelled' }); store.audit(user.id, 'order_cancelled', { orderId });
      await tg.answerCallback(cbId, 'Cancelled');
      return tg.send(chatId, 'Cancelled. Nothing was paid. The items may still be in your Swiggy cart.');
    }
    if (kind !== 'ap') return;
    const cart = carts.get(orderId);
    const v = cart ? safety.approvalValid(order, cart, hash) : { ok: false, reason: 'I lost track of this cart (server restarted). Please start again.' };
    if (!v.ok) { await tg.answerCallback(cbId, 'Not approved'); return tg.send(chatId, v.reason); }
    if (store.getUser(user.id).killed) return tg.send(chatId, 'Kill switch is on. Nothing was done.');
    const device = bridge.onlineDeviceFor(user.id);
    if (!device) return tg.send(chatId, 'Your phone went offline. Please try again.');
    const again = safety.checkTotal(store.getUser(user.id), cart.total);
    if (!again.ok) return tg.send(chatId, again.reason);
    store.updateOrder(orderId, { status: 'approved' });
    store.audit(user.id, 'approved', { orderId, total: cart.total });
    await tg.answerCallback(cbId, 'Approved');
    const run = { orderId, cancelled: false, reasons: [] };
    runs.set(user.id, run);
    try {
      const ctx = makeCtx(user, device, run);
      // Re-read the live cart: it must still match exactly what the user approved.
      const live = await adapter.readCart(ctx);
      if (cartHash(live) !== hash) {
        store.updateOrder(orderId, { status: 'blocked' });
        store.audit(user.id, 'cart_changed', { orderId });
        return tg.send(chatId, 'The cart on the phone no longer matches what you approved, so I did not continue. Nothing was paid.');
      }
      await ctx.assertActive();
      await adapter.proceedToPay(ctx);
      store.updateOrder(orderId, { status: 'payment_opened' });
      store.audit(user.id, 'payment_opened', { orderId });
      await tg.send(chatId, 'Payment screen opened. Finish in your UPI app: check the amount and enter your PIN yourself. I have stopped and will not touch the payment.');
    } catch (e) {
      store.updateOrder(orderId, { status: 'failed' });
      store.audit(user.id, 'pay_error', e.message);
      await tg.send(chatId, `I could not open the payment screen: ${e.message}. Nothing was paid.`);
    } finally { runs.delete(user.id); }
  }

  function kill(user) {
    store.setKilled(user.id, true);
    const r = runs.get(user.id); if (r) r.cancelled = true;
    bridge.kill(user.id);
    store.audit(user.id, 'kill_switch_on', {});
  }
  function resume(user) { store.setKilled(user.id, false); store.audit(user.id, 'kill_switch_off', {}); }

  async function screen(user, chatId) {
    const device = bridge.onlineDeviceFor(user.id);
    if (!device) return tg.send(chatId, 'Phone not connected.');
    try {
      const r = await bridge.execOn(device.id, 'snapshot', {});
      return tg.send(chatId, 'Current phone screen:\n' + (dumpTree(r.nodes || []).slice(0, 3800) || '(empty: accessibility sees nothing, the screen may be locked or the app blocks reading)'));
    } catch (e) { return tg.send(chatId, 'Could not read the screen: ' + e.message); }
  }
  return { screen, startOrder, handleCallback, kill, resume, parseRequest, simpleParse, decide, hasRun: (id) => runs.has(id) };
}

module.exports = { makeBrain, Stopped };
