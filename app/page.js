//app/page.js
"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import Toolbar from "@/components/Toolbar";
import StatusBar from "@/components/StatusBar";
import TaskTable from "@/components/TaskTable";
import SearchPanel from "@/components/SearchPanel";
import TaskForm from "@/components/TaskForm";
import DraftAssetMatches from "@/components/DraftAssetMatches";
import TaskInspector from "@/components/TaskInspector";
import ComprehensiveSearch from "@/components/ComprehensiveSearch";
import ReportsModal from "@/components/ReportsModal";
import BackupModal from "@/components/BackupModal";
import AssetsModal from "@/components/AssetsModal";
import QuickQueryBar from "@/components/QuickQueryBar";
import PersonsModal from "@/components/PersonsModal";
import SettingsModal from "@/components/SettingsModal";
import HelpModal from "@/components/HelpModal";
import FolderModal from "@/components/FolderModal";
import RescheduleStartModal from "@/components/RescheduleStartModal";
import GroupCreateModal from "@/components/GroupCreateModal";
import AddToGroupModal from "@/components/AddToGroupModal";
import LeaveGroupModal from "@/components/LeaveGroupModal";
import ReactivateGroupModal from "@/components/ReactivateGroupModal";
import MaintenanceModal from "@/components/MaintenanceModal";
import { openChecklistPrint } from "@/lib/checklist-print";
import GroupInfoModal from "@/components/GroupInfoModal";
import { placeRules, normalizeFa, normalizeDigits } from "@/lib/assetRules";
import { showToast, showConfirm, showPersistentToast } from "@/lib/toast";

// کل نتایج جستجو باید پیش از slice مرتب شوند، نه فقط ردیف‌های هر صفحه.
const sortSearchRows = (rows) => [...(rows || [])].sort(
  (a, b) => Number(normalizeDigits(b.TaskID)) - Number(normalizeDigits(a.TaskID)),
);

// ناتمام‌ها: زمان شروع برنامه‌ای از کم به زیاد؛ بدون زمان در انتها
const startKey = (r) => (r.DueDateTime ? new Date(r.DueDateTime).getTime() : Infinity);
const sortByStart = (rows) => [...(rows || [])].sort((a, b) => {
  const x = startKey(a), y = startKey(b);
  return x === y ? Number(normalizeDigits(a.TaskID)) - Number(normalizeDigits(b.TaskID)) : x < y ? -1 : 1;
});

const PAGE_SIZE = 10;

// ✅ گروه‌های دستگاه برای کلیدهای میان‌بر: «چ» چیلرها، «د» یا «n» دیگ‌های بخار
const ASSET_GROUPS = {
  chiller: { label: "چیلر", asset: "چیلر" },
  boiler: { label: "دیگ بخار", asset: "دیگ بخار" },
  fancoil: { label: "فن‌کویل", asset: "فن‌کویل", menu: "Location" },
};
const ASSET_GROUP_KEYS = { "چ": "chiller", "]": "chiller", "ب": "boiler", b: "boiler", "ف": "fancoil", t: "fancoil" };

// هر گروه فقط یک ردیف؛ تمام کارهای گروه در همان ردیف (همان قانون ستون در TaskTable).
const dedupeGroupedRows = (rows, groupLabels) => {
  const seen = new Set();
  const out = [];
  for (const t of rows || []) {
    const g = groupLabels && groupLabels[String(t.TaskID)];
    if (g && g.GroupID != null) {
      if (seen.has(g.GroupID)) continue;
      seen.add(g.GroupID);
    }
    out.push(t);
  }
  return out;
};

