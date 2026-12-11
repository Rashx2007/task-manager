//components/ReactivateGroupModal.jsx
'use client';
import { useState, useEffect, useCallback } from 'react';

const post = async (body) => {
  const res = await fetch('/api/task-groups/reactivate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!json || !json.success) throw new Error(json?.error || 'عملیات فعال‌سازی دوباره گروه انجام نشد.');
  return json.data;
};

const fmtWall = (v) => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return v || '-';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))).toLocaleString('fa-IR', { timeZone: 'UTC' });
};

const BLOCKER_TEXT = {
  GROUP_NOT_FOUND: 'گروه پیدا نشد.',
  GROUP_NOT_DISSOLVED: 'این گروه منحل نشده است.',
  GROUP_SNAPSHOT_INVALID: 'اطلاعات گروه معتبر نیست؛ دوباره تلاش کنید.',
  NOT_FORMER_MEMBER: 'این کار عضو سابق این گروه نیست.',
  ALREADY_GROUPED: 'این کار اکنون عضو گروه دیگری است.',
  COMPLETED_TASK: 'کار تکمیل‌شده را نمی‌توان دوباره به گروه برگرداند.',
  MISSING_SCHEDULE: 'برای این کار برنامهٔ زمانی ثبت نشده است.',
  MULTIPLE_SCHEDULE_ROWS: 'برای این کار چند برنامهٔ زمانی ثبت شده است.',
  INVALID_SCHEDULE: 'برنامهٔ زمانی یکی از کارها معتبر نیست.',
  TASK_TIME_SCHEDULE_MISMATCH: 'اطلاعات زمان کار با سابقهٔ زمان‌بندی‌اش منطبق نیست.',
  TASK_NOT_FOUND: 'یکی از کارهای سابق دیگر وجود ندارد.',
  INVALID_STATUS: 'وضعیت یکی از کارها معتبر نیست.',
};

