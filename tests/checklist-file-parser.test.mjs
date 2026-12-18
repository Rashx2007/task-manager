// File parser for checklist imports: Excel, Word and text (no real network/DB).
import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { parseChecklistFile, pdfPageToLines, pdfTextToBlocks, pdfTextContentToRows, maybeFixReversed } from '../lib/checklist-file-parser.js';
import { blockToTable, suggestChecklistMapping, applyChecklistMapping } from '../lib/checklist-import.mjs';

test('Excel file with two sheets and two tables per sheet returns all checklists', async () => {
  const wb = new ExcelJS.Workbook();
  const ws1 = wb.addWorksheet('روزانه');
  ws1.addRow(['برنامه روزانه دیگ']);
  ws1.addRow([]);
  ws1.addRow(['ردیف', 'مورد وارسی', 'ساعت', 'توضیح']);
  ws1.addRow(['۱', 'سطح آب', '۷، ۱۵، ۲۳', '']);
  ws1.addRow(['۲', 'فشار', '۷، ۱۵، ۲۳', '']);
  ws1.addRow([]);
  ws1.addRow(['ردیف', 'مورد وارسی', 'پارامتر', 'مقدار']);
  ws1.addRow(['۱', 'فشار گاز', 'فشار', '۰٫۵ تا ۱']);
  const ws2 = wb.addWorksheet('هفتگی');
  ws2.addRow(['ردیف', 'مورد وارسی', 'روز', 'ساعت']);
  ws2.addRow(['۱', 'بازدید فن', 'شنبه', '8']);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const drafts = await parseChecklistFile({ name: 'checklist.xlsx', buffer });
  assert.equal(drafts.length, 3);
  assert.equal(drafts[0].headers.join('|'), 'ردیف|مورد وارسی|ساعت|توضیح');
  assert.equal(drafts[0].rows.length, 2);
  assert.equal(drafts[1].headers.join('|'), 'ردیف|مورد وارسی|پارامتر|مقدار');
  assert.equal(drafts[1].mapping[2], 'paramName');
  // روز و ساعت با تناقض نوع داده جابه‌جا پیشنهاد می‌شوند.
  assert.equal(drafts[2].mapping[2], 'dayOfWeek');
  assert.equal(drafts[2].mapping[3], 'hoursText');
  assert.ok(drafts[2].issues.length >= 1);
});

test('Word file with two tables returns two checklists', async () => {
  const zip = new JSZip();
  const tbl = (rows) => `<w:tbl>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc><w:p><w:r><w:t>${c}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document><w:body>${tbl([['ردیف', 'مورد وارسی', 'ساعت'], ['۱', 'سطح آب', '7، 15']])}${tbl([['ردیف', 'مورد وارسی'], ['۱', 'بازدید روغن']])}</w:body></w:document>`);
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const drafts = await parseChecklistFile({ name: 'checklist.docx', buffer });
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].rows[0][1], 'سطح آب');
  assert.equal(drafts[1].headers.join('|'), 'ردیف|مورد وارسی');
  assert.equal(drafts[1].rows[0][1], 'بازدید روغن');
});

test('CSV text file is parsed into one checklist', async () => {
  const buffer = Buffer.from('ردیف,مورد وارسی,ساعت\n۱,سطح آب,"۷، ۱۵"\n۲,فشار,۸\n', 'utf8');
  const drafts = await parseChecklistFile({ name: 'checklist.csv', buffer });
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].headers.join('|'), 'ردیف|مورد وارسی|ساعت');
  assert.equal(drafts[0].rows.length, 2);
  assert.equal(drafts[0].mapping[2], 'hoursText');
});

test('Excel merged cells and tables without blank rows are read correctly', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('روزانه');
  ws.addRow(['چک‌لیست روزانه دیگ']);
  ws.mergeCells('A1:E1');
  ws.addRow(['ردیف', 'بخش', 'شرح بازرسی', 'ساعت', 'توضیح']);
  ws.addRow([1, 'بدنه', 'بازدید شیرها', '۷، ۱۵', '']);
  ws.addRow([2, '', 'کنترل سطح آب', '۸', '']);
  ws.mergeCells('B3:B4');
  ws.addRow(['چک‌لیست هفتگی']);
  ws.addRow(['ردیف', 'روز هفته', 'مورد وارسی', 'روش بازرسی']);
  ws.addRow([1, 'سه شنبه', 'بازدید پمپ', 'مشاهده']);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const drafts = await parseChecklistFile({ name: 'merged.xlsx', buffer });
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].headers.join('|'), 'ردیف|بخش|شرح بازرسی|ساعت|توضیح');
  assert.equal(drafts[0].rows[0][1], 'بدنه');
  assert.equal(drafts[0].rows[1][1], 'بدنه');
  assert.equal(drafts[1].headers.join('|'), 'ردیف|روز هفته|مورد وارسی|روش بازرسی');
  assert.equal(drafts[1].mapping[1], 'dayOfWeek');
});

