import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import {
  listPersonalReservedDoEntries,
  recordPersonalReservedDoEntry,
} from '@/lib/services/roster-repository';

const entrySchema = z.object({
  employeeId: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  delta: z.number().int().min(-30).max(30).refine((v) => v !== 0, 'Delta cannot be zero'),
  entryType: z.enum(['MANUAL_CREDIT', 'MANUAL_USE', 'OPENING_BALANCE']),
  reason: z.string().min(2).max(240),
});

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const empIdParam = searchParams.get('employeeId');
  const employeeId = empIdParam ? Number(empIdParam) : undefined;
  return NextResponse.json({
    entries: listPersonalReservedDoEntries(
      employeeId && Number.isInteger(employeeId) ? employeeId : undefined
    ),
    note: 'Locked Rule #2: Personal Reserved D/o is strictly separate from Monthly D/o Entitlement. Earn/Consume formula is unresolved (Section 25); entries are recorded explicitly by Admin.',
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = entrySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid Personal Reserved D/o payload.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const result = recordPersonalReservedDoEntry(parsed.data, auth.session.sub);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to record Personal Reserved D/o.' },
      { status: 400 }
    );
  }
}
