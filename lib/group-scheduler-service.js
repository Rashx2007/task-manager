import 'server-only';
import { randomUUID, createHash } from 'node:crypto';
import { runTransaction } from './db';
import { normalizeDigits } from './assetRules';
import { assertTaskGroupSchema, lockTaskSchedule, lockGroup, taskGroupId, taskGroupIds, taskGroupVersion, TaskGroupError } from './task-groups';
import { buildGroupScheduleUnits, planTaskGroupSchedule, scheduleWallMillis, GroupScheduleError } from './task-group-schedule-core.mjs';
import { planGroupSplitSchedule } from './task-group-split-schedule.mjs';
import { loadWorkHoursFromSettings, nowWall, wallToDate, dbToWall, formatSqlDateTime } from './schedule-logic';
import * as legacy from './scheduler-logic';

const FIXED = 'زمان انجام ثابت';
const PRIORITIES = ['0.آنی', '1.خیلی بالا', '2.بالا', '3.متوسط', '4.کم', '5.خیلی کم', FIXED];
const NORMAL_NAMES = { '(اضطراری)': '0.آنی', '(اضطراري)': '0.آنی', '1': '1.خیلی بالا', '2': '2.بالا', '3': '3.متوسط', '4': '4.کم', '5': '5.خیلی کم' };
const INCREASE = { '1.خیلی بالا': { days: 1, to: '0.آنی' }, '2.بالا': { days: 2, to: '1.خیلی بالا' }, '3.متوسط': { days: 4, to: '2.بالا' }, '4.کم': { days: 7, to: '3.متوسط' }, '5.خیلی کم': { days: 14, to: '4.کم' } };
const stop = (code, message, status = 409) => { throw new TaskGroupError(code, message, status); };
const asWall = (value) => value == null ? '' : value instanceof Date ? dbToWall(value) : String(value).slice(0, 19).replace('T', ' ');
const asDate = (value) => value instanceof Date ? new Date(value.getTime()) : wallToDate(value);
const ceilMinute = (date) => new Date(Math.ceil(date.getTime() / 60000) * 60000);

async function membershipState(tx) {
  await assertTaskGroupSchema(tx);
  const groups = await tx(`/* scheduler:groups */ SELECT GroupID, IsActive, SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) AS Version
    FROM dbo.TaskGroup WITH (UPDLOCK, HOLDLOCK)
    WHERE EXISTS (SELECT 1 FROM dbo.TaskGroupMember member WHERE member.GroupID = TaskGroup.GroupID AND member.LeftAt IS NULL)
    ORDER BY GroupID`, []);
  const members = await tx(`/* scheduler:members */ SELECT GroupID, TaskID, SyncEnabled, LeftAt
    FROM dbo.TaskGroupMember WITH (UPDLOCK, HOLDLOCK) WHERE LeftAt IS NULL ORDER BY GroupID, TaskID`, []);
  const groupMap = new Map(groups.map((group) => [Number(group.GroupID), group]));
  const memberMap = new Map();
  for (const member of members) {
    const tid = taskGroupId(member.TaskID), gid = taskGroupId(member.GroupID);
    if (memberMap.has(tid) || Number(groupMap.get(gid)?.IsActive) !== 1) stop('GROUP_STATE_INVALID', 'عضویت جاری گروه‌ها ناسازگار است؛ ذخیره انجام نشد.');
    memberMap.set(tid, gid);
  }
  return { groups, members, groupMap, memberMap };
}

async function run(work) {
  return runTransaction(async (tx) => {
    await lockTaskSchedule(tx);
    const state = await membershipState(tx);
    return work(tx, state);
  });
}

async function loadTasks(tx, state) {
  const rows = await tx(`/* scheduler:tasks */ SELECT tsk.TaskID, tsk.Complited,
    tsk.Priorities AS TaskPriority, tsk.FixedDueTime AS TaskFixed,
    tsk.Submit_Date, tsk.TaskTtl AS TaskTtl, TD.TimeDateID, TD.Priorities, TD.FixedDueTime,
    TD.Durationtime, TD.DueDateTime, TD.EndDateTime,
    (SELECT MAX(f.EndDateTime) FROM dbo.Follow_tbl f WHERE f.TaskID = tsk.TaskID) AS LastFollow
    FROM dbo.Tsk_tbl tsk WITH (UPDLOCK, HOLDLOCK)
    LEFT JOIN dbo.TimeDate_tbl TD WITH (UPDLOCK, HOLDLOCK) ON TD.TaskID = tsk.TaskID
    WHERE tsk.Complited = 0 OR EXISTS (SELECT 1 FROM dbo.TaskGroupMember member WHERE member.TaskID = tsk.TaskID AND member.LeftAt IS NULL)
    ORDER BY tsk.TaskID`, []);
  const byId = new Map();
  for (const row of rows) {
    const tid = taskGroupId(row.TaskID);
    if (byId.has(tid)) stop('MULTIPLE_SCHEDULE_ROWS', 'برای یک کار چند ردیف زمان ثبت شده است؛ پیش از بازچینی بررسی شود.');
    byId.set(tid, { ...row, TaskID: tid });
  }
  for (const member of state.members) if (!byId.has(Number(member.TaskID))) stop('INCOMPLETE_GROUP', 'اطلاعات یکی از اعضای گروه دریافت نشد.');
  return byId;
}

function coreInput(byId, state) {
  const tasks = [];
  for (const row of byId.values()) {
    if (Number(row.Complited) !== 1 && row.TimeDateID == null) {
      if (state.memberMap.has(row.TaskID)) stop('GROUP_UNSCHEDULED', 'یکی از اعضای فعال گروه هنوز زمان معتبر ندارد.');
      continue; // preserve ungrouped tasks not yet assigned a schedule
    }
    const current = { ...row };
    if (current.Priorities !== FIXED && Number(current.Complited) !== 1) {
      // Legacy non-fixed timestamps are only ordering keys. Seconds are discarded
      // in the in-memory key, never silently in a fixed appointment.
      for (const key of ['DueDateTime', 'EndDateTime']) if (current[key] != null) current[key] = asWall(current[key]).slice(0, 16) + ':00';
    }
    tasks.push(current);
  }
  return { tasks, groups: state.groups, members: state.members };
}

async function calculate(tx, state, byId, step5 = false, startFrom = null, conflictAllowed = null) {
  const wh = await loadWorkHoursFromSettings(tx);
  if (step5) return planTaskGroupSchedule({ ...coreInput(byId, state),
    startAt: legacy.normalizeScheduleStart(startFrom || nowWall(), wh, 5),
    adjustStart: (date) => legacy.normalizeScheduleStart(date, wh, 1),
    windowEndAt: (date) => legacy.workWindowEnd(date, wh), maxWindowMs: legacy.maxWorkWindowMs(wh), conflictAllowed,
  });
  return planTaskGroupSchedule({ ...coreInput(byId, state),
    startAt: ceilMinute(legacy.calculateInitialDueDateTime(nowWall(), wh)),
    adjustStart: (date) => ceilMinute(legacy.correctDueDateTime(date, wh)),
    windowEndAt: (date) => legacy.workWindowEnd(date, wh), maxWindowMs: legacy.maxWorkWindowMs(wh), conflictAllowed,
  });
}

