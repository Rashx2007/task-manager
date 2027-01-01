// گزارش کار روزانه: داده‌های روز + متن خلاصه + نمودار + خروجی PDF/Word
// تمام محاسبات روی «ساعت دیواری» است؛ داده‌های TimeDate_tbl/Follow_tbl به‌صورت UTC-components ذخیره می‌شوند.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { query } from './db';
import { isCentral } from './assetRules';
import { createDocx, xmlParagraph, xmlRun } from './docx';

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

  const assetCounts = await query(
    `SELECT AssetName, Building, ISNULL(Location, '') AS Location, COUNT(*) AS c
     FROM Asset_2_tbl GROUP BY AssetName, Building, ISNULL(Location, '')`);
  const countOf = new Map(assetCounts.map((r) => [
    `${String(r.AssetName || '').trim()}|${String(r.Building || '').trim()}|${String(r.Location || '').trim()}`,
    Number(r.c || 0),
  ]));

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

  // فعالیت هر ساختمان = کارهای به‌پایان‌رسیده + پیگیری‌ها + کارهای باز همان روز
  const byBuilding = new Map();
  const addTo = (name, kind) => {
    const key = String(name || '').trim() || 'نامشخص';
    if (key === '-') return;
    if (!byBuilding.has(key)) byBuilding.set(key, { name: key, done: 0, follows: 0, open: 0, count: 0 });
    const row = byBuilding.get(key);
    row[kind] += 1;
    row.count += 1;
  };
  for (const r of done) addTo(r.Building, 'done');
  for (const r of follows) addTo(r.Building, 'follows');
  for (const r of open) addTo(r.Building, 'open');
  const buildings = [...byBuilding.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fa'))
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
  if (buildings.length) sentences.push(`بیشترین فعالیت این روز در «${buildings[0].name}» بود (${buildings[0].count} مورد: ${buildings[0].done} کار پایان‌یافته، ${buildings[0].follows} پیگیری و ${buildings[0].open} کار باز).`);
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
      multi: (countOf.get(`${String(r.AssetName || '').trim()}|${String(r.Building || '').trim()}|${String(r.Location || '').trim()}`) || 0) > 1,
      description: String(r.Description || '').replace(/\s+/g, ' ').trim(),
    })),
    open: open.map((r) => ({ taskId: r.TaskID, title: r.TaskTtl || '-', asset: r.AssetName || '-', building: r.Building || '-', time: faTime(r.DueDateTime), folder: r.FolderPath || '' })),
    buildings,
    totals: { done: totalDone, follows: totalFollows, created: newCount, open: openCount },
    sentences,
  };
}

export const KIND_COLORS = { done: [13, 127, 147], follows: [192, 86, 33], open: [46, 125, 50] };
const KIND_LABELS = { done: 'به‌پایان‌رسیده', follows: 'پیگیری', open: 'باز' };

// نمودار میله‌ای افقی با نام ساختمان‌ها؛ در HTML/PDF مستقیم و برای Word به تصویر تبدیل می‌شود.
export function chartHtml(items) {
  const rows = (items || []).slice(0, 8);
  const max = Math.max(1, ...rows.map((r) => Number(r.count) || 0));
  const seg = (kind, n) => (n ? `<i style="width:${((n / max) * 100).toFixed(2)}%;background:rgb(${KIND_COLORS[kind].join(',')})"></i>` : '');
  const legend = Object.entries(KIND_LABELS)
    .map(([k, label]) => `<span class="clg"><i style="background:rgb(${KIND_COLORS[k].join(',')})"></i>${label}</span>`).join('');
  return `<div class="chart">${rows.map((r) => `<div class="crow"><span class="cname" title="${esc(r.name)}">${esc(r.name)}</span>`
    + `<span class="ctrack">${seg('done', r.done)}${seg('follows', r.follows)}${seg('open', r.open)}</span>`
    + `<span class="cnum">${r.count}</span></div>`).join('')}</div><div class="clegend">${legend}</div>`;
}

const CHART_CSS = `.chart{display:flex;flex-direction:column;gap:6px;margin:6px 0 4px}
.crow{display:flex;align-items:center;gap:8px}
.cname{width:34%;font-size:12px;color:#222;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ctrack{flex:1;display:flex;flex-direction:row;background:#ebedf0;border-radius:3px;height:22px;overflow:hidden}
.ctrack i{display:block;height:100%}
.cnum{width:24px;font-size:12px;color:#333;text-align:center}
.clegend{display:flex;gap:14px;font-size:11px;color:#555;margin-top:2px}
.clg{display:inline-flex;align-items:center;gap:5px}
.clg i{display:inline-block;width:10px;height:10px;border-radius:2px}`;

