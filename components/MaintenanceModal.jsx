//components/MaintenanceModal.jsx
'use client';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import DatePicker, { DateObject } from 'react-multi-date-picker';
import persian from 'react-date-object/calendars/persian';
import persian_fa from 'react-date-object/locales/persian_fa';
import TodayPlugin from './TodayPlugin';
import { TimeInput } from './ClockTimeInput';
import LoadingIndicator from "./LoadingIndicator";
import { showToast, showConfirm } from '@/lib/toast';
import { INTERVAL_UNIT_LABELS, intervalValueOptions, buildChecklistTitle, cadenceLabel, parseChecklistText, isJalaliHolidayMs } from '@/lib/maintenance-plan.mjs';
import { openChecklistPrint } from '@/lib/checklist-print';

const pad = (n) => String(n).padStart(2, '0');
const fmtWall = (v) => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return v || '-';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))).toLocaleString('fa-IR', { timeZone: 'UTC' });
};
const fmtDuration = (mins) => `${Math.floor(Number(mins || 0) / 60)}:${String(Number(mins || 0) % 60).padStart(2, '0')}`;
const wallString = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const parseWallToDate = (s) => {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : new Date();
};
const toPicker = (d) => new DateObject({ date: d, calendar: persian, locale: persian_fa });
const emptyItemRow = () => ({ text: '', paramName: '', paramValue: '', hoursText: '', note: '' });
const rowFromItem = (i) => {
  const hoursText = i.HoursText ?? i.hoursText ?? '';
  const paramName = i.ParameterName ?? i.paramName ?? (hoursText ? 'ساعت' : '');
  const paramValue = i.ParameterValue ?? i.paramValue ?? (paramName === 'ساعت' ? hoursText : '');
  return { text: i.ItemText ?? i.text ?? '', paramName, paramValue, hoursText, note: i.Note ?? i.note ?? '' };
};