async function persist(tx, state, before, plan) {
  const affectedGroups = new Set();
  // قطعه‌های قبلی در TaskSegment_tbl: قطعهٔ اول روی ردیف اصلی کار است و قطعه‌های ۲ به بعد اینجا‌اند؛
  // بدون این بررسی، کارِ تقسیم‌شدهٔ بدون تغییر جا می‌افتاد یا قطعهٔ کهنه باقی می‌ماند.
  let hasSeg = false;
  const segByTask = new Map();
  if (plan.assignments.length) {
    const idRows = await tx(`/* scheduler:segments-exists */ SELECT OBJECT_ID(N'dbo.TaskSegment_tbl') AS id`, []).catch(() => []);
    hasSeg = (idRows || [])[0]?.id != null;
    if (hasSeg) {
      const ids = plan.assignments.map((row) => row.taskId);
      const segRows = await tx(`/* scheduler:segments-load */ SELECT TaskID, SegNo, DueDateTime, EndDateTime FROM dbo.TaskSegment_tbl WHERE TaskID IN (${ids.map(() => '?').join(',')}) ORDER BY TaskID, SegNo`, ids);
      for (const s of segRows || []) {
        const tid = Number(s.TaskID);
        if (!segByTask.has(tid)) segByTask.set(tid, []);
        segByTask.get(tid).push({ segNo: Number(s.SegNo), startLocal: asWall(s.DueDateTime), endLocal: asWall(s.EndDateTime) });
      }
    }
  }
  for (const row of plan.assignments) {
    const old = before.get(row.taskId);
    const dur = legacy.durationToStr(row.durationMs);
    const segs = row.segments?.length ? row.segments : [{ startLocal: row.startLocal, endLocal: row.endLocal }];
    if (!hasSeg && segs.length > 1) stop('SEGMENT_TABLE_MISSING', 'جدول قطعه‌های کار (TaskSegment_tbl) وجود ندارد؛ برای جلوگیری از ناقص ذخیره‌شدن کار بلند، عملیات متوقف شد.');
    const existingSegs = segByTask.get(row.taskId) || [];
    const segsMatch = !hasSeg || (existingSegs.length === segs.length - 1 && existingSegs.every((s, i) => s.segNo === i + 2 && s.startLocal === segs[i + 1].startLocal && s.endLocal === segs[i + 1].endLocal));
    if (segsMatch && old?.TimeDateID != null && old.Priorities === row.priority && old.TaskPriority === row.priority && Number(old.FixedDueTime) === Number(row.fixed) && Number(old.TaskFixed) === Number(row.fixed) && legacy.parseDuration(old.Durationtime) === row.durationMs && asWall(old.DueDateTime) === row.startLocal && asWall(old.EndDateTime) === row.endLocal) continue;
    const due = wallToDate(row.startLocal), end = wallToDate(row.endLocal);
    await legacy.upsertTimeDate(row.taskId, row.priority, row.fixed ? 1 : 0, dur, due, end, tx);
    await legacy.syncTskTable(row.taskId, row.priority, row.fixed ? 1 : 0, dur, due, end, tx);
    if (hasSeg) {
      await tx(`/* scheduler:segments-clear */ DELETE FROM dbo.TaskSegment_tbl WHERE TaskID = ?`, [row.taskId]);
      for (let k = 1; k < segs.length; k++) await tx(`/* scheduler:segments-insert */ INSERT INTO dbo.TaskSegment_tbl (TaskID, SegNo, DueDateTime, EndDateTime) VALUES (?, ?, ?, ?)`, [row.taskId, k + 1, segs[k].startLocal, segs[k].endLocal]);
    }
    if (state.memberMap.has(row.taskId)) affectedGroups.add(state.memberMap.get(row.taskId));
  }
  return affectedGroups;
}

async function touch(tx, state, groups) {
  const versions = {};
  for (const gid of [...groups].sort((a, b) => a - b)) {
    const original = state.groupMap.get(gid);
    const rows = await tx(`/* scheduler:touch */ UPDATE dbo.TaskGroup SET ModifiedAt = SYSUTCDATETIME()
      OUTPUT SUBSTRING(CONVERT(varchar(32), CAST(INSERTED.Version AS VARBINARY(8)), 1), 3, 16) AS Version
      WHERE GroupID = ? AND SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) = ?`, [gid, original.Version]);
    if (rows.length !== 1) stop('GROUP_CHANGED', 'گروه هنگام ذخیره تغییر کرد؛ عملیات ذخیره نشد.');
    versions[gid] = rows[0].Version;
  }
  return versions;
}

async function groupedReschedule(tx, state, startFrom = null, report = null) {
  const before = await loadTasks(tx, state);
  const plan = await calculate(tx, state, before, true, startFrom);
  const touched = await persist(tx, state, before, plan);
  await touch(tx, state, touched);
  if (report && Array.isArray(report.split)) {
    const reportedUnits = new Set();
    for (const row of plan.assignments) {
      if (row.fixed || !row.segments?.length || row.segments.length < 2) continue;
      // اعضای یک گروه یک واحد زمان‌بندی مشترک‌اند؛ تقسیم آن فقط یک‌بار گزارش می‌شود.
      const unitKey = row.groupId != null ? `g:${row.groupId}` : `t:${row.taskId}`;
      if (reportedUnits.has(unitKey)) continue;
      reportedUnits.add(unitKey);
      report.split.push({ taskId: row.taskId, title: before.get(row.taskId)?.TaskTtl || '', priority: row.priority, durationMinutes: Math.round(row.durationMs / 60000), segments: row.segments.map((s) => ({ start: s.startLocal, end: s.endLocal })) });
    }
  }
  return plan.assignments.filter((row) => !row.fixed).length;
}

// Snapshot fingerprint is diagnostic only, never a permission, signature or
// replacement for locking and revalidation in the future write transaction.
const fingerprintScalar = (value) => {
  if (value == null) return null;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) stop('INVALID_SNAPSHOT', 'زمان تصویر داده معتبر نیست.');
    return value.toISOString();
  }
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  stop('INVALID_SNAPSHOT', 'مقدار تصویر داده معتبر نیست.');
};
async function splitFingerprint(tx, state, byId, wh, startAt, args, result) {
  const rows = await tx(`/* group-split:member-versions */ SELECT CONVERT(varchar(20), MemberID) AS MemberID,
    GroupID, TaskID, SyncEnabled, LeftAt, SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) AS MemberVersion
    FROM dbo.TaskGroupMember WITH (UPDLOCK, HOLDLOCK) WHERE LeftAt IS NULL ORDER BY GroupID, TaskID`, []);
  if (rows.length !== state.members.length) stop('MEMBERSHIP_CHANGED', 'عضویت‌ها تغییر کرده‌اند؛ دوباره بررسی کنید.');
  const current = new Map(state.members.map(m => [taskGroupId(m.TaskID), m]));
  const seenIds = new Set(), seenTasks = new Set();
  const members = rows.map(m => {
    const tid = taskGroupId(m.TaskID), gid = taskGroupId(m.GroupID), previous = current.get(tid);
    const mid = m.MemberID;
    if (typeof mid !== 'string' || !/^[1-9]\d{0,18}$/.test(mid) || BigInt(mid) > 9223372036854775807n ||
        m.LeftAt !== null || !previous || Number(previous.GroupID) !== gid ||
        Number(previous.SyncEnabled) !== Number(m.SyncEnabled) || seenIds.has(mid) || seenTasks.has(tid))
      stop('INVALID_SNAPSHOT', 'تصویر نسخهٔ عضویت‌ها معتبر نیست.');
    seenIds.add(mid); seenTasks.add(tid);
    return [gid, tid, mid, taskGroupVersion(m.MemberVersion), Number(m.SyncEnabled)];
  }).sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
  const groups = state.groups.map(g => [taskGroupId(g.GroupID), Number(g.IsActive), taskGroupVersion(g.Version)]).sort((a,b)=>a[0]-b[0]);
  // Include both schedule copies and identity; do not rely only on the visible
  // changed rows, because another unselected task can change the calculation.
  const fields = ['TaskID','Complited','TaskPriority','TaskFixed','TimeDateID','Priorities','FixedDueTime','Durationtime','DueDateTime','EndDateTime'];
  const tasks = [...byId.values()].sort((a,b)=>a.TaskID-b.TaskID).map(row=>fields.map(key=>fingerprintScalar(row[key])));
  const overrides = (args.fixedOverrides || []).map(o => [taskGroupId(o.taskId), new Date(scheduleWallMillis(o.startLocal)).toISOString(), new Date(scheduleWallMillis(o.endLocal)).toISOString()]).sort((a,b)=>a[0]-b[0]);
  const canonical = { format: 1, groupId: args.groupId, originTaskId: args.originTaskId,
    expectedGroupVersion: args.expectedGroupVersion, action: args.action,
    selectedTaskIds: result.selectedTaskIds, overrides, startAt: fingerprintScalar(startAt),
    workHours: ['startWork','restStart','restEnd','endWork'].map(k=>fingerprintScalar(wh[k])),
    groups, members, tasks, changes: result.changes };
  return createHash('sha256').update(JSON.stringify(canonical),'utf8').digest('hex');
}

