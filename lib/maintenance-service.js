import 'server-only';
import { query, runTransaction } from './db';
import { lockTaskSchedule, TaskGroupError } from './task-groups';
import { formatSqlDateTime, timeStr, nowWall, dbToWall } from './schedule-logic';
import { durationToStr } from './scheduler-logic';
import { scheduleWallMillis } from './task-group-schedule-core.mjs';
import { INTERVAL_UNITS, occurrenceWindow, parseDurationMinutes, parseChecklistText, checklistDescriptionText } from './maintenance-plan.mjs';

const NOT_INSTALLED_MSG = 'جدول نگهداری پیشگیرانه روی پایگاه داده ساخته نشده است؛ ابتدا فایل database/migrations/20261211_001_preventive_maintenance.sql را در SSMS روی پایگاه داده WorkDB اجرا کنید.';
async function assertMaintenanceSchema(exec) {
  const rows = await exec(`SELECT OBJECT_ID(N'dbo.MaintenancePlan_tbl', N'U') AS planId, OBJECT_ID(N'dbo.ChecklistTemplate_tbl', N'U') AS tplId, COL_LENGTH(N'dbo.Tsk_tbl', N'MaintenancePlanID') AS len`, []);
  if (!rows[0]?.planId || !rows[0]?.tplId || !rows[0]?.len) stop('MAINTENANCE_NOT_INSTALLED', NOT_INSTALLED_MSG, 503);
}

const stop = (code, message, status = 409) => { throw new TaskGroupError(code, message, status); };
const FIXED_PRIORITY = 'زمان انجام ثابت';
const wallOf = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

function normalizePlanBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 200) stop('INVALID_TITLE', 'عنوان وارسی باید بین ۱ تا ۲۰۰ نویسه باشد.', 400);
  const equipmentName = body.equipmentName == null ? null : String(body.equipmentName).trim() || null;
  if (equipmentName && equipmentName.length > 200) stop('INVALID_EQUIPMENT', 'نام تجهیز بیش از حد طولانی است.', 400);
  const description = body.description == null ? null : String(body.description) || null;
  const responsible = body.responsible == null ? null : String(body.responsible).trim() || null;
  if (responsible && responsible.length > 100) stop('INVALID_RESPONSIBLE', 'نام مسئول بیش از حد طولانی است.', 400);
  const intervalValue = Number(body.intervalValue);
  if (!Number.isSafeInteger(intervalValue) || intervalValue < 1 || intervalValue > 10000) stop('INVALID_INTERVAL', 'تناوب باید عدد صحیح بین ۱ تا ۱۰۰۰۰ باشد.', 400);
  const intervalUnit = String(body.intervalUnit || '');
  if (!INTERVAL_UNITS.includes(intervalUnit)) stop('INVALID_INTERVAL_UNIT', 'واحد تناوب باید روز، هفته، ماه یا سال باشد.', 400);
  let anchorMs;
  try { anchorMs = scheduleWallMillis(body.anchorStartLocal); }
  catch { stop('INVALID_TIME', 'زمان اولین شروع معتبر نیست.', 400); }
  let endMs = null;
  if (body.endDateLocal) {
    try { endMs = scheduleWallMillis(body.endDateLocal); }
    catch { stop('INVALID_TIME', 'زمان پایان برنامه معتبر نیست.', 400); }
    if (endMs < anchorMs) stop('INVALID_RANGE', 'زمان پایان برنامه نباید قبل از اولین شروع باشد.', 400);
  }
  const durationMinutes = body.durationMinutes !== undefined
    ? (Number.isSafeInteger(Number(body.durationMinutes)) && Number(body.durationMinutes) >= 1 && Number(body.durationMinutes) <= 43200 ? Number(body.durationMinutes) : null)
    : parseDurationMinutes(body.hours ?? 0, body.minutes ?? 0);
  if (!durationMinutes) stop('INVALID_DURATION', 'مدت انجام باید حداقل یک دقیقه باشد.', 400);
  const templateId = body.templateId == null || body.templateId === '' ? null : Number(body.templateId);
  if (templateId !== null && (!Number.isSafeInteger(templateId) || templateId < 1)) stop('INVALID_TEMPLATE', 'شناسهٔ چک‌لیست معتبر نیست.', 400);
  return { title, equipmentName, description, responsible, intervalValue, intervalUnit, anchorMs, endMs, durationMinutes, templateId };
}
function planFromRow(row) {
  if (!row) return null;
  return {
    PlanID: Number(row.PlanID), Title: row.Title, EquipmentName: row.EquipmentName ?? null,
    Description: row.Description ?? null, Responsible: row.Responsible ?? null,
    IntervalValue: Number(row.IntervalValue), IntervalUnit: row.IntervalUnit,
    intervalValue: Number(row.IntervalValue), intervalUnit: row.IntervalUnit, durationMinutes: Number(row.DurationMinutes), TemplateID: row.TemplateID == null ? null : Number(row.TemplateID),
    AnchorDueDateTime: row.AnchorDueDateTime instanceof Date ? dbToWall(row.AnchorDueDateTime) : String(row.AnchorDueDateTime).slice(0, 19).replace('T', ' '),
    EndDueDateTime: row.EndDueDateTime == null ? null : (row.EndDueDateTime instanceof Date ? dbToWall(row.EndDueDateTime) : String(row.EndDueDateTime).slice(0, 19).replace('T', ' ')),
    DurationMinutes: Number(row.DurationMinutes),
    IsActive: row.IsActive === true || Number(row.IsActive) === 1,
    anchorMs: row.AnchorDueDateTime instanceof Date ? row.AnchorDueDateTime.getTime() : scheduleWallMillis(row.AnchorDueDateTime),
    endMs: row.EndDueDateTime == null ? null : (row.EndDueDateTime instanceof Date ? row.EndDueDateTime.getTime() : scheduleWallMillis(row.EndDueDateTime)),
  };
}
async function loadPlan(tx, planId) {
  const rows = await tx(`/* maintenance:plan-load */ SELECT PlanID, Title, EquipmentName, Description, Responsible, IntervalValue, IntervalUnit, AnchorDueDateTime, EndDueDateTime, DurationMinutes, IsActive, TemplateID
    FROM dbo.MaintenancePlan_tbl WITH (UPDLOCK, HOLDLOCK) WHERE PlanID = ?`, [planId]);
  if (rows.length !== 1) stop('PLAN_NOT_FOUND', 'برنامهٔ نگهداری پیدا نشد.', 404);
  return planFromRow(rows[0]);
}
async function loadTemplate(tx, templateId) {
  const rows = await tx(`/* maintenance:template-load */ SELECT TemplateID, EquipmentType, Title, Description, IsActive
    FROM dbo.ChecklistTemplate_tbl WITH (UPDLOCK, HOLDLOCK) WHERE TemplateID = ?`, [templateId]);
  if (rows.length !== 1) stop('TEMPLATE_NOT_FOUND', 'چک‌لیست پیدا نشد.', 404);
  const items = await tx(`/* maintenance:template-items */ SELECT ItemID, TemplateID, Ordinal, ItemText, HoursText, Note
    FROM dbo.ChecklistItem_tbl WHERE TemplateID = ? ORDER BY Ordinal`, [templateId]);
  return {
    TemplateID: Number(rows[0].TemplateID), EquipmentType: rows[0].EquipmentType, Title: rows[0].Title,
    Description: rows[0].Description ?? null, IsActive: rows[0].IsActive === true || Number(rows[0].IsActive) === 1,
    items: (items || []).map(r => ({
      ItemID: r.ItemID, Ordinal: Number(r.Ordinal), ItemText: r.ItemText, HoursText: r.HoursText ?? null, Note: r.Note ?? null,
      ordinal: Number(r.Ordinal), text: r.ItemText, hoursText: r.HoursText ?? null, note: r.Note ?? null,
    })),
  };
}
async function generateOccurrenceTx(tx, plan, index, template = null) {
  const win = occurrenceWindow(plan, index);
  if (plan.endMs != null && win.startMs > plan.endMs) return null;
  let assets = [];
  if (template) {
    assets = await tx(`/* maintenance:assets */ SELECT AssetID, AssetName, AssetNumber FROM dbo.Asset_2_tbl
      WHERE LTRIM(RTRIM(AssetName)) = ? AND (IsActive IS NULL OR IsActive = 1) ORDER BY AssetID`, [template.EquipmentType]);
  }
  const now = nowWall();
  const startWall = wallOf(win.startMs), endWall = wallOf(win.endMs);
  const durStr = durationToStr(win.endMs - win.startMs);
  const descText = template ? checklistDescriptionText(template.items) : plan.Description;
  const targets = assets.length ? assets : [null];
  const taskIds = [];
  let createdAny = false;
  for (const asset of targets) {
    const key = asset ? `PM-${plan.PlanID}-${index}-${asset.AssetID}` : `PM-${plan.PlanID}-${index}`;
    const existing = await tx(`/* maintenance:occ-check */ SELECT TaskID FROM dbo.Tsk_tbl WHERE MaintenancePlanID = ? AND MaintenanceOccurrenceKey = ?`, [plan.PlanID, key]);
    if (existing.length) { taskIds.push(Number(existing[0].TaskID)); continue; }
    const title = asset ? `${template.Title} — ${asset.AssetName}${asset.AssetNumber != null ? ` (${asset.AssetNumber})` : ''}` : plan.Title;
    const inserted = await tx(`/* maintenance:task-insert */ INSERT INTO dbo.Tsk_tbl
        (TaskTtl, Submit_Date, Submit_Time, Descriptions, Priorities, tskType, IsConsiderableAction, Complited, fixedDueTime, Temporary, Durationtime, DueDateTime, EndDateTime, Due_Date, Due_Time, End_Date, End_Time, MaintenancePlanID, MaintenanceOccurrenceKey)
        OUTPUT INSERTED.TaskID
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [title, formatSqlDateTime(now), timeStr(now), descText, FIXED_PRIORITY, 'PM', plan.Responsible, 0, 1, 0, durStr,
       startWall, endWall, startWall, startWall.slice(11, 19), endWall, endWall.slice(11, 19), plan.PlanID, key]);
    if (inserted.length !== 1) stop('OCCURRENCE_WRITE_FAILED', 'ثبت رخداد نگهداری قابل تأیید نیست.');
    const taskId = Number(inserted[0].TaskID);
    await tx(`/* maintenance:time-insert */ INSERT INTO dbo.TimeDate_tbl
        (TaskID, Submit_Date, Submit_Time, Priorities, FixedDueTime, Durationtime, DueDateTime, EndDateTime)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [taskId, formatSqlDateTime(now), timeStr(now), FIXED_PRIORITY, 1, durStr, startWall, endWall]);
    taskIds.push(taskId);
    createdAny = true;
  }
  let groupId = null;
  if (createdAny && targets.length >= 2) {
    const g = await tx(`/* maintenance:group-insert */ INSERT INTO dbo.TaskGroup (Title) OUTPUT INSERTED.GroupID VALUES (?)`, [plan.Title]);
    if (g.length !== 1) stop('GROUP_WRITE_FAILED', 'ساخت گروه رخداد قابل تأیید نیست.');
    groupId = Number(g[0].GroupID);
    for (const taskId of taskIds) {
      const m = await tx(`/* maintenance:group-member */ INSERT INTO dbo.TaskGroupMember (GroupID, TaskID, SyncEnabled)
        OUTPUT INSERTED.GroupID, INSERTED.TaskID VALUES (?, ?, 1)`, [groupId, taskId]);
      if (m.length !== 1) stop('MEMBER_WRITE_FAILED', 'ثبت عضویت رخداد قابل تأیید نیست.');
    }
  }
  return { taskId: taskIds[0] ?? null, taskIds, groupId, created: createdAny, index, startLocal: startWall, endLocal: endWall };
}
export async function generateNextForTask(tx, taskId) {
  const cols = await tx(`SELECT COL_LENGTH(N'dbo.Tsk_tbl', N'MaintenancePlanID') AS len`, []);
  if (!cols[0]?.len) return null;
  const rows = await tx(`/* maintenance:task-plan */ SELECT MaintenancePlanID, MaintenanceOccurrenceKey FROM dbo.Tsk_tbl WITH (UPDLOCK, HOLDLOCK) WHERE TaskID = ?`, [taskId]);
  if (!rows.length || rows[0].MaintenancePlanID == null) return null;
  const planId = Number(rows[0].MaintenancePlanID);
  const match = String(rows[0].MaintenanceOccurrenceKey || '').match(/^PM-\d+-(\d+)(?:-(\d+))?$/);
  if (!match) return null;
  const index = Number(match[1]);
  if (match[2] !== undefined) {
    const rem = await tx(`/* maintenance:occ-remaining */ SELECT COUNT(*) AS c FROM dbo.Tsk_tbl WHERE MaintenancePlanID = ? AND MaintenanceOccurrenceKey LIKE ? AND Complited = 0`, [planId, `PM-${planId}-${index}-%`]);
    if (Number(rem[0]?.c || 0) > 0) return null;
  }
  const plan = await loadPlan(tx, planId);
  if (!plan.IsActive) return null;
  const template = plan.TemplateID ? await loadTemplate(tx, plan.TemplateID).catch(() => null) : null;
  return generateOccurrenceTx(tx, plan, index + 1, template);
}
export async function generateNextMaintenanceOccurrence(planIdValue) {
  const planId = Number(planIdValue);
  if (!Number.isSafeInteger(planId) || planId < 1) stop('INVALID_ID', 'شناسهٔ برنامه معتبر نیست.', 400);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    const plan = await loadPlan(tx, planId);
    if (!plan.IsActive) stop('PLAN_INACTIVE', 'برنامهٔ نگهداری غیرفعال است.', 409);
    const keyRows = await tx(`/* maintenance:occ-keys */ SELECT MaintenanceOccurrenceKey FROM dbo.Tsk_tbl WHERE MaintenancePlanID = ?`, [planId]);
    let maxIndex = -1;
    for (const r of keyRows || []) {
      const m = String(r.MaintenanceOccurrenceKey || '').match(/^PM-\d+-(\d+)(?:-\d+)?$/);
      if (m) maxIndex = Math.max(maxIndex, Number(m[1]));
    }
    const template = plan.TemplateID ? await loadTemplate(tx, plan.TemplateID) : null;
    const occ = await generateOccurrenceTx(tx, plan, maxIndex + 1, template);
    return { planId, occurrence: occ };
  });
}
export async function createMaintenancePlan(body) {
  const input = normalizePlanBody(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    await assertMaintenanceSchema(tx);
    const template = input.templateId ? await loadTemplate(tx, input.templateId) : null;
    const inserted = await tx(`/* maintenance:plan-insert */ INSERT INTO dbo.MaintenancePlan_tbl
        (Title, EquipmentName, Description, Responsible, IntervalValue, IntervalUnit, AnchorDueDateTime, EndDueDateTime, DurationMinutes, IsActive, TemplateID)
        OUTPUT INSERTED.PlanID VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [input.title, input.equipmentName, input.description, input.responsible, input.intervalValue, input.intervalUnit, wallOf(input.anchorMs), input.endMs == null ? null : wallOf(input.endMs), input.durationMinutes, input.templateId]);
    if (inserted.length !== 1) stop('PLAN_WRITE_FAILED', 'ثبت برنامهٔ نگهداری قابل تأیید نیست.');
    const planId = Number(inserted[0].PlanID);
    const plan = await loadPlan(tx, planId);
    const occurrence = await generateOccurrenceTx(tx, plan, 0, template);
    return { planId, occurrence, firstStartLocal: occurrence?.startLocal || null };
  });
}
export async function listMaintenancePlans() {
  await assertMaintenanceSchema(query);
  const rows = await query(`SELECT p.PlanID, p.Title, p.EquipmentName, p.Description, p.Responsible, p.IntervalValue, p.IntervalUnit, p.AnchorDueDateTime, p.EndDueDateTime, p.DurationMinutes, p.IsActive, p.TemplateID,
      (SELECT COUNT(*) FROM dbo.Tsk_tbl t WHERE t.MaintenancePlanID = p.PlanID) AS OccurrenceTaskCount
    FROM dbo.MaintenancePlan_tbl p ORDER BY p.AnchorDueDateTime, p.PlanID`);
  const keyRows = await query(`SELECT MaintenancePlanID, MaintenanceOccurrenceKey FROM dbo.Tsk_tbl WHERE MaintenancePlanID IS NOT NULL`);
  const indexesByPlan = new Map();
  for (const r of keyRows || []) {
    const m = String(r.MaintenanceOccurrenceKey || '').match(/^PM-\d+-(\d+)(?:-\d+)?$/);
    if (!m) continue;
    const pid = Number(r.MaintenancePlanID);
    if (!indexesByPlan.has(pid)) indexesByPlan.set(pid, new Set());
    indexesByPlan.get(pid).add(Number(m[1]));
  }
  return (rows || []).map(row => {
    const plan = planFromRow(row);
    const indexes = indexesByPlan.get(plan.PlanID) || new Set();
    const count = indexes.size;
    const nextIndex = indexes.size ? Math.max(...indexes) + 1 : 0;
    const next = plan.IsActive ? occurrenceWindow(plan, nextIndex) : null;
    const beyondEnd = next && plan.endMs != null && next.startMs > plan.endMs;
    return {
      PlanID: plan.PlanID, Title: plan.Title, EquipmentName: plan.EquipmentName, Description: plan.Description,
      Responsible: plan.Responsible, IntervalValue: plan.IntervalValue, IntervalUnit: plan.IntervalUnit,
      AnchorDueDateTime: plan.AnchorDueDateTime, EndDueDateTime: plan.EndDueDateTime, DurationMinutes: plan.DurationMinutes,
      IsActive: plan.IsActive, TemplateID: plan.TemplateID, OccurrenceCount: count,
      OccurrenceTaskCount: Number(row.OccurrenceTaskCount || 0),
      NextDueLocal: next && !beyondEnd ? wallOf(next.startMs) : null,
    };
  });
}

// ---------- Checklist templates (per equipment type) ----------
function normalizeTemplateBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const equipmentType = typeof body.equipmentType === 'string' ? body.equipmentType.trim() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!equipmentType || equipmentType.length > 200) stop('INVALID_EQUIPMENT_TYPE', 'نوع دستگاه را مشخص کنید.', 400);
  if (!title || title.length > 200) stop('INVALID_TITLE', 'عنوان چک‌لیست باید بین ۱ تا ۲۰۰ نویسه باشد.', 400);
  const description = body.description == null ? null : String(body.description) || null;
  const rawItems = body.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 500) stop('INVALID_ITEMS', 'دست‌کم یک مورد برای چک‌لیست ثبت کنید.', 400);
  const items = rawItems.map((it, i) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) stop('INVALID_ITEM', 'یکی از موارد چک‌لیست معتبر نیست.', 400);
    const text = String(it.text ?? it.ItemText ?? '').trim();
    if (!text) stop('INVALID_ITEM', 'متن یکی از موارد چک‌لیست خالی است.', 400);
    const hoursText = it.hoursText ?? it.HoursText ?? null;
    const note = it.note ?? it.Note ?? null;
    return { ordinal: i + 1, text, hoursText: hoursText ? String(hoursText).trim() || null : null, note: note ? String(note) : null };
  });
  return { equipmentType, title, description, items };
}
export async function listChecklistTemplates() {
  await assertMaintenanceSchema(query);
  const tpls = await query(`SELECT TemplateID, EquipmentType, Title, Description, IsActive FROM dbo.ChecklistTemplate_tbl ORDER BY EquipmentType, Title, TemplateID`);
  const items = await query(`SELECT ItemID, TemplateID, Ordinal, ItemText, HoursText, Note FROM dbo.ChecklistItem_tbl ORDER BY TemplateID, Ordinal`);
  const byTemplate = new Map();
  for (const r of items || []) {
    const tid = Number(r.TemplateID);
    if (!byTemplate.has(tid)) byTemplate.set(tid, []);
    byTemplate.get(tid).push({ ItemID: r.ItemID, Ordinal: Number(r.Ordinal), ItemText: r.ItemText, HoursText: r.HoursText ?? null, Note: r.Note ?? null, ordinal: Number(r.Ordinal), text: r.ItemText, hoursText: r.HoursText ?? null, note: r.Note ?? null });
  }
  return (tpls || []).map(r => ({
    TemplateID: Number(r.TemplateID), EquipmentType: r.EquipmentType, Title: r.Title, Description: r.Description ?? null,
    IsActive: r.IsActive === true || Number(r.IsActive) === 1, items: byTemplate.get(Number(r.TemplateID)) || [],
  }));
}
async function insertTemplateItems(tx, templateId, items) {
  for (const it of items) {
    await tx(`/* maintenance:item-insert */ INSERT INTO dbo.ChecklistItem_tbl (TemplateID, Ordinal, ItemText, HoursText, Note) VALUES (?, ?, ?, ?, ?)`,
      [templateId, it.ordinal, it.text, it.hoursText, it.note]);
  }
}
export async function createChecklistTemplate(body) {
  const input = normalizeTemplateBody(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    const inserted = await tx(`/* maintenance:template-insert */ INSERT INTO dbo.ChecklistTemplate_tbl (EquipmentType, Title, Description, IsActive)
      OUTPUT INSERTED.TemplateID VALUES (?, ?, ?, 1)`, [input.equipmentType, input.title, input.description]);
    if (inserted.length !== 1) stop('TEMPLATE_WRITE_FAILED', 'ثبت چک‌لیست قابل تأیید نیست.');
    const templateId = Number(inserted[0].TemplateID);
    await insertTemplateItems(tx, templateId, input.items);
    return { templateId };
  });
}
export async function updateChecklistTemplate(body) {
  const templateId = Number(body?.templateId);
  if (!Number.isSafeInteger(templateId) || templateId < 1) stop('INVALID_ID', 'شناسهٔ چک‌لیست معتبر نیست.', 400);
  const input = normalizeTemplateBody(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    await loadTemplate(tx, templateId);
    const touched = await tx(`/* maintenance:template-update */ UPDATE dbo.ChecklistTemplate_tbl SET EquipmentType = ?, Title = ?, Description = ?, ModifiedAt = SYSUTCDATETIME()
      OUTPUT INSERTED.TemplateID WHERE TemplateID = ?`, [input.equipmentType, input.title, input.description, templateId]);
    if (touched.length !== 1) stop('TEMPLATE_WRITE_FAILED', 'ویرایش چک‌لیست قابل تأیید نیست.');
    await tx(`/* maintenance:item-delete-all */ DELETE FROM dbo.ChecklistItem_tbl WHERE TemplateID = ?`, [templateId]);
    await insertTemplateItems(tx, templateId, input.items);
    return { templateId };
  });
}
export async function deleteChecklistTemplate(body) {
  const templateId = Number(body?.templateId);
  if (!Number.isSafeInteger(templateId) || templateId < 1) stop('INVALID_ID', 'شناسهٔ چک‌لیست معتبر نیست.', 400);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    await loadTemplate(tx, templateId);
    const used = await tx(`/* maintenance:template-used */ SELECT COUNT(*) AS c FROM dbo.MaintenancePlan_tbl WHERE TemplateID = ?`, [templateId]);
    if (Number(used[0]?.c || 0) > 0) stop('TEMPLATE_IN_USE', 'این چک‌لیست در برنامهٔ نگهداری استفاده شده است؛ ابتدا آن برنامه‌ها را حذف کنید.', 409);
    await tx(`/* maintenance:item-delete-all */ DELETE FROM dbo.ChecklistItem_tbl WHERE TemplateID = ?`, [templateId]);
    const done = await tx(`/* maintenance:template-delete */ DELETE FROM dbo.ChecklistTemplate_tbl OUTPUT DELETED.TemplateID WHERE TemplateID = ?`, [templateId]);
    if (done.length !== 1) stop('TEMPLATE_WRITE_FAILED', 'حذف چک‌لیست قابل تأیید نیست.');
    return { templateId, deleted: true };
  });
}
export async function importChecklistTemplate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const items = parseChecklistText(body.text || '');
  if (!items.length) stop('INVALID_FILE', 'از فایل هیچ ردیف معتبری از موارد چک‌لیست خوانده نشد.', 400);
  return createChecklistTemplate({ equipmentType: body.equipmentType, title: body.title, description: body.description, items });
}
