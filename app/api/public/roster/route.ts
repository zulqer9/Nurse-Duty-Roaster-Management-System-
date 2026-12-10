import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { buildMonthCalendar, formatMonthKey } from '@/lib/domain/calendar';
import { RosterType, SINGLE_DEPARTMENT } from '@/lib/domain/types';
import {
  getLatestRoster,
  getMasterVsRunningComparison,
  getOrgConfig,
  listAllRosterMonths,
  listEmployees,
  listHolidays,
  listLeaves,
} from '@/lib/services/roster-repository';

const querySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  type: z.enum(['RUNNING', 'MASTER']).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const parsed = querySchema.safeParse({
      month: searchParams.get('month') ?? undefined,
      type: searchParams.get('type') ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: 'সঠিক মাস বা রোস্টারের ধরন নির্বাচন করুন।' }, { status: 400 });
    }

    const today = new Date();
    const defaultMonth = formatMonthKey(today.getUTCFullYear(), today.getUTCMonth() + 1);
    const monthKey = parsed.data.month ?? defaultMonth;
    const requestedType =
      parsed.data.type === 'MASTER' ? RosterType.MASTER : RosterType.RUNNING;

    const config = getOrgConfig();
    const holidays = listHolidays(monthKey);
    const calendar = buildMonthCalendar(monthKey, holidays);
    const availableMonths = Array.from(new Set([...listAllRosterMonths(), monthKey])).sort().reverse();

    // 100% Public Read-Only: shows Running or Approved Master (never unapproved Drafts)
    const primaryRoster =
      getLatestRoster(monthKey, requestedType) ??
      getLatestRoster(
        monthKey,
        requestedType === RosterType.RUNNING ? RosterType.MASTER : RosterType.RUNNING
      );

    const hasMaster = Boolean(getLatestRoster(monthKey, RosterType.MASTER));
    const hasRunning = Boolean(getLatestRoster(monthKey, RosterType.RUNNING));

    const allEmployees = listEmployees();
    const publicEmployees = allEmployees
      .filter((e) => e.isActive || primaryRoster?.assignments.some((a) => a.employeeId === e.id))
      .map((e) => ({
        id: e.id,
        employeeCode: e.employeeCode,
        name: e.name,
        designation: e.designation,
        department: SINGLE_DEPARTMENT,
        isActive: e.isActive,
        dutyEligible: e.dutyEligible,
        nightDutyEligible: e.nightDutyEligible,
        personalReservedDoBalance: e.personalReservedDoBalance,
        nightSequenceOrder: e.nightSequenceOrder,
      }));

    const leaves = listLeaves().filter(
      (l) => l.startDate <= `${monthKey}-31` && l.endDate >= `${monthKey}-01`
    );

    const comparison =
      hasMaster && hasRunning
        ? getMasterVsRunningComparison(monthKey).map((row) => ({
            employeeId: row.employeeId,
            employeeCode: row.employeeCode,
            employeeName: row.employeeName,
            date: row.date,
            originalStatus: row.originalStatus,
            updatedStatus: row.updatedStatus,
            changeReason: row.changeReason,
            changedBy: row.changedBy,
            sameDayEmergency: Boolean(row.sameDayEmergency),
            timestamp: row.timestamp,
          }))
        : [];

    return NextResponse.json({
      orgName: config.orgName,
      monthKey,
      availableMonths,
      calendar,
      hasMaster,
      hasRunning,
      roster: primaryRoster
        ? {
            id: primaryRoster.id,
            monthKey: primaryRoster.monthKey,
            type: primaryRoster.type,
            status: primaryRoster.status,
            version: primaryRoster.version,
            selectedNightStaffing: primaryRoster.selectedNightStaffing,
            morningStaffing: primaryRoster.morningStaffing,
            eveningStaffing: primaryRoster.eveningStaffing,
            assignments: primaryRoster.assignments.map((a) => ({
              date: a.date,
              employeeId: a.employeeId,
              status: a.status,
              secondaryShift: a.secondaryShift ?? null,
            })),
            ledgers: primaryRoster.ledgers,
            approvedAt: primaryRoster.approvedAt,
            updatedAt: primaryRoster.updatedAt,
          }
        : null,
      employees: publicEmployees,
      leaves: leaves.map((l) => ({
        id: l.id,
        employeeId: l.employeeId,
        type: l.type,
        startDate: l.startDate,
        endDate: l.endDate,
      })),
      masterVsRunningCount: comparison.length,
      masterVsRunning: comparison,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'রোস্টার লোড করা যায়নি।' },
      { status: 500 }
    );
  }
}
