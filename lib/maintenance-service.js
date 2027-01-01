import 'server-only';
import { query, runTransaction } from './db';
import { lockTaskSchedule, TaskGroupError } from './task-groups';
import { formatSqlDateTime, timeStr, nowWall, dbToWall } from './schedule-logic';
import { durationToStr } from './scheduler-logic';
import { scheduleWallMillis } from './task-group-schedule-core.mjs';
import { parseSeasonMonthDay, seasonRangeLabel } from './maintenance-season.mjs';
import { INTERVAL_UNITS, NO_SUBTYPE_LABEL, GROUP_SCOPES, normalizeGroupScope, groupAssetsBy, occurrenceWindow, parseDurationMinutes, parseChecklistText, checklistDescriptionText, validateIntervalValue, buildChecklistTitle, buildMaintenanceGroupTitle, isNonWorkDateMs } from './maintenance-plan.mjs';

const NOT_INSTALLED_MSG = 'جدول‌های نگهداشت پیشگیرانه روی پایگاه داده ساخته نشده‌اند یا نسخهٔ آن‌ها قدیمی است؛ ابتدا فایل database/migrations/20261211_001_preventive_maintenance.sql را در SSMS روی پایگاه داده WorkDB اجرا کنید.';
async function assertMaintenanceSchema(exec) {
  const rows = await exec(`SELECT OBJECT_ID(N'dbo.MaintenancePlan_tbl', N'U') AS planId, OBJECT_ID(N'dbo.ChecklistTemplate_tbl', N'U') AS tplId, COL_LENGTH(N'dbo.Tsk_tbl', N'MaintenancePlanID') AS len, COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'AssetID') AS planAssetId, COL_LENGTH(N'dbo.ChecklistTemplate_tbl', N'IntervalValue') AS tplIntervalValue, COL_LENGTH(N'dbo.ChecklistTemplate_tbl', N'IntervalUnit') AS tplIntervalUnit, COL_LENGTH(N'dbo.ChecklistTemplate_tbl', N'DurationMinutes') AS tplDuration, OBJECT_ID(N'dbo.MaintenanceHoliday_tbl', N'U') AS holId, COL_LENGTH(N'dbo.ChecklistItem_tbl', N'ParameterName') AS itemParamName, COL_LENGTH(N'dbo.ChecklistItem_tbl', N'ParameterValue') AS itemParamValue, COL_LENGTH(N'dbo.Asset_2_tbl', N'Subtype') AS assetSubtype, COL_LENGTH(N'dbo.ChecklistTemplate_tbl', N'EquipmentSubtype') AS tplSubtype, COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'EquipmentSubtype') AS planSubtype, OBJECT_ID(N'dbo.EquipmentSubtype_tbl', N'U') AS subtypeTblId, COL_LENGTH(N'dbo.ChecklistItem_tbl', N'ParameterType') AS itemParamType, COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'SeasonStartMonthDay') AS planSeasonStart, COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'SeasonEndMonthDay') AS planSeasonEnd, COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'SeasonLastWorkDate') AS planSeasonLast, COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'SeasonEnabled') AS planSeasonEnabled, COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'GroupScope') AS planGroupScope, COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'IndependentFollowUp') AS planIndepFollowUp`, []);
  if (!rows[0]?.planId || !rows[0]?.tplId || !rows[0]?.len || !rows[0]?.planAssetId || !rows[0]?.tplIntervalValue || !rows[0]?.tplIntervalUnit || !rows[0]?.tplDuration || !rows[0]?.holId || !rows[0]?.itemParamName || !rows[0]?.itemParamValue || !rows[0]?.assetSubtype || !rows[0]?.tplSubtype || !rows[0]?.planSubtype || !rows[0]?.subtypeTblId || !rows[0]?.itemParamType || !rows[0]?.planSeasonStart || !rows[0]?.planSeasonEnd || !rows[0]?.planSeasonLast || !rows[0]?.planSeasonEnabled || !rows[0]?.planGroupScope || !rows[0]?.planIndepFollowUp) stop('MAINTENANCE_NOT_INSTALLED', NOT_INSTALLED_MSG, 503);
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
  const equipmentSubtype = body.equipmentSubtype == null ? '' : String(body.equipmentSubtype).trim();
  if (equipmentSubtype.length > 100) stop('INVALID_SUBTYPE', 'زیرنوع دستگاه بیش از حد طولانی است.', 400);
  const description = body.description == null ? null : String(body.description) || null;
  const responsible = body.responsible == null ? null : String(body.responsible).trim() || null;
  if (responsible && responsible.length > 100) stop('INVALID_RESPONSIBLE', 'نام مسئول بیش از حد طولانی است.', 400);
  const intervalUnit = String(body.intervalUnit || '');
  if (!INTERVAL_UNITS.includes(intervalUnit)) stop('INVALID_INTERVAL_UNIT', 'واحد تناوب باید ساعت، روز، هفته، ماه یا سال باشد.', 400);
  const intervalValue = validateIntervalValue(body.intervalValue, intervalUnit);
  if (intervalValue === null) stop('INVALID_INTERVAL', 'مقدار تناوب برای واحد انتخاب‌شده معتبر نیست (ساعت: ۰٫۵ تا ۲۴، روز: ۱ تا ۳۱، هفته: ۱ تا ۴، ماه: ۱ تا ۱۲، سال: ۱ تا ۵).', 400);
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
  // مدت کارهای برخاسته از برنامه همیشه هنگام ثبت برنامه از کاربر گرفته می‌شود و اجباری است؛
  // مدت انجامِ خودِ چک‌لیست فقط برآورد همان چک‌لیست است و برای کارها استفادهٔ اجباری ندارد.
  if (!durationMinutes) stop('INVALID_DURATION', 'مدت انجام کار نگهداشت را مشخص کنید؛ مدت باید دست‌کم یک دقیقه باشد.', 400);
  const templateId = body.templateId == null || body.templateId === '' ? null : Number(body.templateId);
  if (templateId !== null && (!Number.isSafeInteger(templateId) || templateId < 1)) stop('INVALID_TEMPLATE', 'شناسهٔ چک‌لیست معتبر نیست.', 400);
  const assetId = body.assetId == null || body.assetId === '' ? null : Number(body.assetId);
  if (assetId !== null && (!Number.isSafeInteger(assetId) || assetId < 1)) stop('INVALID_ASSET', 'شناسهٔ تجهیز معتبر نیست.', 400);
  const isActive = body.isActive === undefined ? undefined : (body.isActive === true || Number(body.isActive) === 1);
  // سازوکار فصلی: بازهٔ کاری سالانه (ماه/روز شمسی) و «آخرین روز کار» ثبت‌شدهٔ فصل جاری.
  const seasonEnabledInput = body.seasonEnabled === undefined ? undefined : (body.seasonEnabled === true || Number(body.seasonEnabled) === 1);
  let seasonStart = null, seasonEnd = null;
  if (body.seasonStart || body.seasonEnd) {
    const s = parseSeasonMonthDay(body.seasonStart), e = parseSeasonMonthDay(body.seasonEnd);
    if (!s || !e) stop('INVALID_SEASON', 'بازهٔ فصلی باید با ماه و روز شمسی (مثل 02/01) وارد شود.', 400);
    if (s.month === e.month && s.day === e.day) stop('INVALID_SEASON', 'شروع و پایان فصل نمی‌توانند یکی باشند.', 400);
    seasonStart = `${String(s.month).padStart(2, '0')}/${String(s.day).padStart(2, '0')}`;
    seasonEnd = `${String(e.month).padStart(2, '0')}/${String(e.day).padStart(2, '0')}`;
  }
  let seasonLastWorkDate = null;
  if (body.seasonLastWorkDate) {
    const m = String(body.seasonLastWorkDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) stop('INVALID_SEASON', 'تاریخ آخرین روز کار معتبر نیست.', 400);
    seasonLastWorkDate = `${m[1]}-${m[2]}-${m[3]}`;
  }
  const rawScope = body.groupScope == null ? '' : String(body.groupScope).trim();
  if (rawScope && !GROUP_SCOPES.includes(rawScope)) stop('INVALID_GROUP_SCOPE', 'مبنای گروه‌بندی کارها معتبر نیست.', 400);
  const groupScope = rawScope || null;
  const independentFollowUp = body.independentFollowUp === undefined ? null : (body.independentFollowUp === true || Number(body.independentFollowUp) === 1);
  return { title, equipmentName, equipmentSubtype, description, responsible, intervalValue, intervalUnit, anchorMs, endMs, durationMinutes, templateId, assetId, isActive, seasonEnabled: seasonEnabledInput, seasonStart, seasonEnd, seasonLastWorkDate, groupScope, independentFollowUp };
}
// فصل وقتی فعال است که هر دو سر بازه مشخص باشند و کاربر آن را خاموش نکرده باشد.
function seasonEnabledFor(input, fallback = false) {
  if (input.seasonEnabled === false) return false;
  if (input.seasonStart && input.seasonEnd) return true;
  return input.seasonEnabled === true ? fallback === true : false;
}
function planFromRow(row) {
  if (!row) return null;
  return {
    PlanID: Number(row.PlanID), Title: row.Title, EquipmentName: row.EquipmentName ?? null,
    EquipmentSubtype: row.EquipmentSubtype ?? null, equipmentSubtype: row.EquipmentSubtype ?? null,
    Description: row.Description ?? null, Responsible: row.Responsible ?? null,
    IntervalValue: Number(row.IntervalValue), IntervalUnit: row.IntervalUnit,
    intervalValue: Number(row.IntervalValue), intervalUnit: row.IntervalUnit, durationMinutes: Number(row.DurationMinutes), TemplateID: row.TemplateID == null ? null : Number(row.TemplateID),
    AssetID: row.AssetID == null ? null : Number(row.AssetID), assetId: row.AssetID == null ? null : Number(row.AssetID),
    AnchorDueDateTime: row.AnchorDueDateTime instanceof Date ? dbToWall(row.AnchorDueDateTime) : String(row.AnchorDueDateTime).slice(0, 19).replace('T', ' '),
    EndDueDateTime: row.EndDueDateTime == null ? null : (row.EndDueDateTime instanceof Date ? dbToWall(row.EndDueDateTime) : String(row.EndDueDateTime).slice(0, 19).replace('T', ' ')),
    DurationMinutes: Number(row.DurationMinutes),
    IsActive: row.IsActive === true || Number(row.IsActive) === 1,
    SeasonEnabled: row.SeasonEnabled === true || Number(row.SeasonEnabled) === 1,
    SeasonStartMonthDay: row.SeasonStartMonthDay ?? null,
    SeasonEndMonthDay: row.SeasonEndMonthDay ?? null,
    seasonEnabled: row.SeasonEnabled === true || Number(row.SeasonEnabled) === 1,
    seasonStart: (row.SeasonEnabled === true || Number(row.SeasonEnabled) === 1) ? (row.SeasonStartMonthDay ?? null) : null,
    seasonEnd: (row.SeasonEnabled === true || Number(row.SeasonEnabled) === 1) ? (row.SeasonEndMonthDay ?? null) : null,
    seasonLastWorkMs: row.SeasonLastWorkDate == null ? null : scheduleWallMillis(typeof row.SeasonLastWorkDate === 'string' ? row.SeasonLastWorkDate.slice(0, 10) : row.SeasonLastWorkDate instanceof Date ? row.SeasonLastWorkDate.toISOString().slice(0, 10) : String(row.SeasonLastWorkDate).slice(0, 10)),
    seasonLastWorkDate: row.SeasonLastWorkDate == null ? null : (row.SeasonLastWorkDate instanceof Date ? row.SeasonLastWorkDate.toISOString().slice(0, 10) : String(row.SeasonLastWorkDate).slice(0, 10)),
    GroupScope: normalizeGroupScope(row.GroupScope),
    groupScope: normalizeGroupScope(row.GroupScope),
    IndependentFollowUp: row.IndependentFollowUp === true || Number(row.IndependentFollowUp) === 1,
    independentFollowUp: row.IndependentFollowUp === true || Number(row.IndependentFollowUp) === 1,
    seasonLabel: ((row.SeasonEnabled === true || Number(row.SeasonEnabled) === 1)) ? seasonRangeLabel({ seasonStart: row.SeasonStartMonthDay, seasonEnd: row.SeasonEndMonthDay }) : '',
    anchorMs: row.AnchorDueDateTime instanceof Date ? row.AnchorDueDateTime.getTime() : scheduleWallMillis(row.AnchorDueDateTime),
    endMs: row.EndDueDateTime == null ? null : (row.EndDueDateTime instanceof Date ? row.EndDueDateTime.getTime() : scheduleWallMillis(row.EndDueDateTime)),
  };
}
async function loadPlan(tx, planId) {
  const rows = await tx(`/* maintenance:plan-load */ SELECT PlanID, Title, EquipmentName, EquipmentSubtype, Description, Responsible, IntervalValue, IntervalUnit, AnchorDueDateTime, EndDueDateTime, DurationMinutes, IsActive, TemplateID, AssetID, SeasonEnabled, SeasonStartMonthDay, SeasonEndMonthDay, SeasonLastWorkDate, GroupScope, IndependentFollowUp
    FROM dbo.MaintenancePlan_tbl WITH (UPDLOCK, HOLDLOCK) WHERE PlanID = ?`, [planId]);
  if (rows.length !== 1) stop('PLAN_NOT_FOUND', 'برنامهٔ نگهداری پیدا نشد.', 404);
  return planFromRow(rows[0]);
}
async function loadTemplate(tx, templateId) {
  const rows = await tx(`/* maintenance:template-load */ SELECT TemplateID, EquipmentType, EquipmentSubtype, Title, Description, IntervalValue, IntervalUnit, DurationMinutes, IsActive
    FROM dbo.ChecklistTemplate_tbl WITH (UPDLOCK, HOLDLOCK) WHERE TemplateID = ?`, [templateId]);
  if (rows.length !== 1) stop('TEMPLATE_NOT_FOUND', 'چک‌لیست پیدا نشد.', 404);
  const items = await tx(`/* maintenance:template-items */ SELECT ItemID, TemplateID, Ordinal, ItemText, HoursText, ParameterName, ParameterValue, Note, Section, ParameterType, Unit, ExpectedValue, Method, Reference, DayOfWeek
    FROM dbo.ChecklistItem_tbl WHERE TemplateID = ? ORDER BY Ordinal`, [templateId]);
  return {
    TemplateID: Number(rows[0].TemplateID), EquipmentType: rows[0].EquipmentType,
    EquipmentSubtype: rows[0].EquipmentSubtype ?? '', equipmentSubtype: rows[0].EquipmentSubtype ?? '', Title: rows[0].Title,
    Description: rows[0].Description ?? null, IntervalValue: Number(rows[0].IntervalValue), IntervalUnit: rows[0].IntervalUnit,
    intervalValue: Number(rows[0].IntervalValue), intervalUnit: rows[0].IntervalUnit, DurationMinutes: Number(rows[0].DurationMinutes), durationMinutes: Number(rows[0].DurationMinutes),
    IsActive: rows[0].IsActive === true || Number(rows[0].IsActive) === 1,
    items: (items || []).map(mapChecklistItemRow),
  };
}
function mapChecklistItemRow(r) {
  return {
    ItemID: r.ItemID, Ordinal: Number(r.Ordinal), ItemText: r.ItemText, HoursText: r.HoursText ?? null,
    ParameterName: r.ParameterName ?? null, ParameterValue: r.ParameterValue ?? null, Note: r.Note ?? null,
    Section: r.Section ?? null, ParameterType: r.ParameterType ?? null, Unit: r.Unit ?? null,
    ExpectedValue: r.ExpectedValue ?? null, Method: r.Method ?? null, Reference: r.Reference ?? null, DayOfWeek: r.DayOfWeek ?? null,
    ordinal: Number(r.Ordinal), text: r.ItemText, hoursText: r.HoursText ?? null,
    paramName: r.ParameterName ?? null, paramValue: r.ParameterValue ?? null, note: r.Note ?? null,
    section: r.Section ?? null, paramType: r.ParameterType ?? null, unit: r.Unit ?? null,
    expectedValue: r.ExpectedValue ?? null, method: r.Method ?? null, reference: r.Reference ?? null, dayOfWeek: r.DayOfWeek ?? null,
  };
}
// تناوب از چک‌لیست می‌آید و در برنامه فقط نمایشی است؛ اما مدت انجام از کاربرِ فرم برنامه گرفته می‌شود
// و مدتِ خودِ چک‌لیست برای کارهای برخاسته از آن اجباری نیست.
function applyTemplateCadence(input, template) {
  if (!template) return input;
  // تناوب از چک‌لیست گرفته می‌شود. اگر چک‌لیست زیرنوع دارد، زیرنوع همان چک‌لیست اعمال می‌شود؛
  // چک‌لیست «همه زیرانواع» زیرنوعِ انتخاب‌شدهٔ برنامه را حفظ می‌کند تا بتوان برنامه را برای یک زیرنوع ساخت.
  return { ...input, intervalValue: template.intervalValue, intervalUnit: template.intervalUnit, equipmentSubtype: template.equipmentSubtype || input.equipmentSubtype || '' };
}
const DEFAULT_APPLICANT_NAME = 'شرقی';
export const MAINTENANCE_TASK_TYPE = 'PM نگهداری پیشگیرانه';
// یافتن یا ساختن شخص با نام داده‌شده (مسئول برنامه یا درخواست‌کنندهٔ پیش‌فرض).
async function resolveResponsiblePersonId(tx, name) {
  const personName = name == null ? '' : String(name).trim();
  if (!personName) return null;
  const rows = await tx(`/* maintenance:responsible-person */ SELECT PersonID FROM dbo.Persons_tbl WHERE PersonName = ?`, [personName]);
  if (rows.length) return Number(rows[0].PersonID);
  const created = await tx(`/* maintenance:responsible-person-insert */ INSERT INTO dbo.Persons_tbl (PersonName) OUTPUT INSERTED.PersonID VALUES (?)`, [personName]);
  return Number(created[0].PersonID);
}
// ثبت نوع کار، انجام‌دهنده (مسئول برنامه) و درخواست‌کننده روی کار نگهداشت.
async function applyTaskAssignment(tx, taskId, functorId, applicantId) {
  await tx(`/* maintenance:task-type */ UPDATE dbo.Tsk_tbl SET tskType = ? WHERE TaskID = ?`, [MAINTENANCE_TASK_TYPE, taskId]);
  if (functorId != null) await tx(`/* maintenance:task-functor */ UPDATE dbo.Tsk_tbl SET FunctorID = ? WHERE TaskID = ?`, [functorId, taskId]);
  if (applicantId != null) await tx(`/* maintenance:task-applicant */ UPDATE dbo.Tsk_tbl SET ApplicantID = ? WHERE TaskID = ?`, [applicantId, taskId]);
  const ex = await tx(`/* maintenance:functor-check */ SELECT ApplicantFunctorID FROM dbo.ApplicantFunctor_tbl WHERE TaskID = ?`, [taskId]);
  if (ex.length) {
    if (functorId != null) await tx(`/* maintenance:functor-update */ UPDATE dbo.ApplicantFunctor_tbl SET FunctorID = ? WHERE TaskID = ?`, [functorId, taskId]);
    if (applicantId != null) await tx(`/* maintenance:applicant-update */ UPDATE dbo.ApplicantFunctor_tbl SET ApplicantID = ? WHERE TaskID = ?`, [applicantId, taskId]);
  } else {
    await tx(`/* maintenance:functor-insert */ INSERT INTO dbo.ApplicantFunctor_tbl (TaskID, ApplicantID, FunctorID) VALUES (?, ?, ?)`, [taskId, applicantId, functorId]);
  }
}
// شمارش کارهای زمان‌ثابتِ در حال انجام که با بازهٔ [start,end) هم‌پوشانی دارند.
async function countFixedConflicts(tx, startMs, endMs) {
  const rows = await tx(`/* maintenance:fixed-conflict */ SELECT COUNT(*) AS c FROM dbo.TimeDate_tbl td
    INNER JOIN dbo.Tsk_tbl t ON t.TaskID = td.TaskID
    WHERE td.FixedDueTime = 1 AND t.Complited = 0 AND td.DueDateTime < ? AND td.EndDateTime > ?`, [wallOf(endMs), wallOf(startMs)]);
  return Number(rows[0]?.c || 0);
}
async function generateOccurrenceTx(tx, plan, index, template = null) {
  const win = occurrenceWindow(plan, index);
  if (plan.endMs != null && win.startMs > plan.endMs) return null;
  let assets = [];
  if (plan.AssetID != null) {
    assets = await tx(`/* maintenance:asset-by-id */ SELECT AssetID, AssetName, AssetNumber, Building FROM dbo.Asset_2_tbl
      WHERE AssetID = ? ORDER BY AssetID`, [plan.AssetID]);
  } else if (template) {
    // زیرنوعِ برنامه (اگر تعیین شده باشد) یا زیرنوع چک‌لیست، دستگاه‌های همان زیرنوع را انتخاب می‌کند؛
    // اگر هر دو خالی باشند، همهٔ دستگاه‌های آن نوع پوشش داده می‌شوند.
    const planSubtype = String(plan.equipmentSubtype || plan.EquipmentSubtype || '').trim();
    const tplSubtype = String(template.equipmentSubtype || template.EquipmentSubtype || '').trim();
    const effectiveSubtype = planSubtype || tplSubtype;
    assets = await tx(`/* maintenance:assets */ SELECT AssetID, AssetName, AssetNumber, Subtype, Building FROM dbo.Asset_2_tbl
      WHERE LTRIM(RTRIM(AssetName)) = ? AND (? = N'' OR (? = N'${NO_SUBTYPE_LABEL}' AND LTRIM(RTRIM(ISNULL(Subtype, N''))) = N'') OR LTRIM(RTRIM(ISNULL(Subtype, N''))) = ?) AND (IsActive IS NULL OR IsActive = 1) ORDER BY AssetID`, [template.EquipmentType, effectiveSubtype, effectiveSubtype, effectiveSubtype]);
  }
  const now = nowWall();
  const startWall = wallOf(win.startMs), endWall = wallOf(win.endMs);
  const durStr = durationToStr(win.endMs - win.startMs);
  const descText = template ? checklistDescriptionText(template.items) : plan.Description;
  const targets = assets.length ? assets : [null];
  const taskIds = [];
  let createdAny = false;
  const responsiblePersonId = await resolveResponsiblePersonId(tx, plan.Responsible);
  const applicantPersonId = await resolveResponsiblePersonId(tx, DEFAULT_APPLICANT_NAME);
  for (const asset of targets) {
    const key = asset ? `PM-${plan.PlanID}-${index}-${asset.AssetID}` : `PM-${plan.PlanID}-${index}`;
    const existing = await tx(`/* maintenance:occ-check */ SELECT TaskID FROM dbo.Tsk_tbl WHERE MaintenancePlanID = ? AND MaintenanceOccurrenceKey = ?`, [plan.PlanID, key]);
    if (existing.length) { taskIds.push(Number(existing[0].TaskID)); continue; }
    const title = asset ? `${template.Title} — ${asset.AssetName}${asset.AssetNumber != null ? ` (${asset.AssetNumber})` : ''}` : plan.Title;
    const inserted = await tx(`/* maintenance:task-insert */ INSERT INTO dbo.Tsk_tbl
        (TaskTtl, Submit_Date, Submit_Time, Descriptions, Priorities, tskType, IsConsiderableAction, Complited, fixedDueTime, Temporary, Durationtime, DueDateTime, EndDateTime, Due_Date, Due_Time, End_Date, End_Time, MaintenancePlanID, MaintenanceOccurrenceKey)
        OUTPUT INSERTED.TaskID
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      // مسئول در MaintenancePlan_tbl نگه داشته می‌شود؛ IsConsiderableAction ستون «اقدام/پروژه» (حداکثر ۵ نویسه) است و نباید نام مسئول در آن درج شود.
      [title, formatSqlDateTime(now), timeStr(now), descText, FIXED_PRIORITY, MAINTENANCE_TASK_TYPE, null, 0, 1, 0, durStr,
       startWall, endWall, startWall, startWall.slice(11, 19), endWall, endWall.slice(11, 19), plan.PlanID, key]);
    if (inserted.length !== 1) stop('OCCURRENCE_WRITE_FAILED', 'ثبت رخداد نگهداری قابل تأیید نیست.');
    const taskId = Number(inserted[0].TaskID);
    await tx(`/* maintenance:time-insert */ INSERT INTO dbo.TimeDate_tbl
        (TaskID, Submit_Date, Submit_Time, Priorities, FixedDueTime, Durationtime, DueDateTime, EndDateTime)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [taskId, formatSqlDateTime(now), timeStr(now), FIXED_PRIORITY, 1, durStr, startWall, endWall]);
    if (asset) {
      await tx(`/* maintenance:asset-link */ INSERT INTO dbo.Asset_Task_tbl (TaskID, AssetID) VALUES (?, ?)`, [taskId, asset.AssetID]);
    }
    await applyTaskAssignment(tx, taskId, responsiblePersonId, applicantPersonId);
    taskIds.push(taskId);
    createdAny = true;
  }
  // گروه‌بندی رخدادها به تفکیک زیرنوع دستگاه: برای هر زیرنوع یک گروه جدا ساخته می‌شود.
  // گروه فقط وقتی ساخته می‌شود که دست‌کم دو کار داشته باشد؛ زیرنوعِ تک‌دستگاه گروه تک‌عضوی نمی‌سازد.
  const groups = [];
  if (createdAny && targets.length && targets[0] != null) {
    const buckets = groupAssetsBy(targets, plan.GroupScope);
    for (const bucket of buckets) {
      const memberIds = bucket.assets.map((asset) => taskIds[targets.indexOf(asset)]).filter((id) => id != null);
      if (memberIds.length < 2) continue;
      const title = buildMaintenanceGroupTitle(plan.Title, bucket.subtype);
      const g = await tx(`/* maintenance:group-insert */ INSERT INTO dbo.TaskGroup (Title) OUTPUT INSERTED.GroupID VALUES (?)`, [title]);
      if (g.length !== 1) stop('GROUP_WRITE_FAILED', 'ساخت گروه رخداد قابل تأیید نیست.');
      const gid = Number(g[0].GroupID);
      for (const taskId of memberIds) {
        const m = await tx(`/* maintenance:group-member */ INSERT INTO dbo.TaskGroupMember (GroupID, TaskID, SyncEnabled)
          OUTPUT INSERTED.GroupID, INSERTED.TaskID VALUES (?, ?, ?)`, [gid, taskId, plan.IndependentFollowUp ? 0 : 1]);
        if (m.length !== 1) stop('MEMBER_WRITE_FAILED', 'ثبت عضویت رخداد قابل تأیید نیست.');
      }
      groups.push({ groupId: gid, subtype: bucket.subtype, taskIds: memberIds });
    }
  }
  const groupId = groups.length ? groups[0].groupId : null;
  return { taskId: taskIds[0] ?? null, taskIds, groupId, groupIds: groups.map((g) => g.groupId), groups, created: createdAny, index, startLocal: startWall, endLocal: endWall };
}
// تعطیلات ویرایش‌پذیر پایگاه داده. اگر جدول هنوز نباشد، مجموعهٔ خالی برمی‌گردد
// و فقط تعطیلات ثابت شمسیِ داخلی استفاده می‌شوند.
export async function loadHolidayDateSet(exec) {
  const set = new Set();
  try {
    const rows = await exec(`/* maintenance:holidays-load */ SELECT HolidayDate FROM dbo.MaintenanceHoliday_tbl WHERE IsActive = 1`, []);
    for (const r of rows || []) {
      if (r.HolidayDate instanceof Date) set.add(wallOf(r.HolidayDate.getTime()).slice(0, 10));
      else if (r.HolidayDate) set.add(String(r.HolidayDate).slice(0, 10));
    }
  } catch {}
  return set;
}
export function wallDateKeyOfMs(ms) {
  return wallOf(ms).slice(0, 10);
}
export async function isDbNonWorkDateMs(exec, ms, holidaySet = null) {
  if (isNonWorkDateMs(ms)) return true;
  const set = holidaySet || await loadHolidayDateSet(exec);
  return set.has(wallDateKeyOfMs(ms));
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
  const nextWin = occurrenceWindow(plan, index + 1);
  if (plan.endMs != null && nextWin.startMs > plan.endMs) return null;
  // رخداد بعدی روی روز غیرکاری افتاده است: ساخته نمی‌شود تا کاربر از هشدار تأیید/رد کند.
  if (await isDbNonWorkDateMs(tx, nextWin.startMs)) {
    return { pendingHoliday: true, pendingConflict: false, planId, index: index + 1, dueLocal: wallOf(nextWin.startMs), reason: 'روز تعطیل (پنجشنبه، جمعه یا تعطیل رسمی)' };
  }
  const conflicts = await countFixedConflicts(tx, nextWin.startMs, nextWin.endMs);
  if (conflicts > 0) {
    return { pendingHoliday: false, pendingConflict: true, conflictCount: conflicts, planId, index: index + 1, dueLocal: wallOf(nextWin.startMs), reason: 'تداخل با کار زمان‌ثابت دیگر' };
  }
  return generateOccurrenceTx(tx, plan, index + 1, template);
}
export async function generateNextMaintenanceOccurrence(planIdValue, opts = {}) {
  const planId = Number(planIdValue);
  if (!Number.isSafeInteger(planId) || planId < 1) stop('INVALID_ID', 'شناسهٔ برنامه معتبر نیست.', 400);
  const force = opts?.force === true;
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
    const nextIndex = maxIndex + 1;
    const win = occurrenceWindow(plan, nextIndex);
    if (!force && !(plan.endMs != null && win.startMs > plan.endMs)) {
      if (await isDbNonWorkDateMs(tx, win.startMs)) {
        return { planId, occurrence: null, pendingHoliday: true, pendingConflict: false, index: nextIndex, dueLocal: wallOf(win.startMs), reason: 'روز تعطیل (پنجشنبه، جمعه یا تعطیل رسمی)' };
      }
      const conflicts = await countFixedConflicts(tx, win.startMs, win.endMs);
      if (conflicts > 0) {
        return { planId, occurrence: null, pendingHoliday: false, pendingConflict: true, conflictCount: conflicts, index: nextIndex, dueLocal: wallOf(win.startMs), reason: 'تداخل با کار زمان‌ثابت دیگر' };
      }
    }
    const occ = await generateOccurrenceTx(tx, plan, nextIndex, template);
    return { planId, occurrence: occ };
  });
}
export async function createMaintenancePlan(body) {
  const rawInput = normalizePlanBody(body);
  const acceptFixedConflict = body?.acceptFixedConflict === true;
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    const template = rawInput.templateId ? await loadTemplate(tx, rawInput.templateId) : null;
    const input = applyTemplateCadence(rawInput, template);
    if (!acceptFixedConflict) {
      const conflicts = await countFixedConflicts(tx, input.anchorMs, input.anchorMs + input.durationMinutes * 60000);
      if (conflicts > 0) stop('FIXED_CONFLICT', `اولین رخداد با ${conflicts} کار زمان‌ثابت دیگر تداخل دارد؛ در صورت تأیید، برنامه با همان زمان ثبت می‌شود.`, 409);
    }
    const inserted = await tx(`/* maintenance:plan-insert */ INSERT INTO dbo.MaintenancePlan_tbl
        (Title, EquipmentName, EquipmentSubtype, Description, Responsible, IntervalValue, IntervalUnit, AnchorDueDateTime, EndDueDateTime, DurationMinutes, IsActive, TemplateID, AssetID, SeasonEnabled, SeasonStartMonthDay, SeasonEndMonthDay, SeasonLastWorkDate, GroupScope, IndependentFollowUp)
        OUTPUT INSERTED.PlanID VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.title, input.equipmentName, input.equipmentSubtype || null, input.description, input.responsible, input.intervalValue, input.intervalUnit, wallOf(input.anchorMs), input.endMs == null ? null : wallOf(input.endMs), input.durationMinutes, input.templateId, input.assetId, seasonEnabledFor(input) ? 1 : 0, input.seasonStart, input.seasonEnd, input.seasonLastWorkDate, normalizeGroupScope(input.groupScope), (input.independentFollowUp === false ? 0 : 1)]);
    if (inserted.length !== 1) stop('PLAN_WRITE_FAILED', 'ثبت برنامهٔ نگهداری قابل تأیید نیست.');
    const planId = Number(inserted[0].PlanID);
    const plan = await loadPlan(tx, planId);
    const occurrence = await generateOccurrenceTx(tx, plan, 0, template);
    return { planId, occurrence, firstStartLocal: occurrence?.startLocal || null };
  });
}
export async function updateMaintenancePlan(body) {
  const planId = Number(body?.planId);
  if (!Number.isSafeInteger(planId) || planId < 1) stop('INVALID_ID', 'شناسهٔ برنامه معتبر نیست.', 400);
  const rawInput = normalizePlanBody(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    const existing = await loadPlan(tx, planId);
    const template = rawInput.templateId ? await loadTemplate(tx, rawInput.templateId) : null;
    const input = applyTemplateCadence(rawInput, template);
    const isActive = input.isActive === undefined ? existing.IsActive : input.isActive;
    const touched = await tx(`/* maintenance:plan-update */ UPDATE dbo.MaintenancePlan_tbl
        SET Title = ?, EquipmentName = ?, EquipmentSubtype = ?, Description = ?, Responsible = ?, IntervalValue = ?, IntervalUnit = ?,
            AnchorDueDateTime = ?, EndDueDateTime = ?, DurationMinutes = ?, IsActive = ?, TemplateID = ?, AssetID = ?,
            SeasonEnabled = ?, SeasonStartMonthDay = ?, SeasonEndMonthDay = ?, SeasonLastWorkDate = ?, GroupScope = ?, IndependentFollowUp = ?, ModifiedAt = SYSUTCDATETIME()
        OUTPUT INSERTED.PlanID WHERE PlanID = ?`,
      [input.title, input.equipmentName, input.equipmentSubtype || null, input.description, input.responsible, input.intervalValue, input.intervalUnit,
       wallOf(input.anchorMs), input.endMs == null ? null : wallOf(input.endMs), input.durationMinutes, isActive ? 1 : 0, input.templateId, input.assetId,
       seasonEnabledFor(input, existing.SeasonEnabled) ? 1 : 0,
       input.seasonStart ?? existing.SeasonStartMonthDay ?? null, input.seasonEnd ?? existing.SeasonEndMonthDay ?? null,
       input.seasonLastWorkDate ?? existing.seasonLastWorkDate ?? null,
       input.groupScope ?? existing.GroupScope ?? 'subtype',
       input.independentFollowUp === null ? (existing.IndependentFollowUp ? 1 : 0) : (input.independentFollowUp ? 1 : 0), planId]);
    if (touched.length !== 1) stop('PLAN_WRITE_FAILED', 'ویرایش برنامهٔ نگهداری قابل تأیید نیست.');
    // نوع کار، درخواست‌کننده و (در صورت تعیین مسئول) انجام‌دهنده روی کارهای ساخته‌شدهٔ همان برنامه اعمال می‌شود.
    const responsiblePersonId = input.responsible ? await resolveResponsiblePersonId(tx, input.responsible) : null;
    const applicantPersonId = await resolveResponsiblePersonId(tx, DEFAULT_APPLICANT_NAME);
    const taskRows = await tx(`/* maintenance:plan-task-ids */ SELECT TaskID FROM dbo.Tsk_tbl WHERE MaintenancePlanID = ?`, [planId]);
    for (const r of taskRows || []) await applyTaskAssignment(tx, Number(r.TaskID), responsiblePersonId, applicantPersonId);
    return { planId };
  });
}
export async function deleteMaintenancePlan(body) {
  const planId = Number(body?.planId);
  if (!Number.isSafeInteger(planId) || planId < 1) stop('INVALID_ID', 'شناسهٔ برنامه معتبر نیست.', 400);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    await loadPlan(tx, planId);
    const done = await tx(`/* maintenance:plan-delete */ DELETE FROM dbo.MaintenancePlan_tbl OUTPUT DELETED.PlanID WHERE PlanID = ?`, [planId]);
    if (done.length !== 1) stop('PLAN_WRITE_FAILED', 'حذف برنامهٔ نگهداری قابل تأیید نیست.');
    return { planId, deleted: true };
  });
}
// چک‌لیست و مشخصات تجهیز یک کار نگهداشت برای چاپ A4 همان کار.
export async function getTemplateForTask(taskIdValue) {
  const taskId = Number(taskIdValue);
  if (!Number.isSafeInteger(taskId) || taskId < 1) stop('INVALID_ID', 'شناسهٔ کار معتبر نیست.', 400);
  await assertMaintenanceSchema(query);
  const rows = await query(`/* maintenance:task-template */ SELECT tsk.TaskID, tsk.TaskTtl, tsk.MaintenancePlanID, p.Title AS PlanTitle, p.TemplateID, p.Responsible,
      p.AnchorDueDateTime, asset.AssetID, asset.AssetName, asset.AssetNumber, asset.Subtype, asset.Building, asset.Block, asset.Floor,
      asset.Entrance, asset.Location, asset.MechSystem, asset.Specifications, asset.SerialNumber, asset.PropertyCode
    FROM dbo.Tsk_tbl tsk
    LEFT JOIN dbo.MaintenancePlan_tbl p ON p.PlanID = tsk.MaintenancePlanID
    LEFT JOIN dbo.Asset_Task_tbl atk ON atk.TaskID = tsk.TaskID
    LEFT JOIN dbo.Asset_2_tbl asset ON asset.AssetID = atk.AssetID
    WHERE tsk.TaskID = ?`, [taskId]);
  if (!rows.length) stop('TASK_NOT_FOUND', 'کار پیدا نشد.', 404);
  const row = rows[0];
  const template = row.TemplateID != null ? await loadTemplate(query, Number(row.TemplateID)).catch(() => null) : null;
  return {
    taskId, taskTitle: row.TaskTtl, planTitle: row.PlanTitle ?? null, responsible: row.Responsible ?? null,
    asset: row.AssetID == null ? null : {
      AssetID: Number(row.AssetID), AssetName: row.AssetName ?? null, AssetNumber: row.AssetNumber ?? null, Subtype: row.Subtype ?? null,
      Building: row.Building ?? null, Block: row.Block ?? null, Floor: row.Floor ?? null, Entrance: row.Entrance ?? null,
      Location: row.Location ?? null, MechSystem: row.MechSystem ?? null, Specifications: row.Specifications ?? null,
      SerialNumber: row.SerialNumber ?? null, PropertyCode: row.PropertyCode ?? null,
    },
    template,
  };
}
export async function listMaintenancePlans() {
  await assertMaintenanceSchema(query);
  const rows = await query(`SELECT p.PlanID, p.Title, p.EquipmentName, p.EquipmentSubtype, p.Description, p.Responsible, p.IntervalValue, p.IntervalUnit, p.AnchorDueDateTime, p.EndDueDateTime, p.DurationMinutes, p.IsActive, p.TemplateID, p.AssetID, p.SeasonEnabled, p.SeasonStartMonthDay, p.SeasonEndMonthDay, p.SeasonLastWorkDate, p.GroupScope, p.IndependentFollowUp,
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
      PlanID: plan.PlanID, Title: plan.Title, EquipmentName: plan.EquipmentName, EquipmentSubtype: plan.EquipmentSubtype, Description: plan.Description,
      Responsible: plan.Responsible, IntervalValue: plan.IntervalValue, IntervalUnit: plan.IntervalUnit,
      AnchorDueDateTime: plan.AnchorDueDateTime, EndDueDateTime: plan.EndDueDateTime, DurationMinutes: plan.DurationMinutes,
      IsActive: plan.IsActive, TemplateID: plan.TemplateID, AssetID: plan.AssetID, OccurrenceCount: count,
      SeasonEnabled: plan.SeasonEnabled, SeasonStartMonthDay: plan.SeasonStartMonthDay, SeasonEndMonthDay: plan.SeasonEndMonthDay,
      SeasonLastWorkDate: plan.seasonLastWorkDate, seasonLabel: plan.seasonLabel,
      GroupScope: plan.GroupScope, IndependentFollowUp: plan.IndependentFollowUp,
      OccurrenceTaskCount: Number(row.OccurrenceTaskCount || 0),
      NextDueLocal: next && !beyondEnd ? wallOf(next.startMs) : null,
    };
  });
}

