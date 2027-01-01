// Pure helpers to map imported checklist tables to checklist item columns.
// Works on already-extracted headers/rows; no file or database access.

export const CHECKLIST_FIELDS = [
  { key: 'section', label: 'بخش / گروه', aliases: ['بخش', 'گروه', 'قسمت', 'سیستم', 'دستگاه فرعی', 'unit name', 'section', 'category', 'group'] },
  { key: 'text', label: 'مورد وارسی', required: true, aliases: ['مورد وارسی', 'موارد وارسی', 'موارد بازرسی', 'موارد', 'مورد', 'شرح', 'شرح کار', 'شرح بازرسی', 'شرح بازدید', 'شرح کنترل', 'شرح تست', 'شرح فعالیت', 'شرح عملیات', 'شرح مورد', 'آیتم', 'عنوان', 'فعالیت', 'اقدام', 'item', 'description', 'task', 'activity'] },
  { key: 'paramName', label: 'پارامتر', aliases: ['پارامتر', 'پارامترها', 'نام پارامتر', 'پارامتر اندازه‌گیری', 'parameter'] },
  { key: 'paramType', label: 'نوع مقدار', aliases: ['نوع مقدار', 'نوع داده', 'نوع پارامتر', 'نوع ثبت', 'data type', 'parameter type'] },
  { key: 'paramValue', label: 'مقدار / بازه', aliases: ['مقدار', 'مقدار مجاز', 'مقدار مورد انتظار', 'مقدار استاندارد', 'حد مجاز', 'بازه', 'بازه مجاز', 'بازه قابل قبول', 'استاندارد', 'مقدار/بازه', 'value', 'expected', 'range'] },
  { key: 'unit', label: 'واحد', aliases: ['واحد', 'واحد اندازه‌گیری', 'unit'] },
  { key: 'hoursText', label: 'ساعت‌های ثبت', aliases: ['ساعت', 'ساعت‌ها', 'ساعت ثبت', 'ساعات', 'ساعات ثبت', 'ساعت انجام', 'زمان', 'زمان‌ها', 'ساعت‌های بازرسی', 'hours', 'hour', 'time'] },
  { key: 'dayOfWeek', label: 'روز هفته', aliases: ['روز', 'روزها', 'روز هفته', 'روزهای هفته', 'روز انجام', 'day', 'weekday', 'days'] },
  { key: 'method', label: 'روش / معیار بازرسی', aliases: ['روش', 'روش بازرسی', 'روش انجام', 'معیار', 'معیار پذیرش', 'روش/معیار', 'method', 'criteria'] },
  { key: 'reference', label: 'مرجع / استاندارد', aliases: ['مرجع', 'استاندارد', 'کد', 'کد استاندارد', 'کد دستورالعمل', 'شماره دستورالعمل', 'مستند', 'reference', 'standard', 'code'] },
  { key: 'note', label: 'توضیح', aliases: ['توضیح', 'توضیحات', 'توضیحات تکمیلی', 'ملاحظات', 'ملاحظه', 'یادداشت', 'نکته', 'نظرات', 'note', 'notes', 'comment', 'remark'] },
  { key: 'ordinal', label: 'ردیف (شماره)', aliases: ['ردیف', 'شماره', 'شماره ردیف', 'شماره مورد', 'no', 'row', '#'] },
  { key: 'ignore', label: 'نادیده گرفتن', aliases: [] },
];
export const CHECKLIST_FIELD_LABELS = Object.fromEntries(CHECKLIST_FIELDS.map((f) => [f.key, f.label]));
export const ITEM_FIELDS = ['section', 'text', 'paramName', 'paramType', 'paramValue', 'unit', 'hoursText', 'dayOfWeek', 'method', 'reference', 'note'];

const FA_DIGITS = (s) => String(s ?? '')
  .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
  .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
  .replace(/٫/g, '.')
  .replace(/٬/g, '');
const clean = (s) => String(s ?? '')
  .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
  .normalize('NFKC')
  .replace(/\u200c/g, ' ')
  .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
  .replace(/\s+/g, ' ').trim();
