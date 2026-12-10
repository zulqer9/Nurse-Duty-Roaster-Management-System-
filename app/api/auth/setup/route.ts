import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { claimFirstRunAdminPassword, issueAdminToken } from '@/lib/auth';

const setupSchema = z.object({
  username: z.string().min(2).max(40).default('admin'),
  password: z.string().min(8).max(128),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = setupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Username (min 2 chars) and password (min 8 chars) are required.' },
        { status: 400 }
      );
    }

    const result = claimFirstRunAdminPassword(parsed.data.username, parsed.data.password);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    const session = issueAdminToken(result.username);
    return NextResponse.json({
      username: result.username,
      token: session.token,
      expiresAt: session.expiresAt,
    });
  } catch {
    return NextResponse.json({ error: 'Invalid request payload.' }, { status: 400 });
  }
}
