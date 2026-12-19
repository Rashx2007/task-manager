// app/api/search/route.js
import { NextResponse } from "next/server";
import { query } from "@/lib/db";

const has = (s) => s !== undefined && s !== null && String(s).trim() !== "";
const toEn = (s) =>
  String(s)
    .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .trim();

// شرح مؤثر کار: متن جدیدترین ردیف پیگیری همان کار، وگرنه شرح ذخیره‌شده.
const EFFECTIVE_DESC = `COALESCE((SELECT TOP (1) f.Description FROM Follow_tbl f WHERE f.TaskID = tsk.TaskID ORDER BY f.DueDateTime DESC, f.FollowID DESC), tsk.Descriptions)`;

// ✅ تاریخ امن: اگر قابل تجزیه بود Date (بدون تبدیل متنی)، وگرنه TRY_CAST
const dateCond = (col, v, endOfDay) => {
  const d = new Date(v);
  if (!isNaN(d.getTime())) {
    if (endOfDay) d.setHours(23, 59, 59, 997);
    else d.setHours(0, 0, 0, 0);
    return { sql: `${col} ${endOfDay ? "<=" : ">="} ?`, val: d };
  }
  return { sql: `${col} ${endOfDay ? "<=" : ">="} TRY_CAST(? AS DATETIME)`, val: String(v) };
};

export async function POST(request) {
  try {
    const b = await request.json();
    const c = [];
    const params = [];

    const byId = has(b.taskID);
    if (byId) {
      c.push(`tsk.TaskID = TRY_CAST(? AS INT)`);
      params.push(toEn(b.taskID));
    }

    // ✅ شماره درخواست/ثبت: ستون عددی با TRY_CAST روی پارامتر؛ ستون رشته‌ای با مقایسهٔ متنی + جستجوی جزئی
    if (has(b.requestNumber)) {
      const v = toEn(b.requestNumber);
      c.push(
        `(pur.RequestNumber = TRY_CAST(? AS INT) OR pur.RegisterNumber = ? OR pur.RegisterNumber LIKE '%' + ? + '%')`,
      );
      params.push(v, v, v);
    }

    // ✅ کد اموال رشته‌ای است؛ هرگز Number نکنید
    if (has(b.propertyCode)) {
      c.push(`asset.PropertyCode = ?`);
      params.push(toEn(b.propertyCode));
    }

    if (has(b.subject)) { c.push(`tsk.TaskTtl LIKE N'%' + ? + '%'`); params.push(String(b.subject)); }
    if (has(b.description)) { c.push(`${EFFECTIVE_DESC} LIKE N'%' + ? + '%'`); params.push(String(b.description)); }
    if (has(b.assetName)) { c.push(`asset.AssetName LIKE N'%' + ? + '%'`); params.push(String(b.assetName)); }
    if (has(b.building)) { c.push(`asset.Building LIKE N'%' + ? + '%'`); params.push(String(b.building)); }
    if (has(b.block)) { c.push(`asset.Block LIKE N'%' + ? + '%'`); params.push(String(b.block)); }
    if (has(b.floor)) { c.push(`CAST(asset.Floor AS NVARCHAR(10)) LIKE N'%' + ? + '%'`); params.push(toEn(b.floor)); }
    if (has(b.entrance)) { c.push(`asset.Entrance LIKE N'%' + ? + '%'`); params.push(String(b.entrance)); }
    if (has(b.location)) { c.push(`asset.Location LIKE N'%' + ? + '%'`); params.push(String(b.location)); }
    if (has(b.assetNumber)) { c.push(`asset.AssetNumber = TRY_CAST(? AS INT)`); params.push(toEn(b.assetNumber)); }
    if (has(b.mechSystem)) { c.push(`asset.MechSystem LIKE N'%' + ? + '%'`); params.push(String(b.mechSystem)); }
    if (has(b.specifications)) { c.push(`asset.Specifications LIKE N'%' + ? + '%'`); params.push(String(b.specifications)); }

    if (b.unfinished === true && !byId) c.push(`tsk.Complited = 0`);

    if (!byId) {
      if (b.status === "current") c.push(`tsk.Complited = 0`);
      else if (b.status === "completed") c.push(`tsk.Complited = 1`);
      if (has(b.start)) { const dc = dateCond("TD.DueDateTime", b.start, false); c.push(dc.sql); params.push(dc.val); }
      if (has(b.end)) { const dc = dateCond("TD.DueDateTime", b.end, true); c.push(dc.sql); params.push(dc.val); }
    }

    const where = c.length ? "WHERE " + c.join(" AND ") : "";
    // در جستجوی ناتمام‌ها قطعه‌های ۲+ کارهای تقسیم‌شده هم ردیف جدا می‌شوند
    let tdSrc = 'TimeDate_tbl';
    let segCol = 'CAST(NULL AS int) AS SegNo';
    if (b.unfinished === true && !byId) {
      const seg = await query(`SELECT OBJECT_ID(N'dbo.TaskSegment_tbl') AS id`).catch(() => []);
      if (seg[0]?.id != null) {
        tdSrc = `(SELECT TaskID, Submit_Date, Priorities, DueDateTime, EndDateTime, 1 AS SegNo FROM TimeDate_tbl
          UNION ALL SELECT s.TaskID, t.Submit_Date, t.Priorities, s.DueDateTime, s.EndDateTime, s.SegNo FROM TaskSegment_tbl s JOIN TimeDate_tbl t ON t.TaskID = s.TaskID)`;
        segCol = 'TD.SegNo';
      }
    }
    let maintCol = 'CAST(NULL AS int) AS MaintenancePlanID';
    try {
      const mc = await query(`SELECT COL_LENGTH(N'dbo.Tsk_tbl', N'MaintenancePlanID') AS len`).catch(() => []);
      if (mc[0]?.len != null) maintCol = 'tsk.MaintenancePlanID';
    } catch {}
    const rows = await query(
      `SELECT DISTINCT tsk.TaskID, ${segCol}, ${maintCol}, atk.AssetID, asset.AssetName, asset.AssetNumber, asset.Building,
              asset.Block, asset.Floor, asset.Entrance, asset.Location, asset.MechSystem,
              tsk.TaskTtl, ${EFFECTIVE_DESC} AS Descriptions, tsk.Complited, TD.Priorities,
              TD.Submit_Date, TD.DueDateTime, TD.EndDateTime,
              pur.RequestNumber, pur.RegisterNumber, pur.Buyer, pur.Status
       FROM Tsk_tbl tsk
       LEFT JOIN Asset_Task_tbl atk ON tsk.TaskID = atk.TaskID
       LEFT JOIN Asset_2_tbl asset ON atk.AssetID = asset.AssetID
       LEFT JOIN ${tdSrc} TD ON TD.TaskID = tsk.TaskID
       LEFT JOIN Purchase_Request_tbl pur ON pur.TaskID = tsk.TaskID
       ${where}
       ORDER BY tsk.TaskID DESC`,
      params,
    );
    if (b.unfinished === true && !byId) {
      // مرتب‌سازی بر اساس زمان شروع؛ بدون زمان در انتها (DISTINCT اجازهٔ CASE در ORDER BY نمی‌دهد)
      const t = (r) => (r.DueDateTime ? new Date(r.DueDateTime).getTime() : Infinity);
      rows.sort((x, y) => (t(x) === t(y) ? Number(x.TaskID) - Number(y.TaskID) : t(x) < t(y) ? -1 : 1));
    }
    return NextResponse.json({ success: true, data: rows });
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}