import { NextResponse } from 'next/server';
import { changeGroupMembership, renameGroup } from '@/lib/task-group-membership-service';
import { TaskGroupError } from '@/lib/task-groups';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// POST: permanent per-member follow-sync toggle (set_sync) or group rename. Leave/dissolve use their own paths.
export async function POST(request) {
  let body;
  try { body = await request.json(); }
  catch { return reply({ success: false, error: 'بدنهٔ درخواست معتبر نیست.', code: 'INVALID_BODY' }, 400); }
  try {
    const data = body?.action === 'rename' ? await renameGroup(body) : await changeGroupMembership(body);
    return reply({ success: true, data });
  } catch (error) {
    if (error instanceof TaskGroupError) return reply({ success: false, error: error.message, code: error.code }, error.status);
    return reply({ success: false, error: 'عملیات عضویت گروه انجام نشد؛ دوباره تلاش کنید.', code: 'GROUP_SYNC_FAILED' }, 500);
  }
}
