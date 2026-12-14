import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyFilters, cleanLayout, distinct, move, ordered, passCond, sortRows, valueKey } from '../lib/sheet.ts';

const rows = [
  { n: 'persik cloth', acos: 42.5, spend: 120, st: 'ENABLED' },
  { n: 'Microfiber pads', acos: null, spend: 30, st: 'PAUSED' },
  { n: 'cleaning glove', acos: 18, spend: 5.555, st: 'ENABLED' },
];
const get = (k: string) => (r: any) => r[k];

test('conditions work like Sheets', () => {
  assert.equal(passCond(42.5, { op: 'gt', a: '30' }), true);
  assert.equal(passCond(18, { op: 'gt', a: '30' }), false);
  assert.equal(passCond(null, { op: 'gt', a: '30' }), false);
  assert.equal(passCond(20, { op: 'between', a: '30', b: '10' }), true);
  assert.equal(passCond('Persik Cloth', { op: 'contains', a: 'cloth' }), true);
  assert.equal(passCond('pads', { op: 'notContains', a: 'cloth' }), true);
  assert.equal(passCond(null, { op: 'empty' }), true);
  assert.equal(passCond('ENABLED', { op: 'eq', a: 'enabled' }), true);
  assert.equal(passCond(5.555, { op: 'eq', a: '$5.56' }), true);
});

test('filters combine and value lists match', () => {
  assert.deepEqual(applyFilters(rows, get, { acos: { cond: { op: 'gte', a: '18' } } }).map((r) => r.n), ['persik cloth', 'cleaning glove']);
  assert.deepEqual(applyFilters(rows, get, { st: { vals: [valueKey('PAUSED')] } }).map((r) => r.n), ['Microfiber pads']);
  assert.deepEqual(applyFilters(rows, get, { st: { vals: ['enabled'] }, spend: { cond: { op: 'lt', a: '100' } } }).map((r) => r.n), ['cleaning glove']);
  assert.equal(applyFilters(rows, get, { acos: { cond: { op: 'gt', a: '1' } } }, 'acos').length, 3);
  const d = distinct(rows, get('acos'));
  assert.equal(d.length, 3);
  assert.equal(d[d.length - 1].key, '(blank)');
});

test('sorting keeps blanks last both ways', () => {
  assert.deepEqual(sortRows(rows, get('acos'), true).map((r) => r.acos), [18, 42.5, null]);
  assert.deepEqual(sortRows(rows, get('acos'), false).map((r) => r.acos), [42.5, 18, null]);
  assert.deepEqual(sortRows(rows, get('n'), true).map((r) => r.n), ['cleaning glove', 'Microfiber pads', 'persik cloth']);
});

test('column order moves and survives new columns', () => {
  assert.deepEqual(move(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
  const cols = ['a', 'b', 'x', 'c'].map((k) => ({ k }));
  assert.deepEqual(ordered(cols, ['c', 'a', 'b']).map((c) => c.k), ['c', 'a', 'x', 'b']);
});

test('saved layout is cleaned', () => {
  const l = cleanLayout({ tabs: ['manager', 'dash', '<script>'], tables: { 'mgr:targets': { order: ['bid', 'acos'], show: { ntb: true, bad: 'x' }, sort: { k: 'acos', asc: 1 }, filters: { acos: { cond: { op: 'gt', a: '30' } }, x: { cond: { op: 'drop' } } } }, 'bad id!': {} } });
  assert.deepEqual(l.tabs, ['manager', 'dash']);
  assert.deepEqual(l.tables!['mgr:targets'].sort, { k: 'acos', asc: true });
  assert.deepEqual(l.tables!['mgr:targets'].show, { ntb: true });
  assert.deepEqual(Object.keys(l.tables!['mgr:targets'].filters!), ['acos']);
  assert.equal(l.tables!['bad id!'], undefined);
});
