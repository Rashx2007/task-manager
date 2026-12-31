'use client';
import { useState, useEffect, useMemo, useRef } from 'react';
import { layoutToolbarFlow, TOOLBAR_LABEL_WIDTH } from '@/lib/toolbar-layout.mjs';

// Compact flow toolbar: each cluster starts with a fixed-width, left-aligned
// label chip, followed by narrow buttons sized to their text (one-word labels
// share one uniform width). The pure layout helper guarantees at most two
// rows at any width and always restarts a wrapped row under the cluster's
// first button. Cluster order: عملیات کار، جستجو و نمایش، داده‌ها و سیستم، گروه.
export default function Toolbar({
  onNewTask, onQuickCreate, onEdit, onDelete, onComplete, onSearch, onComprehensiveSearch,
  onRefresh, onReport, onBackup, onAssets, onPersons, onSettings, onHelp,
  onReschedule, onMoveFixed, onUpdateFolders, onCorrectPrio, onPriorityIncrease, onShowUnfinished, onMaintenance, onMaintenanceChecklists, onMaintenancePrograms, disableNew = false,
  onGroup, onGroupCancel, onAddToGroup, onLeaveGroup, onDissolveGroup, onReactivateGroup, groupMode = false, groupCount = 0,
}) {
  const [prioOpen, setPrioOpen] = useState(false);
  const [updOpen, setUpdOpen] = useState(false);
  const [maintOpen, setMaintOpen] = useState(false);
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth || 0);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const btn = 'w-full text-white font-bold rounded-md shadow-sm hover:shadow flex items-center justify-center gap-1 text-[12.5px] px-2 py-1.5 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap overflow-hidden';
  const item = 'w-full text-right px-3 py-2 hover:bg-teal-100 text-sm font-bold';
  const head = 'px-3 py-1 text-xs font-bold bg-gray-100 text-gray-500';
  const menu = 'absolute right-0 top-full z-50 mt-1 bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden max-w-[92vw]';

  const Btn = ({ icon, label, action, color, disabled = false }) => (
    <button type="button" onClick={action} disabled={disabled} className={`${btn} ${color}`}>
      <span aria-hidden="true">{icon}</span><span className="truncate">{label}</span>
    </button>
  );

  const groupCells = [
    { id: 'groupMain', label: groupMode ? `ثبت گروه (${groupCount})` : 'گروه‌کردن', node: <Btn icon="🧩" label={groupMode ? `ثبت گروه (${groupCount})` : 'گروه‌کردن'} action={onGroup} color="bg-cyan-700 hover:bg-cyan-800" /> },
    ...(groupMode ? [
      { id: 'groupAdd', label: 'افزودن به گروه', node: <Btn icon="➕" label="افزودن به گروه" action={onAddToGroup} color="bg-emerald-600 hover:bg-emerald-700" /> },
      { id: 'groupLeave', label: 'خروج از گروه', node: <Btn icon="➖" label="خروج از گروه" action={onLeaveGroup} color="bg-red-600 hover:bg-red-700" /> },
      { id: 'groupDissolve', label: 'انحلال گروه', node: <Btn icon="⛔" label="انحلال گروه" action={onDissolveGroup} color="bg-rose-700 hover:bg-rose-800" /> },
      { id: 'groupReactivate', label: 'فعال‌سازی دوباره گروه', node: <Btn icon="♻️" label="فعال‌سازی دوباره گروه" action={onReactivateGroup} color="bg-teal-600 hover:bg-teal-700" /> },
      { id: 'groupCancel', label: 'لغو گروه‌بندی', node: <Btn icon="✖️" label="لغو گروه‌بندی" action={onGroupCancel} color="bg-gray-500 hover:bg-gray-600" /> },
    ] : []),
  ];

  const clusters = [
    {
      id: 'ops', label: 'عملیات کار',
      cells: [
        { id: 'new', label: 'جدید', node: <Btn icon="➕" label="جدید" action={onNewTask} color="bg-teal-600 hover:bg-teal-700" disabled={disableNew} /> },
        { id: 'quick', label: 'جدید (جدولی)', node: <Btn icon="📋" label="جدید (جدولی)" action={onQuickCreate} color="bg-amber-600 hover:bg-amber-700" /> },
        { id: 'edit', label: 'ویرایش', node: <Btn icon="✏️" label="ویرایش" action={onEdit} color="bg-blue-600 hover:bg-blue-700" /> },
        { id: 'delete', label: 'حذف', node: <Btn icon="🗑️" label="حذف" action={onDelete} color="bg-red-600 hover:bg-red-700" /> },
        { id: 'complete', label: 'اتمام کار', node: <Btn icon="✅" label="اتمام کار" action={onComplete} color="bg-green-600 hover:bg-green-700" /> },
      ],
    },
    {
      id: 'search', label: 'جستجو و نمایش',
      cells: [
        { id: 'search', label: 'جستجو', node: <Btn icon="🔍" label="جستجو" action={onSearch} color="bg-indigo-600 hover:bg-indigo-700" /> },
        { id: 'compSearch', label: 'جستجو جامع', node: <Btn icon="🔎" label="جستجو جامع" action={onComprehensiveSearch} color="bg-violet-600 hover:bg-violet-700" /> },
        {
          id: 'updDrop', label: 'بروزرسانی',
          node: (
            <div className="relative w-full">
              <button type="button" onClick={() => { setUpdOpen((o) => !o); setPrioOpen(false); setMaintOpen(false); }}
                className={`${btn} bg-orange-600 hover:bg-orange-700`}>🔄 بروزرسانی ▾</button>
              {updOpen && (
                <div className={`${menu} w-72`}>
                  <div className={head}>مرتب‌سازی</div>
                  <button className={item} onClick={() => { setUpdOpen(false); onReschedule && onReschedule(); }}>بازچینی کارهای غیر زمان ثابت</button>
                  <button className={item} onClick={() => { setUpdOpen(false); onMoveFixed && onMoveFixed(); }}>جلو بردن کارهای زمان ثابت</button>
                  <div className={head}>بروزرسانی</div>
                  <button className={item} onClick={() => { setUpdOpen(false); onRefresh && onRefresh(); }}>بارگذاری مجدد صفحه</button>
                  <button className={item} onClick={() => { setUpdOpen(false); onShowUnfinished && onShowUnfinished(); }}>همهٔ کارهای ناتمام (بر اساس زمان شروع)</button>
                  <button className={item} onClick={() => { setUpdOpen(false); onUpdateFolders && onUpdateFolders(); }}>بروزرسانی پوشهٔ پیش‌فرض دستگاه‌ها</button>
                </div>
              )}
            </div>
          ),
        },
        {
          id: 'prioDrop', label: 'الویت',
          node: (
            <div className="relative w-full">
              <button type="button" onClick={() => { setPrioOpen((o) => !o); setUpdOpen(false); setMaintOpen(false); }}
                className={`${btn} bg-fuchsia-700 hover:bg-fuchsia-800`}>🎯 الویت ▾</button>
              {prioOpen && (
                <div className={`${menu} w-52`}>
                  <button className={item} onClick={() => { setPrioOpen(false); onPriorityIncrease && onPriorityIncrease(); }}>ویرایش الویت</button>
                  <button className={item} onClick={() => { setPrioOpen(false); onCorrectPrio && onCorrectPrio(); }}>اصلاح عبارت</button>
                </div>
              )}
            </div>
          ),
        },
      ],
    },
    {
      id: 'data', label: 'داده‌ها و سیستم',
      cells: [
        { id: 'assets', label: 'دستگاه‌ها', node: <Btn icon="🔧" label="دستگاه‌ها" action={onAssets} color="bg-teal-700 hover:bg-teal-800" /> },
        { id: 'persons', label: 'اشخاص', node: <Btn icon="📇" label="اشخاص" action={onPersons} color="bg-lime-700 hover:bg-lime-800" /> },
        {
          id: 'maintDrop', label: 'نگهداشت پیشگیرانه',
          node: (
            <div className="relative w-full">
              <button type="button" onClick={() => { setMaintOpen((o) => !o); setPrioOpen(false); setUpdOpen(false); }}
                className={`${btn} bg-indigo-700 hover:bg-indigo-800`}>🛠️ نگهداشت پیشگیرانه ▾</button>
              {maintOpen && (
                <div className={`${menu} w-64`}>
                  <button className={item} onClick={() => { setMaintOpen(false); (onMaintenanceChecklists || onMaintenance) && (onMaintenanceChecklists || onMaintenance)(); }}>چک‌لیست‌ها</button>
                  <button className={item} onClick={() => { setMaintOpen(false); (onMaintenancePrograms || onMaintenance) && (onMaintenancePrograms || onMaintenance)(); }}>برنامه نگهداشت دستگاه‌ها</button>
                </div>
              )}
            </div>
          ),
        },
        { id: 'report', label: 'گزارش', node: <Btn icon="📊" label="گزارش" action={onReport} color="bg-pink-700 hover:bg-pink-800" /> },
        { id: 'backup', label: 'پشتیبان', node: <Btn icon="💾" label="پشتیبان" action={onBackup} color="bg-slate-600 hover:bg-slate-700" /> },
        { id: 'settings', label: 'تنظیمات', node: <Btn icon="⚙️" label="تنظیمات" action={onSettings} color="bg-gray-600 hover:bg-gray-700" /> },
      ],
    },
    { id: 'group', label: 'گروه', cells: groupCells },
  ];

  const layout = useMemo(
    () => layoutToolbarFlow(
      clusters.map((c) => ({ id: c.id, label: c.label, ids: c.cells.map((x) => x.id), labels: c.cells.map((x) => x.label) })),
      width || 1200,
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [width, groupMode, groupCount],
  );

  return (
    <div className="bg-[#D8C9B4] shadow-md p-2">
      <div className="bg-[#F7C4A5] rounded-t px-4 py-2 mb-2 flex items-center justify-between gap-2">
        <h1 className="text-lg sm:text-xl font-bold text-[#1D1A31]">سیستم مدیریت کارها (امور)</h1>
        <button
          type="button"
          onClick={onHelp}
          title="راهنمای نرم‌افزار (F1)"
          className="text-white font-bold rounded-md shadow-sm hover:shadow flex items-center justify-center gap-1 text-[12.5px] px-3 py-1.5 bg-teal-700 hover:bg-teal-800 whitespace-nowrap"
        >
          <span aria-hidden="true">📖</span><span>راهنما</span>
        </button>
      </div>
      <div ref={wrapRef} className="bg-white/40 border border-black/10 rounded-lg px-2 py-1.5 space-y-1">
        {(() => {
          const renderCluster = (cluster, ci) => {
            const lc = layout.clusters[ci];
            if (!lc) return null;
            const byId = new Map(cluster.cells.map((c) => [c.id, c]));
            return (
              <div key={cluster.id} className="border border-black/10 rounded-md px-1.5 py-1 bg-white/30">
                {lc.rows.map((ids, rowIdx) => (
                  <div key={rowIdx} className={`flex flex-wrap items-center gap-1.5 ${rowIdx > 0 ? 'mt-2' : ''}`}>
                    {lc.showLabel && (
                      rowIdx === 0
                        ? <span style={{ width: TOOLBAR_LABEL_WIDTH }} className="shrink-0 text-center text-[11px] font-bold text-[#6b5636] whitespace-nowrap">{cluster.label}</span>
                        : <span style={{ width: TOOLBAR_LABEL_WIDTH }} className="shrink-0" aria-hidden="true" />
                    )}
                    {ids.map((id) => (
                      <div key={id} style={{ width: lc.widths[id] }} className="shrink-0">
                        {byId.get(id)?.node}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            );
          };
          if (!layout.wide) return clusters.map((cluster, ci) => renderCluster(cluster, ci));
          // حالت عریض: دقیقاً دو نوار؛ دسته‌های هر نوار کنار هم می‌نشینند.
          return [0, 1].map((band) => (
            <div key={band} className="flex flex-wrap items-start gap-x-2 gap-y-1">
              {clusters.map((cluster, ci) => (layout.clusters[ci]?.band === band ? renderCluster(cluster, ci) : null))}
            </div>
          ));
        })()}
      </div>
    </div>
  );
}
