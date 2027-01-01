// تجزیهٔ جستجوی سریع صفحهٔ اصلی: هر عبارت با یک کلید کوتاه شروع می‌شود
// (دستگاه «د/n»، قسمت «ق/r»، طبقه «ط/x»، ساختمان «س/s»، بلوک «ب/f»، ورودی «و/,»،
// سیستم «ث/e»، موضوع «م/l») و تا کلید بعدی ادامه دارد. ترتیب و تعداد عبارت‌ها آزاد است.
export const QUICK_FIELDS = [
  { keys: ['د', 'n'], param: 'assetName', label: 'دستگاه' },
  { keys: ['ق', 'r'], param: 'location', label: 'قسمت' },
  { keys: ['ط', 'x'], param: 'floor', label: 'طبقه' },
  { keys: ['س', 's'], param: 'building', label: 'ساختمان' },
  { keys: ['ب', 'f'], param: 'block', label: 'بلوک' },
  { keys: ['و', ','], param: 'entrance', label: 'ورودی' },
  { keys: ['ث', 'e'], param: 'mechSystem', label: 'سیستم' },
  { keys: ['م', 'l'], param: 'subject', label: 'موضوع' },
];

const fieldByKey = (token) => {
  const t = String(token || '').trim().toLowerCase();
  return QUICK_FIELDS.find((f) => f.keys.some((k) => k.toLowerCase() === t)) || null;
};

// خروجی: { payload, chips } — chips برای نمایش «برچسب: مقدار» در کادر جستجو
export function parseQuickQuery(text) {
  const payload = {};
  const chips = [];
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  let current = null;
  for (const token of tokens) {
    // کلید باید واژهٔ جدا باشد؛ وگرنه واژه‌هایی مثل «مرکزی» با «م» اشتباه می‌شوند.
    const field = fieldByKey(token);
    const rest = '';
    if (field) {
      current = { param: field.param, label: field.label, value: rest };
      chips.push(current);
      continue;
    }
    if (current) current.value = `${current.value} ${token}`.trim();
  }
  for (const chip of chips) {
    const value = String(chip.value || '').trim();
    if (!value) continue;
    payload[chip.param] = payload[chip.param] ? `${payload[chip.param]} ${value}` : value;
  }
  const visible = chips.filter((c) => String(c.value || '').trim()).map((c) => ({ label: c.label, value: String(c.value).trim() }));
  return { payload, chips: visible };
}
