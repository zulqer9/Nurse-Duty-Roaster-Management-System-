import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { issueAdminToken, verifyAdminCredentials } from '@/lib/auth';

const loginSchema = z.object({
  username: z.string().max(64).optional().default('admin'),
  password: z.string().min(1).max(128),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Username and password are required.' }, { status: 400 });
    }

    const result = verifyAdminCredentials(parsed.data.username, parsed.data.password);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 401 });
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
