// Real maintenance service with a stateful SQL double. NOT real SQL Server.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const body = (extra = {}) => ({ title: 'وارسی ماهانه دیگ', equipmentName: 'دیگ بخار', description: 'بررسی شعله و فشار', responsible: 'اپراتور', intervalValue: 1, intervalUnit: 'month', anchorStartLocal: '2026-11-01 13:15:00', hours: 1, minutes: 30, ...extra });
async function setup(opts = {}) {
  let state = { plans: [], tasks: [], times: [], templates: [], items: [], assets: [], groups: [], groupMembers: [], holidays: [], persons: [], functorLinks: [], serial: 0, taskSerial: 100, tplSerial: 0, groupSerial: 0, itemSerial: 0, holidaySerial: 0, personSerial: 0 };
  let commits = 0, rollbacks = 0;
  const calls = [];
  const tx = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('sp_getapplock')) return [{ LockResult: 0 }];
    if (sql.includes('OBJECT_ID')) return opts.noSchema ? [{ planId: null, tplId: null, len: null }] : [{ planId: 1, tplId: 1, len: 1, planAssetId: 1, tplIntervalValue: 1, tplIntervalUnit: 1, tplDuration: 1, holId: 1, itemParamName: 1, itemParamValue: 1, assetSubtype: 1, tplSubtype: 1, planSubtype: 1, subtypeTblId: 1, itemParamType: 1, planSeasonStart: 1, planSeasonEnd: 1, planSeasonLast: 1, planSeasonEnabled: 1, planGroupScope: 1, planIndepFollowUp: 1 }];
    if (sql.includes('maintenance:holidays-load')) return state.holidays.filter(h => h.IsActive !== 0);
    if (sql.includes('maintenance:holiday-duplicate')) return [{ c: state.holidays.filter(h => h.HolidayDate === params[0] && (params[1] == null || h.HolidayID !== params[1])).length }];
    if (sql.includes('maintenance:holiday-insert')) { const r = { HolidayID: ++state.holidaySerial, HolidayDate: params[0], Title: params[1], Source: 'manual', IsActive: params[2] }; state.holidays.push(r); return [{ HolidayID: r.HolidayID }]; }
    if (sql.includes('maintenance:holiday-load')) return state.holidays.filter(h => h.HolidayID === params[0]);
    if (sql.includes('maintenance:holiday-update')) { const r = state.holidays.find(h => h.HolidayID === params[3]); if (!r) return []; r.HolidayDate = params[0]; r.Title = params[1]; r.IsActive = params[2]; return [{ HolidayID: r.HolidayID }]; }
    if (sql.includes('maintenance:holiday-delete')) { const i = state.holidays.findIndex(h => h.HolidayID === params[0]); if (i < 0) return []; return [state.holidays.splice(i, 1)[0]]; }
    if (sql.includes('maintenance:template-duplicate')) return [{ c: state.templates.filter(t => t.EquipmentType === params[0] && String(t.EquipmentSubtype ?? '') === String(params[1] ?? '') && Number(t.IntervalValue) === Number(params[2]) && t.IntervalUnit === params[3] && (params[4] == null || t.TemplateID !== params[4])).length }];
    if (sql.includes('maintenance:template-insert')) { const r = { TemplateID: ++state.tplSerial, EquipmentType: params[0], EquipmentSubtype: params[1] ?? '', Title: params[2], Description: params[3], IntervalValue: params[4], IntervalUnit: params[5], DurationMinutes: params[6], IsActive: 1 }; state.templates.push(r); return [{ TemplateID: r.TemplateID }]; }
    if (sql.includes('maintenance:item-insert')) { state.items.push({ ItemID: ++state.itemSerial, TemplateID: params[0], Ordinal: params[1], ItemText: params[2], HoursText: params[3], ParameterName: params[4] ?? null, ParameterValue: params[5] ?? null, Note: params[6] ?? null, Section: params[7] ?? null, ParameterType: params[8] ?? null, Unit: params[9] ?? null, ExpectedValue: params[10] ?? null, Method: params[11] ?? null, Reference: params[12] ?? null, DayOfWeek: params[13] ?? null }); return []; }
    if (sql.includes('maintenance:template-load')) return state.templates.filter(t => t.TemplateID === params[0]);
    if (sql.includes('maintenance:template-items')) return state.items.filter(i => i.TemplateID === params[0]).sort((a, b) => a.Ordinal - b.Ordinal);
    if (sql.includes('maintenance:template-update')) { const r = state.templates.find(t => t.TemplateID === params[7]); if (!r) return []; r.EquipmentType = params[0]; r.EquipmentSubtype = params[1] ?? ''; r.Title = params[2]; r.Description = params[3]; r.IntervalValue = params[4]; r.IntervalUnit = params[5]; r.DurationMinutes = params[6]; return [{ TemplateID: r.TemplateID }]; }
    if (sql.includes('maintenance:item-delete-all')) { state.items = state.items.filter(i => i.TemplateID !== params[0]); return []; }
    if (sql.includes('maintenance:template-delete')) { const i = state.templates.findIndex(t => t.TemplateID === params[0]); if (i < 0) return []; return [state.templates.splice(i, 1)[0]]; }
    if (sql.includes('maintenance:template-used')) return [{ c: state.plans.filter(p => p.TemplateID === params[0]).length }];
    if (sql.includes('maintenance:fixed-conflict')) return [{ c: state.times.filter(t => t.FixedDueTime === 1 && t.DueDateTime < params[0] && t.EndDateTime > params[1]).length }];
    if (sql.includes('maintenance:asset-by-id')) return state.assets.filter(a => a.AssetID === params[0]);
    if (sql.includes('maintenance:assets')) return state.assets.filter(a => {
      const sub = String(params[1] ?? '').trim();
      const assetSub = String(a.Subtype ?? '').trim();
      if (String(a.AssetName).trim() !== String(params[0]).trim() || a.IsActive === 0) return false;
      if (!sub) return true;
      if (sub === 'بدون زیرنوع') return assetSub === '';
      return assetSub === sub;
    });
    if (sql.includes('maintenance:subtype-rows')) return [...new Set(state.assets.filter(a => String(a.AssetName).trim() === String(params[0]).trim() && String(a.Subtype ?? '').trim()).map(a => a.Subtype))].sort().map(t => ({ Title: t }));
    if (sql.includes('maintenance:subtype-assets')) return [...new Set(state.assets.filter(a => String(a.AssetName).trim() === String(params[0]).trim() && a.IsActive !== 0).map(a => String(a.Subtype ?? '').trim()))].map(s => ({ Subtype: s }));
    if (sql.includes('maintenance:templates-for-auto')) return state.templates.filter(t => t.EquipmentType === params[0] && Number(t.IntervalValue) === Number(params[1]) && t.IntervalUnit === params[2] && t.IsActive === 1);
    if (sql.includes('Asset_2_tbl')) return state.assets.filter(a => String(a.AssetName).trim() === String(params[0]).trim() && a.IsActive !== 0);
    if (sql.includes('maintenance:group-insert')) { const r = { GroupID: ++state.groupSerial, Title: params[0], IsActive: 1, Version: '0000000000000001' }; state.groups.push(r); return [{ GroupID: r.GroupID }]; }
    if (sql.includes('maintenance:group-member')) { state.groupMembers.push({ GroupID: params[0], TaskID: params[1], SyncEnabled: 1, LeftAt: null }); return [{ GroupID: params[0], TaskID: params[1] }]; }
    if (sql.includes('maintenance:occ-keys')) return state.tasks.filter(t => t.MaintenancePlanID === params[0]).map(t => ({ MaintenanceOccurrenceKey: t.MaintenanceOccurrenceKey }));
    if (sql.includes('maintenance:occ-remaining')) { const prefix = String(params[1]).replace('%', ''); return [{ c: state.tasks.filter(t => t.MaintenancePlanID === params[0] && String(t.MaintenanceOccurrenceKey).startsWith(prefix) && t.Complited === 0).length }]; }
    if (sql.includes('maintenance:plan-insert')) {
      const r = { PlanID: ++state.serial, Title: params[0], EquipmentName: params[1], EquipmentSubtype: params[2] ?? null, Description: params[3], Responsible: params[4], IntervalValue: params[5], IntervalUnit: params[6], AnchorDueDateTime: params[7], EndDueDateTime: params[8], DurationMinutes: params[9], IsActive: 1, TemplateID: params[10] ?? null, AssetID: params[11] ?? null, SeasonEnabled: params[12] ?? 0, SeasonStartMonthDay: params[13] ?? null, SeasonEndMonthDay: params[14] ?? null, SeasonLastWorkDate: params[15] ?? null, GroupScope: params[16] ?? 'subtype', IndependentFollowUp: params[17] ?? 0 };
      state.plans.push(r); return [{ PlanID: r.PlanID }];
    }
    if (sql.includes('maintenance:plan-update')) { const r = state.plans.find(p => p.PlanID === params[19]); if (!r) return []; Object.assign(r, { Title: params[0], EquipmentName: params[1], EquipmentSubtype: params[2] ?? null, Description: params[3], Responsible: params[4], IntervalValue: params[5], IntervalUnit: params[6], AnchorDueDateTime: params[7], EndDueDateTime: params[8], DurationMinutes: params[9], IsActive: params[10], TemplateID: params[11], AssetID: params[12], SeasonEnabled: params[13] ?? 0, SeasonStartMonthDay: params[14] ?? null, SeasonEndMonthDay: params[15] ?? null, SeasonLastWorkDate: params[16] ?? null, GroupScope: params[17] ?? 'subtype', IndependentFollowUp: params[18] ?? 0 }); return [{ PlanID: r.PlanID }]; }
    if (sql.includes('maintenance:plan-delete')) { const i = state.plans.findIndex(p => p.PlanID === params[0]); if (i < 0) return []; return [state.plans.splice(i, 1)[0]]; }
    if (sql.includes('maintenance:plan-load')) return state.plans.filter(p => p.PlanID === params[0]);
    if (sql.includes('maintenance:occ-check')) return state.tasks.filter(t => t.MaintenancePlanID === params[0] && t.MaintenanceOccurrenceKey === params[1]);
    if (sql.includes('maintenance:task-insert')) {
      const r = { TaskID: ++state.taskSerial, TaskTtl: params[0], Descriptions: params[3], Priorities: params[4], tskType: params[5], FixedDueTime: params[8], Complited: 0, Durationtime: params[10], DueDateTime: params[11], EndDateTime: params[12], MaintenancePlanID: params[17], MaintenanceOccurrenceKey: params[18] };
      state.tasks.push(r); return [{ TaskID: r.TaskID }];
    }
    if (sql.includes('maintenance:time-insert')) { state.times.push({ TaskID: params[0], Priorities: params[3], FixedDueTime: params[4], DueDateTime: params[6], EndDateTime: params[7] }); return []; }
    if (sql.includes('maintenance:asset-link')) { const t = state.tasks.find(x => x.TaskID === params[0]); if (t) t.AssetID = params[1]; return []; }
    if (sql.includes('maintenance:responsible-person-insert')) { const p = { PersonID: ++state.personSerial, PersonName: params[0] }; state.persons.push(p); return [{ PersonID: p.PersonID }]; }
    if (sql.includes('maintenance:responsible-person')) return state.persons.filter(p => p.PersonName === params[0]);
    if (sql.includes('maintenance:task-type')) { const t = state.tasks.find(x => x.TaskID === params[1]); if (t) t.tskType = params[0]; return []; }
    if (sql.includes('maintenance:task-functor')) { const t = state.tasks.find(x => x.TaskID === params[1]); if (t) t.FunctorID = params[0]; return []; }
    if (sql.includes('maintenance:task-applicant')) { const t = state.tasks.find(x => x.TaskID === params[1]); if (t) t.ApplicantID = params[0]; return []; }
    if (sql.includes('maintenance:functor-check')) return state.functorLinks.filter(l => l.TaskID === params[0]);
    if (sql.includes('maintenance:functor-update')) { for (const l of state.functorLinks) if (l.TaskID === params[1]) l.FunctorID = params[0]; return []; }
    if (sql.includes('maintenance:applicant-update')) { for (const l of state.functorLinks) if (l.TaskID === params[1]) l.ApplicantID = params[0]; return []; }
    if (sql.includes('maintenance:functor-insert')) { state.functorLinks.push({ TaskID: params[0], ApplicantID: params[1], FunctorID: params[2] }); return []; }
    if (sql.includes('maintenance:plan-task-ids')) return state.tasks.filter(t => t.MaintenancePlanID === params[0]).map(t => ({ TaskID: t.TaskID }));
    if (sql.includes('maintenance:occ-count')) return [{ c: state.tasks.filter(t => t.MaintenancePlanID === params[0]).length }];
    if (sql.includes('COL_LENGTH')) return [{ len: 1 }];
    if (sql.includes('maintenance:task-plan')) return state.tasks.filter(t => t.TaskID === params[0]).map(t => ({ MaintenancePlanID: t.MaintenancePlanID, MaintenanceOccurrenceKey: t.MaintenanceOccurrenceKey }));
    throw Error('Unhandled SQL ' + sql);
  };
  const query = async (sql, params = []) => {
    calls.push({ sql, params, kind: 'query' });
    if (sql.includes('OBJECT_ID')) return opts.noSchema ? [{ planId: null, tplId: null, len: null }] : [{ planId: 1, tplId: 1, len: 1, planAssetId: 1, tplIntervalValue: 1, tplIntervalUnit: 1, tplDuration: 1, holId: 1, itemParamName: 1, itemParamValue: 1, assetSubtype: 1, tplSubtype: 1, planSubtype: 1, subtypeTblId: 1, itemParamType: 1, planSeasonStart: 1, planSeasonEnd: 1, planSeasonLast: 1, planSeasonEnabled: 1, planGroupScope: 1, planIndepFollowUp: 1 }];
    if (sql.includes('maintenance:holidays-load')) return state.holidays.filter(h => h.IsActive !== 0);
    if (sql.includes('maintenance:holidays-list')) return [...state.holidays].sort((a, b) => String(a.HolidayDate).localeCompare(String(b.HolidayDate)));
    if (sql.includes('maintenance:task-template')) {
      const t = state.tasks.find(x => x.TaskID === params[0]); if (!t) return [];
      const p = state.plans.find(x => x.PlanID === t.MaintenancePlanID) || {};
      const a = state.assets.find(x => x.AssetID === t.AssetID) || (t.AssetID != null ? state.assets.find(x => x.AssetID === t.AssetID) : null);
      return [{ TaskID: t.TaskID, TaskTtl: t.TaskTtl, MaintenancePlanID: t.MaintenancePlanID, PlanTitle: p.Title ?? null, TemplateID: p.TemplateID ?? null, Responsible: p.Responsible ?? null, AnchorDueDateTime: p.AnchorDueDateTime ?? null, ...(a ? { AssetID: a.AssetID, AssetName: a.AssetName, AssetNumber: a.AssetNumber, Building: a.Building ?? null, Block: a.Block ?? null, Floor: a.Floor ?? null, Entrance: a.Entrance ?? null, Location: a.Location ?? null, MechSystem: a.MechSystem ?? null, Specifications: a.Specifications ?? null, SerialNumber: a.SerialNumber ?? null, PropertyCode: a.PropertyCode ?? null } : { AssetID: null }) }];
    }
    if (sql.includes('maintenance:template-load')) return state.templates.filter(t => t.TemplateID === params[0]);
    if (sql.includes('maintenance:template-items')) return state.items.filter(i => i.TemplateID === params[0]).sort((a, b) => a.Ordinal - b.Ordinal);
    if (sql.includes('MaintenanceOccurrenceKey')) return state.tasks.filter(t => t.MaintenancePlanID != null).map(t => ({ MaintenancePlanID: t.MaintenancePlanID, MaintenanceOccurrenceKey: t.MaintenanceOccurrenceKey }));
    if (sql.includes('ChecklistItem_tbl')) return [...state.items].sort((a, b) => a.TemplateID - b.TemplateID || a.Ordinal - b.Ordinal).map(r => ({ ...r }));
    if (sql.includes('ChecklistTemplate_tbl')) return [...state.templates].sort((a, b) => String(a.EquipmentType).localeCompare(String(b.EquipmentType)) || String(a.Title).localeCompare(String(b.Title)) || a.TemplateID - b.TemplateID).map(p => ({ ...p }));
    if (sql.includes('MaintenancePlan_tbl')) return state.plans.map(p => ({ ...p, OccurrenceTaskCount: state.tasks.filter(t => t.MaintenancePlanID === p.PlanID).length }));
    throw Error('Unhandled query ' + sql);
  };
  const db = { query, runTransaction: async fn => { const before = structuredClone(state); try { const r = await fn(tx); commits++; return r; } catch (e) { state = before; rollbacks++; throw e; } } };
  const context = vm.createContext({ Date }); const modules = new Map();
  const synthetic = (key, values) => { if (!modules.has(key)) modules.set(key, new vm.SyntheticModule(Object.keys(values), function () { for (const [k, v] of Object.entries(values)) this.setExport(k, v); }, { context, identifier: key })); return modules.get(key); };
  async function mod(file) { if (modules.has(file)) return modules.get(file); const p = fs.readFile(file, 'utf8').then(s => new vm.SourceTextModule(s, { context, identifier: file })); modules.set(file, p); return p; }
  const entry = await mod(path.join(root, 'lib/maintenance-service.js'));
  await entry.link(async (spec, ref) => {
    if (spec === 'server-only') return synthetic(spec, {});
    let f = path.resolve(path.dirname(ref.identifier), spec); if (!path.extname(f)) f += '.js';
    if (f === path.join(root, 'lib/db.js')) return synthetic(f, db);
    return mod(f);
  });
  await entry.evaluate();
  return { api: entry.namespace, calls, tx, state: () => state, stats: () => ({ commits, rollbacks }) };
}
const code = c => e => e.code === c;

