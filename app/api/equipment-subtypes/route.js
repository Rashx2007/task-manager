// app/api/equipment-subtypes/route.js
// ثبت و خواندن زیرنوع دستگاه‌ها؛ هر زیرنوع به نوع دستگاه اصلی (Asset_2_tbl.AssetName) وابسته است.
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { TaskGroupError } from '@/lib/task-groups';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET() {
  try {
    const rows = await query(`SELECT SubtypeID, EquipmentType, Title, IsActive FROM dbo.EquipmentSubtype_tbl ORDER BY EquipmentType, Title`, []);
    return reply({ success: true, data: (rows || []).map((r) => ({ SubtypeID: Number(r.SubtypeID), EquipmentType: r.EquipmentType, Title: r.Title, IsActive: r.IsActive === true || Number(r.IsActive) === 1 })) });
  } catch (e) {
    console.error('[equipment-subtypes] GET', e);
    return reply({ success: false, error: 'دریافت زیرنوع‌های دستگاه انجام نشد؛ ابتدا مهاجرت جدول زیرنوع‌ها را اجرا کنید.' }, 500);
  }
}

export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return reply({ success: false, error: 'بدنهٔ درخواست معتبر نیست.' }, 400); }
  const action = body?.action || 'create';
  try {
    if (action === 'create') {
      const equipmentType = String(body?.equipmentType || '').trim();
      const title = String(body?.title || '').trim();
      if (!equipmentType || equipmentType.length > 200) return reply({ success: false, error: 'نوع دستگاه اصلی را مشخص کنید.' }, 400);
      if (!title || title.length > 100) return reply({ success: false, error: 'عنوان زیرنوع را مشخص کنید (حداکثر ۱۰۰ نویسه).' }, 400);
      const dup = await query(`SELECT COUNT(*) AS c FROM dbo.EquipmentSubtype_tbl WHERE EquipmentType = ? AND Title = ?`, [equipmentType, title]);
      if (Number(dup[0]?.c || 0) > 0) return reply({ success: false, error: 'این زیرنوع برای این نوع دستگاه قبلاً ثبت شده است.' }, 409);
      const inserted = await query(`INSERT INTO dbo.EquipmentSubtype_tbl (EquipmentType, Title, IsActive) OUTPUT INSERTED.SubtypeID VALUES (?, ?, 1)`, [equipmentType, title]);
      return reply({ success: true, data: { SubtypeID: Number(inserted[0].SubtypeID), EquipmentType: equipmentType, Title: title, IsActive: true } });
    }
    if (action === 'rename') {
      const id = Number(body?.subtypeId);
      const title = String(body?.title || '').trim();
      if (!Number.isSafeInteger(id) || id < 1) return reply({ success: false, error: 'شناسهٔ زیرنوع معتبر نیست.' }, 400);
      if (!title || title.length > 100) return reply({ success: false, error: 'عنوان زیرنوع را مشخص کنید.' }, 400);
      const rows = await query(`SELECT SubtypeID, EquipmentType, Title FROM dbo.EquipmentSubtype_tbl WHERE SubtypeID = ?`, [id]);
      if (!rows.length) return reply({ success: false, error: 'زیرنوع پیدا نشد.' }, 404);
      const old = rows[0];
      if (old.Title !== title) {
        const dup = await query(`SELECT COUNT(*) AS c FROM dbo.EquipmentSubtype_tbl WHERE EquipmentType = ? AND Title = ? AND SubtypeID <> ?`, [old.EquipmentType, title, id]);
        if (Number(dup[0]?.c || 0) > 0) return reply({ success: false, error: 'این زیرنوع برای این نوع دستگاه قبلاً ثبت شده است.' }, 409);
        await query(`UPDATE dbo.EquipmentSubtype_tbl SET Title = ?, ModifiedAt = SYSUTCDATETIME() WHERE SubtypeID = ?`, [title, id]);
        // نام تازه روی دستگاه‌ها، چک‌لیست‌ها و برنامه‌های همان نوع هم اعمال می‌شود.
        await query(`UPDATE dbo.Asset_2_tbl SET Subtype = ? WHERE LTRIM(RTRIM(AssetName)) = ? AND LTRIM(RTRIM(ISNULL(Subtype, N''))) = ?`, [title, old.EquipmentType, old.Title]);
        await query(`UPDATE dbo.ChecklistTemplate_tbl SET EquipmentSubtype = ? WHERE LTRIM(RTRIM(EquipmentType)) = ? AND LTRIM(RTRIM(EquipmentSubtype)) = ?`, [title, old.EquipmentType, old.Title]);
        await query(`UPDATE dbo.MaintenancePlan_tbl SET EquipmentSubtype = ? WHERE LTRIM(RTRIM(EquipmentName)) = ? AND LTRIM(RTRIM(EquipmentSubtype)) = ?`, [title, old.EquipmentType, old.Title]);
      }
      return reply({ success: true, data: { SubtypeID: id, EquipmentType: old.EquipmentType, Title: title } });
    }
    if (action === 'delete') {
      const id = Number(body?.subtypeId);
      if (!Number.isSafeInteger(id) || id < 1) return reply({ success: false, error: 'شناسهٔ زیرنوع معتبر نیست.' }, 400);
      const rows = await query(`SELECT SubtypeID, EquipmentType, Title FROM dbo.EquipmentSubtype_tbl WHERE SubtypeID = ?`, [id]);
      if (!rows.length) return reply({ success: false, error: 'زیرنوع پیدا نشد.' }, 404);
      const r = rows[0];
      const used = await query(`SELECT (SELECT COUNT(*) FROM dbo.Asset_2_tbl WHERE LTRIM(RTRIM(AssetName)) = ? AND LTRIM(RTRIM(ISNULL(Subtype, N''))) = ?) + (SELECT COUNT(*) FROM dbo.ChecklistTemplate_tbl WHERE LTRIM(RTRIM(EquipmentType)) = ? AND LTRIM(RTRIM(EquipmentSubtype)) = ?) + (SELECT COUNT(*) FROM dbo.MaintenancePlan_tbl WHERE LTRIM(RTRIM(EquipmentName)) = ? AND LTRIM(RTRIM(EquipmentSubtype)) = ?) AS c`, [r.EquipmentType, r.Title, r.EquipmentType, r.Title, r.EquipmentType, r.Title]);
      if (Number(used[0]?.c || 0) > 0) return reply({ success: false, error: 'این زیرنوع در دستگاه‌ها، چک‌لیست‌ها یا برنامه‌ها استفاده شده است و حذف نمی‌شود.' }, 409);
      await query(`DELETE FROM dbo.EquipmentSubtype_tbl WHERE SubtypeID = ?`, [id]);
      return reply({ success: true, data: { subtypeId: id, deleted: true } });
    }
    return reply({ success: false, error: 'نوع عملیات معتبر نیست.' }, 400);
  } catch (e) {
    if (e instanceof TaskGroupError) return reply({ success: false, error: e.message }, e.status);
    console.error('[equipment-subtypes] POST', e);
    return reply({ success: false, error: e?.message || 'عملیات زیرنوع دستگاه انجام نشد.' }, 500);
  }
}
