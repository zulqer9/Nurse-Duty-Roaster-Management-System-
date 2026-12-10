import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { LeaveType } from '@/lib/domain/types';
import { deleteLeaveRecord, updateLeaveRecord } from '@/lib/services/roster-repository';

const updateSchema = z.object({
  employeeId: z.number().int().positive().optional(),
  type: z.nativeEnum(LeaveType).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  blocksAllDuty: z.boolean().optional(),
  blocksNightDuty: z.boolean().optional(),
  notes: z.string().max(240).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await context.params;
    const leaveId = Number(id);
    if (!Number.isInteger(leaveId) || leaveId <= 0) {
      return NextResponse.json({ error: 'সঠিক ছুটি/প্রশিক্ষণ আইডি দিন।' }, { status: 400 });
    }

    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'সঠিক তথ্য দিন।', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const leave = updateLeaveRecord(leaveId, parsed.data, auth.session.sub);
    return NextResponse.json({ leave });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ছুটি/প্রশিক্ষণ আপডেট করা যায়নি।' },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await context.params;
    const leaveId = Number(id);
    if (!Number.isInteger(leaveId) || leaveId <= 0) {
      return NextResponse.json({ error: 'সঠিক ছুটি/প্রশিক্ষণ আইডি দিন।' }, { status: 400 });
    }
    deleteLeaveRecord(leaveId, auth.session.sub);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ছুটি/প্রশিক্ষণ মুছে ফেলা যায়নি।' },
      { status: 400 }
    );
  }
}
