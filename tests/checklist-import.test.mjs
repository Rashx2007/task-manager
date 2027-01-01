// Pure checklist import/mapping helpers. No file, database or framework calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCellType, inferColumnType, suggestChecklistMapping, applyChecklistMapping,
  swapChecklistFields, splitTableBlocks, blockToTable, isNoiseRow,
} from '../lib/checklist-import.mjs';

test('cell type detects hours, weekdays, numbers and text', () => {
  assert.equal(detectCellType('۷، ۱۵، ۲۳'), 'hour');
  assert.equal(detectCellType('8:00'), 'hour');
  assert.equal(detectCellType('شنبه'), 'weekday');
  assert.equal(detectCellType('شنبه، دوشنبه'), 'weekday');
  assert.equal(detectCellType('۱۲'), 'number');
  assert.equal(detectCellType('بله'), 'boolean');
  assert.equal(detectCellType('فشار گاز قبل از رگلاتور'), 'text');
  assert.equal(detectCellType(''), 'empty');
});

test('weekday with space is detected and duplicate headers are resolved by data type', () => {
  assert.equal(detectCellType('سه شنبه'), 'weekday');
  assert.equal(detectCellType('سه‌شنبه'), 'weekday');
  const { mapping, issues } = suggestChecklistMapping(
    ['ردیف', 'مورد وارسی', 'توضیح', 'توضیح'],
    [['1', 'بازدید', 'نکته', '۸، ۱۶']],
  );
  assert.equal(mapping[2], 'note');
  assert.equal(mapping[3], 'hoursText');
  assert.ok(issues.some((i) => i.columnIndex === 3));
});

test('splitTableBlocks splits repeated headers without blank rows and keeps the title with the next table', () => {
  const rows = [
    ['عنوان اول'], ['ردیف', 'مورد وارسی', 'ساعت'], ['1', 'الف', '۸'],
    ['عنوان دوم'], ['ردیف', 'روز هفته', 'مورد وارسی'], ['1', 'شنبه', 'ب'],
  ];
  const blocks = splitTableBlocks(rows);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[1][0][0], 'عنوان دوم');
});

test('mapping moves day names out of the hour column and vice versa', () => {
  const headers = ['ردیف', 'مورد وارسی', 'ساعت', 'روز', 'توضیح'];
  const rows = [
    ['۱', 'بررسی فن', 'شنبه، دوشنبه', '7، 15، 23', ''],
    ['۲', 'بررسی پمپ', 'چهارشنبه', '8، 16', ''],
  ];
  const { mapping, issues } = suggestChecklistMapping(headers, rows);
  assert.equal(mapping[0], 'ordinal');
  assert.equal(mapping[1], 'text');
  assert.equal(mapping[2], 'dayOfWeek');
  assert.equal(mapping[3], 'hoursText');
  assert.equal(mapping[4], 'note');
  assert.ok(issues.some((i) => i.suggestedField === 'dayOfWeek'));
  assert.ok(issues.some((i) => i.suggestedField === 'hoursText'));
  const items = applyChecklistMapping(headers, rows, mapping);
  assert.equal(items.length, 2);
  assert.equal(items[0].text, 'بررسی فن');
  assert.equal(items[0].dayOfWeek, 'شنبه، دوشنبه');
  assert.equal(items[0].hoursText, '7، 15، 23');
  assert.equal(items[1].ordinal, 2);
});

test('mapping covers all supported checklist item columns', () => {
  const headers = ['بخش', 'مورد وارسی', 'پارامتر', 'نوع مقدار', 'مقدار مجاز', 'واحد', 'ساعت‌های ثبت', 'روز هفته', 'روش بازرسی', 'مرجع', 'توضیح'];
  const rows = [['دیگ', 'فشار گاز', 'فشار', 'عدد', '0.5 تا 1', 'بار', '', '', 'خواندن مانومتر', 'دستورالعمل ۱۲', 'در محدوده باشد']];
  const { mapping, issues } = suggestChecklistMapping(headers, rows);
  assert.equal(issues.filter((i) => i.from === null).length, 0);
  const items = applyChecklistMapping(headers, rows, mapping);
  assert.equal(items[0].section, 'دیگ');
  assert.equal(items[0].paramName, 'فشار');
  assert.equal(items[0].paramType, 'عدد');
  assert.equal(items[0].paramValue, '0.5 تا 1');
  assert.equal(items[0].unit, 'بار');
  assert.equal(items[0].method, 'خواندن مانومتر');
  assert.equal(items[0].reference, 'دستورالعمل ۱۲');
  assert.equal(items[0].note, 'در محدوده باشد');
});

test('unknown column gets a suggested field and an issue to confirm', () => {
  const headers = ['شرح کار', 'ستون ناشناس'];
  const rows = [['بررسی روغن', '۸، ۱۶'], ['بررسی آب', '۱۲']];
  const { mapping, issues } = suggestChecklistMapping(headers, rows);
  assert.equal(mapping[0], 'text');
  assert.equal(typeof mapping[1], 'string');
  assert.ok(issues.length >= 1);
});

