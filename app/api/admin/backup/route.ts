import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { exportBackupBundle } from '@/lib/services/roster-repository';

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const bundle = exportBackupBundle(auth.session.sub);
    return NextResponse.json(bundle);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Backup export failed.' },
      { status: 500 }
    );
  }
}
