import { NextResponse } from 'next/server';
import { readActiveGroupList } from '@/lib/task-group-labels';
import { TaskGroupError } from '@/lib/task-groups';

export const dynamic = 'force-dynamic';

// Read-only list of active groups for selectors in group modals.
export async function GET(request) {
  try {
    const includeInactive = new URL(request.url).searchParams.get('includeInactive') === '1';
    const data = await readActiveGroupList(includeInactive);
    return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof TaskGroupError) {
      return NextResponse.json({ success: false, error: error.message, code: error.code }, { status: error.status, headers: { 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json({ success: false, error: 'دریافت فهرست گروه‌ها انجام نشد؛ دوباره تلاش کنید.', code: 'GROUP_LIST_FAILED' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
