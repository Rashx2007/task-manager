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
import { INTERVAL_UNIT_LABELS, NO_SUBTYPE_LABEL, subtypeLabel, intervalValueOptions, buildChecklistTitle, cadenceLabel, isJalaliHolidayMs } from '@/lib/maintenance-plan.mjs';
import { CHECKLIST_FIELDS, CHECKLIST_FIELD_LABELS, applyChecklistMapping, swapChecklistFields } from '@/lib/checklist-import.mjs';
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
const ITEM_EDIT_FIELDS = [
  ['section', 'بخش'], ['text', 'مورد وارسی'], ['paramName', 'پارامتر'], ['paramType', 'نوع مقدار'],
  ['paramValue', 'مقدار / بازه'], ['unit', 'واحد'], ['hoursText', 'ساعت‌ها'], ['dayOfWeek', 'روز هفته'],
  ['method', 'روش / معیار'], ['reference', 'مرجع'], ['note', 'توضیح'],
];
const emptyItemRow = () => ({ section: '', text: '', paramName: '', paramType: '', paramValue: '', unit: '', hoursText: '', dayOfWeek: '', method: '', reference: '', note: '' });
const rowFromItem = (i) => {
  const hoursText = i.HoursText ?? i.hoursText ?? '';
  const paramName = i.ParameterName ?? i.paramName ?? (hoursText ? 'ساعت' : '');
  const paramValue = i.ParameterValue ?? i.paramValue ?? (paramName === 'ساعت' ? hoursText : '');
  return {
    section: i.Section ?? i.section ?? '', text: i.ItemText ?? i.text ?? '',
    paramName, paramType: i.ParameterType ?? i.paramType ?? '', paramValue, unit: i.Unit ?? i.unit ?? '',
    hoursText, dayOfWeek: i.DayOfWeek ?? i.dayOfWeek ?? '', method: i.Method ?? i.method ?? '',
    reference: i.Reference ?? i.reference ?? '', note: i.Note ?? i.note ?? '',
  };
};

