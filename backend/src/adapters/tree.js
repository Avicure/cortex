'use strict';
// Helpers for reading the phone's screen tree.
// Node shape from the phone: {i, p, t, d, id, c, e, b}
//   i index, p parent index (-1 root), t text, d content description, id view id, c clickable, e enabled, b bounds [l,t,r,b]

const PRICE = /(?:₹|Rs\.?\s?)\s?(\d[\d,]*(?:\.\d+)?)/;

const label = (n) => String(n.t || n.d || '').trim();
const parsePrice = (s) => {
  const m = String(s || '').match(PRICE);
  return m ? Math.round(parseFloat(m[1].replace(/,/g, ''))) : null;
};

function childrenMap(nodes) {
  const m = new Map();
  for (const n of nodes) {
    if (!m.has(n.p)) m.set(n.p, []);
    m.get(n.p).push(n);
  }
  return m;
}

function subtree(nodes, rootIdx, cm = childrenMap(nodes)) {
  const out = [];
  const byI = new Map(nodes.map((n) => [n.i, n]));
  const walk = (i) => { const n = byI.get(i); if (n) out.push(n); for (const c of cm.get(i) || []) walk(c.i); };
  walk(rootIdx);
  return out;
}

// Compact one-line-per-node dump for debugging selectors. Only nodes with text, description or a click action.
function dumpTree(nodes, max = 6000) {
  const lines = [];
  for (const n of nodes) {
    const l = label(n);
    if (!l && !n.c && !/search|edit/i.test(String(n.id || ''))) continue;
    const id = n.id ? String(n.id).split('/').pop() : '';
    lines.push(`${n.i}${n.c ? '*' : ''} ${l.slice(0, 50)}${n.t && n.d && n.t !== n.d ? ' |d:' + String(n.d).slice(0, 30) : ''}${id ? ' #' + id : ''}`);
  }
  let out = '', cut = false;
  for (const ln of lines) { if (out.length + ln.length + 1 > max) { cut = true; break; } out += ln + '\n'; }
  return out + (cut ? '...(cut)' : '');
}

function findByText(nodes, re) {
  return nodes.find((n) => re.test(label(n)));
}

// Product cards: each has an ADD button. Climb from the button until the card also holds a price.
function extractCandidates(nodes) {
  const byI = new Map(nodes.map((n) => [n.i, n]));
  const cm = childrenMap(nodes);
  const out = [];
  for (const btn of nodes.filter((n) => /^add$/i.test(label(n)))) {
    let cur = btn.p; let card = null; let depth = 0;
    while (cur != null && cur >= 0 && depth < 6) {
      const st = subtree(nodes, cur, cm);
      if (st.some((n) => PRICE.test(label(n))) && st.filter((n) => label(n)).length >= 3) { card = st; break; }
      cur = byI.get(cur)?.p; depth++;
    }
    if (!card) continue;
    const texts = card.map(label).filter(Boolean);
    const priceNodes = card.filter((n) => PRICE.test(label(n)));
    // Selling price is usually the first price; a second, larger price is the struck-through MRP.
    const prices = priceNodes.map((n) => parsePrice(label(n))).filter((x) => x != null);
    const price = prices.length ? Math.min(...prices) : null;
    const name = texts
      .filter((t) => !PRICE.test(t) && !/^add$/i.test(t) && !/^\d+%?\s?off$/i.test(t) && t.length > 3)
      .sort((a, b) => b.length - a.length)[0] || '';
    const sizeText = texts.find((t) => /\b\d+(\.\d+)?\s?(g|kg|ml|l|ltr|pc|pcs|pack|units?)\b/i.test(t) && t !== name) || '';
    out.push({ addIdx: btn.i, name, size: sizeText, price, mrp: prices.length > 1 ? Math.max(...prices) : null, texts: texts.slice(0, 10) });
  }
  return out;
}

// Reads the cart screen. Returns {items:[{name,price,qty}], total} (total null when not found).
function parseCart(nodes) {
  const labels = nodes.map((n) => ({ n, s: label(n) })).filter((x) => x.s);
  let total = null;
  for (let k = 0; k < labels.length; k++) {
    if (/\b(to pay|grand total|amount payable)\b/i.test(labels[k].s)) {
      for (let j = k; j < Math.min(k + 4, labels.length); j++) {
        const p = parsePrice(labels[j].s);
        if (p != null) { total = p; break; }
      }
      if (total != null) break;
    }
  }
  const items = [];
  const stop = labels.findIndex((x) => /\b(bill details|item total|to pay)\b/i.test(x.s));
  const area = stop > 0 ? labels.slice(0, stop) : labels;
  for (let k = 0; k < area.length; k++) {
    const p = parsePrice(area[k].s);
    if (p == null) continue;
    // nearest preceding non-price, non-control text is the product name
    for (let j = k - 1; j >= Math.max(0, k - 4); j--) {
      const s = area[j].s;
      if (!PRICE.test(s) && !/^\d+$/.test(s) && s.length > 3 && !/^(remove|add|\+|-)$/i.test(s)) {
        if (!items.find((it) => it.name === s)) items.push({ name: s, price: p, qty: 1 });
        break;
      }
    }
  }
  return { items, total };
}

module.exports = { dumpTree, label, parsePrice, extractCandidates, parseCart, findByText, subtree, childrenMap, PRICE };