// برای Word: همان نمودار به‌صورت تصویر (Chrome headless)
export async function renderChartPng(items) {
  const rows = (items || []).slice(0, 8);
  if (!rows.length) return null;
  const width = 680;
  const height = 24 + rows.length * 28 + 22;
  const html = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><style>${fontFaceCss()}
body{margin:0;padding:8px;font-family:'Vazirmatn',Tahoma,sans-serif;background:#fff}${CHART_CSS}</style></head><body>${chartHtml(rows)}</body></html>`;
  return renderHtmlToPng(html, width, height);
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ستون «لینک پوشه» در جدول‌های بالای گزارش: لینک کلیک‌شدنی به پوشهٔ ضمائم همان کار
const folderTail = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');
const folderHref = (p) => {
  const parts = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean);
  const head = /^[A-Za-z]:$/.test(parts[0] || '') ? parts[0] : encodeURIComponent(parts[0] || '');
  return `file:///${[head, ...parts.slice(1).map(encodeURIComponent)].join('/')}/`;
};
// اگر مسیر ثبت‌شده روی دیسک نبود، نزدیک‌ترین پوشهٔ موجود بالا می‌رود تا لینک همیشه باز شود
const nearestFolder = (p) => {
  let cur = String(p || '').trim();
  while (cur && !fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return fs.existsSync(cur) ? cur : '';
};
const folderTarget = (p) => {
  const near = nearestFolder(p);
  return near ? folderHref(near) : '';
};
const folderCell = (folder) => {
  const p = String(folder || '').trim();
  const target = folderTarget(p);
  if (!p || !target) return { html: '' };
  return { html: `<a class="fld" href="${esc(target)}" title="${esc(p)}">${esc(folderTail(p))}</a>` };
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
    const num = sample.multi && rawNum && rawNum !== '0' && rawNum !== '-' ? rawNum : '';
    const addr = followAddress(sample);
    const head = `در رابطه با ${asset}${num ? ` شماره ${num}` : ''}${addr ? ` ${addr}` : ''}:`;
    const body = items.map((r, i) => `(${i + 1}) ${cleanFollowDesc(r.description)}`).join(' ');
    return `${head} ${body}`;
  });
}