// Internal diagnostic only. This result is not a write authorization: settings
// and other writers may change after (or independently of) this transaction.
// Never expose a route or use it to enable leave/dissolve without a separate
// locked revalidation/confirmation/atomic-write design and real SQL tests.
async function calculateSplitPreview(tx, state, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const groupId = taskGroupId(body.groupId), originTaskId = taskGroupId(body.originTaskId);
  const expectedGroupVersion = taskGroupVersion(body.expectedGroupVersion);
  const { action, taskIds, fixedOverrides } = body;
  const byId = await loadTasks(tx, state);
  const snapshot = coreInput(byId, state);
  // The production scheduler rounds non-fixed ordering keys to minutes. Do not
  // present that normalization as the actual stored value in this preview.
  for (const row of byId.values()) {
    if (Number(row.Complited) === 1 || row.TimeDateID == null || row.Priorities === FIXED) continue;
    for (const key of ['DueDateTime', 'EndDateTime']) if (row[key] != null && row[key] !== '') {
      const value = row[key];
      if ((value instanceof Date && value.getUTCMilliseconds() !== 0) ||
          (typeof value === 'string' && /\.\d*[1-9]/.test(value)))
        stop('PREVIEW_SUBMINUTE_TIME', 'زمان ثبت‌شده دقت کمتر از دقیقه دارد؛ پیش‌نمایش ایمن نیست.');
      try { scheduleWallMillis(asWall(value)); }
      catch { stop('PREVIEW_SUBMINUTE_TIME', 'زمان ثبت‌شده با دقت دقیقه معتبر نیست؛ پیش‌نمایش ایمن نیست.'); }
    }
  }
  // Hold the settings row/range until this transaction ends. The shared app
  // lock also serializes settings saves made through this application.
  await tx(`/* group-split:settings-lock */ SELECT SetID FROM dbo.Set_tbl WITH (UPDLOCK, HOLDLOCK) WHERE SetID = ?`, [1001]);
  const wh = await loadWorkHoursFromSettings(tx);
  const startAt = ceilMinute(legacy.calculateInitialDueDateTime(nowWall(), wh));
  const args = { groupId, originTaskId, expectedGroupVersion, action, taskIds, fixedOverrides };
  const result = planGroupSplitSchedule({ ...snapshot, ...args, startAt,
    adjustStart: date => ceilMinute(legacy.correctDueDateTime(date, wh)),
  });
  // A preview must not hide conflicting legacy schedule copies. The write path
  // repeats equivalent predicates in the same transaction before each UPDATE.
  if (result.ready) for (const change of result.changes) {
    if (!change.before.start || !change.before.end) stop('SCHEDULE_MIRROR_INVALID', 'زمان ثبت‌شدهٔ یکی از کارها کامل نیست.');
    const matches=await tx(`/* group-split:mirror-check */ SELECT t.TaskID FROM dbo.Tsk_tbl AS t WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN dbo.TimeDate_tbl AS td WITH (UPDLOCK, HOLDLOCK) ON td.TaskID = t.TaskID
      WHERE t.TaskID = ? AND t.Complited = 0
        AND t.Priorities = td.Priorities AND t.FixedDueTime = td.FixedDueTime AND t.Durationtime = td.Durationtime
        AND t.DueDateTime = td.DueDateTime AND t.EndDateTime = td.EndDateTime
        AND CAST(t.Due_Date AS date) = CAST(t.DueDateTime AS date) AND t.Due_Time = CAST(t.DueDateTime AS time)
        AND CAST(t.End_Date AS date) = CAST(t.EndDateTime AS date) AND t.End_Time = CAST(t.EndDateTime AS time)
        AND td.DueDateTime = CONVERT(datetime, ?, 120) AND td.EndDateTime = CONVERT(datetime, ?, 120)`,
      [change.taskId,change.before.start,change.before.end]);
    if(matches.length!==1 || Number(matches[0].TaskID)!==change.taskId) stop('SCHEDULE_MIRROR_INVALID','زمان‌های ثبت‌شدهٔ یکی از کارها ناسازگار یا تغییر کرده‌اند.');
  }
  const previewFingerprint = result.ready ? await splitFingerprint(tx, state, byId, wh, startAt, args, result) : null;
  return { ...result, previewFingerprint, illustrativeOnly: true, authorizesWrite: false };
}
export async function previewGroupSplitSchedule(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  taskGroupId(body.groupId); taskGroupId(body.originTaskId); taskGroupVersion(body.expectedGroupVersion);
  return run((tx, state) => calculateSplitPreview(tx, state, body));
}

// Read-only comparison in a NEW transaction; a match cannot authorize a later
// write. A future write must recompute and compare while holding its own locks.
export async function revalidateGroupSplitPreview(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      typeof body.expectedFingerprint !== 'string' || !/^[0-9a-f]{64}$/i.test(body.expectedFingerprint))
    stop('INVALID_PREVIEW', 'شناسهٔ پیش‌نمایش معتبر نیست.', 400);
  const current = await previewGroupSplitSchedule(body);
  return { matches: current.ready && current.previewFingerprint === body.expectedFingerprint.toLowerCase(),
    current, authorizesWrite: false };
}

