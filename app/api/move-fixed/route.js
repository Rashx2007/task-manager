import { NextResponse } from 'next/server';
import { moveFixedTaskSchedules, schedulerFailure } from '@/lib/group-scheduler-service';

export async function POST(request) {
  try {
    const body = await request.json();
    const value = await moveFixedTaskSchedules(body.minutes, { acceptFixedHolidayTime: body.acceptFixedHolidayTime === true });
    if (value?.needsConfirm) {
      return NextResponse.json({ success: false, needsConfirm: true, items: value.items });
    }
    return NextResponse.json({ success: true, rescheduled: value?.moved ?? value });
  } catch (error) {
    const failure = schedulerFailure(error);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
