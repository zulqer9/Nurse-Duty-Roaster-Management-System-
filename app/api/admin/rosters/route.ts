import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { buildMonthCalendar, formatMonthKey } from '@/lib/domain/calendar';
import { RosterType } from '@/lib/domain/types';
import {
  getLatestRoster,
  getMasterVsRunningComparison,
  getOrgConfig,
  listAllRosterMonths,
  listDutyExchanges,
  listEmployees,
  listHolidays,
  listLeaves,
  listRostersForMonth,
} from '@/lib/services/roster-repository';

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const today = new Date();
    const defaultMonth = formatMonthKey(today.getUTCFullYear(), today.getUTCMonth() + 1);
    const m = searchParams.get('month');
    const monthKey = m && /^\d{4}-\d{2}$/.test(m) ? m : defaultMonth;

    const config = getOrgConfig();
    const holidays = listHolidays(monthKey);
    const calendar = buildMonthCalendar(monthKey, holidays);
    const employees = listEmployees();
    const leaves = listLeaves().filter(
      (l) => l.startDate <= `${monthKey}-31` && l.endDate >= `${monthKey}-01`
    );

    const draft = getLatestRoster(monthKey, RosterType.DRAFT);
    const master = getLatestRoster(monthKey, RosterType.MASTER);
    const running = getLatestRoster(monthKey, RosterType.RUNNING);
    const history = listRostersForMonth(monthKey).map((r) => ({
      id: r.id,
      type: r.type,
      status: r.status,
      version: r.version,
      selectedNightStaffing: r.selectedNightStaffing,
      conflictsCount: r.conflicts.length,
      createdBy: r.createdBy,
      approvedBy: r.approvedBy,
      approvedAt: r.approvedAt,
      changeReason: r.changeReason,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));

    const comparison = getMasterVsRunningComparison(monthKey);
    const exchanges = listDutyExchanges(monthKey);
    const availableMonths = Array.from(new Set([...listAllRosterMonths(), monthKey])).sort().reverse();

    return NextResponse.json({
      monthKey,
      availableMonths,
      config,
      calendar,
      employees,
      leaves,
      draft,
      master,
      running,
      history,
      comparison,
      exchanges,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load admin rosters.' },
      { status: 500 }
    );
  }
}
