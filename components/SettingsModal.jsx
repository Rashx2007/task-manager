'use client';
import ReadLoadingModal from "./ReadLoadingModal";
import LoadingIndicator from "./LoadingIndicator";
import { useState, useEffect } from 'react';
import DatePicker, { DateObject } from 'react-multi-date-picker';
import persian from 'react-date-object/calendars/persian';
import persian_fa from 'react-date-object/locales/persian_fa';
import TodayPlugin from './TodayPlugin';
import { TimeInput } from "./ClockTimeInput";
import { showToast, showConfirm } from '@/lib/toast';

const hmToDate = (v) => { const [h, m] = String(v || '00:00').split(':').map(Number); const d = new Date(2000, 0, 1); d.setHours(h || 0, m || 0, 0, 0); return d; };
const dateToHm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const pad = (n) => String(n).padStart(2, '0');
const toPicker = (d) => new DateObject({ date: d, calendar: persian, locale: persian_fa });
const fmtWall = (v) => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return v || '-';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))).toLocaleString('fa-IR', { timeZone: 'UTC' });
};
import TaskContextHeader from "./TaskContextHeader";

export default function SettingsModal({ onClose, onSaved, onHolidayChanged }) {
  const [openClock, setOpenClock] = useState(null);
  const [form, setForm] = useState({ startWork: '07:30', restStart: '12:00', restEnd: '13:00', endWork: '16:00', ignore: false, reportMinutes: 30 });
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState('');
  const [holidays, setHolidays] = useState([]);
  const [holidayBusy, setHolidayBusy] = useState(false);
  const [holidayForm, setHolidayForm] = useState({ title: '', isActive: '1' });
  const [holidayDate, setHolidayDate] = useState(() => new Date());
  const [editingHolidayId, setEditingHolidayId] = useState(null);

  const loadHolidays = async () => {
    try {
      const res = await fetch('/api/maintenance?mode=holidays', { cache: 'no-store' });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.success) setHolidays(d.data || []);
    } catch {}
  };

  useEffect(() => {
    fetch('/api/settings').then((r) => r.json()).then((d) => { if (!d.success || !d.data) throw new Error(); setForm(d.data); }).catch(() => setReadError('دریافت تنظیمات ناموفق بود.')).finally(() => setReading(false));
    loadHolidays();
  }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', h); };
  }, [onClose]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const d = await res.json();
      if (d.success) { alert('تنظیمات ذخیره شد.'); if (onSaved) onSaved(); onClose(); }
      else alert('خطا: ' + d.error);
    } catch { alert('خطا در ارتباط با سرور'); }
    setSaving(false);
  };

  const holidayDateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const resetHolidayForm = () => { setHolidayForm({ title: '', isActive: '1' }); setHolidayDate(new Date()); setEditingHolidayId(null); };
  const saveHoliday = () => {
    const dateKey = holidayDateKey(holidayDate);
    if (!holidayForm.title.trim()) { showToast('عنوان تعطیلی را وارد کنید.', 'warn'); return; }
    const doSave = async () => {
      setHolidayBusy(true);
      try {
        const body = { title: holidayForm.title.trim(), holidayDate: dateKey, isActive: holidayForm.isActive === '1' };
        const res = await fetch('/api/maintenance', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(editingHolidayId ? { mode: 'update-holiday', holidayId: editingHolidayId, ...body } : { mode: 'create-holiday', ...body }),
        });
        const d = await res.json().catch(() => null);
        if (!res.ok || !d?.success) throw new Error(d?.error || 'ثبت تعطیلی انجام نشد.');
        showToast(editingHolidayId ? 'تغییر تعطیلی ذخیره شد.' : 'تعطیلی ثبت شد.', 'success');
        resetHolidayForm();
        await loadHolidays();
        onHolidayChanged?.(dateKey);
      } catch (e) { showToast(e.message, 'error'); } finally { setHolidayBusy(false); }
    };
    if (editingHolidayId) {
      showConfirm('تغییر این تعطیلی روی بازچینی کارهای غیر زمان ثابت از همین تاریخ اثر می‌گذارد و بازچینی خودکار از تاریخ تغییر انجام می‌شود. ذخیره شود؟', {
        type: 'warn', confirmText: 'ذخیرهٔ تغییرات', cancelText: 'انصراف', onConfirm: doSave,
      });
    } else doSave();
  };
  const editHoliday = (h) => {
    setEditingHolidayId(h.HolidayID);
    setHolidayForm({ title: h.Title || '', isActive: h.IsActive ? '1' : '0' });
    const m = String(h.HolidayDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) setHolidayDate(new Date(+m[1], +m[2] - 1, +m[3]));
  };
  const toggleHoliday = (h) => {
    showConfirm(`تعطیلی «${h.Title}» ${h.IsActive ? 'غیرفعال' : 'فعال'} شود؟ بازچینی خودکار از تاریخ آن انجام می‌شود.`, {
      type: 'warn', confirmText: h.IsActive ? 'غیرفعال کردن' : 'فعال کردن', cancelText: 'انصراف',
      onConfirm: async () => {
        try {
          const res = await fetch('/api/maintenance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'update-holiday', holidayId: h.HolidayID, title: h.Title, holidayDate: h.HolidayDate, isActive: !h.IsActive }) });
          const d = await res.json().catch(() => null);
          if (!res.ok || !d?.success) throw new Error(d?.error || 'تغییر وضعیت تعطیلی انجام نشد.');
          await loadHolidays();
          onHolidayChanged?.(String(h.HolidayDate).slice(0, 10));
        } catch (e) { showToast(e.message, 'error'); }
      },
    });
  };
  const removeHoliday = (h) => {
    showConfirm(`تعطیلی «${h.Title}» در تاریخ ${h.HolidayDate} حذف شود؟ بازچینی خودکار از همین تاریخ انجام می‌شود.`, {
      type: 'warn', confirmText: 'حذف تعطیلی', cancelText: 'انصراف',
      onConfirm: async () => {
        try {
          const res = await fetch('/api/maintenance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'delete-holiday', holidayId: h.HolidayID }) });
          const d = await res.json().catch(() => null);
          if (!res.ok || !d?.success) throw new Error(d?.error || 'حذف تعطیلی انجام نشد.');
          if (editingHolidayId === h.HolidayID) resetHolidayForm();
          await loadHolidays();
          onHolidayChanged?.(String(d.data?.holidayDate || h.HolidayDate).slice(0, 10));
        } catch (e) { showToast(e.message, 'error'); }
      },
    });
  };

  const inp = 'search-input w-full';
  const inpH = 'search-input w-full h-10';
  if (reading || readError) return <ReadLoadingModal title="دریافت تنظیمات" error={readError} onClose={onClose} />;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[9999]"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => { e.stopPropagation(); if (e.button === 0 && e.target === e.currentTarget) onClose(); }}>
      <div className="bg-[#CCE6DF] rounded-lg shadow-2xl w-[660px] max-w-[95vw] max-h-[90vh] overflow-y-auto p-6">
        <h3 className="text-lg font-bold mb-4">تنظیمات ساعات کاری</h3>
        <TaskContextHeader className="mb-4" />
        <div className="grid grid-cols-2 gap-4">
          <div><label className="block text-sm font-bold mb-1">شروع کار</label><TimeInput value={hmToDate(form.startWork)} onChange={(d) => setForm({ ...form, startWork: dateToHm(d) })} open={openClock === "startWork"} onToggle={() => setOpenClock(openClock === "startWork" ? null : "startWork")} onClose={() => setOpenClock(null)} /></div>
          <div><label className="block text-sm font-bold mb-1">پایان کار</label><TimeInput value={hmToDate(form.endWork)} onChange={(d) => setForm({ ...form, endWork: dateToHm(d) })} open={openClock === "endWork"} onToggle={() => setOpenClock(openClock === "endWork" ? null : "endWork")} onClose={() => setOpenClock(null)} /></div>
          <div><label className="block text-sm font-bold mb-1">شروع استراحت</label><TimeInput value={hmToDate(form.restStart)} onChange={(d) => setForm({ ...form, restStart: dateToHm(d) })} open={openClock === "restStart"} onToggle={() => setOpenClock(openClock === "restStart" ? null : "restStart")} onClose={() => setOpenClock(null)} /></div>
          <div><label className="block text-sm font-bold mb-1">پایان استراحت</label><TimeInput value={hmToDate(form.restEnd)} onChange={(d) => setForm({ ...form, restEnd: dateToHm(d) })} open={openClock === "restEnd"} onToggle={() => setOpenClock(openClock === "restEnd" ? null : "restEnd")} onClose={() => setOpenClock(null)} /></div>
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-sm font-bold mb-1">رزرو تهیهٔ گزارش روزانه (دقیقه پیش از پایان کار)</label>
            <input
              type="number"
              min={0}
              max={240}
              step={5}
              className="search-input w-40"
              value={form.reportMinutes ?? 30}
              onChange={(e) => setForm({ ...form, reportMinutes: e.target.value })}
            />
          </div>
          <p className="text-xs text-gray-700 flex-1 min-w-[220px] leading-6">
            این بازه پیش از پایان ساعت کاری برای تهیه و ارسال گزارش روزانه رزرو می‌شود و زمان‌بندی کارها در آن انجام نمی‌شود.
          </p>
        </div>
        <label className="flex items-center gap-2 mt-4 cursor-pointer">
          <input type="checkbox" checked={form.ignore} onChange={(e) => setForm({ ...form, ignore: e.target.checked })} className="w-4 h-4" />
          <span className="text-sm font-bold">نادیده گرفتن تنظیمات زمانی</span>
        </label>

        <div className="border-t border-teal-700/30 mt-6 pt-4">
          <h4 className="font-bold mb-1">تعطیلات تقویم</h4>
          <p className="text-xs text-gray-700 mb-3">تعطیلات ثابت شمسی در پایگاه داده بذر شده‌اند. تعطیلات متغیر قمری یا تعطیلی‌های خاص را از همین‌جا اضافه یا اصلاح کنید؛ پس از هر تغییر، بازچینی کارهای غیر زمان ثابت به‌صورت خودکار از تاریخ تغییر انجام می‌شود.</p>
          <div className="flex gap-2 items-end flex-wrap">
            <div style={{ width: 170 }} className="shrink-0">
              <label className="block text-xs font-bold mb-1">تاریخ تعطیلی *</label>
              <DatePicker value={toPicker(holidayDate)} onChange={(d) => { if (d) setHolidayDate(d.toDate()); }}
                calendar={persian} locale={persian_fa} format="YYYY/MM/DD" inputClass={inpH}
                plugins={[<TodayPlugin onToday={(d) => setHolidayDate(d)} />]} />
            </div>
            <div className="flex-1 min-w-[180px]">
              <label className="block text-xs font-bold mb-1">عنوان تعطیلی *</label>
              <input className={inpH} value={holidayForm.title} maxLength={200} onChange={(e) => setHolidayForm((p) => ({ ...p, title: e.target.value }))} placeholder="مثلاً عید فطر" />
            </div>
            <div style={{ width: 170 }} className="shrink-0">
              <label className="block text-xs font-bold mb-1">فعال باشد؟</label>
              <select className={inpH} value={holidayForm.isActive} onChange={(e) => setHolidayForm((p) => ({ ...p, isActive: e.target.value }))}>
                <option value="1">فعال</option>
                <option value="0">غیرفعال</option>
              </select>
            </div>
          </div>
          <div className="flex gap-2 justify-end mt-2">
            {editingHolidayId && <button type="button" className="btn-danger px-3 py-1 text-xs" disabled={holidayBusy} onClick={resetHolidayForm}>لغو ویرایش</button>}
            <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={holidayBusy} onClick={saveHoliday}>{editingHolidayId ? 'ذخیرهٔ تغییرات تعطیلی' : 'ثبت تعطیلی'}</button>
          </div>
          <div className="font-bold text-sm mt-4 mb-1">تعطیلات ثبت‌شده</div>
          {holidays.length === 0 ? (
            <p className="text-sm text-gray-700">تعطیلی ثبت نشده است.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="task-table w-full min-w-[560px]">
                <thead><tr><th className="num-center">تاریخ</th><th>عنوان</th><th>منبع</th><th className="num-center">وضعیت</th><th></th></tr></thead>
                <tbody>
                  {holidays.map((h) => (
                    <tr key={h.HolidayID}>
                      <td className="num-center">{fmtWall(`${h.HolidayDate} 00:00:00`)}</td>
                      <td>{h.Title}</td>
                      <td>{h.Source === 'manual' ? 'افزوده‌شده' : 'تعطیل رسمی'}</td>
                      <td className="num-center">{h.IsActive ? 'فعال' : 'غیرفعال'}</td>
                      <td>
                        <div className="flex gap-1 flex-nowrap items-center justify-center">
                          <button type="button" className="btn-primary whitespace-nowrap" style={{ padding: '2px 8px', fontSize: 11, lineHeight: '20px' }} disabled={holidayBusy} onClick={() => editHoliday(h)}>ویرایش</button>
                          <button type="button" className="btn-primary whitespace-nowrap" style={{ padding: '2px 8px', fontSize: 11, lineHeight: '20px' }} disabled={holidayBusy} onClick={() => toggleHoliday(h)}>{h.IsActive ? 'غیرفعال کردن' : 'فعال کردن'}</button>
                          {h.Source === 'manual' && <button type="button" className="btn-danger whitespace-nowrap" style={{ padding: '2px 8px', fontSize: 11, lineHeight: '20px' }} disabled={holidayBusy} onClick={() => removeHoliday(h)}>حذف</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="flex gap-3 mt-6">
          <button onClick={save} disabled={saving} className="btn-success">{saving ? <LoadingIndicator inline label="ذخیره اطلاعات" /> : 'تأیید'}</button>
          <button onClick={onClose} className="btn-danger">انصراف</button>
        </div>
      </div>
    </div>
  );
}
