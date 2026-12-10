//lib/task-group-creation-service.js
import 'server-only';
import { createHash } from 'node:crypto';
import { runTransaction } from './db';
import { taskGroupId, taskGroupIds, taskGroupVersion, TaskGroupError, assertTaskGroupSchema, lockTaskSchedule, lockGroup } from './task-groups';
import { scheduleDurationMillis, scheduleWallMillis } from './task-group-schedule-core.mjs';
import { planGroupCreation } from './task-group-creation-plan.mjs';

// Internal only. DO NOT expose a write route or call on real data until group-aware
// editing/follows, schedule collision checks, and management UI are completed.
const stop = (code, message, status = 409) => { throw new TaskGroupError(code, message, status); };
const hash = value => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((n, i) => n === b[i]);
function selection(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  if (!Array.isArray(body.selectedTaskIds) || body.selectedTaskIds.length < 2 || body.selectedTaskIds.length > 250) stop('INVALID_SELECTION', 'بین ۲ تا ۲۵۰ کار متفاوت انتخاب کنید.', 400);
  const ids = taskGroupIds(body.selectedTaskIds);
  if (ids.length !== body.selectedTaskIds.length || ids.length < 2) stop('INVALID_SELECTION', 'کارهای انتخاب‌شده باید متفاوت باشند.', 400);
  const referenceTaskId = taskGroupId(body.referenceTaskId);
  if (!ids.includes(referenceTaskId)) stop('INVALID_REFERENCE', 'کار مرجع باید در انتخاب باشد.', 400);
  return { selectedTaskIds: ids, referenceTaskId };
}
function uuid(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value)) stop('INVALID_OPERATION_ID', 'شناسهٔ درخواست معتبر نیست.', 400);
  return value.toLowerCase();
}
function creation(body) {
  const selected = selection(body), requestId = uuid(body.requestId);
  if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 200) stop('INVALID_TITLE', 'عنوان گروه باید بین ۱ تا ۲۰۰ نویسه باشد.', 400);
  if (typeof body.expectedPreviewHash !== 'string' || !/^[0-9a-f]{64}$/i.test(body.expectedPreviewHash)) stop('INVALID_PREVIEW', 'پیش‌نمایش معتبر نیست؛ دوباره دریافت کنید.', 400);
  const normalized = { operationKind: 'GROUP_CREATE', ...selected, title: body.title.trim(), expectedPreviewHash: body.expectedPreviewHash.toLowerCase() };
  return { ...normalized, requestId, payloadHash: hash(normalized) };
}
const bigintText = value => {
  const text = String(value ?? '');
  if (!/^[1-9]\d{0,18}$/.test(text) || BigInt(text) > 9223372036854775807n) stop('GROUP_SNAPSHOT_INVALID', 'شناسهٔ سابقه در تصویر داده معتبر نیست.');
  return text;
};
async function snapshot(tx, input) {
  const selected = { selectedTaskIds: input.selectedTaskIds, referenceTaskId: input.referenceTaskId };
  const rows = [], marker = [];
  // Consistent task order after global schedule lock; every query uses tx.
  for (const taskId of selected.selectedTaskIds) {
    const tasks = await tx(`/* group-create:task */ SELECT TaskID, Complited, Priorities, FixedDueTime, Durationtime, DueDateTime, EndDateTime
      FROM dbo.Tsk_tbl WITH (UPDLOCK, HOLDLOCK) WHERE TaskID = ?`, [taskId]);
    if (tasks.length !== 1 || Number(tasks[0].TaskID) !== taskId) stop('TASK_NOT_FOUND', 'یکی از کارهای انتخاب‌شده دیگر وجود ندارد.', 404);
    const timeRows = await tx(`/* group-create:time */ SELECT CONVERT(varchar(20), TimeDateID) AS RowKey, TaskID, Priorities, FixedDueTime, Durationtime, DueDateTime, EndDateTime
      FROM dbo.TimeDate_tbl WITH (UPDLOCK, HOLDLOCK) WHERE TaskID = ? ORDER BY TimeDateID`, [taskId]);
    const membership = await tx(`/* group-create:membership */ SELECT CONVERT(varchar(20), MemberID) AS MemberID, GroupID, TaskID, LeftAt,
      SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) AS MemberVersion
      FROM dbo.TaskGroupMember WITH (UPDLOCK, HOLDLOCK) WHERE TaskID = ? ORDER BY MemberID`, [taskId]);
    const timeKeys = timeRows.map(row => bigintText(row.RowKey));
    if (new Set(timeKeys).size !== timeKeys.length) stop('GROUP_SNAPSHOT_INVALID', 'ردیف‌های زمان‌بندی تکراری‌اند.');
    const membershipMarks = membership.map(row => {
      const memberId = bigintText(row.MemberID), groupId = taskGroupId(row.GroupID), version = taskGroupVersion(row.MemberVersion);
      if (Number(row.TaskID) !== taskId || !Object.hasOwn(row, 'LeftAt')) stop('GROUP_SNAPSHOT_INVALID', 'مالک عضویت معتبر نیست.');
      return [memberId, groupId, version, row.LeftAt == null];
    });
    if (new Set(membershipMarks.map(row => row[0])).size !== membershipMarks.length) stop('GROUP_SNAPSHOT_INVALID', 'عضویت‌ها تکراری‌اند.');
    rows.push({ task: tasks[0], timeRows, currentMemberships: membership.filter(row => row.LeftAt == null) });
    marker.push({ taskId, timeKeys, membership: membershipMarks });
  }
  let plan;
  try { plan = planGroupCreation({ ...selected, snapshot: rows }); }
  catch { stop('GROUP_SNAPSHOT_INVALID', 'تصویر کارهای انتخاب‌شده معتبر نیست؛ دوباره دریافت کنید.'); }
  // Fingerprint includes canonical semantic values, schedule-row identity and all
  // membership versions (including departed memberships), not only current state.
  const previewHash = plan.ready ? hash({ selected, marker, proposal: plan.proposal }) : null;
  return { ...plan, previewHash };
}
function validateReplay(row, p) {
  if (String(row.RequestID).toLowerCase() !== p.requestId || row.OperationKind !== p.operationKind || row.PayloadHash !== p.payloadHash) stop('REQUEST_ID_REUSED', 'شناسهٔ درخواست قبلاً برای محتوای دیگری استفاده شده است.');
  let result;
  try {
    result = JSON.parse(row.ResultJSON);
    if (!result || result.requestId !== p.requestId || result.operationKind !== p.operationKind || result.title !== p.title || result.referenceTaskId !== p.referenceTaskId || !same(result.selectedTaskIds, p.selectedTaskIds) || taskGroupId(result.groupId) !== result.groupId || result.groupId !== Number(row.GroupID) || taskGroupVersion(result.groupVersion) !== result.groupVersion || result.replayed !== false) throw Error('invalid receipt');
  } catch { stop('OPERATION_RESULT_INVALID', 'رسید عملیات معتبر نیست؛ پیش از تکرار بررسی شود.'); }
  return { ...result, replayed: true };
}
export async function previewGroupCreation(body) {
  const selected = selection(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertTaskGroupSchema(tx);
    return snapshot(tx, selected);
  });
}
export async function createTaskGroup(body) {
  const p = creation(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertTaskGroupSchema(tx);
    const previous = await tx(`/* group-create:operation */ SELECT RequestID, GroupID, OperationKind, PayloadHash, ResultJSON
      FROM dbo.TaskGroupOperation WITH (UPDLOCK, HOLDLOCK) WHERE RequestID = ?`, [p.requestId]);
    if (previous.length > 1) stop('OPERATION_RESULT_INVALID', 'رسیدهای عملیات تکراری‌اند.');
    if (previous.length) return validateReplay(previous[0], p);
    const plan = await snapshot(tx, p);
    if (!plan.ready) stop('GROUP_CREATION_BLOCKED', 'شرایط کارها تغییر کرده یا برای گروه‌بندی مناسب نیست؛ پیش‌نمایش را دوباره دریافت کنید.');
    if (plan.previewHash !== p.expectedPreviewHash) stop('GROUP_PREVIEW_CHANGED', 'اطلاعات کارها پس از پیش‌نمایش تغییر کرده است؛ دوباره بررسی کنید.');
    // Alignment: members take the reference task's schedule (confirmed via previewHash,
    // which covers proposal before/after). Copied from reference rows in SQL, so the
    // stored formats stay identical. Other tasks are NOT moved here; run reschedule after.
    if (plan.proposal.requiresScheduleConfirmation) {
      for (const m of plan.proposal.members.filter(x => x.changesSchedule && x.taskId !== p.referenceTaskId)) {
        for (const table of ['Tsk_tbl', 'TimeDate_tbl']) {
          const done = await tx(`/* group-create:align */ UPDATE t SET t.Priorities = r.Priorities, t.FixedDueTime = r.FixedDueTime,
            t.Durationtime = r.Durationtime, t.DueDateTime = r.DueDateTime, t.EndDateTime = r.EndDateTime
            OUTPUT INSERTED.TaskID FROM dbo.${table} t CROSS JOIN (SELECT Priorities, FixedDueTime, Durationtime, DueDateTime, EndDateTime
            FROM dbo.${table} WHERE TaskID = ?) r WHERE t.TaskID = ?`, [p.referenceTaskId, m.taskId]);
          if (done.length !== 1) stop('ALIGN_WRITE_FAILED', 'همسان‌سازی زمان‌بندی قابل تأیید نیست؛ تغییرات ذخیره نشدند.');
        }
      }
    }
    const groups = await tx(`/* group-create:new-group */ INSERT INTO dbo.TaskGroup (Title)
      OUTPUT INSERTED.GroupID VALUES (?)`, [p.title]);
    if (groups.length !== 1) stop('GROUP_WRITE_FAILED', 'ایجاد گروه قابل تأیید نیست.');
    const groupId = taskGroupId(groups[0].GroupID);
    for (const taskId of p.selectedTaskIds) {
      const members = await tx(`/* group-create:new-member */ INSERT INTO dbo.TaskGroupMember (GroupID, TaskID, SyncEnabled)
        OUTPUT INSERTED.GroupID, INSERTED.TaskID VALUES (?, ?, ?)`, [groupId, taskId, 1]);
      if (members.length !== 1 || Number(members[0].GroupID) !== groupId || Number(members[0].TaskID) !== taskId) stop('MEMBER_WRITE_FAILED', 'ثبت عضویت قابل تأیید نیست.');
    }
    const fresh = await tx(`/* group-create:group-version */ SELECT CONVERT(varchar(20), CAST(Version AS bigint)) AS GroupVersion FROM dbo.TaskGroup WHERE GroupID = ?`, [groupId]);
    if (fresh.length !== 1) stop('GROUP_WRITE_FAILED', 'نسخهٔ گروه ساخته‌شده خوانده نشد.');
    let groupVersion;
    try { groupVersion = taskGroupVersion(BigInt(String(fresh[0].GroupVersion).trim()).toString(16).padStart(16, '0').toUpperCase()); } catch (e) { console.error('group-create: unexpected Version value', typeof fresh[0].GroupVersion, String(fresh[0].GroupVersion)); throw e; }
    const result = { requestId: p.requestId, operationKind: p.operationKind, groupId, groupVersion, title: p.title,
      referenceTaskId: p.referenceTaskId, selectedTaskIds: p.selectedTaskIds, replayed: false };
    const receipt = await tx(`/* group-create:remember */ INSERT INTO dbo.TaskGroupOperation (RequestID, GroupID, OperationKind, PayloadHash, ResultJSON)
      OUTPUT INSERTED.RequestID, INSERTED.GroupID VALUES (?, ?, ?, ?, ?)`, [p.requestId, groupId, p.operationKind, p.payloadHash, JSON.stringify(result)]);
    if (receipt.length !== 1 || uuid(String(receipt[0].RequestID)) !== p.requestId || Number(receipt[0].GroupID) !== groupId) stop('OPERATION_WRITE_FAILED', 'ثبت رسید عملیات انجام نشد؛ تغییرات ذخیره نشدند.');
    return result;
  });
}

