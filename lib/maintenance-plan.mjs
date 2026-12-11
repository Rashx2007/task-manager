// Pure interval math for preventive-maintenance (PM) plans. No DB, no timers.
export const INTERVAL_UNITS = ['day', 'week', 'month', 'year'];
export const INTERVAL_UNIT_LABELS = { day: 'روز', week: 'هفته', month: 'ماه', year: 'سال' };

const DAY_MS = 86400000;
function daysInMonthUTC(year, month) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}
export function addIntervalMs(anchorMs, steps, value, unit) {
  const total = steps * value;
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
  const startMs = addIntervalMs(plan.anchorMs, index, plan.intervalValue, plan.intervalUnit);
  return { index, startMs, endMs: startMs + plan.durationMinutes * 60000 };
}
// Parses pasted/imported checklist rows. One item per line:
//   متن مورد | ساعت‌ها | توضیح        (tab, semicolon or comma separated)
//   ردیف | متن مورد | ساعت‌ها | وضعیت/توضیح   (leading ordinal is dropped)
export function parseChecklistText(text) {
  const items = [];
  for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const delim = line.includes('\t') ? '\t' : line.includes(';') ? ';' : line.includes(',') ? ',' : null;
    const cells = (delim ? line.split(delim) : [line]).map(c => c.trim().replace(/^["']|["']$/g, ''));
    if (!items.length && cells.some(c => /موارد|رديف|ردیف|شرح|مورد/.test(c)) && !/\d/.test(cells[0] || '')) continue;
    let itemText = '', hoursText = null, note = null;
    const firstAscii = String(cells[0] || '').replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    if (cells.length === 1) itemText = cells[0].replace(/^[۰-۹٠-٩\d]+[.)]?\s+/, '');
    else if (/^\d+[.)]?$/.test(firstAscii.trim())) { itemText = cells[1] || ''; hoursText = cells[2] || null; note = cells[3] || null; }
    else { itemText = cells[0]; hoursText = cells[1] || null; note = cells[2] || null; }
    if (!itemText) continue;
    items.push({ ordinal: items.length + 1, text: itemText, hoursText: hoursText || null, note: note || null });
  }
  return items;
}
export function checklistDescriptionText(items) {
  return (items || []).map((it, i) => {
    const head = `${it.ordinal ?? i + 1}. ${it.text}`;
    const parts = [head];
    if (it.hoursText) parts.push(`ساعت: ${it.hoursText}`);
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
