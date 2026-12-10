import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken, revokeAdminToken } from '@/lib/auth';

export async function POST(req: NextRequest) {
  const token = extractBearerToken(req);
  revokeAdminToken(token);
  return NextResponse.json({ ok: true });
}
