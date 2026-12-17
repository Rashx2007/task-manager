// Server-side parser for checklist files: Excel (.xlsx), Word (.docx), PDF and text.
// Returns an array of raw table blocks: [{ name, source, headers, rows, titleRows }].
import path from 'node:path';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { blockToTable, splitTableBlocks, findHeaderRowIndex, suggestChecklistMapping } from './checklist-import.mjs';

const clean = (s) => String(s ?? '').replace(/\u200c/g, ' ').replace(/[ \t]+/g, ' ').trim();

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
    for (let c = 1; c <= count; c++) values.push(clean(cellToString(row.getCell(c).value)));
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
  // متن سلول: هر <w:t> محتوای متنی و <w:br/>/<w:p> فاصله
  let out = '';
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br\s*\/>|<\/w:p>/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[0].startsWith('<w:t')) out += decodeXml(m[1]);
    else out += ' ';
  }
  return clean(out);
}

async function parseDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const file = zip.file('word/document.xml');
  if (!file) throw new Error('فایل Word معتبر نیست (document.xml پیدا نشد).');
  const xml = await file.async('string');
  const tables = [];
  const tblRe = /<w:tbl(?:\s[^>]*)?>([\s\S]*?)<\/w:tbl>/g;
  let tm, idx = 0;
  while ((tm = tblRe.exec(xml))) {
    const tableXml = tm[1];
    const rows = [];
    const trRe = /<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g;
    let tr;
    while ((tr = trRe.exec(tableXml))) {
      const row = [];
      const tcRe = /<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g;
      let tc;
      while ((tc = tcRe.exec(tr[1]))) row.push(textFromWordXml(tc[1]));
      if (row.length) rows.push(row);
    }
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

async function parsePdf(buffer) {
  let pdfParse;
  try {
    const mod = await import('pdf-parse/lib/pdf-parse.js');
    pdfParse = mod.default || mod;
  } catch {
    const mod = await import('pdf-parse');
    pdfParse = mod.default || mod;
  }
  const result = await pdfParse(buffer, { pagerender: undefined });
  const pages = String(result?.text || '').split(/\f/);
  const blocks = [];
  let pageNo = 0;
  for (const pageText of pages) {
    pageNo++;
    const rawLines = pageText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rows = rawLines.map((line) => {
      // ستون‌ها معمولاً با فاصلهٔ زیاد یا تب یا | از هم جدا شده‌اند.
      const parts = line.split(/\t|\s{2,}|\s*\|\s*/).map(clean).filter(Boolean);
      return parts.length ? parts : [line];
    }).filter((r) => r.length);
    // صفحه‌هایی که چند سرستون دارند را به چند جدول تقسیم می‌کنیم.
    let start = 0;
    for (let i = 1; i < rows.length; i++) {
      if (findHeaderRowIndex([rows[i]]) === 0) {
        const cells = rows[i].map((c) => clean(c)).filter(Boolean);
        const hits = suggestChecklistMapping(cells, []).mapping;
        const mapped = Object.values(hits || {}).filter((k) => k && k !== 'ignore').length;
        if (mapped >= 2 && i - start >= 2) {
          blocks.push({ name: `صفحه ${pageNo} - جدول ${blocks.length + 1}`, source: 'pdf', rows: rows.slice(start, i) });
          start = i;
        }
      }
    }
    if (rows.length) blocks.push({ name: `صفحه ${pageNo} - جدول ${blocks.length + 1}`, source: 'pdf', rows: rows.slice(start) });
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
    for (const block of blocks.length ? blocks : [b.rows]) {
      if (!block || !block.length) continue;
      const table = blockToTable(block);
      if (!table.rows.length && !table.headers.some(Boolean)) continue;
      const analysis = suggestChecklistMapping(table.headers, table.rows);
      out.push({
        name: b.name,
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
