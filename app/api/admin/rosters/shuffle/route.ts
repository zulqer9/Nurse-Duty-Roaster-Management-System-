import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { ShiftCode } from '@/lib/domain/types';
import { previewSmartShuffle, saveRosterAssignments } from '@/lib/services/roster-repository';

const schema = z.object({
  rosterId: z.number().int().positive(),
  action: z.enum(['PREVIEW', 'APPLY']).default('PREVIEW'),
  mode: z.enum(['ALL', 'EMPLOYEE', 'DATE', 'SHIFT', 'DATE_RANGE']),
  targetEmployeeId: z.number().int().positive().optional(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  targetShift: z.nativeEnum(ShiftCode).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  seed: z.number().int().optional(),
});

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid shuffle parameters.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = previewSmartShuffle(parsed.data.rosterId, {
      mode: parsed.data.mode,
      targetEmployeeId: parsed.data.targetEmployeeId,
      targetDate: parsed.data.targetDate,
      targetShift: parsed.data.targetShift,
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate,
      seed: parsed.data.seed,
    });

    if (!result.success) {
      return NextResponse.json({ result }, { status: 200 });
    }

    if (parsed.data.action === 'APPLY') {
      const savedRoster = saveRosterAssignments(
        {
          rosterId: parsed.data.rosterId,
          assignments: result.updatedAssignments,
          reason: `Smart Shuffle (${parsed.data.mode}) applied — ${result.diffs.length} cell(s) updated`,
        },
        auth.session.sub
      );
      return NextResponse.json({ result, roster: savedRoster });
    }

    return NextResponse.json({ result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Smart Shuffle failed.' },
      { status: 400 }
    );
  }
}