// Internal, deliberately narrow prototype: only departures requiring NO schedule
// writes. Never expose through a route or call with real data before isolated SQL
// Server concurrency/rollback testing and the rest of group management are ready.
const splitUuid = value => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value))
    stop('INVALID_OPERATION_ID', 'شناسهٔ درخواست معتبر نیست.', 400);
  return value.toLowerCase();
};
function prepareUnchangedSplit(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const groupId = taskGroupId(body.groupId), originTaskId = taskGroupId(body.originTaskId),
    expectedGroupVersion = taskGroupVersion(body.expectedGroupVersion), requestId = splitUuid(body.requestId);
  if (!['leave','dissolve'].includes(body.action) || body.confirmMembership !== true ||
      (body.action === 'dissolve' && body.confirmDissolve !== true))
    stop('CONFIRMATION_REQUIRED', 'انتخاب و تأیید صریح جداسازی لازم است.', 400);
  if (!Array.isArray(body.taskIds) || !body.taskIds.length || body.taskIds.length > 250) stop('INVALID_TARGETS', 'اعضای انتخاب‌شده معتبر نیستند.', 400);
  const taskIds = taskGroupIds(body.taskIds);
  if (taskIds.length !== body.taskIds.length) stop('DUPLICATE_TARGETS', 'عضو تکراری انتخاب شده است.', 400);
  if (!Array.isArray(body.fixedOverrides ?? []) || (body.fixedOverrides ?? []).length !== 0)
    stop('SPLIT_SCHEDULE_WRITE_NOT_SUPPORTED', 'تغییر زمان در این مرحله فعال نیست.');
  if (typeof body.expectedFingerprint !== 'string' || !/^[0-9a-f]{64}$/i.test(body.expectedFingerprint))
    stop('INVALID_PREVIEW', 'شناسهٔ پیش‌نمایش معتبر نیست.', 400);
  const operationKind = body.action === 'leave' ? 'MEMBER_LEAVE' : 'GROUP_DISSOLVE';
  const canonical = { operationKind, groupId, originTaskId, expectedGroupVersion, action:body.action, taskIds,
    expectedFingerprint:body.expectedFingerprint.toLowerCase(), confirmMembership:true, confirmDissolve:body.action === 'dissolve' };
  return { ...canonical, requestId, payloadHash:createHash('sha256').update(JSON.stringify(canonical),'utf8').digest('hex') };
}
function replayUnchangedSplit(row, p) {
  if (String(row.RequestID).toLowerCase() !== p.requestId || Number(row.GroupID) !== p.groupId || row.OperationKind !== p.operationKind || row.PayloadHash !== p.payloadHash)
    stop('REQUEST_ID_REUSED', 'شناسهٔ درخواست قبلاً برای عملیات دیگری استفاده شده است.');
  let r;
  try {
    r=JSON.parse(row.ResultJSON);
    if (!r || r.requestId!==p.requestId || r.operationKind!==p.operationKind || r.groupId!==p.groupId || r.originTaskId!==p.originTaskId || r.action!==p.action ||
        !Array.isArray(r.selectedTaskIds) || JSON.stringify(r.selectedTaskIds)!==JSON.stringify(p.taskIds) ||
        r.dissolved!==(p.action==='dissolve') || r.scheduleWrites!==false || r.replayed!==false ||
        taskGroupVersion(r.groupVersion)!==r.groupVersion || r.groupVersion===p.expectedGroupVersion) throw Error('invalid');
  } catch { stop('OPERATION_RESULT_INVALID', 'رسید عملیات معتبر نیست؛ پیش از تکرار بررسی شود.'); }
  return {...r,replayed:true};
}
export async function splitGroupWithoutScheduleChanges(body) {
  const p=prepareUnchangedSplit(body);
  return run(async (tx,state) => {
    await lockGroup(tx,p.groupId,true);
    const receipts=await tx(`/* group-split-write:operation */ SELECT RequestID, GroupID, OperationKind, PayloadHash, ResultJSON
      FROM dbo.TaskGroupOperation WITH (UPDLOCK, HOLDLOCK) WHERE RequestID = ?`,[p.requestId]);
    if (receipts.length>1) stop('OPERATION_RESULT_INVALID', 'رسیدهای عملیات تکراری‌اند.');
    if (receipts.length) return replayUnchangedSplit(receipts[0],p);
    const current=await calculateSplitPreview(tx,state,{...p,fixedOverrides:[]});
    if (!current.ready) stop('GROUP_SPLIT_BLOCKED', 'جداسازی با وضعیت فعلی قابل انجام نیست؛ پیش‌نمایش را بررسی کنید.');
    if (current.previewFingerprint!==p.expectedFingerprint) stop('GROUP_PREVIEW_CHANGED', 'اطلاعات پس از پیش‌نمایش تغییر کرده است؛ دوباره بررسی کنید.');
    if (current.changes.length || current.requiresScheduleConfirmation) stop('SPLIT_SCHEDULE_WRITE_NOT_SUPPORTED', 'این جداسازی به تغییر زمان نیاز دارد و هنوز فعال نیست.');
    const rows=await tx(`/* group-split-write:members */ SELECT CONVERT(varchar(20), MemberID) AS MemberID, GroupID, TaskID, SyncEnabled, LeftAt,
      SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) AS MemberVersion FROM dbo.TaskGroupMember WITH (UPDLOCK, HOLDLOCK)
      WHERE GroupID = ? AND LeftAt IS NULL ORDER BY TaskID`,[p.groupId]);
    const selected=new Set(p.taskIds), targets=rows.filter(row=>selected.has(taskGroupId(row.TaskID)));
    if (targets.length!==p.taskIds.length || new Set(targets.map(row=>taskGroupId(row.TaskID))).size!==p.taskIds.length)
      stop('MEMBERSHIP_CHANGED', 'اعضای انتخاب‌شده تغییر کرده‌اند.');
    for (const row of targets) {
      const mid=String(row.MemberID), tid=taskGroupId(row.TaskID), ver=taskGroupVersion(row.MemberVersion);
      if (!/^[1-9]\d{0,18}$/.test(mid) || BigInt(mid)>9223372036854775807n || Number(row.GroupID)!==p.groupId || row.LeftAt!==null)
        stop('INVALID_SNAPSHOT', 'عضویت انتخاب‌شده معتبر نیست.');
      const updated=await tx(`/* group-split-write:leave */ UPDATE dbo.TaskGroupMember SET LeftAt = SYSUTCDATETIME()
        OUTPUT CONVERT(varchar(20), INSERTED.MemberID) AS MemberID, INSERTED.GroupID, INSERTED.TaskID
        WHERE GroupID = ? AND TaskID = ? AND MemberID = CONVERT(bigint, ?) AND SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) = ? AND LeftAt IS NULL`,[p.groupId,tid,mid,ver]);
      if (updated.length!==1 || String(updated[0].MemberID)!==mid || Number(updated[0].GroupID)!==p.groupId || Number(updated[0].TaskID)!==tid)
        stop('MEMBERSHIP_CHANGED', 'عضویت تغییر کرد؛ عملیات ذخیره نشد.');
    }
    const query=p.action==='dissolve'
      ? `/* group-split-write:dissolve */ UPDATE dbo.TaskGroup SET IsActive = 0, ClosedAt = SYSUTCDATETIME(), ModifiedAt = SYSUTCDATETIME() OUTPUT SUBSTRING(CONVERT(varchar(32), CAST(INSERTED.Version AS VARBINARY(8)), 1), 3, 16) AS Version WHERE GroupID = ? AND IsActive = 1 AND SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) = ?`
      : `/* group-split-write:touch */ UPDATE dbo.TaskGroup SET ModifiedAt = SYSUTCDATETIME() OUTPUT SUBSTRING(CONVERT(varchar(32), CAST(INSERTED.Version AS VARBINARY(8)), 1), 3, 16) AS Version WHERE GroupID = ? AND IsActive = 1 AND SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) = ?`;
    const updated=await tx(query,[p.groupId,p.expectedGroupVersion]);
    if (updated.length!==1) stop('GROUP_CHANGED', 'گروه تغییر کرد؛ عملیات ذخیره نشد.');
    const groupVersion=taskGroupVersion(updated[0].Version);
    if (groupVersion===p.expectedGroupVersion) stop('GROUP_CHANGED', 'نسخهٔ گروه به‌روز نشد.');
    const result={requestId:p.requestId,operationKind:p.operationKind,groupId:p.groupId,originTaskId:p.originTaskId,
      action:p.action,selectedTaskIds:p.taskIds,dissolved:p.action==='dissolve',scheduleWrites:false,groupVersion,replayed:false};
    const saved=await tx(`/* group-split-write:remember */ INSERT INTO dbo.TaskGroupOperation (RequestID, GroupID, OperationKind, PayloadHash, ResultJSON)
      OUTPUT INSERTED.RequestID, INSERTED.GroupID VALUES (?, ?, ?, ?, ?)`,[p.requestId,p.groupId,p.operationKind,p.payloadHash,JSON.stringify(result)]);
    if (saved.length!==1 || splitUuid(String(saved[0].RequestID))!==p.requestId || Number(saved[0].GroupID)!==p.groupId)
      stop('OPERATION_WRITE_FAILED', 'ثبت رسید انجام نشد؛ تغییرات ذخیره نشدند.');
    return result;
  });
}

