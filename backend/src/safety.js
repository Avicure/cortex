'use strict';
// Safety rules. Cortex never moves money; these checks gate the one step it does take
// (tapping "Proceed to Pay" in the shopping app) and stop everything on the kill switch.
const crypto = require('node:crypto');

function cartHash(cart) {
  const norm = JSON.stringify({
    items: cart.items.map((i) => ({ n: i.name, q: i.qty || 1, p: i.price ?? null })),
    total: cart.total,
  });
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 24);
}

function makeSafety(store, config) {
  return {
    // Returns {ok:true} or {ok:false, reason}
    checkTotal(user, totalInr) {
      if (user.killed) return { ok: false, reason: 'Kill switch is on. Send /resume to turn Cortex back on.' };
      if (!Number.isFinite(totalInr) || totalInr <= 0) return { ok: false, reason: 'I could not read a valid cart total, so I stopped.' };
      if (totalInr > config.perOrderLimit) {
        return { ok: false, reason: `Cart total Rs ${totalInr} is over your Rs ${config.perOrderLimit} per-order limit.` };
      }
      const spent = store.spentToday(user.id, config.timezoneOffsetMin);
      if (spent + totalInr > config.dailyLimit) {
        return { ok: false, reason: `This would take today's total to Rs ${spent + totalInr}, over your Rs ${config.dailyLimit} daily limit (already Rs ${spent}).` };
      }
      return { ok: true };
    },
    // An approval is only valid for the exact cart that was shown, before it expires.
    approvalValid(order, cart, expectedHash) {
      if (!order || order.status !== 'awaiting_approval') return { ok: false, reason: 'This order is no longer waiting for approval.' };
      if (order.cart_hash !== expectedHash) return { ok: false, reason: 'The cart changed after it was shown. Please start again.' };
      if (cartHash(cart) !== expectedHash) return { ok: false, reason: 'The cart changed after it was shown. Please start again.' };
      if (Date.now() - order.updated_at > config.approvalTtlSec * 1000) return { ok: false, reason: 'The approval expired. Please start again.' };
      return { ok: true };
    },
  };
}

// Commands to the phone are signed with the device secret and expire quickly,
// so a copied message cannot be replayed later.
function signCommand(secret, cmd) {
  // argsRaw is the exact string the phone also signs over, so no JSON re-formatting can break it.
  const body = `${cmd.id}|${cmd.action}|${cmd.argsRaw ?? JSON.stringify(cmd.args || {})}|${cmd.exp}`;
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

module.exports = { cartHash, makeSafety, signCommand };
