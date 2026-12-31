"use client";
import { useEffect, useState } from "react";
import DatePicker from "react-multi-date-picker";
import persian from "react-date-object/calendars/persian";
import persian_fa from "react-date-object/locales/persian_fa";
import LoadingIndicator from "./LoadingIndicator";
import TaskContextHeader from "./TaskContextHeader";
import { showToast } from "@/lib/toast";

const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default function DailyReportModal({ onClose }) {
  const [date, setDate] = useState(() => new Date());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const h = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", h); };
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch(`/api/daily-report?date=${isoOf(date)}&format=json`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => { if (!alive) return; if (!d.success) throw new Error(d.error || ""); setData(d.data); })
      .catch((e) => { if (alive) { setData(null); showToast(e.message || "دریافت گزارش روزانه ناموفق بود.", "error"); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [date]);

  const save = async (format) => {
    if (busy) return;
    setBusy(format);
    try {
      const res = await fetch(`/api/daily-report?date=${isoOf(date)}&format=${format}`, { cache: "no-store" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "تولید فایل ناموفق بود.");
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const m = cd.match(/filename\*=UTF-8''([^;]+)/i);
      const fileName = m ? decodeURIComponent(m[1]) : `daily-report.${format}`;
      const ext = fileName.split(".").pop();
      let saved = false;
      if (window.showSaveFilePicker) {
        try {
          const handle = await window.showSaveFilePicker({
            suggestedName: fileName,
            types: [{ description: "گزارش روزانه", accept: { [blob.type || "application/octet-stream"]: ["." + ext] } }],
          });
          const w = await handle.createWritable();
          await w.write(blob);
          await w.close();
          saved = true;
        } catch (e) { if (e.name === "AbortError") return; }
      }
      if (!saved) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = fileName;
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 100);
      }
      showToast("گزارش روزانه ذخیره شد.", "success");
    } catch (e) {
      showToast(e.message || "ذخیرهٔ گزارش ناموفق بود.", "error");
    } finally {
      setBusy("");
    }
  };

  const inp = "search-input w-full";
  return (
    <div
      className="fixed inset-0 bg-black/60 z-[10000] flex items-center justify-center p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-[#CCE6DF] rounded-lg shadow-2xl w-[860px] max-w-[96vw] max-h-[92vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between p-4 border-b border-teal-800/20">
          <h3 className="text-lg font-bold">📄 گزارش کار روزانه</h3>
          <button type="button" onClick={onClose} className="text-xl" title="بستن (Esc)">✕</button>
        </div>
        <TaskContextHeader className="mx-4 my-2 shrink-0" />
        <div className="px-4 pb-3 flex flex-wrap gap-3 items-end border-b border-teal-800/20">
          <div>
            <label className="block text-xs font-bold mb-1">تاریخ گزارش</label>
            <DatePicker value={date} onChange={(d) => d && setDate(d.toDate())} calendar={persian} locale={persian_fa} format="YYYY/MM/DD" inputClass={inp} />
          </div>
          <button type="button" className="btn-primary px-3 py-2 text-sm" disabled={busy === "pdf"} onClick={() => save("pdf")}>
            {busy === "pdf" ? "… در حال ساخت" : "💾 ذخیره PDF"}
          </button>
          <button type="button" className="btn-primary px-3 py-2 text-sm" disabled={busy === "doc"} onClick={() => save("doc")}>
            {busy === "doc" ? "… در حال ساخت" : "📝 ذخیره Word"}
          </button>
          <a className="btn-primary px-3 py-2 text-sm" href={`/api/daily-report?date=${isoOf(date)}&format=html`} target="_blank" rel="noreferrer">
            👁 پیش‌نمایش
          </a>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          {loading ? <LoadingIndicator label="دریافت گزارش روزانه" /> : !data ? (
            <p className="text-sm text-gray-700">گزارشی برای این روز دریافت نشد.</p>
          ) : (
            <div className="space-y-3">
              <div className="bg-white/70 rounded p-3">
                {data.sentences.map((s, i) => <p key={i} className="text-sm leading-7">{s}</p>)}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[[data.totals.done, "به پایان رسیده"], [data.totals.follows, "پیگیری"], [data.totals.created, "کار جدید"], [data.totals.open, "باز"]].map(([v, l]) => (
                  <div key={l} className="bg-white/70 rounded p-2 text-center">
                    <div className="text-xl font-bold text-teal-800">{v}</div>
                    <div className="text-[11px] text-gray-700">{l}</div>
                  </div>
                ))}
              </div>
              {data.buildings.length > 0 && (
                <div className="bg-white/70 rounded p-3">
                  <div className="text-sm font-bold text-teal-900 mb-2">فعالیت به تفکیک ساختمان</div>
                  {data.buildings.map((b) => (
                    <div key={b.name} className="flex items-center gap-2 mb-1">
                      <span className="text-xs w-40 truncate">{b.name}</span>
                      <span className="flex-1 bg-teal-900/10 rounded h-3 overflow-hidden">
                        <span className="block bg-teal-700 h-3" style={{ width: `${Math.round((b.count / data.buildings[0].count) * 100)}%` }} />
                      </span>
                      <span className="text-xs font-bold w-8 text-center">{b.count}</span>
                    </div>
                  ))}
                </div>
              )}
              {data.done.length > 0 && (
                <div className="bg-white/70 rounded p-3">
                  <div className="text-sm font-bold text-teal-900 mb-1">کارهای به‌پایان‌رسیده</div>
                  <ul className="text-[13px] leading-6 list-disc pr-5">
                    {data.done.map((r) => <li key={r.taskId}>{r.taskId} — {r.asset} {r.number} — {r.title} ({r.time})</li>)}
                  </ul>
                </div>
              )}
              {data.follows.length > 0 && (
                <div className="bg-white/70 rounded p-3">
                  <div className="text-sm font-bold text-teal-900 mb-1">پیگیری‌های ثبت‌شده</div>
                  <ul className="text-[13px] leading-6 list-disc pr-5">
                    {data.follows.map((r, i) => <li key={i}>{r.taskId} — {r.asset} — {r.time}: {r.description.slice(0, 160)}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
