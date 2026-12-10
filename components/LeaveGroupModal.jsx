//components/LeaveGroupModal.jsx
'use client';
import { useState, useEffect, useCallback } from 'react';

const post = async (body) => {
  const res = await fetch('/api/task-groups/leave', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!json || !json.success) throw new Error(json?.error || 'عملیات خروج از گروه انجام نشد.');
  return json.data;
};

const fmtWall = (v) => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return v || '-';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))).toLocaleString('fa-IR', { timeZone: 'UTC' });
};
const toLocalInput = (v) => {
  const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/);
  return m ? `${m[1]}T${m[2]}:${m[3]}` : '';
};

const BLOCKER_TEXT = {
  GROUP_NOT_FOUND: 'گروه پیدا نشد.',
  GROUP_INACTIVE: 'گروه فعال نیست.',
  GROUP_NO_MEMBERS: 'گروه عضو جاری ندارد.',
  GROUP_ALL_SELECTED: 'همهٔ اعضای گروه انتخاب شده‌اند؛ برای این کار باید گروه منحل شود، نه خروج یک عضو.',
  GROUP_SNAPSHOT_INVALID: 'اطلاعات گروه معتبر نیست؛ دوباره تلاش کنید.',
  ORIGIN_NOT_MEMBER: 'کار جاری عضو این گروه نیست.',
  NOT_GROUP_MEMBER: 'این کار عضو جاری این گروه نیست.',
  MISSING_SCHEDULE: 'برای این کار برنامهٔ زمانی ثبت نشده است.',
  MULTIPLE_SCHEDULE_ROWS: 'برای این کار چند برنامهٔ زمانی ثبت شده است.',
  INVALID_SCHEDULE: 'برنامهٔ زمانی یکی از کارها معتبر نیست.',
  TASK_TIME_SCHEDULE_MISMATCH: 'اطلاعات زمان کار با سابقهٔ زمان‌بندی‌اش منطبق نیست.',
  FIXED_OVERRIDE_REQUIRED: 'کار ثابت است و با ماندن در بازهٔ فعلی با گروه باقی‌مانده تداخل دارد؛ بازهٔ جایگزین تعیین کنید.',
  FIXED_OVERRIDE_CONFLICT: 'بازهٔ جایگزین با یک کار ثابت دیگر تداخل دارد.',
  INVALID_OVERRIDE: 'بازهٔ جایگزین معتبر نیست.',
  DISSOLVE_SELECTION_INCOMPLETE: 'برای انحلال باید همهٔ اعضای جاری گروه انتخاب شوند.',
};

