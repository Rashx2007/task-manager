// Server-side parser for checklist files: Excel (.xlsx), Word (.docx), PDF and text.
// Returns an array of raw table blocks: [{ name, source, headers, rows, titleRows }].
import path from 'node:path';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { blockToTable, splitTableBlocks, suggestChecklistMapping, isNoiseRow, isChecklistHeaderRow } from './checklist-import.mjs';

const clean = (s) => String(s ?? '')
  .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
  .normalize('NFKC')
  .replace(/\u200c/g, ' ')
  .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
  .replace(/[ \t]+/g, ' ').trim();

function excelColumnNumber(letters) {
  let n = 0;
  for (const ch of String(letters || '').toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function cellToString(v) {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text || '').join('');
    if (v.text != null) return cellToString(v.text);
    if (v.result != null) return cellToString(v.result);
    if (v.hyperlink != null) return cellToString(v.hyperlink);
    if (v.error) return '';
  }
  return String(v);
}

function rowsFromExcelSheet(sheet) {
  const rows = [];
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const values = [];
    const count = Math.max(row.cellCount || 0, row.values?.length ? row.values.length - 1 : 0);
    for (let c = 1; c <= count; c++) {
      const cell = row.getCell(c);
      let value = cell.value;
      // سلول ادغام‌شده: فقط خانهٔ بالاترین-چپ‌ترین مقدار را نگه می‌دارد.
      // برای ادغام عمودی (مثل ستون «بخش») مقدار خانهٔ اصلی در همهٔ سطرها تکرار می‌شود.
      if (cell.isMerged && cell.master && cell.master.address && cell.master.address !== cell.address) {
        const m = /^([A-Z]+)(\d+)$/.exec(cell.master.address);
        const mCol = m ? excelColumnNumber(m[1]) : null;
        if (mCol != null && mCol !== c) value = null;
      }
      values.push(clean(cellToString(value)));
    }
    rows.push(values);
  });
  return rows;
}

function decodeXml(s) {
  return String(s ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function textFromWordXml(xml) {
  // متن سلول: هر <w:t> محتوای متنی و <w:br/>/<w:tab/>/<w:p> فاصله
  let out = '';
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(?:br|cr|tab)(?:\s[^>]*)?\/>|<\/w:p>/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[0].startsWith('<w:t')) out += decodeXml(m[1]);
    else out += ' ';
  }
  return clean(out);
}

// خواندن جدول‌های Word با پشتیبانی از جدول تودرتو.
// جدول بیرونی ممکن است فقط یک قاب برای چند جدول داخلی باشد؛ در آن صورت فقط جدول‌های داخلی برگردانده می‌شوند.
function topLevelWordTables(xml) {
  const re = /<(\/?)w:tbl(?:\s[^>]*)?>/g;
  const tables = [];
  let depth = 0, start = -1, m;
  while ((m = re.exec(xml))) {
    if (m[1] !== '/') {
      if (depth === 0) start = m.index;
      depth++;
    } else {
      depth--;
      if (depth === 0 && start >= 0) { tables.push(xml.slice(start, m.index + m[0].length)); start = -1; }
    }
  }
  return tables;
}

// بلوک‌های مستقیم یک جدول (w:tr) یا یک سطر (w:tc) را برمی‌گرداند و جدول‌های تودرتو را رد می‌کند.
function splitWordDirectBlocks(xml, tag) {
  const re = new RegExp(`<(\\/?)(${tag}|w:tbl)(?:\\s[^>]*)?>`, 'g');
  const blocks = [];
  let tblDepth = 0, start = -1, m;
  while ((m = re.exec(xml))) {
    const closing = m[1] === '/';
    if (m[2] === 'w:tbl') { tblDepth += closing ? -1 : 1; continue; }
    if (tblDepth !== 0) continue;
    if (!closing) {
      if (start < 0) start = m.index;
    } else if (start >= 0) {
      blocks.push(xml.slice(start, m.index + m[0].length));
      start = -1;
    }
  }
  return blocks;
}

