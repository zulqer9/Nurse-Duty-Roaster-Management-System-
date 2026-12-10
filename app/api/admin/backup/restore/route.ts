import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import {
  restoreBackupBundle,
  SystemBackupBundle,
  validateBackupBundle,
} from '@/lib/services/roster-repository';

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const dryRun = Boolean(body?.dryRun);
    const bundle = (body?.bundle ?? body) as SystemBackupBundle;

    const validation = validateBackupBundle(bundle);
    if (!validation.valid) {
      return NextResponse.json({ valid: false, error: validation.error }, { status: 400 });
    }

    if (dryRun) {
      return NextResponse.json({
        valid: true,
        summary: {
          exportedAt: bundle.exportedAt,
          exportedBy: bundle.exportedBy,
          checksumSha256: bundle.checksumSha256,
          employees: bundle.data.employees.length,
          rosters: bundle.data.rosters.length,
          holidays: bundle.data.govtHolidays.length,
          leaves: bundle.data.leaveTraining.length,
        },
      });
    }

    const result = restoreBackupBundle(bundle, auth.session.sub);
    return NextResponse.json({ valid: true, restored: result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Backup restore failed.' },
      { status: 400 }
    );
  }
}
