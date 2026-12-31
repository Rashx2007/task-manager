"use client";
import { useEffect, useState } from "react";
import { HELP_SECTIONS } from "@/lib/help-content";

export default function HelpModal({ onClose }) {
  const [activeId, setActiveId] = useState(HELP_SECTIONS[0]?.id || "");
  const section = HELP_SECTIONS.find((s) => s.id === activeId) || HELP_SECTIONS[0];

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const h = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", h); };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 bg-black/55 z-[9999] flex items-center justify-center p-3"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-[#CCE6DF] rounded-lg shadow-2xl w-[1080px] max-w-[96vw] max-h-[90vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between p-4 border-b border-teal-800/20">
          <h3 className="text-lg font-bold">📖 راهنمای نرم‌افزار</h3>
          <button type="button" onClick={onClose} className="text-xl" title="بستن (Esc)">✕</button>
        </div>
        <div className="flex-1 min-h-0 flex">
          <nav className="w-56 shrink-0 border-l border-teal-800/20 bg-white/40 p-2 overflow-y-auto">
            {HELP_SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveId(s.id)}
                className={`w-full text-right px-3 py-2 rounded mb-1 text-sm font-bold ${s.id === activeId ? "bg-teal-700 text-white" : "hover:bg-white/70"}`}
              >
                {s.title}
              </button>
            ))}
          </nav>
          <div className="flex-1 min-w-0 overflow-y-auto p-4 space-y-4">
            {!section ? (
              <p className="text-sm text-gray-700">هنوز راهنمایی ثبت نشده است.</p>
            ) : (
              <>
                <h4 className="text-base font-bold text-teal-900">{section.title}</h4>
                {section.summary && <p className="text-sm text-gray-800 leading-6">{section.summary}</p>}
                {(section.groups || []).map((g) => (
                  <div key={g.title} className="space-y-2">
                    <div className="text-sm font-bold text-teal-900 border-b border-teal-700/30 pb-1">{g.title}</div>
                    <div className="space-y-2">
                      {(g.items || []).map((it) => (
                        <div key={it.title} className="flex items-start gap-3 bg-white/70 rounded px-3 py-2">
                          <div className="flex flex-wrap gap-1 shrink-0 max-w-[170px] justify-end">
                            {(it.keys || []).map((k) => (
                              <kbd key={k} className="inline-block rounded border border-teal-800/40 bg-white px-2 py-0.5 text-[12px] font-bold text-teal-900 shadow-sm whitespace-nowrap" dir="ltr">{k}</kbd>
                            ))}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-bold">{it.title}</div>
                            {it.desc && <div className="text-[13px] text-gray-800 leading-6">{it.desc}</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {(section.images || []).length > 0 && (
                  <div className="space-y-3">
                    <div className="text-sm font-bold text-teal-900 border-b border-teal-700/30 pb-1">تصاویر</div>
                    {section.images.map((img) => (
                      <figure key={img.src} className="bg-white/70 rounded p-2">
                        <img src={img.src} alt={img.caption || ""} className="w-full rounded border border-teal-800/20" loading="lazy" />
                        {img.caption && <figcaption className="text-[12px] text-gray-700 mt-1 leading-6">{img.caption}</figcaption>}
                      </figure>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
