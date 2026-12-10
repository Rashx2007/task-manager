import { NextResponse } from "next/server";

// این مسیر عمداً غیرفعال است: دکمهٔ «بارگذاری مجدد صفحه» فقط رفرش فرانت انجام می‌دهد و
// زمان‌بندی را تغییر نمی‌دهد. بازچینی کارها از مسیر /api/reschedule انجام می‌شود.
export async function POST() {
  return NextResponse.json(
    { success: false, code: "ROUTE_REMOVED", error: "این مسیر حذف شده است؛ از «بازچینی کارهای غیر زمان ثابت» استفاده کنید." },
    { status: 410 },
  );
}
