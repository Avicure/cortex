'use strict';
// Swiggy Instamart adapter. All Swiggy-specific knowledge lives in THIS file.
// To add Zepto or Flipkart later, copy this file, change SELECTORS and the flow, register it in index.js.
//
// STATUS: written without access to a phone. Selectors are best guesses from the public app and
// are meant to be tuned from the first real device logs (see docs/TUNING.md).
const { extractCandidates, parseCart, findByText, label } = require('./tree');
const byIdOrText = (nodes, re) => findByText(nodes, re) || nodes.find((n) => re.test(String(n.id || '')));

const SELECTORS = {
  packageName: 'in.swiggy.android',
  instamartTab: /^instamart$/i,
  searchEntry: /search/i,
  cartEntry: /(view cart|^cart$|go to cart)/i,
  proceedToPay: /(proceed to pay|click to pay|pay now|select payment)/i,
  paymentLanding: /(upi|gpay|google pay|phonepe|paytm|pay using)/i,
};

const name = 'swiggy_instamart';

async function openInstamart(ctx) {
  await ctx.exec('open_app', { package: SELECTORS.packageName });
  await ctx.sleep(2500);
  let tree = await ctx.snapshot();
  const tab = findByText(tree, SELECTORS.instamartTab);
  if (tab) { await ctx.exec('click', { i: tab.i }); await ctx.sleep(2000); }
  return ctx.snapshot();
}

async function searchFor(ctx, query) {
  let tree = await ctx.snapshot();
  let entry = byIdOrText(tree, SELECTORS.searchEntry);
  if (!entry) { await ctx.exec('scroll', { dir: 'up' }); await ctx.sleep(800); tree = await ctx.snapshot(); entry = byIdOrText(tree, SELECTORS.searchEntry); }
  if (!entry) throw new Error('Could not find the search box in Instamart');
  await ctx.exec('click', { i: entry.i });
  await ctx.sleep(800);
  await ctx.exec('type', { text: query });
  await ctx.exec('submit_search', {});
  await ctx.sleep(2500);
  return ctx.snapshot();
}

// item: {query, preference, qty}. Returns {chosen, candidates}
async function addItem(ctx, item) {
  await ctx.assertActive();
  let tree = await searchFor(ctx, item.query);
  let cands = extractCandidates(tree);
  if (!cands.length) { await ctx.exec('scroll', { dir: 'down' }); await ctx.sleep(1200); tree = await ctx.snapshot(); cands = extractCandidates(tree); }
  if (!cands.length) throw new Error(`No products found for "${item.query}"`);
  const top = cands.slice(0, 8);
  const pick = await ctx.decide(item, top); // decision engine: returns index into top
  const chosen = top[pick];
  await ctx.assertActive();
  await ctx.exec('click', { i: chosen.addIdx });
  await ctx.sleep(1200);
  for (let k = 1; k < (item.qty || 1); k++) {
    // after the first add, the ADD button becomes a "+" stepper in the same place
    const t2 = await ctx.snapshot();
    const plus = t2.find((n) => /^(\+|increase quantity)$/i.test(label(n)));
    if (!plus) break;
    await ctx.exec('click', { i: plus.i });
    await ctx.sleep(600);
  }
  return { chosen, candidates: top };
}

async function readCart(ctx) {
  let tree = await ctx.snapshot();
  let entry = findByText(tree, SELECTORS.cartEntry);
  if (entry) { await ctx.exec('click', { i: entry.i }); await ctx.sleep(2000); tree = await ctx.snapshot(); }
  const cart = parseCart(tree);
  // if the bill is below the fold
  if (cart.total == null) { await ctx.exec('scroll', { dir: 'down' }); await ctx.sleep(900); tree = await ctx.snapshot(); Object.assign(cart, parseCart(tree)); }
  return cart;
}

// The last thing Cortex ever does. It taps the shopping app's own pay button, which hands off
// to the user's UPI app. Cortex never touches the UPI PIN screen.
async function proceedToPay(ctx) {
  const tree = await ctx.snapshot();
  const btn = findByText(tree, SELECTORS.proceedToPay);
  if (!btn) throw new Error('Could not find the Proceed to Pay button');
  await ctx.exec('click', { i: btn.i });
  await ctx.sleep(2500);
  return { tapped: true };
}

module.exports = { name, SELECTORS, openInstamart, addItem, readCart, proceedToPay };