test('create plan generates the first fixed occurrence with correct window and key', async () => {
  const h = await setup(), r = await h.api.createMaintenancePlan(body());
  assert.equal(r.planId, 1);
  assert.equal(r.occurrence.created, true);
  assert.equal(r.firstStartLocal, '2026-11-01 13:15:00');
  const t = h.state().tasks[0];
  assert.equal(t.Priorities, 'زمان انجام ثابت');
  assert.equal(t.tskType, 'PM نگهداری پیشگیرانه');
  assert.equal(t.FixedDueTime, 1);
  assert.equal(t.MaintenanceOccurrenceKey, 'PM-1-0');
  assert.equal(t.DueDateTime, '2026-11-01 13:15:00');
  assert.equal(t.EndDateTime, '2026-11-01 14:45:00');
  assert.equal(h.state().times.length, 1);
  assert.equal(h.state().times[0].TaskID, t.TaskID);
  // مسئول برنامه به‌عنوان انجام‌دهنده و «شرقی» به‌عنوان درخواست‌کنندهٔ کار ثبت می‌شود.
  const person = h.state().persons.find(p => p.PersonName === 'اپراتور');
  const applicant = h.state().persons.find(p => p.PersonName === 'شرقی');
  assert.ok(person);
  assert.ok(applicant);
  assert.equal(t.FunctorID, person.PersonID);
  assert.equal(t.ApplicantID, applicant.PersonID);
  assert.equal(h.state().functorLinks.length, 1);
  assert.equal(h.state().functorLinks[0].TaskID, t.TaskID);
  assert.equal(h.state().functorLinks[0].FunctorID, person.PersonID);
  assert.equal(h.state().functorLinks[0].ApplicantID, applicant.PersonID);
});
test('generate-next advances by the plan interval on each call', async () => {
  const h = await setup();
  await h.api.createMaintenancePlan(body());
  const first = await h.api.generateNextMaintenanceOccurrence(1);
  assert.equal(first.occurrence.index, 1);
  assert.equal(first.occurrence.created, true);
  assert.equal(first.occurrence.startLocal, '2026-12-01 13:15:00');
  // 2027-01-01 is a Friday (non-work day): generation waits for confirmation.
  const pending = await h.api.generateNextMaintenanceOccurrence(1);
  assert.equal(pending.occurrence, null);
  assert.equal(pending.pendingHoliday, true);
  assert.equal(pending.dueLocal, '2027-01-01 13:15:00');
  assert.equal(h.state().tasks.length, 2);
  const again = await h.api.generateNextMaintenanceOccurrence(1, { force: true });
  assert.equal(again.occurrence.index, 2);
  assert.equal(again.occurrence.startLocal, '2027-01-01 13:15:00');
  assert.equal(h.state().tasks.length, 3);
});
test('list reports occurrence count and next due', async () => {
  const h = await setup();
  await h.api.createMaintenancePlan(body());
  const rows = await h.api.listMaintenancePlans();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].OccurrenceCount, 1);
  assert.equal(rows[0].NextDueLocal, '2026-12-01 13:15:00');
});
test('invalid interval unit or duration fails before any SQL', async () => {
  for (const extra of [{ intervalUnit: 'hour', intervalValue: 25 }, { intervalUnit: 'hour', intervalValue: 0.3 }, { intervalUnit: 'day', intervalValue: 32 }, { intervalValue: 0 }, { hours: 0, minutes: 0 }, { title: ' ' }, { anchorStartLocal: 'bad' }]) {
    const h = await setup();
    await assert.rejects(h.api.createMaintenancePlan(body(extra)));
    assert.equal(h.calls.length, 0);
  }
});
test('plan duration is mandatory from the user even when a template is selected', async () => {
  const h = await setup();
  const tpl = await h.api.createChecklistTemplate({ equipmentType: 'دیگ بخار', intervalValue: 1, intervalUnit: 'day', durationMinutes: 15, items: [{ text: 'سطح آب' }] });
  const before = h.calls.length;
  await assert.rejects(
    h.api.createMaintenancePlan({ templateId: tpl.templateId, title: 'چک‌لیست روزانه دیگ بخار', intervalValue: 1, intervalUnit: 'day', anchorStartLocal: '2026-11-01 07:00:00', hours: 0, minutes: 0 }),
    code('INVALID_DURATION'),
  );
  assert.equal(h.calls.length, before); // rejected before any SQL write for the plan
  assert.equal(h.state().plans.length, 0);
});
test('missing maintenance schema stops create with the migration reminder', async () => {
  const h = await setup({ noSchema: true });
  await assert.rejects(h.api.createMaintenancePlan(body()), code('MAINTENANCE_NOT_INSTALLED'));
  assert.equal(h.state().plans.length, 0);
  assert.equal(h.state().tasks.length, 0);
});
test('template CRUD, file import and grouped occurrence per matching asset', async () => {
  const h = await setup();
  h.state().assets.push(
    { AssetID: 11, AssetName: 'دیگ بخار', AssetNumber: 1, IsActive: 1 },
    { AssetID: 12, AssetName: 'دیگ بخار', AssetNumber: 2, IsActive: 1 },
    { AssetID: 13, AssetName: 'پمپ', AssetNumber: 1, IsActive: 1 },
  );
  const created = await h.api.createChecklistTemplate({ equipmentType: 'دیگ بخار', intervalValue: 1, intervalUnit: 'day', durationMinutes: 15, items: [{ text: 'سطح آب', hoursText: '7، 15، 23' }, { text: 'فشار گاز', paramName: 'فشار', paramValue: '۰٫۵ تا ۱ بار', note: 'داخل محدوده باشد' }] });
  assert.ok(created.templateId >= 1);
  // One checklist per equipment type + cadence.
  await assert.rejects(
    h.api.createChecklistTemplate({ equipmentType: 'دیگ بخار', intervalValue: 1, intervalUnit: 'day', durationMinutes: 20, items: [{ text: 'دیگر' }] }),
    code('TEMPLATE_DUPLICATE'),
  );
  const imported = await h.api.importChecklistTemplate({ equipmentType: 'پمپ', intervalValue: 1, intervalUnit: 'week', durationMinutes: 30, text: 'ردیف\tموارد\tساعت\tوضعیت\n۱\tبررسی لرزش\t۷\t\n۲\tروغن‌کاری' });
  assert.ok(imported.templateId >= 1);
  const templates = await h.api.listChecklistTemplates();
  const boiler = templates.find(t => t.TemplateID === created.templateId);
  assert.equal(boiler.Title, 'چک‌لیست روزانه دیگ بخار');
  assert.equal(boiler.DurationMinutes, 15);
  assert.equal(boiler.items.length, 2);
  assert.equal(boiler.items[0].ItemText, 'سطح آب');
  assert.equal(boiler.items[1].ParameterName, 'فشار');
  assert.equal(boiler.items[1].paramValue, '۰٫۵ تا ۱ بار');
  const imp = templates.find(t => t.TemplateID === imported.templateId);
  assert.equal(imp.Title, 'چک‌لیست هفتگی پمپ');
  assert.equal(imp.items.length, 2);
  assert.equal(imp.items[1].ItemText, 'روغن‌کاری');
  // Cadence comes from the template, but the occurrence duration is the plan's own
  // user-entered duration (20 minutes here), NOT the checklist estimate (15 minutes).
  const r = await h.api.createMaintenancePlan({ templateId: created.templateId, title: 'چک‌لیست روزانه دیگ بخار', equipmentName: 'دیگ بخار', intervalValue: 5, intervalUnit: 'day', anchorStartLocal: '2026-11-01 07:00:00', hours: 0, minutes: 20 });
  assert.equal(r.occurrence.taskIds.length, 2);
  assert.ok(r.occurrence.groupId >= 1);
  const occTasks = h.state().tasks.filter(t => t.MaintenancePlanID === r.planId);
  assert.equal(occTasks.length, 2);
  assert.deepEqual(occTasks.map(t => t.MaintenanceOccurrenceKey).sort(), [`PM-${r.planId}-0-11`, `PM-${r.planId}-0-12`]);
  assert.ok(occTasks.every(t => t.DueDateTime === '2026-11-01 07:00:00' && t.EndDateTime === '2026-11-01 07:20:00'));
  assert.equal(h.state().plans.find(p => p.PlanID === r.planId).DurationMinutes, 20);
  assert.equal(h.state().plans.find(p => p.PlanID === r.planId).IntervalValue, 1); // template cadence wins over body (5)
  assert.ok(occTasks.every(t => String(t.Descriptions).includes('سطح آب')));
  assert.equal(h.state().groupMembers.length, 2);
});
test('subtype checklist scopes assets and whole-type checklist groups per subtype', async () => {
  const h = await setup();
  h.state().assets.push(
    { AssetID: 11, AssetName: 'دیگ بخار', AssetNumber: 1, Subtype: 'دوگانه‌سوز', IsActive: 1 },
    { AssetID: 12, AssetName: 'دیگ بخار', AssetNumber: 2, Subtype: 'سه‌پاس', IsActive: 1 },
    { AssetID: 13, AssetName: 'دیگ بخار', AssetNumber: 3, Subtype: 'سه‌پاس', IsActive: 1 },
    { AssetID: 14, AssetName: 'دیگ بخار', AssetNumber: 4, IsActive: 1 },
  );
  // Same type and cadence can have one generic checklist and one per subtype.
  const generic = await h.api.createChecklistTemplate({ equipmentType: 'دیگ بخار', intervalValue: 1, intervalUnit: 'week', durationMinutes: 20, items: [{ text: 'بازدید کلی' }] });
  const sub = await h.api.createChecklistTemplate({ equipmentType: 'دیگ بخار', equipmentSubtype: 'سه‌پاس', intervalValue: 1, intervalUnit: 'week', durationMinutes: 30, items: [{ text: 'بررسی سه‌پاس' }] });
  await assert.rejects(
    h.api.createChecklistTemplate({ equipmentType: 'دیگ بخار', equipmentSubtype: 'سه‌پاس', intervalValue: 1, intervalUnit: 'week', durationMinutes: 10, items: [{ text: 'تکراری' }] }),
    code('TEMPLATE_DUPLICATE'),
  );
  const templates = await h.api.listChecklistTemplates();
  const subTpl = templates.find(t => t.TemplateID === sub.templateId);
  assert.equal(subTpl.EquipmentSubtype, 'سه‌پاس');
  assert.equal(subTpl.Title, 'چک‌لیست هفتگی دیگ بخار (سه‌پاس)');
  // Subtype checklist: only its assets, one group with the subtype in its title.
  const rSub = await h.api.createMaintenancePlan({ templateId: sub.templateId, title: 'چک‌لیست هفتگی دیگ بخار (سه‌پاس)', intervalValue: 1, intervalUnit: 'week', anchorStartLocal: '2026-11-01 08:00:00', hours: 0, minutes: 30 });
  const subTasks = h.state().tasks.filter(t => t.MaintenancePlanID === rSub.planId);
  assert.deepEqual(subTasks.map(t => t.AssetID).sort(), [12, 13]);
  assert.equal(h.state().plans.find(p => p.PlanID === rSub.planId).EquipmentSubtype, 'سه‌پاس');
  const subGroups = h.state().groups.filter(g => g.Title.includes('سه‌پاس'));
  assert.equal(subGroups.length, 1);
  assert.equal(h.state().groupMembers.filter(m => m.GroupID === subGroups[0].GroupID).length, 2);
  // Generic checklist covers all assets. A subtype with one device gets no single-member group.
  h.state().assets.push({ AssetID: 15, AssetName: 'دیگ بخار', AssetNumber: 5, Subtype: 'دوگانه‌سوز', IsActive: 1 });
  const rGeneric = await h.api.createMaintenancePlan({ templateId: generic.templateId, title: 'چک‌لیست هفتگی دیگ بخار', intervalValue: 1, intervalUnit: 'week', anchorStartLocal: '2026-11-02 08:00:00', hours: 1, minutes: 0 });
  assert.equal(rGeneric.occurrence.taskIds.length, 5);
  assert.equal(rGeneric.occurrence.groups.length, 2);
  const genericGroups = rGeneric.occurrence.groups.map(g => ({ title: h.state().groups.find(x => x.GroupID === g.groupId).Title, size: g.taskIds.length }));
  assert.equal(genericGroups.map(g => g.title).sort().join('|'), ['چک‌لیست هفتگی دیگ بخار — دوگانه‌سوز', 'چک‌لیست هفتگی دیگ بخار — سه‌پاس'].sort().join('|'));
  assert.equal(genericGroups.map(g => g.size).sort().join(','), '2,2');
  assert.equal(h.state().groups.length, 3); // زیرنوعِ تک‌دستگاه (بدون زیرنوع با یک دستگاه) گروه نساخت
});
test('auto plan creation makes one plan per subtype and adds their tasks', async () => {
  const h = await setup();
  h.state().assets.push(
    { AssetID: 11, AssetName: 'دیگ بخار', AssetNumber: 1, Subtype: 'دوگانه‌سوز', IsActive: 1 },
    { AssetID: 12, AssetName: 'دیگ بخار', AssetNumber: 2, Subtype: 'سه‌پاس', IsActive: 1 },
    { AssetID: 13, AssetName: 'دیگ بخار', AssetNumber: 3, Subtype: 'سه‌پاس', IsActive: 1 },
    { AssetID: 14, AssetName: 'دیگ بخار', AssetNumber: 4, IsActive: 1 },
  );
  const generic = await h.api.createChecklistTemplate({ equipmentType: 'دیگ بخار', intervalValue: 1, intervalUnit: 'week', durationMinutes: 20, items: [{ text: 'بازدید کلی', section: 'بدنه', unit: 'بار', method: 'بازدید چشمی' }] });
  // A subtype-specific checklist for one subtype replaces the generic checklist for that subtype.
  const specific = await h.api.createChecklistTemplate({ equipmentType: 'دیگ بخار', equipmentSubtype: 'دوگانه‌سوز', intervalValue: 1, intervalUnit: 'week', durationMinutes: 25, items: [{ text: 'بررسی مشعل دوگانه‌سوز' }] });
  const r = await h.api.createMaintenancePlansAuto({ templateId: generic.templateId, title: generic.title, intervalValue: 1, intervalUnit: 'week', anchorStartLocal: '2026-11-01 08:00:00', hours: 0, minutes: 20, responsible: 'اپراتور' });
  // سه برنامه: دوگانه‌سوز (چک‌لیست اختصاصی)، سه‌پاس (عمومی برای یک زیرنوع)، بدون زیرنوع (عمومی)
  assert.equal(r.count, 3);
  assert.equal(r.plans.length, 3);
  assert.equal(r.taskCount, 4);
  const bySubtype = Object.fromEntries(r.plans.map(p => [p.subtype, p]));
  assert.equal(bySubtype['دوگانه‌سوز'].templateId, specific.templateId);
  assert.equal(bySubtype['دوگانه‌سوز'].occurrence.taskIds.length, 1);
  assert.equal(bySubtype['سه‌پاس'].templateId, generic.templateId);
  assert.equal(bySubtype['سه‌پاس'].occurrence.taskIds.length, 2);
  assert.equal(bySubtype['بدون زیرنوع'].occurrence.taskIds.length, 1);
  assert.equal(h.state().plans.find(p => p.PlanID === bySubtype['سه‌پاس'].planId).EquipmentSubtype, 'سه‌پاس');
  assert.equal(h.state().tasks.length, 4);
  // گروه برای زیرنوع دارای دو دستگاه ساخته می‌شود و برای تک‌دستگاه‌ها نه.
  assert.equal(h.state().groups.length, 1);
  const allTasks = h.state().tasks;
  const applicant = h.state().persons.find(p => p.PersonName === 'شرقی');
  assert.ok(applicant);
  assert.ok(allTasks.every(t => t.Descriptions && t.FunctorID && t.ApplicantID === applicant.PersonID));
});
test('checklist template saves the extra item columns', async () => {
  const h = await setup();
  const t = await h.api.createChecklistTemplate({
    equipmentType: 'پمپ', intervalValue: 1, intervalUnit: 'month', durationMinutes: 15,
    items: [{ text: 'فشار خروجی', paramName: 'فشار', paramType: 'عدد', paramValue: '2 تا 4', expectedValue: '2-4', unit: 'بار', section: 'پمپ', method: 'خواندن فشارسنج', reference: 'دستورالعمل ۵', dayOfWeek: 'شنبه', note: 'ثبت شود' }],
  });
  const tpls = await h.api.listChecklistTemplates();
  const saved = tpls.find(x => x.TemplateID === t.templateId);
  assert.equal(saved.items[0].Section, 'پمپ');
  assert.equal(saved.items[0].ParameterType, 'عدد');
  assert.equal(saved.items[0].Unit, 'بار');
  assert.equal(saved.items[0].ExpectedValue, '2-4');
  assert.equal(saved.items[0].Method, 'خواندن فشارسنج');
  assert.equal(saved.items[0].Reference, 'دستورالعمل ۵');
  assert.equal(saved.items[0].DayOfWeek, 'شنبه');
});
test('hourly plan generates half-hour occurrences', async () => {
  const h = await setup();
  const r = await h.api.createMaintenancePlan(body({ title: 'وارسی ساعتی', intervalValue: 0.5, intervalUnit: 'hour', anchorStartLocal: '2026-11-01 07:00:00', hours: 0, minutes: 30 }));
  assert.equal(r.occurrence.created, true);
  assert.equal(h.state().tasks[0].EndDateTime, '2026-11-01 07:30:00');
  const next = await h.api.generateNextMaintenanceOccurrence(r.planId);
  assert.equal(next.occurrence.startLocal, '2026-11-01 07:30:00');
  assert.equal(next.occurrence.endLocal, '2026-11-01 08:00:00');
});
test('fixed-time conflict blocks creation unless explicitly accepted', async () => {
  const h = await setup();
  await h.api.createMaintenancePlan(body());
  await assert.rejects(h.api.createMaintenancePlan(body({ title: 'برنامهٔ متداخل' })), code('FIXED_CONFLICT'));
  assert.equal(h.state().plans.length, 1);
  const ok = await h.api.createMaintenancePlan(body({ title: 'برنامهٔ متداخل', acceptFixedConflict: true }));
  assert.ok(ok.planId >= 1);
  assert.equal(h.state().plans.length, 2);
});
test('completion on a non-work day leaves next occurrence pending confirmation', async () => {
  const h = await setup();
  // 2026-11-05 is Thursday; the next daily occurrence (Fri 2026-11-06) is a non-work day.
  await h.api.createMaintenancePlan(body({ title: 'وارسی روزانه', intervalValue: 1, intervalUnit: 'day', anchorStartLocal: '2026-11-05 07:00:00', hours: 0, minutes: 15 }));
  const taskId = h.state().tasks[0].TaskID;
  const r = await h.api.generateNextForTask(h.tx, taskId);
  assert.equal(r.pendingHoliday, true);
  assert.equal(r.dueLocal, '2026-11-06 07:00:00');
  assert.equal(h.state().tasks.length, 1);
});
test('asset-scoped plan generates only that asset without a group', async () => {
  const h = await setup();
  h.state().assets.push(
    { AssetID: 11, AssetName: 'دیگ بخار', AssetNumber: 1, IsActive: 1 },
    { AssetID: 12, AssetName: 'دیگ بخار', AssetNumber: 2, IsActive: 1 },
  );
  const tpl = await h.api.createChecklistTemplate({ equipmentType: 'دیگ بخار', intervalValue: 1, intervalUnit: 'month', durationMinutes: 45, items: [{ text: 'بررسی شعله' }] });
  const r = await h.api.createMaintenancePlan({ templateId: tpl.templateId, title: 'چک‌لیست ماهانه دیگ بخار', assetId: 12, intervalValue: 1, intervalUnit: 'month', anchorStartLocal: '2026-11-01 09:00:00', hours: 0, minutes: 45 });
  assert.equal(r.occurrence.taskIds.length, 1);
  assert.equal(r.occurrence.groupId, null);
  const t = h.state().tasks[0];
  assert.equal(t.MaintenanceOccurrenceKey, `PM-${r.planId}-0-12`);
  assert.equal(t.AssetID, 12);
  assert.equal(t.EndDateTime, '2026-11-01 09:45:00');
  const printData = await h.api.getTemplateForTask(t.TaskID);
  assert.equal(printData.template.Title, 'چک‌لیست ماهانه دیگ بخار');
  assert.equal(printData.asset.AssetID, 12);
});
test('plan update and delete affect the plan row only', async () => {
  const h = await setup();
  await h.api.createMaintenancePlan(body());
  h.state().tasks[0].tskType = 'PM';
  const upd = await h.api.updateMaintenancePlan(body({ planId: 1, title: 'عنوان ویرایش‌شده', responsible: 'مسئول جدید', isActive: false }));
  assert.equal(upd.planId, 1);
  let rows = await h.api.listMaintenancePlans();
  assert.equal(rows[0].Title, 'عنوان ویرایش‌شده');
  assert.equal(rows[0].Responsible, 'مسئول جدید');
  assert.equal(rows[0].IsActive, false);
  // Responsible change applies to the existing tasks of the plan as their functor.
  const task = h.state().tasks[0];
  const newPerson = h.state().persons.find(p => p.PersonName === 'مسئول جدید');
  assert.ok(newPerson);
  assert.equal(task.FunctorID, newPerson.PersonID);
  assert.equal(task.tskType, 'PM نگهداری پیشگیرانه');
  const applicant = h.state().persons.find(p => p.PersonName === 'شرقی');
  assert.ok(applicant);
  assert.equal(task.ApplicantID, applicant.PersonID);
  assert.equal(h.state().functorLinks.find(l => l.TaskID === task.TaskID).FunctorID, newPerson.PersonID);
  assert.equal(h.state().functorLinks.find(l => l.TaskID === task.TaskID).ApplicantID, applicant.PersonID);
  const del = await h.api.deleteMaintenancePlan({ planId: 1 });
  assert.equal(del.deleted, true);
  rows = await h.api.listMaintenancePlans();
  assert.equal(rows.length, 0);
  assert.equal(h.state().tasks.length, 1); // generated occurrence stays
  await assert.rejects(h.api.deleteMaintenancePlan({ planId: 1 }), code('PLAN_NOT_FOUND'));
});
test('plan update without a responsible still fixes task type and applicant on existing tasks', async () => {
  const h = await setup();
  await h.api.createMaintenancePlan(body({ responsible: null }));
  const task = h.state().tasks[0];
  task.tskType = 'PM';
  task.ApplicantID = null;
  task.FunctorID = null;
  await h.api.updateMaintenancePlan(body({ planId: 1, title: 'ویرایش بدون مسئول', responsible: null }));
  const applicant = h.state().persons.find(p => p.PersonName === 'شرقی');
  assert.ok(applicant);
  assert.equal(task.tskType, 'PM نگهداری پیشگیرانه');
  assert.equal(task.ApplicantID, applicant.PersonID);
  assert.equal(task.FunctorID, null);
  assert.equal(h.state().functorLinks.find(l => l.TaskID === task.TaskID).ApplicantID, applicant.PersonID);
});
test('holiday CRUD: manual create/list/update/deactivate/delete and seeded delete blocked', async () => {
  const h = await setup();
  h.state().holidays.push({ HolidayID: 90, HolidayDate: '2026-03-21', Title: 'نوروز', Source: 'fixed-seed', IsActive: 1 });
  const created = await h.api.createHoliday({ title: 'تعطیلی آزمایشی', holidayDate: '2026-11-09' });
  assert.ok(created.holidayId >= 1);
  await assert.rejects(h.api.createHoliday({ title: 'تکراری', holidayDate: '2026-11-09' }), code('HOLIDAY_EXISTS'));
  let rows = await h.api.listHolidays();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.HolidayID === created.holidayId).Source, 'manual');
  await h.api.updateHoliday({ holidayId: created.holidayId, title: 'عنوان اصلاح‌شده', holidayDate: '2026-11-10', isActive: false });
  rows = await h.api.listHolidays();
  const edited = rows.find((r) => r.HolidayID === created.holidayId);
  assert.equal(edited.Title, 'عنوان اصلاح‌شده');
  assert.equal(edited.HolidayDate, '2026-11-10');
  assert.equal(edited.IsActive, false);
  await assert.rejects(h.api.deleteHoliday({ holidayId: 90 }), code('HOLIDAY_SEEDED'));
  const del = await h.api.deleteHoliday({ holidayId: created.holidayId });
  assert.equal(del.deleted, true);
  rows = await h.api.listHolidays();
  assert.equal(rows.length, 1);
});
test('a DB-registered holiday makes the next occurrence pending confirmation', async () => {
  const h = await setup();
  await h.api.createHoliday({ title: 'تعطیلی آزمایشی', holidayDate: '2026-11-09' });
  // 2026-11-08 is a Sunday; the next daily occurrence lands on Monday 2026-11-09.
  await h.api.createMaintenancePlan(body({ title: 'وارسی روزانه', intervalValue: 1, intervalUnit: 'day', anchorStartLocal: '2026-11-08 07:00:00', hours: 0, minutes: 15 }));
  const taskId = h.state().tasks[0].TaskID;
  const r = await h.api.generateNextForTask(h.tx, taskId);
  assert.equal(r.pendingHoliday, true);
  assert.equal(r.dueLocal, '2026-11-09 07:00:00');
  assert.equal(h.state().tasks.length, 1);
});
test('plan end date stops generation beyond it', async () => {
  const h = await setup();
  await h.api.createMaintenancePlan(body({ endDateLocal: '2026-11-30 23:59:00' }));
  const r = await h.api.generateNextMaintenanceOccurrence(1);
  assert.equal(r.occurrence, null);
  assert.equal(h.state().tasks.length, 1);
});
