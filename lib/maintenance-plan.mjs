// Pure interval math for preventive-maintenance (PM) plans. No DB, no timers.
import { seasonalStartMs } from './maintenance-season.mjs';
export const INTERVAL_UNITS = ['hour', 'day', 'week', 'month', 'year'];
// برچسب نمایشی وقتی نوع دستگاه زیرنوع ندارد یا دستگاه بدون زیرنوع است.
export const NO_SUBTYPE_LABEL = 'بدون زیرنوع';
// برچسب نمایشی زیرنوع؛ خالی یعنی «همه زیرانواع».
export function subtypeLabel(subtype, hasSubtypes = true) {
  const s = String(subtype ?? '').trim();
  if (s) return s;
  return hasSubtypes ? 'همه زیرانواع' : NO_SUBTYPE_LABEL;
}
export const INTERVAL_UNIT_LABELS = { hour: 'ساعت', day: 'روز', week: 'هفته', month: 'ماه', year: 'سال' };

// مقادیر قابل انتخاب تناوب برای هر واحد (ساعت: نیم‌ساعته تا ۲۴ ساعت با گام ۰٫۵).
export function intervalValueOptions(unit) {
  if (unit === 'hour') return Array.from({ length: 48 }, (_, i) => (i + 1) / 2);
  if (unit === 'day') return Array.from({ length: 31 }, (_, i) => i + 1);
  if (unit === 'week') return [1, 2, 3, 4];
  if (unit === 'month') return Array.from({ length: 12 }, (_, i) => i + 1);
  if (unit === 'year') return [1, 2, 3, 4, 5];
  return [];
}
// مقدار معتبر تناوب را برمی‌گرداند؛ در غیر این صورت null.
export function validateIntervalValue(value, unit) {
  const v = Number(value);
  if (!Number.isFinite(v)) return null;
  if (unit === 'hour') return v >= 0.5 && v <= 24 && Number.isInteger(v * 2) ? v : null;
  if (!Number.isInteger(v)) return null;
  if (unit === 'day') return v >= 1 && v <= 31 ? v : null;
  if (unit === 'week') return v >= 1 && v <= 4 ? v : null;
  if (unit === 'month') return v >= 1 && v <= 12 ? v : null;
  if (unit === 'year') return v >= 1 && v <= 5 ? v : null;
  return null;
}
const faNum = (v) => {
  const s = String(v);
  return (Number.isInteger(Number(s)) ? String(Math.trunc(Number(s))) : s)
    .replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]).replace('.', '٫');
};
// صفت تناوب برای عنوان خودکار چک‌لیست؛ مثلاً روزانه، سه‌ماهه، دوساعته.
export function cadenceAdjective(value, unit) {
  const v = Number(value);
  if (unit === 'hour') {
    const m = { 0.5: 'نیم‌ساعته', 1: 'ساعتی', 2: 'دوساعته', 3: 'سه‌ساعته', 4: 'چهارساعته', 5: 'پنج‌ساعته', 6: 'شش‌ساعته', 7: 'هفت‌ساعته', 8: 'هشت‌ساعته', 9: 'نه‌ساعته', 10: 'ده‌ساعته', 11: 'یازده‌ساعته', 12: 'دوازده‌ساعته', 24: 'روزانه' };
    return m[v] || `${faNum(v)} ساعته`;
  }
  if (unit === 'day') {
    const m = { 1: 'روزانه', 2: 'دوروزه', 3: 'سه‌روزه', 4: 'چهارروزه', 5: 'پنج‌روزه', 6: 'شش‌روزه', 7: 'هفته‌ای', 14: 'دوهفته‌ای', 21: 'سه‌هفته‌ای', 28: 'چهار‌هفته‌ای' };
    return m[v] || `${faNum(v)} روزه`;
  }
  if (unit === 'week') {
    const m = { 1: 'هفتگی', 2: 'دوهفته‌ای', 3: 'سه‌هفته‌ای', 4: 'چهار‌هفته‌ای' };
    return m[v] || `${faNum(v)} هفته‌ای`;
  }
  if (unit === 'month') {
    const m = { 1: 'ماهانه', 2: 'دوماهه', 3: 'سه‌ماهه', 4: 'چهارماهه', 5: 'پنج‌ماهه', 6: 'شش‌ماهه', 7: 'هفت‌ماهه', 8: 'هشت‌ماهه', 9: 'نه‌ماهه', 10: 'ده‌ماهه', 11: 'یازده‌ماهه', 12: 'سالانه' };
    return m[v] || `${faNum(v)} ماهه`;
  }
  if (unit === 'year') {
    const m = { 1: 'سالانه', 2: 'دوساله', 3: 'سه‌ساله', 4: 'چهارساله', 5: 'پنج‌ساله' };
    return m[v] || `${faNum(v)} ساله`;
  }
  return '';
}
// عنوان خودکار چک‌لیست از ترکیب نوع دستگاه، زیرنوع (در صورت وجود) و تناوب ساخته می‌شود.
export function buildChecklistTitle(equipmentType, value, unit, equipmentSubtype) {
  const type = String(equipmentType || '').trim().replace(/\s+/g, ' ');
  const subtype = String(equipmentSubtype || '').trim().replace(/\s+/g, ' ');
  const base = `چک‌لیست ${cadenceAdjective(value, unit)} ${type}`.trim();
  return subtype ? `${base} (${subtype})` : base;
}
// عنوان گروه رخدادهای نگهداشت؛ با زیرنوع، گروه همان زیرنوع را نشان می‌دهد.
export function buildMaintenanceGroupTitle(planTitle, equipmentSubtype) {
  const title = String(planTitle || '').trim();
  const subtype = String(equipmentSubtype || '').trim();
  // اگر عنوان برنامه خودش زیرنوع را در پایان دارد (مثل «… — بلوک A»)، دوباره تکرار نمی‌شود.
  if (subtype && title.endsWith(` — ${subtype}`)) return title.slice(0, 200);
  // TaskGroup.Title حداکثر ۲۰۰ نویسه است.
  return (subtype ? `${title} — ${subtype}` : title).slice(0, 200);
}
// تقسیم دستگاه‌های یک نوع به گروه‌های جدا بر اساس زیرنوع؛ ترتیب ورودی حفظ می‌شود.
export function groupAssetsBySubtype(assets) {
  const buckets = new Map();
  for (const asset of assets || []) {
    if (!asset) continue;
    const subtype = String(asset.Subtype ?? asset.subtype ?? '').trim();
    if (!buckets.has(subtype)) buckets.set(subtype, { subtype, assets: [] });
    buckets.get(subtype).assets.push(asset);
  }
  return [...buckets.values()];
}
// گروه‌بندی دستگاه‌های یک رخداد: بر اساس زیرنوع (پیش‌فرض)، بر اساس ساختمان، یا بدون گروه.
export const GROUP_SCOPES = ['subtype', 'building', 'none'];
export const NO_BUILDING_LABEL = 'بدون ساختمان';
export function normalizeGroupScope(scope) {
  const s = String(scope ?? '').trim();
  return GROUP_SCOPES.includes(s) ? s : 'subtype';
}
export function groupAssetsBy(assets, scope) {
  const mode = normalizeGroupScope(scope);
  if (mode === 'none') return [];
  if (mode === 'building') {
    const buckets = new Map();
    for (const asset of assets || []) {
      if (!asset) continue;
      const building = String(asset.Building ?? asset.building ?? '').trim() || NO_BUILDING_LABEL;
      if (!buckets.has(building)) buckets.set(building, { subtype: building, assets: [] });
      buckets.get(building).assets.push(asset);
    }
    return [...buckets.values()];
  }
  return groupAssetsBySubtype(assets);
}
// برچسب نمایشی تناوب؛ مثلاً «۱ روز» یا «۰٫۵ ساعت».
export function cadenceLabel(value, unit) {
  return `${faNum(value)} ${INTERVAL_UNIT_LABELS[unit] || unit || ''}`.trim();
}
// تعطیلات رسمی با تاریخ ثابت شمسی (ماه/روز). تعطیلات متغیر قمری (مانند عید فطر)
// تاریخ ثابت شمسی ندارند و در این فهرست نیامده‌اند.
export const FIXED_JALALI_HOLIDAYS = new Set(['01/01', '01/02', '01/03', '01/04', '01/12', '01/13', '03/14', '03/15', '11/22', '12/29', '12/30']);
// ماه/روز شمسی یک لحظهٔ دیواری (UTC) به صورت «MM/DD».
export function jalaliMonthDay(ms) {
  const parts = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
  const get = (t) => parts.find((x) => x.type === t)?.value || '';
  return { year: get('year'), monthDay: `${get('month')}/${get('day')}` };
}
export function isJalaliHolidayMs(ms) {
  try { return FIXED_JALALI_HOLIDAYS.has(jalaliMonthDay(ms).monthDay); } catch { return false; }
}
// روز غیرکاری: پنجشنبه و جمعه (همان قاعدهٔ موجود برنامه) یا تعطیل رسمی ثابت شمسی.
export function isNonWorkDateMs(ms) {
  const w = new Date(ms).getUTCDay();
  return w === 4 || w === 5 || isJalaliHolidayMs(ms);
}

