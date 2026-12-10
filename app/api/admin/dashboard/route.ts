import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { buildMonthCalendar, formatMonthKey, getNextMonthKey } from '@/lib/domain/calendar';
import { CellStatus, RosterType } from '@/lib/domain/types';
import {
  getLatestRoster,
  getMasterVsRunningComparison,
  getOrgConfig,
  listAuditLogs,
  listDutyExchanges,
  listEmployees,
  listHolidays,
  listLeaves,
} from '@/lib/services/roster-repository';

export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const today = new Date();
    const defaultMonth = formatMonthKey(today.getUTCFullYear(), today.getUTCMonth() + 1);
    const monthParam = searchParams.get('month');
    const currentMonth =
      monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : defaultMonth;
    const nextMonth = getNextMonthKey(currentMonth);

    const config = getOrgConfig();
    const employees = listEmployees();
    const activeEmployees = employees.filter((e) => e.isActive);
    const nightEligibleEmployees = activeEmployees.filter(
      (e) => e.dutyEligible && e.nightDutyEligible
    );

    const currentHolidays = listHolidays(currentMonth);
    const currentCalendar = buildMonthCalendar(currentMonth, currentHolidays);
    const nextCalendar = buildMonthCalendar(nextMonth, listHolidays(nextMonth));

    const currentMaster = getLatestRoster(currentMonth, RosterType.MASTER);
    const currentRunning = getLatestRoster(currentMonth, RosterType.RUNNING);
    const currentDraft = getLatestRoster(currentMonth, RosterType.DRAFT);

    const nextMaster = getLatestRoster(nextMonth, RosterType.MASTER);
    const nextDraft = getLatestRoster(nextMonth, RosterType.DRAFT);

    const leaves = listLeaves();
    const currentLeaves = leaves.filter(
      (l) => l.startDate <= `${currentMonth}-31` && l.endDate >= `${currentMonth}-01`
    );

    const activeRoster = currentRunning ?? currentMaster ?? currentDraft;
    const todayStr = today.toISOString().slice(0, 10);
    const targetDay =
      todayStr.startsWith(`${currentMonth}-`) ? todayStr : currentCalendar.days[0].date;

    const todayAssignments = (activeRoster?.assignments ?? []).filter((a) => a.date === targetDay);
    const dailyStaffingStatus = {
      date: targetDay,
      morningAssigned: todayAssignments.filter(
        (a) => a.status === CellStatus.MORNING || a.secondaryShift === 'MORNING'
      ).length,
      morningRequired: activeRoster?.morningStaffing ?? config.morningStaffing,
      eveningAssigned: todayAssignments.filter(
        (a) => a.status === CellStatus.EVENING || a.secondaryShift === 'EVENING'
      ).length,
      eveningRequired: activeRoster?.eveningStaffing ?? config.eveningStaffing,
      nightAssigned: todayAssignments.filter(
        (a) => a.status === CellStatus.NIGHT || a.secondaryShift === 'NIGHT'
      ).length,
      nightRequired: activeRoster?.selectedNightStaffing ?? config.defaultNightStaffing,
    };

    const masterVsRunning = getMasterVsRunningComparison(currentMonth);
    const exchanges = listDutyExchanges(currentMonth);
    const recentActivity = listAuditLogs(15);

    const masterDeadlineWarning =
      !nextMaster && today.getUTCDate() >= Math.max(1, config.masterDeadlineDay - 5);

    return NextResponse.json({
      orgName: config.orgName,
      currentMonth,
      nextMonth,
      masterDeadlineDay: config.masterDeadlineDay,
      masterDeadlineWarning,
      counts: {
        totalEmployees: employees.length,
        activeEmployees: activeEmployees.length,
        inactiveEmployees: employees.length - activeEmployees.length,
        nightEligibleEmployees: nightEligibleEmployees.length,
        currentMonthFridays: currentCalendar.totalFridays,
        currentMonthGovtHolidays: currentCalendar.totalGovtHolidays,
        currentMonthDoEntitlement: currentCalendar.totalMonthlyDoEntitlement,
        overlappingFridayHolidays: currentCalendar.overlappingFridayHolidays,
      },
      rosterStatus: {
        currentMaster: currentMaster
          ? { id: currentMaster.id, version: currentMaster.version, approvedAt: currentMaster.approvedAt }
          : null,
        currentRunning: currentRunning
          ? {
              id: currentRunning.id,
              version: currentRunning.version,
              updatedAt: currentRunning.updatedAt,
              conflictsCount: currentRunning.conflicts.length,
            }
          : null,
        nextMaster: nextMaster
          ? { id: nextMaster.id, version: nextMaster.version, approvedAt: nextMaster.approvedAt }
          : null,
        nextDraft: nextDraft
          ? {
              id: nextDraft.id,
              version: nextDraft.version,
              conflictsCount: nextDraft.conflicts.length,
              selectedNightStaffing: nextDraft.selectedNightStaffing,
            }
          : null,
        nextMonthDoEntitlement: nextCalendar.totalMonthlyDoEntitlement,
      },
      dailyStaffingStatus,
      nightDutyDistribution: (activeRoster?.ledgers ?? []).map((l) => ({
        employeeId: l.employeeId,
        employeeCode: l.employeeCode,
        employeeName: l.employeeName,
        nightDutyCount: l.nightDutyCount,
        nightDutyTarget: l.nightDutyTarget,
        previousMonthNightAdjustment: l.previousMonthNightAdjustment,
      })),
      doBalanceOverview: (activeRoster?.ledgers ?? []).map((l) => ({
        employeeId: l.employeeId,
        employeeCode: l.employeeCode,
        employeeName: l.employeeName,
        monthlyDoEntitlement: l.monthlyDoEntitlement,
        actualMonthlyDo: l.actualMonthlyDo,
        monthlyDoDifference: l.monthlyDoDifference,
        personalReservedDoBalance: l.personalReservedDoBalance,
      })),
      leaveOverview: currentLeaves.map((l) => {
        const emp = employees.find((e) => e.id === l.employeeId);
        return {
          ...l,
          employeeName: emp?.name ?? `Emp #${l.employeeId}`,
          employeeCode: emp?.employeeCode ?? '',
        };
      }),
      conflicts: activeRoster?.conflicts ?? [],
      pendingNextDraftConflicts: nextDraft?.conflicts ?? [],
      masterVsRunningCount: masterVsRunning.length,
      exchangesCount: exchanges.length,
      recentActivity,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load admin dashboard.' },
      { status: 500 }
    );
  }
}
