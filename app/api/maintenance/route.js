import { NextResponse } from 'next/server';
import { listMaintenancePlans, createMaintenancePlan, createMaintenancePlansAuto, updateMaintenancePlan, deleteMaintenancePlan, generateNextMaintenanceOccurrence, listChecklistTemplates, createChecklistTemplate, updateChecklistTemplate, deleteChecklistTemplate, importChecklistTemplate, getTemplateForTask, listHolidays, createHoliday, updateHoliday, deleteHoliday } from '@/lib/maintenance-service';
import { TaskGroupError } from '@/lib/task-groups';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const failure = error => {
  if (error instanceof TaskGroupError) return reply({ success: false, error: error.message, code: error.code }, error.status);
  // خطای پیش‌بینی‌نشده برای کاربر عمومی می‌ماند، ولی علت واقعی در کنسول سرور ثبت می‌شود.
  console.error('[maintenance] خطای پیش‌بینی‌نشده:', error);
  return reply({ success: false, error: 'عملیات نگهداری پیشگیرانه انجام نشد؛ دوباره تلاش کنید.', code: 'MAINTENANCE_FAILED' }, 500);
};

export async function GET(request) {
  try {
    const params = new URL(request.url).searchParams;
    const mode = params.get('mode');
    const data = mode === 'templates' ? await listChecklistTemplates()
      : mode === 'holidays' ? await listHolidays()
      : mode === 'template-for-task' ? await getTemplateForTask(params.get('taskId'))
      : await listMaintenancePlans();
    return reply({ success: true, data });
  } catch (error) { return failure(error); }
}

// POST { mode: 'create' | 'update-plan' | 'delete-plan' | 'generate-next', ...body }
export async function POST(request) {
  let body;
  try { body = await request.json(); }
  catch { return reply({ success: false, error: 'بدنهٔ درخواست معتبر نیست.', code: 'INVALID_BODY' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return reply({ success: false, error: 'درخواست معتبر نیست.', code: 'INVALID_BODY' }, 400);
  }
  const mode = body.mode || 'create';
  if (!['create', 'create-auto', 'update-plan', 'delete-plan', 'generate-next', 'create-template', 'update-template', 'delete-template', 'import-template', 'create-holiday', 'update-holiday', 'delete-holiday'].includes(mode)) {
    return reply({ success: false, error: 'نوع عملیات معتبر نیست.', code: 'INVALID_MODE' }, 400);
  }
  try {
    const data = mode === 'generate-next' ? await generateNextMaintenanceOccurrence(body.planId, { force: body.force === true })
      : mode === 'create-auto' ? await createMaintenancePlansAuto(body)
      : mode === 'update-plan' ? await updateMaintenancePlan(body)
      : mode === 'delete-plan' ? await deleteMaintenancePlan(body)
      : mode === 'create-template' ? await createChecklistTemplate(body)
      : mode === 'update-template' ? await updateChecklistTemplate(body)
      : mode === 'delete-template' ? await deleteChecklistTemplate(body)
      : mode === 'import-template' ? await importChecklistTemplate(body)
      : mode === 'create-holiday' ? await createHoliday(body)
      : mode === 'update-holiday' ? await updateHoliday(body)
      : mode === 'delete-holiday' ? await deleteHoliday(body)
      : await createMaintenancePlan(body);
    return reply({ success: true, data });
  } catch (error) { return failure(error); }
}
