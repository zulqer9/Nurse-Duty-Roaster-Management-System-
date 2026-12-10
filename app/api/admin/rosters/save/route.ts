import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, verifySupervisorPassword } from '@/lib/auth';
import { CellStatus, ShiftCode } from '@/lib/domain/types';
import {
  saveRosterAssignments,
  SupervisorOverrideRequiredError,
} from '@/lib/services/roster-repository';

const assignmentSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  employeeId: z.number().int().positive(),
  status: z.nativeEnum(CellStatus),
  secondaryShift: z.nativeEnum(ShiftCode).nullable().optional(),
  isLocked: z.boolean().default(false),
  leaveRecordId: z.number().int().positive().nullable().optional(),
  note: z.string().max(240).optional(),
});

const schema = z.object({
  rosterId: z.number().int().positive(),
  assignments: z.array(assignmentSchema).min(1),
  reason: z.string().min(2).max(240),
  sameDayEmergency: z.boolean().default(false),
  enforceNoDoAuto: z.boolean().default(false),
  supervisorOverride: z.boolean().default(false),
  overridePassword: z.string().max(128).optional(),
});

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'সঠিক রোস্টার তথ্য দিন।', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    if (parsed.data.supervisorOverride) {
      const pwCheck = verifySupervisorPassword(
        parsed.data.overridePassword ?? '',
        auth.session.sub
      );
      if (!pwCheck.ok) {
        return NextResponse.json({ error: pwCheck.error }, { status: 403 });
      }
    }

    const roster = saveRosterAssignments(
      {
        rosterId: parsed.data.rosterId,
        assignments: parsed.data.assignments,
        reason: parsed.data.reason,
        sameDayEmergency: parsed.data.sameDayEmergency,
        enforceNoDoAuto: parsed.data.enforceNoDoAuto,
        supervisorOverride: parsed.data.supervisorOverride,
      },
      auth.session.sub
    );
    return NextResponse.json({ roster });
  } catch (err) {
    if (err instanceof SupervisorOverrideRequiredError) {
      return NextResponse.json(
        {
          error: err.message,
          requiresSupervisorOverride: true,
          conflicts: err.conflicts,
        },
        { status: 422 }
      );
    }
    const msg = err instanceof Error ? err.message : 'রোস্টার সেভ করা যায়নি।';
    const status = msg.includes('IMMUTABLE_MASTER_ROSTER') ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
