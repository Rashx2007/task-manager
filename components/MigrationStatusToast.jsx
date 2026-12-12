'use client';
import { useEffect, useMemo, useState } from 'react';
import { buildMigrationNotice, buildMigrationNoticeMarkdown, migrationNoticeFileName } from '@/lib/migration-plan.mjs';

const ACTIONABLE = ['applied', 'failed', 'backup-failed', 'hash-mismatch'];
const isCodeLine = (line) => /^(git |npm |\$env:|cd |DELETE FROM|SELECT |USE \[|ALTER DATABASE|RESTORE DATABASE)/.test(String(line).trim());

// Persistent, button-dismissed notice for the automatic startup migrations.
// It never closes on backdrop click or Escape. The text is a concrete,
// step-by-step instruction for the exact state (backup, manual SSMS run,
// ledger fix, or manual restore reference), with copy/save buttons so the user
// never has to guess. The same text is also kept as docs/migrations.md.
// Nothing is shown when every migration was already applied ('ok') or
// automatic migrations are disabled by configuration.
export default function MigrationStatusToast() {
  const [data, setData] = useState(null);
  const [closed, setClosed] = useState(false);
  const [copyState, setCopyState] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      let result = null;
      for (let attempt = 0; attempt < 12 && active; attempt++) {
        try {
          const res = await fetch('/api/migrations/status', { cache: 'no-store' });
          const d = await res.json().catch(() => null);
          if (!active) return;
          if (res.ok && d?.success) {
            result = d.data || {};
            if (result.state !== 'unknown') break;
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 600));
      }
      if (!active || !result || !ACTIONABLE.includes(result.state)) return;
      const signature = `${result.state}|${result.reason || ''}|${result.fileName || ''}|${result.backupPath || ''}|${result.projectRoot || ''}|${(result.applied || []).join(',')}|${(result.files || []).join(',')}|${(result.message || '').slice(0, 120)}`;
      try {
        if (sessionStorage.getItem('migration-toast-shown') === signature) return;
        sessionStorage.setItem('migration-toast-shown', signature);
      } catch {}
      setData(result);
    })();
    return () => { active = false; };
  }, []);

  const notice = useMemo(() => (data ? buildMigrationNotice(data) : null), [data]);

  if (!notice || closed) return null;

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(notice.text);
      setCopyState('متن راهنما کپی شد.');
    } catch {
      setCopyState('کپی خودکار ممکن نشد؛ متن را دستی انتخاب و کپی کنید.');
    }
  };

  const saveGuide = () => {
    try {
      const markdown = buildMigrationNoticeMarkdown(data);
      const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = migrationNoticeFileName(data);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setCopyState('فایل راهنما دانلود شد؛ آن را در کنار فایل راهنمای ثابت پروژه نگه دارید.');
    } catch {
      setCopyState('ذخیرهٔ فایل خودکار ممکن نشد؛ از دکمهٔ کپی متن راهنما استفاده کنید.');
    }
  };

  const toneBorder = notice.tone === 'success' ? 'border-green-600' : notice.tone === 'warn' ? 'border-amber-600' : 'border-red-600';
  const toneTitle = notice.tone === 'success' ? 'text-green-700' : notice.tone === 'warn' ? 'text-amber-700' : 'text-red-700';

  return (
    <div className="fixed inset-0 z-[10002] flex items-center justify-center bg-black/50" dir="rtl" role="dialog" aria-modal="true" aria-label={notice.title}>
      <div className={`bg-white rounded-lg shadow-2xl border-2 ${toneBorder} p-5 w-[42rem] max-w-[95vw] max-h-[90vh] flex flex-col`}>
        <h3 className={`font-bold mb-3 ${toneTitle}`}>{notice.title}</h3>
        <div className="overflow-y-auto text-sm leading-7 mb-4">
          {notice.text.split('\n').map((line, i) => {
            const pathMatch = line.match(/^(فایل راهنمای ثابت پروژه|پوشهٔ مهاجرت‌ها|پوشهٔ پشتیبان‌ها):\s*(.+)$/);
            if (pathMatch) {
              const target = pathMatch[2].trim();
              const key = pathMatch[1].includes('راهنما') ? 'guide' : pathMatch[1].includes('مهاجرت') ? 'migrations' : 'backups';
              return (
                <p key={i} className="mb-1">
                  {pathMatch[1]}:{' '}
                  <button type="button" dir="ltr"
                    className="inline-flex items-center gap-1 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded px-1.5 py-0.5 text-teal-800 break-all text-left align-middle"
                    onClick={async () => {
                      try {
                        const r = await fetch(`/api/migrations/open?target=${key}`, { cache: 'no-store' });
                        const d = await r.json().catch(() => null);
                        if (r.ok && d?.success) setCopyState('پوشه یا فایل در Explorer باز شد.');
                        else setCopyState(d?.error ? `بازکردن مسیر ممکن نشد: ${d.error}` : 'بازکردن مسیر ممکن نشد؛ مسیر را دستی در Explorer باز کنید.');
                      } catch {
                        setCopyState('بازکردن مسیر ممکن نشد؛ مسیر را دستی در Explorer باز کنید.');
                      }
                    }}>
                    <span aria-hidden="true">📂</span><span>{target}</span>
                  </button>
                </p>
              );
            }
            return isCodeLine(line) ? (
              <div key={i} dir="ltr" className="text-left font-mono text-[12px] leading-6 bg-gray-100 border border-gray-300 rounded px-2 py-1 my-1 overflow-x-auto whitespace-pre">{line}</div>
            ) : line.trim() ? (
              <p key={i} className="mb-1">{line}</p>
            ) : (
              <div key={i} className="h-2" />
            );
          })}
        </div>
        {copyState && <p className="text-xs text-gray-600 mb-2">{copyState}</p>}
        <div className="flex gap-2 justify-end flex-wrap">
          <button type="button" className="btn-primary px-4 py-2 text-sm" onClick={saveGuide}>ذخیرهٔ راهنما به‌صورت فایل Markdown</button>
          <button type="button" className="btn-primary px-4 py-2 text-sm" onClick={copyText}>کپی متن راهنما</button>
          <button type="button" className="btn-danger px-4 py-2 text-sm" onClick={() => setClosed(true)}>متوجه شدم؛ بستن</button>
        </div>
      </div>
    </div>
  );
}
