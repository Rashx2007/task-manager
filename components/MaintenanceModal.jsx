//components/MaintenanceModal.jsx
'use client';
import { useState, useEffect, useCallback } from 'react';
import LoadingIndicator from "./LoadingIndicator";
import { showToast, showConfirm } from '@/lib/toast';

const UNIT_LABELS = { day: 'روز', week: 'هفته', month: 'ماه', year: 'سال' };
const fmtWall = (v) => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return v || '-';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))).toLocaleString('fa-IR', { timeZone: 'UTC' });
};
const fmtDuration = (mins) => `${Math.floor(Number(mins || 0) / 60)}:${String(Number(mins || 0) % 60).padStart(2, '0')}`;

export default function MaintenanceModal({ onCancel, onCreated }) {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ title: '', equipmentName: '', description: '', responsible: '', intervalValue: '1', intervalUnit: 'month', anchorStartLocal: '', hours: '1', minutes: '0', templateId: '' });
  const [templates, setTemplates] = useState([]);
  const [tplForm, setTplForm] = useState({ equipmentType: '', title: '', description: '', itemsText: '' });
  const [editingTemplateId, setEditingTemplateId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await fetch('/api/maintenance', { cache: 'no-store' });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'دریافت برنامه‌های نگهداری انجام نشد.');
      setPlans(d.data || []);
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setLoading(false); }
    try {
      const tres = await fetch('/api/maintenance?mode=templates', { cache: 'no-store' });
      const td = await tres.json().catch(() => null);
      if (tres.ok && td?.success) setTemplates(td.data || []);
    } catch {}
  }, []);
  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const setTpl = (k) => (e) => setTplForm((p) => ({ ...p, [k]: e.target.value }));

  const parseItemsText = (text) => String(text || '').split('\n').map((s) => s.trim()).filter(Boolean).map((line) => {
    const parts = line.split('|').map((s) => s.trim());
    return { text: parts[0], hoursText: parts[1] || null, note: parts[2] || null };
  }).filter((i) => i.text);

  const saveTemplate = async () => {
    const items = parseItemsText(tplForm.itemsText);
    if (!tplForm.equipmentType.trim() || !tplForm.title.trim()) { setError('نوع دستگاه و عنوان چک‌لیست را وارد کنید.'); return; }
    if (!items.length) { setError('دست‌کم یک مورد برای چک‌لیست بنویسید.'); return; }
    setBusy(true); setError('');
    try {
      const body = { equipmentType: tplForm.equipmentType.trim(), title: tplForm.title.trim(), description: tplForm.description || undefined, items };
      const res = await fetch('/api/maintenance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingTemplateId ? { mode: 'update-template', templateId: editingTemplateId, ...body } : { mode: 'create-template', ...body }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'ذخیرهٔ چک‌لیست انجام نشد.');
      setTplForm({ equipmentType: '', title: '', description: '', itemsText: '' });
      setEditingTemplateId(null);
      await load();
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
  };

  const importFile = async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (!tplForm.equipmentType.trim() || !tplForm.title.trim()) { setError('برای ورود فایل، ابتدا نوع دستگاه و عنوان چک‌لیست را وارد کنید.'); return; }
    setBusy(true); setError('');
    try {
      const text = await file.text();
      const res = await fetch('/api/maintenance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'import-template', equipmentType: tplForm.equipmentType.trim(), title: tplForm.title.trim(), description: tplForm.description || undefined, text }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'ورود فایل چک‌لیست انجام نشد.');
      showToast('چک‌لیست از فایل وارد شد.', 'success');
      await load();
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
  };

  const editTemplate = (tpl) => {
    setEditingTemplateId(tpl.TemplateID);
    setTplForm({
      equipmentType: tpl.EquipmentType || '', title: tpl.Title || '', description: tpl.Description || '',
      itemsText: (tpl.items || []).map((i) => [i.ItemText, i.HoursText, i.Note].filter(Boolean).join(' | ')).join('\n'),
    });
  };

  const removeTemplate = (tpl) => {
    showConfirm(`چک‌لیست «${tpl.Title}» حذف شود؟`, {
      type: 'warn', confirmText: 'حذف', cancelText: 'انصراف',
      onConfirm: async () => {
        try {
          const res = await fetch('/api/maintenance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'delete-template', templateId: tpl.TemplateID }) });
          const d = await res.json().catch(() => null);
          if (!res.ok || !d?.success) throw new Error(d?.error || 'حذف چک‌لیست انجام نشد.');
          await load();
        } catch (e) { setError(e.message); showToast(e.message, 'error'); }
      },
    });
  };

  const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const printTemplate = (tpl) => {
    const rows = [];
    for (const it of tpl.items || []) {
      const hours = String(it.HoursText ?? it.hoursText ?? '').split(/[،,]/).map((s) => s.trim()).filter(Boolean);
      if (hours.length) for (const h of hours) rows.push([it.Ordinal, it.ItemText, h]);
      else rows.push([it.Ordinal, it.ItemText, '']);
    }
    const notes = (tpl.items || []).filter((i) => i.Note || i.note).map((i) => `<p><b>${escHtml(i.Ordinal)}.</b> ${escHtml(i.Note || i.note)}</p>`).join('');
    const html = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>${escHtml(tpl.Title)}</title><style>body{font-family:Tahoma,sans-serif;padding:16px;color:#111}h2{text-align:center;margin:4px 0 12px}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #333;padding:6px;font-size:13px}th{background:#eee}.meta{display:flex;gap:28px;flex-wrap:wrap;font-size:13px}@page{size:A4 portrait;margin:12mm}</style></head><body><h2>${escHtml(tpl.Title)}</h2><div class="meta"><span><b>تاریخ:</b> ............</span><span><b>محل دستگاه:</b> ............</span><span><b>شماره دستگاه:</b> ............</span><span><b>بازرس:</b> ............</span></div><table><thead><tr><th style="width:8%">ردیف</th><th>موارد</th><th style="width:16%">ساعت</th><th style="width:18%">وضعیت</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${escHtml(r[0])}</td><td>${escHtml(r[1])}</td><td>${escHtml(r[2])}</td><td></td></tr>`).join('')}</tbody></table>${notes ? `<h3>توضیحات</h3>${notes}` : ''}<script>window.onload=()=>window.print()<\/script></body></html>`;
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(html);
    w.document.close();
  };

  const create = async () => {
    if (!form.title.trim()) { setError('عنوان وارسی را وارد کنید.'); return; }
    if (!form.anchorStartLocal) { setError('زمان اولین شروع را مشخص کنید.'); return; }
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/maintenance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'create', title: form.title.trim(), equipmentName: form.equipmentName || undefined,
          description: form.description || undefined, responsible: form.responsible || undefined,
          templateId: form.templateId ? Number(form.templateId) : undefined,
          intervalValue: Number(form.intervalValue), intervalUnit: form.intervalUnit,
          anchorStartLocal: form.anchorStartLocal.replace('T', ' ') + ':00',
          hours: Number(form.hours || 0), minutes: Number(form.minutes || 0),
        }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'ثبت برنامه نگهداری انجام نشد.');
      onCreated(d.data);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const generateNext = async (planId) => {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/maintenance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'generate-next', planId }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'تولید رخداد بعدی انجام نشد.');
      await load();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const inp = 'search-input w-full';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" dir="rtl">
      <div className="bg-white rounded-lg shadow-xl p-5 w-[44rem] max-w-[95vw] max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-bold">نگهداری پیشگیرانه تجهیزات (PM)</h3>
          <button type="button" className="text-xl" disabled={busy} onClick={onCancel}>✕</button>
        </div>
        <p className="text-xs text-gray-600 mb-3">هر برنامه یک کار ثابتِ دوره‌ای می‌سازد؛ رخداد بعدی پس از اتمام رخداد جاری به‌صورت خودکار ساخته می‌شود.</p>
        {error && <p role="alert" className="text-red-800 text-sm mb-2">{error}</p>}

        <div className="border rounded p-3 mb-4 bg-white">
          <div className="font-bold text-sm mb-2">چک‌لیست‌ها بر اساس نوع دستگاه</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div><label className="block text-xs font-bold mb-1">نوع دستگاه *</label><input className={inp} value={tplForm.equipmentType} maxLength={200} onChange={setTpl('equipmentType')} placeholder="مثلاً دیگ بخار" /></div>
            <div><label className="block text-xs font-bold mb-1">عنوان چک‌لیست *</label><input className={inp} value={tplForm.title} maxLength={200} onChange={setTpl('title')} /></div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold mb-1">موارد چک‌لیست (هر سطر یک مورد؛ قالب: متن مورد | ساعت‌ها | توضیح)</label>
              <textarea className={inp} rows={4} value={tplForm.itemsText} onChange={setTpl('itemsText')} placeholder={'سطح آب | 7، 15، 23\nفشار | 7، 15، 23'} />
            </div>
            <div className="sm:col-span-2"><label className="block text-xs font-bold mb-1">توضیح کلی (اختیاری)</label><input className={inp} value={tplForm.description} onChange={setTpl('description')} /></div>
          </div>
          <div className="flex gap-2 justify-end mt-2 flex-wrap">
            <label className="btn-primary px-3 py-1 text-xs cursor-pointer">
              بارگذاری فایل چک‌لیست (CSV یا متنی)
              <input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" className="hidden" disabled={busy} onChange={importFile} />
            </label>
            <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={busy} onClick={saveTemplate}>{editingTemplateId ? 'ذخیرهٔ تغییرات چک‌لیست' : 'ثبت چک‌لیست'}</button>
            {editingTemplateId && <button type="button" className="btn-danger px-3 py-1 text-xs" disabled={busy} onClick={() => { setEditingTemplateId(null); setTplForm({ equipmentType: '', title: '', description: '', itemsText: '' }); }}>لغو ویرایش</button>}
          </div>
          {templates.length > 0 && (
            <div className="mt-3 flex flex-col gap-1">
              {templates.map((tpl) => (
                <div key={tpl.TemplateID} className="flex items-center gap-2 text-sm border rounded px-2 py-1 flex-wrap">
                  <span className="flex-1">{tpl.TemplateID} - {tpl.Title} ({tpl.EquipmentType}) — {(tpl.items || []).length} مورد</span>
                  <button type="button" className="btn-primary px-2 py-0 text-xs" disabled={busy} onClick={() => printTemplate(tpl)}>چاپ A4</button>
                  <button type="button" className="btn-primary px-2 py-0 text-xs" disabled={busy} onClick={() => editTemplate(tpl)}>ویرایش</button>
                  <button type="button" className="btn-danger px-2 py-0 text-xs" disabled={busy} onClick={() => removeTemplate(tpl)}>حذف</button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border rounded p-3 mb-4 bg-[#e6f3ef]">
          <div className="font-bold text-sm mb-2">برنامهٔ تازه</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="sm:col-span-2"><label className="block text-xs font-bold mb-1">چک‌لیست (اختیاری)</label>
              <select className={inp} value={form.templateId} onChange={(e) => {
                const tid = e.target.value ? Number(e.target.value) : '';
                const tpl = templates.find((t) => Number(t.TemplateID) === Number(tid));
                setForm((p) => ({ ...p, templateId: tid, title: tpl ? tpl.Title : p.title, equipmentName: tpl ? tpl.EquipmentType : p.equipmentName }));
              }}>
                <option value="">بدون چک‌لیست</option>
                {templates.map((t) => <option key={t.TemplateID} value={t.TemplateID}>{t.TemplateID} - {t.Title} ({t.EquipmentType})</option>)}
              </select>
            </div>
            <div><label className="block text-xs font-bold mb-1">عنوان وارسی *</label><input className={inp} value={form.title} maxLength={200} onChange={set('title')} /></div>
            <div><label className="block text-xs font-bold mb-1">نام تجهیز</label><input className={inp} value={form.equipmentName} maxLength={200} onChange={set('equipmentName')} /></div>
            <div><label className="block text-xs font-bold mb-1">مسئول انجام (اختیاری)</label><input className={inp} value={form.responsible} maxLength={100} onChange={set('responsible')} /></div>
            <div><label className="block text-xs font-bold mb-1">اولین شروع *</label><input type="datetime-local" className={inp} value={form.anchorStartLocal} onChange={set('anchorStartLocal')} /></div>
            <div><label className="block text-xs font-bold mb-1">تناوب</label>
              <div className="flex gap-2">
                <input type="number" min="1" className={inp} value={form.intervalValue} onChange={set('intervalValue')} />
                <select className={inp} value={form.intervalUnit} onChange={set('intervalUnit')}>
                  {Object.entries(UNIT_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
            </div>
            <div><label className="block text-xs font-bold mb-1">مدت انجام (ساعت:دقیقه)</label>
              <div className="flex gap-2">
                <input type="number" min="0" max="23" className={inp} value={form.hours} onChange={set('hours')} />
                <input type="number" min="0" max="59" className={inp} value={form.minutes} onChange={set('minutes')} />
              </div>
            </div>
            <div className="sm:col-span-2"><label className="block text-xs font-bold mb-1">شرح وارسی</label><textarea className={inp} rows={2} value={form.description} onChange={set('description')} /></div>
          </div>
          <div className="flex gap-2 justify-end mt-3">
            <button type="button" className="btn-primary" disabled={busy} onClick={create}>ثبت برنامه و ساخت اولین رخداد</button>
          </div>
        </div>

        <div className="font-bold text-sm mb-1">برنامه‌های ثبت‌شده</div>
        {loading ? <LoadingIndicator label="دریافت برنامه‌های نگهداری" /> : plans.length === 0 ? (
          <p className="text-sm text-gray-700">برنامه‌ای ثبت نشده است.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="task-table w-full min-w-[640px]">
              <thead><tr><th>عنوان</th><th>تجهیز</th><th>تناوب</th><th>مدت</th><th>رخداد ساخته‌شده</th><th>رخداد بعدی</th><th>وضعیت</th><th></th></tr></thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.PlanID}>
                    <td>{p.Title}</td><td>{p.EquipmentName || '-'}</td>
                    <td>{p.IntervalValue} {UNIT_LABELS[p.IntervalUnit] || p.IntervalUnit}</td>
                    <td>{fmtDuration(p.DurationMinutes)}</td><td>{p.OccurrenceCount}</td>
                    <td>{p.NextDueLocal ? fmtWall(p.NextDueLocal) : '—'}</td>
                    <td>{p.IsActive ? 'فعال' : 'غیرفعال'}</td>
                    <td><button type="button" className="btn-primary px-2 py-1 text-xs" disabled={busy || !p.IsActive} onClick={() => generateNext(p.PlanID)}>رخداد بعدی</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex gap-2 justify-end mt-4">
          <button type="button" className="btn-danger" onClick={onCancel} disabled={busy}>بستن</button>
        </div>
      </div>
    </div>
  );
}
