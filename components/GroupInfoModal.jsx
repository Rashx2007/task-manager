//components/GroupInfoModal.jsx
'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import LoadingIndicator from "./LoadingIndicator";

const isOn = (v) => v === true || Number(v) === 1;
const newUuid = () => {
  try { const id = globalThis.crypto?.randomUUID?.(); if (id) return id; } catch {}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); });
};

export default function GroupInfoModal({ taskId, onClose, onSaved }) {
  const [snapshot, setSnapshot] = useState(null);
  const [desired, setDesired] = useState({});
  const [title, setTitle] = useState('');
  const renameRequestRef = useRef({ sig: null, id: null });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef({ sig: null, id: null });

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await fetch(`/api/task-groups?taskId=${encodeURIComponent(taskId)}`, { cache: 'no-store' });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || 'دریافت اطلاعات گروه انجام نشد.');
      setSnapshot(d.data);
      setTitle(d.data.group?.Title || '');
      const init = {};
      for (const m of d.data.members || []) init[Number(m.TaskID)] = isOn(m.SyncEnabled);
      setDesired(init);
    } catch (e) { setError(e.message); setSnapshot(null); }
    finally { setLoading(false); }
  }, [taskId]);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!snapshot?.group) return;
    const members = [...(snapshot.members || [])].sort((a, b) => Number(a.TaskID) - Number(b.TaskID));
    const expectedMembers = members.map((m) => ({
      taskId: Number(m.TaskID),
      memberId: String(m.MemberID),
      memberVersion: m.MemberVersion,
      syncEnabled: isOn(m.SyncEnabled),
    }));
    const desiredStates = members.map((m) => ({ taskId: Number(m.TaskID), syncEnabled: !!desired[Number(m.TaskID)] }));
    const payload = {
      groupId: Number(snapshot.group.GroupID), originTaskId: Number(taskId),
      expectedGroupVersion: snapshot.group.Version, expectedMembers, desiredStates,
    };
    const sig = JSON.stringify(payload);
    if (!requestRef.current?.sig || requestRef.current.sig !== sig) requestRef.current = { sig, id: newUuid() };
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/task-groups/membership', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, action: 'set_sync', requestId: requestRef.current.id }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) {
        if (d?.code === 'GROUP_CHANGED') await load();
        throw new Error(d?.error || 'ذخیرهٔ وضعیت همگام‌سازی انجام نشد.');
      }
      if (onSaved) onSaved(d.data);
      else onClose();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const saveTitle = async () => {
    if (!snapshot?.group) return;
    const trimmed = title.trim();
    if (!trimmed || trimmed.length > 200) { setError('عنوان گروه باید بین ۱ تا ۲۰۰ نویسه باشد.'); return; }
    const payload = {
      groupId: Number(snapshot.group.GroupID), originTaskId: Number(taskId),
      expectedGroupVersion: snapshot.group.Version, title: trimmed,
    };
    const sig = JSON.stringify(payload);
    if (!renameRequestRef.current?.sig || renameRequestRef.current.sig !== sig) renameRequestRef.current = { sig, id: newUuid() };
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/task-groups/membership', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, action: 'rename', requestId: renameRequestRef.current.id }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) {
        if (d?.code === 'GROUP_CHANGED') await load();
        throw new Error(d?.error || 'ذخیرهٔ عنوان گروه انجام نشد.');
      }
      if (onSaved) onSaved(d.data);
      else onClose();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const group = snapshot?.group || null;
  const members = [...(snapshot?.members || [])].sort((a, b) => Number(a.TaskID) - Number(b.TaskID));

  return (
    <div className="fixed inset-0 z-[10005] flex items-center justify-center bg-black/40 p-4" dir="rtl"
      onMouseDown={(e) => { if (e.button === 0 && e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="bg-white rounded-lg shadow-xl p-5 w-[36rem] max-w-[95vw] max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-bold">اطلاعات گروه و همگام‌سازی پیگیری</h3>
          <button type="button" className="text-xl" disabled={busy} onClick={onClose}>✕</button>
        </div>
        {loading ? <LoadingIndicator label="دریافت اطلاعات گروه" /> : error && !snapshot ? (
          <p role="alert" className="text-red-800 text-sm">{error}</p>
        ) : !group ? (
          <p className="text-sm text-gray-700">این کار عضو گروه نیست.</p>
        ) : (
          <>
            <p className="text-sm mb-1">گروه «{group.Title}» (کد {group.GroupID}) — {members.length} عضو جاری.</p>
            <div className="flex items-center gap-2 mb-3">
              <label className="text-sm font-bold whitespace-nowrap">عنوان گروه</label>
              <input className="search-input flex-1" value={title} maxLength={200} disabled={busy || loading}
                onChange={(e) => setTitle(e.target.value)} />
              <button type="button" className="btn-primary px-3 py-1 text-xs disabled:opacity-50" onClick={saveTitle}
                disabled={busy || loading || !title.trim() || title.trim().length > 200 || title.trim() === (group.Title || '')}>ذخیرهٔ عنوان</button>
            </div>
            <p className="text-xs text-gray-600 mb-3">تیک همگام‌سازی فقط روی پیگیری‌های بعدی اثر می‌گذارد؛ زمان‌بندی و پیگیری‌های ثبت‌شدهٔ قبلی تغییر نمی‌کنند.</p>
            {error && <p role="alert" className="text-red-800 text-sm mb-2">{error}</p>}
            <div className="flex flex-col gap-1">
              {members.map((m) => {
                const mid = Number(m.TaskID);
                return (
                  <label key={mid} className="flex items-center gap-2 text-sm cursor-pointer border rounded px-2 py-1">
                    <input type="checkbox" className="w-4 h-4" checked={!!desired[mid]} disabled={busy}
                      onChange={(e) => setDesired((p) => ({ ...p, [mid]: e.target.checked }))} />
                    <span>{mid}{m.TaskTtl ? ` — ${m.TaskTtl}` : ''}{mid === Number(taskId) ? ' (کار جاری)' : ''}{Number(m.Complited) === 1 || m.Complited === true ? ' (تکمیل‌شده)' : ''}</span>
                  </label>
                );
              })}
            </div>
          </>
        )}
        <div className="flex gap-2 justify-end mt-4">
          <button type="button" className="btn-danger" onClick={onClose} disabled={busy}>بستن</button>
          {group && <button type="button" className="btn-primary disabled:opacity-50" onClick={save} disabled={busy || loading}>ذخیرهٔ تغییرات همگام‌سازی</button>}
        </div>
      </div>
    </div>
  );
}
