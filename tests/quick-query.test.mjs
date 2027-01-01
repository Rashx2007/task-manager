import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickQuery, QUICK_FIELDS } from '../lib/quick-query.mjs';

test('quick query: کلیدهای کوتاه به فیلترهای جستجو تبدیل می‌شوند', () => {
  const { payload, chips } = parseQuickQuery('د چیلر س مرکزی ط 2');
  assert.equal(payload.assetName, 'چیلر');
  assert.equal(payload.building, 'مرکزی');
  assert.equal(payload.floor, '2');
  assert.deepEqual(chips.map((c) => `${c.label}:${c.value}`), ['دستگاه:چیلر', 'ساختمان:مرکزی', 'طبقه:2']);
});

test('quick query: ترتیب آزاد و چند کلمه‌ای برای هر مقدار', () => {
  const { payload } = parseQuickQuery('م نشتی لوله س ساختمان مرکزی');
  assert.equal(payload.subject, 'نشتی لوله');
  assert.equal(payload.building, 'ساختمان مرکزی');
});

test('quick query: کلیدهای لاتین', () => {
  const latin = parseQuickQuery('n هواساز e هواساز r موتورخانه');
  assert.equal(latin.payload.assetName, 'هواساز');
  assert.equal(latin.payload.mechSystem, 'هواساز');
  assert.equal(latin.payload.location, 'موتورخانه');
});

test('quick query: همهٔ هشت کلید شناخته می‌شوند', () => {
  assert.equal(QUICK_FIELDS.length, 8);
  const { payload } = parseQuickQuery('د فن‌کویل ق اتاق r ط 3 س مرکزی ب A م سرویس');
  assert.equal(payload.assetName, 'فن‌کویل');
  assert.equal(payload.block, 'A');
  assert.equal(payload.subject, 'سرویس');
});
