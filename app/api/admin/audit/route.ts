import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { listAuditLogs } from '@/lib/services/roster-repository';

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const limitParam = Number(searchParams.get('limit') ?? 150);
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(500, limitParam) : 150;

  return NextResponse.json({ logs: listAuditLogs(limit) });
}
