import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { LeaveType } from '@/lib/domain/types';
import { createLeaveRecord, listLeaves } from '@/lib/services/roster-repository';

const leaveSchema = z.object({
  employeeId: z.number().int().positive(),
  type: z.nativeEnum(LeaveType),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  blocksAllDuty: z.boolean().default(true),
  blocksNightDuty: z.boolean().default(true),
  notes: z.string().max(240).optional(),
});

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  return NextResponse.json({ leaves: listLeaves() });
}

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = leaveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid leave/training payload.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const leave = createLeaveRecord(parsed.data, auth.session.sub);
    return NextResponse.json({ leave }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create leave/training record.' },
      { status: 400 }
    );
  }
}