// ---------- Checklist templates (per equipment type) ----------
function normalizeTemplateBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const equipmentType = typeof body.equipmentType === 'string' ? body.equipmentType.trim() : '';
  if (!equipmentType || equipmentType.length > 200) stop('INVALID_EQUIPMENT_TYPE', 'نوع دستگاه را مشخص کنید.', 400);
  const equipmentSubtype = body.equipmentSubtype == null ? '' : String(body.equipmentSubtype).trim();
  if (equipmentSubtype.length > 100) stop('INVALID_SUBTYPE', 'زیرنوع دستگاه بیش از حد طولانی است.', 400);
  const intervalUnit = String(body.intervalUnit || '');
  if (!INTERVAL_UNITS.includes(intervalUnit)) stop('INVALID_INTERVAL_UNIT', 'واحد تناوب باید ساعت، روز، هفته، ماه یا سال باشد.', 400);
  const intervalValue = validateIntervalValue(body.intervalValue, intervalUnit);
  if (intervalValue === null) stop('INVALID_INTERVAL', 'مقدار تناوب برای واحد انتخاب‌شده معتبر نیست (ساعت: ۰٫۵ تا ۲۴، روز: ۱ تا ۳۱، هفته: ۱ تا ۴، ماه: ۱ تا ۱۲، سال: ۱ تا ۵).', 400);
  const durationMinutes = body.durationMinutes !== undefined
    ? (Number.isSafeInteger(Number(body.durationMinutes)) && Number(body.durationMinutes) >= 1 && Number(body.durationMinutes) <= 43200 ? Number(body.durationMinutes) : null)
    : parseDurationMinutes(body.hours ?? 0, body.minutes ?? 0);
  if (!durationMinutes) stop('INVALID_DURATION', 'مدت انجام چک‌لیست را مشخص کنید؛ مدت باید دست‌کم یک دقیقه باشد.', 400);
  // عنوان چک‌لیست از ترکیب نوع دستگاه و تناوب به‌صورت خودکار ساخته می‌شود.
  // عنوان دلخواه اختیاری است؛ بدون آن عنوان از نوع دستگاه، زیرنوع و تناوب ساخته می‌شود.
  // لازم است چون ممکن است دو چک‌لیست هم‌تناوب برای یک دستگاه وجود داشته باشد (مثل راه‌اندازی و خاموشی سالانه).
  const customTitle = typeof body.title === 'string' ? body.title.trim() : '';
  const title = customTitle || buildChecklistTitle(equipmentType, intervalValue, intervalUnit, equipmentSubtype);
  if (title.length > 200) stop('INVALID_TITLE', 'عنوان چک‌لیست بیش از حد طولانی است.', 400);
  const description = body.description == null ? null : String(body.description) || null;
  const rawItems = body.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 500) stop('INVALID_ITEMS', 'دست‌کم یک مورد برای چک‌لیست ثبت کنید.', 400);
  const items = rawItems.map((it, i) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) stop('INVALID_ITEM', 'یکی از موارد چک‌لیست معتبر نیست.', 400);
    const text = String(it.text ?? it.ItemText ?? '').trim();
    if (!text) stop('INVALID_ITEM', 'متن یکی از موارد چک‌لیست خالی است.', 400);
    const hoursText = it.hoursText ?? it.HoursText ?? null;
    const paramName = it.paramName ?? it.ParameterName ?? null;
    const paramValue = it.paramValue ?? it.ParameterValue ?? null;
    if (paramName && String(paramName).length > 100) stop('INVALID_ITEM', 'نام پارامتر یکی از موارد چک‌لیست بیش از حد طولانی است.', 400);
    if (paramValue && String(paramValue).length > 200) stop('INVALID_ITEM', 'مقدار پارامتر یکی از موارد چک‌لیست بیش از حد طولانی است.', 400);
    const note = it.note ?? it.Note ?? null;
    const section = it.section ?? it.Section ?? null;
    const paramType = it.paramType ?? it.ParameterType ?? null;
    const unit = it.unit ?? it.Unit ?? null;
    const expectedValue = it.expectedValue ?? it.ExpectedValue ?? null;
    const method = it.method ?? it.Method ?? null;
    const reference = it.reference ?? it.Reference ?? null;
    const dayOfWeek = it.dayOfWeek ?? it.DayOfWeek ?? null;
    const opt = (v, max, label) => {
      const s = v == null ? '' : String(v).trim();
      if (!s) return null;
      if (s.length > max) stop('INVALID_ITEM', `${label} یکی از موارد چک‌لیست بیش از حد طولانی است.`, 400);
      return s;
    };
    return {
      ordinal: i + 1, text,
      hoursText: hoursText ? String(hoursText).trim() || null : null,
      paramName: opt(paramName, 100, 'نام پارامتر'),
      paramValue: opt(paramValue, 200, 'مقدار پارامتر'),
      section: opt(section, 200, 'بخش'),
      paramType: opt(paramType, 50, 'نوع مقدار'),
      unit: opt(unit, 50, 'واحد'),
      expectedValue: opt(expectedValue, 200, 'مقدار مجاز'),
      method: opt(method, 500, 'روش بازرسی'),
      reference: opt(reference, 200, 'مرجع'),
      dayOfWeek: opt(dayOfWeek, 100, 'روز هفته'),
      note: note ? String(note) : null,
    };
  });
  return { equipmentType, equipmentSubtype, title, description, intervalValue, intervalUnit, durationMinutes, items };
}
async function assertTemplateUnique(tx, input, excludeTemplateId = null) {
  const rows = excludeTemplateId == null
    ? await tx(`/* maintenance:template-duplicate */ SELECT COUNT(*) AS c FROM dbo.ChecklistTemplate_tbl
        WHERE EquipmentType = ? AND EquipmentSubtype = ? AND IntervalValue = ? AND IntervalUnit = ? AND Title = ?`,
        [input.equipmentType, input.equipmentSubtype, input.intervalValue, input.intervalUnit, input.title])
    : await tx(`/* maintenance:template-duplicate */ SELECT COUNT(*) AS c FROM dbo.ChecklistTemplate_tbl
        WHERE EquipmentType = ? AND EquipmentSubtype = ? AND IntervalValue = ? AND IntervalUnit = ? AND Title = ? AND TemplateID <> ?`,
        [input.equipmentType, input.equipmentSubtype, input.intervalValue, input.intervalUnit, input.title, excludeTemplateId]);
  if (Number(rows[0]?.c || 0) > 0) stop('TEMPLATE_DUPLICATE', 'برای این نوع دستگاه، این زیرنوع، این تناوب و این عنوان، چک‌لیست دیگری ثبت شده است.', 409);
}
export async function listChecklistTemplates() {
  await assertMaintenanceSchema(query);
  const tpls = await query(`SELECT TemplateID, EquipmentType, EquipmentSubtype, Title, Description, IntervalValue, IntervalUnit, DurationMinutes, IsActive FROM dbo.ChecklistTemplate_tbl ORDER BY EquipmentType, EquipmentSubtype, Title, TemplateID`);
  const items = await query(`SELECT ItemID, TemplateID, Ordinal, ItemText, HoursText, ParameterName, ParameterValue, Note, Section, ParameterType, Unit, ExpectedValue, Method, Reference, DayOfWeek FROM dbo.ChecklistItem_tbl ORDER BY TemplateID, Ordinal`);
  const byTemplate = new Map();
  for (const r of items || []) {
    const tid = Number(r.TemplateID);
    if (!byTemplate.has(tid)) byTemplate.set(tid, []);
    byTemplate.get(tid).push(mapChecklistItemRow(r));
  }
  return (tpls || []).map(r => ({
    TemplateID: Number(r.TemplateID), EquipmentType: r.EquipmentType, EquipmentSubtype: r.EquipmentSubtype ?? '', equipmentSubtype: r.EquipmentSubtype ?? '', Title: r.Title, Description: r.Description ?? null,
    IntervalValue: Number(r.IntervalValue), IntervalUnit: r.IntervalUnit, intervalValue: Number(r.IntervalValue), intervalUnit: r.IntervalUnit,
    DurationMinutes: Number(r.DurationMinutes), durationMinutes: Number(r.DurationMinutes),
    IsActive: r.IsActive === true || Number(r.IsActive) === 1, items: byTemplate.get(Number(r.TemplateID)) || [],
  }));
}
async function insertTemplateItems(tx, templateId, items) {
  for (const it of items) {
    await tx(`/* maintenance:item-insert */ INSERT INTO dbo.ChecklistItem_tbl (TemplateID, Ordinal, ItemText, HoursText, ParameterName, ParameterValue, Note, Section, ParameterType, Unit, ExpectedValue, Method, Reference, DayOfWeek) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [templateId, it.ordinal, it.text, it.hoursText, it.paramName, it.paramValue, it.note, it.section, it.paramType, it.unit, it.expectedValue, it.method, it.reference, it.dayOfWeek]);
  }
}
export async function createChecklistTemplate(body) {
  const input = normalizeTemplateBody(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    await assertTemplateUnique(tx, input);
    const inserted = await tx(`/* maintenance:template-insert */ INSERT INTO dbo.ChecklistTemplate_tbl (EquipmentType, EquipmentSubtype, Title, Description, IntervalValue, IntervalUnit, DurationMinutes, IsActive)
      OUTPUT INSERTED.TemplateID VALUES (?, ?, ?, ?, ?, ?, ?, 1)`, [input.equipmentType, input.equipmentSubtype, input.title, input.description, input.intervalValue, input.intervalUnit, input.durationMinutes]);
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
    await assertTemplateUnique(tx, input, templateId);
    const touched = await tx(`/* maintenance:template-update */ UPDATE dbo.ChecklistTemplate_tbl SET EquipmentType = ?, EquipmentSubtype = ?, Title = ?, Description = ?, IntervalValue = ?, IntervalUnit = ?, DurationMinutes = ?, ModifiedAt = SYSUTCDATETIME()
      OUTPUT INSERTED.TemplateID WHERE TemplateID = ?`, [input.equipmentType, input.equipmentSubtype, input.title, input.description, input.intervalValue, input.intervalUnit, input.durationMinutes, templateId]);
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
// ---------- Calendar holidays (editable, DB-backed) ----------
function normalizeHolidayBody(body, { requireDate = true } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 200) stop('INVALID_TITLE', 'عنوان تعطیلی باید بین ۱ تا ۲۰۰ نویسه باشد.', 400);
  let holidayDate = null;
  const rawDate = body.holidayDate == null ? '' : String(body.holidayDate).trim().slice(0, 10);
  if (rawDate || requireDate) {
    const m = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) stop('INVALID_DATE', 'تاریخ تعطیلی باید به شکل YYYY-MM-DD باشد.', 400);
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) stop('INVALID_DATE', 'تاریخ تعطیلی معتبر نیست.', 400);
    holidayDate = rawDate;
  }
  const isActive = body.isActive === undefined ? undefined : (body.isActive === true || Number(body.isActive) === 1);
  return { title, holidayDate, isActive };
}
function holidayIdOf(body) {
  const id = Number(body?.holidayId);
  if (!Number.isSafeInteger(id) || id < 1) stop('INVALID_ID', 'شناسهٔ تعطیلی معتبر نیست.', 400);
  return id;
}
function holidayFromRow(r) {
  const dateStr = r.HolidayDate instanceof Date ? wallOf(r.HolidayDate.getTime()).slice(0, 10) : String(r.HolidayDate || '').slice(0, 10);
  return {
    HolidayID: Number(r.HolidayID), HolidayDate: dateStr, holidayDate: dateStr,
    Title: r.Title, Source: r.Source, IsActive: r.IsActive === true || Number(r.IsActive) === 1,
  };
}
export async function listHolidays() {
  await assertMaintenanceSchema(query);
  const rows = await query(`/* maintenance:holidays-list */ SELECT HolidayID, HolidayDate, Title, Source, IsActive FROM dbo.MaintenanceHoliday_tbl ORDER BY HolidayDate, HolidayID`, []);
  return (rows || []).map(holidayFromRow);
}
export async function createHoliday(body) {
  const input = normalizeHolidayBody(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    const dup = await tx(`/* maintenance:holiday-duplicate */ SELECT COUNT(*) AS c FROM dbo.MaintenanceHoliday_tbl WHERE HolidayDate = ?`, [input.holidayDate]);
    if (Number(dup[0]?.c || 0) > 0) stop('HOLIDAY_EXISTS', 'برای این تاریخ تعطیلی دیگری ثبت شده است؛ آن را ویرایش کنید.', 409);
    const inserted = await tx(`/* maintenance:holiday-insert */ INSERT INTO dbo.MaintenanceHoliday_tbl (HolidayDate, Title, Source, IsActive) OUTPUT INSERTED.HolidayID VALUES (?, ?, N'manual', ?)`,
      [input.holidayDate, input.title, input.isActive === undefined ? 1 : (input.isActive ? 1 : 0)]);
    if (inserted.length !== 1) stop('HOLIDAY_WRITE_FAILED', 'ثبت تعطیلی قابل تأیید نیست.');
    return { holidayId: Number(inserted[0].HolidayID), holidayDate: input.holidayDate };
  });
}
export async function updateHoliday(body) {
  const holidayId = holidayIdOf(body);
  const input = normalizeHolidayBody(body, { requireDate: false });
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    const existing = await tx(`/* maintenance:holiday-load */ SELECT HolidayID, HolidayDate, Title, Source, IsActive FROM dbo.MaintenanceHoliday_tbl WHERE HolidayID = ?`, [holidayId]);
    if (!existing.length) stop('HOLIDAY_NOT_FOUND', 'تعطیلی پیدا نشد.', 404);
    const cur = holidayFromRow(existing[0]);
    const nextDate = input.holidayDate || cur.HolidayDate;
    const nextActive = input.isActive === undefined ? cur.IsActive : input.isActive;
    if (nextDate !== cur.HolidayDate) {
      const dup = await tx(`/* maintenance:holiday-duplicate */ SELECT COUNT(*) AS c FROM dbo.MaintenanceHoliday_tbl WHERE HolidayDate = ? AND HolidayID <> ?`, [nextDate, holidayId]);
      if (Number(dup[0]?.c || 0) > 0) stop('HOLIDAY_EXISTS', 'برای این تاریخ تعطیلی دیگری ثبت شده است؛ آن را ویرایش کنید.', 409);
    }
    const touched = await tx(`/* maintenance:holiday-update */ UPDATE dbo.MaintenanceHoliday_tbl SET HolidayDate = ?, Title = ?, IsActive = ?, ModifiedAt = SYSUTCDATETIME() OUTPUT INSERTED.HolidayID WHERE HolidayID = ?`,
      [nextDate, input.title, nextActive ? 1 : 0, holidayId]);
    if (touched.length !== 1) stop('HOLIDAY_WRITE_FAILED', 'ویرایش تعطیلی قابل تأیید نیست.');
    return { holidayId, holidayDate: nextDate };
  });
}
export async function deleteHoliday(body) {
  const holidayId = holidayIdOf(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    const existing = await tx(`/* maintenance:holiday-load */ SELECT HolidayID, HolidayDate, Title, Source, IsActive FROM dbo.MaintenanceHoliday_tbl WHERE HolidayID = ?`, [holidayId]);
    if (!existing.length) stop('HOLIDAY_NOT_FOUND', 'تعطیلی پیدا نشد.', 404);
    if (existing[0].Source !== 'manual') stop('HOLIDAY_SEEDED', 'تعطیلی‌های بذری را حذف نکنید؛ برای اصلاح، آن را غیرفعال یا ویرایش کنید.', 409);
    const done = await tx(`/* maintenance:holiday-delete */ DELETE FROM dbo.MaintenanceHoliday_tbl OUTPUT DELETED.HolidayID WHERE HolidayID = ?`, [holidayId]);
    if (done.length !== 1) stop('HOLIDAY_WRITE_FAILED', 'حذف تعطیلی قابل تأیید نیست.');
    return { holidayId, deleted: true, holidayDate: holidayFromRow(existing[0]).HolidayDate };
  });
}

// ساخت خودکار برنامه‌ها بر اساس زیرنوع‌های یک نوع دستگاه.
// برای هر زیرنوعِ ثبت‌شده یا دارای دستگاه، برنامهٔ جدا با چک‌لیست همان زیرنوع (اگر باشد)
// یا چک‌لیست «همه زیرانواع» ساخته می‌شود و اولین رخداد به فهرست کارها اضافه می‌گردد.
async function resolveAutoTargets(tx, template) {
  const type = String(template.EquipmentType || '').trim();
  const specific = String(template.equipmentSubtype || template.EquipmentSubtype || '').trim();
  if (specific) return [{ subtype: specific, template }];
  const subRows = await tx(`/* maintenance:subtype-rows */ SELECT Title FROM dbo.EquipmentSubtype_tbl WHERE EquipmentType = ? AND IsActive = 1 ORDER BY Title`, [type]);
  const assetRows = await tx(`/* maintenance:subtype-assets */ SELECT LTRIM(RTRIM(ISNULL(Subtype, N''))) AS Subtype FROM dbo.Asset_2_tbl WHERE LTRIM(RTRIM(AssetName)) = ? AND (IsActive IS NULL OR IsActive = 1) GROUP BY LTRIM(RTRIM(ISNULL(Subtype, N'')))`, [type]);
  const subtypes = [];
  for (const r of subRows || []) { const s = String(r.Title ?? '').trim(); if (s && !subtypes.includes(s)) subtypes.push(s); }
  const assetSubtypes = [...new Set((assetRows || []).map(r => String(r.Subtype ?? '').trim()))];
  for (const s of assetSubtypes) if (s && !subtypes.includes(s)) subtypes.push(s);
  const hasUnlabeled = assetSubtypes.includes('');
  if (!subtypes.length && !hasUnlabeled) return [{ subtype: '', template }];
  const unlabeledTarget = NO_SUBTYPE_LABEL;
  const tplRows = await tx(`/* maintenance:templates-for-auto */ SELECT TemplateID FROM dbo.ChecklistTemplate_tbl WHERE EquipmentType = ? AND IntervalValue = ? AND IntervalUnit = ? AND IsActive = 1 ORDER BY TemplateID`, [type, template.intervalValue, template.intervalUnit]);
  const all = [];
  for (const r of tplRows || []) all.push(await loadTemplate(tx, Number(r.TemplateID)));
  const targets = [];
  for (const subtype of subtypes) {
    const match = all.find(t => String(t.equipmentSubtype || t.EquipmentSubtype || '').trim() === subtype);
    if (match) targets.push({ subtype, template: match });
    else if (!specific) targets.push({ subtype, template });
  }
  if (hasUnlabeled) targets.push({ subtype: unlabeledTarget, template });
  if (!targets.length) targets.push({ subtype: '', template });
  return targets;
}
export async function createMaintenancePlansAuto(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const templateId = Number(body.templateId);
  if (!Number.isSafeInteger(templateId) || templateId < 1) stop('INVALID_TEMPLATE', 'برای ساخت خودکار برنامه، ابتدا چک‌لیست را انتخاب کنید.', 400);
  const acceptFixedConflict = body.acceptFixedConflict === true;
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertMaintenanceSchema(tx);
    const baseTemplate = await loadTemplate(tx, templateId);
    const targets = await resolveAutoTargets(tx, baseTemplate);
    const prepared = targets.map((target) => {
      const ownSub = String(target.template.equipmentSubtype || target.template.EquipmentSubtype || '').trim();
      const baseTitle = target.template.Title;
      const title = target.subtype && ownSub !== target.subtype ? `${baseTitle} — ${target.subtype}` : baseTitle;
      // 'بدون زیرنوع' فقط دامنهٔ برنامه را روی دستگاه‌های بدون زیرنوع محدود می‌کند.
      const input = normalizePlanBody({ ...body, templateId: target.template.TemplateID, title: title.slice(0, 200), equipmentSubtype: target.subtype });
      input.intervalValue = target.template.intervalValue;
      input.intervalUnit = target.template.intervalUnit;
      return { ...target, input };
    });
    if (!acceptFixedConflict) {
      const first = prepared[0].input;
      const conflicts = await countFixedConflicts(tx, first.anchorMs, first.anchorMs + first.durationMinutes * 60000);
      if (conflicts > 0) stop('FIXED_CONFLICT', `اولین رخداد با ${conflicts} کار زمان‌ثابت دیگر تداخل دارد؛ در صورت تأیید، برنامه با همان زمان ثبت می‌شود.`, 409);
    }
    const plans = [];
    for (const target of prepared) {
      const input = target.input;
      const inserted = await tx(`/* maintenance:plan-insert */ INSERT INTO dbo.MaintenancePlan_tbl
          (Title, EquipmentName, EquipmentSubtype, Description, Responsible, IntervalValue, IntervalUnit, AnchorDueDateTime, EndDueDateTime, DurationMinutes, IsActive, TemplateID, AssetID)
          OUTPUT INSERTED.PlanID VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [input.title, input.equipmentName, input.equipmentSubtype || null, input.description, input.responsible, input.intervalValue, input.intervalUnit, wallOf(input.anchorMs), input.endMs == null ? null : wallOf(input.endMs), input.durationMinutes, input.templateId, input.assetId]);
      if (inserted.length !== 1) stop('PLAN_WRITE_FAILED', 'ثبت برنامهٔ نگهداری قابل تأیید نیست.');
      const planId = Number(inserted[0].PlanID);
      const plan = await loadPlan(tx, planId);
      const occurrence = await generateOccurrenceTx(tx, plan, 0, target.template);
      plans.push({ planId, subtype: target.subtype, title: input.title, templateId: Number(input.templateId), occurrence, firstStartLocal: occurrence?.startLocal || null });
    }
    // زیرنوع‌های ثبت‌شده‌ای که هیچ دستگاه فعالی ندارند فقط اطلاع داده می‌شوند.
    return { plans, count: plans.length, taskCount: plans.reduce((n, p) => n + (p.occurrence?.taskIds?.length || 0), 0), firstStartLocal: plans[0]?.firstStartLocal || null };
  });
}
export async function importChecklistTemplate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const items = parseChecklistText(body.text || '');
  if (!items.length) stop('INVALID_FILE', 'از فایل هیچ ردیف معتبری از موارد چک‌لیست خوانده نشد.', 400);
  return createChecklistTemplate({ equipmentType: body.equipmentType, equipmentSubtype: body.equipmentSubtype, title: body.title, description: body.description, intervalValue: body.intervalValue, intervalUnit: body.intervalUnit, durationMinutes: body.durationMinutes, hours: body.hours, minutes: body.minutes, items });
}