// Internal prototype only: no route, no calls against real data until isolated
// SQL Server concurrency, rollback and full group-management coverage are tested.
function prepareScheduledSplit(body) {
  if (!body || body.confirmSchedule !== true || !Array.isArray(body.fixedOverrides ?? []))
    stop('SCHEDULE_CONFIRMATION_REQUIRED','تأیید صریح تغییرهای زمان‌بندی لازم است.',400);
  const base=prepareUnchangedSplit({...body,fixedOverrides:[]});
  const fixedOverrides=(body.fixedOverrides ?? []).map(o=>({taskId:taskGroupId(o?.taskId),
    startLocal:new Date(scheduleWallMillis(o?.startLocal)).toISOString().slice(0,19).replace('T',' '),
    endLocal:new Date(scheduleWallMillis(o?.endLocal)).toISOString().slice(0,19).replace('T',' ')})).sort((a,b)=>a.taskId-b.taskId);
  if(fixedOverrides.length>base.taskIds.length || new Set(fixedOverrides.map(o=>o.taskId)).size!==fixedOverrides.length)
    stop('INVALID_OVERRIDE','زمان‌های جایگزین معتبر نیستند.',400);
  const {requestId}=base;
  const canonical={operationKind:base.action==='leave'?'MEMBER_LEAVE_SCHEDULE':'GROUP_DISSOLVE_SCHEDULE',groupId:base.groupId,
    originTaskId:base.originTaskId,expectedGroupVersion:base.expectedGroupVersion,action:base.action,taskIds:base.taskIds,
    expectedFingerprint:base.expectedFingerprint,confirmMembership:true,confirmDissolve:base.confirmDissolve,confirmSchedule:true,fixedOverrides};
  return {...canonical,requestId,payloadHash:createHash('sha256').update(JSON.stringify(canonical),'utf8').digest('hex')};
}
function replayScheduledSplit(row,p) {
  if (String(row.RequestID).toLowerCase()!==p.requestId || Number(row.GroupID)!==p.groupId || row.OperationKind!==p.operationKind || row.PayloadHash!==p.payloadHash)
    stop('REQUEST_ID_REUSED','شناسهٔ درخواست قبلاً برای عملیات دیگری استفاده شده است.');
  let r;
  try {
    r=JSON.parse(row.ResultJSON);
    if(!r || r.requestId!==p.requestId || r.operationKind!==p.operationKind || r.groupId!==p.groupId || r.originTaskId!==p.originTaskId || r.action!==p.action ||
       JSON.stringify(r.selectedTaskIds)!==JSON.stringify(p.taskIds) || r.dissolved!==(p.action==='dissolve') || r.scheduleWrites!==true || r.replayed!==false ||
       taskGroupVersion(r.groupVersion)!==r.groupVersion || r.groupVersion===p.expectedGroupVersion || !r.groupVersions || r.groupVersions[p.groupId]!==r.groupVersion ||
       !Array.isArray(r.scheduleChangedTaskIds) || r.scheduleChangedTaskIds.length===0 || r.scheduleChangedTaskIds.some((id,i)=>taskGroupId(id)!==id || (i>0 && r.scheduleChangedTaskIds[i-1]>=id))) throw Error('invalid');
    for(const [gid,ver] of Object.entries(r.groupVersions)) if(String(taskGroupId(gid))!==gid || taskGroupVersion(ver)!==ver) throw Error('invalid');
  } catch { stop('OPERATION_RESULT_INVALID','رسید عملیات معتبر نیست؛ پیش از تکرار بررسی شود.'); }
  return {...r,replayed:true};
}
export async function splitGroupWithScheduleChanges(body) {
  const p=prepareScheduledSplit(body);
  return run(async (tx,state) => {
    await lockGroup(tx,p.groupId,true);
    const receipts=await tx(`/* group-split-write:operation */ SELECT RequestID, GroupID, OperationKind, PayloadHash, ResultJSON
      FROM dbo.TaskGroupOperation WITH (UPDLOCK, HOLDLOCK) WHERE RequestID = ?`,[p.requestId]);
    if (receipts.length>1) stop('OPERATION_RESULT_INVALID', 'رسیدهای عملیات تکراری‌اند.');
    if (receipts.length) return replayScheduledSplit(receipts[0],p);
    const current=await calculateSplitPreview(tx,state,p);
    if (!current.ready) stop('GROUP_SPLIT_BLOCKED', 'جداسازی با وضعیت فعلی قابل انجام نیست؛ پیش‌نمایش را بررسی کنید.');
    if (current.previewFingerprint!==p.expectedFingerprint) stop('GROUP_PREVIEW_CHANGED', 'اطلاعات پس از پیش‌نمایش تغییر کرده است؛ دوباره بررسی کنید.');
    if (!current.changes.length) stop('SPLIT_SCHEDULE_NOT_NEEDED', 'این جداسازی به تغییر زمان نیاز ندارد.');
    // Null or inconsistent old values must be repaired explicitly, never guessed.
    if (current.changes.some(c=>!c.before.start || !c.before.end)) stop('SCHEDULE_MIRROR_INVALID', 'زمان ثبت‌شدهٔ یکی از کارها کامل نیست.');
    const rows=await tx(`/* group-split-write:members */ SELECT CONVERT(varchar(20), MemberID) AS MemberID, GroupID, TaskID, SyncEnabled, LeftAt,
      SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) AS MemberVersion FROM dbo.TaskGroupMember WITH (UPDLOCK, HOLDLOCK)
      WHERE GroupID = ? AND LeftAt IS NULL ORDER BY TaskID`,[p.groupId]);
    const selected=new Set(p.taskIds), targets=rows.filter(row=>selected.has(taskGroupId(row.TaskID)));
    if (targets.length!==p.taskIds.length || new Set(targets.map(row=>taskGroupId(row.TaskID))).size!==p.taskIds.length)
      stop('MEMBERSHIP_CHANGED', 'اعضای انتخاب‌شده تغییر کرده‌اند.');
    for (const row of targets) {
      const mid=String(row.MemberID), tid=taskGroupId(row.TaskID), ver=taskGroupVersion(row.MemberVersion);
      if (!/^[1-9]\d{0,18}$/.test(mid) || BigInt(mid)>9223372036854775807n || Number(row.GroupID)!==p.groupId || row.LeftAt!==null)
        stop('INVALID_SNAPSHOT', 'عضویت انتخاب‌شده معتبر نیست.');
      const updated=await tx(`/* group-split-write:leave */ UPDATE dbo.TaskGroupMember SET LeftAt = SYSUTCDATETIME()
        OUTPUT CONVERT(varchar(20), INSERTED.MemberID) AS MemberID, INSERTED.GroupID, INSERTED.TaskID
        WHERE GroupID = ? AND TaskID = ? AND MemberID = CONVERT(bigint, ?) AND SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) = ? AND LeftAt IS NULL`,[p.groupId,tid,mid,ver]);
      if (updated.length!==1 || String(updated[0].MemberID)!==mid || Number(updated[0].GroupID)!==p.groupId || Number(updated[0].TaskID)!==tid)
        stop('MEMBERSHIP_CHANGED', 'عضویت تغییر کرد؛ عملیات ذخیره نشد.');
    }
    // Only the already-previewed start/end fields are written. The guarded task
    // UPDATE refuses mismatched legacy split fields or mirrored schedule copies.
    const affectedGroups = new Set([p.groupId]);
    for (const change of current.changes) {
      const { taskId, before, after } = change;
      const due=after.start, end=after.end;
      const updatedTask=await tx(`/* group-split-reschedule:task */ UPDATE t
        SET DueDateTime = CONVERT(datetime, ?, 120), EndDateTime = CONVERT(datetime, ?, 120),
            Due_Date = CONVERT(datetime, ?, 120), Due_Time = CONVERT(time, ?, 108),
            End_Date = CONVERT(datetime, ?, 120), End_Time = CONVERT(time, ?, 108)
        OUTPUT INSERTED.TaskID FROM dbo.Tsk_tbl AS t
        INNER JOIN dbo.TimeDate_tbl AS td ON td.TaskID = t.TaskID
        WHERE t.TaskID = ? AND t.Complited = 0
          AND t.Priorities = td.Priorities AND t.FixedDueTime = td.FixedDueTime AND t.Durationtime = td.Durationtime
          AND t.DueDateTime = td.DueDateTime AND t.EndDateTime = td.EndDateTime
          AND CAST(t.Due_Date AS date) = CAST(t.DueDateTime AS date) AND t.Due_Time = CAST(t.DueDateTime AS time)
          AND CAST(t.End_Date AS date) = CAST(t.EndDateTime AS date) AND t.End_Time = CAST(t.EndDateTime AS time)
          AND td.DueDateTime = CONVERT(datetime, ?, 120) AND td.EndDateTime = CONVERT(datetime, ?, 120)`,
        [due,end,due,due.slice(11,19),end,end.slice(11,19),taskId,before.start,before.end]);
      if (updatedTask.length!==1 || Number(updatedTask[0].TaskID)!==taskId) stop('SCHEDULE_MIRROR_INVALID', 'زمان‌های ثبت‌شدهٔ یکی از کارها ناسازگار یا تغییر کرده‌اند.');
      const updatedTime=await tx(`/* group-split-reschedule:time */ UPDATE dbo.TimeDate_tbl
        SET DueDateTime = CONVERT(datetime, ?, 120), EndDateTime = CONVERT(datetime, ?, 120)
        OUTPUT INSERTED.TaskID WHERE TaskID = ? AND DueDateTime = CONVERT(datetime, ?, 120) AND EndDateTime = CONVERT(datetime, ?, 120)`,
        [due,end,taskId,before.start,before.end]);
      if (updatedTime.length!==1 || Number(updatedTime[0].TaskID)!==taskId) stop('SCHEDULE_CHANGED', 'زمان کار هنگام ذخیره تغییر کرد.');
      const gid=state.memberMap.get(taskId); if (gid) affectedGroups.add(gid);
    }
    const query=p.action==='dissolve'
      ? `/* group-split-write:dissolve */ UPDATE dbo.TaskGroup SET IsActive = 0, ClosedAt = SYSUTCDATETIME(), ModifiedAt = SYSUTCDATETIME() OUTPUT SUBSTRING(CONVERT(varchar(32), CAST(INSERTED.Version AS VARBINARY(8)), 1), 3, 16) AS Version WHERE GroupID = ? AND IsActive = 1 AND SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) = ?`
      : `/* group-split-write:touch */ UPDATE dbo.TaskGroup SET ModifiedAt = SYSUTCDATETIME() OUTPUT SUBSTRING(CONVERT(varchar(32), CAST(INSERTED.Version AS VARBINARY(8)), 1), 3, 16) AS Version WHERE GroupID = ? AND IsActive = 1 AND SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) = ?`;
    const updated=await tx(query,[p.groupId,p.expectedGroupVersion]);
    if (updated.length!==1) stop('GROUP_CHANGED', 'گروه تغییر کرد؛ عملیات ذخیره نشد.');
    const groupVersion=taskGroupVersion(updated[0].Version);
    if (groupVersion===p.expectedGroupVersion) stop('GROUP_CHANGED', 'نسخهٔ گروه به‌روز نشد.');
    const groupVersions={ [p.groupId]:groupVersion };
    for (const gid of [...affectedGroups].filter(gid=>gid!==p.groupId).sort((a,b)=>a-b)) {
      const original=state.groupMap.get(gid); if (!original) stop('GROUP_STATE_INVALID', 'گروه کار تغییر کرده است.');
      const touched=await tx(`/* group-split-reschedule:touch-other */ UPDATE dbo.TaskGroup SET ModifiedAt = SYSUTCDATETIME()
        OUTPUT SUBSTRING(CONVERT(varchar(32), CAST(INSERTED.Version AS VARBINARY(8)), 1), 3, 16) AS Version WHERE GroupID = ? AND IsActive = 1 AND SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) = ?`,[gid,original.Version]);
      if(touched.length!==1) stop('GROUP_CHANGED', 'نسخهٔ یکی از گروه‌ها تغییر کرد.');
      const v=taskGroupVersion(touched[0].Version); if(v===original.Version) stop('GROUP_CHANGED','نسخهٔ گروه به‌روز نشد.'); groupVersions[gid]=v;
    }
    const result={requestId:p.requestId,operationKind:p.operationKind,groupId:p.groupId,originTaskId:p.originTaskId,
      action:p.action,selectedTaskIds:p.taskIds,dissolved:p.action==='dissolve',scheduleWrites:true,
      scheduleChangedTaskIds:current.changes.map(c=>c.taskId).sort((a,b)=>a-b),groupVersion,groupVersions,replayed:false};
    const saved=await tx(`/* group-split-write:remember */ INSERT INTO dbo.TaskGroupOperation (RequestID, GroupID, OperationKind, PayloadHash, ResultJSON)
      OUTPUT INSERTED.RequestID, INSERTED.GroupID VALUES (?, ?, ?, ?, ?)`,[p.requestId,p.groupId,p.operationKind,p.payloadHash,JSON.stringify(result)]);
    if (saved.length!==1 || splitUuid(String(saved[0].RequestID))!==p.requestId || Number(saved[0].GroupID)!==p.groupId)
      stop('OPERATION_WRITE_FAILED', 'ثبت رسید انجام نشد؛ تغییرات ذخیره نشدند.');
    return result;
  });
}


