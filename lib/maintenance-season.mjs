// سازوکار فصلی برنامهٔ نگهداشت: هر برنامه می‌تواند فقط در بازه‌ای از سال شمسی فعال باشد
// (مثلاً چیلر و برج خنک‌کننده از اوایل اردیبهشت تا اوایل آبان).
// پایان فصل قطعی نیست؛ کاربر «آخرین روز کار» را ثبت می‌کند و از آن پس رخداد بعدی
// به شروع فصل بعد منتقل می‌شود.
import { addIntervalMs } from './maintenance-plan.mjs';

const DAY_MS = 86400000;

// «MM/DD» شمسی؛ مثلاً «02/01» = اول اردیبهشت.
export function parseSeasonMonthDay(value) {
  const s = String(value ?? '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!m) return null;
  const month = Number(m[1]), day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { month, day };
}
export function formatSeasonMonthDay(value) {
  const md = typeof value === 'string' ? parseSeasonMonthDay(value) : value;
  if (!md) return '';
  return `${String(md.month).padStart(2, '0')}/${String(md.day).padStart(2, '0')}`;
}
function jalaliParts(ms) {
  const parts = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
  const get = (t) => parts.find((x) => x.type === t)?.value || '';
  return { year: Number(get('year')), month: Number(get('month')), day: Number(get('day')) };
}
// شمارهٔ ترتیبی تقریبی برای همگرایی تبدیل تاریخ؛ فقط برای مقایسه و پرش روز لازم است.
const ordinalOf = (y, m, d) => y * 372 + m * 31 + d;
// لحظهٔ دیواری یک تاریخ شمسی با ساعتِ داده‌شده (میلیی‌ثانیه‌های داخل روز).
export function jalaliDateMs(year, month, day, timeOfDayMs = 0) {
  let guess = Date.UTC(year + 621, month - 1, day) + timeOfDayMs;
  for (let i = 0; i < 12; i++) {
    const p = jalaliParts(guess);
    if (p.year === year && p.month === month && p.day === day) return guess;
    const diff = ordinalOf(year, month, day) - ordinalOf(p.year, p.month, p.day);
    if (!diff) return guess;
    guess += diff * DAY_MS;
  }
  return guess;
}
const seasonEnds = (plan) => ({
  start: parseSeasonMonthDay(plan?.seasonStart ?? plan?.SeasonStartMonthDay),
  end: parseSeasonMonthDay(plan?.seasonEnd ?? plan?.SeasonEndMonthDay),
});
const lastWorkOf = (plan) => {
  const raw = plan?.seasonLastWorkMs ?? plan?.SeasonLastWorkMs ?? null;
  if (raw == null) return null;
  const ms = typeof raw === 'number' ? raw : new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : null;
};
export function seasonEnabled(plan) {
  const { start, end } = seasonEnds(plan);
  return !!(start && end);
}
export function seasonContains(plan, ms) {
  const { start, end } = seasonEnds(plan);
  if (!start || !end) return true;
  const p = jalaliParts(ms);
  const key = p.month * 100 + p.day, s = start.month * 100 + start.day, e = end.month * 100 + end.day;
  return s > e ? (key >= s || key < e) : (key >= s && key < e);
}
function nextSeasonStartMs(ms, start) {
  const p = jalaliParts(ms);
  const timeOfDay = ms - Math.floor(ms / DAY_MS) * DAY_MS;
  for (const y of [p.year, p.year + 1, p.year + 2]) {
    const cand = jalaliDateMs(y, start.month, start.day, timeOfDay);
    if (cand >= ms) return cand;
  }
  return ms;
}
// اگر لحظه‌ای بیرون از فصل کاری باشد (یا فصلش با ثبت «آخرین روز کار» بسته شده باشد)،
// به شروع فصلِ بعد منتقل می‌شود؛ در غیر این صورت بدون تغییر برمی‌گردد.
export function alignToSeason(plan, ms) {
  const { start, end } = seasonEnds(plan);
  if (!start || !end) return ms;
  const s = start.month * 100 + start.day, e = end.month * 100 + end.day;
  const wrap = s > e;
  const last = lastWorkOf(plan);
  let t = ms;
  for (let guard = 0; guard < 6; guard++) {
    const p = jalaliParts(t);
    const key = p.month * 100 + p.day;
    const inside = wrap ? (key >= s || key < e) : (key >= s && key < e);
    if (!inside) { t = nextSeasonStartMs(t, start); continue; }
    if (last != null) {
      const seasonYear = key >= s ? p.year : p.year - 1;
      const lp = jalaliParts(last);
      const lastKey = lp.month * 100 + lp.day;
      const lastSeasonYear = lastKey >= s ? lp.year : lp.year - 1;
      if (lastSeasonYear === seasonYear && t > last + DAY_MS - 1) { t = nextSeasonStartMs(t, start); continue; }
    }
    return t;
  }
  return t;
}
// شروع رخداد با شمارهٔ index با درنظرگرفتن فصل کاری؛ بدون فصل همان تناوب سادهٔ برنامه است.
export function seasonalStartMs(plan, index) {
  const { start, end } = seasonEnds(plan);
  if (!start || !end) return addIntervalMs(plan.anchorMs, index, plan.intervalValue, plan.intervalUnit);
  let t = alignToSeason(plan, plan.anchorMs);
  for (let i = 0; i < index; i++) t = alignToSeason(plan, addIntervalMs(t, 1, plan.intervalValue, plan.intervalUnit));
  return t;
}
const MONTH_NAMES = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
export function seasonRangeLabel(plan) {
  const { start, end } = seasonEnds(plan);
  if (!start || !end) return '';
  return `فعال از ${start.day} ${MONTH_NAMES[start.month - 1]} تا ${end.day} ${MONTH_NAMES[end.month - 1]}`;
}
