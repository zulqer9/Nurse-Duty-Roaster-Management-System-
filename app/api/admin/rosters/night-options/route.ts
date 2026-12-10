import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { formatMonthKey } from '@/lib/domain/calendar';
import { getNightStaffingPreview } from '@/lib/services/roster-repository';

const querySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const parsed = querySchema.safeParse({
      month: searchParams.get('month') ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: 'সঠিক মাস (YYYY-MM) নির্বাচন করুন।' }, { status: 400 });
    }

    const today = new Date();
    const monthKey =
      parsed.data.month ?? formatMonthKey(today.getUTCFullYear(), today.getUTCMonth() + 1);

    const preview = getNightStaffingPreview(monthKey);
    return NextResponse.json({ monthKey, ...preview });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'রাতের ডিউটির বিকল্প হিসাব করা যায়নি।' },
      { status: 500 }
    );
  }
}
