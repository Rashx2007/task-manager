import 'server-only';
import fs from 'node:fs';

// پوشهٔ پیش‌فرض پشتیبان‌گیری خود SQL Server. حساب سرویس SQL Server به این پوشه دسترسی نوشتن دارد،
// ولی معمولاً به پوشه‌های پروژه (مثل F:\Projects\DBBackups) دسترسی ندارد. فایل .bak ابتدا اینجا
// ساخته می‌شود و سپس برنامه آن را در پوشهٔ انتخابی کاربر کپی می‌کند.
export async function getSqlServerBackupDir(exec) {
  try {
    const rows = await exec(`SELECT CAST(SERVERPROPERTY(N'InstanceDefaultBackupPath') AS nvarchar(4000)) AS p`, []);
    const p = rows?.[0]?.p ? String(rows[0].p).trim() : '';
    if (!p) return '';
    try { fs.mkdirSync(p, { recursive: true }); } catch {}
    return p;
  } catch {
    return '';
  }
}

export function isSqlAccessDenied(e) {
  const text = !e ? '' : Array.isArray(e)
    ? e.map((x) => (x && (x.message || x.description)) || String(x)).join(' ')
    : (e.message || e.description || String(e));
  return /Access is denied|Operating system error 5\b|error 5\s*\(Access/i.test(text);
}

export function sqlAccessDeniedMessage(pathValue, original) {
  return `حساب سرویس SQL Server به مسیر «${pathValue}» دسترسی نوشتن/خواندن ندارد. برنامه ابتدا فایل را در پوشهٔ پیش‌فرض SQL Server می‌سازد و کپی می‌کند؛ اگر این پیام دوباره آمد، به مدیر سیستم بگویید دسترسی پوشه را برای حساب سرویس SQL Server باز کند. جزئیات خطا: ${original}`;
}