const DAY_MS = 86400000;
function daysInMonthUTC(year, month) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}
export function addIntervalMs(anchorMs, steps, value, unit) {
  const total = steps * value;
  if (unit === 'hour') return anchorMs + Math.round(total * 3600000);
  if (unit === 'day') return anchorMs + total * DAY_MS;
  if (unit === 'week') return anchorMs + total * 7 * DAY_MS;
  const d = new Date(anchorMs);
  if (unit === 'month') {
    const monthIndex = d.getUTCFullYear() * 12 + d.getUTCMonth() + total;
    const y = Math.floor(monthIndex / 12), m = monthIndex % 12;
    const day = Math.min(d.getUTCDate(), daysInMonthUTC(y, m));
    return Date.UTC(y, m, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  }
  if (unit === 'year') {
    const y = d.getUTCFullYear() + total, m = d.getUTCMonth();
    const day = Math.min(d.getUTCDate(), daysInMonthUTC(y, m));
    return Date.UTC(y, m, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  }
  throw new Error('INVALID_INTERVAL_UNIT');
}
export function occurrenceWindow(plan, index) {
  const startMs = seasonalStartMs(plan, index);
  return { index, startMs, endMs: startMs + plan.durationMinutes * 60000 };
}
// Parses pasted/imported checklist rows. One item per line, tab/semicolon/comma
// separated. Supported column layouts:
//   متن مورد                                   (one cell)
//   متن مورد | ساعت‌ها | توضیح                  (legacy, hours column)
//   ردیف | متن مورد | ساعت‌ها | وضعیت/توضیح      (legacy with ordinal)
//   متن مورد | پارامتر | مقدار | توضیح          (generalized parameters)
//   ردیف | متن مورد | پارامتر | مقدار | توضیح
// The generalized layout is detected when the parameter cell is not an hour
// list; an hour list keeps the legacy ساعت behaviour for compatibility.
const isHourList = (s) => /^[\d۰-۹][\d۰-۹:.,،\s\-–/]*$/.test(String(s || '').trim());
export function parseChecklistText(text) {
  const items = [];
  for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const delim = line.includes('\t') ? '\t' : line.includes('|') ? '|' : line.includes(';') ? ';' : line.includes(',') ? ',' : null;
    const cells = (delim ? line.split(delim) : [line]).map(c => c.trim().replace(/^["']|["']$/g, ''));
    if (!items.length && cells.some(c => /موارد|رديف|ردیف|شرح|مورد/.test(c)) && !/\d/.test(cells[0] || '')) continue;
    let itemText = '', hoursText = null, paramName = null, paramValue = null, note = null;
    const firstAscii = String(cells[0] || '').replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    const hasOrdinal = cells.length > 1 && /^\d+[.)]?$/.test(firstAscii.trim());
    const body = hasOrdinal ? cells.slice(1) : cells;
    if (body.length === 1) itemText = body[0].replace(/^[۰-۹٠-٩\d]+[.)]?\s+/, '');
    else if (body.length === 2) { itemText = body[0]; hoursText = body[1] || null; }
    else if (body.length === 3) {
      // Legacy [مورد | ساعت‌ها | توضیح] unless the middle cell is clearly a
      // parameter name followed by a value (heuristic: a named parameter
      // normally contains letters beyond a tiny hour list).
      itemText = body[0]; hoursText = body[1] || null; note = body[2] || null;
      if (body[1] && !isHourList(body[1]) && /[^\d\s:.,،\-–/]/.test(body[1]) && body[2] && isHourList(body[2])) {
        paramName = body[1]; paramValue = body[2]; hoursText = null; note = null;
      }
    } else {
      // 4+ cells: generalized [مورد | پارامتر | مقدار | توضیح] unless the
      // parameter-position cell is an hour list (legacy with ordinal).
      if (isHourList(body[1]) && body.length === 4) {
        itemText = body[0]; hoursText = body[1] || null; note = body[3] || null;
      } else {
        itemText = body[0]; paramName = body[1] || null; paramValue = body[2] || null;
        hoursText = null; note = body.slice(3).join(' | ') || null;
      }
    }
    if (!itemText) continue;
    items.push({
      ordinal: items.length + 1, text: itemText,
      hoursText: hoursText || null,
      paramName: paramName || null, paramValue: paramValue || null,
      note: note || null,
    });
  }
  return items;
}
export function checklistDescriptionText(items) {
  return (items || []).map((it, i) => {
    const head = `${it.ordinal ?? i + 1}. ${it.text}`;
    const parts = [head];
    const paramName = it.paramName ?? it.ParameterName ?? null;
    const paramValue = it.paramValue ?? it.ParameterValue ?? null;
    if (paramName || paramValue) parts.push(`پارامتر: ${paramName || ''}${paramValue ? `: ${paramValue}` : ''}`.replace('پارامتر: :', 'پارامتر:'));
    else if (it.hoursText) parts.push(`ساعت: ${it.hoursText}`);
    if (it.note) parts.push(String(it.note));
    return parts.join(' — ');
  }).join('\n');
}
export function parseDurationMinutes(hours, minutes) {
  const h = Number(hours ?? 0), m = Number(minutes ?? 0);
  if (!Number.isSafeInteger(h) || !Number.isSafeInteger(m) || h < 0 || m < 0 || m > 59) return null;
  const total = h * 60 + m;
  return total >= 1 && total <= 43200 ? total : null;
}
