import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { changeAdminPassword, requireAdmin } from '@/lib/auth';

const schema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

export async function POST(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Current password and new password (min 8 chars) required.' }, { status: 400 });
    }

    const result = changeAdminPassword(
      parsed.data.currentPassword,
      parsed.data.newPassword,
      auth.session.sub
    );
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Invalid request payload.' }, { status: 400 });
  }
}