// متن سلول را بدون جدول‌های تودرتو برمی‌گرداند و جدول‌های تودرتو را جدا نگه می‌دارد.
function extractWordCellContent(cellXml) {
  const nested = [];
  const re = /<(\/?)w:tbl(?:\s[^>]*)?>/g;
  let depth = 0, start = -1, m;
  while ((m = re.exec(cellXml))) {
    if (m[1] !== '/') { if (depth === 0) start = m.index; depth++; }
    else { depth--; if (depth === 0 && start >= 0) { nested.push(cellXml.slice(start, m.index + m[0].length)); start = -1; } }
  }
  let textXml = '';
  let pos = 0;
  const spans = [];
  for (const n of nested) {
    const i = cellXml.indexOf(n, pos);
    if (i < 0) continue;
    spans.push([i, i + n.length]);
  }
  for (const [s, e] of spans) { textXml += cellXml.slice(pos, s) + ' '; pos = e; }
  textXml += cellXml.slice(pos);
  return { text: textFromWordXml(textXml), nested };
}

function parseWordTable(tableXml) {
  const body = tableXml.replace(/^<w:tbl(?:\s[^>]*)?>/, '').replace(/<\/w:tbl>\s*$/, '');
  const rows = [];
  const nested = [];
  let prevCells = [];
  for (const trXml of splitWordDirectBlocks(body, 'w:tr')) {
    const trBody = trXml.replace(/^<w:tr(?:\s[^>]*)?>/, '').replace(/<\/w:tr>\s*$/, '');
    const row = [];
    const nextPrev = [];
    let col = 0;
    for (const tcXml of splitWordDirectBlocks(trBody, 'w:tc')) {
      const tcBody = tcXml.replace(/^<w:tc(?:\s[^>]*)?>/, '').replace(/<\/w:tc>\s*$/, '');
      const tcPr = (tcBody.match(/<w:tcPr(?:\s[^>]*)?>([\s\S]*?)<\/w:tcPr>/) || [])[1] || '';
      const spanMatch = /<w:gridSpan\s+w:val="(\d+)"/.exec(tcPr);
      const span = Math.max(1, Number(spanMatch?.[1] || 1));
      const vMergeMatch = /<w:vMerge(?:\s+w:val="([^"]*)")?\s*\/>/.exec(tcPr);
      const isContinue = vMergeMatch && (!vMergeMatch[1] || vMergeMatch[1] === 'continue');
      const content = extractWordCellContent(tcBody);
      nested.push(...content.nested);
      let value = clean(content.text);
      if (isContinue) value = prevCells[col] ?? '';
      for (let k = 0; k < span; k++) {
        row.push(k === 0 ? value : '');
        nextPrev[col + k] = k === 0 ? value : '';
      }
      col += span;
    }
    if (row.length) rows.push(row);
    prevCells = nextPrev;
  }
  return { rows, nested };
}

async function parseDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const file = zip.file('word/document.xml');
  if (!file) throw new Error('فایل Word معتبر نیست (document.xml پیدا نشد).');
  const xml = await file.async('string');
  const collect = (tblXml, depth = 0) => {
    if (depth > 8) return [];
    const { rows, nested } = parseWordTable(tblXml);
    const nestedTables = nested.flatMap((n) => collect(n, depth + 1));
    if (nestedTables.length) {
      const meaningfulOuter = rows.filter((r) => r.filter((c) => clean(c)).length >= 2);
      const outerHasHeader = rows.some((r) => {
        const cells = r.map(clean).filter(Boolean);
        if (cells.length < 2) return false;
        const keys = Object.values(suggestChecklistMapping(cells, []).mapping || {}).filter((k) => k && k !== 'ignore');
        return keys.includes('text') || keys.filter((k) => k !== 'ordinal').length >= 2;
      });
      // قاب تک‌ستونی/برچسبی که فقط چند جدول داخلی را نگه داشته، خودش چک‌لیست نیست.
      if (!outerHasHeader && meaningfulOuter.length < 2) return nestedTables;
      return [rows, ...nestedTables];
    }
    return rows.length ? [rows] : [];
  };
  const tables = topLevelWordTables(xml).flatMap((t) => collect(t));
  // اگر جدولی نبود، پاراگراف‌ها را به‌صورت متن ساده بخوان.
  if (!tables.length) {
    const body = (xml.match(/<w:body>([\s\S]*)<\/w:body>/) || [])[1] || xml;
    const paras = [];
    const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
    let pm;
    while ((pm = pRe.exec(body))) {
      const line = textFromWordXml(pm[1]);
      if (line) paras.push(line);
    }
    const rows = paras.map((line) => {
      if (line.includes('\t')) return line.split('\t').map(clean);
      const parts = line.split(/\s{2,}|\s*[|;]\s*/).map(clean).filter(Boolean);
      return parts.length > 1 ? parts : [line];
    });
    if (rows.length) tables.push(rows);
  }
  return tables.map((rows, i) => ({ name: `جدول ${i + 1}`, source: 'word', rows }));
}

