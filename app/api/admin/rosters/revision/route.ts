import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { createDraftRevisionFromMaster } from '@/lib/services/roster-repository';

const schema = z.object({
  masterRosterId: z.number().int().positive(),
  reason: z.string().min(2).max(240),
});

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Valid masterRosterId and reason required.' }, { status: 400 });
    }

    const draft = createDraftRevisionFromMaster(
      parsed.data.masterRosterId,
      parsed.data.reason,
      auth.session.sub
    );
    return NextResponse.json({ draft }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create Master revision.' },
      { status: 400 }
    );
  }
}
