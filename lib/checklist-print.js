// Shared A4 checklist print page builder (client-safe, no server imports).
export function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function itemList(tpl) {
  return (tpl?.items || []).map((it) => ({
    ordinal: it.Ordinal ?? it.ordinal ?? '',
    text: it.ItemText ?? it.text ?? '',
    hoursText: it.HoursText ?? it.hoursText ?? '',
    paramName: it.ParameterName ?? it.paramName ?? '',
    paramValue: it.ParameterValue ?? it.paramValue ?? '',
    section: it.Section ?? it.section ?? '',
    paramType: it.ParameterType ?? it.paramType ?? '',
    unit: it.Unit ?? it.unit ?? '',
    expectedValue: it.ExpectedValue ?? it.expectedValue ?? '',
    dayOfWeek: it.DayOfWeek ?? it.dayOfWeek ?? '',
    method: it.Method ?? it.method ?? '',
    reference: it.Reference ?? it.reference ?? '',
    note: it.Note ?? it.note ?? '',
  }));
}
// tpl: template object with items. asset: optional asset row. meta: { dueLabel, responsible }
export function buildChecklistPrintHtml(tpl, asset = null, meta = {}) {
  const title = tpl?.Title || tpl?.title || 'چک‌لیست';
  const rows = [];
  for (const it of itemList(tpl)) {
    const isHourParam = !it.paramName || it.paramName === 'ساعت';
    const hoursSource = isHourParam ? (it.hoursText || (it.paramName === 'ساعت' ? it.paramValue : '')) : '';
    const hours = String(hoursSource ?? '').split(/[،,]/).map((s) => s.trim()).filter(Boolean);
    if (hours.length > 1) for (const h of hours) rows.push([it.ordinal, it.text, it.paramName || 'ساعت', h]);
    else if (hours.length === 1) rows.push([it.ordinal, it.text, it.paramName || 'ساعت', hours[0]]);
    else rows.push([it.ordinal, it.text, it.paramName || '', [it.paramValue, it.unit].filter(Boolean).join(' ')]);
  }
  const notes = itemList(tpl).filter((i) => i.note).map((i) => `<p><b>${escHtml(i.ordinal)}.</b> ${escHtml(i.note)}</p>`).join('');
  const assetName = asset?.AssetName ?? asset?.assetName ?? '';
  const assetNumber = asset?.AssetNumber ?? asset?.assetNumber ?? '';
  const location = [asset?.Building, asset?.Block, asset?.Floor, asset?.Entrance, asset?.Location]
    .filter((v) => v != null && String(v).trim() !== '').join(' ـ ') || (asset?.Location ?? '');
  const metaCell = (label, value) => `<span><b>${escHtml(label)}:</b> ${escHtml(value ?? '') || '............'}</span>`;
  const extraMeta = [
    asset?.Subtype || asset?.subtype ? metaCell('زیرنوع دستگاه', asset.Subtype ?? asset.subtype) : '',
    meta.subtype ? metaCell('زیرنوع', meta.subtype) : '',
  ].join('');
  const hasSection = itemList(tpl).some((i) => i.section);
  const hasMethod = itemList(tpl).some((i) => i.method || i.reference);
  const html = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>${escHtml(title)}</title><style>*{font-family:'Vazirmatn',Tahoma,sans-serif}body{padding:16px;color:#111}h2{text-align:center;margin:4px 0 12px}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #333;padding:6px;font-size:13px}th{background:#eee}.meta{display:flex;gap:16px 28px;flex-wrap:wrap;font-size:13px}.hour{text-align:center}@page{size:A4 portrait;margin:12mm}</style></head><body><h2>${escHtml(title)}</h2><div class="meta">${metaCell('تاریخ و زمان وارسی', meta.dueLabel)}${metaCell('نام تجهیز', assetName)}${metaCell('شماره تجهیز', assetNumber)}${metaCell('محل دستگاه', location)}${metaCell('بازرس / مسئول', meta.responsible)}${extraMeta}</div><table><thead><tr><th style="width:8%">ردیف</th><th>موارد وارسی</th><th style="width:16%">پارامتر</th><th style="width:18%">مقدار / ساعت</th><th style="width:18%">وضعیت</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${escHtml(r[0])}</td><td>${escHtml(r[1])}</td><td>${escHtml(r[2])}</td><td class="hour">${escHtml(r[3])}</td><td></td></tr>`).join('')}</tbody></table>${notes ? `<h3>توضیحات</h3>${notes}` : ''}<script>window.onload=()=>window.print()<\/script></body></html>`;
  return html;
}
export function openChecklistPrint(tpl, asset = null, meta = {}) {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(buildChecklistPrintHtml(tpl, asset, meta));
  w.document.close();
  return true;
}
