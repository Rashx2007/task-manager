// File parser for checklist imports: Excel, Word and text (no real network/DB).
import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { parseChecklistFile, pdfPageToLines, maybeFixReversed } from '../lib/checklist-file-parser.js';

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
});

test('old binary Office formats are rejected with a clear message', async () => {
  await assert.rejects(parseChecklistFile({ name: 'old.xls', buffer: Buffer.alloc(0) }), /xlsx/);
  await assert.rejects(parseChecklistFile({ name: 'old.doc', buffer: Buffer.alloc(0) }), /xlsx/);
});