test('Word vertical merge repeats the section value', async () => {
  const zip = new JSZip();
  const cell = (text, vMerge) => `<w:tc><w:tcPr>${vMerge === 'restart' ? '<w:vMerge w:val="restart"/>' : vMerge === 'continue' ? '<w:vMerge/>' : ''}</w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
  const row = (cells) => `<w:tr>${cells.map((c) => (typeof c === 'string' ? cell(c) : cell(c.t, c.vMerge))).join('')}</w:tr>`;
  const tbl = `<w:tbl>${row(['ردیف', 'بخش', 'مورد وارسی', 'ساعت'])}${row(['1', { t: 'بدنه', vMerge: 'restart' }, 'بازدید شیرها', '۸'])}${row(['2', { t: '', vMerge: 'continue' }, 'کنترل سطح آب', '۱۶'])}</w:tbl>`;
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document><w:body>${tbl}</w:body></w:document>`);
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const drafts = await parseChecklistFile({ name: 'merged.docx', buffer });
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].rows[0][1], 'بدنه');
  assert.equal(drafts[0].rows[1][1], 'بدنه');
});

test('PDF text items are grouped into rows and columns by position', () => {
  const mk = (str, x, y, w = 20) => ({ str, transform: [10, 0, 0, 10, x, y], width: w });
  const text = pdfPageToLines({ items: [
    mk('ردیف', 10, 100, 20), mk('مورد وارسی', 100, 100, 50), mk('ساعت', 250, 100, 20),
    mk('1', 10, 80, 5), mk('بازدید فن', 100, 80, 50), mk('۸', 250, 80, 8),
  ] });
  const lines = text.split('\f')[0].split('\n');
  assert.equal(lines[0], 'ردیف\tمورد وارسی\tساعت');
  assert.equal(lines[1], '1\tبازدید فن\t۸');
});

test('reversed Persian PDF text is corrected without breaking numbers', () => {
  assert.equal(maybeFixReversed('فیدر'), 'ردیف');
  assert.equal(maybeFixReversed('۰٫۴ ات ۰٫۲'), '۰٫۲ تا ۰٫۴');
  assert.equal(maybeFixReversed('ردیف'), 'ردیف');
  // واژهٔ درست نباید به‌خاطر واژه‌های کوتاه داخل آن برعکس شود.
  assert.equal(maybeFixReversed('دمپرها'), 'دمپرها');
  assert.equal(maybeFixReversed('جلوگيري از يخ زدگي باز بمانند.'), 'جلوگیری از یخ زدگی باز بمانند.');
  // پرانتزهای آینه‌ای در متن راست‌به‌چپ اصلاح می‌شوند.
  assert.equal(maybeFixReversed('صحت نشان دهنده ها ) فشارسنج ها ('), 'صحت نشان دهنده ها ( فشارسنج ها )');
});

test('PDF rows are aligned to header columns by x even when device columns are empty', () => {
  const mk = (str, x, y, w = 20) => ({ str, transform: [10, 0, 0, 10, x, y], width: w });
  const rows = pdfTextContentToRows({ items: [
    mk('شماره 1', 100, 100, 30), mk('موارد', 300, 100, 20), mk('ردیف', 380, 100, 16),
    mk('۱', 384, 80, 5), mk('بازدید شیرها', 300, 80, 60),
    mk('۲', 384, 60, 5), mk('ساعت تعویض پمپ ها', 300, 60, 70),
  ] });
  // سطر داده نباید به‌عنوان سرستون جدید شناخته شود.
  assert.equal(rows.length, 3);
  assert.equal(rows[0].join('|'), 'شماره 1|موارد|ردیف');
  assert.equal(rows[1].join('|'), '|بازدید شیرها|۱');
  assert.equal(rows[2].join('|'), '|ساعت تعویض پمپ ها|۲');
  const { mapping } = suggestChecklistMapping(rows[0], [rows[1], rows[2]]);
  assert.equal(mapping[0], 'ignore');
  assert.equal(mapping[1], 'text');
  assert.equal(mapping[2], 'ordinal');
  const items = applyChecklistMapping(rows[0], [rows[1], rows[2]], mapping);
  assert.equal(items.map((i) => i.text).join('|'), 'بازدید شیرها|ساعت تعویض پمپ ها');
});

