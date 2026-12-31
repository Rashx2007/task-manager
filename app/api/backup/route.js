// app/api/backup/route.js
import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { query } from "@/lib/db";
import { getSqlServerBackupDir, isSqlAccessDenied, sqlAccessDeniedMessage } from "@/lib/sql-backup-dir";

const ROOT = process.env.DB_BACKUP_ROOT || "F:\\(Task)\\Projects\\DBBackups";
const DB = process.env.DB_NAME || "WorkDB";

const esc = (p) => String(p).replace(/'/g, "''");
// SQL Server ممکن است تا لحظه‌ای پس از پایان BACKUP DATABASE فایل را قفل نگه دارد؛ کپی را چند بار با فاصله تکرار می‌کنیم.
async function copyWhenUnlocked(src, dest, attempts = 60, delayMs = 500) {
  for (let attempt = 1; ; attempt++) {
    try { await fs.promises.copyFile(src, dest); return; }
    catch (e) {
      const locked = ["EBUSY", "EPERM", "EACCES"].includes(e?.code);
      if (!locked || attempt >= attempts) throw e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
const errMsg = (e) => {
  if (!e) return "خطای نامشخص";
  if (Array.isArray(e))
    return e.map((x) => (x && (x.message || x.description)) || String(x)).join(" | ");
  if (typeof e === "string") return e;
  return e.message || e.description || JSON.stringify(e);
};

function findFile(dir, name, size, depth = 0) {
  if (depth > 3) return null;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const en of entries) {
    const full = path.join(dir, en.name);
    if (en.isFile() && en.name === name) {
      if (size == null || Number(size) === 0) return full;
      try { if (fs.statSync(full).size === Number(size)) return full; } catch {}
    }
  }
  for (const en of entries) {
    if (!en.isDirectory()) continue;
    const r = findFile(path.join(dir, en.name), name, size, depth + 1);
    if (r) return r;
  }
  return null;
}
function findDir(dir, name, depth = 0) {
  if (depth > 3) return null;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const en of entries) {
    if (!en.isDirectory()) continue;
    if (en.name === name) return path.join(dir, en.name);
    const r = findDir(path.join(dir, en.name), name, depth + 1);
    if (r) return r;
  }
  return null;
}

export async function GET(request) {
  const sp = new URL(request.url).searchParams;
  try {
    const resolve = sp.get("resolve");
    if (resolve) {
      const full = findFile(ROOT, resolve, sp.get("size"));
      return full
        ? NextResponse.json({ success: true, full })
        : NextResponse.json({ success: false, error: "فایل زیر ریشهٔ پشتیبان‌ها پیدا نشد." }, { status: 404 });
    }
    const resolveDir = sp.get("resolveDir");
    if (resolveDir) {
      const full = findDir(ROOT, resolveDir);
      return full
        ? NextResponse.json({ success: true, full })
        : NextResponse.json({ success: false, error: "پوشه زیر ریشهٔ پشتیبان‌ها پیدا نشد." }, { status: 404 });
    }
    const root = sp.get("root") || ROOT;
    if (!fs.existsSync(root)) return NextResponse.json({ success: true, files: [], root });
    const files = fs
      .readdirSync(root)
      .filter((f) => f.toLowerCase().endsWith(".bak"))
      .map((f) => {
        let size = 0, mtime = "";
        try { const st = fs.statSync(path.join(root, f)); size = st.size; mtime = st.mtimeMs; } catch {}
        return { name: f, size, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime);
    return NextResponse.json({ success: true, files, root });
  } catch (e) {
    return NextResponse.json({ success: false, error: errMsg(e) }, { status: 500 });
  }
}

export async function POST(request) {
  let dir = ROOT;
  try {
    const { folder } = await request.json();
    dir = folder && String(folder).trim() ? String(folder).trim() : ROOT;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const now = new Date();
    const p = (n) => String(n).padStart(2, "0");
    const name = `${DB}_${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}.bak`;
    const full = path.join(dir, name);
    // SQL Server فایل را در پوشهٔ پیش‌فرض خودش می‌سازد (که حساب سرویس به آن دسترسی دارد) و سپس
    // برنامه آن را در پوشهٔ انتخابی کاربر کپی می‌کند؛ این‌طور خطای «Access is denied» رخ نمی‌دهد.
    const stagingDir = await getSqlServerBackupDir(query);
    const useStaging = !!stagingDir && path.resolve(stagingDir).toLowerCase() !== path.resolve(dir).toLowerCase();
    const sqlPath = useStaging ? path.join(stagingDir, `taskmanager_${DB}_${now.getTime()}.bak`) : full;
    try {
      await query(`BACKUP DATABASE [${DB}] TO DISK = '${esc(sqlPath)}' WITH INIT, STATS = 10;`);
      if (useStaging) {
        await copyWhenUnlocked(sqlPath, full);
        await fs.promises.unlink(sqlPath).catch(() => {});
      }
    } catch (inner) {
      if (useStaging) await fs.promises.unlink(sqlPath).catch(() => {});
      throw inner;
    }
    return NextResponse.json({ success: true, file: name, full });
  } catch (e) {
    const msg = errMsg(e);
    const error = isSqlAccessDenied(e) ? sqlAccessDeniedMessage(dir, msg) : msg;
    return NextResponse.json({ success: false, error }, { status: 500 });
  }
}