'use client';
import { useEffect, useState } from 'react';
import { buildMigrationNotice } from '@/lib/migration-plan.mjs';

const ACTIONABLE = ['applied', 'failed', 'backup-failed', 'hash-mismatch'];
const isCodeLine = (line) => /^(git |npm |\$env:|DELETE FROM|SELECT |USE \[|ALTER DATABASE|RESTORE DATABASE)/.test(String(line).trim());

// Persistent, button-dismissed notice for the automatic startup migrations.
// It never closes on backdrop click or Escape. The text is a concrete,
// step-by-step instruction for the exact state (backup, manual SSMS run,
// ledger fix, or manual restore reference), with a copy button so the user
// never has to guess. Nothing is shown when every migration was already
// applied ('ok') or automatic migrations are disabled by configuration.
export default function MigrationStatusToast() {
  const [notice, setNotice] = useState(null);
  const [copyState, setCopyState] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      let data = null;
      for (let attempt = 0; attempt < 12 && active; attempt++) {
        try {
          const res = await fetch('/api/migrations/status', { cache: 'no-store' });
          const d = await res.json().catch(() => null);
          if (!active) return;
          if (res.ok && d?.success) {
            data = d.data || {};
            if (data.state !== 'unknown') break;
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 600));
      }
      if (!active || !data || !ACTIONABLE.includes(data.state)) return;
      const signature = `${data.state}|${data.reason || ''}|${data.fileName || ''}|${data.backupPath || ''}|${(data.applied || []).join(',')}|${(data.files || []).join(',')}|${(data.message || '').slice(0, 120)}`;
      try {
        if (sessionStorage.getItem('migration-toast-shown') === signature) return;
        sessionStorage.setItem('migration-toast-shown', signature);
      } catch {}
      setNotice(buildMigrationNotice(data));
    })();
    return () => { active = false; };
  }, []);

  if (!notice) return null;

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(notice.text);
      setCopyState('متن راهنما کپی شد.');
    } catch {
      setCopyState('کپی خودکار ممکن نشد؛ متن را دستی انتخاب و کپی کنید.');
    }
  };

  const toneBorder = notice.tone === 'success' ? 'border-green-600' : notice.tone === 'warn' ? 'border-amber-600' : 'border-red-600';
  const toneTitle = notice.tone === 'success' ? 'text-green-700' : notice.tone === 'warn' ? 'text-amber-700' : 'text-red-700';

  return (
    <div className="fixed inset-0 z-[10002] flex items-center justify-center bg-black/50" dir="rtl" role="dialog" aria-modal="true" aria-label={notice.title}>
      <div className={`bg-white rounded-lg shadow-2xl border-2 ${toneBorder} p-5 w-[42rem] max-w-[95vw] max-h-[90vh] flex flex-col`}>
        <h3 className={`font-bold mb-3 ${toneTitle}`}>{notice.title}</h3>
        <div className="overflow-y-auto text-sm leading-7 mb-4">
          {notice.text.split('\n').map((line, i) => (
            isCodeLine(line) ? (
              <div key={i} dir="ltr" className="text-left font-mono text-[12px] leading-6 bg-gray-100 border border-gray-300 rounded px-2 py-1 my-1 overflow-x-auto whitespace-pre">{line}</div>
            ) : line.trim() ? (
              <p key={i} className="mb-1">{line}</p>
            ) : (
              <div key={i} className="h-2" />
            )
          ))}
        </div>
        {copyState && <p className="text-xs text-gray-600 mb-2">{copyState}</p>}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-primary px-4 py-2 text-sm" onClick={copyText}>کپی متن راهنما</button>
          <button type="button" className="btn-danger px-4 py-2 text-sm" onClick={() => setNotice(null)}>متوجه شدم؛ بستن</button>
        </div>
      </div>
    </div>
  );
}
