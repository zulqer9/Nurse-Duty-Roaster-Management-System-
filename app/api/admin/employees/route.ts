import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { createEmployee, listEmployees } from '@/lib/services/roster-repository';

const createSchema = z.object({
  employeeCode: z.string().min(2).max(32),
  name: z.string().min(2).max(100),
  designation: z.string().max(80).default('সিনিয়র স্টাফ নার্স'),
  department: z.string().max(80).default('নার্সিং'),
  dutyEligible: z.boolean().default(true),
  nightDutyEligible: z.boolean().default(true),
  initialMonthlyDoBalance: z.number().int().min(-30).max(60).default(0),
  personalReservedDoBalance: z.number().int().min(-30).max(100).default(0),
  nightSequenceOrder: z.number().int().min(1).max(10000).optional(),
});

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;
  return NextResponse.json({ employees: listEmployees() });
}

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid employee input.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const created = createEmployee(parsed.data, auth.session.sub);
    return NextResponse.json({ employee: created }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to create employee.';
    const status = msg.includes('UNIQUE') ? 409 : 400;
    return NextResponse.json(
      { error: status === 409 ? 'Employee ID must be unique.' : msg },
      { status }
    );
  }
}
