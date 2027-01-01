// گزارش کار روزانه — GET ?date=YYYY-MM-DD&format=json|html|pdf|doc
import { NextResponse } from 'next/server';
import {
  getDailyReportData, buildDailyReportHtml, buildDailyReportDoc, renderHtmlToPdf, dayRange,
} from '@/lib/daily-report';
import { toShamsiDate } from '@/lib/shamsi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// نام فایل با تاریخ شمسی داخل پرانتز، مثل «(1405.10.10) گزارش-روزانه.pdf»
const fileStamp = (d) => toShamsiDate(d).replace(/\//g, '.');

export async function GET(request) {
  const url = new URL(request.url);
  const date = url.searchParams.get('date') || '';
  const format = (url.searchParams.get('format') || 'json').toLowerCase();
  try {
    const data = await getDailyReportData(date);
    if (format === 'json') return NextResponse.json({ success: true, data });
    if (format === 'html') return new NextResponse(buildDailyReportHtml(data), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (format === 'doc' || format === 'docx') {
      const name = `(${fileStamp(dayRange(date).start)}) گزارش-روزانه.docx`;
      const buf = await buildDailyReportDoc(data);
      return new NextResponse(new Uint8Array(buf), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        },
      });
    }
    if (format === 'pdf') {
      const pdf = await renderHtmlToPdf(buildDailyReportHtml(data));
      const name = `(${fileStamp(dayRange(date).start)}) گزارش-روزانه.pdf`;
      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        },
      });
    }
    return NextResponse.json({ success: false, error: 'قالب خروجی نامعتبر است.' }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ success: false, error: e?.message || 'تولید گزارش روزانه ناموفق بود.' }, { status: 500 });
  }
}
