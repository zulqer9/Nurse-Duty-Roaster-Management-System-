import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { getOrgConfig, updateOrgConfig } from '@/lib/services/roster-repository';

const configSchema = z.object({
  orgName: z.string().min(2).max(120).optional(),
  morningStaffing: z.number().int().min(0).max(200).optional(),
  eveningStaffing: z.number().int().min(0).max(200).optional(),
  defaultNightStaffing: z.number().int().min(1).max(200).optional(),
  dynamicNightStaffingCandidates: z.array(z.number().int().min(1).max(200)).min(1).max(12).optional(),
  nightBlockLength: z.number().int().min(1).max(7).optional(),
  monthlyDoCarryForwardMode: z.enum(['TRACK_ONLY_UNRESOLVED', 'CARRY_FORWARD_ENABLED']).optional(),
  generalDutyBalanceStrategy: z.enum(['SHIFT_AND_TOTAL_EQUITY', 'TOTAL_EQUITY_ONLY']).optional(),
  allowAdminConfirmedDoubleDuty: z.boolean().optional(),
  masterDeadlineDay: z.number().int().min(1).max(28).optional(),
  reason: z.string().min(2).max(240).default('Updated system configuration'),
});

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;
  return NextResponse.json({ config: getOrgConfig() });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = configSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid configuration values.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const { reason, ...updates } = parsed.data;
    const config = updateOrgConfig(updates, auth.session.sub, reason);
    return NextResponse.json({ config });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update configuration.' },
      { status: 400 }
    );
  }
}