// برخی PDFها متن فارسی را به ترتیب منطقی ذخیره می‌کنند و استخراج آن برعکس می‌شود.
// اگر برعکس‌کردن، واژه‌های شناخته‌شدهٔ بیشتری بسازد، متن را اصلاح می‌کنیم.
const RTL_WORDS = ['ردیف', 'شماره', 'مورد', 'موارد', 'وارسی', 'شرح', 'بازرسی', 'بازدید', 'کنترل', 'ساعت', 'روز', 'هفته', 'ماه', 'سال', 'بخش', 'گروه', 'پارامتر', 'مقدار', 'مجاز', 'واحد', 'توضیح', 'توضیحات', 'ملاحظات', 'نکته', 'روش', 'مرجع', 'استاندارد', 'فشار', 'دما', 'دمای', 'آب', 'دیگ', 'بخار', 'پمپ', 'پمپ ها', 'مشعل', 'بررسی', 'سرویس', 'تست', 'عملکرد', 'نشتی', 'سطح', 'شیر', 'شیرها', 'روغن', 'فیلتر', 'تمیز', 'روزانه', 'هفتگی', 'ماهانه', 'فصلی', 'سالانه', 'بدنه', 'الکترود', 'جرقه', 'گاز', 'گازوئیل', 'ورودی', 'خروجی', 'بار', 'درجه', 'آمپر', 'ولتاژ', 'زمان', 'انجام', 'ثبت', 'شروع', 'پایان', 'نتیجه', 'وضعیت', 'تاریخ', 'امضا', 'امضاء', 'نام', 'کد', 'دستگاه', 'دستگاهها', 'دستگاههای', 'تجهیز', 'نگهداشت', 'پیشگیرانه', 'چک', 'لیست', 'صفحه', 'شنبه', 'یکشنبه', 'دوشنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'باید', 'شود', 'شوند', 'باشد', 'کنید', 'گردد', 'برای', 'های', 'هر', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'تا',
  'باز', 'بسته', 'کردن', 'کلیه', 'اجزاء', 'لحاظ', 'زنگ', 'زدگی', 'خوردگی', 'کشویی', 'شستشو', 'هوا', 'گریس', 'کاری', 'یاتاقانها', 'کانال', 'کنترلرها', 'سنسورها', 'هم', 'ترازی', 'فن', 'الکترو', 'موتور', 'آن', 'دمپرها', 'آچار', 'کشی', 'تابلوهای', 'برق', 'کویل', 'کویلها', 'لوله', 'مسیر', 'تابستانی', 'در', 'خاموشی', 'تخلیه', 'مربوطه', 'جهت', 'جلوگیری', 'از', 'یخ', 'بمانند', 'صحت', 'نشان', 'دهنده', 'فشارسنج', 'دماسنج', 'اتصالات', 'مختلف', 'صورت', 'لزوم', 'تعداد', 'روشن', 'تعویض', 'شیرهای', 'سماوری', 'بلبرینگ', 'بلبرینگها', 'بلبرینگهای', 'سیل', 'صدا', 'لرزش', 'کلکتور', 'سایر', 'کوپلینگ', 'وحفاظ', 'قسمت', 'هواساز', 'هواسازها', 'ظرفیت', 'نامی', 'محل', 'نفر', 'کننده', 'برنامه', 'کندانس', 'انبساط', 'سختی', 'گیر', 'اتاق', 'مطلوب', 'نامطلوب', 'دریچه', 'موتورخانه', 'چاه', 'کابین', 'درب', 'طبقات', 'ریل', 'سیم', 'بکسل', 'گاورنر', 'تابلو', 'اصلی', 'فرعی', 'ژنراتور', 'ترانس', 'چیلر', 'برج', 'خنک', 'کننده', 'مخزن', 'شعله', 'پیلوت', 'واشر', 'پیچ', 'گرما', 'الکتروموتور', 'الکتروموتورها', 'شیرهای', 'نیرو', 'روز', 'هفته'];