test('Word file with a wrapper table around nested checklist tables returns the inner tables', async () => {
  const zip = new JSZip();
  const cell = (xml) => `<w:tc>${xml}</w:tc>`;
  const row = (cells) => `<w:tr>${cells.map(cell).join('')}</w:tr>`;
  const tbl = (rows) => `<w:tbl>${rows.map(row).join('')}</w:tbl>`;
  const p = (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const inner1 = tbl([
    [`<w:p><w:r><w:t>ردیف</w:t></w:r></w:p>`, p('مورد وارسی')],
    [p('۱'), p('سطح آب')],
  ]);
  const inner2 = tbl([
    [p('ردیف'), p('روز هفته'), p('مورد وارسی')],
    [p('۱'), p('شنبه'), p('بازدید فن')],
  ]);
  // جدول بیرونی تک‌ستونی که فقط دو جدول داخلی را در خود دارد.
  const wrapper = tbl([[`${inner1}${inner2}`]]);
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document><w:body>${wrapper}</w:body></w:document>`);
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const drafts = await parseChecklistFile({ name: 'nested.docx', buffer });
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].headers.slice(0, 2).join('|'), 'ردیف|مورد وارسی');
  assert.equal(drafts[0].rows[0][1], 'سطح آب');
  assert.equal(drafts[1].headers.slice(0, 3).join('|'), 'ردیف|روز هفته|مورد وارسی');
  assert.equal(drafts[1].rows[0][2], 'بازدید فن');
});

test('Word file with a nested table inside a real outer table keeps both tables', async () => {
  const zip = new JSZip();
  const p = (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const inner = `<w:tbl><w:tr><w:tc>${p('شرح')}</w:tc><w:tc>${p('وضعیت')}</w:tc></w:tr><w:tr><w:tc>${p('بررسی فشار')}</w:tc><w:tc>${p('')}</w:tc></w:tr></w:tbl>`;
  const outer = `<w:tbl>
    <w:tr><w:tc>${p('ردیف')}</w:tc><w:tc>${p('مورد وارسی')}</w:tc></w:tr>
    <w:tr><w:tc>${p('۱')}</w:tc><w:tc>${inner}</w:tc></w:tr>
  </w:tbl>`;
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document><w:body>${outer}</w:body></w:document>`);
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const drafts = await parseChecklistFile({ name: 'outer-nested.docx', buffer });
  assert.ok(drafts.length >= 2);
  assert.equal(drafts[0].headers.slice(0, 2).join('|'), 'ردیف|مورد وارسی');
  assert.equal(drafts[1].rows[0][0], 'بررسی فشار');
});

test('PDF side-by-side tables with a repeated header are split into separate checklists', () => {
  const page = [
    'ردیف\tموارد\tوضعیت\tردیف\tموارد\tوضعیت',
    '1\tتعداد پمپ های روشن\t\t1\tفشار آب ورودی\t',
    '2\tساعت تعویض پمپ ها\t\t2\tفشار خروجی\t',
    'نفر بازرسي کننده : امضاء : تاریخ :',
  ].join('\n');
  const blocks = pdfTextToBlocks([page]);
  assert.equal(blocks.length, 2);
  assert.ok(blocks[0].rows.length >= 3);
  assert.equal(blocks[0].rows[1].join('|'), '1|تعداد پمپ های روشن');
  assert.equal(blocks[1].rows[0].join('|'), 'ردیف|موارد|وضعیت');
  assert.equal(blocks[1].rows[1].join('|'), '1|فشار آب ورودی');
  const t0 = blockToTable(blocks[0].rows);
  const t1 = blockToTable(blocks[1].rows);
  const a0 = suggestChecklistMapping(t0.headers, t0.rows);
  const a1 = suggestChecklistMapping(t1.headers, t1.rows);
  const i0 = applyChecklistMapping(t0.headers, t0.rows, a0.mapping);
  const i1 = applyChecklistMapping(t1.headers, t1.rows, a1.mapping);
  assert.equal(i0.map((i) => i.text).join('|'), 'تعداد پمپ های روشن|ساعت تعویض پمپ ها');
  assert.equal(i1.map((i) => i.text).join('|'), 'فشار آب ورودی|فشار خروجی');
});

test('old binary Office formats are rejected with a clear message', async () => {
  await assert.rejects(parseChecklistFile({ name: 'old.xls', buffer: Buffer.alloc(0) }), /xlsx/);
  await assert.rejects(parseChecklistFile({ name: 'old.doc', buffer: Buffer.alloc(0) }), /xlsx/);
});
