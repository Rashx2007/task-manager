// Pure interval math for preventive-maintenance plans. No database calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addIntervalMs, occurrenceWindow, parseDurationMinutes, parseChecklistText, checklistDescriptionText } from '../lib/maintenance-plan.mjs';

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
test('duration parser accepts valid and rejects invalid hour/minute pairs', () => {
  assert.equal(parseDurationMinutes(1, 30), 90);
  assert.equal(parseDurationMinutes('0', '5'), 5);
  assert.equal(parseDurationMinutes(0, 0), null);
  assert.equal(parseDurationMinutes(1, 60), null);
  assert.equal(parseDurationMinutes(-1, 0), null);
});