const RTL_WORD_SET = new Set(RTL_WORDS.map((w) => w.replace(/\u200c/g, ' ')));
// امتیاز فقط با تطبیق کامل واژه‌ها شمرده می‌شود تا واژه‌های کوتاه داخل واژه‌های دیگر
// (مثل «هر» در «دمپرها») باعث برعکس‌شدن اشتباهی متن درست نشوند.
const persianWordScore = (s) => {
  let n = 0;
  for (const t of String(s).match(FA_TOKEN_RE) || []) {
    if (FA_LETTER_RE.test(t) && RTL_WORD_SET.has(t)) n++;
  }
  return n;
};
// حروف فارسی/عربی (بدون ارقام ۰-۹ و علائم) تا ارقام هنگام برعکس‌سازی جابه‌جا نشوند.
const FA_LETTER_CLASS = '\\u0621-\\u063A\\u0641-\\u064A\\u0671-\\u06D3\\u06FA-\\u06FF\\u200c';
const FA_LETTER_RE = new RegExp(`[${FA_LETTER_CLASS}]`);
const FA_TOKEN_RE = new RegExp(`[${FA_LETTER_CLASS}]+|\\s+|[^${FA_LETTER_CLASS}\\s]+`, 'g');
const unreverseRtl = (s) => {
  const tokens = String(s).match(FA_TOKEN_RE) || [];
  return tokens.reverse().map((t) => (FA_LETTER_RE.test(t) ? Array.from(t).reverse().join('') : t)).join('');
};
// در PDFهای راست‌به‌چپ گاهی پرانتزها آینه‌ای استخراج می‌شوند: «) متن (» به‌جای «( متن )».
function fixMirroredParens(s) {
  const open = s.indexOf('(');
  const close = s.indexOf(')');
  if (close < 0 || (open >= 0 && open < close)) return s;
  return Array.from(s).map((ch) => (ch === '(' ? ')' : ch === ')' ? '(' : ch)).join('');
}

export function maybeFixReversed(s) {
  let v = clean(s);
  if (!FA_LETTER_RE.test(v)) return v;
  const rev = clean(unreverseRtl(v));
  const a = persianWordScore(v);
  const b = persianWordScore(rev);
  if (b >= a + 1 && b >= 1) v = rev;
  return fixMirroredParens(v);
}

// تبدیل آیتم‌های متنی PDF به سطر و ستون با استفاده از مختصات x/y.
// pdf-parse به‌صورت پیش‌فرض فقط بر اساس y خط جدید می‌گذارد و ستون‌های جدول را به هم می‌چسباند.
function extractPdfItems(textContent) {
  return (textContent?.items || [])
    .filter((it) => it && typeof it.str === 'string' && it.str.trim() !== '')
    .map((it) => {
      const tr = it.transform || [];
      const fontSize = Math.hypot(Number(tr[2] ?? 0), Number(tr[3] ?? 0)) || Math.abs(Number(tr[0] ?? 0)) || 9;
      return {
        str: it.str.replace(/\u00a0/g, ' '),
        x: Number(tr[4] ?? 0),
        y: Number(tr[5] ?? 0),
        w: Number(it.width ?? 0),
        h: fontSize,
      };
    });
}

function groupPdfItemsByLine(items) {
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of items) {
    const tol = Math.max(2, it.h * 0.45);
    const line = lines.find((l) => Math.abs(l.y - it.y) <= tol);
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  lines.sort((a, b) => b.y - a.y);
  return lines;
}