function FullHeight({ children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const apply = () => {
      if (!el) return;
      const H = el.clientHeight || 0;
      const row = Math.max(40, H / 10.5);
      el.style.setProperty("--row-h", row + "px");
      el.style.setProperty("--head-h", row * 0.5 + "px");
    };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", apply);
    return () => {
      mo.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, []);
  return (
    <div ref={ref} className="table-host">
      {children}
    </div>
  );
}

export default function Home() {
  const [tasks, setTasks] = useState([]);
  // لیست کامل (همهٔ ردیف‌های فیلترشده) که بعداً با تخلیهٔ گروه و صفحه‌بندی پردازش می‌شود.
  const [fullRows, setFullRows] = useState([]);
  const completionPendingRef = useRef(false);
  const [totalFiltered, setTotalFiltered] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [tasksLoading, setTasksLoading] = useState(true);
  const [searchReads, setSearchReads] = useState({ simple: false, comprehensive: false });
  const searchLoading = searchReads.simple || searchReads.comprehensive;
  const setSimpleSearchLoading = useCallback((value) => setSearchReads((previous) => ({ ...previous, simple: value })), []);
  const setComprehensiveSearchLoading = useCallback((value) => setSearchReads((previous) => ({ ...previous, comprehensive: value })), []);
  const [selectedTask, setSelectedTask] = useState(null);
  const [showSearch, setShowSearch] = useState(false);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [editTask, setEditTask] = useState(null);
  const [newTaskAssetId, setNewTaskAssetId] = useState(null);
  const [showComprehensive, setShowComprehensive] = useState(false);
  const [showReports, setShowReports] = useState(false);
  const [showBackup, setShowBackup] = useState(false);
  const [showAssets, setShowAssets] = useState(false);
  const [showPersons, setShowPersons] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [folderTask, setFolderTask] = useState(null);
  const [showRescheduleStart, setShowRescheduleStart] = useState(false);
  const reschedulePendingRef = useRef(false);
  const [groupMode, setGroupMode] = useState(false);
  const [groupIds, setGroupIds] = useState([]);
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [showAddToGroupModal, setShowAddToGroupModal] = useState(false);
  const [showLeaveGroupModal, setShowLeaveGroupModal] = useState(false);
  const [showDissolveGroupModal, setShowDissolveGroupModal] = useState(false);
  const [showReactivateGroupModal, setShowReactivateGroupModal] = useState(false);
  const [maintenanceView, setMaintenanceView] = useState(null); // null | 'checklists' | 'programs'
  const [groupInfoTaskId, setGroupInfoTaskId] = useState(null);
  const toggleGroupId = (id) => setGroupIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const cancelGroup = () => { setGroupMode(false); setGroupIds([]); setShowGroupModal(false); };
  const [groupLabels, setGroupLabels] = useState({});
  const [assetFinderFocus, setAssetFinderFocus] = useState(false);
  const [quickQuery, setQuickQuery] = useState(null);
  useEffect(() => {
    const ids = fullRows.map((t) => Number(t.TaskID)).filter(Boolean);
    if (!ids.length) { setGroupLabels({}); return; }
    let alive = true;
    // سرویس برچسب گروه حداکثر ۲۰۰ شناسه در هر درخواست می‌پذیرد؛ فهرست‌های بلند (مثل «همهٔ کارهای ناتمام»)
    // باید تکه‌تکه پرسیده شوند وگرنه برچسب گروه‌ها خالی برمی‌گردد و کارهای یک گروه در ردیف‌های جدا دیده می‌شوند.
    const chunks = [];
    for (let k = 0; k < ids.length; k += 200) chunks.push(ids.slice(k, k + 200));
    Promise.all(chunks.map((taskIds) => fetch("/api/task-groups/labels", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskIds }), cache: "no-store",
    }).then((r) => r.json()).catch(() => null)))
      .then((parts) => {
        if (!alive) return;
        const merged = {};
        for (const d of parts) if (d?.success && d.data) Object.assign(merged, d.data);
        setGroupLabels(merged);
      })
      .catch(() => { if (alive) setGroupLabels({}); });
    return () => { alive = false; };
  }, [fullRows]);
  const handleGroup = () => {
    if (!groupMode) { setGroupMode(true); showToast("کارهای موردنظر را تیک بزنید و دوباره روی «ثبت گروه» بزنید.", "info"); return; }
    if (groupIds.length < 2) { showToast("حداقل دو کار انتخاب کنید.", "warn"); return; }
    setShowGroupModal(true);
  };
  const handleAddToGroup = () => {
    if (groupIds.length < 1) { showToast("دست‌کم یک کار انتخاب کنید.", "warn"); return; }
    setShowAddToGroupModal(true);
  };
  const handleLeaveGroup = () => {
    if (groupIds.length < 1) { showToast("دست‌کم یک کار انتخاب کنید.", "warn"); return; }
    const gid = groupLabels[String(groupIds[0])]?.GroupID;
    if (!gid || groupIds.some((id) => groupLabels[String(id)]?.GroupID !== gid)) {
      showToast("همهٔ کارهای انتخاب‌شده باید عضو جاری یک گروه باشند.", "warn"); return;
    }
    setShowLeaveGroupModal(true);
  };
  const handleDissolveGroup = () => {
    if (groupIds.length < 1) { showToast("دست‌کم یک عضو گروه انتخاب کنید.", "warn"); return; }
    const gid = groupLabels[String(groupIds[0])]?.GroupID;
    if (!gid || groupIds.some((id) => groupLabels[String(id)]?.GroupID !== gid)) {
      showToast("همهٔ کارهای انتخاب‌شده باید عضو جاری یک گروه باشند.", "warn"); return;
    }
    setShowDissolveGroupModal(true);
  };
  const handleReactivateGroup = () => setShowReactivateGroupModal(true);
  // ✅ آیا جدول فعلاً نتیجهٔ جستجو را نشان می‌دهد؟
  const [isSearchView, setIsSearchView] = useState(false);

  // The ref and revision protect the draft from late device-check responses.
  const [draft, setDraft] = useState(null);
  const draftRef = useRef(null);
  const draftVersionRef = useRef(0);
  const draftCheckPendingRef = useRef(false);
  const draftDecisionRef = useRef(false);
  const draftDeviceFormVersionRef = useRef(null);
  const finishingDraftRef = useRef(false);
  const [draftMatches, setDraftMatches] = useState(null);
  const [assetPreset, setAssetPreset] = useState(null);
  const updateDraft = (value) => {
    draftRef.current = value;
    draftVersionRef.current += 1;
    setDraft(value);
  };
  useEffect(() => {
    try {
      const raw = localStorage.getItem("task_draft");
      if (raw) updateDraft(JSON.parse(raw));
    } catch {}
  }, []);

  const startDraft = () => { if (!draftRef.current) updateDraft({}); };
  const applyPlace = (d) => {
    if (!d || !d.Building) return d;
    const r = placeRules(d.Building, d.Block, d.Floor, d.Entrance);
    if (!r.central) return { ...d, Block: "-", Entrance: "-", Floor: d.Floor };
    return d;
  };
  const assetFields = ["AssetName", "AssetNumber", "Building", "Block", "Floor", "Entrance", "Location", "MechSystem"];
  const changeDraft = (key, value) => {
    const previous = draftRef.current;
    if (!previous) return;
    const changed = String(previous[key] ?? "") !== String(value ?? "");
    const next = applyPlace({ ...previous, [key]: value });
    if (changed && assetFields.includes(key)) next.AssetID = null;
    updateDraft(next);
    setDraftMatches(null);
  };
  const assignDraft = changeDraft;
  const saveDraftLocal = (value) => {
    try { localStorage.setItem("task_draft", JSON.stringify(value)); return true; }
    catch { showToast("ذخیرهٔ موقت پیش‌نویس انجام نشد. فضای ذخیره‌سازی مرورگر را بررسی کنید.", "error"); return false; }
  };
  const present = (value) => String(value ?? "").trim() !== "";
  const hasAssetDetails = (d) => assetFields.some((key) => present(d[key]) && !(["Block", "Entrance"].includes(key) && String(d[key]).trim() === "-"));
  const makeAssetPreset = (d) => ({
    AssetName: d.AssetName || "", AssetNumber: d.AssetNumber ?? "", Building: d.Building || "",
    Block: d.Block || "-", Floor: d.Floor != null ? String(d.Floor) : "", Entrance: d.Entrance || "",
    Location: d.Location || "", MechSystem: d.MechSystem || "",
  });
  const openDraftForm = (d) => {
    finishingDraftRef.current = true;
    setEditTask({ ...d, TaskID: undefined });
    setShowTaskForm(true);
  };
  const acceptDraftAsset = (item, version, mode) => {
    if (version !== draftVersionRef.current || !draftRef.current) {
      showToast("پیش‌نویس تغییر کرده است؛ دستگاه را دوباره بررسی کنید.", "warn"); return;
    }
    if (!item || !present(item.AssetID)) {
      showToast("کد دستگاه دریافت نشد؛ دوباره بررسی کنید.", "error"); return;
    }
    const next = { ...draftRef.current, AssetID: item.AssetID };
    if (!saveDraftLocal(next)) return;
    updateDraft(next);
    setDraftMatches(null);
    if (mode === "finish") openDraftForm(next);
    else showToast("پیش‌نویس و دستگاه انتخاب‌شده به‌صورت موقت ذخیره شدند.", "success");
  };
  const handleDraftDeviceMissing = (d, version) => {
    if (draftDecisionRef.current) return;
    draftDecisionRef.current = true;
    const spec = `${d.AssetName || ""} (شماره: ${d.AssetNumber ?? "-"})\nساختمان: ${d.Building || ""}، طبقه: ${d.Floor ?? "-"}، قسمت: ${d.Location || "-"}`;
    showConfirm(`دستگاهی با این مشخصات پیدا نشد:\n\n${spec}\n\nآیا می‌خواهید دستگاه جدید ثبت کنید؟`, {
      type: "warn", confirmText: "ثبت دستگاه", cancelText: "انصراف",
      onConfirm: () => {
        draftDecisionRef.current = false;
        if (version !== draftVersionRef.current || !draftRef.current) {
          showToast("پیش‌نویس تغییر کرده است؛ دوباره بررسی کنید.", "warn"); return;
        }
        draftDeviceFormVersionRef.current = version;
        setAssetPreset(makeAssetPreset(d));
        setShowAssets(true);
      },
      onCancel: () => { draftDecisionRef.current = false; },
    });
  };
  const handleAssetSavedFromDraft = (newId, form) => {
    if (draftDeviceFormVersionRef.current !== draftVersionRef.current || !draftRef.current) {
      showToast("دستگاه ثبت شد، اما پیش‌نویس تغییر کرده است؛ دستگاه را دوباره انتخاب کنید.", "warn"); return;
    }
    if (!present(newId)) {
      showToast("دستگاه ثبت شد، اما کد آن دریافت نشد؛ پیش‌نویس را دوباره بررسی کنید.", "warn"); return;
    }
    const next = { ...draftRef.current, ...Object.fromEntries(assetFields.map((key) => [key, form[key] ?? ""])), AssetID: newId };
    updateDraft(next);
    if (saveDraftLocal(next)) showToast("دستگاه ثبت شد و به پیش‌نویس اضافه شد؛ برای ادامه «تکمیل» را بزنید.", "success");
  };
  const resolveDraft = async (mode) => {
    if (draftCheckPendingRef.current) { showToast("بررسی دستگاه در حال انجام است.", "info"); return; }
    if (draftDecisionRef.current || draftMatches) return;
    const current = draftRef.current;
    if (!current) return;
    const d = applyPlace(current);
    if (!saveDraftLocal(d)) return;
    if (!hasAssetDetails(d)) {
      if (mode === "finish") openDraftForm(d);
      else showToast("پیش‌نویس به‌صورت موقت ذخیره شد.", "success");
      return;
    }
    if (!present(d.AssetName) || !present(d.Building)) {
      showToast(mode === "save" ? "پیش‌نویس ذخیره شد؛ برای بررسی دستگاه، نام و ساختمان را کامل کنید." : "برای تکمیل، نام دستگاه و ساختمان را کامل کنید یا مشخصات دستگاه را پاک کنید.", "warn");
      return;
    }
    const version = draftVersionRef.current;
    draftCheckPendingRef.current = true;
    try {
      const res = await fetch("/api/asset-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
      const data = await res.json();
      if (version !== draftVersionRef.current || !draftRef.current) {
        if (draftRef.current) showToast("پیش‌نویس تغییر کرده است؛ دوباره دستگاه را بررسی کنید.", "warn");
        return;
      }
      if (!res.ok || data.success === false || typeof data.found !== "boolean" || !Array.isArray(data.matches)) throw new Error("asset check failed");
      if (!data.found && data.matches.length === 0) { handleDraftDeviceMissing(d, version); return; }
      if (!data.found || !data.matches.length || data.matches.some((item) => !present(item.AssetID))) throw new Error("invalid matches");
      const known = present(d.AssetID) ? data.matches.find((item) => String(item.AssetID) === String(d.AssetID)) : null;
      if (known || data.matches.length === 1) acceptDraftAsset(known || data.matches[0], version, mode);
      else setDraftMatches({ matches: data.matches, version, mode });
    } catch {
      if (version === draftVersionRef.current && draftRef.current) showToast("بررسی دستگاه انجام نشد؛ اتصال را بررسی کنید و دوباره تلاش کنید.", "error");
    } finally { draftCheckPendingRef.current = false; }
  };
  const saveDraft = () => resolveDraft("save");
  const finishDraft = () => resolveDraft("finish");
  const cancelDraft = () => {
    updateDraft(null);
    setDraftMatches(null);
    try { localStorage.removeItem("task_draft"); } catch {}
  };

  // ✅ صفحه‌بندی + فیلتر سمت سرور
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const pageInputRef = useRef(null);
  const [activeFilters, setActiveFilters] = useState({});
  const [reloadKey, setReloadKey] = useState(0);
  const loadTypeRef = useRef("daily");
  const searchRowsRef = useRef([]);
  const searchSourceRef = useRef(null);
  const searchNeedsRefreshRef = useRef(false);
  const observedReloadKeyRef = useRef(reloadKey);
  const loadRequestRef = useRef(0);
  // ✅ نوسازی خودکار بدون رفرش صفحه
  const [nextSwitch, setNextSwitch] = useState(null);
  const switchTimerRef = useRef(null);
  const activeFiltersRef = useRef(activeFilters);
  activeFiltersRef.current = activeFilters;
  const pageRef = useRef(page);
  pageRef.current = page;
  // ✅ تفسیر «زمان دیواری» سرور (ISO با برچسب UTC) به ساعت محلی مرورگر
  const wallDate = (s) => {
    const m = String(s || "").match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
  };
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));
  useEffect(() => {
    if (document.activeElement !== pageInputRef.current) setPageInput(String(page));
  }, [page, totalPages]);
  const commitPageInput = () => {
    const n = Number(normalizeDigits(pageInput).trim());
    if (!Number.isFinite(n) || n < 1) { setPageInput(String(page)); return; }
    const clamped = Math.min(Math.max(1, Math.round(n)), totalPages);
    if (clamped === page) { setPageInput(String(clamped)); return; }
    setPage(clamped);
    setPageInput(String(clamped));
  };

  const unfinishedView = isSearchView && searchSourceRef.current?.kind === "unfinished";
  const orderSearchRows = (rows) =>
    searchSourceRef.current?.kind === "unfinished" ? sortByStart(rows) : sortSearchRows(rows);

  const applyClientFilters = (rows, fObj) =>
    rows.filter((t) => {
      for (const [k, vals] of Object.entries(fObj)) {
        if (!Array.isArray(vals)) continue;
        if (vals.length === 0) return false;
        const v =
          k === "status"
            ? Number(t.Complited) === 1
              ? "اتمام"
              : "جاری"
            : String(t[k] ?? "");
        const numeric = ["TaskID", "AssetNumber", "Floor"].includes(k);
        if (numeric) {
          const raw = normalizeDigits(v).trim();
          if (raw === "" || !Number.isFinite(Number(raw)) || !vals.some((value) => {
            const candidate = normalizeDigits(value).trim();
            return candidate !== "" && Number.isFinite(Number(candidate)) && Number(candidate) === Number(raw);
          })) return false;
        } else if (["Priorities", "status"].includes(k)) {
          if (!vals.some((value) => String(value) === v)) return false;
        } else {
          const normalized = (value) => normalizeFa(value).replace(/\s+/g, "");
          if (!vals.some((value) => normalized(v).includes(normalized(value)))) return false;
        }
      }
      return true;
    });

  const loadTasks = useCallback(async (filtersObj, pageNum) => {
    const requestId = ++loadRequestRef.current;
    const type = loadTypeRef.current;
    setTasksLoading(true);
    setLoadError("");
    try {
      if (type === "search") {
        const source = searchSourceRef.current;
        if (searchNeedsRefreshRef.current && source?.kind === "simple") {
          const response = await fetch("/api/search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(source.payload),
          });
          const result = await response.json();
          if (requestId !== loadRequestRef.current || loadTypeRef.current !== "search" || searchSourceRef.current !== source) return;
          if (!response.ok || !result.success || !Array.isArray(result.data)) {
            setLoadError("بازخوانی نتایج جستجو انجام نشد؛ دوباره تلاش کنید.");
            return;
          }
          const updatedRows = orderSearchRows(result.data);
          searchRowsRef.current = updatedRows;
          searchNeedsRefreshRef.current = false;
          setSelectedTask((previous) => previous
            ? updatedRows.find((row) => normalizeDigits(row.TaskID).trim() === normalizeDigits(previous.TaskID).trim()) || null
            : null);
        }
        const filteredRows = orderSearchRows(applyClientFilters(
          searchRowsRef.current || [],
          filtersObj,
        ));
        setFullRows(filteredRows);
        setTasks(filteredRows);
        setTotalFiltered(filteredRows.length);
        return;
      }
      // ✅ POST با بدنهٔ JSON: جلوگیری از بزرگ‌شدن URL و خطای 431
      const res = await fetch(`/api/load-data`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          offset: 0,
          limit: 100000,
          filters: filtersObj || {},
        }),
      });
      if (requestId !== loadRequestRef.current) return;
      if (!res.ok) {
        const t = await res.text().catch(() => "");
        throw new Error(`سرور کد ${res.status} برگرداند: ${t.slice(0, 200)}`);
      }
      const d = await res.json();
      if (requestId !== loadRequestRef.current) return;
      if (d.success) {
        const allRows = d.data || [];
        setFullRows(allRows);
        setTasks(allRows);
        setTotalFiltered(allRows.length);

        setNextSwitch(d.nextSwitch ?? null);
      } else {
        setLoadError(d.error || "خطای نامشخص از سرور");
      }
    } catch (e) {
      if (requestId !== loadRequestRef.current) return;
      setLoadError("خطا در ارتباط با سرور: " + e.message);
    } finally {
      if (requestId === loadRequestRef.current) setTasksLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTasks({}, 1);
  }, [loadTasks]);
  // هشدار ابتدای هفته (شنبه): تعطیلات ثابت هفت روز آینده که هنوز در پایگاه داده ثبت نشده‌اند.
  useEffect(() => {
    const today = new Date();
    if (today.getDay() !== 6) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch('/api/maintenance?mode=holidays', { cache: 'no-store' });
        const d = await res.json().catch(() => null);
        if (!alive || !res.ok || !d?.success) return;
        const dbSet = new Set((d.data || []).filter((h) => h.IsActive).map((h) => String(h.HolidayDate).slice(0, 10)));
        const pad2 = (n) => String(n).padStart(2, '0');
        const FIXED = ['01/01', '01/02', '01/03', '01/04', '01/12', '01/13', '03/14', '03/15', '11/22', '12/29', '12/30'];
        const missing = [];
        for (let i = 0; i < 7; i++) {
          const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
          const key = `${day.getFullYear()}-${pad2(day.getMonth() + 1)}-${pad2(day.getDate())}`;
          let jalali = '';
          try {
            const parts = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { month: '2-digit', day: '2-digit' }).formatToParts(day);
            const get = (t) => parts.find((x) => x.type === t)?.value || '';
            jalali = `${get('month')}/${get('day')}`;
          } catch {}
          if (jalali && FIXED.includes(jalali) && !dbSet.has(key)) {
            const fa = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(day);
            missing.push(`${fa} (${key})`);
          }
        }
        if (missing.length) {
          showConfirm(`هشدار ابتدای هفته: تعطیلات ثابت زیر در تقویم پایگاه داده ثبت نشده‌اند و برای اعمال اثرشان در بازچینی باید ثبت شوند:\n${missing.join('\n')}\nبرای ثبت، منوی «نگهداشت پیشگیرانه» در نوار بالای صفحه و سپس گزینهٔ «تعطیلات تقویم» را باز کنید.`, {
            type: 'warn', confirmText: 'متوجه شدم', cancelText: 'بستن',
          });
        }
      } catch {}
    })();
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (observedReloadKeyRef.current !== reloadKey) {
      observedReloadKeyRef.current = reloadKey;
      if (loadTypeRef.current === "search" && searchSourceRef.current?.kind === "simple") searchNeedsRefreshRef.current = true;
    }
    loadTasks(activeFilters, page);
  }, [activeFilters, page, reloadKey, loadTasks]);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  // صفحه‌بندی روی فهرست بدون ردیف تکراری گروه‌ها: هر گروه یک ردیف و حداکثر ۱۰ ردیف در هر صفحه.
  useEffect(() => {
    const visible = dedupeGroupedRows(fullRows, groupLabels);
    setTotalFiltered(visible.length);
    setTasks(visible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE));
  }, [fullRows, groupLabels, page]);

  // ✅ تایمر یک‌باره: دقیقاً در لحظهٔ سررسید کار زمان‌ثابت (+۵ ثانیه بافر)، جدول خودکار بازخوانی می‌شود
  useEffect(() => {
    if (switchTimerRef.current) clearTimeout(switchTimerRef.current);
    if (!nextSwitch) return;
    const target = wallDate(nextSwitch);
    if (!target) return;
    const delay = target.getTime() - Date.now() + 5000;
    if (delay <= 0) {
      loadTasks(activeFiltersRef.current, pageRef.current);
      return;
    }
    switchTimerRef.current = setTimeout(() => {
      loadTasks(activeFiltersRef.current, pageRef.current);
    }, delay);
    return () => {
      if (switchTimerRef.current) clearTimeout(switchTimerRef.current);
    };
  }, [nextSwitch, loadTasks]);

  // ✅ تور امنیتی: نوسازی هر ۵ دقیقه + هنگام دیده‌شدن دوبارهٔ تب
  useEffect(() => {
    const iv = setInterval(() => {
      loadTasks(activeFiltersRef.current, pageRef.current);
    }, 5 * 60 * 1000);
    const onVis = () => {
      if (document.visibilityState === "visible")
        loadTasks(activeFiltersRef.current, pageRef.current);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [loadTasks]);

  // ✅ تغییر فیلتر = برگشت به صفحهٔ ۱ + کوئری جدید
  const [compSync, setCompSync] = useState(null);
  const handleFiltersChange = useCallback((filters) => {
    const serializable = {};
    for (const [k, v] of Object.entries(filters)) {
      if (v == null) continue;
      serializable[k] = Array.from(v);
    }
    setTasksLoading(true);
    setActiveFilters(serializable);
    setPage(1);
    // ✅ بازتاب هم‌زمان فیلترهای ستونی در فرم فیلترها و بخش «وضعیت و بازهٔ تاریخ»
    const one = (k) =>
      serializable[k] && serializable[k].length === 1 ? serializable[k][0] : "";
    const st = serializable.status;
    setCompSync({
      nonce: Date.now(),
      f: {
        building: one("Building"),
        location: one("Location"),
        assetName: one("AssetName"),
        assetNumber: one("AssetNumber"),
        subject: one("TaskTtl"),
        description: one("Descriptions"),
        block: one("Block"),
        floor: one("Floor"),
        entrance: one("Entrance"),
      },
      status: st
        ? st.includes("جاری") && !st.includes("اتمام")
          ? "current"
          : st.includes("اتمام") && !st.includes("جاری")
            ? "completed"
            : "all"
        : null,
    });
  }, []);

  // ✅ کلیدهای میان‌بر: «چ» چیلرها، «د»/«n» دیگ‌های بخار + دایره‌های شمارهٔ دستگاه زیر ستون «دستگاه/مجموعه»
  const [orbPanel, setOrbPanel] = useState(null);
  const [filterPreset, setFilterPreset] = useState(null);
  const orbCloseTimer = useRef(null);

  const closeOrbPanel = useCallback(() => {
    clearTimeout(orbCloseTimer.current);
    setOrbPanel((prev) => (prev ? { ...prev, closing: true } : prev));
    orbCloseTimer.current = setTimeout(() => {
      setOrbPanel((prev) => (prev && prev.closing ? null : prev));
    }, 240);
  }, []);

  const applyAssetGroupFilter = useCallback(async (group, number) => {
    const def = ASSET_GROUPS[group];
    if (!def) return;
    clearTimeout(orbCloseTimer.current);
    setFilterPreset({
      nonce: Date.now(),
      filters: { AssetName: [def.asset], ...(number != null ? { AssetNumber: [String(number)] } : {}) },
      ...(def.menu ? { menu: def.menu } : {}),
    });
    if (def.menu) {
      clearTimeout(orbCloseTimer.current);
      setOrbPanel(null);
      return;
    }
    setOrbPanel((prev) => ({
      group,
      label: def.label,
      numbers: number == null ? (prev?.group === group ? prev.numbers || [] : []) : prev?.numbers || [],
      active: number ?? null,
      closing: false,
    }));
    if (number != null) return;
    try {
      const res = await fetch("/api/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field: "AssetNumber", source: "asset", constraints: { AssetName: def.asset }, scope: "tasks" }),
        cache: "no-store",
      });
      const data = await res.json();
      const numbers = Array.from(
        new Set(
          (data?.values || [])
            .map((v) => Number(normalizeDigits(String(v)).trim()))
            .filter((n) => Number.isFinite(n) && n > 0),
        ),
      ).sort((a, b) => a - b);
      if (numbers.length) {
        setOrbPanel((prev) => (prev && prev.group === group ? { ...prev, numbers } : prev));
      }
    } catch {}
  }, []);

  useEffect(() => {
    let altDown = false;
    let altCombo = false;
    let altShift = false;
    const onDown = (e) => {
      if (e.key === "Alt") { altDown = true; altCombo = e.ctrlKey || e.metaKey; altShift = e.shiftKey; }
    };
    const onUp = (e) => {
      if (e.key !== "Alt" || !altDown) return;
      altDown = false;
      // Shift+Alt: لغو جستجو و بستن کادر
      if (altShift || e.shiftKey) { setQuickQuery(null); resetToNormalList(); return; }
      setQuickQuery({ mode: altCombo ? "taskCode" : "search" });
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => { window.removeEventListener("keydown", onDown); window.removeEventListener("keyup", onUp); };
  }, []);

  useEffect(() => {
    const isTyping = (el) =>
      !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
    const onKeyDown = (e) => {
      if (e.key === "F1") {
        e.preventDefault();
        setShowHelp(true);
        return;
      }
      if (e.key === "F5") {
        e.preventDefault();
        setQuickQuery(null);
        resetToNormalList();
        return;
      }
      if (e.key === "Escape") {
        if (quickQuery) { setQuickQuery(null); return; }
        if (orbPanel && !orbPanel.closing) closeOrbPanel();
        if (isSearchView) { resetToNormalList(); return; }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTyping(e.target)) return;
      const pressed = normalizeFa(e.key).toLowerCase();
      if (pressed === "د") {
        e.preventDefault();
        setAssetFinderFocus(true);
        setShowAssets(true);
        return;
      }
      if (pressed === "n") {
        e.preventDefault();
        setAssetFinderFocus(true);
        setShowAssets(true);
        return;
      }
      if (e.shiftKey && pressed !== "]") return;
      const group = ASSET_GROUP_KEYS[pressed];
      if (!group) return;
      e.preventDefault();
      applyAssetGroupFilter(group, null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyAssetGroupFilter, closeOrbPanel, orbPanel]);

  useEffect(() => {
    if (!orbPanel || orbPanel.closing) return;
    const onPointerDown = (e) => {
      if (e.target instanceof Element && e.target.closest(".device-orbs")) return;
      closeOrbPanel();
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [orbPanel, closeOrbPanel]);

  const handleComplete = (taskId) => {
    if (completionPendingRef.current) return;
    const text = normalizeDigits(taskId).trim();
    const id = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
      showToast("کد کار معتبر نیست.", "warn"); return;
    }
    completionPendingRef.current = true;
    let answered = false;
    showConfirm(`آیا کار ${id} اتمام یافته است؟`, {
      type: "warn", confirmText: "ثبت اتمام کار", cancelText: "انصراف",
      onCancel: () => {
        if (answered) return;
        answered = true; completionPendingRef.current = false;
      },
      onConfirm: async () => {
        if (answered) return;
        answered = true;
        try {
          const res = await fetch("/api/complete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ taskId: id }),
          });
          const d = await res.json();
          if (res.ok && d.success) {
            setReloadKey((key) => key + 1);
            showToast(d.alreadyCompleted ? `کار ${id} قبلاً اتمام یافته است.` : `اتمام کار ${id} ثبت شد.`, d.alreadyCompleted ? "info" : "success");
            const mn = d.maintenanceNext;
            if (mn && (mn.pendingHoliday || mn.pendingConflict) && mn.planId) {
              showConfirm(`رخداد بعدی نگهداشت (${mn.dueLocal || "-"}) به علت «${mn.reason || "روز غیرکاری/تداخل"}» ساخته نشد. با همان زمان ساخته شود؟`, {
                type: "warn", confirmText: "ساخت رخداد بعدی", cancelText: "فعلاً نه",
                onConfirm: async () => {
                  try {
                    const r2 = await fetch("/api/maintenance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "generate-next", planId: mn.planId, force: true }) });
                    const d2 = await r2.json().catch(() => null);
                    if (r2.ok && d2?.success) { showToast("رخداد بعدی نگهداشت ساخته شد.", "success"); setReloadKey((k) => k + 1); }
                    else showToast(d2?.error || "ساخت رخداد بعدی انجام نشد.", "error");
                  } catch { showToast("خطا در ارتباط با سرور.", "error"); }
                },
              });
            }
          } else showToast(d.error || "ثبت اتمام کار ناموفق بود.", "error");
        } catch {
          showToast("خطا در ارتباط با سرور؛ وضعیت کار را تازه‌سازی و بررسی کنید.", "error");
        } finally {
          completionPendingRef.current = false;
        }
      },
    });
  };

  const handlePrintChecklist = async (task) => {
    try {
      const res = await fetch(`/api/maintenance?mode=template-for-task&taskId=${encodeURIComponent(task.TaskID)}`, { cache: "no-store" });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.success) throw new Error(d?.error || "دریافت چک‌لیست این کار انجام نشد.");
      if (!d.data?.template) { showToast("برای این کار چک‌لیستی ثبت نشده است.", "warn"); return; }
      const opened = openChecklistPrint(d.data.template, d.data.asset || task, { responsible: d.data.responsible || task.tell || "" });
      if (!opened) showToast("مرورگر اجازهٔ بازکردن پنجرهٔ چاپ را نداد.", "warn");
    } catch (e) { showToast(e.message, "error"); }
  };

  const handleDelete = () => {
    if (!selectedTask) {
      showToast("ابتدا یک کار را انتخاب کنید.", "warn");
      return;
    }
    if (groupLabels[String(selectedTask.TaskID)]) {
      showToast("این کار عضو گروه است؛ ابتدا از گروه خارج شوید، سپس حذف کنید.", "warn");
      return;
    }
    showConfirm(`آیا از حذف کار ${selectedTask.TaskID} مطمئن هستید؟`, { type: "warn", confirmText: "حذف", cancelText: "انصراف", onConfirm: async () => {
    try {
      const res = await fetch(`/api/tasks/${selectedTask.TaskID}`, {
        method: "DELETE",
      });
      const d = await res.json();
      if (d.success) {
        setSelectedTask(null);
        setReloadKey((k) => k + 1);
      } else showToast("خطا: " + d.error, "error");
    } catch {
      showToast("خطا در ارتباط با سرور", "error");
    }
    } });
  };

  const handleEdit = () => {
    if (selectedTask) openEdit(selectedTask);
    else showToast("ابتدا یک کار را انتخاب کنید.", "warn");
  };
  // «بارگذاری مجدد صفحه»: فقط داده‌های جدول دوباره خوانده می‌شوند؛ هیچ تغییری در زمان‌بندی ایجاد نمی‌شود.
  const handleRefresh = () => {
    setReloadKey((k) => k + 1);
  };

  // ✅ معادل دکمهٔ «پاک‌کردن» دسکتاپ: بازگشت به نمای اولیه (کارهای روز) پس از جستجو
  const handleResetView = () => {
    setTasksLoading(true);
    loadTypeRef.current = "daily";
    searchRowsRef.current = [];
    searchSourceRef.current = null;
    searchNeedsRefreshRef.current = false;
    setIsSearchView(false);
    setActiveFilters({});
    setPage(1);
    setReloadKey((k) => k + 1);
  };

  const createFromQuickQuery = (payload) => {
    const deviceKeys = ["assetName", "location", "floor", "building", "block", "entrance", "mechSystem"];
    const hasDevice = deviceKeys.some((k) => payload[k]);
    if (hasDevice) {
      setAssetPreset({
        AssetName: payload.assetName || "",
        Building: payload.building || "",
        Location: payload.location || "",
        Floor: payload.floor || "",
        Block: payload.block || "-",
        Entrance: payload.entrance || "",
        MechSystem: payload.mechSystem || "",
      });
      setShowAssets(true);
      return;
    }
    startDraft();
    updateDraft({
      ...(draftRef.current || {}),
      TaskTtl: payload.subject || "",
      AssetName: payload.assetName || (draftRef.current || {}).AssetName || "",
    });
  };

  const runQuickQuery = async (payload) => {
    setQuickQuery(null);
    setShowSearch(false);
    setTasksLoading(true);
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success || !Array.isArray(d.data)) {
        showToast("خطا: " + (d.error || "نامشخص"), "error");
        return;
      }
      const rows = d.data || [];
      if (!rows.length) {
        if (payload.taskID) {
          showToast(`کاری با کد ${payload.taskID} پیدا نشد.`, "info");
          return;
        }
        showConfirm("چیزی با این مشخصات پیدا نشد. ایجاد شود؟", {
          type: "warn", confirmText: "ایجاد", cancelText: "انصراف",
          onConfirm: () => createFromQuickQuery(payload),
        });
        return;
      }
      loadTypeRef.current = "search";
      searchSourceRef.current = { kind: "simple", payload };
      searchNeedsRefreshRef.current = false;
      loadRequestRef.current++;
      setLoadError("");
      const orderedRows = sortByStart(rows);
      searchRowsRef.current = orderedRows;
      setFullRows(orderedRows);
      setPage(1);
      setIsSearchView(true);
    } catch {
      showToast("خطا در ارتباط با سرور.", "error");
    } finally {
      setTasksLoading(false);
    }
  };

  const resetToNormalList = () => {
    if (!isSearchView) return;
    searchSourceRef.current = null;
    searchRowsRef.current = [];
    setIsSearchView(false);
    setActiveFilters({});
    setPage(1);
    setReloadKey((k) => k + 1);
  };

  const showDeviceTasks = async (asset) => {
    if (!asset) return;
    setShowAssets(false);
    setShowSearch(false);
    setTasksLoading(true);
    try {
      const payload = { assetName: asset.AssetName, assetNumber: asset.AssetNumber };
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success || !Array.isArray(d.data)) {
        showToast("خطا: " + (d.error || "نامشخص"), "error");
        return;
      }
      loadTypeRef.current = "search";
      searchSourceRef.current = { kind: "simple", payload };
      searchNeedsRefreshRef.current = false;
      loadRequestRef.current++;
      setLoadError("");
      const orderedRows = sortByStart(d.data || []);
      searchRowsRef.current = orderedRows;
      setFullRows(orderedRows);
      setPage(1);
      setIsSearchView(true);
    } catch {
      showToast("خطا در ارتباط با سرور.", "error");
    } finally {
      setTasksLoading(false);
    }
  };

  const handleShowUnfinished = async () => {
    setShowSearch(false);
    setTasksLoading(true);
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unfinished: true }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success || !Array.isArray(d.data)) {
        showToast("خطا: " + (d.error || "نامشخص"), "error");
        return;
      }
      loadTypeRef.current = "search";
      searchSourceRef.current = { kind: "unfinished", payload: { unfinished: true } };
      searchNeedsRefreshRef.current = false;
      loadRequestRef.current++;
      setLoadError("");
      const orderedRows = sortByStart(d.data || []);
      searchRowsRef.current = orderedRows;
      setFullRows(orderedRows);
      
      setPage(1);
      setIsSearchView(true);
    } catch {
      showToast("خطا در ارتباط با سرور.", "error");
    } finally {
      setTasksLoading(false);
    }
  };

  const handleReschedule = () => setShowRescheduleStart(true);

  const doReschedule = async (startLocal) => {
    if (reschedulePendingRef.current) return;
    reschedulePendingRef.current = true;
    setShowRescheduleStart(false);
    const dismissProgress = showPersistentToast("در حال انجام عملیات بازچینی ... لطفاً منتظر بمانید.", "info");
    try {
      const res = await fetch("/api/reschedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startLocal }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || d.success === false) { showToast(d.error || "مرتب‌سازی انجام نشد.", "error"); return; }
      setReloadKey((k) => k + 1);
      if (Array.isArray(d.split) && d.split.length) {
        const fmtJ = (v) => { const m = String(v).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/); if (!m) return String(v); const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])); const dp = new Intl.DateTimeFormat("fa-IR-u-ca-persian-nu-latn", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(dt); return dp + " " + m[4] + ":" + m[5]; };
        const lines = d.split.map((t) => `• «${t.title || "بدون عنوان"}» (شناسه ${t.taskId}) | مدت: ${t.durationMinutes} دقیقه | ${t.segments.length} بخش:\n` + t.segments.map((x, i) => `   ${i === 0 ? "قطعه اصلی (اول)" : "قطعه " + (i + 1)}: ${fmtJ(x.start)} تا ${fmtJ(x.end)}`).join("\n"));
        showToast(`${d.split.length} کار بلند به چند بخش تقسیم شد (بخش‌های بعدی ادامهٔ همان کار هستند):\n` + lines.join("\n"), "info", 15000);
      }
      if (Array.isArray(d.skipped) && d.skipped.length) {
        const lines = d.skipped.map((t) => `• «${t.title || "بدون عنوان"}» (شناسه ${t.taskId}) | اولویت: ${t.priority} | مدت: ${t.durationMinutes} دقیقه${t.currentDue ? " | زمان فعلی: " + t.currentDue : ""}`);
        showToast(`${d.skipped.length} کار پس از ۱۰ تلاش ناموفق چیده نشد و بدون تغییر ماند. لطفاً آن را بررسی و اصلاح کنید:\n` + lines.join("\n"), "warn", 15000);
      } else if (!Array.isArray(d.split) || !d.split.length) {
        showToast("بازچینی انجام شد.", "success");
      }
    } catch {
      showToast("خطا در ارتباط با سرور", "error");
    } finally {
      dismissProgress();
      reschedulePendingRef.current = false;
    }
  };

  const handleMoveFixed = async (acceptFixedHolidayTime = false, presetMinutes = null) => {
    const m = presetMinutes ?? prompt("چند دقیقه جلو برده شود؟", "60");
    if (m === null) return;
    try {
      const res = await fetch("/api/move-fixed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ minutes: Number(m), acceptFixedHolidayTime: !!acceptFixedHolidayTime }),
      });
      const d = await res.json();
      if (d.success) {
        showToast("انجام شد.", "success");
        setReloadKey((k) => k + 1);
      } else if (d.needsConfirm && Array.isArray(d.items) && d.items.length) {
        const lines = d.items.map((it) => `• کار ${it.taskId}${it.title ? ` «${it.title}»` : ''}: ${(it.problems || []).join('؛ ')}`);
        showConfirm(`هشدار: جلو بردن کارهای زمان ثابت، ${d.items.length} کار را روی تعطیلی یا خارج از ساعت کاری می‌برد:\n${lines.join('\n')}\nبا همان زمان‌ها جلو برده شود؟`, {
          type: "warn", confirmText: "جلو بردن با همان زمان‌ها", cancelText: "انصراف",
          onConfirm: () => { handleMoveFixed(true, m); },
        });
      } else showToast("خطا: " + d.error, "error");
    } catch {
      showToast("خطا در ارتباط با سرور", "error");
    }
  };

  const handleCorrectPrio = () => {
    showConfirm("اصلاح عبارت الویت‌ها انجام شود؟", { type: "warn", confirmText: "اصلاح", cancelText: "انصراف", onConfirm: async () => {
    try {
      const res = await fetch("/api/correct-priorities", { method: "POST" });
      const d = await res.json();
      if (d.success) {
        showToast(d.corrected + " مورد اصلاح شد.", "success");
        setReloadKey((k) => k + 1);
      } else showToast("خطا: " + d.error, "error");
    } catch {
      showToast("خطا در ارتباط با سرور", "error");
    }
    } });
  };

  const handlePriorityIncrease = () => {
    showConfirm("ویرایش الویت (افزایش خودکار الویت کارهای متأخر) انجام شود؟", { type: "warn", confirmText: "ویرایش", cancelText: "انصراف", onConfirm: async () => {
    try {
      const res = await fetch("/api/priority-increase", { method: "POST" });
      const d = await res.json();
      if (d.success) {
        showToast(d.changed + " کار افزایش الویت یافت.", "success");
        setReloadKey((k) => k + 1);
      } else showToast("خطا: " + d.error, "error");
    } catch {
      showToast("خطا در ارتباط با سرور", "error");
    }
    } });
  };

  const handleUpdateFolders = () => {
    showConfirm("پوشهٔ پیش‌فرض دستگاه‌ها از «اطلاعات پایه» به‌روزرسانی شود؟", { type: "warn", confirmText: "به‌روزرسانی", cancelText: "انصراف", onConfirm: async () => {
    try {
      const res = await fetch("/api/update-default-folders", {
        method: "POST",
      });
      const d = await res.json();
      if (d.success) showToast(d.updated + " دستگاه به‌روزرسانی شد.", "success");
      else showToast("خطا: " + d.error, "error");
    } catch {
      showToast("خطا در ارتباط با سرور", "error");
    }
    } });
  };

  // ✅ دکمهٔ پوشه ضمائم: بازکردن مستقیم پوشه در ویندوز (بدون مودال)
  const openFolderDirect = async (t) => {
    try {
      const res = await fetch(`/api/folder?taskId=${t.TaskID}`);
      const d = await res.json();
      const folder = String(d?.data?.FolderPath || "").trim();
      const file = String(d?.data?.FileName || "").trim();

      // ✅ اولویت فقط با خودِ پوشه است؛ اگر پوشه نبود، پوشهٔ حاوی فایل (نه خود فایل)
      let p = folder;
      if (!p && file) {
        const abs = /^([A-Za-z]:[\/\\])/.test(file) ? file : "";
        p = abs ? abs.replace(/[^\/\\]+$/, "") : "";
      }

      if (!p) {
        showConfirm("برای این کار پوشهٔ ضمائمی ثبت نشده است.\nآیا می‌خواهید آن را ثبت کنید؟", {
          type: "warn", confirmText: "ثبت پوشه", cancelText: "انصراف",
          onConfirm: () => setFolderTask(t),
        });
        return;
      }

      const r2 = await fetch("/api/open-path", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: p }),
      });
      const d2 = await r2.json();
      if (!d2.success) showToast(d2.error || "بازکردن مسیر ممکن نشد.", "error");
      else if (d2.adjusted)
        showToast(
          "مسیر دقیق یافت نشد؛ نزدیک‌ترین پوشهٔ موجود باز شد:\n" + d2.opened,
          "warn",
        );
      else showToast("پوشهٔ ضمائم باز شد.", "success", 2500);
    } catch {
      showToast("خطا در ارتباط با سرور.", "error");
    }
  };

  const openNew = () => {
    setEditTask(null);
    setNewTaskAssetId(null);
    setShowTaskForm(true);
  };
  const openNewWithAsset = (assetId) => {
    setEditTask(null);
    setNewTaskAssetId(assetId);
    setShowAssets(false);
    setShowTaskForm(true);
  };
  const openEdit = (t) => {
    setEditTask(t);
    setShowTaskForm(true);
  };

  // ✅ کپی: ایجاد کار جدید برابر با سطر جاری (بدون کد کار، بدون زمان‌ها و بدون شماره‌های درخواست/ثبت)
  const handleCopyTask = async (t) => {
    try {
      const res = await fetch(`/api/tasks/${t.TaskID}`);
      const d = await res.json();
      const src = d.success && d.data ? d.data : t;
      setEditTask({
        ...src,
        TaskID: undefined,
        Complited: 0,
        DueDateTime: undefined,
        EndDateTime: undefined,
        TDDue: undefined,
        TDEnd: undefined,
        TDF: undefined,
        FixedDueTime: 0,
        RequestNumber: undefined,
        RegisterNumber: undefined,
        RequestDate: undefined,
      });
      setShowTaskForm(true);
    } catch {
      showToast("خطا در ارتباط با سرور", "error");
    }
  };

  return (
    <main className="h-screen bg-[#D8C9B4] flex flex-col overflow-hidden">
      <TaskInspector />
      <div className="shrink-0">
        <Toolbar
          onNewTask={openNew}
          onQuickCreate={startDraft}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onComplete={() =>
            selectedTask
              ? handleComplete(selectedTask.TaskID)
              : showToast("ابتدا یک کار را انتخاب کنید.", "warn")
          }
          onSearch={() => setShowSearch((s) => !s)}
          onComprehensiveSearch={() => setShowComprehensive((s) => !s)}
          onRefresh={handleRefresh}
          onShowUnfinished={handleShowUnfinished}
          onMaintenanceChecklists={() => setMaintenanceView("checklists")}
          onMaintenancePrograms={() => setMaintenanceView("programs")}
          onReport={() => setShowReports(true)}
          onBackup={() => setShowBackup(true)}
          onAssets={() => setShowAssets(true)}
          onPersons={() => setShowPersons(true)}
          onSettings={() => setShowSettings(true)}
          onHelp={() => setShowHelp(true)}
          onReschedule={handleReschedule}
          onGroup={handleGroup}
          onAddToGroup={handleAddToGroup}
          onLeaveGroup={handleLeaveGroup}
          onDissolveGroup={handleDissolveGroup}
          onReactivateGroup={handleReactivateGroup}
          onGroupCancel={cancelGroup}
          groupMode={groupMode}
          groupCount={groupIds.length}
          onMoveFixed={handleMoveFixed}
          onUpdateFolders={handleUpdateFolders}
          onCorrectPrio={handleCorrectPrio}
          onPriorityIncrease={handlePriorityIncrease}
        />
      </div>

      {(showSearch || showComprehensive) && (
        <div className="shrink-0 max-h-[45vh] overflow-y-auto overscroll-contain">
          {showSearch && (
            <SearchPanel onLoadingChange={setSimpleSearchLoading}
              onResult={(rows, source) => {
                loadTypeRef.current = "search";
                searchSourceRef.current = source;
                searchNeedsRefreshRef.current = false;
                loadRequestRef.current++;
                setTasksLoading(false); setLoadError("");
                const orderedRows = source?.kind === "unfinished" ? sortByStart(rows) : sortSearchRows(rows);
                searchRowsRef.current = orderedRows;
                setFullRows(orderedRows);
                
                setPage(1);
                setIsSearchView(true);
              }}
              onClose={() => setShowSearch(false)}
            />
          )}
          {showComprehensive && (
            <ComprehensiveSearch onLoadingChange={setComprehensiveSearchLoading}
              sync={compSync}
              onResult={(rows) => {
                loadTypeRef.current = "search";
                searchSourceRef.current = null;
                searchNeedsRefreshRef.current = false;
                loadRequestRef.current++;
                setTasksLoading(false); setLoadError("");
                const orderedRows = sortSearchRows(rows);
                searchRowsRef.current = orderedRows;
                setFullRows(orderedRows);
                
                setPage(1);
                setIsSearchView(true);
              }}
              onClose={() => setShowComprehensive(false)}
            />
          )}
        </div>
      )}

        {loadError && (
     <div className="mx-3 mt-2 bg-red-100 border border-red-400 text-red-800 rounded p-2 text-sm font-bold flex items-center gap-2">
       <span>⚠️ خطا در بارگذاری: {loadError}</span>
       <button
         type="button"
         className="btn-primary px-2 py-1 text-xs"
         onClick={() => {
           if (searchNeedsRefreshRef.current && searchSourceRef.current?.kind === "simple") {
             loadTasks(activeFiltersRef.current, pageRef.current);
           } else setLoadError("");
         }}
       >
         {searchNeedsRefreshRef.current && searchSourceRef.current?.kind === "simple" ? "تلاش دوباره" : "بستن"}
       </button>
     </div>
   )}
   {isSearchView && (
     <div className="mx-3 mt-2 flex items-center gap-2">
       <span className="text-xs font-bold bg-amber-100 border border-amber-400 text-amber-800 rounded px-2 py-1">
         📌 نمایش فعلی: نتیجهٔ جستجو
       </span>
       <button
         type="button"
         className="btn-primary px-3 py-1 text-xs"
         onClick={handleResetView}
       >
         ↩ بازگشت به نمای اولیه (کارهای روز)
       </button>
     </div>
   )}

      {/* فاصلهٔ بالا و پایین نوار صفحه‌بندی متقارن است و
 یک خط جداکنندهٔ ظریف از جدول دارد. این باعث می‌شود 
 که نوار صفحه‌بندی به وضوح از جدول جدا شود و
  در عین حال فضای کافی برای تعامل کاربر فراهم کند. */}
      <div className="p-3 pb-6 flex-1 min-h-0 flex flex-col">
        <FullHeight>
          <TaskTable
            tasks={tasks}
            loading={tasksLoading || searchLoading}
            loadError={loadError}
            forceTaskIdDescending={!draft && !unfinishedView && (isSearchView || Object.values(activeFilters).some(Array.isArray))}
            forceStartAscending={!draft && unfinishedView}
            startNumber={(page - 1) * PAGE_SIZE}
            onRowClick={setSelectedTask}
            groupMode={groupMode}
            selectedIds={groupIds}
            groupLabels={groupLabels}
            onToggleSelect={toggleGroupId}
            onGroupInfo={(t) => setGroupInfoTaskId(Number(t.TaskID))}
            onComplete={handleComplete}
            onPrintChecklist={handlePrintChecklist}
            onEdit={openEdit}
            onCopy={handleCopyTask}
            onFolder={openFolderDirect}
            selectedTask={selectedTask}
            draft={draft}
            onDraftChange={changeDraft}
            onDraftAssign={assignDraft}
            onDraftSave={saveDraft}
            onDraftFinish={finishDraft}
            onDraftCancel={cancelDraft}
            onFiltersChange={handleFiltersChange}
            filterPreset={filterPreset}
            orbPanel={orbPanel}
            onOrbPick={(n) => applyAssetGroupFilter(orbPanel?.group, n)}
          />
        </FullHeight>
        <div className="pager-bar shrink-0 flex items-center justify-center gap-2 py-2">
          <button
            type="button"
            className="btn-primary px-3 py-1 text-xs"
            disabled={tasksLoading || searchLoading || page <= 1}
            onClick={() => { setTasksLoading(true); setPage(1); }}
          >
            اولین
          </button>
          <button
            type="button"
            className="btn-primary px-3 py-1 text-xs"
            disabled={tasksLoading || searchLoading || page <= 1}
            onClick={() => { setTasksLoading(true); setPage((p) => p - 1); }}
          >
            قبلی
          </button>
          <span className="text-sm font-bold bg-white/80 rounded px-3 py-1 flex items-center gap-2">
            <input
              ref={pageInputRef}
              type="text"
              inputMode="numeric"
              className="w-12 text-center rounded border border-gray-300 px-1 py-0.5"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                commitPageInput();
              }}
              onBlur={commitPageInput}
              disabled={tasksLoading || searchLoading}
            />
            از {totalPages} — {totalFiltered} کار
          </span>
          <button
            type="button"
            className="btn-primary px-3 py-1 text-xs"
            disabled={tasksLoading || searchLoading || page >= totalPages}
            onClick={() => { setTasksLoading(true); setPage((p) => p + 1); }}
          >
            بعدی
          </button>
          <button
            type="button"
            className="btn-primary px-3 py-1 text-xs"
            disabled={tasksLoading || searchLoading || page >= totalPages}
            onClick={() => { setTasksLoading(true); setPage(totalPages); }}
          >
            آخرین
          </button>
        </div>
      </div>

      <div className="shrink-0">
        <StatusBar
          count={totalFiltered}
          today={new Date().toLocaleDateString("fa-IR")}
        />
      </div>

      {draftMatches && (
        <DraftAssetMatches matches={draftMatches.matches} onClose={() => setDraftMatches(null)} onChoose={(item) => acceptDraftAsset(item, draftMatches.version, draftMatches.mode)} />
      )}

      {showTaskForm && (
        <TaskForm
          initial={editTask}
          defaultAssetId={newTaskAssetId}
          onClose={() => {
            setShowTaskForm(false);
            setNewTaskAssetId(null);
            finishingDraftRef.current = false;
          }}
          onSaved={() => {
            if (loadTypeRef.current === "search" && searchSourceRef.current?.kind === "simple") {
              searchNeedsRefreshRef.current = true;
              setTasksLoading(true);
            }
            setReloadKey((k) => k + 1);
            if (finishingDraftRef.current) {
              cancelDraft();
              finishingDraftRef.current = false;
            }
          }}
        />
      )}
      <QuickQueryBar
        open={!!quickQuery}
        mode={quickQuery?.mode || "search"}
        onClose={() => setQuickQuery(null)}
        onReset={resetToNormalList}
        onSubmit={runQuickQuery}
      />
      {showHelp && <HelpModal onClose={() => setShowHelp(false)} />}
      {showReports && <ReportsModal onClose={() => setShowReports(false)} />}
      {showBackup && <BackupModal onClose={() => setShowBackup(false)} />}
      {showAssets && (
        <AssetsModal
          focusSearch={assetFinderFocus}
          onShowTasks={showDeviceTasks}
          preset={assetPreset}
          onAssetSaved={assetPreset ? handleAssetSavedFromDraft : null}
          onClose={() => {
            setShowAssets(false);
            setAssetPreset(null);
          }}
          onNewTaskWithAsset={openNewWithAsset}
        />
      )}
      {showPersons && <PersonsModal onClose={() => setShowPersons(false)} />}
      {showSettings && (
        <SettingsModal
          onClose={() => setShowSettings(false)}
          onSaved={() => setReloadKey((k) => k + 1)}
          onHolidayChanged={(dateLocal) => { showToast("تغییر تعطیلی ثبت شد؛ بازچینی از تاریخ تغییر انجام می‌شود.", "info"); doReschedule(`${dateLocal} 00:00`); }}
        />
      )}
      {showGroupModal && (
        <GroupCreateModal taskIds={groupIds} titles={Object.fromEntries(tasks.map((t) => [Number(t.TaskID), t.TaskTtl]))} onCancel={() => setShowGroupModal(false)}
          onCreated={(data) => { cancelGroup(); showToast("گروه ساخته شد.", "success"); setReloadKey((k) => k + 1); doReschedule(data?.rescheduleStartLocal || null); }} />
      )}
      {showAddToGroupModal && groupIds.length >= 1 && (
        <AddToGroupModal taskIds={groupIds} onCancel={() => setShowAddToGroupModal(false)}
          onAdded={(data) => { const n = data?.addedTaskIds?.length || groupIds.length; setShowAddToGroupModal(false); cancelGroup(); showToast(`${n} کار به گروه اضافه شد.`, "success"); setReloadKey((k) => k + 1); doReschedule(data?.rescheduleStartLocal || null); }} />
      )}
      {showLeaveGroupModal && groupIds.length >= 1 && groupLabels[String(groupIds[0])]?.GroupID && (
        <LeaveGroupModal taskIds={groupIds} groupId={groupLabels[String(groupIds[0])].GroupID} originTaskId={groupIds[0]} onCancel={() => setShowLeaveGroupModal(false)}
          onDone={(data) => { const n = data?.leftTaskIds?.length || groupIds.length; setShowLeaveGroupModal(false); cancelGroup(); showToast(`${n} کار از گروه خارج شد.`, "success"); setReloadKey((k) => k + 1); doReschedule(data?.rescheduleStartLocal || null); }} />
      )}
      {showDissolveGroupModal && groupIds.length >= 1 && groupLabels[String(groupIds[0])]?.GroupID && (
        <LeaveGroupModal dissolve taskIds={groupIds} groupId={groupLabels[String(groupIds[0])].GroupID} originTaskId={groupIds[0]} onCancel={() => setShowDissolveGroupModal(false)}
          onDone={(data) => { const n = data?.leftTaskIds?.length || groupIds.length; setShowDissolveGroupModal(false); cancelGroup(); showToast(`گروه منحل شد؛ ${n} کار مستقل شدند.`, "success"); setReloadKey((k) => k + 1); doReschedule(data?.rescheduleStartLocal || null); }} />
      )}
      {showReactivateGroupModal && (
        <ReactivateGroupModal onCancel={() => setShowReactivateGroupModal(false)}
          onDone={(data) => { const n = data?.rejoinedTaskIds?.length || 0; setShowReactivateGroupModal(false); cancelGroup(); showToast(`گروه دوباره فعال شد؛ ${n} کار برگشتند.`, "success"); setReloadKey((k) => k + 1); doReschedule(data?.rescheduleStartLocal || null); }} />
      )}
      {groupInfoTaskId != null && (
        <GroupInfoModal taskId={groupInfoTaskId} onClose={() => setGroupInfoTaskId(null)}
          onOpenTask={(member) => { setGroupInfoTaskId(null); openEdit({ TaskID: member.TaskID }); }}
          onSaved={(data) => { setGroupInfoTaskId(null); showToast(data?.operationKind === 'GROUP_RENAME' ? "عنوان گروه ذخیره شد." : "وضعیت همگام‌سازی پیگیری ذخیره شد؛ فقط روی پیگیری‌های بعدی اثر می‌گذارد.", "success"); setReloadKey((k) => k + 1); }} />
      )}
      {maintenanceView && (
        <MaintenanceModal view={maintenanceView} menuView={maintenanceView} onCancel={() => setMaintenanceView(null)}
          onCreated={async (data) => { setMaintenanceView(null); setReloadKey((k) => k + 1); if (data?.firstStartLocal) await doReschedule(data.firstStartLocal); showToast("برنامهٔ نگهداشت ثبت شد و اولین رخداد ساخته شد.", "success", 8000); }} />
      )}
      {showRescheduleStart && (
        <RescheduleStartModal onCancel={() => setShowRescheduleStart(false)} onConfirm={doReschedule} />
      )}
      {folderTask && (
        <FolderModal
          taskId={folderTask.TaskID}
          onClose={() => setFolderTask(null)}
          onSaved={() => setReloadKey((k) => k + 1)}
        />
      )}
    </main>
  );
}
