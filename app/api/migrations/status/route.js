import { NextResponse } from 'next/server';
import { getLastMigrationRun } from '@/lib/migration-runner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    { success: true, data: getLastMigrationRun() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
