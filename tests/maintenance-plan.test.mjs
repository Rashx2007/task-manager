// Pure interval math for preventive-maintenance plans. No database calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addIntervalMs, occurrenceWindow, parseDurationMinutes, parseChecklistText, checklistDescriptionText, validateIntervalValue, intervalValueOptions, buildChecklistTitle, buildMaintenanceGroupTitle, groupAssetsBySubtype, cadenceLabel, isJalaliHolidayMs, isNonWorkDateMs } from '../lib/maintenance-plan.mjs';

const at = (...args) => Date.UTC(...args);
test('day and week intervals add exact multiples', () => {
  assert.equal(addIntervalMs(at(2026, 10, 1, 9, 30), 3, 2, 'day'), at(2026, 10, 7, 9, 30));
  assert.equal(addIntervalMs(at(2026, 10, 1, 9, 30), 2, 3, 'week'), at(2026, 11, 13, 9, 30));
});
test('month interval clamps the day to the target month length', () => {
  assert.equal(addIntervalMs(at(2027, 0, 31, 9, 0), 1, 1, 'month'), at(2027, 1, 28, 9, 0));
  assert.equal(addIntervalMs(at(2028, 0, 31, 9, 0), 1, 1, 'month'), at(2028, 1, 29, 9, 0));
});
test('year interval clamps leap day', () => {
  assert.equal(addIntervalMs(at(2028, 1, 29, 9, 0), 1, 1, 'year'), at(2029, 1, 28, 9, 0));
});
test('occurrence window applies duration from the computed start', () => {
  const w = occurrenceWindow({ anchorMs: at(2026, 10, 1, 9, 20), intervalValue: 1, intervalUnit: 'month', durationMinutes: 10 }, 1);
  assert.equal(w.index, 1);
  assert.equal(w.startMs, at(2026, 11, 1, 9, 20));
  assert.equal(w.endMs, at(2026, 11, 1, 9, 30));
});
test('checklist text parser handles tab rows, ordinal prefixes and header skip', () => {
  const items = parseChecklistText('ردیف\tموارد\tساعت\tوضعیت\n۱\tسطح آب\t۷، ۱۵، ۲۳\t\n۲\tفشار\t\tداخل محدوده\n۳. دمای اگزاست');
  assert.equal(items.length, 3);
  assert.equal(items[0].text, 'سطح آب');
  assert.equal(items[0].hoursText, '۷، ۱۵، ۲۳');
  assert.equal(items[1].note, 'داخل محدوده');
  assert.equal(items[2].text, 'دمای اگزاست');
  assert.ok(checklistDescriptionText(items).includes('1. سطح آب'));
});
test('hour intervals support half-hour steps and exact multiples', () => {
  assert.equal(addIntervalMs(at(2026, 10, 1, 7, 0), 1, 0.5, 'hour'), at(2026, 10, 1, 7, 30));
  assert.equal(addIntervalMs(at(2026, 10, 1, 7, 0), 3, 8, 'hour'), at(2026, 10, 2, 7, 0));
  assert.equal(addIntervalMs(at(2026, 10, 1, 7, 0), 1, 24, 'hour'), at(2026, 10, 2, 7, 0));
});
test('interval value ranges per unit', () => {
  assert.equal(validateIntervalValue(0.5, 'hour'), 0.5);
  assert.equal(validateIntervalValue(24, 'hour'), 24);
  assert.equal(validateIntervalValue(0.3, 'hour'), null);
  assert.equal(validateIntervalValue(25, 'hour'), null);
  assert.equal(validateIntervalValue(31, 'day'), 31);
  assert.equal(validateIntervalValue(32, 'day'), null);
  assert.equal(validateIntervalValue(4, 'week'), 4);
  assert.equal(validateIntervalValue(5, 'week'), null);
  assert.equal(validateIntervalValue(12, 'month'), 12);
  assert.equal(validateIntervalValue(13, 'month'), null);
  assert.equal(validateIntervalValue(5, 'year'), 5);
  assert.equal(validateIntervalValue(6, 'year'), null);
  assert.equal(intervalValueOptions('hour').length, 48);
  assert.equal(intervalValueOptions('hour')[0], 0.5);
  assert.equal(intervalValueOptions('day').length, 31);
  assert.deepEqual(intervalValueOptions('week'), [1, 2, 3, 4]);
  assert.deepEqual(intervalValueOptions('year'), [1, 2, 3, 4, 5]);
});
test('automatic checklist titles combine cadence adjective and equipment type', () => {
  assert.equal(buildChecklistTitle('دیگ بخار', 1, 'day'), 'چک‌لیست روزانه دیگ بخار');
  assert.equal(buildChecklistTitle('دیگ بخار', 3, 'month'), 'چک‌لیست سه‌ماهه دیگ بخار');
  assert.equal(buildChecklistTitle('پمپ', 1, 'week'), 'چک‌لیست هفتگی پمپ');
  assert.equal(buildChecklistTitle('پمپ', 0.5, 'hour'), 'چک‌لیست نیم‌ساعته پمپ');
  assert.equal(buildChecklistTitle('پمپ', 2, 'hour'), 'چک‌لیست دوساعته پمپ');
  assert.equal(buildChecklistTitle('پمپ', 12, 'month'), 'چک‌لیست سالانه پمپ');
  assert.equal(cadenceLabel(1, 'day'), '۱ روز');
  assert.equal(buildChecklistTitle('دیگ بخار', 1, 'day', 'دوگانه‌سوز'), 'چک‌لیست روزانه دیگ بخار (دوگانه‌سوز)');
  assert.equal(buildChecklistTitle('دیگ بخار', 1, 'day', ''), 'چک‌لیست روزانه دیگ بخار');
});
test('maintenance groups split by subtype and keep a clean title', () => {
  assert.equal(buildMaintenanceGroupTitle('چک‌لیست روزانه دیگ بخار', 'دوگانه‌سوز'), 'چک‌لیست روزانه دیگ بخار — دوگانه‌سوز');
  assert.equal(buildMaintenanceGroupTitle('وارسی', ''), 'وارسی');
  assert.equal(buildMaintenanceGroupTitle('چک‌لیست روزانه فن‌کویل — بلوک C', 'بلوک C'), 'چک‌لیست روزانه فن‌کویل — بلوک C');
  const buckets = groupAssetsBySubtype([
    { AssetID: 1, Subtype: 'دوگانه‌سوز' },
    { AssetID: 2, Subtype: 'سه‌پاس' },
    { AssetID: 3, Subtype: 'دوگانه‌سوز' },
    { AssetID: 4 },
    null,
  ]);
  assert.deepEqual(buckets.map(b => [b.subtype, b.assets.map(a => a.AssetID)]), [['دوگانه‌سوز', [1, 3]], ['سه‌پاس', [2]], ['', [4]]]);
});
test('fixed Jalali holidays and Thu/Fri are non-work dates', () => {
  // 2026-03-21 = 1405/01/01 (Nowruz)
  assert.equal(isJalaliHolidayMs(at(2026, 2, 21, 8, 0)), true);
  assert.equal(isJalaliHolidayMs(at(2026, 2, 25, 8, 0)), false);
  // 2026-11-05 is a Thursday, 2026-11-06 a Friday, 2026-11-01 a Sunday
  assert.equal(isNonWorkDateMs(at(2026, 10, 5, 8, 0)), true);
  assert.equal(isNonWorkDateMs(at(2026, 10, 6, 8, 0)), true);
  assert.equal(isNonWorkDateMs(at(2026, 10, 1, 8, 0)), false);
});
test('checklist text parser supports generalized parameter columns', () => {
  const items = parseChecklistText('ردیف\tموارد\tپارامتر\tمقدار\tتوضیح\n۱\tفشار گاز قبل از رگلاتور\tفشار\t۰٫۵ تا ۱ بار\tدر محدوده باشد\n۲\tسطح آب\tساعت\t۷، ۱۵، ۲۳\t\n۳\tبازدید چشمی فن');
  assert.equal(items.length, 3);
  assert.equal(items[0].paramName, 'فشار');
  assert.equal(items[0].paramValue, '۰٫۵ تا ۱ بار');
  assert.equal(items[0].note, 'در محدوده باشد');
  assert.equal(items[1].paramName, 'ساعت');
  assert.equal(items[1].paramValue, '۷، ۱۵، ۲۳');
  assert.equal(items[1].hoursText, null);
  assert.equal(items[2].paramName, null);
  assert.ok(checklistDescriptionText(items).includes('پارامتر: فشار: ۰٫۵ تا ۱ بار'));
});
test('legacy hour rows still parse as hours', () => {
  const items = parseChecklistText('سطح آب | 7، 15، 23 | یادداشت');
  assert.equal(items.length, 1);
  assert.equal(items[0].hoursText, '7، 15، 23');
  assert.equal(items[0].paramName, null);
});
test('duration parser accepts valid and rejects invalid hour/minute pairs', () => {
  assert.equal(parseDurationMinutes(1, 30), 90);
  assert.equal(parseDurationMinutes('0', '5'), 5);
  assert.equal(parseDurationMinutes(0, 0), null);
  assert.equal(parseDurationMinutes(1, 60), null);
  assert.equal(parseDurationMinutes(-1, 0), null);
});
