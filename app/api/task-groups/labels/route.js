import { NextResponse } from 'next/server';
import { readTaskGroupLabels } from '@/lib/task-group-labels';
import { TaskGroupError } from '@/lib/task-groups';

export const dynamic = 'force-dynamic';

// Read-only batch endpoint: POST { taskIds: [..] } -> { success, data: { [taskId]: {GroupID, Title, MemberCount} } }
export async function POST(request) {
  const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  try {
    const body = await request.json().catch(() => null);
    const data = await readTaskGroupLabels(body?.taskIds);
    return reply({ success: true, data });
  } catch (error) {
    if (error instanceof TaskGroupError) return reply({ success: false, error: error.message, code: error.code }, error.status);
    return reply({ success: false, error: 'دریافت نام گروه‌ها انجام نشد.', code: 'GROUP_LABEL_READ_FAILED' }, 500);
  }
}