export default function MaintenanceModal({ onCancel, onCreated, view: initialView = 'programs' }) {
  const [view, setView] = useState(initialView === 'checklists' ? 'checklists' : 'programs');
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [templates, setTemplates] = useState([]);
  const [assets, setAssets] = useState([]);
  const [subtypes, setSubtypes] = useState([]);
  const [subtypeType, setSubtypeType] = useState('');
  const [subtypeTitle, setSubtypeTitle] = useState('');
  const [importWizard, setImportWizard] = useState(null);
  const [swapFields, setSwapFields] = useState({ a: 'hoursText', b: 'dayOfWeek' });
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

  const [form, setForm] = useState({ title: '', responsible: '', equipmentSubtype: '', description: '', intervalValue: '1', intervalUnit: 'month', hours: '1', minutes: '0', templateId: '', assetId: '', isActive: '1', seasonal: '0', seasonStart: '', seasonEnd: '', seasonLastWorkDate: '', groupScope: 'subtype', independentFollowUp: '0' });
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
      const subres = await fetch('/api/equipment-subtypes', { cache: 'no-store' });
      const subd = await subres.json().catch(() => null);
      if (subres.ok && subd?.success) setSubtypes(subd.data || []);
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
  const setTplItem = (i, key, value) => setTplItems((p) => p.map((r, j) => (j === i ? { ...r, [key]: value } : r)));

  const equipmentTypes = useMemo(() => [...new Set([
    ...assets.map((a) => String(a.AssetName || '').trim()).filter(Boolean),
    ...subtypes.map((s) => String(s.EquipmentType || '').trim()).filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b, 'fa')), [assets, subtypes]);
  const subtypesForType = useCallback((typeValue) => {
    const type = String(typeValue || '').trim();
    if (!type) return [];
    const fromTable = subtypes.filter((s) => String(s.EquipmentType || '').trim() === type).map((s) => String(s.Title || '').trim());
    const fromAssets = assets.filter((a) => String(a.AssetName || '').trim() === type).map((a) => String(a.Subtype || '').trim());
    return [...new Set([...fromTable, ...fromAssets].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fa'));
  }, [subtypes, assets]);
  const tplTypeSubtypes = useMemo(() => subtypesForType(tplForm.equipmentType), [subtypesForType, tplForm.equipmentType]);
  const subtypeDisplay = useCallback((typeValue, subtype) => {
    const s = String(subtype || '').trim();
    if (s) return s;
    return subtypesForType(typeValue).length ? 'همه زیرانواع' : NO_SUBTYPE_LABEL;
  }, [subtypesForType]);
  const allSubtypeTitles = useMemo(() => [...new Set([
    ...subtypes.map((s) => String(s.Title || '').trim()).filter(Boolean),
    ...assets.map((a) => String(a.Subtype || '').trim()).filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b, 'fa')), [subtypes, assets]);
  const addSubtype = async () => {
    const type = subtypeType.trim() || tplForm.equipmentType.trim();
    const title = subtypeTitle.trim();
    if (!type) { setError('نوع دستگاه اصلی را برای ثبت زیرنوع انتخاب کنید.'); return; }
    if (!title) { setError('عنوان زیرنوع را وارد کنید.'); return; }
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/equipment-subtypes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create', equipmentType: type, title }) });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'ثبت زیرنوع انجام نشد.');
      setSubtypeTitle('');
      showToast('زیرنوع دستگاه ثبت شد.', 'success');
      const subres = await fetch('/api/equipment-subtypes', { cache: 'no-store' });
      const subd = await subres.json().catch(() => null);
      if (subres.ok && subd?.success) setSubtypes(subd.data || []);
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
  };
  const removeSubtype = (s) => {
    showConfirm(`زیرنوع «${s.Title}» از نوع «${s.EquipmentType}» حذف شود؟`, {
      type: 'warn', confirmText: 'حذف', cancelText: 'انصراف',
      onConfirm: async () => {
        setBusy(true);
        try {
          const res = await fetch('/api/equipment-subtypes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', subtypeId: s.SubtypeID }) });
          const d = await res.json().catch(() => null);
          if (!res.ok || !d?.success) throw new Error(d?.error || 'حذف زیرنوع انجام نشد.');
          const subres = await fetch('/api/equipment-subtypes', { cache: 'no-store' });
          const subd = await subres.json().catch(() => null);
          if (subres.ok && subd?.success) setSubtypes(subd.data || []);
        } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
      },
    });
  };
  const selectedTemplate = templates.find((t) => String(t.TemplateID) === String(form.templateId)) || null;
  const assetOptions = useMemo(() => {
    if (!selectedTemplate) return assets;
    const wantedSubtype = String(selectedTemplate.EquipmentSubtype || form.equipmentSubtype || '').trim();
    return assets.filter((a) => String(a.AssetName || '').trim() === String(selectedTemplate.EquipmentType || '').trim()
      && (!wantedSubtype || String(a.Subtype || '').trim() === wantedSubtype));
  }, [assets, selectedTemplate, form.equipmentSubtype]);
  const selectedAsset = assets.find((a) => String(a.AssetID) === String(form.assetId)) || null;
  const tplAutoTitle = buildChecklistTitle(tplForm.equipmentType, Number(tplForm.intervalValue), tplForm.intervalUnit, tplForm.equipmentSubtype);

  const resetTplForm = () => {
    setTplForm({ equipmentType: '', equipmentSubtype: '', intervalValue: '1', intervalUnit: 'day', hours: '0', minutes: '15', description: '' });
    setTplItems([emptyItemRow()]);
    setEditingTemplateId(null);
  };

  const saveTemplateConfirmed = async () => {
    const items = tplItems.map((r) => {
      const paramName = String(r.paramName || '').trim() || null;
      const hoursFromParam = paramName === 'ساعت' ? (String(r.paramValue || '').trim() || null) : null;
      return {
        text: String(r.text || '').trim(),
        section: String(r.section || '').trim() || null,
        paramName,
        paramType: String(r.paramType || '').trim() || null,
        paramValue: String(r.paramValue || '').trim() || null,
        unit: String(r.unit || '').trim() || null,
        hoursText: String(r.hoursText || '').trim() || hoursFromParam,
        dayOfWeek: String(r.dayOfWeek || '').trim() || null,
        method: String(r.method || '').trim() || null,
        reference: String(r.reference || '').trim() || null,
        note: String(r.note || '') || null,
      };
    }).filter((r) => r.text);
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
    setBusy(true); setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/maintenance/import-file', { method: 'POST', body: fd });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'خواندن فایل چک‌لیست انجام نشد.');
      const drafts = (d.checklists || []).map((c) => ({ ...c, mapping: { ...(c.mapping || {}) } }));
      if (!drafts.length) throw new Error('در فایل هیچ جدول چک‌لیستی پیدا نشد.');
      setImportWizard({ fileName: d.fileName || file.name, drafts, active: 0 });
      showToast(`${drafts.length} چک‌لیست در فایل پیدا شد؛ نگاشت ستون‌ها را بررسی و سپس اعمال کنید.`, 'success');
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
  };
  const updateImportMapping = (col, field) => {
    setImportWizard((w) => {
      if (!w) return w;
      const drafts = w.drafts.map((dr, i) => (i === w.active ? { ...dr, mapping: { ...dr.mapping, [col]: field } } : dr));
      return { ...w, drafts };
    });
  };
  const applyImportDraft = () => {
    if (!importWizard) return;
    const draft = importWizard.drafts[importWizard.active];
    if (!draft) return;
    const mapped = applyChecklistMapping(draft.headers || [], draft.rows || [], draft.mapping || {});
    if (!mapped.length) { setError('با این نگاشت هیچ موردی ساخته نشد؛ ستون «مورد وارسی» و نگاشت ستون‌ها را بررسی کنید.'); return; }
    setTplItems(mapped.map((it) => rowFromItem(it)));
    setError('');
    showToast(`${mapped.length} مورد از «${draft.name}» در جدول چک‌لیست قرار گرفت؛ آن را بازبینی و ذخیره کنید.`, 'success');
  };
  const swapTemplateColumns = () => {
    if (swapFields.a === swapFields.b) { setError('برای جابجایی، دو ستون متفاوت انتخاب کنید.'); return; }
    setTplItems((p) => swapChecklistFields(p, swapFields.a, swapFields.b));
    showToast(`ستون‌های «${CHECKLIST_FIELD_LABELS[swapFields.a]}» و «${CHECKLIST_FIELD_LABELS[swapFields.b]}» جابه‌جا شد.`, 'success');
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
    equipmentSubtype: selectedTemplate ? (selectedTemplate.EquipmentSubtype || form.equipmentSubtype.trim() || '') : (form.equipmentSubtype.trim() || undefined),
    description: form.description || undefined, responsible: form.responsible.trim() || undefined,
    templateId: form.templateId ? Number(form.templateId) : undefined,
    assetId: form.assetId ? Number(form.assetId) : undefined,
    intervalValue: Number(form.intervalValue), intervalUnit: form.intervalUnit,
    anchorStartLocal: wallString(anchorDate) + ':00',
    hours: Number(form.hours || 0), minutes: Number(form.minutes || 0),
    seasonEnabled: form.seasonal === '1',
    seasonStart: form.seasonal === '1' ? (form.seasonStart.trim() || undefined) : undefined,
    seasonEnd: form.seasonal === '1' ? (form.seasonEnd.trim() || undefined) : undefined,
    seasonLastWorkDate: form.seasonal === '1' && form.seasonLastWorkDate ? form.seasonLastWorkDate : undefined,
    groupScope: form.groupScope,
    independentFollowUp: form.independentFollowUp === '1',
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

  const createAuto = async (acceptFixedConflict) => {
    if (!form.templateId) { setError('برای ساخت خودکار برنامه، ابتدا چک‌لیست را انتخاب کنید.'); return; }
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/maintenance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'create-auto', ...planBody({ acceptFixedConflict: !!acceptFixedConflict }) }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) {
        if (d?.code === 'FIXED_CONFLICT' && !acceptFixedConflict) {
          showConfirm(`${d.error || 'این زمان با کار زمان‌ثابت دیگری تداخل دارد.'} با همان زمان ثبت شود؟`, {
            type: 'warn', confirmText: 'ثبت با همان زمان', cancelText: 'انصراف',
            onConfirm: () => { createAuto(true); },
          });
          return;
        }
        throw new Error(d?.error || 'ساخت خودکار برنامه‌های نگهداشت انجام نشد.');
      }
      const data = d.data || {};
      showToast(`${data.count || 0} برنامه ساخته شد و ${data.taskCount || 0} کار به فهرست کارها اضافه شد.`, 'success', 8000);
      onCreated(data);
    } catch (e) { setError(e.message); showToast(e.message, 'error'); } finally { setBusy(false); }
  };

  const createAutoWithWarnings = () => {
    if (!form.templateId) { setError('برای ساخت خودکار برنامه، ابتدا چک‌لیست را انتخاب کنید.'); return; }
    const dur = Number(form.hours || 0) * 60 + Number(form.minutes || 0);
    if (!Number.isSafeInteger(dur) || dur < 1) { setError('مدت انجام کار را مشخص کنید؛ برای ساخت خودکار برنامه‌ها این اطلاعات لازم است.'); return; }
    const reasons = anchorWarnings(anchorDate);
    if (reasons.length) {
      showConfirm(`زمان شروع انتخاب‌شده ${reasons.join(' و ')} است. برنامه‌ها با همین زمان ساخته شوند؟`, {
        type: 'warn', confirmText: 'ساخت برنامه‌ها', cancelText: 'انصراف',
        onConfirm: () => createAuto(false),
      });
      return;
    }
    createAuto(false);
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
    setForm({ title: '', responsible: '', equipmentSubtype: '', description: '', intervalValue: '1', intervalUnit: 'month', hours: '1', minutes: '0', templateId: '', assetId: '', isActive: '1', seasonal: '0', seasonStart: '', seasonEnd: '', seasonLastWorkDate: '', groupScope: 'subtype', independentFollowUp: '0' });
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
      seasonal: p.SeasonEnabled ? '1' : '0',
      seasonStart: p.SeasonStartMonthDay || '', seasonEnd: p.SeasonEndMonthDay || '',
      seasonLastWorkDate: p.SeasonLastWorkDate || '',
      groupScope: p.GroupScope || 'subtype',
      independentFollowUp: p.IndependentFollowUp ? '1' : '0',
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
        {view === 'programs' && <p className="text-xs text-gray-600 mb-3">هر برنامه یک کار ثابتِ دوره‌ای می‌سازد؛ رخداد بعدی پس از اتمام رخداد جاری به‌صورت خودکار ساخته می‌شود.</p>}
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
                <label className="block text-xs font-bold mb-1">زیرنوع دستگاه</label>
                {!tplForm.equipmentType.trim() ? (
                  <input className={`${inpH} bg-gray-100`} value="" placeholder="ابتدا نوع دستگاه را انتخاب کنید" readOnly disabled />
                ) : tplTypeSubtypes.length === 0 ? (
                  <input className={`${inpH} bg-gray-100`} value={NO_SUBTYPE_LABEL} readOnly disabled />
                ) : (
                  <select className={inpH} value={tplForm.equipmentSubtype} onChange={setTpl('equipmentSubtype')}>
                    <option value="">همه زیرانواع</option>
                    {tplTypeSubtypes.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                )}
                <p className="text-[11px] text-gray-600 mt-1">
                  {!tplForm.equipmentType.trim()
                    ? 'نوع دستگاه را از فهرست انتخاب کنید؛ زیرنوع‌های ثبت‌شدهٔ همان نوع نمایش داده می‌شوند.'
                    : tplTypeSubtypes.length === 0
                      ? 'این نوع دستگاه زیرنوع ثبت‌شده ندارد؛ برای افزودن، از بخش «ثبت زیرنوع دستگاه» پایین استفاده کنید.'
                      : 'برای چک‌لیست مشترک همهٔ زیرنوع‌ها «همه زیرانواع» را انتخاب کنید؛ برای چک‌لیست اختصاصی، یک زیرنوع را انتخاب کنید.'}
                </p>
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

            <div className="mt-3 border rounded p-2 bg-gray-50">
              <div className="text-xs font-bold mb-1">ثبت زیرنوع دستگاه (مرتبط با نوع دستگاه اصلی)</div>
              <div className="flex flex-wrap gap-2 items-end">
                <div className="min-w-[12rem]">
                  <label className="block text-[11px] font-bold mb-1">نوع دستگاه اصلی</label>
                  <select className={inpH} value={subtypeType || tplForm.equipmentType} onChange={(e) => setSubtypeType(e.target.value)}>
                    <option value="">انتخاب کنید</option>
                    {equipmentTypes.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
                <div className="min-w-[10rem] flex-1">
                  <label className="block text-[11px] font-bold mb-1">عنوان زیرنوع</label>
                  <input className={inpH} value={subtypeTitle} maxLength={100} placeholder="مثلاً دوگانه‌سوز" onChange={(e) => setSubtypeTitle(e.target.value)} />
                </div>
                <button type="button" className="btn-primary px-3 py-1 text-xs h-10" disabled={busy} onClick={addSubtype}>افزودن زیرنوع</button>
              </div>
              {(() => {
                const currentType = subtypeType || tplForm.equipmentType;
                const list = subtypes.filter((s) => !currentType || String(s.EquipmentType || '').trim() === String(currentType).trim());
                if (!list.length) return <p className="text-[11px] text-gray-600 mt-2">برای این نوع هنوز زیرنوعی ثبت نشده است؛ در فرم‌ها «بدون زیرنوع» نمایش داده می‌شود.</p>;
                return (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {list.map((s) => (
                      <span key={s.SubtypeID} className="text-[11px] border rounded px-2 py-0.5 bg-white flex items-center gap-1">
                        {s.Title} <span className="text-gray-500">({s.EquipmentType})</span>
                        <button type="button" className="text-red-700" disabled={busy} onClick={() => removeSubtype(s)} title="حذف زیرنوع">✕</button>
                      </span>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div className="flex items-center justify-between mt-4 mb-1 flex-wrap gap-2">
              <div className="font-bold text-sm">موارد چک‌لیست</div>
              <div className="flex items-center gap-1 text-[11px] flex-wrap">
                <span className="font-bold">جابجایی ستون‌ها:</span>
                <select className="search-input h-8" value={swapFields.a} onChange={(e) => setSwapFields((s) => ({ ...s, a: e.target.value }))}>
                  {ITEM_EDIT_FIELDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <span>↔</span>
                <select className="search-input h-8" value={swapFields.b} onChange={(e) => setSwapFields((s) => ({ ...s, b: e.target.value }))}>
                  {ITEM_EDIT_FIELDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <button type="button" className="btn-primary px-2 py-0.5 text-xs" disabled={busy} onClick={swapTemplateColumns}>جابجایی برای همهٔ ردیف‌ها</button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="task-table w-full min-w-[1450px]">
                <thead><tr>
                  <th style={{ width: 48 }} className="num-center">ردیف</th>
                  <th style={{ width: 110 }}>بخش / گروه</th>
                  <th style={{ width: 220 }}>مورد وارسی *</th>
                  <th style={{ width: 100 }}>پارامتر</th>
                  <th style={{ width: 95 }}>نوع مقدار</th>
                  <th style={{ width: 130 }}>مقدار / بازه</th>
                  <th style={{ width: 70 }}>واحد</th>
                  <th style={{ width: 105 }}>ساعت‌ها</th>
                  <th style={{ width: 95 }}>روز هفته</th>
                  <th style={{ width: 150 }}>روش / معیار</th>
                  <th style={{ width: 100 }}>مرجع</th>
                  <th style={{ width: 180 }}>توضیح</th>
                  <th style={{ width: 50 }}></th>
                </tr></thead>
                <tbody>
                  {tplItems.map((row, i) => (
                    <tr key={i}>
                      <td className="num-center">{i + 1}</td>
                      <td><input className={inp} value={row.section} placeholder="مثلاً بدنه" onChange={(e) => setTplItem(i, 'section', e.target.value)} /></td>
                      <td><input className={inp} value={row.text} placeholder="متن مورد وارسی" onChange={(e) => setTplItem(i, 'text', e.target.value)} /></td>
                      <td><input className={inp} value={row.paramName} placeholder="ساعت، فشار…" onChange={(e) => setTplItem(i, 'paramName', e.target.value)} /></td>
                      <td><input className={inp} value={row.paramType} placeholder="عدد، متن…" onChange={(e) => setTplItem(i, 'paramType', e.target.value)} /></td>
                      <td><input className={inp} value={row.paramValue} placeholder="۰٫۵ تا ۱" onChange={(e) => setTplItem(i, 'paramValue', e.target.value)} /></td>
                      <td><input className={inp} value={row.unit} placeholder="بار، درجه…" onChange={(e) => setTplItem(i, 'unit', e.target.value)} /></td>
                      <td><input className={inp} value={row.hoursText} placeholder="۷، ۱۵، ۲۳" onChange={(e) => setTplItem(i, 'hoursText', e.target.value)} /></td>
                      <td><input className={inp} value={row.dayOfWeek} placeholder="شنبه…" onChange={(e) => setTplItem(i, 'dayOfWeek', e.target.value)} /></td>
                      <td><input className={inp} value={row.method} placeholder="روش بازرسی" onChange={(e) => setTplItem(i, 'method', e.target.value)} /></td>
                      <td><input className={inp} value={row.reference} placeholder="مرجع" onChange={(e) => setTplItem(i, 'reference', e.target.value)} /></td>
                      <td><input className={inp} value={row.note} onChange={(e) => setTplItem(i, 'note', e.target.value)} /></td>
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
                  بارگذاری فایل چک‌لیست (Excel، Word، PDF، CSV یا متنی)
                  <input type="file" accept=".xlsx,.xlsm,.docx,.pdf,.csv,.txt,.tsv,application/pdf,text/csv,text/plain" className="hidden" disabled={busy} onChange={importFile} />
                </label>
                <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={busy} onClick={saveTemplate}>{editingTemplateId ? 'ذخیرهٔ تغییرات چک‌لیست' : 'ثبت چک‌لیست'}</button>
                {editingTemplateId && <button type="button" className="btn-danger px-3 py-1 text-xs" disabled={busy} onClick={resetTplForm}>لغو ویرایش</button>}
              </div>
            </div>

            {importWizard && (() => {
              const draft = importWizard.drafts[importWizard.active];
              if (!draft) return null;
              const mapping = draft.mapping || {};
              const mappedCount = applyChecklistMapping(draft.headers || [], draft.rows || [], mapping).length;
              const opts = Math.max(draft.headers?.length || 0, ...(draft.rows || []).map((r) => (Array.isArray(r) ? r.length : 0)), 0);
              return (
                <div className="mt-3 border-2 border-indigo-400 rounded p-2 bg-indigo-50">
                  <div className="flex items-center justify-between flex-wrap gap-2 mb-1">
                    <div className="text-xs font-bold">تبدیل فایل «{importWizard.fileName}» — {importWizard.drafts.length} چک‌لیست پیدا شد</div>
                    <button type="button" className="btn-danger px-2 py-0 text-xs" onClick={() => setImportWizard(null)}>بستن راهنمای تبدیل</button>
                  </div>
                  <div className="flex gap-1 flex-wrap mb-2">
                    {importWizard.drafts.map((dr, idx) => (
                      <button key={idx} type="button" className={`px-2 py-0.5 text-[11px] rounded border ${idx === importWizard.active ? 'bg-indigo-600 text-white' : 'bg-white'}`} onClick={() => setImportWizard((w) => ({ ...w, active: idx }))}>
                        چک‌لیست {idx + 1}: {dr.name} ({dr.rows?.length || 0} ردیف)
                      </button>
                    ))}
                  </div>
                  {draft.titleRows?.length > 0 && <p className="text-[11px] text-gray-700 mb-1">عنوان‌های بالای جدول: {draft.titleRows.join(' / ')}</p>}
                  {draft.issues?.length > 0 && (
                    <ul className="text-[11px] text-amber-900 bg-amber-100 border border-amber-300 rounded p-1.5 mb-2 list-disc pr-4">
                      {draft.issues.map((it, ii) => <li key={ii}>{it.message}</li>)}
                    </ul>
                  )}
                  <div className="text-[11px] font-bold mb-1">نگاشت ستون‌های فایل به ستون‌های چک‌لیست (برای همهٔ ردیف‌های این چک‌لیست اعمال می‌شود):</div>
                  <div className="overflow-x-auto">
                    <table className="task-table w-full min-w-[620px] bg-white">
                      <thead><tr><th>ستون فایل (سرستون)</th><th>نمونهٔ مقدار</th><th>نوع داده</th><th>ستون چک‌لیست</th></tr></thead>
                      <tbody>
                        {Array.from({ length: opts }, (_, c) => {
                          const sample = (draft.rows || []).map((r) => String(r?.[c] ?? '').trim()).find(Boolean) || '';
                          return (
                            <tr key={c}>
                              <td>{draft.headers?.[c] || `ستون ${c + 1}`}</td>
                              <td style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={sample}>{sample || '—'}</td>
                              <td>{draft.columnTypes?.[c] || '—'}</td>
                              <td>
                                <select className="search-input h-8 w-full" value={mapping[c] || 'ignore'} onChange={(e) => updateImportMapping(c, e.target.value)}>
                                  {CHECKLIST_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                                </select>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex gap-2 justify-between items-center mt-2 flex-wrap">
                    <div className="text-[11px]">با این نگاشت {mappedCount} مورد ساخته می‌شود.</div>
                    <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={busy} onClick={applyImportDraft}>اعمال این نگاشت روی همهٔ ردیف‌ها</button>
                  </div>
                </div>
              );
            })()}

            {templates.length > 0 && (
              <div className="mt-3 flex flex-col gap-1">
                {templates.map((tpl) => (
                  <div key={tpl.TemplateID} className="flex items-center gap-2 text-sm border rounded px-2 py-1 flex-wrap">
                    <span className="flex-1">{tpl.TemplateID} - {tpl.Title} ({tpl.EquipmentType} / {subtypeDisplay(tpl.EquipmentType, tpl.EquipmentSubtype)}) — {cadenceLabel(tpl.IntervalValue ?? tpl.intervalValue, tpl.IntervalUnit || tpl.intervalUnit)} — مدت {fmtDuration(tpl.DurationMinutes ?? tpl.durationMinutes)} — {(tpl.items || []).length} مورد</span>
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
                    {templates.map((t) => <option key={t.TemplateID} value={t.TemplateID}>{t.TemplateID} - {t.Title} ({t.EquipmentType} / {subtypeDisplay(t.EquipmentType, t.EquipmentSubtype)})</option>)}
                  </select>
                </div>
                <div className="sm:col-span-2"><label className="block text-xs font-bold mb-1">عنوان وارسی *</label><input className={inpH} value={form.title} maxLength={200} onChange={set('title')} /></div>
                <div><label className="block text-xs font-bold mb-1">زیرنوع دستگاه</label>
                  {selectedTemplate ? (
                    !String(selectedTemplate.EquipmentSubtype || '').trim() && subtypesForType(selectedTemplate.EquipmentType).length > 0 ? (
                      <select className={inpH} value={form.equipmentSubtype} onChange={set('equipmentSubtype')}>
                        <option value="">همه زیرانواع</option>
                        {subtypesForType(selectedTemplate.EquipmentType).map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : (
                      <input className={`${inpH} bg-gray-100`} value={subtypeDisplay(selectedTemplate.EquipmentType, selectedTemplate.EquipmentSubtype || form.equipmentSubtype)} readOnly disabled />
                    )
                  ) : (
                    <>
                      <input className={inpH} value={form.equipmentSubtype} maxLength={100} list="pm-equipment-subtypes" placeholder={NO_SUBTYPE_LABEL} onChange={set('equipmentSubtype')} />
                      <datalist id="pm-equipment-subtypes">
                        {allSubtypeTitles.map((n) => <option key={n} value={n} />)}
                      </datalist>
                    </>
                  )}
                  {selectedTemplate && <p className="text-[11px] text-gray-600 mt-1">از چک‌لیست گرفته شده است؛ رخدادها به تفکیک زیرنوع گروه‌بندی می‌شوند.</p>}
                </div>
                <div><label className="block text-xs font-bold mb-1">تجهیز</label>
                  <select className={inpH} value={form.assetId} onChange={set('assetId')}>
                    <option value="">{selectedTemplate ? (selectedTemplate.EquipmentSubtype || form.equipmentSubtype ? 'همهٔ دستگاه‌های این زیرنوع' : (subtypesForType(selectedTemplate.EquipmentType).length ? 'همه زیرانواع (همهٔ دستگاه‌های این نوع؛ گروه‌بندی خودکار بر اساس زیرنوع)' : 'همهٔ دستگاه‌های این نوع (بدون زیرنوع)')) : 'بدون محدودیت تجهیز'}</option>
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
                <div><label className="block text-xs font-bold mb-1">برنامهٔ فصلی</label>
                  <select className={inpH} value={form.seasonal} onChange={set('seasonal')}>
                    <option value="0">در تمام سال فعال است</option>
                    <option value="1">فقط در یک بازهٔ سالانه (فصلی)</option>
                  </select>
                  <p className="text-[11px] text-gray-600 mt-1">در فصل‌های دیگر رخدادی ساخته نمی‌شود و رخداد بعدی به شروع فصل بعد می‌رود.</p>
                </div>
                {form.seasonal === '1' && (
                  <div className="sm:col-span-2 rounded-lg border border-teal-700 p-3">
                    <div className="flex flex-wrap items-end gap-2">
                      <div><label className="block text-xs font-bold mb-1">شروع فصل (ماه/روز شمسی)</label>
                        <input className={inpH} value={form.seasonStart} placeholder="02/01" maxLength={5} onChange={set('seasonStart')} />
                      </div>
                      <div><label className="block text-xs font-bold mb-1">پایان فصل (روز بعد از آخرین روز کاری)</label>
                        <input className={inpH} value={form.seasonEnd} placeholder="08/01" maxLength={5} onChange={set('seasonEnd')} />
                      </div>
                      <button type="button" className="btn-secondary h-10 px-3 text-xs" onClick={() => setForm((p) => ({ ...p, seasonStart: '02/01', seasonEnd: '08/01' }))}>چیلر و برج خنک‌کننده</button>
                      <button type="button" className="btn-secondary h-10 px-3 text-xs" onClick={() => setForm((p) => ({ ...p, seasonStart: '08/15', seasonEnd: '01/31' }))}>مبدل‌های حرارتی</button>
                    </div>
                    <div className="mt-3 max-w-xs">
                      <label className="block text-xs font-bold mb-1">آخرین روز کار این فصل (قطعی نیست؛ با وضعیت آب‌وهوا ثبت می‌شود)</label>
                      <input type="date" className={inpH} value={form.seasonLastWorkDate} onChange={set('seasonLastWorkDate')} />
                      <p className="text-[11px] text-gray-600 mt-1">پس از ثبت این تاریخ، رخداد بعدی به شروع فصل سال بعد منتقل می‌شود؛ تا آن تاریخ کاری ساخته نمی‌شود.</p>
                    </div>
                  </div>
                )}
                <div><label className="block text-xs font-bold mb-1">گروه‌بندی کارهای رخداد</label>
                  <select className={inpH} value={form.groupScope} onChange={set('groupScope')}>
                    <option value="subtype">بر اساس زیرنوع دستگاه</option>
                    <option value="building">بر اساس ساختمان (یک گروه برای هر ساختمان)</option>
                    <option value="none">بدون گروه‌بندی</option>
                  </select>
                  <p className="text-[11px] text-gray-600 mt-1">هر دستگاه کار مستقل خودش را دارد؛ این گزینه فقط نحوهٔ گروه‌بندی آن‌ها را در فهرست گروه‌ها تعیین می‌کند.</p>
                </div>
                <div><label className="block text-xs font-bold mb-1">پیگیری کارها</label>
                  <select className={inpH} value={form.independentFollowUp} onChange={set('independentFollowUp')}>
                    <option value="0">هم‌گام با گروه (بستن یک کار روی بقیه اثر دارد)</option>
                    <option value="1">مستقل برای هر دستگاه</option>
                  </select>
                  <p className="text-[11px] text-gray-600 mt-1">برای فن‌کویل‌ها، کولرهای گازی و کولرهای آبی «مستقل» را انتخاب کنید تا پیگیری هر دستگاه جدا باشد.</p>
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
              <div className="flex gap-2 justify-end mt-3 flex-wrap">
                {editingPlanId && <button type="button" className="btn-danger" disabled={busy} onClick={resetPlanForm}>لغو ویرایش</button>}
                {!editingPlanId && selectedTemplate && <button type="button" className="btn-primary" disabled={busy} onClick={createAutoWithWarnings}>ساخت خودکار برنامه برای همهٔ زیرنوع‌ها</button>}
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
                          <td>{p.Title}</td><td>{p.EquipmentName || '-'} / {p.EquipmentName ? subtypeDisplay(p.EquipmentName, p.EquipmentSubtype) : '-'}</td><td>{tpl ? tpl.Title : 'بدون چک‌لیست'}</td>
                          <td>{cadenceLabel(p.IntervalValue, p.IntervalUnit)}
                            {(p.GroupScope && p.GroupScope !== 'subtype') || p.IndependentFollowUp ? (
                              <div className="text-[11px] text-gray-600">{p.GroupScope === 'building' ? 'گروه‌بندی: هر ساختمان' : p.GroupScope === 'none' ? 'بدون گروه‌بندی' : 'گروه‌بندی: زیرنوع'}{p.IndependentFollowUp ? ' — پیگیری مستقل' : ''}</div>
                            ) : null}
                            {p.SeasonEnabled && p.seasonLabel && (
                              <div className="text-[11px] text-gray-600">{p.seasonLabel}{p.SeasonLastWorkDate ? ` — آخرین روز کار: ${p.SeasonLastWorkDate}` : ''}</div>
                            )}
                          </td>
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
