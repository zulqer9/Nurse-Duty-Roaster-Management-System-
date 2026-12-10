import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, verifySupervisorPassword } from '@/lib/auth';
import { ShiftCode } from '@/lib/domain/types';
import { executeDutyExchange } from '@/lib/services/roster-repository';

const schema = z.object({
  rosterId: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shift: z.nativeEnum(ShiftCode),
  originalEmployeeId: z.number().int().positive(),
  replacementEmployeeId: z.number().int().positive(),
  reason: z.string().min(2).max(240),
  sameDayEmergency: z.boolean().default(false),
  allowDoubleDutyConfirm: z.boolean().default(false),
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
      return NextResponse.json(
        { error: 'সঠিক ডিউটি বদলির তথ্য দিন।', details: parsed.error.flatten() },
        { status: 400 }
      );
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

    const result = executeDutyExchange(
      {
        rosterId: parsed.data.rosterId,
        date: parsed.data.date,
        shift: parsed.data.shift,
        originalEmployeeId: parsed.data.originalEmployeeId,
        replacementEmployeeId: parsed.data.replacementEmployeeId,
        reason: parsed.data.reason,
        sameDayEmergency: parsed.data.sameDayEmergency,
        allowDoubleDutyConfirm: parsed.data.allowDoubleDutyConfirm || parsed.data.supervisorOverride,
        supervisorOverride: parsed.data.supervisorOverride,
      },
      auth.session.sub
    );
    if (!result.valid) {
      return NextResponse.json(result, {
        status: result.requiresDoubleDutyConfirmation ? 409 : 422,
      });
    }
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ডিউটি বদলি সম্পন্ন করা যায়নি।' },
      { status: 400 }
    );
  }
}
