import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { deleteHoliday, updateHoliday } from '@/lib/services/roster-repository';

const patchSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().min(2).max(120),
  description: z.string().max(240).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await context.params;
    const holidayId = Number(id);
    if (!Number.isInteger(holidayId) || holidayId <= 0) {
      return NextResponse.json({ error: 'Invalid holiday ID.' }, { status: 400 });
    }
    const body = await req.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid holiday payload.' }, { status: 400 });
    }
    const holiday = updateHoliday(holidayId, parsed.data, auth.session.sub);
    return NextResponse.json({ holiday });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update holiday.' },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await context.params;
    const holidayId = Number(id);
    if (!Number.isInteger(holidayId) || holidayId <= 0) {
      return NextResponse.json({ error: 'Invalid holiday ID.' }, { status: 400 });
    }
    deleteHoliday(holidayId, auth.session.sub);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to remove holiday.' },
      { status: 400 }
    );
  }
}
