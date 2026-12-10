import 'server-only';
import { query } from './db';
import { assertTaskGroupSchema, taskGroupId, TaskGroupError, MAX_TASK_GROUP_MEMBERS } from './task-groups';

// Read-only list of active groups for selectors: [{ GroupID, Title, MemberCount }].
export async function readActiveGroupList() {
  await assertTaskGroupSchema(query);
  const rows = await query(`SELECT g.GroupID, g.Title,
      (SELECT COUNT(*) FROM dbo.TaskGroupMember m2 WHERE m2.GroupID = g.GroupID AND m2.LeftAt IS NULL) AS MemberCount
    FROM dbo.TaskGroup g
    WHERE g.IsActive = 1
    ORDER BY g.GroupID`);
  return (rows || []).map((r) => ({ GroupID: Number(r.GroupID), Title: r.Title, MemberCount: Math.min(Number(r.MemberCount) || 0, MAX_TASK_GROUP_MEMBERS) }));
}

// Read-only: returns { [TaskID]: { GroupID, Title, MemberCount } } for the given tasks.
export async function readTaskGroupLabels(values) {
  if (!Array.isArray(values) || values.length === 0) return {};
  if (values.length > 200) throw new TaskGroupError('TOO_MANY_TASKS', 'تعداد کارها بیش از حد است.', 400);
  const ids = [...new Set(values.map(taskGroupId))];
  await assertTaskGroupSchema(query);
  const rows = await query(`SELECT member.TaskID, member.GroupID, g.Title,
      (SELECT COUNT(*) FROM dbo.TaskGroupMember m2 WHERE m2.GroupID = member.GroupID AND m2.LeftAt IS NULL) AS MemberCount
    FROM dbo.TaskGroupMember member
    INNER JOIN dbo.TaskGroup g ON g.GroupID = member.GroupID AND g.IsActive = 1
    WHERE member.LeftAt IS NULL AND member.TaskID IN (${ids.map(() => '?').join(',')})`, ids);
  const out = {};
  for (const r of rows) {
    out[String(Number(r.TaskID))] = { GroupID: Number(r.GroupID), Title: r.Title, MemberCount: Math.min(Number(r.MemberCount), MAX_TASK_GROUP_MEMBERS) };
  }
  return out;
}