// startLocal: رشتهٔ «YYYY-MM-DD HH:mm» از کاربر، یا خالی = زمان فعلی سیستم.
export async function rescheduleTasks(startLocal = null, report = null) {
  let startFrom = null;
  if (startLocal != null && startLocal !== '') {
    startFrom = legacy.parseStartLocal(startLocal);
    if (!startFrom) stop('INVALID_START', 'زمان شروع معتبر نیست.', 400);
  }
  return run((tx, state) => state.members.length ? groupedReschedule(tx, state, startFrom, report) : legacy.rescheduleAll(tx, startFrom, report));
}

// مسیر قدیمی update-schedule حذف شده است؛ دکمهٔ «بارگذاری مجدد صفحه» فقط رفرش فرانت است و زمان‌بندی را تغییر نمی‌دهد.

// مشکلات زمانی یک بازهٔ ثابت: تعطیلی (ثابت شمسی یا ثبت‌شده در پایگاه داده)،
// روز غیرکاری، یا خارج از ساعت کاری. برای هشدار تأیید/رد پیش از ذخیره استفاده می‌شود.
export function fixedTimeProblems(due, end, wh) {
  const sod = (d) => d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
  const reasons = [];
  const points = [['شروع', due], ['پایان', new Date(end.getTime() - 60000)]];
  for (const [label, pt] of points) {
    if (!pt || isNaN(pt.getTime())) continue;
    const w = pt.getUTCDay();
    if (w === 4 || w === 5) reasons.push(`${label} در روز غیرکاری (پنجشنبه/جمعه) است`);
    else if (legacy.isHolidayWallMs(pt.getTime(), wh)) reasons.push(`${label} در روز تعطیل رسمی است`);
    const t = sod(pt);
    if (wh && t < sod(wh.startWork)) reasons.push(`${label} پیش از شروع ساعت کاری است`);
    else if (wh && t >= sod(wh.endWork)) reasons.push(`${label} پس از پایان ساعت کاری است`);
    else if (wh && sod(wh.restStart) < sod(wh.restEnd) && t >= sod(wh.restStart) && t < sod(wh.restEnd)) reasons.push(`${label} در زمان استراحت است`);
  }
  return [...new Set(reasons)];
}

