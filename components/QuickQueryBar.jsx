"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseQuickQuery, QUICK_FIELDS } from "../lib/quick-query.mjs";

// کادر جستجوی سریع صفحهٔ اصلی: با Alt (یا Ctrl+Alt برای کد کار) باز می‌شود.
// هر عبارت با کلید کوتاه شروع می‌شود و در پایین کادر به شکل «برچسب: مقدار» نشان داده می‌شود.
export default function QuickQueryBar({ open, mode, onClose, onSubmit, onReset }) {
  const [text, setText] = useState("");
  const inputRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    setText("");
    // تمرکز را چند بار و از راه‌های مختلف تحمیل می‌کنیم؛ کلید Alt در بعضی مرورگرها
    // تمرکز را به نوار منوی مرورگر می‌برد و همان لحظه پس گرفته می‌شود.
    const focus = () => { const el = inputRef.current; if (el && document.activeElement !== el) el.focus(); };
    focus();
    const timers = [20, 60, 150, 350, 700, 1200].map((ms) => setTimeout(focus, ms));
    const onKey = (e) => { if (e.key !== "Alt" && !e.altKey) focus(); };
    const onClick = (e) => { if (e.target?.closest?.(".quick-query-card")) focus(); };
    window.addEventListener("keydown", onKey);
    document.addEventListener("keydown", onKey);
    document.addEventListener("mouseup", onClick);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mouseup", onClick);
    };
  }, [open, mode]);

  const parsed = useMemo(() => parseQuickQuery(text), [text]);
  const isCode = mode === "taskCode";
  if (!open) return null;

  const submit = () => {
    if (isCode) {
      const code = String(text).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).trim();
      if (!code) return;
      onSubmit({ taskID: code });
      return;
    }
    if (!Object.keys(parsed.payload).length) return;
    onSubmit(parsed.payload);
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      if (onReset) onReset();
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-transparent p-4 pt-24" onMouseDown={onClose}>
      <div
        className="quick-query-card w-full max-w-2xl rounded-2xl border border-white/60 bg-white/55 backdrop-blur-2xl shadow-[0_18px_50px_-12px_rgba(15,23,42,0.45)] ring-1 ring-white/40 overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-white/50 px-4 py-3">
          <span className="text-xs font-bold text-teal-800 shrink-0">{isCode ? "کد کار:" : "جستجوی سریع:"}</span>
          <input
            ref={inputRef}
            autoFocus
            className="search-input w-full h-10 bg-white/70"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={isCode ? "شمارهٔ کد کار را بنویسید و Enter بزنید" : "مثل: د چیلر س مرکزی ط 2"}
          />
        </div>
        {!isCode && (
          <div className="px-4 py-3">
            {parsed.chips.length ? (
              <div className="flex flex-wrap gap-2">
                {parsed.chips.map((c, i) => (
                  <span key={`${c.label}-${i}`} className="rounded-lg border border-teal-300 bg-teal-50 px-2 py-1 text-xs text-teal-900">
                    <b>{c.label}:</b> {c.value}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-gray-600">
                هر عبارت را با کلیدش شروع کنید: {QUICK_FIELDS.map((f) => `${f.keys[0]} ${f.label}`).join(" · ")}
              </p>
            )}
          </div>
        )}
        <div className="flex items-center justify-between gap-2 border-t border-white/50 bg-white/40 px-4 py-2 text-[11px] text-teal-950">
          <span>Enter: اجرای جستجو · Shift+Alt: لغو و بستن کادر</span>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary px-3 py-1 text-xs" onClick={onClose}>بستن</button>
            <button type="button" className="btn-primary px-3 py-1 text-xs" onClick={submit}>جستجو</button>
          </div>
        </div>
      </div>
    </div>
  );
}
