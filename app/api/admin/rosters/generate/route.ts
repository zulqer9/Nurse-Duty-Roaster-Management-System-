import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { generateAndSaveDraftRoster } from '@/lib/services/roster-repository';

const schema = z.object({
  monthKey: z.string().regex(/^\d{4}-\d{2}$/),
  overrideNightStaffing: z.number().int().min(1).max(200).optional(),
  overrideNightBlockLength: z.number().int().min(1).max(7).optional(),
  preserveExistingLocks: z.boolean().default(true),
});

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid roster generation parameters.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const roster = generateAndSaveDraftRoster(parsed.data, auth.session.sub);
    return NextResponse.json({ roster }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to generate draft roster.' },
      { status: 400 }
    );
  }
}