export default function MaintenanceModal({ onCancel, onCreated, view: initialView = 'programs' }) {
  const [view, setView] = useState(initialView === 'checklists' ? 'checklists' : 'programs');
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [templates, setTemplates] = useState([]);
  const [assets, setAssets] = useState([]);
  const [persons, setPersons] = useState([]);
  const [workHours, setWorkHours] = useState(null);
  const [holidays, setHolidays] = useState([]);
  const [fixedRows, setFixedRows] = useState([]);
  const [fixedLoading, setFixedLoading] = useState(true);
  const [fixedError, setFixedError] = useState('');
  const fixedTableWrapRef = useRef(null);

  const [tplForm, setTplForm] = useState({ equipmentType: '', equipmentSubtype: '', intervalValue: '1', intervalUnit: 'day', hours: '0', minutes: '15', description: '' });
  const [tplItems, setTplItems] = useState([emptyItemRow()]);
  const [editingTemplateId, setEditingTemplateId] = useState(null);

  const [form, setForm] = useState({ title: '', responsible: '', equipmentSubtype: '', description: '', intervalValue: '1', intervalUnit: 'month', hours: '1', minutes: '0', templateId: '', assetId: '', isActive: '1' });
  const [editingPlanId, setEditingPlanId] = useState(null);
  const [anchorDate, setAnchorDate] = useState(() => { const d = new Date(); d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0); return d; });
  const [openClock, setOpenClock] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await fetch('/api/maintenance', { cache: 'no-store' });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'دریافت برنامه‌های نگهداشت انجام نشد.');
      setPlans(d.data || []);
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setLoading(false); }
    try {
      const hres = await fetch('/api/maintenance?mode=holidays', { cache: 'no-store' });
      const hd = await hres.json().catch(() => null);
      if (hres.ok && hd?.success) setHolidays(hd.data || []);
    } catch {}
    try {
      const tres = await fetch('/api/maintenance?mode=templates', { cache: 'no-store' });
      const td = await tres.json().catch(() => null);
      if (tres.ok && td?.success) setTemplates(td.data || []);
    } catch {}
    try {
      const ares = await fetch('/api/assets', { cache: 'no-store' });
      const ad = await ares.json().catch(() => null);
      if (ares.ok && ad?.success) setAssets(ad.data || []);
    } catch {}
    try {
      const pres = await fetch('/api/persons', { cache: 'no-store' });
      const pd = await pres.json().catch(() => null);
      if (pres.ok && pd?.success) setPersons(pd.data || []);
    } catch {}
    try {
      const sres = await fetch('/api/settings', { cache: 'no-store' });
      const sd = await sres.json().catch(() => null);
      if (sres.ok && sd?.success) setWorkHours(sd.data || null);
    } catch {}
    try {
      setFixedLoading(true); setFixedError('');
      const fres = await fetch('/api/load-data?type=fixed&limit=1000', { cache: 'no-store' });
      const fd = await fres.json().catch(() => null);
      if (!fres.ok || !fd?.success) throw new Error();
      setFixedRows(fd.data || []);
    } catch { setFixedError('دریافت کارهای زمان ثابت ناموفق بود.'); } finally { setFixedLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const setTpl = (k) => (e) => setTplForm((p) => ({ ...p, [k]: e.target.value }));

  const equipmentTypes = useMemo(() => [...new Set(assets.map((a) => String(a.AssetName || '').trim()).filter(Boolean))], [assets]);
  const equipmentSubtypes = useMemo(() => [...new Set(assets.map((a) => String(a.Subtype || '').trim()).filter(Boolean))], [assets]);
  const selectedTemplate = templates.find((t) => String(t.TemplateID) === String(form.templateId)) || null;
  const assetOptions = useMemo(
    () => (selectedTemplate
      ? assets.filter((a) => String(a.AssetName || '').trim() === String(selectedTemplate.EquipmentType || '').trim()
        && (!String(selectedTemplate.EquipmentSubtype || '').trim() || String(a.Subtype || '').trim() === String(selectedTemplate.EquipmentSubtype || '').trim()))
      : assets),
    [assets, selectedTemplate],
  );
  const selectedAsset = assets.find((a) => String(a.AssetID) === String(form.assetId)) || null;
  const tplAutoTitle = buildChecklistTitle(tplForm.equipmentType, Number(tplForm.intervalValue), tplForm.intervalUnit, tplForm.equipmentSubtype);

  const resetTplForm = () => {
    setTplForm({ equipmentType: '', equipmentSubtype: '', intervalValue: '1', intervalUnit: 'day', hours: '0', minutes: '15', description: '' });
    setTplItems([emptyItemRow()]);
    setEditingTemplateId(null);
  };

  const saveTemplateConfirmed = async () => {
    const items = tplItems.map((r) => ({
      text: String(r.text || '').trim(),
      paramName: String(r.paramName || '').trim() || null,
      paramValue: String(r.paramValue || '').trim() || null,
      hoursText: String(r.paramName || '').trim() === 'ساعت' ? (String(r.paramValue || '').trim() || null) : (String(r.hoursText || '').trim() || null),
      note: String(r.note || '') || null,
    })).filter((r) => r.text);
    if (!tplForm.equipmentType.trim()) { setError('نوع دستگاه را وارد کنید.'); return; }
    if (!items.length) { setError('دست‌کم یک مورد برای چک‌لیست بنویسید.'); return; }
    const durationMinutes = Number(tplForm.hours || 0) * 60 + Number(tplForm.minutes || 0);
    if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 1) { setError('مدت انجام چک‌لیست را مشخص کنید؛ مدت باید دست‌کم یک دقیقه باشد.'); return; }
    setBusy(true); setError('');
    try {
      const body = {
        equipmentType: tplForm.equipmentType.trim(), equipmentSubtype: tplForm.equipmentSubtype.trim(), intervalValue: Number(tplForm.intervalValue), intervalUnit: tplForm.intervalUnit,
        durationMinutes, hours: Number(tplForm.hours || 0), minutes: Number(tplForm.minutes || 0),
        description: tplForm.description || undefined, items,
      };
      const res = await fetch('/api/maintenance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingTemplateId ? { mode: 'update-template', templateId: editingTemplateId, ...body } : { mode: 'create-template', ...body }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'ذخیرهٔ چک‌لیست انجام نشد.');
      showToast(editingTemplateId ? 'تغییرات چک‌لیست ذخیره شد.' : 'چک‌لیست ثبت شد.', 'success');
      resetTplForm();
      await load();
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
  };
  const saveTemplate = () => {
    if (editingTemplateId) {
      showConfirm('ویرایش این چک‌لیست روی رخدادهایی که از این پس ساخته می‌شوند اثر می‌گذارد. ادامه داده شود؟', {
        type: 'warn', confirmText: 'ذخیرهٔ تغییرات', cancelText: 'انصراف',
        onConfirm: () => { saveTemplateConfirmed(); },
      });
      return;
    }
    saveTemplateConfirmed();
  };

  const importFile = async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseChecklistText(text);
      if (!parsed.length) { setError('از فایل هیچ ردیفی از موارد چک‌لیست خوانده نشد.'); return; }
      setTplItems(parsed.map((i) => rowFromItem({ ...i, ItemText: i.text, HoursText: i.hoursText, ParameterName: i.paramName, ParameterValue: i.paramValue, Note: i.note })));
      showToast(`${parsed.length} سطر از فایل خوانده شد؛ سطرها را بازبینی و سپس چک‌لیست را ذخیره کنید.`, 'success');
    } catch { setError('خواندن فایل چک‌لیست انجام نشد.'); }
  };

  const editTemplate = (tpl) => {
    setEditingTemplateId(tpl.TemplateID);
    const dur = Number(tpl.DurationMinutes ?? tpl.durationMinutes ?? 15);
    setTplForm({
      equipmentType: tpl.EquipmentType || '', equipmentSubtype: tpl.EquipmentSubtype || '', description: tpl.Description || '',
      intervalValue: String(tpl.IntervalValue ?? tpl.intervalValue ?? 1), intervalUnit: tpl.IntervalUnit || tpl.intervalUnit || 'day',
      hours: String(Math.floor(dur / 60)), minutes: String(dur % 60),
    });
    setTplItems((tpl.items || []).length ? tpl.items.map((i) => rowFromItem(i)) : [emptyItemRow()]);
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

  const onTemplateChange = (e) => {
    const tid = e.target.value;
    const tpl = templates.find((t) => String(t.TemplateID) === String(tid));
    if (tpl) {
      // فقط عنوان و تناوب از چک‌لیست می‌آیند؛ مدت انجام کار در برنامه جداگانه از کاربر گرفته می‌شود
      // و مدتِ خودِ چک‌لیست برای کارها اعمال اجباری ندارد.
      setForm((p) => ({
        ...p, templateId: tid, title: tpl.Title, assetId: '', equipmentSubtype: tpl.EquipmentSubtype || '',
        intervalValue: String(tpl.IntervalValue ?? tpl.intervalValue ?? 1), intervalUnit: tpl.IntervalUnit || tpl.intervalUnit || 'day',
      }));
    } else {
      // بازگشت به «بدون چک‌لیست»: همهٔ فیلدهای خودکارپرشده خالی و تجهیز دوباره قابل انتخاب می‌شود.
      setForm((p) => ({ ...p, templateId: '', title: '', assetId: '', equipmentSubtype: '', intervalValue: '1', intervalUnit: 'month', hours: '1', minutes: '0', description: '' }));
    }
  };

  const changeAnchorDate = (d) => {
    const n = new Date(anchorDate);
    n.setFullYear(d.getFullYear(), d.getMonth(), d.getDate());
    setAnchorDate(n);
  };

  const anchorWarnings = (d) => {
    const reasons = [];
    const wallMs = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
    const wd = new Date(wallMs).getUTCDay();
    if (wd === 4 || wd === 5) reasons.push('روز غیرکاری (پنجشنبه/جمعه)');
    const gregKey = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    if (holidays.some((h) => h.IsActive && String(h.HolidayDate).slice(0, 10) === gregKey)) reasons.push('تعطیل رسمی (ثبت‌شده در تقویم)');
    else if (isJalaliHolidayMs(wallMs)) reasons.push('تعطیل رسمی');
    if (workHours) {
      const toMin = (v) => { const m = String(v || '').match(/^(\d{2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
      const t = d.getHours() * 60 + d.getMinutes();
      const s = toMin(workHours.startWork), e = toMin(workHours.endWork), rs = toMin(workHours.restStart), re = toMin(workHours.restEnd);
      if (s != null && e != null && (t < s || t >= e || (rs != null && re != null && rs < re && t >= rs && t < re))) reasons.push('خارج از ساعت کاری');
    }
    return reasons;
  };

  // مقایسه بر مبنای «زمان دیواری»؛ دقیقاً مانند مودال اولویت-زمان.
  const wall = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
  const wallOfRow = (v) => {
    const dt = v ? new Date(v) : null;
    if (!dt || isNaN(dt.getTime())) return NaN;
    return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), dt.getUTCHours(), dt.getUTCMinutes());
  };
  const formDurationMs = (Number(form.hours || 0) * 60 + Number(form.minutes || 0)) * 60000;
  // شناسهٔ کارهای زمان‌ثابت متداخل با بازهٔ [اولین شروع، اولین شروع + مدت] فرم برنامه.
  const conflictIds = useMemo(() => {
    const ids = new Set();
    if (!anchorDate || !(formDurationMs > 0)) return ids;
    const s = wall(anchorDate);
    const e = s + formDurationMs;
    for (const r of fixedRows) {
      if (editingPlanId && Number(r.MaintenancePlanID) === Number(editingPlanId)) continue; // رخدادهای خودِ همین برنامه
      const rs = wallOfRow(r.DueDateTime);
      const re = wallOfRow(r.EndDateTime);
      if (isNaN(rs) || isNaN(re)) continue;
      if (s < re && rs < e) ids.add(Number(r.TaskID));
    }
    return ids;
  }, [fixedRows, anchorDate, formDurationMs, editingPlanId]);
  // اسکرول جدول به اولین ردیف متداخل، مانند مودال اولویت-زمان.
  useEffect(() => {
    if (conflictIds.size === 0) return;
    const first = [...conflictIds][0];
    const el = fixedTableWrapRef.current?.querySelector(`tr[data-tid="${first}"]`);
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [conflictIds]);

  const planBody = (extra = {}) => ({
    title: form.title.trim(),
    equipmentName: selectedAsset ? `${selectedAsset.AssetName}${selectedAsset.AssetNumber != null && selectedAsset.AssetNumber !== '' ? ` (${selectedAsset.AssetNumber})` : ''}` : (selectedTemplate ? selectedTemplate.EquipmentType : undefined),
    equipmentSubtype: selectedTemplate ? (selectedTemplate.EquipmentSubtype || '') : (form.equipmentSubtype.trim() || undefined),
    description: form.description || undefined, responsible: form.responsible.trim() || undefined,
    templateId: form.templateId ? Number(form.templateId) : undefined,
    assetId: form.assetId ? Number(form.assetId) : undefined,
    intervalValue: Number(form.intervalValue), intervalUnit: form.intervalUnit,
    anchorStartLocal: wallString(anchorDate) + ':00',
    hours: Number(form.hours || 0), minutes: Number(form.minutes || 0),
    ...extra,
  });

  const createPlan = async (acceptFixedConflict) => {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/maintenance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'create', ...planBody({ acceptFixedConflict: !!acceptFixedConflict }) }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) {
        if (d?.code === 'FIXED_CONFLICT' && !acceptFixedConflict) {
          showConfirm(`${d.error || 'این زمان با کار زمان‌ثابت دیگری تداخل دارد.'} با همان زمان ثبت شود؟`, {
            type: 'warn', confirmText: 'ثبت با همان زمان', cancelText: 'انصراف',
            onConfirm: () => { createPlan(true); },
          });
          return;
        }
        throw new Error(d?.error || 'ثبت برنامهٔ نگهداشت انجام نشد.');
      }
      onCreated(d.data);
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
  };

  const createWithWarnings = () => {
    if (!form.title.trim()) { setError('عنوان وارسی را وارد کنید.'); return; }
    const dur = Number(form.hours || 0) * 60 + Number(form.minutes || 0);
    if (!Number.isSafeInteger(dur) || dur < 1) { setError('مدت انجام را مشخص کنید؛ مدت باید دست‌کم یک دقیقه باشد.'); return; }
    const reasons = anchorWarnings(anchorDate);
    const proceed = () => {
      if (conflictIds.size > 0) {
        showConfirm(`بازهٔ انتخاب‌شده با ${conflictIds.size} کار زمان‌ثابت تداخل دارد (ردیف‌های قرمز در جدول پایین فرم). برنامه با همان زمان ثبت شود؟`, {
          type: 'warn', confirmText: 'ثبت با همان زمان', cancelText: 'انصراف',
          onConfirm: () => { createPlan(true); },
        });
        return;
      }
      createPlan(false);
    };
    if (reasons.length) {
      showConfirm(`زمان شروع انتخاب‌شده ${reasons.join(' و ')} است. برنامه با همین زمان ثبت شود؟`, {
        type: 'warn', confirmText: 'ثبت با همین زمان', cancelText: 'انصراف',
        onConfirm: proceed,
      });
      return;
    }
    proceed();
  };

  const resetPlanForm = () => {
    setForm({ title: '', responsible: '', equipmentSubtype: '', description: '', intervalValue: '1', intervalUnit: 'month', hours: '1', minutes: '0', templateId: '', assetId: '', isActive: '1' });
    setEditingPlanId(null);
  };

  const editPlan = (p) => {
    setEditingPlanId(p.PlanID);
    const dur = Number(p.DurationMinutes || 60);
    setForm({
      title: p.Title || '', responsible: p.Responsible || '', equipmentSubtype: p.EquipmentSubtype || '', description: p.Description || '',
      intervalValue: String(p.IntervalValue), intervalUnit: p.IntervalUnit || 'month',
      hours: String(Math.floor(dur / 60)), minutes: String(dur % 60),
      templateId: p.TemplateID != null ? String(p.TemplateID) : '', assetId: p.AssetID != null ? String(p.AssetID) : '',
      isActive: p.IsActive ? '1' : '0',
    });
    setAnchorDate(parseWallToDate(p.AnchorDueDateTime));
  };

  const savePlanEdit = (skipConflictCheck = false) => {
    if (!form.title.trim()) { setError('عنوان وارسی را وارد کنید.'); return; }
    const dur = Number(form.hours || 0) * 60 + Number(form.minutes || 0);
    if (!Number.isSafeInteger(dur) || dur < 1) { setError('مدت انجام را مشخص کنید؛ مدت باید دست‌کم یک دقیقه باشد.'); return; }
    if (!skipConflictCheck && conflictIds.size > 0) {
      showConfirm(`بازهٔ انتخاب‌شده با ${conflictIds.size} کار زمان‌ثابت تداخل دارد (ردیف‌های قرمز در جدول پایین فرم). ادامه داده شود؟`, {
        type: 'warn', confirmText: 'ادامه', cancelText: 'انصراف',
        onConfirm: () => { savePlanEdit(true); },
      });
      return;
    }
    showConfirm('تغییر این برنامه روی رخدادهایی که از این پس ساخته می‌شوند اثر می‌گذارد و رخدادهای ساخته‌شدهٔ قبلی تغییر نمی‌کنند. ذخیره شود؟', {
      type: 'warn', confirmText: 'ذخیرهٔ تغییرات', cancelText: 'انصراف',
      onConfirm: async () => {
        setBusy(true); setError('');
        try {
          const res = await fetch('/api/maintenance', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'update-plan', planId: editingPlanId, isActive: form.isActive === '1', ...planBody() }),
          });
          const d = await res.json().catch(() => null);
          if (!res.ok || !d?.success) throw new Error(d?.error || 'ویرایش برنامه انجام نشد.');
          showToast('تغییرات برنامه ذخیره شد.', 'success');
          resetPlanForm();
          await load();
        } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
      },
    });
  };

  const deletePlan = (p) => {
    showConfirm(`برنامهٔ «${p.Title}» حذف شود؟ کارهای رخداد ساخته‌شدهٔ قبلی در فهرست باقی می‌مانند.`, {
      type: 'warn', confirmText: 'حذف برنامه', cancelText: 'انصراف',
      onConfirm: async () => {
        try {
          const res = await fetch('/api/maintenance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'delete-plan', planId: p.PlanID }) });
          const d = await res.json().catch(() => null);
          if (!res.ok || !d?.success) throw new Error(d?.error || 'حذف برنامه انجام نشد.');
          if (editingPlanId === p.PlanID) resetPlanForm();
          await load();
        } catch (e) { setError(e.message); showToast(e.message, 'error'); }
      },
    });
  };

  const generateNext = async (plan, force = false) => {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/maintenance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'generate-next', planId: plan.PlanID ?? plan, force: !!force }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'تولید رخداد بعدی انجام نشد.');
      const data = d.data || {};
      if ((data.pendingHoliday || data.pendingConflict) && !force) {
        showConfirm(`رخداد بعدی در ${fmtWall(data.dueLocal)} (${data.reason || 'روز غیرکاری/تداخل'}) قرار می‌گیرد و ساخته نشد. با همان زمان ساخته شود؟`, {
          type: 'warn', confirmText: 'ساخت رخداد', cancelText: 'انصراف',
          onConfirm: () => { generateNext(plan, true); },
        });
        return;
      }
      showToast('رخداد بعدی نگهداشت ساخته شد.', 'success');
      await load();
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
  };

  const inp = 'search-input w-full';
  const inpH = 'search-input w-full h-10';
  const tabBtn = (active) => `px-3 py-1 text-sm font-bold rounded ${active ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`;

  const renderInterval = (value, onValue, unit, onUnit, disabled) => (
    <div className="flex gap-2 min-w-0">
      <select className="search-input h-10 w-24 shrink-0" value={unit} disabled={disabled} onChange={(e) => onUnit(e)}>
        {Object.entries(INTERVAL_UNIT_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <select className="search-input h-10 flex-1 min-w-0" value={String(value)} disabled={disabled} onChange={(e) => onValue(e)}>
        {intervalValueOptions(unit).map((v) => <option key={v} value={String(v)}>{String(v).replace('.', '٫')}</option>)}
      </select>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" dir="rtl">
      <style>{`
        .task-table tbody tr.row-conflict,
        .task-table tbody tr.row-conflict > td {
          background: #fecaca !important;
        }
        .task-table tbody tr.row-conflict > td {
          color: #7f1d1d;
          font-weight: 700;
        }
      `}</style>
      <div className="bg-white rounded-lg shadow-xl p-5 w-[48rem] max-w-[95vw] max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
          <h3 className="font-bold">نگهداشت پیشگیرانه تجهیزات (PM)</h3>
          <button type="button" className="text-xl" disabled={busy} onClick={onCancel}>✕</button>
        </div>
        <div className="flex gap-2 mb-3">
          <button type="button" className={tabBtn(view === 'checklists')} onClick={() => setView('checklists')}>چک‌لیست‌ها</button>
          <button type="button" className={tabBtn(view === 'programs')} onClick={() => setView('programs')}>برنامه نگهداشت دستگاه‌ها</button>
        </div>
        <p className="text-xs text-gray-600 mb-3">هر برنامه یک کار ثابتِ دوره‌ای می‌سازد؛ رخداد بعدی پس از اتمام رخداد جاری به‌صورت خودکار ساخته می‌شود.</p>
        {error && <p role="alert" className="text-red-800 text-sm mb-2">{error}</p>}

        {view === 'checklists' && (
          <div className="border rounded p-3 mb-4 bg-white">
            <div className="font-bold text-sm mb-2">چک‌لیست بر اساس نوع دستگاه و تناوب</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold mb-1">نوع دستگاه *</label>
                <input className={inpH} value={tplForm.equipmentType} maxLength={200} list="pm-equipment-types" onChange={setTpl('equipmentType')} placeholder="مثلاً دیگ بخار" />
                <datalist id="pm-equipment-types">
                  {equipmentTypes.map((n) => <option key={n} value={n} />)}
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">زیرنوع دستگاه (اختیاری)</label>
                <input className={inpH} value={tplForm.equipmentSubtype} maxLength={100} list="pm-equipment-subtypes" onChange={setTpl('equipmentSubtype')} placeholder="خالی = همهٔ زیرنوع‌ها؛ مثلاً دوگانه‌سوز" />
                <datalist id="pm-equipment-subtypes">
                  {equipmentSubtypes.map((n) => <option key={n} value={n} />)}
                </datalist>
                <p className="text-[11px] text-gray-600 mt-1">اگر نوع دستگاه چند زیرنوع دارد، برای هر زیرنوع چک‌لیست جدا بسازید.</p>
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">عنوان چک‌لیست (خودکار)</label>
                <input className={`${inpH} bg-gray-100`} value={tplAutoTitle} readOnly disabled />
              </div>
              <div><label className="block text-xs font-bold mb-1">دورهٔ تناوب *</label>
                {renderInterval(tplForm.intervalValue, (e) => setTplForm((p) => ({ ...p, intervalValue: e.target.value })), tplForm.intervalUnit, (e) => setTplForm((p) => ({ ...p, intervalUnit: e.target.value, intervalValue: '1' })), false)}
              </div>
              <div><label className="block text-xs font-bold mb-1">مدت انجام چک‌لیست (ساعت:دقیقه) *</label>
                <div className="flex gap-2">
                  <input type="number" min="0" max="23" className={inpH} value={tplForm.hours} onChange={setTpl('hours')} />
                  <input type="number" min="0" max="59" className={inpH} value={tplForm.minutes} onChange={setTpl('minutes')} />
                </div>
              </div>
              <div className="sm:col-span-2"><label className="block text-xs font-bold mb-1">توضیح کلی (اختیاری)</label><input className={inp} value={tplForm.description} onChange={setTpl('description')} /></div>
            </div>

            <div className="font-bold text-sm mt-4 mb-1">موارد چک‌لیست</div>
            <div className="overflow-x-auto">
              <table className="task-table w-full min-w-[720px]">
                <thead><tr><th style={{ width: '7%' }} className="num-center">ردیف</th><th>مورد وارسی</th><th style={{ width: '16%' }}>پارامتر</th><th style={{ width: '18%' }} className="num-center">مقدار</th><th style={{ width: '24%' }}>توضیح</th><th style={{ width: '8%' }}></th></tr></thead>
                <tbody>
                  {tplItems.map((row, i) => (
                    <tr key={i}>
                      <td className="num-center">{i + 1}</td>
                      <td><input className={inp} value={row.text} placeholder="متن مورد وارسی" onChange={(e) => setTplItems((p) => p.map((r, j) => (j === i ? { ...r, text: e.target.value } : r)))} /></td>
                      <td><input className={inp} value={row.paramName} placeholder="ساعت، فشار، آمپر…" onChange={(e) => setTplItems((p) => p.map((r, j) => (j === i ? { ...r, paramName: e.target.value } : r)))} /></td>
                      <td className="num-center"><input className={`${inp} text-center`} value={row.paramValue} placeholder="۷، ۱۵، ۲۳" onChange={(e) => setTplItems((p) => p.map((r, j) => (j === i ? { ...r, paramValue: e.target.value } : r)))} /></td>
                      <td><input className={inp} value={row.note} onChange={(e) => setTplItems((p) => p.map((r, j) => (j === i ? { ...r, note: e.target.value } : r)))} /></td>
                      <td><button type="button" className="btn-danger px-2 py-0 text-xs" disabled={busy} onClick={() => setTplItems((p) => (p.length <= 1 ? p : p.filter((_, j) => j !== i)))}>حذف</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex gap-2 justify-between mt-2 flex-wrap">
              <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={busy} onClick={() => setTplItems((p) => [...p, emptyItemRow()])}>افزودن سطر</button>
              <div className="flex gap-2 flex-wrap">
                <label className="btn-primary px-3 py-1 text-xs cursor-pointer">
                  بارگذاری فایل چک‌لیست (CSV یا متنی) در جدول بالا
                  <input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" className="hidden" disabled={busy} onChange={importFile} />
                </label>
                <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={busy} onClick={saveTemplate}>{editingTemplateId ? 'ذخیرهٔ تغییرات چک‌لیست' : 'ثبت چک‌لیست'}</button>
                {editingTemplateId && <button type="button" className="btn-danger px-3 py-1 text-xs" disabled={busy} onClick={resetTplForm}>لغو ویرایش</button>}
              </div>
            </div>

            {templates.length > 0 && (
              <div className="mt-3 flex flex-col gap-1">
                {templates.map((tpl) => (
                  <div key={tpl.TemplateID} className="flex items-center gap-2 text-sm border rounded px-2 py-1 flex-wrap">
                    <span className="flex-1">{tpl.TemplateID} - {tpl.Title} ({tpl.EquipmentType}{tpl.EquipmentSubtype ? ` / ${tpl.EquipmentSubtype}` : ''}) — {cadenceLabel(tpl.IntervalValue ?? tpl.intervalValue, tpl.IntervalUnit || tpl.intervalUnit)} — مدت {fmtDuration(tpl.DurationMinutes ?? tpl.durationMinutes)} — {(tpl.items || []).length} مورد</span>
                    <button type="button" className="btn-primary px-2 py-0 text-xs" disabled={busy} onClick={() => openChecklistPrint(tpl)}>چاپ A4</button>
                    <button type="button" className="btn-primary px-2 py-0 text-xs" disabled={busy} onClick={() => editTemplate(tpl)}>ویرایش</button>
                    <button type="button" className="btn-danger px-2 py-0 text-xs" disabled={busy} onClick={() => removeTemplate(tpl)}>حذف</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {view === 'programs' && (
          <>
            <div className="border rounded p-3 mb-4 bg-[#e6f3ef]">
              <div className="font-bold text-sm mb-2">{editingPlanId ? 'ویرایش برنامه نگهداشت دستگاه‌ها' : 'برنامهٔ تازه'}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="sm:col-span-2"><label className="block text-xs font-bold mb-1">چک‌لیست</label>
                  <select className={inpH} value={form.templateId} onChange={onTemplateChange}>
                    <option value="">بدون چک‌لیست</option>
                    {templates.map((t) => <option key={t.TemplateID} value={t.TemplateID}>{t.TemplateID} - {t.Title} ({t.EquipmentType}{t.EquipmentSubtype ? ` / ${t.EquipmentSubtype}` : ''})</option>)}
                  </select>
                </div>
                <div className="sm:col-span-2"><label className="block text-xs font-bold mb-1">عنوان وارسی *</label><input className={inpH} value={form.title} maxLength={200} onChange={set('title')} /></div>
                <div><label className="block text-xs font-bold mb-1">زیرنوع دستگاه</label>
                  <input className={`${inpH} ${selectedTemplate ? 'bg-gray-100' : ''}`} value={selectedTemplate ? (selectedTemplate.EquipmentSubtype || '') : form.equipmentSubtype} maxLength={100} list="pm-equipment-subtypes" disabled={!!selectedTemplate} placeholder={selectedTemplate ? 'همهٔ زیرنوع‌ها (از چک‌لیست)' : 'اختیاری؛ مثلاً دوگانه‌سوز'} onChange={set('equipmentSubtype')} />
                  {selectedTemplate && <p className="text-[11px] text-gray-600 mt-1">از چک‌لیست گرفته شده است؛ رخدادها به تفکیک زیرنوع گروه‌بندی می‌شوند.</p>}
                </div>
                <div><label className="block text-xs font-bold mb-1">تجهیز</label>
                  <select className={inpH} value={form.assetId} onChange={set('assetId')}>
                    <option value="">{selectedTemplate ? (selectedTemplate.EquipmentSubtype ? 'همهٔ دستگاه‌های این زیرنوع' : 'همهٔ دستگاه‌های این نوع (گروه جدا برای هر زیرنوع)') : 'بدون محدودیت تجهیز'}</option>
                    {assetOptions.map((a) => <option key={a.AssetID} value={a.AssetID}>{a.AssetName}{a.Subtype ? ` / ${a.Subtype}` : ''}{a.AssetNumber != null && a.AssetNumber !== '' ? ` (${a.AssetNumber})` : ''}</option>)}
                  </select>
                </div>
                <div><label className="block text-xs font-bold mb-1">مسئول انجام (اختیاری)</label>
                  <input className={inpH} value={form.responsible} maxLength={100} list="pm-persons" onChange={set('responsible')} />
                  <datalist id="pm-persons">
                    {persons.map((p) => <option key={p.PersonID} value={p.PersonName} />)}
                  </datalist>
                </div>
                <div><label className="block text-xs font-bold mb-1">اولین شروع *</label>
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <DatePicker value={toPicker(anchorDate)} onChange={(d) => { if (d) changeAnchorDate(d.toDate()); }}
                        calendar={persian} locale={persian_fa} format="YYYY/MM/DD" inputClass={inp}
                        plugins={[<TodayPlugin onToday={(d) => changeAnchorDate(d)} />]} />
                    </div>
                    <div className="w-44 shrink-0">
                      <TimeInput value={anchorDate} onChange={setAnchorDate} open={openClock}
                        onToggle={() => setOpenClock((v) => !v)} onClose={() => setOpenClock(false)} />
                    </div>
                  </div>
                </div>
                <div><label className="block text-xs font-bold mb-1">فعال باشد؟</label>
                  <select className={inpH} value={form.isActive} onChange={set('isActive')}>
                    <option value="1">فعال</option>
                    <option value="0">غیرفعال</option>
                  </select>
                </div>
                <div><label className="block text-xs font-bold mb-1">دورهٔ تناوب</label>
                  {renderInterval(form.intervalValue, (e) => setForm((p) => ({ ...p, intervalValue: e.target.value })), form.intervalUnit, (e) => setForm((p) => ({ ...p, intervalUnit: e.target.value, intervalValue: '1' })), !!selectedTemplate)}
                  {selectedTemplate && <p className="text-[11px] text-gray-600 mt-1">از چک‌لیست گرفته شده و غیرقابل تغییر است.</p>}
                </div>
                <div><label className="block text-xs font-bold mb-1">مدت انجام کار (ساعت:دقیقه) *</label>
                  <div className="flex gap-2">
                    <input type="number" min="0" max="23" className={inpH} value={form.hours} onChange={set('hours')} />
                    <input type="number" min="0" max="59" className={inpH} value={form.minutes} onChange={set('minutes')} />
                  </div>
                  <p className="text-[11px] text-gray-600 mt-1">این مدت برای کارهای این برنامه است و مستقل از مدت انجامِ خودِ چک‌لیست وارد می‌شود.</p>
                </div>
                <div className="sm:col-span-2"><label className="block text-xs font-bold mb-1">شرح وارسی (فقط بدون چک‌لیست)</label><textarea className={inp} rows={2} value={form.description} onChange={set('description')} /></div>
              </div>
              <div className="mt-3">
                <label className="block text-xs font-bold mb-1">کارهای دارای زمان انجام ثابت (برای انتخاب بازهٔ خالی)</label>
                <div ref={fixedTableWrapRef} className="overflow-auto max-h-48 rounded border border-teal-700">
                  <table className="task-table w-full min-w-[760px]">
                    <thead>
                      <tr><th>کدکار</th><th>موضوع</th><th>الویت</th><th>طول بازه</th><th>زمان آغاز</th><th>زمان پایان</th><th>وضعیت</th></tr>
                    </thead>
                    <tbody>
                      {!fixedLoading && !fixedError && fixedRows.length === 0 && <tr><td colSpan={7} className="text-center py-3">موردی وجود ندارد</td></tr>}
                      {(fixedLoading || fixedError) && <tr><td colSpan={7}>{fixedLoading ? <LoadingIndicator label="دریافت کارهای زمان ثابت" /> : <p role="alert" className="text-red-800 p-3">{fixedError}</p>}</td></tr>}
                      {!fixedLoading && !fixedError && fixedRows.map((r) => {
                        const bad = conflictIds.has(Number(r.TaskID));
                        return (
                          <tr
                            key={r.TaskID}
                            data-tid={r.TaskID}
                            className={bad ? 'row-conflict' : ''}
                            style={bad ? { outline: '2px solid #dc2626', outlineOffset: '-2px' } : undefined}
                          >
                            <td>{r.TaskID}</td>
                            <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.TaskTtl || ''}>
                              {r.TaskTtl || '-'}
                            </td>
                            <td>{r.Priorities}</td>
                            <td>{r.Durationtime}</td>
                            <td>{fmtWall(r.DueDateTime)}</td>
                            <td>{fmtWall(r.EndDateTime)}</td>
                            <td>{Number(r.Complited) === 1 ? 'اتمام' : 'جاری'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {conflictIds.size > 0 && (
                  <div className="mt-1 text-xs text-red-700 font-bold">
                    ⚠ {conflictIds.size} کار با بازهٔ انتخاب‌شده تداخل دارد (ردیف‌های قرمز).
                  </div>
                )}
              </div>
              <div className="flex gap-2 justify-end mt-3">
                {editingPlanId && <button type="button" className="btn-danger" disabled={busy} onClick={resetPlanForm}>لغو ویرایش</button>}
                <button type="button" className="btn-primary" disabled={busy} onClick={editingPlanId ? savePlanEdit : createWithWarnings}>{editingPlanId ? 'ذخیرهٔ تغییرات برنامه' : 'ثبت برنامه و ساخت اولین رخداد'}</button>
              </div>
            </div>

            <div className="font-bold text-sm mb-1">برنامه‌های ثبت‌شده</div>
            {loading ? <LoadingIndicator label="دریافت برنامه‌های نگهداشت" /> : plans.length === 0 ? (
              <p className="text-sm text-gray-700">برنامه‌ای ثبت نشده است.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="task-table w-full min-w-[720px]">
                  <thead><tr><th>عنوان</th><th>تجهیز</th><th>چک‌لیست</th><th>تناوب</th><th className="num-center">مدت</th><th className="num-center">رخداد ساخته‌شده</th><th>رخداد بعدی</th><th>وضعیت</th><th></th></tr></thead>
                  <tbody>
                    {plans.map((p) => {
                      const tpl = templates.find((t) => String(t.TemplateID) === String(p.TemplateID));
                      return (
                        <tr key={p.PlanID}>
                          <td>{p.Title}</td><td>{p.EquipmentName || '-'}{p.EquipmentSubtype ? ` / ${p.EquipmentSubtype}` : ''}</td><td>{tpl ? tpl.Title : 'بدون چک‌لیست'}</td>
                          <td>{cadenceLabel(p.IntervalValue, p.IntervalUnit)}</td>
                          <td className="num-center">{fmtDuration(p.DurationMinutes)}</td><td className="num-center">{p.OccurrenceCount}</td>
                          <td>{p.NextDueLocal ? fmtWall(p.NextDueLocal) : '—'}</td>
                          <td>{p.IsActive ? 'فعال' : 'غیرفعال'}</td>
                          <td>
                            <div className="flex gap-1 flex-wrap">
                              <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={busy || !p.IsActive} onClick={() => generateNext(p)}>رخداد بعدی</button>
                              <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={busy} onClick={() => editPlan(p)}>ویرایش</button>
                              <button type="button" className="btn-danger px-2 py-1 text-xs" disabled={busy} onClick={() => deletePlan(p)}>حذف</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        <div className="flex gap-2 justify-end mt-4">
          <button type="button" className="btn-danger" onClick={onCancel} disabled={busy}>بستن</button>
        </div>
      </div>
    </div>
  );
}
