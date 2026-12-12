// Pure toolbar flow-layout math. No DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateButtonWidth, uniformButtonWidth, layoutToolbarFlow, TOOLBAR_LABEL_WIDTH } from '../lib/toolbar-layout.mjs';

test('short one-word buttons share a narrow uniform width', () => {
  const w = uniformButtonWidth(['جدید', 'ویرایش', 'حذف', 'اتمام کار']);
  assert.ok(w >= 84 && w <= 104, `uniform width was ${w}`);
  assert.equal(uniformButtonWidth(['جدید']), estimateButtonWidth('جدید'));
});
test('long labels are wider than short ones but capped', () => {
  assert.ok(estimateButtonWidth('فعال‌سازی دوباره گروه') > estimateButtonWidth('حذف'));
  assert.ok(estimateButtonWidth('فعال‌سازی دوباره گروه') <= 172);
  assert.ok(estimateButtonWidth('جدید (جدولی)') > estimateButtonWidth('جدید'));
});

const ops = { id: 'ops', label: 'عملیات کار', ids: ['new', 'quick', 'edit', 'delete', 'complete'], labels: ['جدید', 'جدید (جدولی)', 'ویرایش', 'حذف', 'اتمام کار'] };
const data = { id: 'data', label: 'داده‌ها و سیستم', ids: ['assets', 'persons', 'maint', 'report', 'backup', 'settings'], labels: ['دستگاه‌ها', 'اشخاص', 'نگهداشت پیشگیرانه', 'گزارش', 'پشتیبان', 'تنظیمات'] };

test('wide container is exactly two rows with the first two clusters on row one', () => {
  const search = { id: 'search', label: 'جستجو و نمایش', ids: ['s1', 's2'], labels: ['جستجو', 'جستجو جامع'] };
  const layout = layoutToolbarFlow([ops, search, data], 1800);
  assert.equal(layout.wide, true);
  assert.equal(layout.totalRows, 2);
  for (const c of layout.clusters) assert.ok(c.rows.length <= 2);
  assert.equal(layout.clusters[0].band, 0);
  assert.equal(layout.clusters[1].band, 0);
  assert.equal(layout.clusters[2].band, 1);
});

test('narrow container wraps to a second row that restarts at the cluster first button', () => {
  const layout = layoutToolbarFlow([data], 520);
  assert.equal(layout.clusters[0].rows.length, 2);
  // every button appears exactly once across the rows
  const all = layout.clusters[0].rows.flat();
  assert.deepEqual(all, data.ids);
  // first row leaves room for the fixed label chip
  assert.ok(layout.clusters[0].rows[0].length < data.ids.length);
});

test('labels are dropped only on very narrow containers', () => {
  assert.equal(layoutToolbarFlow([ops], 900).showLabels, true);
  assert.equal(layoutToolbarFlow([ops], 479).showLabels, false);
  assert.ok(TOOLBAR_LABEL_WIDTH >= 84);
});
