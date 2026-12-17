import { NextResponse } from 'next/server';
import { parseChecklistFile } from '@/lib/checklist-file-parser';
import { applyChecklistMapping, suggestChecklistMapping } from '@/lib/checklist-import.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST multipart: file (Excel/Word/PDF/CSV/TXT) -> parsed checklist drafts.
export async function POST(request) {
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') {
      return NextResponse.json({ success: false, error: 'فایلی برای بارگذاری انتخاب نشد.' }, { status: 400 });
    }
    const maxSize = 20 * 1024 * 1024;
    if (file.size > maxSize) {
      return NextResponse.json({ success: false, error: 'حجم فایل بیش از ۲۰ مگابایت است.' }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const drafts = await parseChecklistFile({ name: file.name, buffer });
    const data = drafts.map((d, i) => {
      const analysis = suggestChecklistMapping(d.headers, d.rows);
      const items = applyChecklistMapping(d.headers, d.rows, analysis.mapping);
      return { index: i, ...d, mapping: analysis.mapping, issues: analysis.issues, previewItems: items.slice(0, 50) };
    });
    return NextResponse.json({ success: true, fileName: file.name, checklists: data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[maintenance/import-file]', error);
    return NextResponse.json({ success: false, error: error?.message || 'خواندن فایل چک‌لیست انجام نشد.' }, { status: 400 });
  }
}
