import { NextRequest, NextResponse } from 'next/server';
import {
  extractBearerToken,
  getAdminAuthStatus,
  verifyAdminToken,
} from '@/lib/auth';

export async function GET(req: NextRequest) {
  const status = getAdminAuthStatus();
  const token = extractBearerToken(req);
  const session = verifyAdminToken(token);

  return NextResponse.json({
    mode: status.mode,
    isConfigured: status.isConfigured,
    authenticated: Boolean(session),
    actor: session?.sub ?? null,
  });
}
