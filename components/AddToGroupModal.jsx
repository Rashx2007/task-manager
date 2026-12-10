//components/AddToGroupModal.jsx
'use client';
import { useState, useEffect } from 'react';

const post = async (body) => {
  const res = await fetch('/api/task-groups/create', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!json || !json.success) throw new Error(json?.error || 'عملیات افزودن به گروه انجام نشد.');
  return json.data;
};

const fmtWall = (v) => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return v || '-';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))).toLocaleString('fa-IR', { timeZone: 'UTC' });
};

const BLOCKER_TEXT = {
  GROUP_NOT_FOUND: 'گروه پیدا نشد.',
  GROUP_INACTIVE: 'گروه فعال نیست.',
  COMPLETED_TASK: 'کار تکمیل‌شده را نمی‌توان به گروه اضافه کرد.',
  ALREADY_GROUPED: 'این کار از قبل عضو یک گروه است.',
  MISSING_SCHEDULE: 'برای این کار برنامهٔ زمانی ثبت نشده است.',
  MULTIPLE_SCHEDULE_ROWS: 'برای این کار چند برنامهٔ زمانی ثبت شده است.',
  INVALID_SCHEDULE: 'برنامهٔ زمانی یکی از کارها معتبر نیست.',
  TASK_TIME_SCHEDULE_MISMATCH: 'اطلاعات زمان کار با سابقهٔ زمان‌بندی‌اش منطبق نیست.',
  MEMBER_SCHEDULE_MISMATCH: 'برنامهٔ یکی از اعضای گروه با سابقهٔ زمان‌بندی‌اش منطبق نیست.',
  GROUP_SCHEDULE_MISMATCH: 'برنامهٔ اعضای گروه با هم سازگار نیست.',
  GROUP_NO_ACTIVE_SCHEDULE: 'گروه عضو فعالِ زمان‌بندی‌پذیر ندارد.',
  GROUP_NO_MEMBERS: 'گروه عضو جاری ندارد.',
  GROUP_FULL: 'گروه پر است؛ حداکثر ۲۵۰ عضو دارد.',
  GROUP_SNAPSHOT_INVALID: 'اطلاعات گروه معتبر نیست؛ دوباره تلاش کنید.',
  INVALID_STATUS: 'وضعیت کار معتبر نیست.',
};

export default function AddToGroupModal({ taskIds: taskIdsProp, taskId, onCancel, onAdded }) {
  const ids = (taskIdsProp?.length ? taskIdsProp : taskId != null ? [taskId] : []).map(Number);
  const [groupIdInput, setGroupIdInput] = useState('');
  const [groups, setGroups] = useState([]);
  useEffect(() => {
    let alive = true;
    fetch('/api/task-groups/list', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => { if (alive && d?.success && Array.isArray(d.data)) setGroups(d.data); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requestId] = useState(() => {
    try { return crypto.randomUUID(); } catch { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); }); }
  });
  const groupId = Number(groupIdInput);
  const validGroupId = Number.isInteger(groupId) && groupId > 0;
  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const doPreview = () => {
    if (!validGroupId) { setError('شناسهٔ گروه را درست وارد کنید.'); return; }
    run(async () => setPreview(await post({ mode: 'add-preview', taskIds: ids, groupId })));
  };
  const doAdd = () => run(async () => {
    const data = await post({ mode: 'add-create', taskIds: ids, groupId, syncEnabled: true, requestId, expectedPreviewHash: preview.previewHash });
    onAdded(data);
  });
  const blockers = preview?.blockers || [];
  const canAdd = !!preview && preview.ready && !blockers.length && !busy;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" dir="rtl">
      <div className="bg-white rounded-lg shadow-xl p-5 w-[34rem] max-w-[95vw]">
        <h3 className="font-bold mb-1">افزودن کار به گروه موجود</h3>
        <p className="text-xs text-gray-600 mb-3">{ids.length} کار انتخاب شده است: {ids.join('، ')}. این کارها با برنامهٔ مشترک گروه همسان می‌شوند و همگام‌سازی پیگیری برای آن‌ها روشن خواهد بود.</p>
        <label className="block text-sm font-bold mb-1">گروه مقصد</label>
        {groups.length ? (
          <select className="search-input w-full mb-3" value={groupIdInput}
            onChange={(e) => { setGroupIdInput(e.target.value); setPreview(null); }}>
            <option value="">انتخاب گروه...</option>
            {groups.map((g) => <option key={g.GroupID} value={g.GroupID}>{g.GroupID} - {g.Title} ({g.MemberCount} عضو)</option>)}
          </select>
        ) : (
          <input className="search-input w-full mb-3" dir="ltr" inputMode="numeric" value={groupIdInput}
            onChange={(e) => { setGroupIdInput(e.target.value); setPreview(null); }} placeholder="مثلاً 5" />
        )}
        {error && <p role="alert" className="text-red-800 text-sm mb-2">{error}</p>}
        {preview && (
          <div className="border rounded p-2 text-sm mb-2 bg-[#e6f3ef]">
            {blockers.length ? (
              <ul className="text-red-800 list-disc pr-5">
                {blockers.map((b, i) => <li key={i}>{BLOCKER_TEXT[b.code] || b.message || b.code}{b.taskId ? ` (کار ${b.taskId})` : ''}</li>)}
              </ul>
            ) : (
              <div>
                <p className="mb-1">گروه «{preview.group?.Title || groupId}» با {preview.group?.MemberCount ?? 0} عضو جاری.</p>
                {preview.proposal?.changesSchedule ? (
                  <>
                    <p className="font-bold mb-1">زمان این کارها با گروه همسان می‌شود:</p>
                    <table className="w-full text-xs"><thead><tr><th>کار</th><th>قبل</th><th>بعد</th></tr></thead><tbody>
                      {(preview.proposal.members || []).filter((x) => x.changesSchedule).map((m) => (
                        <tr key={m.taskId}><td>{m.taskId}</td><td>{fmtWall(m.before.start)} تا {fmtWall(m.before.end)}</td><td>{fmtWall(m.after.start)} تا {fmtWall(m.after.end)}</td></tr>
                      ))}
                    </tbody></table>
                    <p className="mt-1">پس از افزودن، برای جاافتادن بقیهٔ کارها در صف، «بازچینی کارهای غیر زمان ثابت» را بزنید.</p>
                  </>
                ) : <p>پیش‌نمایش آماده است؛ زمان این کارها از قبل با گروه یکی است.</p>}
              </div>
            )}
          </div>
        )}
        <div className="flex gap-2 justify-end mt-4">
          <button className="btn-danger" onClick={onCancel} disabled={busy}>انصراف</button>
          <button className="btn-primary disabled:opacity-50" onClick={doPreview} disabled={busy}>پیش‌نمایش</button>
          <button className="btn-primary disabled:opacity-50" onClick={doAdd} disabled={!canAdd}>{preview?.proposal?.changesSchedule ? 'تأیید و افزودن به گروه' : 'افزودن به گروه'}</button>
        </div>
      </div>
    </div>
  );
}
