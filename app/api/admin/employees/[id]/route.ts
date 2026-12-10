import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { updateEmployee } from '@/lib/services/roster-repository';

const patchSchema = z.object({
  employeeCode: z.string().min(2).max(32).optional(),
  name: z.string().min(2).max(100).optional(),
  designation: z.string().max(80).optional(),
  department: z.string().max(80).optional(),
  isActive: z.boolean().optional(),
  dutyEligible: z.boolean().optional(),
  nightDutyEligible: z.boolean().optional(),
  initialMonthlyDoBalance: z.number().int().min(-30).max(60).optional(),
  nightSequenceOrder: z.number().int().min(1).max(10000).optional(),
  reason: z.string().min(2).max(240).default('Admin updated employee record'),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await context.params;
    const empId = Number(id);
    if (!Number.isInteger(empId) || empId <= 0) {
      return NextResponse.json({ error: 'Invalid employee ID.' }, { status: 400 });
    }

    const body = await req.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid employee update payload.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { reason, ...updates } = parsed.data;
    const updated = updateEmployee(empId, updates, auth.session.sub, reason);
    return NextResponse.json({ employee: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to update employee.';
    const status = msg.includes('UNIQUE') ? 409 : msg.includes('not found') ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

/**
 * Locked Rule #17 & Section 3.2:
 * Historical employee records MUST NEVER be deleted. Only deactivation via PATCH { isActive: false } is allowed.
 */
export async function DELETE(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  return NextResponse.json(
    {
      error:
        'Historical records cannot be deleted (Section 3.2 / Locked Rule #17). Deactivate the employee instead.',
    },
    { status: 405 }
  );
}
