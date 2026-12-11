'use client';
import { useState } from 'react';

export default function Toolbar({
  onNewTask, onQuickCreate, onEdit, onDelete, onComplete, onSearch, onComprehensiveSearch,
  onRefresh, onReport, onBackup, onAssets, onPersons, onSettings,
  onReschedule, onMoveFixed, onUpdateFolders, onCorrectPrio, onPriorityIncrease, onShowUnfinished, onMaintenance, onMaintenanceChecklists, onMaintenancePrograms, disableNew = false,
  onGroup, onGroupCancel, onAddToGroup, onLeaveGroup, onDissolveGroup, onReactivateGroup, groupMode = false, groupCount = 0,
}) {
  const [prioOpen, setPrioOpen] = useState(false);
  const [updOpen, setUpdOpen] = useState(false);
  const [maintOpen, setMaintOpen] = useState(false);
  const buttons = [
    { label: 'جدید', icon: '➕', action: onNewTask, color: 'bg-teal-500 hover:bg-teal-600', disabled: disableNew },
    { label: 'جدید (جدولی)', icon: '📋', action: onQuickCreate, color: 'bg-amber-500 hover:bg-amber-600' },
    { label: 'ویرایش', icon: '✏️', action: onEdit, color: 'bg-blue-500 hover:bg-blue-600' },
    { label: 'حذف', icon: '🗑️', action: onDelete, color: 'bg-red-500 hover:bg-red-600' },
    { label: groupMode ? `ثبت گروه (${groupCount})` : 'گروه‌کردن', icon: '🧩', action: onGroup, color: 'bg-cyan-600 hover:bg-cyan-700' },
    ...(groupMode ? [{ label: 'افزودن به گروه', icon: '➕', action: onAddToGroup, color: 'bg-emerald-600 hover:bg-emerald-700' }, { label: 'خروج از گروه', icon: '➖', action: onLeaveGroup, color: 'bg-red-600 hover:bg-red-700' }, { label: 'انحلال گروه', icon: '⛔', action: onDissolveGroup, color: 'bg-rose-700 hover:bg-rose-800' }, { label: 'فعال‌سازی دوباره گروه', icon: '♻️', action: onReactivateGroup, color: 'bg-teal-600 hover:bg-teal-700' }, { label: 'لغو گروه‌بندی', icon: '✖️', action: onGroupCancel, color: 'bg-gray-500 hover:bg-gray-600' }] : []),
    { label: 'اتمام کار', icon: '✅', action: onComplete, color: 'bg-green-500 hover:bg-green-600' },
    { label: 'جستجو', icon: '🔍', action: onSearch, color: 'bg-purple-500 hover:bg-purple-600' },
    { label: 'جستجو جامع', icon: '🔎', action: onComprehensiveSearch, color: 'bg-indigo-500 hover:bg-indigo-600' },
    { label: 'گزارش', icon: '📊', action: onReport, color: 'bg-pink-500 hover:bg-pink-600' },
    { label: 'پشتیبان', icon: '💾', action: onBackup, color: 'bg-slate-500 hover:bg-slate-600' },
    { label: 'دستگاه‌ها', icon: '🛠️', action: onAssets, color: 'bg-teal-600 hover:bg-teal-700' },
    { label: 'اشخاص', icon: '📇', action: onPersons, color: 'bg-lime-600 hover:bg-lime-700' },
    { label: 'تنظیمات', icon: '⚙️', action: onSettings, color: 'bg-gray-600 hover:bg-gray-700' },
  ];
  const item = 'w-full text-right px-3 py-2 hover:bg-teal-100 text-sm font-bold';
  const head = 'px-3 py-1 text-xs font-bold bg-gray-100 text-gray-500';
  return (
    <div className="bg-[#D8C9B4] shadow-md p-2">
      <div className="bg-[#F7C4A5] rounded-t px-4 py-2 mb-2">
        <h1 className="text-xl font-bold text-[#1D1A31]">سیستم مدیریت کارها (امور)</h1>
      </div>
      <div className="flex flex-wrap gap-2 px-2">
        {buttons.map((b) => (
          <button key={b.label} onClick={b.action} disabled={b.disabled}
            className={`${b.color} text-white font-bold py-2 px-4 rounded-lg shadow-md hover:shadow-lg flex items-center gap-2 text-sm disabled:opacity-40 disabled:cursor-not-allowed`}>
            <span>{b.icon}</span> <span>{b.label}</span>
          </button>
        ))}
        <div className="relative">
          <button onClick={() => { setMaintOpen((o) => !o); setPrioOpen(false); setUpdOpen(false); }}
            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2 px-4 rounded-lg shadow-md text-sm">🛠️ نگهداشت پیشگیرانه ▾</button>
          {maintOpen && (
            <div className="absolute z-50 mt-1 w-64 bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden">
              <button className={item} onClick={() => { setMaintOpen(false); (onMaintenanceChecklists || onMaintenance) && (onMaintenanceChecklists || onMaintenance)(); }}>چک‌لیست‌ها</button>
              <button className={item} onClick={() => { setMaintOpen(false); (onMaintenancePrograms || onMaintenance) && (onMaintenancePrograms || onMaintenance)(); }}>برنامه نگهداشت دستگاه‌ها</button>
            </div>
          )}
        </div>
        <div className="relative">
          <button onClick={() => { setPrioOpen((o) => !o); setUpdOpen(false); setMaintOpen(false); }}
            className="bg-fuchsia-600 hover:bg-fuchsia-700 text-white font-bold py-2 px-4 rounded-lg shadow-md text-sm">🎯 الویت ▾</button>
          {prioOpen && (
            <div className="absolute z-50 mt-1 w-48 bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden">
              <button className={item} onClick={() => { setPrioOpen(false); onPriorityIncrease && onPriorityIncrease(); }}>ویرایش الویت</button>
              <button className={item} onClick={() => { setPrioOpen(false); onCorrectPrio && onCorrectPrio(); }}>اصلاح عبارت</button>
            </div>
          )}
        </div>
        <div className="relative">
          <button onClick={() => { setUpdOpen((o) => !o); setPrioOpen(false); setMaintOpen(false); }}
            className="bg-orange-500 hover:bg-orange-600 text-white font-bold py-2 px-4 rounded-lg shadow-md text-sm">🔄 بروزرسانی ▾</button>
          {updOpen && (
            <div className="absolute z-50 mt-1 w-80 bg-white rounded-lg shadow-xl border border-gray-200 overflow-hidden">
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
      </div>
    </div>
  );
}