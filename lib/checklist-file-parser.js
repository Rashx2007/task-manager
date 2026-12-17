// Server-side parser for checklist files: Excel (.xlsx), Word (.docx), PDF and text.
// Returns an array of raw table blocks: [{ name, source, headers, rows, titleRows }].
import path from 'node:path';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { blockToTable, splitTableBlocks, suggestChecklistMapping } from './checklist-import.mjs';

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

// خواندن سطرهای جدول Word با پشتیبانی از ادغام عمودی (vMerge) و افقی (gridSpan).
function parseWordTableRows(tableXml) {
  const rows = [];
  const trRe = /<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g;
  let tr;
  let prevCells = [];
  while ((tr = trRe.exec(tableXml))) {
    const row = [];
    const nextPrev = [];
    const tcRe = /<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g;
    let tc, col = 0;
    while ((tc = tcRe.exec(tr[1]))) {
      const cellXml = tc[1];
      const tcPr = (cellXml.match(/<w:tcPr(?:\s[^>]*)?>([\s\S]*?)<\/w:tcPr>/) || [])[1] || '';
      const spanMatch = /<w:gridSpan\s+w:val="(\d+)"/.exec(tcPr);
      const span = Math.max(1, Number(spanMatch?.[1] || 1));
      const vMergeMatch = /<w:vMerge(?:\s+w:val="([^"]*)")?\s*\/>/.exec(tcPr);
      const isContinue = vMergeMatch && (!vMergeMatch[1] || vMergeMatch[1] === 'continue');
      let value = textFromWordXml(cellXml);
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
  return rows;
}

// خواندن جدول‌های Word (سطح بالا). جدول تودرتو نادر است؛ برای جلوگیری از خرابی، اولین سطح کافی است.
async function parseDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const file = zip.file('word/document.xml');
  if (!file) throw new Error('فایل Word معتبر نیست (document.xml پیدا نشد).');
  const xml = await file.async('string');
  const tables = [];
  const tblRe = /<w:tbl(?:\s[^>]*)?>([\s\S]*?)<\/w:tbl>/g;
  let tm, idx = 0;
  while ((tm = tblRe.exec(xml))) {
    const rows = parseWordTableRows(tm[1]);
    if (rows.length) { tables.push(rows); idx++; }
  }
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
const RTL_WORDS = ['ردیف', 'شماره', 'مورد', 'وارسی', 'شرح', 'بازرسی', 'بازدید', 'کنترل', 'ساعت', 'روز', 'هفته', 'ماه', 'سال', 'بخش', 'پارامتر', 'مقدار', 'مجاز', 'واحد', 'توضیح', 'توضیحات', 'ملاحظات', 'روش', 'مرجع', 'استاندارد', 'فشار', 'دما', 'آب', 'دیگ', 'بخار', 'پمپ', 'مشعل', 'بررسی', 'سرویس', 'تست', 'عملکرد', 'نشتی', 'سطح', 'شیر', 'روغن', 'فیلتر', 'تمیز', 'روزانه', 'هفتگی', 'ماهانه', 'فصلی', 'سالانه', 'بدنه', 'الکترود', 'جرقه', 'گاز', 'ورودی', 'خروجی', 'بار', 'درجه', 'آمپر', 'ولتاژ', 'زمان', 'انجام', 'ثبت', 'شروع', 'پایان', 'نتیجه', 'وضعیت', 'تاریخ', 'امضا', 'نام', 'کد', 'دستگاه', 'تجهیز', 'نگهداشت', 'پیشگیرانه', 'چک', 'لیست', 'صفحه', 'شنبه', 'یکشنبه', 'دوشنبه', 'سه شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'باید', 'شود', 'باشد', 'کنید', 'گردد', 'برای', 'های', 'هر', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'تا'];
const persianWordScore = (s) => {
  let n = 0;
  for (const w of RTL_WORDS) {
    let idx = 0;
    while ((idx = s.indexOf(w, idx)) >= 0) { n++; idx += w.length; }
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
export function maybeFixReversed(s) {
  const v = clean(s);
  if (!FA_LETTER_RE.test(v)) return v;
  const rev = clean(unreverseRtl(v));
  const a = persianWordScore(v);
  const b = persianWordScore(rev);
  return b >= a + 1 && b >= 1 ? rev : v;
}

// تبدیل آیتم‌های متنی PDF به سطر و ستون با استفاده از مختصات x/y.
// pdf-parse به‌صورت پیش‌فرض فقط بر اساس y خط جدید می‌گذارد و ستون‌های جدول را به هم می‌چسباند.
export function pdfPageToLines(textContent) {
  const items = (textContent?.items || [])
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
  if (!items.length) return '';
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of items) {
    const tol = Math.max(2, it.h * 0.45);
    const line = lines.find((l) => Math.abs(l.y - it.y) <= tol);
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  lines.sort((a, b) => b.y - a.y);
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

async function parsePdf(buffer) {
  let pdfParse;
  try {
    const mod = await import('pdf-parse/lib/pdf-parse.js');
    pdfParse = mod.default || mod;
  } catch {
    const mod = await import('pdf-parse');
    pdfParse = mod.default || mod;
  }
  const pdfPageRender = async (pageData) => {
    const textContent = await pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
    return pdfPageToLines(textContent);
  };
  const result = await pdfParse(buffer, { pagerender: pdfPageRender });
  const pages = String(result?.text || '').split(/\f/);
  const PAGE_NO_RE = /^(صفحه\s*\d+(\s*از\s*\d+)?|page\s*\d+(\s*of\s*\d+)?|\d+\s*\/\s*\d+)$/i;
  const isHeaderRow = (row) => {
    const cells = (row || []).map(clean).filter(Boolean);
    if (cells.length < 2) return false;
    const mapped = Object.values(suggestChecklistMapping(cells, []).mapping || {}).filter((k) => k && k !== 'ignore' && k !== 'ordinal').length;
    return mapped >= 2;
  };
  const rowKey = (row) => (row || []).map(clean).join('|');
  const blocks = [];
  let pageNo = 0;
  for (const pageText of pages) {
    pageNo++;
    const rawLines = pageText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!rawLines.length) continue;
    const rows = rawLines.map((line) => {
      // ستون‌ها با تب (از مختصات) یا فاصلهٔ زیاد یا | از هم جدا شده‌اند.
      const parts = line.split(/\t|\s{2,}|\s*\|\s*/).map(maybeFixReversed).filter(Boolean);
      return parts.length ? parts : [maybeFixReversed(line)];
    }).filter((r) => r.length && !(r.length === 1 && PAGE_NO_RE.test(r[0])));
    if (!rows.length) continue;
    const prev = blocks[blocks.length - 1];
    if (prev) {
      const firstIsHeader = isHeaderRow(rows[0]);
      const prevHeader = prev.rows.find(isHeaderRow);
      const sameHeader = firstIsHeader && prevHeader && rowKey(rows[0]) === rowKey(prevHeader);
      const firstIsTitle = rows[0].filter(Boolean).length === 1 && !firstIsHeader;
      const hasHeaderSoon = rows.slice(0, 3).some(isHeaderRow);
      if (sameHeader) {
        // ادامهٔ همان جدول در صفحهٔ بعد؛ سرستون تکراری دوباره اضافه نمی‌شود.
        prev.rows.push(...rows.slice(1));
        continue;
      }
      if (!firstIsHeader && !firstIsTitle && !hasHeaderSoon) {
        prev.rows.push(...rows);
        continue;
      }
    }
    blocks.push({ name: `صفحه ${pageNo}`, source: 'pdf', rows });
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
      if (!table.rows.length) continue;
      const analysis = suggestChecklistMapping(table.headers, table.rows);
      const name = parts.length > 1 ? `${b.name} - جدول ${j + 1}` : b.name;
      out.push({
        name,
        source: b.source,
        headers: table.headers,
        rows: table.rows,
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
