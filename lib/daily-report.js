// گزارش کار روزانه: داده‌های روز + متن خلاصه + نمودار + خروجی PDF/Word
// تمام محاسبات روی «ساعت دیواری» است؛ داده‌های TimeDate_tbl/Follow_tbl به‌صورت UTC-components ذخیره می‌شوند.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { query } from './db';
import { createCanvas } from './png';
import { isCentral } from './assetRules';

const p2 = (n) => String(n).padStart(2, '0');
const toSql = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;

// بازهٔ یک روز محلی (شمسی/دیواری) — خروجی: 'YYYY-MM-DD HH:mm:ss'
export function dayRange(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const base = m ? new Date(+m[1], +m[2] - 1, +m[3], 0, 0, 0) : new Date();
  base.setHours(0, 0, 0, 0);
  const end = new Date(base.getTime() + 86400000 - 1000);
  return { startSql: toSql(base), endSql: toSql(end), start: base, end };
}

const faDate = (d) => new Intl.DateTimeFormat('fa-IR-u-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const faWeekday = (d) => new Intl.DateTimeFormat('fa-IR', { weekday: 'long' }).format(d);
const faTime = (v) => {
  if (!v) return '-';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '-';
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
};

export async function getDailyReportData(dateStr) {
  const { startSql, endSql, start } = dayRange(dateStr);

  const done = await query(
    `SELECT tsk.TaskID, tsk.TaskTtl, tsk.EndDateTime, asset.AssetName, asset.AssetNumber, asset.Building, asset.Location, fld.FolderPath
     FROM Tsk_tbl tsk
     LEFT JOIN Asset_Task_tbl atk ON tsk.TaskID = atk.TaskID
     LEFT JOIN Asset_2_tbl asset ON atk.AssetID = asset.AssetID
     OUTER APPLY (SELECT TOP 1 FolderPath FROM Folder_tbl WHERE TaskID = tsk.TaskID) fld
     WHERE tsk.Complited = 1 AND tsk.EndDateTime >= ? AND tsk.EndDateTime <= ?
     ORDER BY tsk.EndDateTime`, [startSql, endSql]);

  const follows = await query(
    `SELECT f.FollowID, f.TaskID, f.Description, f.DueDateTime, tsk.TaskTtl, asset.AssetName, asset.AssetNumber, asset.Building, asset.Block, asset.Floor, asset.Location, fld.FolderPath
     FROM Follow_tbl f
     LEFT JOIN Tsk_tbl tsk ON f.TaskID = tsk.TaskID
     LEFT JOIN Asset_Task_tbl atk ON tsk.TaskID = atk.TaskID
     LEFT JOIN Asset_2_tbl asset ON atk.AssetID = asset.AssetID
     OUTER APPLY (SELECT TOP 1 FolderPath FROM Folder_tbl WHERE TaskID = f.TaskID) fld
     WHERE f.DueDateTime >= ? AND f.DueDateTime <= ?
     ORDER BY f.DueDateTime`, [startSql, endSql]);

  const created = await query(
    `SELECT COUNT(*) AS c FROM Tsk_tbl WHERE Submit_Date >= ? AND Submit_Date <= ?`, [startSql, endSql]);

  const open = await query(
    `SELECT tsk.TaskID, tsk.TaskTtl, td.DueDateTime, asset.AssetName, asset.Building, fld.FolderPath
     FROM TimeDate_tbl td
     JOIN Tsk_tbl tsk ON td.TaskID = tsk.TaskID
     LEFT JOIN Asset_Task_tbl atk ON tsk.TaskID = atk.TaskID
     LEFT JOIN Asset_2_tbl asset ON atk.AssetID = asset.AssetID
     OUTER APPLY (SELECT TOP 1 FolderPath FROM Folder_tbl WHERE TaskID = tsk.TaskID) fld
     WHERE td.DueDateTime >= ? AND td.DueDateTime <= ? AND tsk.Complited < 1
     ORDER BY td.DueDateTime`, [startSql, endSql]);

  const byBuilding = new Map();
  for (const r of done) {
    const k = (r.Building || '').trim() || 'نامشخص';
    byBuilding.set(k, (byBuilding.get(k) || 0) + 1);
  }
  const buildings = [...byBuilding.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const totalDone = done.length;
  const totalFollows = follows.length;
  const newCount = Number(created[0]?.c || 0);
  const openCount = open.length;

  const sentences = [];
  sentences.push(
    `در ${faWeekday(start)} ${faDate(start)}، ${totalDone ? `${totalDone} کار به پایان رسید` : 'کاری به پایان نرسید'} و ${totalFollows ? `${totalFollows} پیگیری ثبت شد` : 'پیگیری تازه‌ای ثبت نشد'}.`,
  );
  if (newCount) sentences.push(`در همین روز ${newCount} کار جدید در سامانه ثبت شد.`);
  if (buildings.length) sentences.push(`بیشترین فعالیت این روز در «${buildings[0].name}» بود (${buildings[0].count} کار).`);
  if (openCount) sentences.push(`${openCount} کار دیگر برای همین روز در نظر گرفته شده بود که هنوز باز است.`);

  return {
    dateLabel: faDate(start),
    weekday: faWeekday(start),
    isoDate: `${start.getFullYear()}-${p2(start.getMonth() + 1)}-${p2(start.getDate())}`,
    done: done.map((r) => ({
      taskId: r.TaskID, title: r.TaskTtl || '-', asset: r.AssetName || '-', number: r.AssetNumber ?? '-',
      building: r.Building || '-', time: faTime(r.EndDateTime), folder: r.FolderPath || '',
    })),
    follows: follows.map((r) => ({
      taskId: r.TaskID, title: r.TaskTtl || '-', asset: r.AssetName || '-',
      building: r.Building || '-', time: faTime(r.DueDateTime), folder: r.FolderPath || '',
      number: r.AssetNumber ?? '', block: r.Block || '', floor: r.Floor ?? '', location: r.Location || '',
      description: String(r.Description || '').replace(/\s+/g, ' ').trim(),
    })),
    open: open.map((r) => ({ taskId: r.TaskID, title: r.TaskTtl || '-', asset: r.AssetName || '-', building: r.Building || '-', time: faTime(r.DueDateTime), folder: r.FolderPath || '' })),
    buildings,
    totals: { done: totalDone, follows: totalFollows, created: newCount, open: openCount },
    sentences,
  };
}

const BAR_COLORS = [
  [13, 127, 147], [192, 86, 33], [46, 125, 50], [106, 61, 154],
  [173, 20, 87], [2, 119, 189], [121, 85, 72], [63, 81, 181],
];

// نمودار میله‌ای افقی (PNG) — بدون متن؛ برچسب‌ها در HTML کنار تصویر می‌آیند.
export function buildChartPng(items) {
  const rows = (items || []).slice(0, 8);
  const W = 760;
  const rowH = 42;
  const H = Math.max(80, rows.length * rowH + 20);
  const canvas = createCanvas(W, H, [255, 255, 255, 255]);
  const max = Math.max(1, ...rows.map((r) => r.count));
  const left = 0;
  const avail = W - left - 120;
  rows.forEach((r, i) => {
    const y = 12 + i * rowH;
    const w = Math.max(6, Math.round((r.count / max) * avail));
    canvas.fill(left, y, avail, 26, [235, 238, 240, 255]);
    canvas.fill(left, y, w, 26, [...BAR_COLORS[i % BAR_COLORS.length], 255]);
  });
  return canvas.toPng();
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ستون «لینک پوشه» در جدول‌های بالای گزارش: لینک کلیک‌شدنی به پوشهٔ ضمائم همان کار
const folderTail = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');
const folderHref = (p) => `file:///${String(p || '').replace(/\\/g, '/').replace(/^\/+/, '')}`.replace(/ /g, '%20');
const folderCell = (folder) => {
  const p = String(folder || '').trim();
  if (!p) return { html: '' };
  return { html: `<a class="fld" href="${esc(folderHref(p))}" title="${esc(p)}">${esc(folderTail(p))}</a>` };
};
const cellHtml = (c) => (c && typeof c === 'object' ? String(c.html ?? '') : esc(c));
const folderHead = (prose) => (prose ? [] : ['لینک پوشه']);

function fontFaceCss() {
  try {
    const dir = path.join(process.cwd(), 'node_modules', 'vazirmatn', 'fonts', 'webfonts');
    const regular = fs.readFileSync(path.join(dir, 'Vazirmatn-Regular.woff2')).toString('base64');
    const bold = fs.readFileSync(path.join(dir, 'Vazirmatn-Bold.woff2')).toString('base64');
    return `@font-face{font-family:'Vazirmatn';font-style:normal;font-weight:400;src:url(data:font/woff2;base64,${regular}) format('woff2');}
@font-face{font-family:'Vazirmatn';font-style:normal;font-weight:700;src:url(data:font/woff2;base64,${bold}) format('woff2');}`;
  } catch {
    return '';
  }
}

// پیگیری‌ها بدون کد کار و زمان: «برای تجهیز چیلر شماره ۳ در اداره فلان در طبقه ۲ بلوک B ساختمان مرکزی، پیگیری‌های انجام‌شده: ۱) … ۲) …»
const cleanFollowDesc = (s) => {
  let t = String(s || '').replace(/[\u200e\u200f]/g, '').trim();
  for (let i = 0; i < 6; i++) {
    const before = t;
    t = t.replace(/^\s*\d{4}[.\/]\d{1,2}[.\/]\d{1,2}\s*/, '').replace(/^\s*[✏⚡📌✦▪•*-]\s*/, '').trim();
    if (t === before) break;
  }
  return t.replace(/\s+/g, ' ').trim();
};

const followAddress = (f) => {
  const building = String(f.building || '').trim().replace(/^\((.*)\)$/, '$1');
  const loc = String(f.location || '').trim();
  const floor = String(f.floor ?? '').trim();
  if (/موتورخانه/.test(loc)) return building ? `موتورخانهٔ ساختمان ${building}` : 'موتورخانه';
  const parts = [];
  if (loc) parts.push(`در ${loc}`);
  if (floor && floor !== '0') parts.push(`در طبقه ${floor}`);
  if (isCentral(building) && String(f.block || '').trim()) parts.push(`بلوک ${String(f.block).trim()}`);
  if (building) parts.push(`ساختمان ${building}`);
  return parts.join(' ');
};

// گروه‌بندی پیگیری‌ها بر اساس یک تجهیز در یک آدرس؛ ترتیب = ترتیب نخستین پیگیری
export function groupFollowups(follows) {
  const groups = new Map();
  for (const f of follows || []) {
    const key = [f.asset, f.number, f.building, f.block, f.floor, f.location].join('|');
    if (!groups.has(key)) groups.set(key, { sample: f, items: [] });
    groups.get(key).items.push(f);
  }
  return [...groups.values()];
}

export function followProseParagraphs(data) {
  return groupFollowups(data.follows).map(({ sample, items }) => {
    const asset = String(sample.asset || '').trim() || 'دستگاه';
    const rawNum = String(sample.number ?? '').trim();
    const num = rawNum && rawNum !== '0' && rawNum !== '-' ? rawNum : '';
    const addr = followAddress(sample);
    const head = `برای تجهیز ${asset}${num ? ` شماره ${num}` : ''}${addr ? ` ${addr}` : ''}، پیگیری‌های انجام‌شده:`;
    const body = items.map((r, i) => `(${i + 1}) ${cleanFollowDesc(r.description)}`).join(' ');
    return `${head} ${body}`;
  });
}

export function buildDailyReportHtml(data) {
  const chart = data.buildings.length ? buildChartPng(data.buildings) : null;
  const chartUri = chart ? `data:image/png;base64,${chart.toString('base64')}` : '';
  const stats = [
    { label: 'کارهای به‌پایان‌رسیده', value: data.totals.done },
    { label: 'پیگیری‌های ثبت‌شده', value: data.totals.follows },
    { label: 'کارهای جدید', value: data.totals.created },
    { label: 'کارهای بازِ امروز', value: data.totals.open },
  ];
  const table = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr>${r.map((c) => `<td>${cellHtml(c)}</td>`).join('')}</tr>`).join('')
  }</tbody></table>`;
  const legendRows = data.buildings.map((b, i) => {
    const c = BAR_COLORS[i % BAR_COLORS.length];
    return `<tr><td style="width:18px"><span style="display:inline-block;width:14px;height:14px;border-radius:3px;background:rgb(${c[0]},${c[1]},${c[2]})"></span></td><td>${esc(b.name)}</td><td style="width:60px;text-align:center">${b.count}</td></tr>`;
  }).join('');

  const followSentences = followProseParagraphs(data);

  const sections = (prose) => `
<h1>گزارش کار روزانه</h1>
<div class="sub">${esc(data.weekday)} ${esc(data.dateLabel)} — سیستم مدیریت کارها (امور)</div>
<div class="card">
${data.sentences.map((s) => `<p>${esc(s)}</p>`).join('')}
</div>
<div class="stats">
${stats.map((s) => `<div class="stat"><b>${s.value}</b><span>${esc(s.label)}</span></div>`).join('')}
</div>
${data.buildings.length ? `<div class="card"><h2>فعالیت به تفکیک ساختمان</h2><img class="chart" src="${chartUri}" alt="نمودار فعالیت روز"><table class="legend">${legendRows}</table></div>` : ''}
${data.done.length ? `<div class="card"><h2>کارهای به‌پایان‌رسیده</h2>${table(['کد کار', 'دستگاه/مجموعه', 'شماره', 'ساختمان', 'موضوع', 'ساعت پایان', ...folderHead(prose)], data.done.map((r) => [r.taskId, r.asset, r.number, r.building, r.title, r.time, ...(prose ? [] : [folderCell(r.folder)])]))}</div>` : ''}
${data.follows.length ? (prose
    ? `<div class="card"><h2>پیگیری‌های انجام‌شده</h2>${followSentences.map((p) => `<p>${esc(p)}</p>`).join('')}</div>`
    : `<div class="card"><h2>پیگیری‌های ثبت‌شده</h2>${table(['کد کار', 'دستگاه/مجموعه', 'موضوع', 'ساعت', 'شرح پیگیری', 'لینک پوشه'], data.follows.map((r) => [r.taskId, r.asset, r.title, r.time, r.description.slice(0, 220), ...(prose ? [] : [folderCell(r.folder)])]))}</div>`) : ''}
${data.open.length ? `<div class="card"><h2>کارهای بازِ این روز</h2>${table(['کد کار', 'دستگاه/مجموعه', 'ساختمان', 'موضوع', 'زمان', ...folderHead(prose)], data.open.map((r) => [r.taskId, r.asset, r.building, r.title, r.time, ...(prose ? [] : [folderCell(r.folder)])]))}</div>` : ''}`;

  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>گزارش کار روزانه ${esc(data.dateLabel)}</title>
<style>${fontFaceCss()}
*{box-sizing:border-box}
body{font-family:'Vazirmatn',Tahoma,sans-serif;color:#111;margin:0;padding:0 0 24px}
h1{font-size:20px;text-align:center;margin:0 0 4px}
.sub{text-align:center;color:#555;font-size:12px;margin-bottom:16px}
.card{border:1px solid #d8dde1;border-radius:8px;padding:10px 12px;margin-bottom:12px;page-break-inside:avoid}
.stats{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.stat{flex:1 1 150px;border:1px solid #d8dde1;border-radius:8px;padding:10px;text-align:center}
.stat b{display:block;font-size:22px;color:#0d7f93}
.stat span{font-size:12px;color:#555}
p{margin:0 0 8px;font-size:13px;line-height:1.95}
table{width:100%;border-collapse:collapse;margin-top:6px}
th,td{border:1px solid #cfd6db;padding:5px 7px;font-size:12px;text-align:right;vertical-align:top}
th{background:#eef4f6;font-weight:700}
a.fld{color:#0d7f93;text-decoration:underline;word-break:break-word}
h2{font-size:15px;margin:0 0 6px;color:#0d7f93}
img.chart{width:100%;border-radius:6px;border:1px solid #e3e8ea}
.legend{font-size:12px}
.legend td{border:none;padding:2px 4px}
.footer{margin-top:14px;text-align:center;font-size:11px;color:#777}
.page-break{page-break-before:always;break-before:page}
</style></head><body>
${sections(false)}
<div class="page-break"></div>
${sections(true)}
<div class="footer">این گزارش به‌صورت خودکار از سامانهٔ مدیریت کارها تولید شده است.</div>
</body></html>`;
}

// نسخهٔ Word (HTML-based .doc که با Word باز می‌شود و فونت Vazirmatn را می‌شناسد)
export function buildDailyReportDoc(data) {
  const chart = data.buildings.length ? buildChartPng(data.buildings) : null;
  const chartUri = chart ? `data:image/png;base64,${chart.toString('base64')}` : '';
  const table = (head, rows) => `<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;width:100%;font-size:9pt">${
    `<tr>${head.map((h) => `<td style="background:#eef4f6"><b>${esc(h)}</b></td>`).join('')}</tr>`
  }${rows.map((r) => `<tr>${r.map((c) => `<td>${cellHtml(c)}</td>`).join('')}</tr>`).join('')}</table>`;
  const followSentences = followProseParagraphs(data);

  const sections = (prose) => `
<h1>گزارش کار روزانه</h1>
<p align="center" style="color:#555;font-size:9pt">${esc(data.weekday)} ${esc(data.dateLabel)} — سیستم مدیریت کارها (امور)</p>
${data.sentences.map((s) => `<p>${esc(s)}</p>`).join('')}
<table border="0" style="border:none"><tr>
${[[data.totals.done, 'کارهای به‌پایان‌رسیده'], [data.totals.follows, 'پیگیری‌های ثبت‌شده'], [data.totals.created, 'کارهای جدید'], [data.totals.open, 'کارهای بازِ امروز']].map(([v, l]) => `<td align="center" style="border:1px solid #d8dde1"><b style="font-size:14pt;color:#0d7f93">${v}</b><br><span style="font-size:8pt;color:#555">${esc(l)}</span></td>`).join('')}
</tr></table>
${data.buildings.length ? `<h2>فعالیت به تفکیک ساختمان</h2>${chartUri ? `<img src="${chartUri}" width="620" alt="نمودار"/>` : ''}${table(['', 'ساختمان', 'تعداد'], data.buildings.map((b) => ['', b.name, b.count]))}` : ''}
${data.done.length ? `<h2>کارهای به‌پایان‌رسیده</h2>${table(['کد کار', 'دستگاه/مجموعه', 'شماره', 'ساختمان', 'موضوع', 'ساعت پایان', ...folderHead(prose)], data.done.map((r) => [r.taskId, r.asset, r.number, r.building, r.title, r.time, ...(prose ? [] : [folderCell(r.folder)])]))}` : ''}
${data.follows.length ? (prose
    ? `<h2>پیگیری‌های انجام‌شده</h2>${followSentences.map((p) => `<p>${esc(p)}</p>`).join('')}`
    : `<h2>پیگیری‌های ثبت‌شده</h2>${table(['کد کار', 'دستگاه/مجموعه', 'موضوع', 'ساعت', 'شرح پیگیری', 'لینک پوشه'], data.follows.map((r) => [r.taskId, r.asset, r.title, r.time, r.description.slice(0, 220), ...(prose ? [] : [folderCell(r.folder)])]))}`) : ''}
${data.open.length ? `<h2>کارهای بازِ این روز</h2>${table(['کد کار', 'دستگاه/مجموعه', 'ساختمان', 'موضوع', 'زمان', ...folderHead(prose)], data.open.map((r) => [r.taskId, r.asset, r.building, r.title, r.time, ...(prose ? [] : [folderCell(r.folder)])]))}` : ''}`;

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>گزارش کار روزانه ${esc(data.dateLabel)}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>
@page{size:A4;margin:2cm}
body{font-family:'Vazirmatn',Tahoma,sans-serif;font-size:10.5pt;direction:rtl;color:#111}
h1{font-size:16pt;text-align:center;margin:0 0 2pt}
h2{font-size:11.5pt;color:#0d7f93;margin:12pt 0 4pt}
p{margin:0 0 6pt;line-height:1.7}
table{border-collapse:collapse;width:100%}
td,th{border:1px solid #b9c2c8;padding:3pt 5pt;font-size:9pt;text-align:right;vertical-align:top}
</style></head><body>
${sections(false)}
<br clear="all" style="mso-special-character:line-break;page-break-before:always">
${sections(true)}
<p align="center" style="color:#777;font-size:8pt;margin-top:12pt">این گزارش به‌صورت خودکار از سامانهٔ مدیریت کارها تولید شده است.</p>
</body></html>`;
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  return '';
}

export async function renderHtmlToPdf(html) {
  const browser = findBrowser();
  if (!browser) throw new Error('مرورگر (Chrome/Edge) برای ساخت PDF پیدا نشد؛ از گزینهٔ Word یا چاپ مرورگر استفاده کنید.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdaily-'));
  const htmlPath = path.join(dir, 'report.html');
  const pdfPath = path.join(dir, 'report.pdf');
  fs.writeFileSync(htmlPath, html, 'utf8');
  await new Promise((resolve, reject) => {
    const child = spawn(browser, [
      '--headless=new', '--disable-gpu', '--no-pdf-header-footer',
      `--print-to-pdf=${pdfPath}`, `file:///${htmlPath.replace(/\\/g, '/')}`,
    ], { stdio: 'ignore' });
    const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new Error('ساخت PDF بیش از حد طول کشید.')); }, 60000);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('exit', () => { clearTimeout(timer); resolve(); });
  });
  const buf = fs.readFileSync(pdfPath);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  return buf;
}
