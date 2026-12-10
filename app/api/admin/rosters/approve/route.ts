import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, verifySupervisorPassword } from '@/lib/auth';
import {
  approveDraftAsMaster,
  SupervisorOverrideRequiredError,
} from '@/lib/services/roster-repository';

const schema = z.object({
  draftRosterId: z.number().int().positive(),
  reason: z.string().min(2).max(240).default('অনুমোদিত মাস্টার রোস্টার প্রকাশ করা হয়েছে'),
  supervisorOverride: z.boolean().default(false),
  overridePassword: z.string().max(128).optional(),
});

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'সঠিক খসড়া রোস্টার নির্বাচন করুন।' }, { status: 400 });
    }

    if (parsed.data.supervisorOverride) {
      const pwCheck = verifySupervisorPassword(
        parsed.data.overridePassword ?? '',
        auth.session.sub
      );
      if (!pwCheck.ok) {
        return NextResponse.json({ error: pwCheck.error }, { status: 403 });
      }
    }

    const { master, running } = approveDraftAsMaster(
      {
        draftRosterId: parsed.data.draftRosterId,
        reason: parsed.data.reason,
        supervisorOverride: parsed.data.supervisorOverride,
      },
      auth.session.sub
    );
    return NextResponse.json({ master, running }, { status: 201 });
  } catch (err) {
    if (err instanceof SupervisorOverrideRequiredError) {
      return NextResponse.json(
        {
          error: err.message,
          requiresSupervisorOverride: true,
          conflicts: err.conflicts,
        },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'মাস্টার রোস্টার অনুমোদন করা যায়নি।' },
      { status: 400 }
    );
  }
}