export async function saveTaskSchedule(body) {
  const tid = taskGroupId(body?.taskId), priority = body?.priority;
  if (!PRIORITIES.includes(priority)) stop('INVALID_PRIORITY', 'اولویت معتبر را انتخاب کنید.', 400);
  const fixed = priority === FIXED;
  let due, end, durationMs;
  if (fixed) {
    try {
      due = new Date(scheduleWallMillis(body.startLocal)); end = new Date(scheduleWallMillis(body.endLocal));
    } catch (error) {
      if (error instanceof GroupScheduleError) stop('INVALID_TIME', error.message, 400);
      throw error;
    }
    durationMs = end - due;
  } else {
    const h = Number(normalizeDigits(body.hours ?? 0)), m = Number(normalizeDigits(body.minutes ?? 0));
    if (!Number.isSafeInteger(h) || !Number.isSafeInteger(m) || h < 0 || m < 0 || m > 59) stop('INVALID_DURATION', 'برآورد زمانی معتبر نیست.', 400);
    durationMs = (h * 60 + m) * 60000;
  }
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) stop('INVALID_DURATION', 'پایان باید بعد از شروع و مدت باید مثبت باشد.', 400);
  return run(async (tx, state) => {
    const owners = await tx(`/* scheduler:owner */ SELECT TaskID, Complited FROM dbo.Tsk_tbl WITH (UPDLOCK, HOLDLOCK) WHERE TaskID = ?`, [tid]);
    if (!owners.length) stop('TASK_NOT_FOUND', 'کار موردنظر پیدا نشد.', 404);
    if (fixed && body?.acceptFixedHolidayTime !== true) {
      const wh = await loadWorkHoursFromSettings(tx);
      const problems = fixedTimeProblems(due, end, wh);
      if (problems.length) return { success: false, fixedTimeWarning: true, problems, due: dbToWall(due), end: dbToWall(end) };
    }
    if (!state.members.length) {
      if (fixed) {
        const conflicts = await legacy.findFixedOverlaps(tid, due, end, tx);
        if (conflicts.length) return { success: false, overlap: true, conflicts: conflicts.map((row) => row.TaskID) };
      } else ({ due, end } = await legacy.computeNonFixedSchedule(tid, priority, durationMs, tx));
      await legacy.upsertTimeDate(tid, priority, fixed ? 1 : 0, legacy.durationToStr(durationMs), due, end, tx);
      await legacy.syncTskTable(tid, priority, fixed ? 1 : 0, legacy.durationToStr(durationMs), due, end, tx);
      await legacy.sortNonFixedTasks(tid, due, end, tx);
      await tx(`UPDATE Tsk_tbl SET Temporary = 0 WHERE TaskID = ?`, [tid]);
      return { success: true, due: dbToWall(due), end: dbToWall(end) };
    }
    // Older forms do not supply a group version yet: fail safely instead of
    // writing one member from a stale window. New group UI must provide it.
    const gid = state.memberMap.get(tid);
    if (gid) {
      if (!body.expectedGroupVersion) stop('GROUP_VERSION_REQUIRED', 'اطلاعات گروه را تازه‌سازی و از فرم گروه‌آگاه استفاده کنید.', 428);
      if (taskGroupVersion(body.expectedGroupVersion) !== state.groupMap.get(gid).Version) stop('GROUP_CHANGED', 'گروه پس از بازشدن پنجره تغییر کرده است.');
    }
    const before = await loadTasks(tx, state), next = new Map([...before].map(([id, row]) => [id, { ...row }]));
    if (!next.has(tid) || Number(owners[0].Complited) === 1) stop('TASK_NOT_SCHEDULABLE', 'در حالت گروهی، زمان‌بندی کار تکمیل‌شده باید جداگانه بررسی شود.');
    const targets = gid ? state.members.filter((member) => Number(member.GroupID) === gid && Number(next.get(Number(member.TaskID))?.Complited) === 0).map((member) => Number(member.TaskID)) : [tid];
    if (!fixed) {
      const wh = await loadWorkHoursFromSettings(tx);
      due = ceilMinute(legacy.calculateInitialDueDateTime(nowWall(), wh)); end = new Date(due.getTime() + durationMs);
    }
    for (const id of targets) Object.assign(next.get(id), { Priorities: priority, TaskPriority: priority, FixedDueTime: fixed ? 1 : 0, TaskFixed: fixed ? 1 : 0, Durationtime: legacy.durationToStr(durationMs), DueDateTime: due, EndDateTime: end, TimeDateID: next.get(id).TimeDateID ?? -1 });
    // فقط تداخل‌های مربوط به واحدهای در حال ویرایش بررسی می‌شوند؛ تداخل‌های قدیمیِ
    // کارهای دیگر جلوی ذخیره را نمی‌گیرند و اعضای همان گروه یک واحدند و با هم تداخل ندارند.
    const targetSet = new Set(targets);
    const unchangedFixed = fixed && targets.every((id) => {
      const old = before.get(id);
      return old && old.TimeDateID != null && old.Priorities === FIXED && Number(old.FixedDueTime) === 1
        && asWall(old.DueDateTime) === asWall(due) && asWall(old.EndDateTime) === asWall(end);
    });
    const conflictAllowed = (a, b) => {
      const aEdited = a.taskIds.some((id) => targetSet.has(id));
      const bEdited = b.taskIds.some((id) => targetSet.has(id));
      if (!aEdited && !bEdited) return false;
      if (unchangedFixed) return false;
      return true;
    };
    let plan;
    try {
      plan = await calculate(tx, state, next, false, null, conflictAllowed); // validate everything before the first write
    } catch (error) {
      if (error instanceof GroupScheduleError && error.code === 'FIXED_CONFLICT') {
        // در پاسخ تداخل فقط کارهای واحدهای دیگر گزارش می‌شوند؛ اعضای همان گروه تداخل نیستند.
        const others = new Set();
        let limited = !!error.details?.limited;
        for (const c of error.details?.conflicts || []) {
          const units = Array.isArray(c.units) ? c.units : [c.taskIds];
          const involvesTarget = units.some((ids) => ids.some((id) => targetSet.has(id)));
          if (!involvesTarget) continue;
          for (const ids of units) if (!ids.some((id) => targetSet.has(id))) ids.forEach((id) => others.add(id));
        }
        if (others.size) throw new GroupScheduleError('FIXED_CONFLICT', error.message, {
          conflicts: [{ taskIds: [...others].sort((a, b) => a - b), groupIds: [] }], limited,
        });
        throw error;
      }
      throw error;
    }
    const touched = await persist(tx, state, before, plan);
    for (const id of targets) await tx(`UPDATE Tsk_tbl SET Temporary = 0 WHERE TaskID = ?`, [id]);
    const versions = await touch(tx, state, touched);
    const selected = plan.assignments.find((row) => row.taskId === tid);
    return { success: true, due: selected.startLocal, end: selected.endLocal, affectedTaskIds: targets, groupVersion: gid ? versions[gid] || state.groupMap.get(gid).Version : null };
  });
}

