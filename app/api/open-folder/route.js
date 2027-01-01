import { NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { query } from '@/lib/db';

// ✅ حذف کاراکترهای غیرمجاز نام پوشه (ست اول درایو دست‌نخورده می‌ماند)
const cleanSegment = (seg) => String(seg).replace(/[*?"<>|]/g, '').replace(/\s+/g, ' ').trim();
const sanitizePath = (p) =>
  String(p || '')
    .split(/[\\/]+/)
    .map((seg, i) => (i === 0 ? seg : cleanSegment(seg)))
    .filter((seg, i) => i === 0 || seg !== '')
    .join('\\');

// ✅ نزدیک‌ترین پوشهٔ والدِ موجود روی دیسک
const nearestExisting = (p) => {
  let cur = String(p || '').replace(/[\\/]+$/, '');
  while (cur && !fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return cur && fs.existsSync(cur) ? cur : null;
};

export async function POST(request) {
  try {
    const b = await request.json();
    const raw = String(b.path || '');
    if (!raw.trim()) return NextResponse.json({ success: false, error: 'مسیری ارسال نشد.' });

    const clean = sanitizePath(raw);
    const target = nearestExisting(clean) || nearestExisting(raw);
    if (!target) {
      return NextResponse.json({ success: false, error: `هیچ بخشی از این مسیر روی دیسک وجود ندارد:\n${clean}` });
    }

    // ✅ spawn بدون تکیه بر کد خروج explorer (جلوگیری از Command failed کاذب)
    const child = spawn('explorer', [target], { detached: true, stdio: 'ignore' });
    child.unref();

    return NextResponse.json({
      success: true,
      opened: target,
      adjusted: target !== clean ? clean : null,
    });
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message });
  }
}
// ---------- لینک پوشهٔ کار در گزارش روزانه (GET) ----------
const linkPage = (title, body, ok) => new NextResponse(
  `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:Tahoma,sans-serif;padding:28px;line-height:2;color:#111}
h1{font-size:17px;margin:0 0 10px;color:${ok ? '#0d7f93' : '#b3261e'}}
p{font-size:13px;margin:0 0 6px}.path{font-size:12px;color:#555;direction:ltr;text-align:right;word-break:break-word}
button{margin-top:16px;padding:8px 16px;border-radius:8px;border:0;background:#0d7f93;color:#fff;font-family:inherit;font-size:13px;cursor:pointer}</style>
</head><body><h1>${title}</h1>${body}<button type="button" onclick="window.close()">بستن</button></body></html>`,
  { status: ok ? 200 : 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
);

async function taskFolderPath(taskId) {
  const f = await query(`SELECT TOP 1 FolderPath FROM Folder_tbl WHERE TaskID = ?`, [taskId]);
  const stored = String(f[0]?.FolderPath || '').trim();
  if (stored) return stored;
  const t = await query(
    `SELECT a.FolderPath AS AssetFolder FROM Asset_Task_tbl at JOIN Asset_2_tbl a ON at.AssetID = a.AssetID WHERE at.TaskID = ?`,
    [taskId],
  );
  const assetFolder = String(t[0]?.AssetFolder || '').trim();
  if (!assetFolder) return '';
  try {
    const hit = fs.readdirSync(assetFolder, { withFileTypes: true }).find((d) => d.isDirectory() && d.name.includes(`#${taskId}`));
    if (hit) return path.join(assetFolder, hit.name);
  } catch {}
  return assetFolder;
}

export async function GET(request) {
  const taskId = Number(new URL(request.url).searchParams.get('taskId'));
  try {
    if (!Number.isFinite(taskId) || taskId <= 0) return linkPage('لینک پوشه نامعتبر است', '<p>شمارهٔ کار در لینک مشخص نیست.</p>', false);
    const stored = await taskFolderPath(taskId);
    if (!stored) return linkPage('پوشه‌ای برای این کار ثبت نشده است', `<p>برای کار ${taskId} مسیر پوشه ثبت نشده است.</p>`, false);

    const clean = sanitizePath(stored);
    const normalized = [clean, clean.replace(/[\u200b\u200c\u200d\u200e\u200f]/g, ''), clean.replace(/ي/g, 'ی').replace(/ك/g, 'ک')]
      .find((c) => c && fs.existsSync(c));
    const target = normalized || nearestExisting(clean) || nearestExisting(stored);
    if (!target) {
      return linkPage('پوشه پیدا نشد', `<p>مسیر ثبت‌شده روی این رایانه وجود ندارد.</p><p class="path">${stored}</p>`, false);
    }

    const child = spawn('explorer', [target], { detached: true, stdio: 'ignore' });
    child.unref();
    return linkPage('پوشهٔ کار باز شد', `<p>پوشهٔ ضمائم کار ${taskId} در ویندوز باز شد.</p><p class="path">${target}</p>`, true);
  } catch (e) {
    return linkPage('بازکردن پوشه ناموفق بود', `<p>${e?.message || 'خطای نامشخص'}</p>`, false);
  }
}