test('user mapping is applied to every row and swaps fields across items', () => {
  const headers = ['مورد وارسی', 'الف', 'ب'];
  const rows = [['مورد ۱', 'روز', '8'], ['مورد ۲', 'شب', '16']];
  const mapping = { 0: 'text', 1: 'dayOfWeek', 2: 'hoursText' };
  const items = applyChecklistMapping(headers, rows, mapping);
  assert.equal(items.map((i) => `${i.dayOfWeek}/${i.hoursText}`).join('|'), 'روز/8|شب/16');
  const swapped = swapChecklistFields(items, 'dayOfWeek', 'hoursText');
  assert.equal(swapped.map((i) => `${i.dayOfWeek}/${i.hoursText}`).join('|'), '8/روز|16/شب');
  // original list is not changed
  assert.equal(items[0].dayOfWeek, 'روز');
});

test('table blocks split on blank rows and skip title rows above the header', () => {
  const rows = [
    ['برنامه روزانه دیگ'],
    [],
    ['ردیف', 'موارد', 'ساعت'],
    ['۱', 'سطح آب', '۷، ۱۵، ۲۳'],
    [],
    ['برنامه هفتگی'],
    ['ردیف', 'موارد'],
    ['۱', 'بازدید فن'],
  ];
  const blocks = splitTableBlocks(rows);
  assert.equal(blocks.length, 2);
  const t1 = blockToTable(blocks[0]);
  assert.equal(t1.headers.join('|'), 'ردیف|موارد|ساعت');
  assert.equal(t1.rows.length, 1);
  assert.equal(t1.rows[0][1], 'سطح آب');
  assert.ok(t1.titleRows.includes('برنامه روزانه دیگ'));
  const t2 = blockToTable(blocks[1]);
  assert.equal(t2.headers.join('|'), 'ردیف|موارد');
  assert.equal(t2.rows.length, 1);
});

test('column type inference reports dominant type and mixed columns', () => {
  const rows = [['۷، ۱۵، ۲۳'], ['۸، ۱۶'], ['۷، ۱۵، ۲۳']];
  const t = inferColumnType(rows, 0);
  assert.equal(t.dominant, 'hour');
  assert.equal(t.mixed, false);
  const mixed = inferColumnType([['شنبه'], ['7، 15']], 0);
  assert.equal(mixed.mixed, true);
});

test('device number columns in real PDF forms are ignored, not treated as checklist fields', () => {
  const headers = ['ردیف', 'موارد', 'شماره 1', 'شماره 2', 'شماره 12'];
  const rows = [['۱', 'سطح آب', '', ''], ['۲', 'فشار', '', '']];
  const { mapping } = suggestChecklistMapping(headers, rows);
  assert.equal(mapping[0], 'ordinal');
  assert.equal(mapping[1], 'text');
  assert.equal(mapping[2], 'ignore');
  assert.equal(mapping[3], 'ignore');
  assert.equal(mapping[4], 'ignore');
  const headers2 = ['ردیف', 'موارد', 'شماره دستگاه', 'شماره دستگاه'];
  assert.equal(suggestChecklistMapping(headers2, [['۱', 'سطح آب', '', '']]).mapping[2], 'ignore');
});

test('wrapped PDF rows join the previous item and signature/footer rows are dropped', () => {
  const headers = ['ردیف', 'موارد', 'شماره 1', 'شماره 2'];
  const rows = [
    ['١', 'كويلها و لوله هاي مسير تابستاني در', '', ''],
    ['', 'زمان خاموشي تخليه شوند و شير هاي', '', ''],
    ['', 'تخليه مربوطه در زمان خاموشي جهت', '', ''],
    ['', 'جلوگيري از يخ زدگي باز بمانند.', '', ''],
    ['٢', 'صحت نشان دهنده ها', '', ''],
    ['', 'نفر بازرسي كننده : امضاء : تاریخ :', '', ''],
    ['', 'سایر توضیحات :', '', ''],
    ['', 'شنبه سه شنبه دوشنبه یکشنبه', '', ''],
  ];
  const { mapping } = suggestChecklistMapping(headers, rows);
  const items = applyChecklistMapping(headers, rows, mapping);
  assert.equal(items.length, 2);
  assert.equal(items[0].text, 'کویلها و لوله های مسیر تابستانی در زمان خاموشی تخلیه شوند و شیر های تخلیه مربوطه در زمان خاموشی جهت جلوگیری از یخ زدگی باز بمانند.');
  assert.equal(items[1].text, 'صحت نشان دهنده ها');
  assert.ok(isNoiseRow(['نفر بازرسي كننده :', 'امضاء :', 'تاریخ :']));
  assert.ok(isNoiseRow(['برنامه روزانه سرویس دستگاه‌ها']));
  assert.equal(isNoiseRow(['۱', 'بازدید شیرها']), false);
});

test('a numbered data row is never split off as a repeated header', () => {
  const rows = [
    ['ردیف', 'بخش', 'مورد وارسی', 'ساعت‌های ثبت', 'توضیح'],
    ['5', 'خاموشی چیلر جذبی', 'اسیدشویی قسمت‌های نیازمند انجام شود', '', 'در صورت نیاز، ابزوربر و کندانسور جداگانه اسیدشویی شوند و از inhibitor استفاده شود؛ لیتیم بروماید پیش از اسیدشویی تخلیه شود.'],
  ];
  const blocks = splitTableBlocks(rows);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].length, 2);
});