const normalizeHeader = (s) => clean(s).toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[()\[\]{}:：*]/g, '').trim();
const isHourList = (s) => {
  const v = clean(FA_DIGITS(s));
  if (!v) return false;
  // فقط ساعت/عدد با جداکننده یا بازهٔ ساعتی مانند «۸»، «7، 15، 23»، «۸:۰۰»، «۷-۱۵-۲۳»
  return /^[\d\s:.,،؛;\-–—/]+$/.test(v) && /\d/.test(v) && !/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(v);
};
const WD = 'شنبه|یک\\s*شنبه|دو\\s*شنبه|سه\\s*شنبه|چهار\\s*شنبه|پنج\\s*شنبه|جمعه|sat(?:urday)?|sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?';
const WEEKDAY_RE = new RegExp(`^(?:${WD})(?:\\s*[,،/و\\-]\\s*(?:${WD}))*$`, 'i');
const YESNO_RE = /^(بله|خیر|دارد|ندارد|دارد\/ندارد|سالم|معیوب|درست|نادرست|مطلوب|نامطلوب|ok|nok|yes|no|true|false|✓|✗|×|√|نرمال|غیرنرمال)$/i;
const DATE_RE = /^(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})$/;

// نوع دادهٔ یک خانه را تشخیص می‌دهد: empty, hour, weekday, date, number, boolean, text
export function detectCellType(value) {
  const v = clean(value);
  if (!v) return 'empty';
  const latin = FA_DIGITS(v);
  if (WEEKDAY_RE.test(v)) return 'weekday';
  if (DATE_RE.test(latin)) return 'date';
  // یک عدد تنها «عدد» است؛ فهرست ساعت‌ها با جداکننده یا ساعت:دقیقه «ساعت» است.
  if (/^[+-]?\d+(?:[.,]\d+)?$/.test(latin.replace(/٬/g, ''))) return 'number';
  if (isHourList(v)) return 'hour';
  if (YESNO_RE.test(v)) return 'boolean';
  return 'text';
}