export default function LeaveGroupModal({ taskIds: taskIdsProp, groupId, originTaskId, dissolve = false, onCancel, onDone }) {
  const [allIds, setAllIds] = useState(null);
  useEffect(() => {
    if (!dissolve) return;
    let alive = true;
    fetch(`/api/task-groups?taskId=${encodeURIComponent(originTaskId)}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => { if (alive && d?.success) setAllIds((d.data.members || []).map((m) => Number(m.TaskID))); })
      .catch(() => {});
    return () => { alive = false; };
  }, [dissolve, originTaskId]);
  const taskIds = dissolve ? (allIds || []) : taskIdsProp;
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [overrides, setOverrides] = useState({});
  const [requestId] = useState(() => {
    try { return crypto.randomUUID(); } catch { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); }); }
  });

  const collectOverrides = useCallback(() => taskIds
    .map((id) => overrides[id])
    .filter((o) => o?.startLocal && o?.endLocal)
    .map((o) => ({ taskId: o.taskId, startLocal: o.startLocal.replace('T', ' ') + ':00', endLocal: o.endLocal.replace('T', ' ') + ':00' })), [overrides, taskIds]);

  const doPreview = useCallback(async (ovs) => {
    if (dissolve && !allIds?.length) return;
    setBusy(true); setError('');
    try {
      setPreview(await post({ mode: dissolve ? 'dissolve-preview' : 'leave-preview', groupId, originTaskId, taskIds, fixedOverrides: ovs || [] }));
    } catch (e) { setError(e.message); setPreview(null); } finally { setBusy(false); }
  }, [groupId, originTaskId, taskIds, dissolve, allIds]);

  useEffect(() => { doPreview([]); }, [doPreview]);

  const doLeave = async () => {
    if (!preview?.ready) return;
    setBusy(true); setError('');
    try {
      const data = await post({ mode: dissolve ? 'dissolve-create' : 'leave-create', groupId, originTaskId, taskIds, fixedOverrides: collectOverrides(), confirmLeave: true, ...(dissolve ? { confirmDissolve: true } : {}), requestId, expectedPreviewHash: preview.previewHash });
      onDone(data);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const blockers = preview?.blockers || [];
  const overrideRequiredIds = [...new Set(blockers.filter((b) => b.code === 'FIXED_OVERRIDE_REQUIRED').map((b) => b.taskId))];
  const remainingCount = (preview?.group?.MemberCount ?? 0) - taskIds.length;
  const canLeave = !!preview && preview.ready && !busy;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" dir="rtl">
      <div className="bg-white rounded-lg shadow-xl p-5 w-[36rem] max-w-[95vw]">
        <h3 className="font-bold mb-1">{dissolve ? 'انحلال گروه' : 'خروج از گروه'}</h3>
        <p className="text-xs text-gray-600 mb-3">{dissolve
          ? <>همهٔ اعضای گروه «{preview?.group?.Title || ''}» جدا می‌شوند، گروه غیرفعال می‌شود و پس از انحلال، زمان‌بندی و اولویت هر کار مستقل خواهد بود.</>
          : <>{taskIds.length} کار از گروه «{preview?.group?.Title || ''}» جدا می‌شوند و پس از خروج، زمان‌بندی و اولویت‌شان مستقل خواهد بود. اعضای باقی‌مانده دست‌نخورده می‌مانند.</>}</p>
        {error && <p role="alert" className="text-red-800 text-sm mb-2">{error}</p>}
        {preview && (
          <div className="border rounded p-2 text-sm mb-2 bg-[#e6f3ef]">
            <p className="mb-1">{dissolve ? `اعضای جاری گروه: ${preview.group?.MemberCount ?? 0}؛ پس از انحلال: 0 عضو در گروه می‌ماند و گروه غیرفعال می‌شود.` : `اعضای جاری گروه: ${preview.group?.MemberCount ?? 0}؛ پس از خروج: ${remainingCount} عضو باقی می‌ماند.`}</p>
            {blockers.length ? (
              <ul className="text-red-800 list-disc pr-5">
                {blockers.map((b, i) => <li key={i}>{BLOCKER_TEXT[b.code] || b.message || b.code}{b.taskId ? ` (کار ${b.taskId})` : ''}</li>)}
              </ul>
            ) : <p>{dissolve ? 'پیش‌نمایش آماده است؛ با تأیید، گروه منحل می‌شود و همهٔ اعضا مستقل می‌شوند.' : 'پیش‌نمایش آماده است؛ با تأیید، این کارها از گروه جدا می‌شوند و زمان اعضای باقی‌مانده تغییر نمی‌کند.'}</p>}
            {overrideRequiredIds.length > 0 && (
              <div className="mt-2">
                {overrideRequiredIds.map((id) => {
                  const cand = (preview.candidates || []).find((c) => c.taskId === id);
                  const ov = overrides[id] || { taskId: id, startLocal: '', endLocal: '' };
                  return (
                    <div key={id} className="border rounded p-2 mb-2 bg-white">
                      <div className="font-bold mb-1">کار ثابت {id}{cand?.before ? ` — بازهٔ فعلی: ${fmtWall(cand.before.start)} تا ${fmtWall(cand.before.end)}` : ''}</div>
                      <div className="flex gap-2 items-center flex-wrap">
                        <label className="text-xs">شروع جایگزین</label>
                        <input type="datetime-local" className="search-input w-44" value={ov.startLocal} onChange={(e) => setOverrides((p) => ({ ...p, [id]: { ...ov, startLocal: e.target.value } }))} />
                        <label className="text-xs">پایان جایگزین</label>
                        <input type="datetime-local" className="search-input w-44" value={ov.endLocal} onChange={(e) => setOverrides((p) => ({ ...p, [id]: { ...ov, endLocal: e.target.value } }))} />
                      </div>
                    </div>
                  );
                })}
                <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={busy} onClick={() => doPreview(collectOverrides())}>پیش‌نمایش دوباره با بازه‌های جایگزین</button>
              </div>
            )}
          </div>
        )}
        <div className="flex gap-2 justify-end mt-4">
          <button className="btn-danger" onClick={onCancel} disabled={busy}>انصراف</button>
          <button className="btn-primary disabled:opacity-50" onClick={doLeave} disabled={!canLeave}>{dissolve ? 'تأیید و انحلال گروه' : 'تأیید و خروج از گروه'}</button>
        </div>
      </div>
    </div>
  );
}
