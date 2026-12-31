import { query } from './db';
const p2 = (n) => String(n).padStart(2, '0');

// Date خام msnodesqlv8 (مولفه‌های UTC = ساعت دیواری) -> رشته "YYYY-MM-DD HH:mm:ss"
export function dbToWall(v) {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}
// رشته ساعت دیواری -> Date با مولفه‌های UTC (برای محاسبات سرور)
export function wallToDate(s) {
  const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return new Date(NaN);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
}
export function nowWall() {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate(), n.getHours(), n.getMinutes(), n.getSeconds()));
}
export function formatSqlDateTime(d) {
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}
export const timeStr = (d) => `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
const parseTime = (v, def) => {
  if (v instanceof Date) return new Date(Date.UTC(1970, 0, 1, v.getUTCHours(), v.getUTCMinutes()));
  let s = v; if (!s) s = def;
  const m = String(s).match(/(\d{1,2}):(\d{2})/);
  return new Date(Date.UTC(1970, 0, 1, m ? +m[1] : 7, m ? +m[2] : 30));
};
export async function loadWorkHoursFromSettings(execute = query) {
  const rows = await execute(`SELECT StartWorkTime, restTimeStart, restTimeEnd, EndWorkTime FROM Set_tbl WHERE SetID = 1001`);
  const r = rows[0] || {};
  // ✅ پنجرهٔ رزروشدهٔ تهیهٔ گزارش روزانه پیش از پایان ساعت کاری (پیش‌فرض ۳۰ دقیقه)
  let reportMinutes = 30;
  try {
    const rr = await execute(`SELECT DailyReportMinutes FROM Set_tbl WHERE SetID = 1001`, []);
    const v = Number(rr?.[0]?.DailyReportMinutes);
    if (Number.isFinite(v) && v >= 0) reportMinutes = Math.min(240, v);
  } catch {}
  // Editable calendar holidays from the database, when that table exists.
  // Loaded once per scheduling run and carried on wh.holidays (Set of wall dates).
  const holidays = new Set();
  try {
    const hrows = await execute(`SELECT HolidayDate FROM dbo.MaintenanceHoliday_tbl WHERE IsActive = 1`, []);
    for (const h of hrows || []) {
      if (h.HolidayDate instanceof Date) holidays.add(`${h.HolidayDate.getUTCFullYear()}-${p2(h.HolidayDate.getUTCMonth() + 1)}-${p2(h.HolidayDate.getUTCDate())}`);
      else if (h.HolidayDate) holidays.add(String(h.HolidayDate).slice(0, 10));
    }
  } catch {}
  const endWorkRaw = parseTime(r.EndWorkTime, '16:00');
  const startWork = parseTime(r.StartWorkTime, '07:30');
  // پایان کار مؤثر برای چینش کارها = شروع پنجرهٔ گزارش روزانه
  let endWork = new Date(endWorkRaw.getTime() - reportMinutes * 60000);
  if (endWork.getTime() <= startWork.getTime()) endWork = endWorkRaw;
  return {
    startWork, restStart: parseTime(r.restTimeStart, '12:00'),
    restEnd: parseTime(r.restTimeEnd, '13:00'), endWork, endWorkRaw, reportMinutes,
    holidays,
  };
}