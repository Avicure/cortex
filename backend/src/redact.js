'use strict';
// PII redaction. Everything that goes to the AI model passes through redact() first.
// It is deliberately aggressive: a wrong redaction costs a little accuracy, a miss leaks private data.

const ADDRESS_WORDS = /\b(flat|house|h\.?\s?no|plot|door|floor|apartment|apt|tower|block|sector|phase|society|colony|nagar|road|rd|street|st\.|lane|marg|chowk|near|opp|opposite|behind|landmark|pin\s?code|pincode)\b/i;

const RULES = [
  [/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, '[EMAIL]'],
  // UPI ids like name@oksbi, 9876543210@ybl. Must run after email so real emails stay EMAIL.
  [/\b[\w.-]{2,}@(?:ok\w+|ybl|ibl|axl|paytm|upi|apl|sbi|hdfcbank|icici|axisbank)\b/gi, '[UPI_ID]'],
  [/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '[PHONE]'],
  [/\b(?:\d[ -]?){13,19}\b/g, '[CARD]'],
  [/\b\d{12}\b/g, '[ID_NUMBER]'],
  [/\b[1-9]\d{2}\s?\d{3}\b(?=\W|$)/g, (m) => (/^\d{6}$|^\d{3}\s\d{3}$/.test(m) ? '[PINCODE]' : m)],
  [/\b(?:otp|code|pin)\s*[:\-]?\s*\d{4,8}\b/gi, '[SECRET]'],
];

// names: array of strings to scrub (user's own name, family names from memory, ...)
function redact(text, names = []) {
  if (text == null) return text;
  let out = String(text);
  // Money amounts like "₹850" must survive; protect them from the number rules.
  const money = [];
  out = out.replace(/(?:₹|Rs\.?\s?|INR\s?)\s?\d[\d,]*(?:\.\d+)?/g, (m) => {
    money.push(m);
    return `\u0001${money.length - 1}\u0002`;
  });
  for (const [re, rep] of RULES) out = out.replace(re, rep);
  for (const n of names) {
    const clean = String(n || '').trim();
    if (clean.length < 2) continue;
    const esc = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b${esc}\\b`, 'gi'), '[NAME]');
  }
  // Lines that look like postal addresses are dropped whole.
  out = out
    .split('\n')
    .map((line) => (ADDRESS_WORDS.test(line) && /\d|,/.test(line) && line.length > 12 ? '[ADDRESS]' : line))
    .join('\n');
  out = out.replace(/\u0001(\d+)\u0002/g, (_, i) => money[Number(i)]);
  return out;
}

// Screen trees: redact every text field of every node.
function redactTree(nodes, names = []) {
  return nodes.map((n) => ({
    ...n,
    t: n.t ? redact(n.t, names) : n.t,
    d: n.d ? redact(n.d, names) : n.d,
  }));
}

module.exports = { redact, redactTree };