// ---------- افزودن یک کار بدون گروه به گروه موجود (با همسان‌سازی) ----------
const ADD_PRIORITIES = new Set(['0.آنی', '1.خیلی بالا', '2.بالا', '3.متوسط', '4.کم', '5.خیلی کم', 'زمان انجام ثابت']);
const wallOf = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
function scheduleOf(row) {
  if (!row || typeof row !== 'object' || !ADD_PRIORITIES.has(row.Priorities)) throw Error('priority');
  const fixedBit = row.FixedDueTime === true || row.FixedDueTime === 1 || row.FixedDueTime === '1' ? 1 : row.FixedDueTime === false || row.FixedDueTime === 0 || row.FixedDueTime === '0' ? 0 : null;
  if (fixedBit === null || fixedBit !== Number(row.Priorities === 'زمان انجام ثابت')) throw Error('fixed');
  const durationMs = scheduleDurationMillis(row.Durationtime);
  const startMs = scheduleWallMillis(row.DueDateTime), endMs = scheduleWallMillis(row.EndDateTime);
  if (endMs <= startMs || endMs - startMs !== durationMs) throw Error('interval');
  return { priority: row.Priorities, fixed: Boolean(fixedBit), durationMs, start: wallOf(startMs), end: wallOf(endMs) };
}
const sameSchedule = (a, b) => a.priority === b.priority && a.fixed === b.fixed && a.durationMs === b.durationMs && a.start === b.start && a.end === b.end;
function addSelection(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) stop('INVALID_BODY', 'درخواست معتبر نیست.', 400);
  const rawIds = Array.isArray(body.taskIds) ? body.taskIds : body.taskId !== undefined ? [body.taskId] : null;
  if (!rawIds || rawIds.length < 1 || rawIds.length > 250) stop('INVALID_SELECTION', 'دست‌کم یک و حداکثر ۲۵۰ کار انتخاب کنید.', 400);
  const taskIds = taskGroupIds(rawIds);
  if (taskIds.length !== rawIds.length) stop('INVALID_SELECTION', 'کارهای انتخاب‌شده باید متفاوت باشند.', 400);
  return { taskIds, groupId: taskGroupId(body.groupId) };
}
function addInput(body) {
  const selected = addSelection(body), requestId = uuid(body.requestId);
  const syncEnabled = body.syncEnabled === undefined ? true : body.syncEnabled;
  if (typeof syncEnabled !== 'boolean') stop('INVALID_SYNC_STATE', 'وضعیت همگام‌سازی باید روشن یا خاموش باشد.', 400);
  if (typeof body.expectedPreviewHash !== 'string' || !/^[0-9a-f]{64}$/i.test(body.expectedPreviewHash)) stop('INVALID_PREVIEW', 'پیش‌نمایش معتبر نیست؛ دوباره دریافت کنید.', 400);
  const normalized = { operationKind: 'GROUP_MEMBER_ADD', ...selected, syncEnabled, expectedPreviewHash: body.expectedPreviewHash.toLowerCase() };
  return { ...normalized, requestId, payloadHash: hash(normalized) };
}
async function loadTaskSchedule(tx, taskId) {
  const tasks = await tx(`/* group-create:task */ SELECT TaskID, Complited, Priorities, FixedDueTime, Durationtime, DueDateTime, EndDateTime
    FROM dbo.Tsk_tbl WITH (UPDLOCK, HOLDLOCK) WHERE TaskID = ?`, [taskId]);
  if (tasks.length !== 1 || Number(tasks[0].TaskID) !== taskId) stop('TASK_NOT_FOUND', 'کار انتخاب‌شده دیگر وجود ندارد.', 404);
  const timeRows = await tx(`/* group-create:time */ SELECT CONVERT(varchar(20), TimeDateID) AS RowKey, TaskID, Priorities, FixedDueTime, Durationtime, DueDateTime, EndDateTime
    FROM dbo.TimeDate_tbl WITH (UPDLOCK, HOLDLOCK) WHERE TaskID = ? ORDER BY TimeDateID`, [taskId]);
  return { task: tasks[0], timeRows };
}
async function snapshotAdd(tx, input) {
  const { taskIds, groupId } = input;
  const blockers = [], marker = [], candidates = [];
  for (const taskId of taskIds) {
    const cand = await loadTaskSchedule(tx, taskId);
    const candMembership = await tx(`/* group-create:membership */ SELECT CONVERT(varchar(20), MemberID) AS MemberID, GroupID, TaskID, LeftAt,
      SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) AS MemberVersion
      FROM dbo.TaskGroupMember WITH (UPDLOCK, HOLDLOCK) WHERE TaskID = ? ORDER BY MemberID`, [taskId]);
    const candTimeKeys = cand.timeRows.map(row => bigintText(row.RowKey));
    const candMarks = candMembership.map(row => [bigintText(row.MemberID), taskGroupId(row.GroupID), taskGroupVersion(row.MemberVersion), row.LeftAt == null]);
    marker.push({ taskId, timeKeys: candTimeKeys, membership: candMarks });
    let candSchedule = null;
    if (cand.task.Complited == null || ![0, 1, true, false].includes(cand.task.Complited)) blockers.push({ taskId, code: 'INVALID_STATUS' });
    else if (Number(cand.task.Complited) === 1 || cand.task.Complited === true) blockers.push({ taskId, code: 'COMPLETED_TASK' });
    if (candMembership.some(r => r.LeftAt == null)) blockers.push({ taskId, code: 'ALREADY_GROUPED' });
    if (cand.timeRows.length !== 1) blockers.push({ taskId, code: cand.timeRows.length ? 'MULTIPLE_SCHEDULE_ROWS' : 'MISSING_SCHEDULE' });
    else {
      try {
        const a = scheduleOf(cand.task), b = scheduleOf(cand.timeRows[0]);
        if (!sameSchedule(a, b)) blockers.push({ taskId, code: 'TASK_TIME_SCHEDULE_MISMATCH' }); else candSchedule = a;
      } catch { blockers.push({ taskId, code: 'INVALID_SCHEDULE' }); }
    }
    candidates.push({ taskId, schedule: candSchedule });
  }
  // گروه و اعضا
  const groups = await tx(`/* group-create:group */ SELECT GroupID, Title, IsActive,
    SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) AS Version
    FROM dbo.TaskGroup WITH (UPDLOCK, HOLDLOCK) WHERE GroupID = ?`, [groupId]);
  let group = null, groupVersion = null;
  if (groups.length !== 1 || Number(groups[0]?.GroupID) !== groupId) blockers.push({ code: 'GROUP_NOT_FOUND' });
  else {
    group = groups[0];
    try { groupVersion = taskGroupVersion(group.Version); } catch { blockers.push({ code: 'GROUP_SNAPSHOT_INVALID' }); }
    if (Number(group.IsActive) !== 1 && group.IsActive !== true) blockers.push({ code: 'GROUP_INACTIVE' });
  }
  const memberRows = group ? await tx(`/* group-create:group-members */ SELECT CONVERT(varchar(20), MemberID) AS MemberID, GroupID, TaskID, SyncEnabled, LeftAt,
    SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) AS MemberVersion
    FROM dbo.TaskGroupMember WITH (UPDLOCK, HOLDLOCK) WHERE GroupID = ? AND LeftAt IS NULL ORDER BY TaskID`, [groupId]) : [];
  if (group && !memberRows.length) blockers.push({ code: 'GROUP_NO_MEMBERS' });
  if (memberRows.length + taskIds.length > 250) blockers.push({ code: 'GROUP_FULL' });
  const memberMarks = [];
  const activeSchedules = [];
  for (const m of memberRows) {
    const mid = taskGroupId(m.TaskID);
    memberMarks.push([bigintText(m.MemberID), mid, taskGroupVersion(m.MemberVersion), m.SyncEnabled === true || Number(m.SyncEnabled) === 1]);
    const loaded = await loadTaskSchedule(tx, mid);
    marker.push({ taskId: mid, timeKeys: loaded.timeRows.map(r => bigintText(r.RowKey)), membership: [] });
    try {
      const a = scheduleOf(loaded.task), b = loaded.timeRows.length === 1 ? scheduleOf(loaded.timeRows[0]) : null;
      if (!b || !sameSchedule(a, b)) blockers.push({ taskId: mid, code: 'MEMBER_SCHEDULE_MISMATCH' });
      else if (Number(loaded.task.Complited) !== 1 && loaded.task.Complited !== true) activeSchedules.push({ taskId: mid, schedule: a });
    } catch { blockers.push({ taskId: mid, code: 'INVALID_SCHEDULE' }); }
  }
  let target = null, referenceTaskId = null;
  if (group && !activeSchedules.length && !blockers.some(b => b.code === 'GROUP_NOT_FOUND')) blockers.push({ code: 'GROUP_NO_ACTIVE_SCHEDULE' });
  if (activeSchedules.length) {
    const sorted = [...activeSchedules].sort((x, y) => x.schedule.start < y.schedule.start ? -1 : x.schedule.start > y.schedule.start ? 1 : x.taskId - y.taskId);
    referenceTaskId = sorted[0].taskId;
    target = sorted[0].schedule;
    const mismatch = activeSchedules.some(s => s.schedule.priority !== target.priority || s.schedule.fixed !== target.fixed || s.schedule.durationMs !== target.durationMs || (target.fixed && (s.schedule.start !== target.start || s.schedule.end !== target.end)));
    if (mismatch) blockers.push({ code: 'GROUP_SCHEDULE_MISMATCH' });
  }
  const ready = !blockers.length && !!target && candidates.every(c => c.schedule);
  const proposal = ready ? {
    schedule: { ...target }, referenceTaskId,
    members: candidates.map(c => ({ taskId: c.taskId, before: { ...c.schedule }, after: { ...target }, changesSchedule: !sameSchedule(c.schedule, target) })),
    changesSchedule: candidates.some(c => !sameSchedule(c.schedule, target)),
  } : null;
  const previewHash = ready ? hash({ input: { taskIds, groupId }, marker, groupMarker: [groupId, groupVersion, memberMarks], proposal }) : null;
  return {
    ready, blockers, previewHash,
    groupId, taskIds,
    group: group ? { GroupID: groupId, Title: group.Title, Version: groupVersion, MemberCount: memberRows.length } : null,
    proposal,
  };
}
export async function previewAddTaskToGroup(body) {
  const input = addSelection(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertTaskGroupSchema(tx);
    await lockGroup(tx, input.groupId, false);
    return snapshotAdd(tx, input);
  });
}
function validateReplayAdd(row, p) {
  if (String(row.RequestID).toLowerCase() !== p.requestId || row.OperationKind !== p.operationKind || row.PayloadHash !== p.payloadHash) stop('REQUEST_ID_REUSED', 'شناسهٔ درخواست قبلاً برای محتوای دیگری استفاده شده است.');
  let result;
  try {
    result = JSON.parse(row.ResultJSON);
    const actualAdded = Array.isArray(result.addedTaskIds) ? result.addedTaskIds : (result.taskId != null ? [result.taskId] : null);
    if (!result || result.requestId !== p.requestId || result.operationKind !== p.operationKind || !same(actualAdded, p.taskIds)
      || taskGroupId(result.groupId) !== result.groupId || result.groupId !== Number(row.GroupID)
      || result.syncEnabled !== p.syncEnabled || taskGroupVersion(result.groupVersion) !== result.groupVersion || result.replayed !== false) throw Error('invalid receipt');
  } catch { stop('OPERATION_RESULT_INVALID', 'رسید عملیات معتبر نیست؛ پیش از تکرار بررسی شود.'); }
  return { ...result, replayed: true };
}
export async function addTaskToGroup(body) {
  const p = addInput(body);
  return runTransaction(async tx => {
    await lockTaskSchedule(tx);
    await assertTaskGroupSchema(tx);
    await lockGroup(tx, p.groupId, true);
    const previous = await tx(`/* group-create:operation */ SELECT RequestID, GroupID, OperationKind, PayloadHash, ResultJSON
      FROM dbo.TaskGroupOperation WITH (UPDLOCK, HOLDLOCK) WHERE RequestID = ?`, [p.requestId]);
    if (previous.length > 1) stop('OPERATION_RESULT_INVALID', 'رسیدهای عملیات تکراری‌اند.');
    if (previous.length) return validateReplayAdd(previous[0], p);
    const plan = await snapshotAdd(tx, p);
    if (!plan.ready) stop('GROUP_ADD_BLOCKED', 'شرایط کار یا گروه تغییر کرده یا برای افزودن مناسب نیست؛ پیش‌نمایش را دوباره دریافت کنید.');
    if (plan.previewHash !== p.expectedPreviewHash) stop('GROUP_PREVIEW_CHANGED', 'اطلاعات کار یا گروه پس از پیش‌نمایش تغییر کرده است؛ دوباره بررسی کنید.');
    if (plan.proposal.changesSchedule) {
      for (const m of plan.proposal.members.filter(x => x.changesSchedule)) {
        for (const table of ['Tsk_tbl', 'TimeDate_tbl']) {
          const done = await tx(`/* group-create:align */ UPDATE t SET t.Priorities = r.Priorities, t.FixedDueTime = r.FixedDueTime,
            t.Durationtime = r.Durationtime, t.DueDateTime = r.DueDateTime, t.EndDateTime = r.EndDateTime
            OUTPUT INSERTED.TaskID FROM dbo.${table} t CROSS JOIN (SELECT Priorities, FixedDueTime, Durationtime, DueDateTime, EndDateTime
            FROM dbo.${table} WHERE TaskID = ?) r WHERE t.TaskID = ?`, [plan.proposal.referenceTaskId, m.taskId]);
          if (done.length !== 1) stop('ALIGN_WRITE_FAILED', 'همسان‌سازی زمان‌بندی قابل تأیید نیست؛ تغییرات ذخیره نشدند.');
        }
      }
    }
    for (const taskId of p.taskIds) {
      const members = await tx(`/* group-create:new-member */ INSERT INTO dbo.TaskGroupMember (GroupID, TaskID, SyncEnabled)
        OUTPUT INSERTED.GroupID, INSERTED.TaskID VALUES (?, ?, ?)`, [p.groupId, taskId, p.syncEnabled ? 1 : 0]);
      if (members.length !== 1 || Number(members[0].GroupID) !== p.groupId || Number(members[0].TaskID) !== taskId) stop('MEMBER_WRITE_FAILED', 'ثبت عضویت قابل تأیید نیست.');
    }
    const touched = await tx(`/* group-create:touch-group */ UPDATE dbo.TaskGroup SET ModifiedAt = SYSUTCDATETIME()
      OUTPUT SUBSTRING(CONVERT(varchar(32), CAST(INSERTED.Version AS VARBINARY(8)), 1), 3, 16) AS Version
      WHERE GroupID = ? AND IsActive = 1 AND SUBSTRING(CONVERT(varchar(32), CAST(Version AS VARBINARY(8)), 1), 3, 16) = ?`, [p.groupId, plan.group.Version]);
    if (touched.length !== 1) stop('GROUP_CHANGED', 'نسخهٔ گروه تغییر کرد؛ عملیات ذخیره نشد.');
    let groupVersion;
    try { groupVersion = taskGroupVersion(touched[0].Version); } catch { stop('GROUP_WRITE_FAILED', 'نسخهٔ جدید گروه قابل تأیید نیست.'); }
    if (groupVersion === plan.group.Version) stop('GROUP_CHANGED', 'نسخهٔ گروه تغییر کرد؛ عملیات ذخیره نشد.');
    const result = { requestId: p.requestId, operationKind: p.operationKind, groupId: p.groupId, groupVersion, taskId: p.taskIds.length === 1 ? p.taskIds[0] : null, addedTaskIds: p.taskIds,
      referenceTaskId: plan.proposal.referenceTaskId, syncEnabled: p.syncEnabled, replayed: false };
    const receipt = await tx(`/* group-create:remember */ INSERT INTO dbo.TaskGroupOperation (RequestID, GroupID, OperationKind, PayloadHash, ResultJSON)
      OUTPUT INSERTED.RequestID, INSERTED.GroupID VALUES (?, ?, ?, ?, ?)`, [p.requestId, p.groupId, p.operationKind, p.payloadHash, JSON.stringify(result)]);
    if (receipt.length !== 1 || uuid(String(receipt[0].RequestID)) !== p.requestId || Number(receipt[0].GroupID) !== p.groupId) stop('OPERATION_WRITE_FAILED', 'ثبت رسید عملیات انجام نشد؛ تغییرات ذخیره نشدند.');
    return result;
  });
}