export function inferColumnType(rows, colIndex) {
  const counts = {};
  for (const row of rows || []) {
    const t = detectCellType(Array.isArray(row) ? row[colIndex] : row?.[colIndex]);
    if (t !== 'empty') counts[t] = (counts[t] || 0) + 1;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const dominant = ranked[0]?.[0] || 'empty';
  return { dominant, counts, total, mixed: ranked.length > 1 };
}

function headerField(header) {
  const h = normalizeHeader(header);
  if (!h) return null;
  // ستون‌های شمارهٔ دستگاه‌ها در فرم‌های PDF (مثل «شماره 1» تا «شماره 12» یا «شماره دستگاه»)
  // ستون چک‌لیست نیستند و نباید با ستون «ردیف/شماره» اشتباه شوند.
  if (/^شماره\s*[\d۰-۹]+(\.|\/)?$/.test(h)) return 'ignore';
  // چند سرستون دستگاه که در PDF به هم چسبیده‌اند: «شماره 12شماره 11شماره 10...»
  if (/^(?:شماره\s*[\d۰-۹]+){2,}$/.test(h)) return 'ignore';
  if (/^شماره\s*[\d۰-۹]+\s*[-–]\s*[\d۰-۹]+$/.test(h)) return 'ignore';
  if (/^شماره\s*(دستگاه|تابلو|پمپ|فن|دیگ|چیلر|منبع|مبدل|کویل|هواساز|فن\s*کویل|اگزاست|فایر)/.test(h)) return 'ignore';
  // Exact alias first, then longest alias that is contained in the header.
  for (const f of CHECKLIST_FIELDS) {
    if (f.aliases.some((a) => normalizeHeader(a) === h)) return f.key;
  }
  let best = null;
  for (const f of CHECKLIST_FIELDS) {
    for (const a of f.aliases) {
      const na = normalizeHeader(a);
      if (na.length >= 4 && h.includes(na) && (!best || na.length > best.len)) best = { key: f.key, len: na.length };
    }
  }
  return best?.key || null;
}

// تطبیق دقیق سرستون (بدون جستجوی زیررشته)؛ برای ردیف‌های تک‌خانه‌ای مثل عنوان جدول.
function exactHeaderField(cell) {
  const h = normalizeHeader(cell);
  if (!h) return null;
  for (const f of CHECKLIST_FIELDS) {
    if (f.aliases.some((a) => normalizeHeader(a) === h)) return f.key;
  }
  return null;
}

const TYPE_TO_FIELD = { hour: 'hoursText', weekday: 'dayOfWeek', date: 'method', boolean: 'method', number: 'paramValue', text: null };

// پیشنهاد نگاشت ستون‌های منبع به ستون‌های چک‌لیست و یافتن تناقض‌های نوع داده.
// headers: آرایهٔ سرستون‌ها؛ rows: آرایهٔ آرایه‌های سلول‌ها.
export function suggestChecklistMapping(headers, rows) {
  const headersArr = (headers || []).map((h) => clean(h));
  const colCount = Math.max(headersArr.length, ...(rows || []).map((r) => (Array.isArray(r) ? r.length : 0)), 0);
  const colTypes = Array.from({ length: colCount }, (_, c) => inferColumnType(rows, c));
  const mapping = {};
  const issues = [];
  let used = new Set();
  const set = (c, key) => { mapping[c] = key; if (key !== 'ignore' && key !== 'ordinal' && key != null) used.add(key); };
  const free = (key) => !used.has(key);
  const rebuildUsed = () => {
    used = new Set(Object.values(mapping).filter((k) => k && k !== 'ignore' && k !== 'ordinal'));
  };
  // انتقال یک ستون به ستون دیگر؛ اگر ستون دیگری همان را گرفته و داده‌اش با ستون قبلی سازگار است، جایشان عوض می‌شود.
  const reassign = (c, toKey) => {
    const oldKey = mapping[c];
    const other = Object.keys(mapping).map(Number).find((k) => k !== c && mapping[k] === toKey);
    if (other != null) {
      const otherDom = colTypes[other]?.dominant;
      const compatible = (oldKey === 'hoursText' && otherDom === 'hour')
        || (oldKey === 'dayOfWeek' && otherDom === 'weekday')
        || (oldKey === 'text' && otherDom === 'text')
        || (oldKey === 'paramValue' && (otherDom === 'number' || otherDom === 'text'));
      if (compatible) {
        mapping[other] = oldKey;
        mapping[c] = toKey;
        rebuildUsed();
        issues.push({ columnIndex: other, header: headersArr[other], from: toKey, suggestedField: oldKey, detectedType: otherDom, message: `ستون «${headersArr[other] || other + 1}» با ستون «${headersArr[c] || c + 1}» جابه‌جا شد؛ دادهٔ آن با «${CHECKLIST_FIELD_LABELS[oldKey] || oldKey}» سازگار است.` });
        return;
      }
    }
    mapping[c] = toKey;
    rebuildUsed();
  };

  // مرحلهٔ ۱: تطبیق بر اساس سرستون (سرستون تکراری در مرحلهٔ ۳ بر اساس داده تعیین می‌شود)
  for (let c = 0; c < colCount; c++) {
    const byHeader = headerField(headersArr[c]);
    if (byHeader === 'ordinal' || byHeader === 'ignore') { set(c, byHeader); continue; }
    if (byHeader) {
      if (used.has(byHeader)) {
        mapping[c] = null;
        issues.push({ columnIndex: c, header: headersArr[c], from: byHeader, suggestedField: null, detectedType: colTypes[c].dominant, message: `سرستون «${headersArr[c] || c + 1}» تکراری است؛ نگاشت این ستون بر اساس نوع داده پیشنهاد می‌شود و باید تأیید یا اصلاح شود.` });
      } else set(c, byHeader);
      continue;
    }
    mapping[c] = null;
  }

  // مرحلهٔ ۲: بررسی نوع داده و رفع تناقض (مثلاً ستون «ساعت» که دادهٔ روز هفته دارد)
  for (let c = 0; c < colCount; c++) {
    const key = mapping[c];
    const info = colTypes[c];
    if (info.dominant === 'empty' && !key) { set(c, 'ignore'); continue; }
    if (key === 'hoursText') {
      if (info.dominant === 'weekday') {
        issues.push({ columnIndex: c, header: headersArr[c], from: key, suggestedField: 'dayOfWeek', detectedType: info.dominant, message: `ستون «${headersArr[c] || c + 1}» سرستونِ ساعت دارد، ولی دادهٔ آن روز هفته است؛ به «روز هفته» منتقل شود.` });
        reassign(c, 'dayOfWeek');
      } else if (info.total > 0 && info.counts.hour == null) {
        issues.push({ columnIndex: c, header: headersArr[c], from: key, suggestedField: 'paramName', detectedType: info.dominant, message: `دادهٔ ستون «${headersArr[c] || c + 1}» ساعت نیست (${info.dominant})؛ ستون را بررسی و نگاشت را اصلاح کنید.` });
      }
      continue;
    }
    if (key === 'dayOfWeek') {
      if (info.dominant === 'hour') {
        issues.push({ columnIndex: c, header: headersArr[c], from: key, suggestedField: 'hoursText', detectedType: info.dominant, message: `ستون «${headersArr[c] || c + 1}» سرستونِ روز دارد، ولی دادهٔ آن ساعت است؛ به «ساعت‌های ثبت» منتقل شود.` });
        reassign(c, 'hoursText');
      } else if (info.total > 0 && info.counts.weekday == null) {
        issues.push({ columnIndex: c, header: headersArr[c], from: key, suggestedField: null, detectedType: info.dominant, message: `دادهٔ ستون «${headersArr[c] || c + 1}» روز هفته نیست (${info.dominant})؛ نگاشت را بررسی کنید.` });
      }
      continue;
    }
    if ((key === 'paramValue' || key === 'text' || key === 'paramName') && info.dominant === 'hour') {
      issues.push({ columnIndex: c, header: headersArr[c], from: key, suggestedField: 'hoursText', detectedType: info.dominant, message: `دادهٔ ستون «${headersArr[c] || c + 1}» فهرست ساعت است؛ اگر ستون ساعت است آن را به «ساعت‌های ثبت» تغییر دهید.` });
      continue;
    }
    if ((key === 'paramValue' || key === 'text') && info.dominant === 'weekday') {
      issues.push({ columnIndex: c, header: headersArr[c], from: key, suggestedField: 'dayOfWeek', detectedType: info.dominant, message: `دادهٔ ستون «${headersArr[c] || c + 1}» روز هفته است؛ به «روز هفته» منتقل شود.` });
      continue;
    }
    if (key === 'paramValue' && info.mixed && info.counts.hour && !info.counts.number && !info.counts.text) {
      issues.push({ columnIndex: c, header: headersArr[c], from: key, suggestedField: 'hoursText', detectedType: info.dominant, message: `داده‌های ستون «${headersArr[c] || c + 1}» بیشتر ساعت هستند؛ نگاشت را بررسی کنید.` });
    }
  }

  // مرحلهٔ ۳: ستون‌های بدون سرستون شناخته‌شده را از روی نوع داده حدس بزن
  rebuildUsed();
  for (let c = 0; c < colCount; c++) {
    if (mapping[c] != null) continue;
    const info = colTypes[c];
    if (info.dominant === 'empty') { set(c, 'ignore'); continue; }
    let guess = null;
    if (info.dominant === 'hour' && free('hoursText')) guess = 'hoursText';
    else if (info.dominant === 'weekday' && free('dayOfWeek')) guess = 'dayOfWeek';
    else if (info.dominant === 'text' && free('text')) guess = 'text';
    else if ((info.dominant === 'number') && free('paramValue')) guess = 'paramValue';
    else {
      const spare = ITEM_FIELDS.find((f) => free(f) && (f !== 'text'));
      guess = spare || 'ignore';
    }
    mapping[c] = guess;
    if (guess !== 'ignore') used.add(guess);
    issues.push({ columnIndex: c, header: headersArr[c], from: null, suggestedField: guess, detectedType: info.dominant, message: `سرستون «${headersArr[c] || c + 1}» شناخته نشد؛ پیشنهاد بر اساس داده: «${CHECKLIST_FIELD_LABELS[guess] || guess}». لطفاً نگاشت این ستون را تأیید یا اصلاح کنید.` });
  }

  // اطمینان از وجود ستون مورد وارسی
  if (!Object.values(mapping).includes('text')) {
    const candidate = Object.entries(mapping).find(([c, k]) => k === 'ignore' || k == null)?.[0]
      ?? Object.entries(mapping).find(([c, k]) => k === 'paramValue')?.[0];
    if (candidate != null) {
      const old = mapping[candidate];
      if (old && old !== 'ignore' && used.has(old)) used.delete(old);
      mapping[Number(candidate)] = 'text';
      used.add('text');
      issues.push({ columnIndex: Number(candidate), header: headersArr[candidate], from: old || null, suggestedField: 'text', detectedType: colTypes[Number(candidate)]?.dominant || 'text', message: `برای ستون «مورد وارسی» ستونی پیدا نشد؛ ستون «${headersArr[candidate] || candidate + 1}» به‌عنوان مورد وارسی پیشنهاد می‌شود.` });
    } else {
      issues.push({ columnIndex: -1, header: '', from: null, suggestedField: 'text', detectedType: null, message: 'ستون «مورد وارسی» در جدول پیدا نشد؛ یک ستون را با دست به «مورد وارسی» نگاشت کنید.' });
    }
  }
  return { mapping, issues, columnTypes: colTypes.map((t) => t.dominant) };
}

// سطرهای پایانی/سربرگ فرم که وجودشان در فایل لازم است ولی مورد چک‌لیست نیستند
// (امضا، تاریخ، محل دستگاه، عنوان برنامه و ...).
const stripTrailingColon = (s) => clean(s).replace(/\s*[:：]\s*$/, '');
const WEEKDAY_NAMES = 'شنبه|یک\\s*شنبه|یکشنبه|دو\\s*شنبه|دوشنبه|سه\\s*شنبه|سه‌شنبه|چهار\\s*شنبه|چهارشنبه|پنج\\s*شنبه|پنجشنبه|پنج‌شنبه|جمعه';
const ONLY_WEEKDAYS_RE = new RegExp(`^(?:${WEEKDAY_NAMES})(?:\\s*[,،/و]?\\s*(?:${WEEKDAY_NAMES}))*$`);
const META_CELL_RE = /^(?:نفر\s*(?:بازرسی|بازرس)[یي]?\s*کننده|امضاء|امضا|تاریخ|سایر\s*توضیحات|سایر\s*توضيحات|محل\s*دستگاه|شماره\s*دستگاه|شماره\s*تابلو|ظرفیت\s*نامی.*|شماره\s*(?:فایر|اگزاست)\s*فن\s*ها)$/;
export function isNoiseRow(row) {
  const raw = (Array.isArray(row) ? row : [row]).map(clean).filter(Boolean);
  if (!raw.length) return true;
  const cells = raw.map(stripTrailingColon);
  const joined = cells.join(' ');
  // سطر امضا و تاریخ بازرسی‌کننده
  if (/نفر\s*(?:بازرسی|بازرس)/.test(joined) && (/امضاء|امضا/.test(joined) || /تاریخ/.test(joined))) return true;
  if (cells.length <= 3 && cells.every((c) => /^(امضاء|امضا|تاریخ)$/.test(c) || /^نفر\s*(?:بازرسی|بازرس)[یي]?\s*کننده$/.test(c))) return true;
  // سطرهای فقط شامل برچسب‌های متادیتا
  if (cells.length <= 3 && cells.every((c) => META_CELL_RE.test(c))) return true;
  if (cells.length === 1) {
    const t = cells[0];
    // عنوان برنامه‌ها که در PDF گاهی پس از جدول می‌آید
    if (/^(برنامه|چک\s*لیست|چک‌لیست|چکليست)\s+/.test(t) && t.length >= 10) return true;
    // سطر فقط شامل نام روزهای هفته (سربرگ جدول هفتگی)
    if (ONLY_WEEKDAYS_RE.test(t)) return true;
    // سطر فقط شامل نقطه/خط جداکننده
    if (/^[.:\-–—_\s]+$/.test(t)) return true;
  }
  return false;
}

// اعمال نگاشت روی همهٔ ردیف‌ها و ساخت موارد استاندارد چک‌لیست.
export function applyChecklistMapping(headers, rows, mapping, headerRowTexts = []) {
  const headerSet = new Set((headers || []).map((h) => normalizeHeader(h)).filter(Boolean));
  const items = [];
  const ordCol = Object.entries(mapping || {}).find(([, f]) => f === 'ordinal')?.[0];
  const textCol = Object.entries(mapping || {}).find(([, f]) => f === 'text')?.[0];
  let prevItem = null;
  for (const row of rows || []) {
    if (!row || !row.some((v) => clean(v))) continue;
    if (isNoiseRow(row)) continue;
    const firstCells = row.map((v) => normalizeHeader(v)).filter(Boolean);
    // ردیف تکراری سرستون را نادیده بگیر.
    if (firstCells.length && firstCells.every((v) => headerSet.has(v) || /^(ردیف|شماره|no\.?|#)$/i.test(v))) continue;
    const item = { ordinal: items.length + 1, text: '', hoursText: null, paramName: null, paramType: null, paramValue: null, unit: null, section: null, dayOfWeek: null, method: null, reference: null, note: null };
    const extra = [];
    for (const [colKey, field] of Object.entries(mapping || {})) {
      const c = Number(colKey);
      if (!field || field === 'ignore' || field === 'ordinal' || field === 'text') continue;
      const val = clean(row[c]);
      if (!val) continue;
      if (field === 'note' && item.note) item.note = `${item.note} — ${val}`;
      else if (!item[field]) item[field] = val;
      else extra.push(val);
    }
    if (textCol != null) item.text = clean(row[Number(textCol)]);
    if (extra.length) item.note = [item.note, ...extra].filter(Boolean).join(' — ');
    if (!item.text) continue;
    // ادامهٔ متن یک مورد که در PDF به سطر بعد شکسته شده است:
    // ردیف شماره ندارد و فقط ستون «مورد وارسی» آن پر است.
    const rowOrdinal = ordCol != null ? clean(row[Number(ordCol)]) : '';
    const hasOtherFields = ITEM_FIELDS.some((f) => f !== 'text' && item[f]);
    if (prevItem && ordCol != null && !rowOrdinal && !hasOtherFields) {
      prevItem.text = `${prevItem.text} ${item.text}`.trim();
      continue;
    }
    // اگر فهرست ساعت در ستون مقدار آمده باشد، سازگاری قدیمی را نگه می‌داریم.
    if (!item.hoursText && item.paramName === 'ساعت' && item.paramValue) item.hoursText = item.paramValue;
    if (item.hoursText && item.paramName === 'ساعت' && item.paramValue === item.hoursText) item.paramValue = null;
    items.push(item);
    prevItem = item;
  }
  return items;
}

// جابه‌جایی مقادیر دو ستون در همهٔ ردیف‌های یک چک‌لیست (برای دکمهٔ جابجایی ستون‌ها).
export function swapChecklistFields(items, fieldA, fieldB) {
  if (!fieldA || !fieldB || fieldA === fieldB) return items || [];
  return (items || []).map((it) => ({
    ...it,
    [fieldA]: it?.[fieldB] ?? null,
    [fieldB]: it?.[fieldA] ?? null,
  }));
}

// آیا این سطر یک سرستون واقعی است؟ فقط تطبیق دقیق نام ستون‌ها ملاک است تا سطر داده
// (مثل «۲ | ساعت تعویض پمپ ها») با سرستون اشتباه نشود.
export function isChecklistHeaderRow(row) {
  const cells = (Array.isArray(row) ? row : [row]).map(clean).filter(Boolean);
  if (cells.length < 2) return false;
  const fields = cells.map((c) => exactHeaderField(c)).filter(Boolean);
  if (fields.length >= 2) return true;
  return fields.length >= 1 && fields.some((f) => f === 'ordinal' || f === 'text');
}

// ردیف‌هایی از فایل که ممکن است ردیف سرستون باشند را پیدا می‌کند.
// امتیازدهی باعث می‌شود ردیف عنوان (تک‌خانه‌ای یا بدون چند سرستون) با سرستون واقعی اشتباه نشود.
export function findHeaderRowIndex(rows) {
  const limit = Math.min((rows || []).length, 10);
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < limit; i++) {
    const cells = (rows[i] || []).map((c) => clean(c));
    const nonEmpty = cells.filter(Boolean);
    if (!nonEmpty.length) continue;
    const fields = nonEmpty.map((c) => headerField(c));
    const hits = fields.filter(Boolean).length;
    if (!hits) continue;
    const recognized = fields.filter((f) => f && f !== 'ordinal' && f !== 'ignore').length;
    const ordinalish = nonEmpty.some((c) => /^(ردیف|شماره|شماره ردیف|ردیف شماره|no\.?|#)$/i.test(c));
    const shortCells = nonEmpty.every((c) => c.length <= 40);
    let score = recognized * 3 + (ordinalish ? 2 : 0) + (nonEmpty.length >= 2 ? 1 : 0);
    if (!shortCells) score -= 2;
    if (nonEmpty.length === 1) score = exactHeaderField(nonEmpty[0]) === 'text' ? 1 : 0;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  if (best >= 0) return best;
  for (let i = 0; i < limit; i++) if ((rows[i] || []).some((c) => clean(c))) return i;
  return 0;
}

// تقسیم سطرهای یک برگه به چند جدول/چک‌لیست:
// - با سطر خالی؛
// - یا وقتی سرستون تکراری (بدون سطر خالی) وسط داده‌ها ظاهر شود.
// بلوک‌های کوتاهِ بدون سرستون (مثل عنوان بالای جدول) به جدول بعدی می‌چسبند.
export function splitTableBlocks(rows) {
  const rowCells = (row) => (Array.isArray(row) ? row : [row]).map((c) => clean(c)).filter(Boolean);
  const isStrongHeader = (row) => {
    const cells = rowCells(row);
    if (!cells.length) return false;
    // سطر داده که با شمارهٔ ردیف شروع می‌شود هرگز سرستون نیست؛ وگرنه متن‌های بلند
    // شبیه سرستون باعث می‌شوند یک مورد از چک‌لیست بی‌صدا حذف شود.
    if (/^[\d۰-۹]{1,3}$/.test(cells[0])) return false;
    const fields = cells.map((c) => headerField(c));
    const recognized = fields.filter((f) => f && f !== 'ordinal' && f !== 'ignore').length;
    const ordinalish = cells.some((c) => /^(ردیف|شماره|شماره ردیف|ردیف شماره|no\.?|#)$/i.test(c));
    if (recognized >= 2 || (ordinalish && recognized >= 1)) return true;
    return cells.length === 1 && exactHeaderField(cells[0]) === 'text';
  };
  const blocks = [];
  let current = [];
  for (const row of rows || []) {
    const hasData = Array.isArray(row) && row.some((c) => clean(c));
    if (!hasData) {
      if (current.length) { blocks.push(current); current = []; }
      continue;
    }
    if (current.length && current.some(isStrongHeader) && isStrongHeader(row)) {
      // سطرهای عنوان تک‌خانه‌ای که پیش از سرستون تکراری آمده‌اند به جدول بعد می‌روند.
      const carry = [];
      while (current.length > 1 && !isStrongHeader(current[current.length - 1]) && rowCells(current[current.length - 1]).length === 1) {
        carry.unshift(current.pop());
      }
      if (current.length) blocks.push(current);
      current = [...carry, row];
      continue;
    }
    current.push(row);
  }
  if (current.length) blocks.push(current);
  const merged = [];
  let pending = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b.some(isStrongHeader) && b.length <= 2 && i < blocks.length - 1) {
      pending = pending.concat(b);
      continue;
    }
    merged.push(pending.length ? pending.concat(b) : b);
    pending = [];
  }
  if (pending.length) merged.push(pending);
  return merged.filter((b) => b.length >= 1);
}

// تبدیل یک بلوک خام به { headers, rows } با حذف سطرهای عنوان بالای سرستون.
export function blockToTable(block) {
  const rows = (block || []).map((r) => (Array.isArray(r) ? r : [r]));
  const hi = findHeaderRowIndex(rows);
  const headers = (rows[hi] || []).map((c) => clean(c));
  const data = rows.slice(hi + 1).filter((r) => r.some((c) => clean(c)));
  const colCount = Math.max(headers.length, ...data.map((r) => r.length), 0);
  const pad = (r) => Array.from({ length: colCount }, (_, i) => r[i] ?? '');
  return { headers: pad(headers), rows: data.map(pad), titleRows: rows.slice(0, hi).map((r) => r.map((c) => clean(c)).filter(Boolean).join(' ')).filter(Boolean) };
}
