import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggest, validBid, marginOf, type Row, type Settings, type ProductInfo , costsOf } from '../lib/logic.ts';

const info: Record<string, ProductInfo> = {
  CLOTH00001: { name: 'Cloth', margin: 49, isDefault: false, source: '' },
  PADS000001: { name: 'Pads', margin: -15.4, isDefault: true, source: '' },
};
const rules = { days: 30, minClicks: 10, maxUp: 20, maxDown: 25 };
const row = (o: Partial<Row>): Row => ({ id: '1', type: 'keyword', text: 'k', match: 'EXACT', campaign: 'c', adGroupId: 'g', clicks: 40, orders: 4, spend: 40, sales: 80, acos: 50, cpc: 1, asins: [['CLOTH00001', 1]], bid: 1, state: 'ENABLED', serving: 'TARGETING_CLAUSE_STATUS_LIVE', ...o });

test('needs a margin the user typed when the product has no default', () => {
  const s: Settings = { products: {}, rules };
  assert.equal(suggest(row({}), s, info).kind, 'need');
});

test('pads use the Sellerboard default and get the biggest cut', () => {
  const s: Settings = { products: {}, rules };
  assert.equal(marginOf('PADS000001', s, info), -15.4);
  const r = suggest(row({ asins: [['PADS000001', 1]], bid: 1 }), s, info);
  assert.equal(r.kind, 'lower');
  assert.equal(r.bid, 0.75);
});

test('raises within the cap when ACOS is under target', () => {
  const s: Settings = { products: { CLOTH00001: { margin: 49, target: 40 } }, rules };
  // 2.00 sales per click × 40% = 0.80 ideal, current 0.50, capped at +20% = 0.60
  const r = suggest(row({ bid: 0.5 }), s, info);
  assert.equal(r.kind, 'raise');
  assert.equal(r.bid, 0.6);
});

test('waits until enough clicks', () => {
  const s: Settings = { products: { CLOTH00001: { margin: 49 } }, rules };
  assert.equal(suggest(row({ clicks: 3 }), s, info).kind, 'wait');
});

test('paused rows get no suggestion', () => {
  const s: Settings = { products: { CLOTH00001: { margin: 49 } }, rules };
  assert.equal(suggest(row({ state: 'PAUSED' }), s, info).kind, 'off');
});

test('no rules means no suggestion', () => {
  const s: Settings = { products: { CLOTH00001: { margin: 49 } }, rules: {} };
  assert.equal(suggest(row({}), s, info).kind, 'need');
});

test('bid validation', () => {
  assert.ok(validBid(0.02));
  assert.ok(validBid(1.25));
  assert.ok(!validBid(0.01));
  assert.ok(!validBid(100.01));
  assert.ok(!validBid(1.234));
  assert.ok(!validBid(NaN));
});

test('costs fill in from automatic price and fees, typed numbers win', () => {
  const auto = { units: 100, price: 20, fba: 7, referralPct: 15, storage: 1, other: 0, cogs: 5, from: 'x' };
  const a = costsOf({}, auto);
  assert.equal(a.fees, 11);
  assert.equal(a.profit, 4);
  assert.equal(a.margin, 20);
  const b = costsOf({ cogs: 9 }, auto);
  assert.equal(b.profit, 0);
  assert.equal(b.cogsAuto, false);
  const c = costsOf({ price: 30, fees: 10, cogs: 5 }, auto);
  assert.equal(c.margin, 50);
  assert.equal(costsOf({ cogs: 5 }, undefined).margin, null);
});
