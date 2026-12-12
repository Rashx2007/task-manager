import { NextResponse } from 'next/server';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Opens a project folder/file in Windows Explorer on the server machine.
// Browsers block file:// links from http pages, so the click goes through
// the server instead. Only fixed, allow-listed targets under the project
// root are accepted — never an arbitrary path from the query string.
const TARGETS = {
  guide: { relative: path.join('docs', 'migrations.md'), select: true },
  migrations: { relative: path.join('database', 'migrations'), select: false },
  backups: { relative: path.join('database', 'backups'), select: false },
};

export async function GET(request) {
  const target = new URL(request.url).searchParams.get('target');
  const cfg = TARGETS[target];
  if (!cfg) return NextResponse.json({ success: false, error: 'مسیر درخواستی معتبر نیست.' }, { status: 400 });
  if (process.platform !== 'win32') {
    return NextResponse.json({ success: false, error: 'بازکردن پوشه فقط روی ویندوز پشتیبانی می‌شود؛ مسیرها را در متن راهنما ببینید.' }, { status: 501 });
  }
  const root = process.cwd();
  const full = path.join(root, cfg.relative);
  try {
    if (!cfg.select) await fs.mkdir(full, { recursive: true }).catch(() => {});
    const args = cfg.select ? ['/select,', full] : [full];
    const child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return NextResponse.json({ success: true, path: full }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return NextResponse.json({ success: false, error: err?.message || String(err) }, { status: 500 });
  }
}
