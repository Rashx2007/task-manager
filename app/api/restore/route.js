// app/api/restore/route.js
import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { queryMaster } from "@/lib/db";
import { getSqlServerBackupDir, isSqlAccessDenied, sqlAccessDeniedMessage } from "@/lib/sql-backup-dir";

const ROOT = process.env.DB_BACKUP_ROOT || "F:\\(Task)\\Projects\\DBBackups";
const DB = process.env.DB_NAME || "WorkDB";

const esc = (p) => String(p).replace(/'/g, "''");

const errMsg = (e) => {
  if (!e) return "خطای نامشخص";
  if (Array.isArray(e))
    return e.map((x) => (x && (x.message || x.description)) || String(x)).join(" | ");
  if (typeof e === "string") return e;
  return e.message || e.description || JSON.stringify(e);
};

export async function POST(request) {
  let full = "";
  try {
    const body = await request.json();
    if (body.path) full = String(body.path);
    else if (body.file) full = path.join(ROOT, String(body.file));
    else return NextResponse.json({ success: false, error: "فایل یا مسیر مشخص نشده." }, { status: 400 });

    if (!full.toLowerCase().endsWith(".bak") || !fs.existsSync(full)) {
      return NextResponse.json({ success: false, error: "فایل .bak یافت نشد: " + full }, { status: 404 });
    }

    // SQL Server معمولاً به پوشه‌های کاربر دسترسی خواندن ندارد؛ فایل را موقتاً در پوشهٔ پیش‌فرض
    // پشتیبان‌گیری SQL Server کپی می‌کنیم، از همان‌جا بازگردانی می‌کنیم و سپس نسخهٔ موقت را پاک می‌کنیم.
    const stagingDir = await getSqlServerBackupDir(queryMaster);
    const useStaging = !!stagingDir && path.resolve(stagingDir).toLowerCase() !== path.resolve(path.dirname(full)).toLowerCase();
    const stagingPath = useStaging ? path.join(stagingDir, `taskmanager_restore_${Date.now()}.bak`) : full;
    if (useStaging) await fs.promises.copyFile(full, stagingPath);
    try {
      // ✅ از master اجرا می‌شود تا وضعیت SINGLE_USER هرگز اتصالِ خودِ عملیات را قطع نکند
      const batch =
        `ALTER DATABASE [${DB}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;\n` +
        `RESTORE DATABASE [${DB}] FROM DISK = '${esc(stagingPath)}' WITH REPLACE, STATS = 10;\n` +
        `ALTER DATABASE [${DB}] SET MULTI_USER;`;
      await queryMaster(batch);
    } finally {
      if (useStaging) await fs.promises.unlink(stagingPath).catch(() => {});
    }

    return NextResponse.json({ success: true, message: "بازگردانی با موفقیت انجام شد." });
  } catch (e) {
    // ✅ تلاش ایمن برای خروج از SINGLE_USER حتی اگر batch شکست خورد
    try {
      await queryMaster(`ALTER DATABASE [${DB}] SET MULTI_USER WITH ROLLBACK IMMEDIATE;`);
    } catch {}
    const msg = errMsg(e);
    const error = isSqlAccessDenied(e) ? sqlAccessDeniedMessage(full, msg) : msg;
    return NextResponse.json({ success: false, error }, { status: 500 });
  }
}