export function buildDailyReportHtml(data) {
  const stats = [
    { label: 'کارهای به‌پایان‌رسیده', value: data.totals.done },
    { label: 'پیگیری‌های ثبت‌شده', value: data.totals.follows },
    { label: 'کارهای جدید', value: data.totals.created },
    { label: 'کارهای بازِ امروز', value: data.totals.open },
  ];
  const table = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr>${r.map((c) => `<td>${cellHtml(c)}</td>`).join('')}</tr>`).join('')
  }</tbody></table>`;
  const legendHead = `<tr><th>ساختمان</th><th style="width:90px">به‌پایان‌رسیده</th><th style="width:90px">پیگیری</th><th style="width:70px">باز</th><th style="width:70px">مجموع</th></tr>`;
  const legendRows = data.buildings.map((b) => {
    const cell = (kind) => `<td style="text-align:center"><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:rgb(${KIND_COLORS[kind].join(',')});margin-inline-end:4px"></span>${b[kind]}</td>`;
    return `<tr><td>${esc(b.name)}</td>${cell('done')}${cell('follows')}${cell('open')}<td style="text-align:center"><b>${b.count}</b></td></tr>`;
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
${data.buildings.length ? `<div class="card"><h2>فعالیت به تفکیک ساختمان</h2>${chartHtml(data.buildings)}<table class="legend">${legendHead}${legendRows}</table></div>` : ''}
${data.done.length ? `<div class="card"><h2>کارهای به‌پایان‌رسیده</h2>${table(['کد کار', 'دستگاه/مجموعه', 'شماره', 'ساختمان', 'موضوع', 'ساعت پایان', ...folderHead(prose)], data.done.map((r) => [r.taskId, r.asset, r.number, r.building, r.title, r.time, ...(prose ? [] : [folderCell(r.folder)])]))}</div>` : ''}
${data.follows.length ? (prose
    ? `<div class="card"><h2>پیگیری‌های انجام‌شده</h2>${followSentences.map((p) => `<p>${esc(p)}</p>`).join('')}</div>`
    : `<div class="card"><h2>پیگیری‌های ثبت‌شده</h2>${table(['کد کار', 'دستگاه/مجموعه', 'موضوع', 'ساعت', 'شرح پیگیری', 'لینک پوشه'], data.follows.map((r) => [r.taskId, r.asset, r.title, r.time, r.description.slice(0, 220), ...(prose ? [] : [folderCell(r.folder)])]))}</div>`) : ''}`;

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
${CHART_CSS}
.legend{font-size:12px}
.legend td{border:none;padding:2px 4px}
.footer{margin-top:14px;text-align:center;font-size:11px;color:#777}
.page-break{page-break-before:always;break-before:page}
</style></head><body>
${sections(false)}
<div class="page-break"></div>
${sections(true)}
</body></html>`;
}

// نسخهٔ Word: فایل واقعی .docx (OOXML) تا لینک پوشه‌ها در Word واقعاً کار کنند
export async function buildDailyReportDoc(data) {
  const doc = createDocx();
  const chart = data.buildings.length ? await renderChartPng(data.buildings) : null;
  const folder = (r) => {
    const target = folderTarget(r.folder);
    return target ? doc.link(folderTail(r.folder), target) : '';
  };
  const prose = followProseParagraphs(data);

  const render = (isProse) => {
    doc.paragraph(xmlRun('گزارش کار روزانه', { bold: true, size: 30 }), { align: 'center', after: 40 });
    doc.paragraph(xmlRun(`${data.weekday} ${data.dateLabel} — سیستم مدیریت کارها (امور)`, { size: 18, color: '555555' }), { align: 'center', after: 160 });

    for (const line of data.sentences) doc.paragraph(xmlRun(line));
    if (!data.sentences.length) doc.paragraph(xmlRun(''));

    doc.table(
      [
        { label: 'کارهای به‌پایان‌رسیده', w: 2400 },
        { label: 'پیگیری‌های ثبت‌شده', w: 2400 },
        { label: 'کارهای جدید', w: 2400 },
        { label: 'کارهای بازِ امروز', w: 2400 },
      ],
      [[
        xmlRun(String(data.totals.done), { bold: true, size: 28, color: '0D7F93' }),
        xmlRun(String(data.totals.follows), { bold: true, size: 28, color: '0D7F93' }),
        xmlRun(String(data.totals.created), { bold: true, size: 28, color: '0D7F93' }),
        xmlRun(String(data.totals.open), { bold: true, size: 28, color: '0D7F93' }),
      ]],
    );

    if (data.buildings.length) {
      doc.paragraph(xmlRun('فعالیت به تفکیک ساختمان', { bold: true, size: 23, color: '0D7F93' }), { after: 60, keepNext: true });
      if (chart) doc.image(chart);
      doc.table(
        [
          { label: 'ساختمان', w: 4400 }, { label: 'به‌پایان‌رسیده', w: 1600 }, { label: 'پیگیری', w: 1400 },
          { label: 'باز', w: 1200 }, { label: 'مجموع', w: 1400 },
        ],
        data.buildings.map((b) => [
          xmlRun(b.name, { size: 18 }),
          xmlRun(String(b.done), { size: 18 }),
          xmlRun(String(b.follows), { size: 18 }),
          xmlRun(String(b.open), { size: 18 }),
          xmlRun(String(b.count), { size: 18, bold: true }),
        ]),
      );
    }

    if (data.done.length) {
      doc.paragraph(xmlRun('کارهای به‌پایان‌رسیده', { bold: true, size: 23, color: '0D7F93' }), { after: 60, keepNext: true });
      const head = [
        { label: 'کد کار', w: 700 }, { label: 'دستگاه/مجموعه', w: 1500 }, { label: 'شماره', w: 600 },
        { label: 'ساختمان', w: 1400 }, { label: 'موضوع', w: 1800 }, { label: 'ساعت پایان', w: 800 },
      ];
      if (!isProse) head.push({ label: 'لینک پوشه', w: 1800 });
      doc.table(head, data.done.map((r) => {
        const row = ['taskId', 'asset', 'number', 'building', 'title', 'time'].map((k) => xmlRun(String(r[k] ?? '-'), { size: 18 }));
        if (!isProse) row.push(folder(r));
        return row;
      }));
    }

    if (data.follows.length && isProse) {
      doc.paragraph(xmlRun('پیگیری‌های انجام‌شده', { bold: true, size: 23, color: '0D7F93' }), { after: 60, keepNext: true });
      for (const line of prose) doc.paragraph(xmlRun(line), { line: 300 });
    } else if (data.follows.length) {
      doc.paragraph(xmlRun('پیگیری‌های ثبت‌شده', { bold: true, size: 23, color: '0D7F93' }), { after: 60, keepNext: true });
      doc.table(
        [
          { label: 'کد کار', w: 700 }, { label: 'دستگاه/مجموعه', w: 1400 }, { label: 'موضوع', w: 1500 },
          { label: 'ساعت', w: 600 }, { label: 'شرح پیگیری', w: 3400 }, { label: 'لینک پوشه', w: 1800 },
        ],
        data.follows.map((r) => [
          xmlRun(String(r.taskId), { size: 18 }),
          xmlRun(String(r.asset), { size: 18 }),
          xmlRun(String(r.title), { size: 18 }),
          xmlRun(String(r.time), { size: 18 }),
          xmlRun(String(r.description).slice(0, 220), { size: 18 }),
          folder(r),
        ]),
      );
    }

  };

  render(false);
  doc.pageBreak();
  render(true);
  return doc.toBuffer();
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

export async function renderHtmlToPng(html, width, height) {
  const browser = findBrowser();
  if (!browser) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskchart-'));
  const htmlPath = path.join(dir, 'chart.html');
  const pngPath = path.join(dir, 'chart.png');
  fs.writeFileSync(htmlPath, html, 'utf8');
  await new Promise((resolve) => {
    const child = spawn(browser, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars',
      `--window-size=${width},${height}`, `--screenshot=${pngPath}`,
      `file:///${htmlPath.replace(/\\/g, '/')}`,
    ], { stdio: 'ignore' });
    const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(); }, 30000);
    child.on('error', () => { clearTimeout(timer); resolve(); });
    child.on('exit', () => { clearTimeout(timer); resolve(); });
  });
  let buf = null;
  try { buf = fs.readFileSync(pngPath); } catch {}
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  return buf;
}
