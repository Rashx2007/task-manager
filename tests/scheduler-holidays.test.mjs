// DB-registered holidays are skipped by the legacy scheduler normalizers.
// scheduler-logic is loaded through a vm harness (its './db' import is
// extensionless), following the pattern of the other service tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const context = vm.createContext({ Date, console });
const modules = new Map();
const synthetic = (key, values) => {
  if (!modules.has(key)) {
    modules.set(key, new vm.SyntheticModule(Object.keys(values), function () {
      for (const [k, v] of Object.entries(values)) this.setExport(k, v);
    }, { context, identifier: key }));
  }
  return modules.get(key);
};
const p2 = (n) => String(n).padStart(2, '0');
const scheduleLogicStub = {
  loadWorkHoursFromSettings: async () => ({}),
  formatSqlDateTime: (d) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`,
  nowWall: () => new Date(),
  timeStr: (d) => `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`,
};
const entry = new vm.SourceTextModule(
  await fs.readFile(path.join(root, 'lib/scheduler-logic.js'), 'utf8'),
  { context, identifier: path.join(root, 'lib/scheduler-logic.js') },
);
await entry.link((spec) => {
  if (spec === './db') return synthetic('db', { query: async () => [] });
  if (spec === './schedule-logic') return synthetic('schedule-logic', scheduleLogicStub);
  throw new Error('unexpected import ' + spec);
});
await entry.evaluate();
const { normalizeScheduleStart, correctDueDateTime, isHolidayWallMs } = entry.namespace;

const at = (h, m = 0) => new Date(Date.UTC(1970, 0, 1, h, m));
const wh = {
  startWork: at(8), restStart: at(13), restEnd: at(13), endWork: at(13),
  holidays: new Set(['2026-11-09']), // a Monday registered in the holidays table
};

test('a DB holiday Monday is not a work start', () => {
  assert.equal(isHolidayWallMs(Date.UTC(2026, 10, 9, 10, 0), wh), true);
  assert.equal(isHolidayWallMs(Date.UTC(2026, 10, 10, 10, 0), wh), false);
});
test('normalizeScheduleStart jumps from a holiday to the next workday start', () => {
  const out = normalizeScheduleStart(new Date(Date.UTC(2026, 10, 9, 10, 0)), wh, 1);
  assert.equal(out.getTime(), Date.UTC(2026, 10, 10, 8, 0));
});
test('resuming right after a fixed task that ends on a holiday does not place work on the holiday', () => {
  const cursor = new Date(Date.UTC(2026, 10, 9, 11, 0));
  const out = normalizeScheduleStart(cursor, wh, 1);
  assert.equal(out.getTime(), Date.UTC(2026, 10, 10, 8, 0));
});
test('correctDueDateTime also skips DB holidays', () => {
  const out = correctDueDateTime(new Date(Date.UTC(2026, 10, 9, 10, 0)), wh);
  assert.equal(out.getTime(), Date.UTC(2026, 10, 10, 8, 0));
});
