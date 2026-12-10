import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { createHoliday, listHolidays } from '@/lib/services/roster-repository';

const holidaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().min(2).max(120),
  description: z.string().max(240).optional(),
});

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const month = searchParams.get('month') ?? undefined;
  return NextResponse.json({ holidays: listHolidays(month && /^\d{4}-\d{2}$/.test(month) ? month : undefined) });
}

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = holidaySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Valid date (YYYY-MM-DD) and holiday name required.' },
        { status: 400 }
      );
    }
    const holiday = createHoliday(parsed.data, auth.session.sub);
    return NextResponse.json({ holiday }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to add holiday.' },
      { status: 400 }
    );
  }
}
