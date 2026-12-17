// File parser for checklist imports: Excel, Word and text (no real network/DB).
import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { parseChecklistFile } from '../lib/checklist-file-parser.js';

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

test('old binary Office formats are rejected with a clear message', async () => {
  await assert.rejects(parseChecklistFile({ name: 'old.xls', buffer: Buffer.alloc(0) }), /xlsx/);
  await assert.rejects(parseChecklistFile({ name: 'old.doc', buffer: Buffer.alloc(0) }), /xlsx/);
});
