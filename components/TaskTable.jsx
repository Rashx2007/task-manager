//components/TaskTable.jsx
"use client";
import LoadingIndicator from "./LoadingIndicator";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { trackColumnMenu } from "@/lib/column-menu-position.mjs";
import { createPortal } from "react-dom";
import { isCentral, normalizeFa, normalizeDigits } from "@/lib/assetRules";
import Tip from "./Tip";
import TaskPurchaseTip from "./TaskPurchaseTip";

const assetSpec = (t) =>
  t.AssetName
    ? `${t.AssetName}، سیستم: ${t.MechSystem || "ثبت نشده"}، قسمت: ${t.Location || "-"} (ساختمان ${t.Building || "-"}، بلوک: ${t.Block || "-"}، طبقه: ${t.Floor ?? "-"}، ورودی: ${t.Entrance || "-"}) شماره: ${t.AssetNumber ?? "-"}${t.AssetID != null ? ` [کد:${t.AssetID}]` : ""}`
    : "";

const filterSearchText = (value) => normalizeFa(normalizeDigits(value));

const COLUMNS = [
  { key: "row", label: "ردیف", sortable: false, filterable: false },
  {
    key: "TaskID",
    label: "کد کار",
    sortable: true,
    filterable: true,
    source: "task",
  },
  {
    key: "AssetName",
    label: "دستگاه/مجموعه",
    sortable: true,
    filterable: true,
    assignable: true,
    source: "asset",
  },
  {
    key: "AssetNumber",
    label: "شماره",
    sortable: true,
    filterable: true,
    assignable: true,
    source: "asset",
  },
  {
    key: "Building",
    label: "ساختمان",
    sortable: true,
    filterable: true,
    assignable: true,
    source: "asset",
  },
  {
    key: "Block",
    label: "بلوک",
    sortable: true,
    filterable: true,
    assignable: true,
    source: "asset",
  },
  {
    key: "Floor",
    label: "طبقه",
    sortable: true,
    filterable: true,
    assignable: true,
    source: "asset",
  },
  {
    key: "Entrance",
    label: "ورودی",
    sortable: true,
    filterable: true,
    assignable: true,
    source: "asset",
  },
  {
    key: "Location",
    label: "قسمت",
    sortable: true,
    filterable: true,
    assignable: true,
    source: "asset",
  },
  {
    key: "TaskTtl",
    label: "موضوع",
    sortable: true,
    filterable: true,
    assignable: true,
    source: "task",
  },
  {
    key: "Descriptions",
    label: "توضیحات",
    sortable: false,
    filterable: false,
    source: "task",
  },
  {
    key: "Priorities",
    label: "اولویت",
    sortable: true,
    filterable: true,
    source: "task",
  },
  {
    key: "status",
    label: "وضعیت",
    sortable: true,
    filterable: true,
    source: "task",
  },
  { key: "DueDateTime", label: "زمان شروع", sortable: true, filterable: false },
  {
    key: "EndDateTime",
    label: "زمان پایان",
    sortable: true,
    filterable: false,
  },
  { key: "attachments", label: "ضمائم", sortable: false, filterable: false },
  { key: "actions", label: "عملیات", sortable: false, filterable: false },
];

const PLACE_COLS = [
  { key: "Block", label: "بلوک", source: "asset", assignable: true },
  { key: "Floor", label: "طبقه", source: "asset", assignable: true },
  { key: "Entrance", label: "ورودی", source: "asset", assignable: true },
  { key: "MechSystem", label: "سیستم", source: "asset", assignable: true },
];
const BLOCK_COL = PLACE_COLS[0];
const FLOOR_COL = PLACE_COLS[1];
const ENTRANCE_COL = PLACE_COLS[2];
const MECH_COL = PLACE_COLS[3];

