import { NextResponse } from 'next/server';
import { listMaintenancePlans, createMaintenancePlan, generateNextMaintenanceOccurrence, listChecklistTemplates, createChecklistTemplate, updateChecklistTemplate, deleteChecklistTemplate, importChecklistTemplate } from '@/lib/maintenance-service';
import { TaskGroupError } from '@/lib/task-groups';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const failure = error => error instanceof TaskGroupError
  ? reply({ success: false, error: error.message, code: error.code }, error.status)
  : reply({ success: false, error: 'عملیات نگهداری پیشگیرانه انجام نشد؛ دوباره تلاش کنید.', code: 'MAINTENANCE_FAILED' }, 500);

export async function GET(request) {
  try {
    const mode = new URL(request.url).searchParams.get('mode');
    const data = mode === 'templates' ? await listChecklistTemplates() : await listMaintenancePlans();
    return reply({ success: true, data });
  } catch (error) { return failure(error); }
}

// POST { mode: 'create' | 'generate-next', ...body }
export async function POST(request) {
  let body;
  try { body = await request.json(); }
  catch { return reply({ success: false, error: 'بدنهٔ درخواست معتبر نیست.', code: 'INVALID_BODY' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return reply({ success: false, error: 'درخواست معتبر نیست.', code: 'INVALID_BODY' }, 400);
  }
  const mode = body.mode || 'create';
  if (!['create', 'generate-next', 'create-template', 'update-template', 'delete-template', 'import-template'].includes(mode)) {
    return reply({ success: false, error: 'نوع عملیات معتبر نیست.', code: 'INVALID_MODE' }, 400);
  }
  try {
    const data = mode === 'generate-next' ? await generateNextMaintenanceOccurrence(body.planId)
      : mode === 'create-template' ? await createChecklistTemplate(body)
      : mode === 'update-template' ? await updateChecklistTemplate(body)
      : mode === 'delete-template' ? await deleteChecklistTemplate(body)
      : mode === 'import-template' ? await importChecklistTemplate(body)
      : await createMaintenancePlan(body);
    return reply({ success: true, data });
  } catch (error) { return failure(error); }
}
