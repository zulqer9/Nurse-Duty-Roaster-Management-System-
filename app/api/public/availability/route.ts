import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { RosterType, ShiftCode } from '@/lib/domain/types';
import { getAvailabilityForDate } from '@/lib/services/roster-repository';

const querySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  type: z.enum(['RUNNING', 'MASTER']).optional(),
  shift: z.enum(['MORNING', 'EVENING', 'NIGHT']).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const parsed = querySchema.safeParse({
      month: searchParams.get('month'),
      date: searchParams.get('date'),
      type: searchParams.get('type') ?? undefined,
      shift: searchParams.get('shift') ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json({ error: 'Valid month (YYYY-MM) and date (YYYY-MM-DD) required.' }, { status: 400 });
    }

    const rosterType =
      parsed.data.type === 'MASTER' ? RosterType.MASTER : RosterType.RUNNING;
    const shiftNeeded = parsed.data.shift as ShiftCode | undefined;

    const suggestions = getAvailabilityForDate(
      parsed.data.month,
      parsed.data.date,
      rosterType,
      shiftNeeded
    );

    return NextResponse.json({
      monthKey: parsed.data.month,
      date: parsed.data.date,
      suggestions,
      note: 'Read-only availability suggestions. Off and D/o days are shown as available; only Admin can perform exchanges.',
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load availability.' },
      { status: 500 }
    );
  }
}
