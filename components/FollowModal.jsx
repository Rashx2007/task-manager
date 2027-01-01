'use client';
import LoadingIndicator from "./LoadingIndicator";
import { useState, useEffect, useCallback, useRef } from 'react';
import DatePicker, { DateObject } from 'react-multi-date-picker';
import persian from 'react-date-object/calendars/persian';
import persian_fa from 'react-date-object/locales/persian_fa';
import useDraftGuard from './useDraftGuard';
import TodayPlugin from './TodayPlugin';
import { showToast } from '@/lib/toast';

const shamsiStampOf = (d) => '\u200F✏ ' + new DateObject({ date: d, calendar: persian }).format('YYYY.MM.DD') + ' ';
const shamsiStamp = () => shamsiStampOf(new Date());
const fmtFa = (v) => (v ? new Date(v).toLocaleString('fa-IR', { timeZone: 'UTC' }) : '-');

const pad = (n) => String(n).padStart(2, '0');
const toWallISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}Z`;
const fromWall = (iso) => {
  if (!iso) return null;
  const m = String(iso).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
};
const toPicker = (d) => (d ? new DateObject({ date: d, calendar: persian, locale: persian_fa }) : null);
const isSyncOnMember = (m) => m?.SyncEnabled === true || Number(m?.SyncEnabled) === 1;

// ---------- اجزای ساعت ۲۴ساعته — همسان با مودال الویت و زمان ----------
const toFa = (s) => String(s).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[+d]);
const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const parseTimeText = (raw) => {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return null;
  let hh = null, mm = null;
  if (digits.length <= 2) { hh = +digits; mm = 0; }
  else if (digits.length === 3) {
    const first2 = +digits.slice(0, 2);
    if (first2 <= 23) { hh = first2; mm = +digits.slice(2); }
    else { hh = +digits.slice(0, 1); mm = +digits.slice(1); }
  } else { hh = +digits.slice(0, 2); mm = +digits.slice(2, 4); }
  if (hh > 23 || mm > 59) return null;
  return { hh, mm };
};

// انتخابگر ۲۴ساعته دوحلقه‌ای؛ دقیقه با کلیک/درگ و بسته‌شدن خودکار
function ClockPicker({ date, onConfirm }) {
  const [stage, setStage] = useState('hour');
  const [hour, setHour] = useState(date.getHours());
  const [minute, setMinute] = useState(date.getMinutes());
  const faceRef = useRef(null);
  const dragRef = useRef(false);
  const hours = [];
  for (let h = 1; h <= 12; h++) hours.push({ h, ring: 'inner' });
  for (let h = 13; h <= 23; h++) hours.push({ h, ring: 'outer' });
  hours.push({ h: 0, ring: 'outer' });

  const minuteFromEvent = (e) => {
    const rect = faceRef.current.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    let deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    return Math.round(deg / 6) % 60;
  };
  const onPointerDown = (e) => {
    if (stage !== 'minute') return;
    e.preventDefault();
    dragRef.current = true;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
    setMinute(minuteFromEvent(e));
  };
  const onPointerMove = (e) => {
    if (dragRef.current && stage === 'minute') setMinute(minuteFromEvent(e));
  };
  const onPointerUp = () => {
    if (!dragRef.current) return;
    dragRef.current = false;
    const d = new Date(date);
    d.setHours(hour, minute, 0, 0);
    onConfirm(d);
  };
  const handAngle = ((stage === 'hour' ? (hour % 12) * 30 : minute * 6) * Math.PI) / 180;
  const handR = stage === 'hour' ? (hour === 0 || hour > 12 ? 62 : 40) : 62;
  const hx = 100 + handR * Math.sin(handAngle);
  const hy = 100 - handR * Math.cos(handAngle);

  return (
    <div dir="ltr">
      <div
        ref={faceRef}
        className="relative w-60 h-60 mx-auto rounded-full bg-gray-100 select-none"
        style={{ touchAction: 'none', cursor: 'pointer' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { dragRef.current = false; }}
      >
        <svg viewBox="0 0 200 200" className="absolute inset-0 w-full h-full" style={{ pointerEvents: 'none' }}>
          <line x1="100" y1="100" x2={hx} y2={hy} stroke="#0891b2" strokeWidth="2" />
          <circle cx="100" cy="100" r="4" fill="#0891b2" />
          <circle cx={hx} cy={hy} r="10" fill="#0891b2" opacity="0.3" />
        </svg>
        {stage === 'hour'
          ? hours.map(({ h, ring }) => {
              const ang = ((h % 12) * 30 * Math.PI) / 180;
              const R = ring === 'inner' ? 26 : 40;
              const x = 50 + R * Math.sin(ang);
              const y = 50 - R * Math.cos(ang);
              return (
                <button
                  key={h}
                  type="button"
                  className={`absolute w-7 h-7 -ml-3 -mt-3 rounded-full text-xs font-bold ${hour === h ? 'bg-teal-600 text-white' : 'hover:bg-teal-100'}`}
                  style={{ left: `${x}%`, top: `${y}%` }}
                  onClick={() => { setHour(h); setStage('minute'); }}
                >
                  {toFa(pad(h))}
                </button>
              );
            })
          : [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => {
              const ang = (m * 6 * Math.PI) / 180;
              const x = 50 + 40 * Math.sin(ang);
              const y = 50 - 40 * Math.cos(ang);
              return (
                <span
                  key={m}
                  className="absolute w-7 h-7 -ml-3 -mt-3 flex items-center justify-center text-xs font-bold pointer-events-none"
                  style={{ left: `${x}%`, top: `${y}%`, color: minute === m ? '#0891b2' : '#333' }}
                >
                  {toFa(pad(m))}
                </span>
              );
            })}
      </div>
      <div className="text-center text-sm mt-2 font-bold" dir="ltr">
        {toFa(pad(hour))} : {toFa(pad(minute))}
      </div>
      <div className="text-center text-[11px] text-gray-500 mt-1">
        {stage === 'hour' ? 'ساعت را انتخاب کنید (۲۴ ساعته)' : 'دقیقه: کلیک یا بکشید و رها کنید'}
      </div>
    </div>
  );
}

// ورودی ساعت ۲۴ساعته + فلش بالا/پایین + انتخابگر دایره‌ای
function TimeInput({ value, onChange, open, onToggle, onClose }) {
  const [text, setText] = useState(fmtTime(value));
  const inputRef = useRef(null);
  useEffect(() => { setText(fmtTime(value)); }, [value]);
  const commit = () => {
    const p = parseTimeText(text);
    if (p) {
      const d = new Date(value);
      d.setHours(p.hh, p.mm, 0, 0);
      onChange(d);
      setText(fmtTime(d));
    } else setText(fmtTime(value));
  };
  const onKeyDown = (e) => {
    if (e.key === 'Enter') { commit(); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const caret = e.target.selectionStart != null ? e.target.selectionStart : text.length;
      const colon = text.indexOf(':');
      const delta = e.key === 'ArrowUp' ? 1 : -1;
      const d = new Date(value);
      if (caret <= colon) d.setHours((d.getHours() + delta + 24) % 24);
      else d.setMinutes((d.getMinutes() + delta + 60) % 60);
      onChange(d);
    }
  };
  return (
    <div className="relative flex items-center gap-1">
      <input
        ref={inputRef}
        className="search-input w-full"
        dir="ltr"
        value={text}
        placeholder="HH:MM"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
      <button type="button" className="btn-primary px-2" title="انتخابگر ساعت" onClick={onToggle}>🕒</button>
      {open && (
        <div className="absolute z-[60] top-full mt-1 left-0 bg-white rounded-lg shadow-xl p-3 w-72" onClick={(e) => e.stopPropagation()}>
          <ClockPicker
            date={value}
            onConfirm={(d) => {
              onChange(d);
              setText(fmtTime(d));
              onClose();
              if (inputRef.current) inputRef.current.focus();
            }}
          />
        </div>
      )}
    </div>
  );
}

import TaskContextHeader from "./TaskContextHeader";

export default function FollowModal({ taskId, subject, onClose, onSaved }) {
  const [rows, setRows] = useState([]);
  const [readingRows, setReadingRows] = useState(true);
  const [readError, setReadError] = useState('');
  const [text, setTextState] = useState(shamsiStamp);
  const textRef = useRef(text);
  // ✅ شروع و پایان = لحظهٔ باز شدن مودال
  const [start, setStartState] = useState(() => new Date());
  const [end, setEndState] = useState(() => new Date());
  const [openClock, setOpenClock] = useState(null);
  const startRef = useRef(start);
  const endRef = useRef(end);
  const endTouchedRef = useRef(false);
  const startTouchedRef = useRef(false);
  // ✅ لحظهٔ نشستن متن در باکس (کلیک روی ردیف) — مبنای «زمان شروع» ردیف جدید
  const loadedAtRef = useRef(null);
  // ✅ آیا زمان‌ها از ردیف بارگذاری‌شده آمده‌اند (نه تنظیم دستی کاربر)؟
  const rowTimesRef = useRef(false);
  // شرح کار همیشه از آخرین ردیف پیگیری همان کار همگام می‌شود؛ گزینهٔ جداگانه‌ای برای خاموش‌کردن آن وجود ندارد.
  const [groupCtx, setGroupCtx] = useState(null);
  const [ctxFailed, setCtxFailed] = useState(false);
  const originMember = (groupCtx?.members || []).find((m) => Number(m.TaskID) === Number(taskId));
  const originExcluded = !!groupCtx?.group && !!originMember && !isSyncOnMember(originMember);
  const effectiveRecipients = !groupCtx?.group ? [] : originExcluded ? [Number(taskId)] : (groupCtx.members || []).filter((m) => isSyncOnMember(m)).map((m) => Number(m.TaskID));
  const followRequestRef = useRef({ sig: null, id: null });
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const operationRef = useRef(false);
  const currentTaskRef = useRef(taskId);
  currentTaskRef.current = taskId;
  const loadSequenceRef = useRef(0);
  const [deleteAsk, setDeleteAsk] = useState(null);
  const [submitAsk, setSubmitAsk] = useState(null);
  const [adoptAsk, setAdoptAsk] = useState(null);
  const [deleteScope, setDeleteScope] = useState('task');
  const deleteScopeRef = useRef('task');
  const closeSafely = () => {
    if (operationRef.current) { showToast('عملیات پیگیری در حال انجام است؛ کمی صبر کنید.', 'warn'); return; }
    onClose();
  };
  const taRef = useRef(null);

  const { touch, markSaved, draft } = useDraftGuard(() => textRef.current, 'draft_follow_' + taskId);
  const setText = (v, guard = true) => { textRef.current = v; setTextState(v); if (guard) touch(v); };

  // ✅ بازیابی متنِ ذخیره‌شده پس از بسته‌شدن ناگهانی مودال (فقط یک‌بار هنگام ورود)
  useEffect(() => {
    if (draft && draft.trim() && draft !== textRef.current) {
      if (confirm('متن پیگیری ذخیره‌شدهٔ قبلی یافت شد؛ بازیابی شود؟')) setText(draft, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setStart = (d) => { startRef.current = d; setStartState(d); };
  const setEnd = (d) => { endRef.current = d; setEndState(d); };

  const changeStartDate = (d) => {
    startTouchedRef.current = true;
    const nd = new Date(d); nd.setHours(startRef.current.getHours(), startRef.current.getMinutes(), 0, 0);
    setStart(nd);
    // تغییر دستی تاریخ شروع، تاریخ پایان را برابر می‌کند؛ ساعت پایان دست‌نخورده می‌ماند.
    const ne = new Date(endRef.current);
    ne.setFullYear(nd.getFullYear(), nd.getMonth(), nd.getDate());
    setEnd(ne);
  };
  const changeStartTime = (t) => {
    startTouchedRef.current = true;
    setStart(t);
    // تغییر دستی ساعت شروع، ساعت پایان را برابر می‌کند؛ تاریخ پایان دست‌نخورده می‌ماند.
    const ne = new Date(endRef.current);
    ne.setHours(t.getHours(), t.getMinutes(), 0, 0);
    setEnd(ne);
  };
  const changeEndDate = (d) => {
    endTouchedRef.current = true;
    const nd = new Date(d); nd.setHours(endRef.current.getHours(), endRef.current.getMinutes(), 0, 0);
    setEnd(nd);
  };
  const changeEndTime = (t) => { endTouchedRef.current = true; setEnd(t); };

  useEffect(() => {
    const t = setTimeout(() => {
      const ta = taRef.current;
      if (ta) { ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length; }
    }, 60);
    return () => clearTimeout(t);
  }, []);

  const load = useCallback(async () => {
    const sequence = ++loadSequenceRef.current;
    setReadingRows(true); setReadError('');
    const stale = () => sequence !== loadSequenceRef.current || currentTaskRef.current !== taskId;
    try {
      // اول زمینهٔ گروهی خوانده می‌شود؛ اگر پایگاه داده هنوز زیرساخت گروه نداشته باشد، مسیر مستقل قبلی حفظ می‌شود.
      let ctx = null, ctxError = null;
      try {
        const res = await fetch(`/api/task-groups/follow?taskId=${encodeURIComponent(taskId)}`, { cache: 'no-store' });
        const d = await res.json().catch(() => null);
        if (res.ok && d?.success && d.data && Number(d.data.taskId) === Number(taskId)) ctx = d.data;
        else ctxError = { code: d?.code || '', error: d?.error || '' };
      } catch { ctxError = { code: 'NETWORK', error: '' }; }
      if (stale()) return;
      if (ctx) {
        const follows = Array.isArray(ctx.follows) ? ctx.follows : [];
        if (follows.some(row => Number(row.TaskID) !== Number(taskId))) {
          setReadError('دریافت پیگیری ناموفق بود: پاسخ با این کار تطابق ندارد.');
          showToast('دریافت پیگیری ناموفق بود: پاسخ با این کار تطابق ندارد.', 'error'); return;
        }
        setGroupCtx(ctx); setCtxFailed(false);
        setRows(follows);
        return;
      }
      if (ctxError?.code !== 'TASK_GROUPS_NOT_READY') {
        setCtxFailed(true);
        setReadError('دریافت پیگیری ناموفق بود: ' + (ctxError?.error || 'پاسخ با این کار تطابق ندارد.'));
        showToast('دریافت پیگیری ناموفق بود: ' + (ctxError?.error || 'پاسخ با این کار تطابق ندارد.'), 'error'); return;
      }
      setGroupCtx(null); setCtxFailed(false);
      const res = await fetch(`/api/follow?taskId=${encodeURIComponent(taskId)}`);
      const d = await res.json();
      if (stale()) return;
      if (!res.ok || !d.success || !Array.isArray(d.rows) || d.rows.some(row => Number(row.TaskID) !== Number(taskId))) {
        setReadError('دریافت پیگیری ناموفق بود: ' + (d.error || 'پاسخ با این کار تطابق ندارد.'));
        showToast('دریافت پیگیری ناموفق بود: ' + (d.error || 'پاسخ با این کار تطابق ندارد.'), 'error'); return;
      }
      setRows(d.rows);
    } catch {
      if (sequence === loadSequenceRef.current && currentTaskRef.current === taskId) { setReadError('دریافت فهرست پیگیری ناموفق بود.'); showToast('دریافت فهرست پیگیری ناموفق بود.', 'error'); }
    } finally {
      if (sequence === loadSequenceRef.current && currentTaskRef.current === taskId) setReadingRows(false);
    }
  }, [taskId]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const h = (e) => {
      if (e.key !== 'Escape') return;
      if (deleteAsk) { deleteAsk.resolve(false); setDeleteAsk(null); return; }
      if (submitAsk) { submitAsk.resolve(false); setSubmitAsk(null); return; }
      if (operationRef.current) return;
      if (openClock) {
        setOpenClock(null);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', h);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', h); };
  }, [onClose, openClock, deleteAsk, submitAsk]);

  const setCaret = (pos) => requestAnimationFrame(() => {
    const ta = taRef.current;
    if (ta) ta.selectionStart = ta.selectionEnd = pos;
  });

    const handleKeyDown = (e) => {
    const ta = taRef.current;
    if (!ta) return;
    const value = textRef.current;
    const isSpace = e.code === 'Space' || e.key === ' ' || e.keyCode === 32;
    const isEnter = e.key === 'Enter';
    // ⚡ زیربند: Ctrl+Alt+Space یا Ctrl+Alt+Enter
        if (e.ctrlKey && e.altKey && (isSpace || e.key === 'Enter')) {
      e.preventDefault();
      const nv = value + '\n' + ' '.repeat(13) + '⚡ ';
      setText(nv); setCaret(nv.length);
      return;
    }
    if (e.ctrlKey && !e.altKey && isSpace) {
      e.preventDefault();
      const s = ta.selectionStart, en = ta.selectionEnd;
      const selected = value.slice(s, en);
      const nv = selected
        ? value.slice(0, s) + value.slice(en) + '\n' + ' '.repeat(9) + '📌 ' + selected
        : value + '\n' + ' '.repeat(9) + '📌 ';
      setText(nv); setCaret(nv.length);
      return;
    }
    // ✏ سطر جدید با تاریخ، فقط در انتهای متن
    if (isEnter && !e.ctrlKey && !e.altKey) {
      if (ta.selectionStart >= value.length) {
        e.preventDefault();
        const nv = value + '\n' + shamsiStamp();
        setText(nv); setCaret(nv.length);
      }
    }
  };

  // ✅ ردیف جدید: شروع = لحظهٔ زدن دکمه
  // ✅ «ردیف جدید»: اگر متن از یک ردیف نشسته باشد، متن فعلی + زمان‌ها = پیش‌نویس ردیفِ جدید
    // ✅ «ردیف جدید»: اگر متن از یک ردیف نشسته باشد → همان محتوا با تاریخ اصلاح‌شده و زمان‌های
  //    محاسبه‌شده (خودکار یا دستی) بلافاصله به‌عنوان ردیف پیگیریِ جدید در دیتابیس ثبت می‌شود،
  //    در جدول مودال نمایش داده می‌شود و در صورت فعال‌بودن «کپی متن در شرح کار» در شرح کار هم کپی می‌شود؛
  //    سپس ویرایشگر برای جلسهٔ تازه پاک می‌شود. در غیر این صورت = پاک‌سازی کاملِ قبلی.
  // Clearing is local-only: deleting a row must NEVER call the copy/insert action.
  const clearEditor = () => {
    // شروع جلسهٔ تازه
    setEditingId(null);
    setText(shamsiStamp(), false);
    const now = new Date();
    setStart(now);
    setEnd(now);
    startTouchedRef.current = false;
    endTouchedRef.current = false;
    rowTimesRef.current = false;
    loadedAtRef.current = null;
    setTimeout(() => {
      const ta = taRef.current;
      if (ta) { ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length; }
    }, 30);
  };

  async function submitFollow({ description, due, end, editingRow }) {
    const group = groupCtx?.group;
    if (group) {
      if (editingRow && (!editingRow.CanEditGroup || !editingRow.BatchID)) {
        return { ok: false, handled: true, message: 'این سابقه مستقل قدیمی است و خودکار به سابقه گروهی تبدیل نمی‌شود؛ برای ثبت گروهی از «ردیف جدید» استفاده کنید.' };
      }
      const recipientTaskIds = [...effectiveRecipients].map(Number).sort((a, b) => a - b);
      if (!recipientTaskIds.length) return { ok: false, handled: true, message: 'گیرنده‌ای برای پیگیری گروهی وجود ندارد.' };
      const payload = { groupId: Number(group.GroupID), taskId: Number(taskId), expectedGroupVersion: group.Version, recipientTaskIds, description, dueDateTime: toWallISO(due), endDateTime: toWallISO(end) };
      if (editingRow) { payload.batchId = editingRow.BatchID; payload.followId = editingRow.FollowID; }
      const sig = JSON.stringify(payload);
      if (!followRequestRef.current || followRequestRef.current.sig !== sig) {
        let id = null;
        try { id = globalThis.crypto?.randomUUID?.(); } catch { id = null; }
        if (!id) id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); });
        followRequestRef.current = { sig, id };
      }
      const res = await fetch('/api/task-groups/follow', { method: editingRow ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, requestId: followRequestRef.current.id }) });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success || !d.data || Number(d.data.taskId) !== Number(taskId) || Number(d.data.groupId) !== Number(group.GroupID)) {
        return { ok: false, error: d?.error || 'پاسخ نامعتبر', code: d?.code || '' };
      }
      return { ok: true, data: d.data };
    }
    const res = await fetch('/api/follow', {
      method: editingRow ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(editingRow ? { followId: editingRow.FollowID } : {}), taskId, description, dueDateTime: toWallISO(due), endDateTime: toWallISO(end) }),
    });
    const d = await res.json().catch(() => null);
    if (!res.ok || !d?.success || Number(d.taskId) !== Number(taskId)) return { ok: false, error: d?.error || 'پاسخ نامعتبر', code: d?.code || '' };
    return { ok: true, data: d };
  }

  // تبدیل صریح سابقهٔ مستقل قدیمی به سابقهٔ گروهی و اعمال متن تازه روی همهٔ گیرندگان
  async function submitAdopt({ description, due, end, editingRow }) {
    const group = groupCtx?.group;
    if (!group || !editingRow?.FollowID) return { ok: false, error: 'سابقهٔ گروهی مشخص نیست.' };
    const recipientTaskIds = [...effectiveRecipients].map(Number).sort((a, b) => a - b);
    if (!recipientTaskIds.length) return { ok: false, error: 'گیرنده‌ای برای پیگیری گروهی وجود ندارد.' };
    const payload = { groupId: Number(group.GroupID), taskId: Number(taskId), expectedGroupVersion: group.Version, recipientTaskIds, followId: editingRow.FollowID, description, dueDateTime: toWallISO(due), endDateTime: toWallISO(end) };
    const sig = JSON.stringify(payload);
    if (!followRequestRef.current || followRequestRef.current.sig !== sig) {
      let id = null;
      try { id = globalThis.crypto?.randomUUID?.(); } catch { id = null; }
      if (!id) id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); });
      followRequestRef.current = { sig, id };
    }
    const res = await fetch('/api/task-groups/follow', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, requestId: followRequestRef.current.id }) });
    const d = await res.json().catch(() => null);
    if (!res.ok || !d?.success || !d.data || Number(d.data.taskId) !== Number(taskId) || Number(d.data.groupId) !== Number(group.GroupID)) {
      return { ok: false, error: d?.error || 'پاسخ نامعتبر', code: d?.code || '' };
    }
    return { ok: true, data: d.data };
  }

  const confirmExcludedSkipped = async () => {
    if (originExcluded) return true;
    const ids = (groupCtx?.members || []).filter((m) => !isSyncOnMember(m)).map((m) => Number(m.TaskID));
    if (!ids.length) return true;
    return new Promise(resolve => setSubmitAsk({ resolve, ids }));
  };

  const resetEditor = async () => {
    if (operationRef.current) return;
    if (ctxFailed) { showToast('خواندن اطلاعات گروه ناموفق بود؛ مودال را ببندید و دوباره باز کنید.', 'error'); return; }
    const seated = loadedAtRef.current;
    if (seated && textRef.current.trim()) {
      const ns = startTouchedRef.current ? startRef.current : seated;
      const ne = endTouchedRef.current ? endRef.current : new Date();
      if (ne < ns) { showToast('زمان پایان نباید قبل از زمان شروع باشد.', 'error'); return; }
      const newText = textRef.current.replace(/\u200F?✏ \d{4}\.\d{2}\.\d{2}/, shamsiStampOf(ns));
      if (groupCtx?.group && !(await confirmExcludedSkipped())) return;
      operationRef.current = true;
      setBusy(true);
      try {
        const result = await submitFollow({ description: newText, due: ns, end: ne, editingRow: null });
        if (currentTaskRef.current !== taskId) return;
        if (!result.ok) {
          if (result.code === 'GROUP_CHANGED') await load();
          showToast('ردیف جدید ثبت نشد: ' + (result.message || result.error || 'پاسخ نامعتبر'), 'error'); return;
        }
        markSaved();
        await load();
        if (onSaved) onSaved();
      } catch { showToast('پاسخ ذخیره دریافت نشد؛ پیش از تکرار، فهرست را تازه‌سازی و بررسی کنید.', 'error'); return; }
      finally { operationRef.current = false; setBusy(false); }
    }
    clearEditor();
  };

  const save = async () => {
    if (operationRef.current) return;
    if (ctxFailed) { showToast('خواندن اطلاعات گروه ناموفق بود؛ مودال را ببندید و دوباره باز کنید.', 'error'); return; }
    if (!text.trim()) { showToast('متن پیگیری خالی است!', 'warn'); return; }
    const s = startRef.current;
    const e2 = endTouchedRef.current || rowTimesRef.current ? endRef.current : new Date();
    setEnd(e2);
    if (e2 < s) { showToast('زمان پایان نباید قبل از زمان شروع باشد.', 'error'); return; }
    const editingRow = editingId ? ((rows || []).find((r) => Number(r.FollowID) === Number(editingId)) || { FollowID: editingId }) : null;
    const legacyGroupRow = groupCtx?.group && editingId && (!editingRow || !editingRow.CanEditGroup || !editingRow.BatchID);
    if (legacyGroupRow) {
      if (!(await new Promise(resolve => setAdoptAsk({ resolve, followId: editingId })))) return;
      if (!effectiveRecipients.length) { showToast('گیرنده‌ای برای پیگیری گروهی وجود ندارد.', 'warn'); return; }
      if (!(await confirmExcludedSkipped())) return;
      operationRef.current = true;
      setBusy(true);
      try {
        const result = await submitAdopt({ description: text, due: s, end: e2, editingRow });
        if (currentTaskRef.current !== taskId) return;
        if (!result.ok) {
          if (result.code === 'GROUP_CHANGED') await load();
          showToast('پیگیری ذخیره نشد: ' + (result.message || result.error || 'پاسخ نامعتبر'), 'error'); return;
        }
        markSaved();
        showToast(`این سابقه به سابقهٔ گروهی تبدیل شد و متن تازه روی ${result.data.recipientTaskIds?.length || 0} گیرنده اعمال شد.`, 'success');
        await load();
        if (onSaved) onSaved();
      } catch { showToast('پاسخ ذخیره دریافت نشد؛ پیش از تکرار، فهرست را تازه‌سازی و بررسی کنید.', 'error'); }
      finally { operationRef.current = false; setBusy(false); }
      return;
    }
    if (groupCtx?.group) {
      if (!effectiveRecipients.length) { showToast('گیرنده‌ای برای پیگیری گروهی وجود ندارد.', 'warn'); return; }
      if (!(await confirmExcludedSkipped())) return;
    }
    operationRef.current = true;
    setBusy(true);
    try {
      const result = await submitFollow({ description: text, due: s, end: e2, editingRow });
      if (currentTaskRef.current !== taskId) return;
      if (!result.ok) {
        if (result.code === 'GROUP_CHANGED') await load();
        showToast('پیگیری ذخیره نشد: ' + (result.message || result.error || 'پاسخ نامعتبر'), 'error'); return;
      }
      markSaved();
      if (groupCtx?.group) showToast(`پیگیری گروهی ذخیره شد (${result.data.recipientTaskIds?.length || 0} گیرنده)؛ زمان برنامه‌ای و زمان اتمام کار تغییر نکرد.`, 'success');
      else showToast('پیگیری ذخیره شد؛ زمان برنامه‌ای و زمان اتمام کار تغییر نکرد.', 'success');
      await load();
      if (onSaved) onSaved();
    } catch { showToast('پاسخ ذخیره دریافت نشد؛ پیش از تکرار، فهرست را تازه‌سازی و بررسی کنید.', 'error'); }
    finally { operationRef.current = false; setBusy(false); }
  };

  const del = async () => {
    if (operationRef.current) return;
    if (ctxFailed) { showToast('خواندن اطلاعات گروه ناموفق بود؛ مودال را ببندید و دوباره باز کنید.', 'error'); return; }
    if (!editingId) { showToast('ابتدا یک ردیف را انتخاب کنید.', 'warn'); return; }
    if (groupCtx?.group) {
      const row = (rows || []).find((r) => Number(r.FollowID) === Number(editingId));
      if (!row?.CanEditGroup || !row.BatchID) {
        if (!(await new Promise(resolve => setAdoptAsk({ resolve, followId: editingId, forDelete: true })))) return;
        operationRef.current = true;
        setBusy(true);
        try {
          const due = fromWall(row?.DueDateTime) || new Date();
          const end = fromWall(row?.EndDateTime) || due;
          const result = await submitAdopt({ description: String(row?.Description || ''), due, end, editingRow: row });
          if (currentTaskRef.current !== taskId) return;
          if (!result.ok) { showToast('تبدیل به سابقهٔ گروهی ناموفق بود: ' + (result.error || result.message || ''), 'error'); await load(); return; }
          showToast('سابقه به گروهی تبدیل شد؛ حذف را دوباره انجام دهید.', 'success');
          await load();
          if (onSaved) onSaved();
        } catch { showToast('پاسخ ذخیره دریافت نشد؛ فهرست را تازه‌سازی کنید.', 'error'); }
        finally { operationRef.current = false; setBusy(false); }
        return;
      }
      setDeleteScope('task'); deleteScopeRef.current = 'task';
      operationRef.current = true;
      setBusy(true);
      try {
        const confirmed = await new Promise(resolve => setDeleteAsk({ resolve, followId: editingId, group: true }));
        if (!confirmed || currentTaskRef.current !== taskId) return;
        const scope = deleteScopeRef.current;
        // کار مستثنی: حذف فقط روی همین کار اعمال می‌شود؛ دامنهٔ کل مجموعه در گفت‌وگو غیرفعال است.
        const payload = { groupId: Number(groupCtx.group.GroupID), taskId: Number(taskId), expectedGroupVersion: groupCtx.group.Version, batchId: row.BatchID, followId: editingId, deleteScope: scope };
        const sig = JSON.stringify(payload);
        if (!followRequestRef.current || followRequestRef.current.sig !== sig) {
          let id = null;
          try { id = globalThis.crypto?.randomUUID?.(); } catch { id = null; }
          if (!id) id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); });
          followRequestRef.current = { sig, id };
        }
        const res = await fetch('/api/task-groups/follow', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, requestId: followRequestRef.current.id }) });
        const d = await res.json().catch(() => null);
        if (currentTaskRef.current !== taskId) return;
        if (!res.ok || !d?.success || !d.data || Number(d.data.taskId) !== Number(taskId) || d.data.batchId !== row.BatchID
            || !Array.isArray(d.data.deletedTaskIds) || (scope === 'task' && !d.data.deletedTaskIds.map(Number).includes(Number(taskId)))) {
          if (d?.code === 'GROUP_CHANGED') await load();
          showToast('پیگیری حذف نشد: ' + (d?.error || 'پاسخ نامعتبر'), 'error'); return;
        }
        markSaved();
        clearEditor();
        await load();
        showToast(scope === 'batch' ? 'کل سابقهٔ گروهی حذف شد.' : 'نسخهٔ این کار از سابقهٔ گروهی حذف شد.', 'success');
        if (onSaved) onSaved();
      } catch { showToast('پاسخ حذف دریافت نشد؛ فهرست را تازه‌سازی و بررسی کنید.', 'error'); }
      finally { operationRef.current = false; setBusy(false); }
      return;
    }
    const selectedId = editingId;
    operationRef.current = true;
    setBusy(true);
    try {
      const confirmed = await new Promise(resolve => setDeleteAsk({ resolve, followId: selectedId }));
      if (!confirmed || currentTaskRef.current !== taskId) return;
      const res = await fetch(`/api/follow?id=${encodeURIComponent(selectedId)}&taskId=${encodeURIComponent(taskId)}`, { method: 'DELETE' });
      const d = await res.json();
      if (currentTaskRef.current !== taskId) return;
      if (!res.ok || !d.success || Number(d.taskId) !== Number(taskId) || Number(d.followId) !== Number(selectedId)) {
        showToast('پیگیری حذف نشد: ' + (d.error || 'پاسخ نامعتبر'), 'error'); return;
      }
      markSaved();
      clearEditor();
      await load();
      showToast('ردیف پیگیری حذف شد.', 'success');
      if (onSaved) onSaved();
    } catch { showToast('پاسخ حذف دریافت نشد؛ فهرست را تازه‌سازی و بررسی کنید.', 'error'); }
    finally { operationRef.current = false; setBusy(false); }
  };

  const pickRow = (r) => {
    if (operationRef.current) return;
    setEditingId(r.FollowID);
    setText(r.Description || '', false);
    const sd = fromWall(r.DueDateTime); if (sd) setStart(sd);
    const ed = fromWall(r.EndDateTime); if (ed) setEnd(ed);
    endTouchedRef.current = false;   // زمان‌ها از ردیف آمده‌اند، نه دستی
    startTouchedRef.current = false;
    rowTimesRef.current = true;      // ✅ علامت «زمان‌های ردیف» برای حالت ویرایش
    loadedAtRef.current = new Date(); // ✅ لحظهٔ نشستن متن در باکس
    setTimeout(() => taRef.current?.focus(), 30);
  };

  const inp = 'search-input w-full';
  const excludedIds = (groupCtx?.members || []).filter((m) => !isSyncOnMember(m)).map((m) => Number(m.TaskID));

  return (
    <div className="fixed inset-0 bg-black/60 z-[10000] flex items-center justify-center p-4"
      onMouseDown={(e) => { if (e.button === 0 && e.target === e.currentTarget) closeSafely(); }}>
      <div className="bg-[#CCE6DF] rounded-lg shadow-2xl w-[860px] max-w-full max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-3 border-b border-teal-700">
          <h3 className="font-bold">سوابق پیگیری — کد کار: {taskId}{subject ? ` | ${subject}` : ''}{groupCtx?.group ? ` | گروه: ${groupCtx.group.Title}` : ''}</h3>
          <button onClick={closeSafely} className="text-xl">✕</button>
        </div>

        <TaskContextHeader taskId={taskId} className="mx-6 my-2 shrink-0" />
        <div className="p-6 overflow-y-auto overscroll-contain">
          <label className="block text-sm font-bold mb-1">شرح پیگیری</label>
                   <textarea
            ref={taRef}
            dir="rtl"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={6}
            className={inp}
            style={{ direction: 'rtl', textAlign: 'right', lineHeight: '2', fontFamily: 'inherit', fontSize: '13px' }}
          />
          <div className="text-[11px] text-gray-600 mt-1">
            Enter در انتهای متن: سطر جدید با ✏ تاریخ | Ctrl+Space یا Ctrl+Enter: بند 📌 | Ctrl+Alt+Space یا Ctrl+Alt+Enter: زیربند ⚡
          </div>

          {/* ✅ چیدمان قبلی؛ انتخابگر ساعت ۲۴ساعته حفظ شده است */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
            <div className="border border-teal-600 rounded-lg p-3 bg-[#e6f3ef]">
              <label className="block text-sm font-bold mb-1">زمان شروع</label>
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <DatePicker value={toPicker(start)} onChange={(d) => { if (d) changeStartDate(d.toDate()); }}
                    calendar={persian} locale={persian_fa} format="YYYY/MM/DD" inputClass={inp} plugins={[<TodayPlugin onToday={(d) => changeStartDate(d)} />]} />
                </div>
                <div className="w-44 shrink-0">
                  <TimeInput
                    value={start}
                    onChange={changeStartTime}
                    open={openClock === 'start'}
                    onToggle={() => setOpenClock((v) => v === 'start' ? null : 'start')}
                    onClose={() => setOpenClock(null)}
                  />
                </div>
              </div>
            </div>
            <div className="border border-teal-600 rounded-lg p-3 bg-[#e6f3ef]">
              <label className="block text-sm font-bold mb-1">زمان پایان</label>
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <DatePicker value={toPicker(end)} onChange={(d) => { if (d) changeEndDate(d.toDate()); }}
                    calendar={persian} locale={persian_fa} format="YYYY/MM/DD" inputClass={inp} plugins={[<TodayPlugin onToday={(d) => changeEndDate(d)} />]} />
                </div>
                <div className="w-44 shrink-0">
                  <TimeInput
                    value={end}
                    onChange={changeEndTime}
                    open={openClock === 'end'}
                    onToggle={() => setOpenClock((v) => v === 'end' ? null : 'end')}
                    onClose={() => setOpenClock(null)}
                  />
                </div>
              </div>
            </div>
          </div>

          {groupCtx?.group && (
            <div className="border border-teal-600 rounded-lg p-3 bg-[#e6f3ef] mt-3">
              <div className="text-sm font-bold mb-1">پیگیری گروهی — {groupCtx.group.Title} ({(groupCtx.members || []).length} کار)</div>
              <div className="text-xs text-gray-700 mb-2">{originExcluded
                ? 'چون این کار از همگام‌سازی مستثناست، پیگیری فقط روی همین کار اعمال می‌شود.'
                : 'پیگیری روی همهٔ اعضای دارای همگام‌سازی روشن اعمال می‌شود؛ اعضای مستثنی کنار گذاشته می‌شوند.'}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {[...(groupCtx.members || [])].sort((a, b) => Number(a.TaskID) - Number(b.TaskID)).map((m) => {
                  const mid = Number(m.TaskID); const eligible = isSyncOnMember(m);
                  const isRecipient = effectiveRecipients.includes(mid);
                  return (
                    <div key={mid} className={`flex items-center gap-2 text-sm ${isRecipient ? '' : 'opacity-60'}`}>
                      <span>{isRecipient ? '✓' : '—'}</span>
                      <span>{mid}{m.TaskTtl ? ` — ${m.TaskTtl}` : ''}{mid === Number(taskId) ? ' (کار جاری)' : ''}{!eligible ? ' (مستثنا از همگام‌سازی)' : (isRecipient ? '' : ' (گیرنده نیست)')}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex gap-2 mt-4">
            <button onClick={save} disabled={busy || ctxFailed} className="btn-success">
              {editingId ? 'ویرایش پیگیری' : 'ذخیره پیگیری'}
            </button>
            <button onClick={del} disabled={busy || ctxFailed} className="btn-danger">حذف ردیف پیگیری</button>
            <button onClick={resetEditor} disabled={busy || ctxFailed} className="btn-primary">ردیف جدید</button>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="task-table w-full min-w-[700px]">
              <thead>
                <tr>
                  <th>کد</th>
                  <th>شرح</th>
                  <th>زمان شروع</th>
                  <th>زمان پایان</th>
                  <th>مدت</th>
                  <th>الویت</th>
                </tr>
              </thead>
              <tbody>
                {!readingRows && !readError && rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center py-4">ردیفی وجود ندارد</td>
                  </tr>
                )}
                {(readingRows || readError) && <tr><td colSpan={6}>{readingRows ? <LoadingIndicator label="دریافت سوابق پیگیری" /> : <p role="alert" className="p-3 text-red-800">{readError}</p>}</td></tr>}
                {!readingRows && !readError && rows.map((r) => (
                  <tr
                    key={r.FollowID}
                    onClick={() => pickRow(r)}
                    className={editingId === r.FollowID ? 'bg-[#FC7470]' : ''}
                    style={{ cursor: 'pointer' }}
                  >
                    <td title={r.IsGroupLinked ? 'سابقه گروهی' : (r.RequiresExplicitGrouping ? 'سابقه مستقل قدیمی؛ تبدیل خودکار نمی‌شود' : '')}>{r.FollowID}{r.IsGroupLinked ? ' 🧩' : ''}</td>
                    <td>{r.Description}</td>
                    <td>{fmtFa(r.DueDateTime)}</td>
                    <td>{fmtFa(r.EndDateTime)}</td>
                    <td>{r.Duration}</td>
                    <td>{r.Priorities}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="px-6 py-3 border-t border-teal-700">
          <button onClick={closeSafely} className="btn-danger">بستن</button>
        </div>
      </div>
      {submitAsk && (
        <div className="fixed inset-0 z-[10003] bg-black/60 flex items-center justify-center p-4"
          onMouseDown={(e) => e.stopPropagation()}>
          <div role="dialog" aria-modal="true" aria-labelledby="follow-submit-title" dir="rtl"
            className="bg-[#CCE6DF] rounded-lg shadow-2xl p-6 w-[380px] max-w-full border border-red-300">
            <h4 id="follow-submit-title" className="font-bold text-red-800 mb-3">تأیید انجام عملیات</h4>
            <p className="mb-4">اعضای مستثنی از همگام‌سازی (کد {(submitAsk.ids || []).join('، ')}): این عملیات روی آن‌ها اعمال نمی‌شود. ادامه داده شود؟</p>
            <div className="flex gap-3">
              <button type="button" className="btn-danger" onClick={() => { submitAsk.resolve(true); setSubmitAsk(null); }}>انجام عملیات</button>
              <button type="button" autoFocus className="btn-primary" onClick={() => { submitAsk.resolve(false); setSubmitAsk(null); }}>انصراف</button>
            </div>
          </div>
        </div>
      )}
      {adoptAsk && (
        <div className="fixed inset-0 z-[10003] bg-black/60 flex items-center justify-center p-4"
          onMouseDown={(e) => e.stopPropagation()}>
          <div role="dialog" aria-modal="true" aria-labelledby="follow-adopt-title" dir="rtl"
            className="bg-[#CCE6DF] rounded-lg shadow-2xl p-6 w-[420px] max-w-full border border-teal-800/30">
            <h4 id="follow-adopt-title" className="font-bold text-teal-900 mb-3">تبدیل سابقهٔ مستقل به سابقهٔ گروهی</h4>
            <p className="mb-2 text-sm">پیگیری کد {adoptAsk.followId} سابقهٔ مستقل قدیمی است و به‌طور خودکار با اعضای گروه هم‌گام نیست.</p>
            <p className="mb-4 text-sm">{adoptAsk.forDelete
              ? 'برای حذف گروهی، ابتدا به سابقهٔ گروهی تبدیل می‌شود و ردیف‌های هم‌متنِ عضوهای دیگر هم به آن پیوند می‌خورند.'
              : 'با تأیید شما یک سابقهٔ گروهی ساخته می‌شود، ردیف‌های هم‌متنِ عضوهای دیگر به آن پیوند می‌خورند و متن تازه روی همهٔ گیرندگان اعمال می‌شود.'}</p>
            <div className="flex gap-3">
              <button type="button" className="btn-primary" onClick={() => { adoptAsk.resolve(true); setAdoptAsk(null); }}>تبدیل و ادامه</button>
              <button type="button" autoFocus className="btn-danger" onClick={() => { adoptAsk.resolve(false); setAdoptAsk(null); }}>انصراف</button>
            </div>
          </div>
        </div>
      )}
      {deleteAsk && (
        <div className="fixed inset-0 z-[10003] bg-black/60 flex items-center justify-center p-4"
          onMouseDown={(e) => e.stopPropagation()}>
          <div role="dialog" aria-modal="true" aria-labelledby="follow-delete-title" dir="rtl"
            className="bg-[#CCE6DF] rounded-lg shadow-2xl p-6 w-[380px] max-w-full border border-red-300">
            <h4 id="follow-delete-title" className="font-bold text-red-800 mb-3">تأیید حذف پیگیری</h4>
            {deleteAsk.group ? (
              <>
                <p className="mb-3">دامنهٔ حذف سابقهٔ گروهی کد {deleteAsk.followId} را انتخاب کنید:</p>
                <div className="flex flex-col gap-2 mb-3">
                  <label className="flex items-center gap-2 cursor-pointer text-sm font-bold">
                    <input type="radio" name="follow-delete-scope" checked={deleteScope === 'task'} onChange={() => { setDeleteScope('task'); deleteScopeRef.current = 'task'; }} className="w-4 h-4" />
                    فقط نسخهٔ همین کار حذف شود (پیش‌فرض)
                  </label>
                  <label className={`flex items-center gap-2 text-sm font-bold ${originExcluded ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input type="radio" name="follow-delete-scope" checked={deleteScope === 'batch'} disabled={originExcluded} onChange={() => { setDeleteScope('batch'); deleteScopeRef.current = 'batch'; }} className="w-4 h-4" />
                    کل سابقهٔ گروهی برای همهٔ گیرندگان حذف شود
                  </label>
                  {originExcluded && <p className="text-xs text-red-800">چون این کار مستثناست، حذف فقط روی همین کار اعمال می‌شود.</p>}
                </div>
                <p className="text-xs text-gray-700 mb-4">شرح کارها برنمی‌گردد؛ زمان‌بندی و وضعیت اتمام کار تغییر نمی‌کند.</p>
                {deleteScope === 'batch' && excludedIds.length > 0 && (
                  <p className="text-xs text-red-800 mb-4">اعضای مستثنی از همگام‌سازی (کد {excludedIds.join('، ')}): روی آن‌ها اعمال نمی‌شود و نسخه‌شان باقی می‌ماند.</p>
                )}
              </>
            ) : <p className="mb-4">پیگیری کد {deleteAsk.followId} از کار {taskId} حذف شود؟</p>}
            <div className="flex gap-3">
              <button type="button" className="btn-danger" onClick={() => { deleteAsk.resolve(true); setDeleteAsk(null); }}>حذف پیگیری</button>
              <button type="button" autoFocus className="btn-primary" onClick={() => { deleteAsk.resolve(false); setDeleteAsk(null); }}>انصراف</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}