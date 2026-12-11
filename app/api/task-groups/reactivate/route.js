import { NextResponse } from 'next/server';
import { previewReactivateGroup, reactivateGroup, readDissolvedGroupMembers } from '@/lib/task-group-creation-service';
import { TaskGroupError } from '@/lib/task-groups';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const failure = error => error instanceof TaskGroupError
  ? reply({ success: false, error: error.message, code: error.code }, error.status)
  : reply({ success: false, error: 'عملیات فعال‌سازی دوباره گروه انجام نشد؛ دوباره تلاش کنید.', code: 'GROUP_REACTIVATE_FAILED' }, 500);

// GET ?groupId=... -> dissolved group former members (read-only).
export async function GET(request) {
  try {
    const groupId = new URL(request.url).searchParams.get('groupId');
    if (!groupId) return reply({ success: false, error: 'شناسهٔ گروه معتبر نیست.', code: 'INVALID_ID' }, 400);
    const data = await readDissolvedGroupMembers(groupId);
    return reply({ success: true, data });
  } catch (error) { return failure(error); }
}

// POST { mode: 'reactivate-preview' | 'reactivate-create', ...body }. Preview never writes.
export async function POST(request) {
  let body;
  try { body = await request.json(); }
  catch { return reply({ success: false, error: 'بدنهٔ درخواست معتبر نیست.', code: 'INVALID_BODY' }, 400); }
  if (!body || typeof body !== 'object' || !['reactivate-preview', 'reactivate-create'].includes(body.mode)) {
    return reply({ success: false, error: 'نوع عملیات معتبر نیست.', code: 'INVALID_MODE' }, 400);
  }
  const { mode, ...input } = body;
  try {
    const data = mode === 'reactivate-preview' ? await previewReactivateGroup(input) : await reactivateGroup(input);
    return reply({ success: true, data });
  } catch (error) { return failure(error); }
}