export function pdfPageToLines(textContent) {
  const items = extractPdfItems(textContent);
  if (!items.length) return '';
  const lines = groupPdfItemsByLine(items);
  const out = [];
  for (const line of lines) {
    const parts = line.items.sort((a, b) => a.x - b.x);
    let text = '';
    let prev = null;
    for (const p of parts) {
      if (prev) {
        const gap = p.x - (prev.x + prev.w);
        const em = Math.max(prev.h, p.h, 6);
        if (gap > em * 0.55) text += '\t';
        else if (gap > em * 0.12 && !/\s$/.test(text) && !/^\s/.test(p.str)) text += ' ';
      }
      text += p.str;
      prev = p;
    }
    const cleaned = text.replace(/\t+/g, '\t').trim();
    if (cleaned) out.push(cleaned);
  }
  return out.join('\n') + '\f';
}

// خطوط ساخت‌یافتهٔ PDF: هر خانه با مختصات x خودش تا ستون‌های خالی از دست نروند.
function pdfPageToStructuredLines(textContent) {
  const items = extractPdfItems(textContent);
  if (!items.length) return [];
  const out = [];
  for (const line of groupPdfItemsByLine(items)) {
    const cells = [];
    let cur = null;
    for (const p of line.items.sort((a, b) => a.x - b.x)) {
      const em = Math.max(cur?.h || p.h, p.h, 6);
      if (cur) {
        const gap = p.x - (cur.x + cur.w);
        if (gap <= em * 0.55) {
          if (gap > em * 0.12 && !/\s$/.test(cur.str) && !/^\s/.test(p.str)) cur.str += ' ';
          cur.str += p.str;
          cur.w = Math.max(cur.x + cur.w, p.x + p.w) - cur.x;
          cur.h = Math.max(cur.h, p.h);
          continue;
        }
      }
      cur = { str: p.str, x: p.x, w: p.w, h: p.h };
      cells.push(cur);
    }
    const cleaned = cells
      .map((c) => ({ str: maybeFixReversed(c.str), x: c.x, x2: c.x + c.w }))
      .filter((c) => c.str);
    if (cleaned.length) out.push({ y: line.y, cells: cleaned });
  }
  return out;
}

function nearestPdfColumn(cell, columns) {
  let best = 0;
  let bestScore = Infinity;
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i];
    const score = Math.min(
      Math.abs(cell.x2 - c.x2),
      Math.abs(cell.x - c.x),
      Math.abs((cell.x + cell.x2) / 2 - (c.x + c.x2) / 2) * 0.6,
    );
    if (score < bestScore) { bestScore = score; best = i; }
  }
  return best;
}

// هر خط را با ستون‌های سرستون هم‌تراز می‌کند؛ ستون‌های خالی با رشتهٔ خالی نگه داشته می‌شوند.
function alignPdfStructuredRows(lines) {
  const rows = [];
  let columns = null;
  for (const line of lines) {
    const texts = line.cells.map((c) => c.str);
    if (isPdfHeaderRow(texts)) {
      columns = line.cells.map((c) => ({ x: c.x, x2: c.x2 }));
      rows.push(texts);
      continue;
    }
    if (!columns) { rows.push(texts); continue; }
    const row = Array(columns.length).fill('');
    for (const cell of line.cells) {
      const idx = nearestPdfColumn(cell, columns);
      row[idx] = row[idx] ? `${row[idx]} ${cell.str}` : cell.str;
    }
    rows.push(row);
  }
  return rows;
}

export function pdfTextContentToRows(textContent) {
  return alignPdfStructuredRows(pdfPageToStructuredLines(textContent));
}

// تبدیل متن استخراج‌شدهٔ صفحه‌های PDF (که هر صفحه با \f جدا شده) به بلوک‌های جدول.
const PAGE_NO_RE = /^(صفحه\s*[\d۰-۹]+(\s*از\s*[\d۰-۹]+)?|page\s*\d+(\s*of\s*\d+)?|[\d۰-۹]+\s*\/\s*[\d۰-۹]+)$/i;
const isPdfHeaderRow = (row) => isChecklistHeaderRow(row);
const pdfRowKey = (row) => (row || []).map(clean).join('|');