export default function ReactivateGroupModal({ onCancel, onDone }) {
  const [groups, setGroups] = useState([]);
  const [groupIdInput, setGroupIdInput] = useState('');
  const [formerMembers, setFormerMembers] = useState([]);
  const [checkedIds, setCheckedIds] = useState([]);
  const [reference, setReference] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requestId] = useState(() => {
    try { return crypto.randomUUID(); } catch { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); }); }
  });

  const groupId = Number(groupIdInput);
  const validGroupId = Number.isInteger(groupId) && groupId > 0;
  const eligible = (m) => !(Number(m.Complited) === 1 || m.Complited === true) && !m.CurrentGroupID;

  useEffect(() => {
    let alive = true;
    fetch('/api/task-groups/list?includeInactive=1', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => { if (alive && d?.success && Array.isArray(d.data)) setGroups(d.data.filter((g) => !g.IsActive)); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const loadFormer = async (gid) => {
    setPreview(null); setFormerMembers([]); setCheckedIds([]); setReference(null); setError('');
    if (!gid) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/task-groups/reactivate?groupId=${encodeURIComponent(gid)}`, { cache: 'no-store' });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'دریافت اعضای سابق گروه انجام نشد.');
      const members = d.data.formerMembers || [];
      setFormerMembers(members);
      const defaults = members.filter(eligible).map((m) => Number(m.TaskID));
      setCheckedIds(defaults);
      setReference(defaults[0] ?? null);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const doPreview = () => {
    if (!validGroupId) { setError('گروه را انتخاب کنید.'); return; }
    if (!checkedIds.length) { setError('دست‌کم یک عضو سابق را انتخاب کنید.'); return; }
    run(async () => setPreview(await post({ mode: 'reactivate-preview', groupId, taskIds: checkedIds, referenceTaskId: Number(reference) })));
  };
  const doReactivate = () => run(async () => {
    const data = await post({ mode: 'reactivate-create', groupId, taskIds: checkedIds, referenceTaskId: Number(reference), requestId, expectedPreviewHash: preview.previewHash });
    onDone(data);
  });
  const blockers = preview?.blockers || [];
  const canReactivate = !!preview && preview.ready && !busy && checkedIds.length > 0;
  const toggle = (id, checked) => {
    setPreview(null);
    setCheckedIds((prev) => {
      const next = checked ? [...prev, id] : prev.filter((x) => x !== id);
      if (reference != null && !next.includes(reference)) setReference(next[0] ?? null);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" dir="rtl">
      <div className="bg-white rounded-lg shadow-xl p-5 w-[36rem] max-w-[95vw]">
        <h3 className="font-bold mb-1">فعال‌سازی دوبارهٔ گروه منحل‌شده</h3>
        <p className="text-xs text-gray-600 mb-3">اعضای سابق را انتخاب کنید؛ عضویت‌های قدیمی تاریخی می‌مانند و برای اعضایی که برمی‌گردند، عضویت تازه با همگام‌سازی روشن ساخته می‌شود.</p>
        <label className="block text-sm font-bold mb-1">گروه منحل‌شده</label>
        {groups.length ? (
          <select className="search-input w-full mb-3" value={groupIdInput}
            onChange={(e) => { setGroupIdInput(e.target.value); loadFormer(Number(e.target.value)); }}>
            <option value="">انتخاب گروه منحل‌شده...</option>
            {groups.map((g) => <option key={g.GroupID} value={g.GroupID}>{g.GroupID} - {g.Title} ({g.MemberCount} عضو سابق)</option>)}
          </select>
        ) : (
          <input className="search-input w-full mb-3" dir="ltr" inputMode="numeric" value={groupIdInput}
            onChange={(e) => { setGroupIdInput(e.target.value); setPreview(null); }} placeholder="مثلاً 5" />
        )}
        {formerMembers.length > 0 && (
          <>
            <label className="block text-sm font-bold mb-1">اعضای سابق گروه</label>
            <div className="flex flex-col gap-1 mb-3 max-h-44 overflow-y-auto">
              {formerMembers.map((m) => {
                const mid = Number(m.TaskID); const ok = eligible(m);
                return (
                  <label key={mid} className={`flex items-center gap-2 text-sm ${ok ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}>
                    <input type="checkbox" className="w-4 h-4" checked={checkedIds.includes(mid)} disabled={!ok || busy}
                      onChange={(e) => toggle(mid, e.target.checked)} />
                    <span>{mid}{m.TaskTtl ? ` — ${m.TaskTtl}` : ''}{Number(m.Complited) === 1 || m.Complited === true ? ' (تکمیل‌شده)' : ''}{m.CurrentGroupID ? ` (اکنون عضو گروه ${m.CurrentGroupID})` : ''}</span>
                  </label>
                );
              })}
            </div>
            <label className="block text-sm font-bold mb-1">کار مرجع برای همسان‌سازی زمان</label>
            <select className="search-input w-full mb-3" value={reference ?? ''} onChange={(e) => { setReference(Number(e.target.value)); setPreview(null); }}>
              {checkedIds.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          </>
        )}
        {error && <p role="alert" className="text-red-800 text-sm mb-2">{error}</p>}
        {preview && (
          <div className="border rounded p-2 text-sm mb-2 bg-[#e6f3ef]">
            {blockers.length ? (
              <ul className="text-red-800 list-disc pr-5">
                {blockers.map((b, i) => <li key={i}>{BLOCKER_TEXT[b.code] || b.message || b.code}{b.taskId ? ` (کار ${b.taskId})` : ''}</li>)}
              </ul>
            ) : preview.proposal?.changesSchedule ? (
              <div>
                <p className="font-bold mb-1">زمان این کارها با کار مرجع ({reference}) همسان می‌شود:</p>
                <table className="w-full text-xs"><thead><tr><th>کار</th><th>قبل</th><th>بعد</th></tr></thead><tbody>
                  {(preview.proposal.members || []).filter((x) => x.changesSchedule).map((m) => (
                    <tr key={m.taskId}><td>{m.taskId}</td><td>{fmtWall(m.before.start)} تا {fmtWall(m.before.end)}</td><td>{fmtWall(m.after.start)} تا {fmtWall(m.after.end)}</td></tr>
                  ))}
                </tbody></table>
              </div>
            ) : <p>پیش‌نمایش آماده است؛ نیازی به همسان‌سازی زمان نیست.</p>}
          </div>
        )}
        <div className="flex gap-2 justify-end mt-4">
          <button type="button" className="btn-danger" onClick={onCancel} disabled={busy}>انصراف</button>
          <button type="button" className="btn-primary disabled:opacity-50" onClick={doPreview} disabled={busy || !validGroupId || !checkedIds.length || reference == null}>پیش‌نمایش</button>
          <button type="button" className="btn-primary disabled:opacity-50" onClick={doReactivate} disabled={!canReactivate}>{preview?.proposal?.changesSchedule ? 'تأیید و فعال‌سازی دوباره' : 'فعال‌سازی دوباره'}</button>
        </div>
      </div>
    </div>
  );
}
