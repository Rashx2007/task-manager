import test from 'node:test';
import assert from 'node:assert/strict';
import { occurrenceWindow } from '../lib/maintenance-plan.mjs';
import { alignToSeason, formatSeasonMonthDay, jalaliDateMs, parseSeasonMonthDay, seasonContains, seasonEnabled, seasonRangeLabel, seasonalStartMs } from '../lib/maintenance-season.mjs';

const DAY = 86400000;
// ۱ اردیبهشت ۱۴۰۶ ≈ ۲۱ آپریل ۲۰۲۷
const ordibehesht1 = jalaliDateMs(1406, 2, 1, 8 * 3600000);
const aban1 = jalaliDateMs(1406, 8, 1, 8 * 3600000);
const plan = (over = {}) => ({
  anchorMs: ordibehesht1, intervalValue: 1, intervalUnit: 'day', durationMinutes: 30,
  seasonStart: '02/01', seasonEnd: '08/01', ...over,
});

test('parse/format ماه و روز فصل', () => {
  assert.deepEqual(parseSeasonMonthDay('02/01'), { month: 2, day: 1 });
  assert.equal(parseSeasonMonthDay('13/01'), null);
  assert.equal(parseSeasonMonthDay(''), null);
  assert.equal(formatSeasonMonthDay('2/1'), '02/01');
  assert.equal(seasonRangeLabel(plan()), 'فعال از 1 اردیبهشت تا 1 آبان');
});

test('بدون فصل، تناوب سادهٔ برنامه دست‌نخورده می‌ماند', () => {
  const p = plan({ seasonStart: null, seasonEnd: null });
  assert.equal(seasonEnabled(p), false);
  assert.equal(seasonalStartMs(p, 3), p.anchorMs + 3 * DAY);
});

test('رخدادهای داخل فصل مثل تناوب عادی پیش می‌روند', () => {
  const p = plan();
  assert.equal(seasonalStartMs(p, 0), ordibehesht1);
  assert.equal(seasonalStartMs(p, 5), ordibehesht1 + 5 * DAY);
  assert.equal(occurrenceWindow(p, 2).startMs, ordibehesht1 + 2 * DAY);
});

test('شروع بیرون از فصل به اول فصل بعد منتقل می‌شود', () => {
  const winter = jalaliDateMs(1406, 10, 15, 8 * 3600000); // ۱۵ دی
  const p = plan({ anchorMs: winter });
  assert.equal(seasonContains(p, winter), false);
  assert.equal(seasonalStartMs(p, 0), jalaliDateMs(1407, 2, 1, 8 * 3600000));
});

test('پس از پایان فصل، رخداد بعدی به شروع فصل سال بعد می‌رود', () => {
  const lastDay = aban1 - DAY; // ۳۰ مهر، آخرین روز داخل فصل
  const p = plan({ anchorMs: lastDay });
  assert.equal(seasonalStartMs(p, 0), lastDay);
  assert.equal(seasonalStartMs(p, 1), jalaliDateMs(1407, 2, 1, 8 * 3600000));
  // رخداد دومِ بعد از پایان هم دوباره در فصل بعدی می‌ماند
  assert.equal(seasonalStartMs(p, 2), jalaliDateMs(1407, 2, 1, 8 * 3600000) + DAY);
});

test('ثبت «آخرین روز کار» فصل را زودتر می‌بندد و بعدی به فصل بعد می‌رود', () => {
  const lastWork = ordibehesht1 + 10 * DAY;
  const p = plan({ seasonLastWorkMs: lastWork });
  assert.equal(seasonalStartMs(p, 10), lastWork);
  assert.equal(seasonalStartMs(p, 11), jalaliDateMs(1407, 2, 1, 8 * 3600000));
});

test('فصل گذرنده از پایان سال (مبدل‌های حرارتی: اواسط آبان تا اواخر فروردین)', () => {
  const p = { anchorMs: jalaliDateMs(1406, 11, 15, 8 * 3600000), intervalValue: 1, intervalUnit: 'month', durationMinutes: 60, seasonStart: '08/15', seasonEnd: '01/31' };
  assert.equal(seasonContains(p, jalaliDateMs(1406, 12, 20, 8 * 3600000)), true); // ۲۰ آذر
  assert.equal(seasonContains(p, jalaliDateMs(1407, 1, 20, 8 * 3600000)), true);  // ۲۰ فروردین
  assert.equal(seasonContains(p, jalaliDateMs(1407, 3, 10, 8 * 3600000)), false); // ۱۰ خرداد
  const first = seasonalStartMs(p, 0);
  assert.equal(first, jalaliDateMs(1406, 11, 15, 8 * 3600000));
  const third = seasonalStartMs(p, 2);
  assert.equal(seasonContains(p, third), true);
  const after = seasonalStartMs(p, 8);
  assert.equal(seasonContains(p, after), true);
});

test('alignToSeason لحظهٔ داخل فصل را تغییر نمی‌دهد', () => {
  const t = ordibehesht1 + 30 * DAY;
  assert.equal(alignToSeason(plan(), t), t);
});

test('grouping scope: subtype, building and none', async () => {
  const { groupAssetsBy } = await import('../lib/maintenance-plan.mjs');
  const assets = [
    { AssetID: 1, Subtype: 'بلوک A', Building: 'ساختمان ۱' },
    { AssetID: 2, Subtype: 'بلوک A', Building: 'ساختمان ۲' },
    { AssetID: 3, Subtype: 'بلوک B', Building: 'ساختمان ۱' },
  ];
  const bySubtype = groupAssetsBy(assets, 'subtype');
  assert.equal(bySubtype.length, 2);
  assert.deepEqual(bySubtype[0].assets.map((a) => a.AssetID), [1, 2]);
  const byBuilding = groupAssetsBy(assets, 'building');
  assert.equal(byBuilding.length, 2);
  assert.deepEqual(byBuilding[0].assets.map((a) => a.AssetID), [1, 3]);
  assert.equal(byBuilding[0].subtype, 'ساختمان ۱');
  assert.equal(groupAssetsBy(assets, 'none').length, 0);
  assert.equal(groupAssetsBy(assets, 'ناشناخته').length, 2, 'مقدار نامعتبر به زیرنوع برمی‌گردد');
});