// برخی فرم‌های PDF دو جدول را کنار هم دارند (مثل «ردیف | موارد | وضعیت» تکرارشده در یک سطر).
// گروه تکراری سرستون را پیدا می‌کند تا سطرها به جدول‌های جدا تقسیم شوند.
function repeatedHeaderGroup(row) {
  const cells = (row || []).map(clean).filter(Boolean);
  for (const k of [2, 3]) {
    if (cells.length < k * 2 || cells.length % k) continue;
    const size = cells.length / k;
    if (size < 2) continue;
    const first = cells.slice(0, size).join('|');
    let same = true;
    for (let i = 1; i < k; i++) {
      if (cells.slice(i * size, (i + 1) * size).join('|') !== first) { same = false; break; }
    }
    if (same && isPdfHeaderRow(cells.slice(0, size))) return k;
  }
  return 0;
}

function splitSideBySideRows(rows) {
  let k = 0;
  let groupSize = 0;
  for (const row of rows) {
    const cells = (row || []).map(clean).filter(Boolean);
    k = repeatedHeaderGroup(cells);
    if (k) { groupSize = cells.length / k; break; }
  }
  if (!k) return null;
  const parts = Array.from({ length: k }, () => []);
  for (const row of rows) {
    const raw = (row || []).map(clean);
    if (raw.length === groupSize * k) {
      // سطرِ هم‌تراز با مختصات: خانه‌های خالی هم سر جای خودشان می‌مانند.
      for (let j = 0; j < k; j++) parts[j].push(raw.slice(j * groupSize, (j + 1) * groupSize));
      continue;
    }
    const cells = raw.filter(Boolean);
    if (cells.length >= k && cells.length % k === 0) {
      const size = cells.length / k;
      for (let j = 0; j < k; j++) parts[j].push(cells.slice(j * size, (j + 1) * size));
    } else {
      // سطر عنوان یا یادداشت که به کل صفحه مربوط است؛ در بخش اول می‌ماند.
      parts[0].push(row);
    }
  }
  return parts.filter((p) => p.length);
}

