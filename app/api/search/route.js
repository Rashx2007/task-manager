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
// مقایسهٔ متنی که به نیم‌فاصله (و فاصله) حساس نیست؛ «فن کویل» همان «فن‌کویل» را پیدا می‌کند.
const stripZwnjSql = (expr) => `REPLACE(REPLACE(REPLACE(${expr}, NCHAR(8204), N''), NCHAR(8206), N''), N' ', N'')`;
const textCond = (col, value) => ({
  sql: `(${col} LIKE N'%' + ? + N'%' OR ${stripZwnjSql(col)} LIKE N'%' + ${stripZwnjSql('?')} + N'%')`,
  val: String(value),
});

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

    if (has(b.subject)) { const tc = textCond(`tsk.TaskTtl`, String(b.subject)); c.push(tc.sql); params.push(tc.val, tc.val); }
    if (has(b.description)) { const tc = textCond(`${EFFECTIVE_DESC}`, String(b.description)); c.push(tc.sql); params.push(tc.val, tc.val); }
    if (has(b.assetName)) { const tc = textCond(`asset.AssetName`, String(b.assetName)); c.push(tc.sql); params.push(tc.val, tc.val); }
    if (has(b.building)) { const tc = textCond(`asset.Building`, String(b.building)); c.push(tc.sql); params.push(tc.val, tc.val); }
    if (has(b.block)) { const tc = textCond(`asset.Block`, String(b.block)); c.push(tc.sql); params.push(tc.val, tc.val); }
    if (has(b.floor)) { const tc = textCond(`CAST(asset.Floor AS NVARCHAR(10))`, toEn(b.floor)); c.push(tc.sql); params.push(tc.val, tc.val); }
    if (has(b.entrance)) { const tc = textCond(`asset.Entrance`, String(b.entrance)); c.push(tc.sql); params.push(tc.val, tc.val); }
    if (has(b.location)) { const tc = textCond(`asset.Location`, String(b.location)); c.push(tc.sql); params.push(tc.val, tc.val); }
    if (has(b.assetNumber)) { c.push(`asset.AssetNumber = TRY_CAST(? AS INT)`); params.push(toEn(b.assetNumber)); }
    if (has(b.mechSystem)) { const tc = textCond(`asset.MechSystem`, String(b.mechSystem)); c.push(tc.sql); params.push(tc.val, tc.val); }
    if (has(b.specifications)) { const tc = textCond(`asset.Specifications`, String(b.specifications)); c.push(tc.sql); params.push(tc.val, tc.val); }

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