export default function TaskTable({
  tasks,
  forceTaskIdDescending = false,
  forceStartAscending = false,
  startNumber = 0,
  onRowClick,
  onComplete,
  onEdit,
  onCopy,
  onFolder,
  onPrintChecklist,
  selectedTask,
  draft,
  onDraftChange,
  onDraftAssign,
  onDraftSave,
  onDraftFinish,
  onDraftCancel,
  onFiltersChange,
  filterPreset = null,
  orbPanel = null,
  onOrbPick,
  groupMode = false,
  groupLabels = {},
  onGroupInfo,
  selectedIds = [],
  onToggleSelect,
  loading = false,
  loadError = "",
}) {
  const [sortKey, setSortKey] = useState(null);
  const [sortDir, setSortDir] = useState("asc");
  const [filters, setFilters] = useState({});
  const [menu, setMenu] = useState(null);
  const [menuValues, setMenuValues] = useState(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuError, setMenuError] = useState("");
  const [menuQuery, setMenuQuery] = useState("");
  const [staged, setStaged] = useState(null);
  const menuRequestRef = useRef(0);
  const menuSearchRef = useRef(null);
  const menuPanelRef = useRef(null);
  const menuAnchorRef = useRef(null);
  const assetThRef = useRef(null);
  const thRefs = useRef({});
  const [pendingMenu, setPendingMenu] = useState(null);

  // بعد از stateهای موجود، این‌ها رو اضافه کنید:
  const [pendingFilters, setPendingFilters] = useState(null); // null یعنی از filters اصلی استفاده کن
  const [originalFilters, setOriginalFilters] = useState(null); // برای ذخیره وضعیت قبل از باز کردن منو

  useEffect(() => {
    const handler = (e) => {
      if (!e.target.closest(".col-menu") && !e.target.closest(".col-menu-btn")) {
        setMenu(null);
        setStaged(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    const onEscape = (e) => {
      if (e.key !== "Escape") return;
      setMenu((prev) => { if (prev) e.stopPropagation(); return null; });
      setStaged(null);
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, []);

  useEffect(() => {
    if (!filterPreset?.filters) return;
    const next = {};
    for (const [k, values] of Object.entries(filterPreset.filters)) {
      const list = (values || []).map(String);
      if (list.length) next[k] = new Set(list);
    }
    setFilters(next);
    if (filterPreset.menu) setPendingMenu({ key: filterPreset.menu });
  }, [filterPreset?.nonce]);

  // ✅ باز کردن منوی فیلتر یک ستون از بیرون (پس از اعمال فیلترهای از پیش‌تعیین‌شده)
  useEffect(() => {
    if (!pendingMenu) return;
    const col = COLUMNS.find((c) => c.key === pendingMenu.key);
    setPendingMenu(null);
    if (!col) return;
    menuAnchorRef.current = thRefs.current[col.key] || null;
    setMenuQuery("");
    setStaged(null);
    setMenu({ key: col.key });
    if (col.filterable || col.assignable) loadMenuValues(col);
  }, [pendingMenu, filters]);

  useEffect(() => {
    if (onFiltersChange) onFiltersChange(draft != null ? {} : filters);
  }, [filters, onFiltersChange, draft]);

  const fmtFa = (v) => (v ? new Date(v).toLocaleString("fa-IR", { timeZone: "UTC" }) : "-");
  const submitTip = (t) => {
    if (!t.Submit_Date) return "زمان ثبت: -";
    const d = new Date(t.Submit_Date);
    const date = d.toLocaleDateString("fa-IR", { timeZone: "UTC" });
    const isMidnight =
      d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
    if (isMidnight) return `زمان ثبت: ${date}`;
    const time = d.toLocaleTimeString("fa-IR", {
      timeZone: "UTC",
      hour: "2-digit",
      minute: "2-digit",
    });
    return `زمان ثبت: ${date}\nساعت: ${time}`;
  };
  const draftActive = draft != null;

  // The regular filter input is disabled until its options have loaded.
  // Focus only on opening/changing a column or when loading finishes, never on typing.
  useEffect(() => {
    if (!menu || menuLoading) return;
    menuSearchRef.current?.focus({ preventScroll: true });
  }, [menu?.key, menuLoading, draftActive]);
  // ✅ دایره‌های شمارهٔ دستگاه: Portal روی body با مختصات ثابت سرستون «دستگاه/مجموعه»
  const [orbAnchor, setOrbAnchor] = useState(null);
  useLayoutEffect(() => {
    if (!orbPanel?.numbers?.length) { setOrbAnchor(null); return; }
    const el = assetThRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setOrbAnchor((prev) => {
        const next = { left: Math.round(r.left + r.width / 2), top: Math.round(r.bottom) };
        return prev && prev.left === next.left && prev.top === next.top ? prev : next;
      });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [orbPanel?.numbers, orbPanel?.closing]);

  // اندازه‌گیری واقعی پس از رندر؛ بدون حدس ارتفاع یا محاسبهٔ right از لبهٔ صفحه.
  useLayoutEffect(() => {
    if (!menu) return;
    return trackColumnMenu(menuPanelRef.current, menuAnchorRef.current, window);
  }, [menu?.key, menuLoading, menuValues, menuQuery, draftActive, forceTaskIdDescending]);
  const centralDraft = isCentral(draft?.Building);

  const loadMenuValues = async (col) => {
    const requestId = ++menuRequestRef.current;
    const cur = filters[col.key];
    setStaged(cur == null ? null : new Set(cur));
    setMenuLoading(true); setMenuError("");
    setMenuValues(null);
    if (col.key === "status") {
      setMenuValues(["جاری", "اتمام"]);
      setMenuLoading(false);
      return;
    }
    let constraints = {};
    if (draftActive) {
      constraints = {
        AssetName: draft.AssetName,
        AssetNumber: draft.AssetNumber,
        Building: draft.Building,
        Block: draft.Block,
        Floor: draft.Floor,
        Entrance: draft.Entrance,
        Location: draft.Location,
        MechSystem: draft.MechSystem,
        TaskTtl: draft.TaskTtl,
        Priorities: draft.Priorities,
      };
      delete constraints[col.key];
      constraints = Object.fromEntries(
        Object.entries(constraints).filter(([, v]) => {
          const s = String(v ?? "").trim();
          return s !== "" && s !== "-";
        }),
      );
    } else {
      for (const [k, set] of Object.entries(filters)) {
        if (k === col.key || set == null) continue;
        constraints[k] = Array.from(set);
      }
    }
    try {
      const res = await fetch("/api/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          field: col.key,
          source: col.source || "task",
          constraints,
          scope: draftActive ? "assets" : "tasks",
        }),
      });
      const d = await res.json();
      if (requestId !== menuRequestRef.current) return;
      if (!res.ok || !d.success || !Array.isArray(d.values)) throw new Error();
      setMenuValues(d.values);
    } catch {
      if (requestId !== menuRequestRef.current) return;
      setMenuValues([]); setMenuError("دریافت گزینه‌های فیلتر ناموفق بود.");
    }
    if (requestId === menuRequestRef.current) setMenuLoading(false);
  };

  const openMenu = (e, col) => {
    e.stopPropagation();
    menuAnchorRef.current = e.currentTarget;
    const next = (menu && menu.key === col.key) ? null : { key: col.key };
    setMenuQuery("");
    setMenu(next);
    if (!next) { menuRequestRef.current++; setStaged(null); }
    if (next && (col.filterable || col.assignable)) loadMenuValues(col);
  };

  const toggleSort = (key) => {
    if (sortKey === key) {
      if (sortDir === "asc") setSortDir("desc");
      else {
        setSortKey(null);
        setSortDir("asc");
      }
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const isChecked = (key, v) => staged == null || staged.has(v);
  const allChecked = (key) =>
    shownValues.length > 0 && (staged == null || shownValues.every((v) => staged.has(v)));
  const toggleFilterValue = (key, value) => {
    setStaged((prev) => {
      const base = prev == null ? new Set(menuValues || []) : new Set(prev);
      if (base.has(value)) base.delete(value);
      else base.add(value);
      return base;
    });
  };
  const setAllChecked = (key, checked) =>
    setStaged(checked ? (menuQuery ? new Set(shownValues) : null) : new Set());
  const applyStaged = (key) => {
    if (menuLoading) return;
    setFilters((prev) => ({
      ...prev,
      [key]:
        staged == null ||
          (staged.size > 0 && menuValues && staged.size === menuValues.length && menuValues.every((v) => staged.has(v)))
          ? null
          : staged,
    }));
    setMenu(null);
    setStaged(null);
  };
  const cancelMenu = () => {
    setMenu(null);
    setStaged(null);
  };
  const onSearchChange = (v) => {
    setMenuQuery(v);
    if (!v) setStaged(null);
    else setStaged(new Set((menuValues || []).filter((x) => filterSearchText(x).includes(filterSearchText(v)))));
  };
  const clearFilter = (key) => setFilters((prev) => ({ ...prev, [key]: null }));

  const sorted = [...(tasks || [])].sort((a, b) => {
    if (forceStartAscending) return 0; // ترتیب را صفحهٔ اصلی (زمان شروع صعودی) تعیین کرده است
    if (forceTaskIdDescending)
      return Number(normalizeDigits(b.TaskID)) - Number(normalizeDigits(a.TaskID));
    if (!sortKey) return 0;
    let av, bv;
    if (sortKey === "status") {
      av = Number(a.Complited);
      bv = Number(b.Complited);
    } else {
      av = a[sortKey];
      bv = b[sortKey];
    }
    if (av == null) av = "";
    if (bv == null) bv = "";
    if (typeof av === "number" && typeof bv === "number")
      return sortDir === "asc" ? av - bv : bv - av;
    const cmp = String(av).localeCompare(String(bv), "fa", { numeric: true });
    return sortDir === "asc" ? cmp : -cmp;
  });

  const hasAnyFilter =
    !draftActive && Object.values(filters).some((s) => s != null);
  const tasksEmpty = !tasks || tasks.length === 0;
  // هر گروه فقط یک ردیف در فهرست نمایش داده می‌شود؛ تمام کارهای گروه در همان ردیف.
  const visibleRows = [];
  const seenGroupIds = new Set();
  for (const t of sorted) {
    const g = groupLabels && groupLabels[String(t.TaskID)];
    if (g && g.GroupID != null) {
      if (seenGroupIds.has(g.GroupID)) continue;
      seenGroupIds.add(g.GroupID);
    }
    visibleRows.push(t);
  }

  const draftCell = (key, ph) => (
    <td className="draft-cell">
      <div className="draft-cell-wrap">
        <input
          className="draft-input"
          value={draft[key] != null ? String(draft[key]) : ""}
          placeholder={ph}
          onChange={(e) => onDraftChange(key, e.target.value)}
          onClick={(e) => {
            const col = COLUMNS.find((c) => c.key === key);
            if (col) openMenu(e, col);
          }}
        />
        <button
          type="button"
          className="col-menu-btn"
          title="گزینه‌ها از کل دیتابیس"
          onClick={(e) => {
            const col = COLUMNS.find((c) => c.key === key);
            if (col) openMenu(e, col);
          }}
        >
          ▾
        </button>
      </div>
    </td>
  );

  const draftPlaceCell = (col) => {
    const disabled =
      col.key === "Block" || col.key === "Entrance" ? !centralDraft : false;
    return (
      <td className="draft-cell">
        <div className="draft-cell-wrap">
          <input
            className="draft-input"
            value={draft[col.key] != null ? String(draft[col.key]) : ""}
            placeholder={col.label}
            disabled={disabled}
            onChange={(e) => onDraftChange(col.key, e.target.value)}
            onClick={(e) => {
              if (!disabled) openMenu(e, col);
            }}
          />
          {!disabled && (
            <button
              type="button"
              className="col-menu-btn"
              title="گزینه‌ها از کل دیتابیس"
              onClick={(e) => openMenu(e, col)}
            >
              ▾
            </button>
          )}
        </div>
      </td>
    );
  };

  const menuCol = menu
    ? COLUMNS.find((c) => c.key === menu.key) ||
    PLACE_COLS.find((c) => c.key === menu.key)
    : null;
    const shownValues = !menuQuery
    ? menuValues || []
    : (menuValues || []).filter((v) => filterSearchText(v).includes(filterSearchText(menuQuery)));
  

  return (
    <div aria-busy={loading} className="h-full overflow-auto overscroll-contain rounded-lg shadow-lg bg-[#b4a9b0]">
      <table className="task-table w-full min-w-[1650px]">
        <thead>
          <tr>
            {groupMode && <th></th>}
            <th>گروه</th>
            {COLUMNS.map((col) => {
              const isFiltered = !draftActive && filters[col.key] != null;
              const isSorted = forceStartAscending ? col.key === "DueDateTime" : forceTaskIdDescending ? col.key === "TaskID" : sortKey === col.key;
              const isOpen = menu && menu.key === col.key;
              const isNumericCol = ["row", "TaskID", "AssetNumber", "Floor", "DueDateTime", "EndDateTime", "status"].includes(col.key);
              return (
                <th
                  key={col.key}
                  ref={(el) => {
                    thRefs.current[col.key] = el;
                    if (col.key === "AssetName") assetThRef.current = el;
                  }}
                  className={isNumericCol ? "num-center" : undefined}
                >
                  <div className={`flex items-center gap-1 ${isNumericCol ? "justify-center" : "justify-between"}`}>
                    <span>{col.label}</span>
                    {(col.sortable || col.filterable) && (
                      <button
                        type="button"
                        onClick={(e) => openMenu(e, col)}
                        className={`col-menu-btn ${isFiltered || isSorted || isOpen ? "active" : ""}`}
                        title={
                          draftActive
                            ? "انتخاب برای کار جدید"
                            : "مرتب‌سازی / فیلتر"
                        }
                      >
                        {isSorted
                          ? forceStartAscending || (!forceTaskIdDescending && sortDir === "asc")
                            ? "▲"
                            : "▼"
                          : isFiltered
                            ? "🔽"
                            : "⋮"}
                      </button>
                    )}
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {draftActive && (
            <tr className="draft-row">
              <td>—</td>
              <td>
                <span className="draft-badge">پیش‌نویس</span>
              </td>
              {draftCell("AssetName", "دستگاه/مجموعه")}
              {draftCell("AssetNumber", "شماره")}
              {draftCell("Building", "ساختمان")}
              {draftPlaceCell(BLOCK_COL)}
              {draftPlaceCell(FLOOR_COL)}
              {draftPlaceCell(ENTRANCE_COL)}
              {draftCell("Location", "قسمت")}
              {draftCell("TaskTtl", "موضوع")}
              {draftCell("Descriptions", "توضیحات")}
              <td>-</td>
              <td>پیش‌نویس</td>
              <td>-</td>
              <td>-</td>
              <td>-</td>
              <td>
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn-success"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDraftSave();
                    }}
                  >
                    ذخیره موقت
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDraftFinish();
                    }}
                  >
                    تکمیل
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDraftCancel();
                    }}
                  >
                    ✕
                  </button>
                </div>
              </td>
            </tr>
          )}
          {draftActive && (
            <tr className="draft-row draft-row-place">
              <td colSpan={2}>
                <span className="draft-badge">سیستم دستگاه</span>
              </td>
              {draftPlaceCell(MECH_COL)}
              <td colSpan={14} className="draft-place-note">
                {centralDraft
                  ? "🏢 ساختمان مرکزی: بلوک/طبقه/ورودی را در ستون‌های خودشان وارد یا از ▾ انتخاب کنید."
                  : "🏢 ساختمان غیرمرکزی: بلوک و ورودی «-» خودکار؛ «طبقه» را در ستون طبقه وارد یا از ▾ انتخاب کنید."}
              </td>
            </tr>
          )}
          {!loading && !loadError && visibleRows.length === 0 && !draftActive && (
            <tr>
              <td
                colSpan={COLUMNS.length + 1 + (groupMode ? 1 : 0)}
                style={{
                  textAlign: "center",
                  padding: "20px",
                  background: "#CCDAD1",
                }}
              >
                {tasksEmpty ? (
                  "کاری یافت نشد"
                ) : (
                  <>
                    هیچ کاری با این فیلترها یافت نشد
                    {hasAnyFilter && (
                      <button
                        type="button"
                        onClick={() => setFilters({})}
                        className="btn-danger px-2 py-1 text-xs mr-2"
                      >
                        حذف همه فیلترها
                      </button>
                    )}
                  </>
                )}
              </td>
            </tr>
          )}
          {!draftActive && (loading || loadError) && <tr><td colSpan={COLUMNS.length + 1 + (groupMode ? 1 : 0)}>
            {loading ? <LoadingIndicator label="دریافت کارها" /> : <p role="alert" className="p-4 text-center text-red-800">{loadError}</p>}
          </td></tr>}
          {!loading && !loadError && visibleRows.map((t, i) => (
            <tr
              key={`${t.TaskID}-${t.AssetID ?? 0}-${t.SegNo ?? 0}-${i}`}
              onClick={() => onRowClick(t)}
              onDoubleClick={() => {
                const g = groupLabels[String(t.TaskID)];
                if (g && g.GroupID != null) { onGroupInfo && onGroupInfo(t); return; }
                if (onEdit) onEdit(t);
              }}
              className={[
                selectedTask?.TaskID === t.TaskID ? "task-row-selected" : "",
                t.MaintenancePlanID != null ? "maintenance-row" : "",
              ].filter(Boolean).join(" ")}
              style={{ cursor: "pointer" }}
            >
              {groupMode && (
                <td onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={selectedIds.includes(t.TaskID)}
                    onChange={() => onToggleSelect && onToggleSelect(t.TaskID)} />
                </td>
              )}
              <td>
                {(() => {
                  const g = groupLabels[String(t.TaskID)];
                  if (!g) return "-";
                  const count = Number(g.MemberCount || 0).toLocaleString("fa-IR");
                  return (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 text-teal-700 font-bold hover:underline text-right"
                      title="مشاهدهٔ اعضای گروه و مشخصات آن‌ها"
                      onClick={(e) => { e.stopPropagation(); onGroupInfo && onGroupInfo(t); }}
                    >
                      <span>{g.GroupID} - {g.Title}</span>
                      <span
                        className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-1.5 py-0.5 text-xs font-extrabold text-white shadow-sm whitespace-nowrap"
                        aria-label={`${count} عضو`}
                      >
                        👥 {count} عضو
                      </span>
                    </button>
                  );
                })()}
              </td>
              <td className="num-center">
                <TaskPurchaseTip taskId={t.TaskID} block>{startNumber + i + 1}</TaskPurchaseTip>
              </td>
              <td className="num-center">
                <Tip tip={`${submitTip(t)}\nاولویت: ${t.Priorities || "-"}`}>{t.TaskID}</Tip>
              </td>
              <td title={t.AssetID != null ? String(t.AssetID) : ""}>
                <Tip tip={assetSpec(t)}>{t.AssetName || "-"}</Tip>
              </td>
              <td className="num-center">{t.AssetNumber ?? "-"}</td>
              <td>{t.Building || "-"}</td>
              <td>{t.Block || "-"}</td>
              <td className="num-center">{t.Floor ?? "-"}</td>
              <td>{t.Entrance || "-"}</td>
              <td>{t.Location || "-"}</td>
              <td className="max-w-[220px]">
                <Tip tip={t.TaskTtl} block>
                  <div className="truncate">{t.MaintenancePlanID != null && (<span className="ml-1 inline-block rounded bg-indigo-600 px-1 text-[10px] font-bold text-white align-middle" title="کار نگهداشت پیشگیرانه (PM)">🛠️ PM</span>)}{Number(t.SegNo) > 1 ? `(ادامه، قطعه ${t.SegNo}) ` : ''}{t.TaskTtl}</div>
                </Tip>
              </td>
              <td className="max-w-[320px]">
                <Tip tip={t.Descriptions} block>
                  <div className="line-clamp-2">{t.Descriptions || "-"}</div>
                </Tip>
              </td>
              <td>{t.Priorities || "-"}</td>
              <td className="num-center">{Number(t.Complited) === 1 ? "اتمام" : "جاری"}</td>
              <td className="num-center">{fmtFa(t.DueDateTime)}</td>
              <td className="num-center">{fmtFa(t.EndDateTime)}</td>
              <td>
                <button
                  className="btn-primary px-2 py-1 text-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    onFolder && onFolder(t);
                  }}
                >
                  📁
                </button>
              </td>
              <td>
                <div className="row-actions">
                  {Number(t.Complited) !== 1 && (
                    <button
                      type="button"
                      className="row-action row-action-done"
                      title="اتمام کار"
                      onClick={(e) => {
                        e.stopPropagation();
                        onComplete(t.TaskID);
                      }}
                    >
                      ✔
                    </button>
                  )}
                  <button
                    type="button"
                    className="row-action row-action-copy"
                    title="کپی (ایجاد کار جدید برابر با این کار)"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCopy && onCopy(t);
                    }}
                  >
                    ⧉
                  </button>
                  {t.MaintenancePlanID != null && onPrintChecklist && (
                    <button
                      type="button"
                      className="row-action row-action-print"
                      title="چاپ چک‌لیست نگهداشت (A4)"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPrintChecklist(t);
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" /></svg>
                    </button>
                  )}
                  {groupLabels[String(t.TaskID)] && (
                    <button
                      type="button"
                      className="row-action row-action-group"
                      title={`اعضای گروه (${Number(groupLabels[String(t.TaskID)].MemberCount || 0).toLocaleString("fa-IR")} عضو)`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onGroupInfo && onGroupInfo(t);
                      }}
                    >
                      👥
                    </button>
                  )}
                  <button
                    type="button"
                    className="row-action row-action-edit"
                    title="ویرایش این کار"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit && onEdit(t);
                    }}
                  >
                    ✎
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {hasAnyFilter && (
        <div className="filter-summary">
          <span style={{ fontWeight: "bold" }}>فیلترهای فعال:</span>
          {Object.entries(filters)
            .filter(([, s]) => s != null)
            .map(([k, s]) => {
              const col = COLUMNS.find((c) => c.key === k);
              return (
                <span key={k} className="filter-chip">
                  {col ? col.label : k}: {s.size} انتخاب
                  <button type="button" onClick={() => clearFilter(k)}>
                    ✕
                  </button>
                </span>
              );
            })}
          <button
            type="button"
            onClick={() => setFilters({})}
            className="btn-danger px-2 py-1 text-xs"
          >
            حذف همه
          </button>
        </div>
      )}

      {menu &&
        menuCol &&
        createPortal(
          <div
            ref={menuPanelRef}
            className="col-menu"
            style={{ top: 8, left: 8, right: "auto", minWidth: 0, maxWidth: "calc(100vw - 16px)", overflowY: "auto", overflowX: "hidden" }}
            onClick={(e) => e.stopPropagation()}
          >
            {draftActive ? (
              <div className="col-menu-section">
                <div className="col-menu-title">
                  {menuCol.assignable
                    ? `انتخاب «${menuCol.label}» از کل دیتابیس`
                    : "این ستون برای پیش‌نویس قابل انتخاب نیست"}
                </div>
                {menuCol.assignable ? (
                  <>
                                     <input ref={menuSearchRef} className="col-menu-search" placeholder="تایپ = تیک‌زدن منطبق‌ها…" value={menuQuery} onChange={(e) => onSearchChange(e.target.value)} />
                    {menuError && <p role="alert" className="p-2 text-red-800">{menuError}</p>}
                    {menuLoading && (
                      <div className="col-menu-empty">
                        <LoadingIndicator label="دریافت گزینه‌های فیلتر" />
                      </div>
                    )}
                    {!menuLoading && !menuError && shownValues.length === 0 && (
                      <div className="col-menu-empty">گزینه‌ای یافت نشد</div>
                    )}
                    {!menuLoading && !menuError && (
                      <div className="col-menu-list">
                        {shownValues.map((v) => (
                          <button
                            key={v}
                            type="button"
                            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", textAlign: "right", maxWidth: "100%" }}
                            title={String(v)}
                            onClick={() => {
                              onDraftAssign(menuCol.key, v);
                              setMenu(null);
                            }}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="col-menu-empty">
                    الویت پس از ثبت کار (تکمیل ثبت) تنظیم می‌شود.
                  </div>
                )}
              </div>
            ) : (
              <>
                {forceStartAscending && menuCol.sortable && (
                  <div className="col-menu-section">
                    <div className="col-menu-title">ترتیب نتایج جستجو</div>
                    <div className="text-sm">زمان شروع صعودی در تمام صفحات</div>
                  </div>
                )}
                {forceTaskIdDescending && !forceStartAscending && menuCol.sortable && (
                  <div className="col-menu-section">
                    <div className="col-menu-title">ترتیب نتایج جستجو</div>
                    <div className="text-sm">کد کار نزولی در تمام صفحات</div>
                  </div>
                )}
                {menuCol.sortable && !forceTaskIdDescending && !forceStartAscending && (
                  <div className="col-menu-section">
                    <div className="col-menu-title">مرتب‌سازی</div>
                    <button
                      type="button"
                      onClick={() => toggleSort(menuCol.key)}
                    >
                      {sortKey === menuCol.key && sortDir === "asc"
                        ? "✓ "
                        : "   "}
                      صعودی
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSortKey(menuCol.key);
                        setSortDir("desc");
                      }}
                    >
                      {sortKey === menuCol.key && sortDir === "desc"
                        ? "✓ "
                        : "   "}
                      نزولی
                    </button>
                    {sortKey === menuCol.key && (
                      <button
                        type="button"
                        onClick={() => {
                          setSortKey(null);
                          setSortDir("asc");
                        }}
                      >
                        حذف مرتب‌سازی
                      </button>
                    )}
                  </div>
                )}
                {menuCol.filterable && (
                  <div className="col-menu-section">
                    <div className="col-menu-title">
                      فیلتر از کل دیتابیس ({menuValues ? menuValues.length : 0}{" "}
                      مقدار)
                    </div>
                    <input
                      ref={menuSearchRef}
                      className="col-menu-search"
                      placeholder="متن را بنویسید و اعمال فیلتر را بزنید…"
                      value={menuQuery}
                      disabled={menuLoading}
                      onChange={(e) => onSearchChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                        e.preventDefault();
                        e.stopPropagation();
                        applyStaged(menuCol.key);
                      }}
                    />
                    <label className="col-menu-item col-menu-selectall">
                      <input
                        type="checkbox"
                        checked={allChecked(menuCol.key)}
                        onChange={(e) =>
                          setAllChecked(menuCol.key, e.target.checked)
                        }
                      />
                      <span>{menuQuery ? "(انتخاب همهٔ نتایج جستجو)" : "(انتخاب همه)"}</span>
                    </label>
                    {menuError && <p role="alert" className="p-2 text-red-800">{menuError}</p>}
                    {menuLoading && (
                      <div className="col-menu-empty">
                        <LoadingIndicator label="دریافت گزینه‌های فیلتر" />
                      </div>
                    )}
                    {!menuLoading && !menuError && shownValues.length === 0 && (
                      <div className="col-menu-empty">گزینه‌ای مطابق متن پیدا نشد.</div>
                    )}
                    {!menuLoading && !menuError && (
                      <div className="col-menu-list">
                        {shownValues.map((v) => (
                          <label key={v} className="col-menu-item" style={{ alignItems: "flex-start", minWidth: 0 }}>
                            <input
                              type="checkbox"
                              style={{ flexShrink: 0, marginTop: 3 }}
                              checked={isChecked(menuCol.key, v)}
                              onChange={() => toggleFilterValue(menuCol.key, v)}
                            />
                            <span title={String(v)} style={{ minWidth: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "normal" }}>{v}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
            <div className="col-menu-footer">
              {menuCol.filterable ? (
                <>
                  <button type="button" className="col-menu-ok" disabled={menuLoading || !!menuError} onClick={() => applyStaged(menuCol.key)}>
                    اعمال فیلتر
                  </button>
                  <button type="button" className="col-menu-cancel" onClick={cancelMenu}>
                    انصراف
                  </button>
                </>
              ) : (
                <button type="button" className="col-menu-cancel" onClick={cancelMenu}>
                  بستن
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}

      {orbPanel?.numbers?.length > 0 &&
        orbAnchor &&
        createPortal(
          <div
            className={`device-orbs ${orbPanel.closing ? "closing" : ""}`}
            style={{ left: orbAnchor.left, top: orbAnchor.top }}
          >
            {orbPanel.numbers.map((n) => (
              <button
                key={n}
                type="button"
                className={`device-orb ${orbPanel.active === n ? "active" : ""}`}
                title={`کارهای ${orbPanel.label || "دستگاه"} شماره ${n}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOrbPick?.(n);
                }}
              >
                {n}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