export function pdfTextToBlocks(pages) {
  const blocks = [];
  let pageNo = 0;
  const appendStream = (rows, name, basePage) => {
    if (!rows.length) return;
    const prev = blocks[blocks.length - 1];
    if (prev && prev.basePage !== basePage) {
      const firstIsHeader = isPdfHeaderRow(rows[0]);
      const prevHeader = prev.rows.find(isPdfHeaderRow);
      const sameHeader = firstIsHeader && prevHeader && pdfRowKey(rows[0]) === pdfRowKey(prevHeader);
      const firstIsTitle = rows[0].filter(Boolean).length === 1 && !firstIsHeader;
      const hasHeaderSoon = rows.slice(0, 3).some(isPdfHeaderRow);
      // اگر صفحهٔ قبل با امضا/عنوان/توضیحات تمام شده، جدول صفحهٔ بعد جدول جداگانه است.
      const prevEnded = prev.rows.slice(-6).some(isNoiseRow);
      if (sameHeader && !prevEnded) {
        // ادامهٔ همان جدول در صفحهٔ بعد؛ سرستون تکراری دوباره اضافه نمی‌شود.
        prev.rows.push(...rows.slice(1));
        return;
      }
      if (!firstIsHeader && !firstIsTitle && !hasHeaderSoon) {
        prev.rows.push(...rows);
        return;
      }
    }
    blocks.push({ name, source: 'pdf', basePage, rows });
  };
  for (const pageText of pages) {
    pageNo++;
    let rows;
    if (Array.isArray(pageText)) {
      // سطرهای هم‌ترازشده با مختصات PDF (خانه‌های خالی حفظ می‌شوند).
      rows = pageText
        .map((r) => (Array.isArray(r) ? r.map(clean) : [clean(r)]))
        .filter((r) => r.some(Boolean))
        .filter((r) => !(r.filter(Boolean).length === 1 && PAGE_NO_RE.test(r.find(Boolean))));
    } else {
      const rawLines = String(pageText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      rows = rawLines.map((line) => {
        // ستون‌ها با تب (از مختصات) یا فاصلهٔ زیاد یا | از هم جدا شده‌اند.
        const parts = line.split(/\t|\s{2,}|\s*\|\s*/).map(maybeFixReversed).filter(Boolean);
        return parts.length ? parts : [maybeFixReversed(line)];
      }).filter((r) => r.length && !(r.length === 1 && PAGE_NO_RE.test(r[0])));
    }
    if (!rows.length) continue;
    const streams = splitSideBySideRows(rows) || [rows];
    streams.forEach((streamRows, i) => {
      appendStream(streamRows, i === 0 ? `صفحه ${pageNo}` : `صفحه ${pageNo} - بخش ${i + 1}`, pageNo);
    });
  }
  return blocks;
}

async function parsePdf(buffer) {
  let pdfParse;
  try {
    const mod = await import('pdf-parse/lib/pdf-parse.js');
    pdfParse = mod.default || mod;
  } catch {
    const mod = await import('pdf-parse');
    pdfParse = mod.default || mod;
  }
  const structuredPages = [];
  const pdfPageRender = async (pageData) => {
    const textContent = await pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
    structuredPages.push(pdfTextContentToRows(textContent));
    return pdfPageToLines(textContent);
  };
  const result = await pdfParse(buffer, { pagerender: pdfPageRender });
  const pages = structuredPages.length ? structuredPages : String(result?.text || '').split(/\f/);
  const blocks = pdfTextToBlocks(pages);
  if (!blocks.length) {
    throw new Error('متن قابل خواندن در PDF پیدا نشد؛ احتمالاً PDF تصویری (اسکن‌شده) است. از نسخهٔ متنی PDF یا فایل Excel/Word استفاده کنید.');
  }
  return blocks;
}

function parseDelimitedText(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim());
  if (!lines.length) return [];
  const sample = lines[0];
  const delim = sample.includes('\t') ? '\t' : sample.includes('|') ? '|' : sample.includes(';') ? ';' : sample.includes(',') ? ',' : null;
  const rows = lines.map((line) => (delim
    ? line.split(delim).map((c) => clean(c.replace(/^["']|["']$/g, '')))
    : (() => {
        const parts = line.split(/\s{2,}/).map(clean).filter(Boolean);
        return parts.length > 1 ? parts : [clean(line)];
      })()));
  const tables = splitTableBlocks(rows);
  return tables.map((t, i) => ({ name: `جدول ${i + 1}`, source: 'text', rows: t }));
}

function finalizeBlocks(rawBlocks) {
  const out = [];
  for (const b of rawBlocks) {
    const blocks = splitTableBlocks(b.rows);
    const parts = blocks.length ? blocks : [b.rows];
    for (let j = 0; j < parts.length; j++) {
      const block = parts[j];
      if (!block || !block.length) continue;
      const table = blockToTable(block);
      const dataRows = table.rows.filter((r) => !isNoiseRow(r));
      if (!table.rows.length || !dataRows.length) continue;
      const analysis = suggestChecklistMapping(table.headers, dataRows);
      const name = parts.length > 1 ? `${b.name} - جدول ${j + 1}` : b.name;
      out.push({
        name,
        source: b.source,
        headers: table.headers,
        rows: dataRows,
        titleRows: table.titleRows,
        mapping: analysis.mapping,
        issues: analysis.issues,
        columnTypes: analysis.columnTypes,
      });
    }
  }
  return out;
}

export async function parseChecklistFile({ name, buffer }) {
  const ext = path.extname(String(name || '')).toLowerCase();
  let rawBlocks = [];
  if (ext === '.xlsx' || ext === '.xlsm') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    wb.eachSheet((sheet) => {
      const rows = rowsFromExcelSheet(sheet);
      const contentBlocks = splitTableBlocks(rows);
      for (const block of contentBlocks) {
        rawBlocks.push({ name: `برگه «${sheet.name}»${contentBlocks.length > 1 ? ` - جدول ${rawBlocks.length + 1}` : ''}`, source: 'excel', rows: block });
      }
    });
  } else if (ext === '.docx') {
    rawBlocks = await parseDocx(buffer);
  } else if (ext === '.pdf') {
    rawBlocks = await parsePdf(buffer);
  } else if (ext === '.xls' || ext === '.doc') {
    throw new Error('فرمت‌های قدیمی .xls و .doc پشتیبانی نمی‌شوند؛ فایل را در Office به .xlsx یا .docx ذخیره کنید.');
  } else {
    rawBlocks = parseDelimitedText(buffer.toString('utf8'));
  }
  const out = finalizeBlocks(rawBlocks);
  if (!out.length) throw new Error('در فایل هیچ جدول یا مورد چک‌لیستی پیدا نشد.');
  return out;
}