export async function moveFixedTaskSchedules(value, opts = {}) {
  const minutes = Number(normalizeDigits(value));
  if (!Number.isSafeInteger(minutes) || !Number.isSafeInteger(minutes * 60000)) stop('INVALID_SHIFT', 'مقدار جابه‌جایی باید دقیقهٔ صحیح باشد.', 400);
  const acceptHolidayTime = opts?.acceptFixedHolidayTime === true;
  return run(async (tx, state) => {
    const wh = await loadWorkHoursFromSettings(tx);
    if (!state.members.length) {
      if (!acceptHolidayTime) {
        const fixedRows = await tx(`/* scheduler:move-preview */ SELECT TD.TaskID, tsk.TaskTtl, TD.DueDateTime, TD.EndDateTime FROM TimeDate_tbl TD LEFT JOIN Tsk_tbl tsk ON TD.TaskID = tsk.TaskID WHERE (TD.FixedDueTime = 1) AND (tsk.Complited = 0)`, []);
        const items = [];
        for (const row of fixedRows) {
          const due = new Date(new Date(row.DueDateTime).getTime() + minutes * 60000);
          const end = new Date(new Date(row.EndDateTime).getTime() + minutes * 60000);
          const problems = fixedTimeProblems(due, end, wh);
          if (problems.length) items.push({ taskId: Number(row.TaskID), title: row.TaskTtl || '', due: dbToWall(due), end: dbToWall(end), problems });
        }
        if (items.length) return { needsConfirm: true, items };
      }
      const moved = await legacy.moveFixedTasksForward(minutes, tx);
      return { moved };
    }
    const before = await loadTasks(tx, state), next = new Map([...before].map(([id, row]) => [id, { ...row }]));
    for (const row of next.values()) if (Number(row.Complited) === 0 && row.TimeDateID != null && Number(row.FixedDueTime) === 1) {
      row.DueDateTime = new Date(scheduleWallMillis(row.DueDateTime) + minutes * 60000);
      row.EndDateTime = new Date(scheduleWallMillis(row.EndDateTime) + minutes * 60000);
    }
    if (!acceptHolidayTime) {
      const items = [];
      for (const row of next.values()) {
        if (Number(row.Complited) !== 0 || row.TimeDateID == null || Number(row.FixedDueTime) !== 1) continue;
        const problems = fixedTimeProblems(new Date(row.DueDateTime), new Date(row.EndDateTime), wh);
        if (problems.length) items.push({ taskId: Number(row.TaskID), title: row.TaskTtl || row.Title || '', due: dbToWall(new Date(row.DueDateTime)), end: dbToWall(new Date(row.EndDateTime)), problems });
      }
      if (items.length) return { needsConfirm: true, items };
    }
    const plan = await calculate(tx, state, next);
    const touched = await persist(tx, state, before, plan); await touch(tx, state, touched);
    return { moved: plan.assignments.filter((row) => !row.fixed).length };
  });
}

export async function correctTaskPriorities() {
  return run(async (tx, state) => {
    if (!state.members.length) return legacy.correctPriorityNames(tx);
    const byId = await loadTasks(tx, state);
    const all = await tx(`/* scheduler:priority-names */ SELECT TaskID, Priorities FROM dbo.Tsk_tbl ORDER BY TaskID`, []);
    const changes = all.filter((row) => NORMAL_NAMES[row.Priorities]);
    for (const row of changes) if (byId.has(Number(row.TaskID))) Object.assign(byId.get(Number(row.TaskID)), { TaskPriority: NORMAL_NAMES[row.Priorities], Priorities: NORMAL_NAMES[row.Priorities] });
    buildGroupScheduleUnits(coreInput(byId, state));
    const touched = new Set();
    for (const row of changes) {
      await tx(`UPDATE Tsk_tbl SET Priorities = ? WHERE TaskID = ?`, [NORMAL_NAMES[row.Priorities], row.TaskID]);
      await tx(`UPDATE TimeDate_tbl SET Priorities = ? WHERE TaskID = ?`, [NORMAL_NAMES[row.Priorities], row.TaskID]);
      if (state.memberMap.has(Number(row.TaskID))) touched.add(state.memberMap.get(Number(row.TaskID)));
    }
    await touch(tx, state, touched); return changes.length;
  });
}

export async function increaseTaskPriorities() {
  return run(async (tx, state) => {
    const rows = await tx(`/* scheduler:activity */ SELECT tsk.TaskID, tsk.Complited, tsk.Priorities,
      tsk.FixedDueTime, tsk.Submit_Date,
      (SELECT MAX(f.EndDateTime) FROM dbo.Follow_tbl f WHERE f.TaskID = tsk.TaskID) AS LastFollow
      FROM dbo.Tsk_tbl tsk WITH (UPDLOCK, HOLDLOCK) WHERE tsk.Complited = 0 ORDER BY tsk.TaskID`, []);
    const units = new Map();
    for (const row of rows) {
      if (Number(row.FixedDueTime) === 1) continue;
      const gid = state.memberMap.get(Number(row.TaskID)), key = gid ? `g:${gid}` : `t:${row.TaskID}`;
      if (!units.has(key)) units.set(key, { gid, rows: [] }); units.get(key).rows.push(row);
    }
    const now = nowWall(), changes = [];
    for (const unit of units.values()) {
      const priority = unit.rows[0].Priorities;
      if (unit.rows.some((row) => row.Priorities !== priority)) stop('GROUP_PRIORITY_MISMATCH', 'اولویت اعضای فعال گروه متفاوت است.');
      const rule = INCREASE[priority]; if (!rule) continue;
      const activity = unit.rows.map((row) => asDate(row.LastFollow || row.Submit_Date).getTime());
      if (activity.some((value) => !Number.isFinite(value))) stop('INVALID_ACTIVITY_TIME', 'تاریخ مبنای افزایش اولویت معتبر نیست.');
      if (Math.floor((now.getTime() - Math.max(...activity)) / 86400000) > rule.days) changes.push({ ...unit, old: priority, priority: rule.to });
    }
    if (!changes.length) return 0;
    let before, plan;
    if (state.members.length) {
      before = await loadTasks(tx, state);
      const next = new Map([...before].map(([id, row]) => [id, { ...row }]));
      for (const change of changes) for (const row of change.rows) if (next.has(Number(row.TaskID))) Object.assign(next.get(Number(row.TaskID)), { Priorities: change.priority, TaskPriority: change.priority });
      plan = await calculate(tx, state, next);
    }
    const touched = new Set(); let count = 0;
    for (const change of changes) {
      const batchId = change.gid ? randomUUID() : null;
      if (batchId) await tx(`INSERT INTO dbo.TaskGroupFollowBatch (BatchID, GroupID, OriginTaskID) VALUES (?, ?, ?)`, [batchId, change.gid, change.rows[0].TaskID]);
      for (const row of change.rows) {
        await tx(`UPDATE Tsk_tbl SET Priorities = ? WHERE TaskID = ?`, [change.priority, row.TaskID]);
        await tx(`UPDATE TimeDate_tbl SET Priorities = ? WHERE TaskID = ?`, [change.priority, row.TaskID]);
        const inserted = await tx(`INSERT INTO Follow_tbl (TaskID, DueDateTime, EndDateTime, Description, Duration, Priorities, LastPriority)
          OUTPUT INSERTED.FollowID VALUES (?, ?, ?, ?, ?, ?, ?)`, [row.TaskID, formatSqlDateTime(now), formatSqlDateTime(new Date(now.getTime() + 60000)), 'افزایش الویت', '00:01:00', change.priority, change.old]);
        if (batchId) {
          if (inserted.length !== 1) stop('FOLLOW_INSERT_FAILED', 'شناسهٔ سابقهٔ افزایش اولویت دریافت نشد.');
          await tx(`INSERT INTO dbo.TaskGroupFollowLink (BatchID, TaskID, FollowID) VALUES (?, ?, ?)`, [batchId, row.TaskID, inserted[0].FollowID]);
          touched.add(change.gid);
        }
        count++;
      }
    }
    if (state.members.length) {
      for (const gid of await persist(tx, state, before, plan)) touched.add(gid);
      await touch(tx, state, touched);
    } else await legacy.rescheduleAll(tx);
    return count;
  });
}

export function schedulerFailure(error) {
  if (error instanceof GroupScheduleError && error.code === 'FIXED_CONFLICT') {
    const ids = [...new Set(error.details.conflicts.flatMap((row) => row.taskIds))];
    return { status: 200, body: { success: false, overlap: true, conflicts: ids, error: error.message } };
  }
  if (error instanceof TaskGroupError || error instanceof GroupScheduleError) return { status: error.status || 409, body: { success: false, error: error.message, code: error.code } };
  return { status: 500, body: { success: false, error: 'عملیات زمان‌بندی انجام نشد؛ وضعیت را تازه‌سازی و دوباره بررسی کنید.' } };
}
