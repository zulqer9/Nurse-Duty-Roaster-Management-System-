/**
 * General Duty Allocation Engine (Morning 'স' & Evening 'বি') & Monthly D/o Filling
 * Requirements: Section 5, Section 8.1, Section 9, Section 25 (Unresolved Rule transparency)
 *
 * Considers:
 *  - Employee Eligibility & Availability
 *  - Leave / Training Restrictions
 *  - Night Duty & N/o / D/o protection
 *  - Daily Staffing Requirements (configurable Morning / Evening counts)
 *  - Shift-wise Duty Count & Historical Distribution
 */

import { isDateInRange } from './calendar';
import {
  CellStatus,
  ConflictItem,
  ConflictSeverity,
  Employee,
  LeaveTrainingRecord,
  MonthCalendar,
  OrganizationConfig,
  RosterAssignment,
} from './types';

export interface HistoricalDutyCounts {
  employeeId: number;
  morningCount: number;
  eveningCount: number;
  totalDutyCount: number;
}

export interface GeneralDutyInput {
  calendar: MonthCalendar;
  employees: Employee[];
  leaves: LeaveTrainingRecord[];
  existingAssignments: RosterAssignment[]; // Pre-populated with Leave, Training, Locked, Night, N/o, D/o
  config: OrganizationConfig;
  historicalDutyCounts?: HistoricalDutyCounts[];
}

export interface GeneralDutyResult {
  assignments: RosterAssignment[];
  conflicts: ConflictItem[];
}

export function allocateGeneralDutiesAndDayOffs(input: GeneralDutyInput): GeneralDutyResult {
  const {
    calendar,
    employees,
    leaves,
    existingAssignments,
    config,
    historicalDutyCounts = [],
  } = input;

  const conflicts: ConflictItem[] = [];
  const grid = new Map<string, RosterAssignment>();
  const keyOf = (date: string, empId: number) => `${date}|${empId}`;

  for (const a of existingAssignments) {
    grid.set(keyOf(a.date, a.employeeId), { ...a });
  }

  const activeEmployees = employees.filter((e) => e.isActive);
  const dutyEligibleEmployees = activeEmployees.filter((e) => e.dutyEligible);

  const histMap = new Map<number, HistoricalDutyCounts>();
  for (const h of historicalDutyCounts) {
    histMap.set(h.employeeId, h);
  }

  // Track running shift counts in current month for fair distribution
  const morningCounts = new Map<number, number>();
  const eveningCounts = new Map<number, number>();
  const nightCounts = new Map<number, number>();
  const doCounts = new Map<number, number>();

  for (const emp of activeEmployees) {
    morningCounts.set(emp.id, 0);
    eveningCounts.set(emp.id, 0);
    nightCounts.set(emp.id, 0);
    doCounts.set(emp.id, 0);
  }

  // Seed counts from existing assignments (Night, locked Morning/Evening, mandatory D/o)
  for (const cell of grid.values()) {
    if (cell.status === CellStatus.MORNING) {
      morningCounts.set(cell.employeeId, (morningCounts.get(cell.employeeId) ?? 0) + 1);
    } else if (cell.status === CellStatus.EVENING) {
      eveningCounts.set(cell.employeeId, (eveningCounts.get(cell.employeeId) ?? 0) + 1);
    } else if (cell.status === CellStatus.NIGHT) {
      nightCounts.set(cell.employeeId, (nightCounts.get(cell.employeeId) ?? 0) + 1);
    } else if (cell.status === CellStatus.DO) {
      doCounts.set(cell.employeeId, (doCounts.get(cell.employeeId) ?? 0) + 1);
    }
  }

  const isAvailableForGeneralDuty = (emp: Employee, date: string): boolean => {
    if (!emp.isActive || !emp.dutyEligible) return false;
    // Leave/Training block check
    if (leaves.some((l) => l.employeeId === emp.id && l.blocksAllDuty && isDateInRange(date, l.startDate, l.endDate))) {
      return false;
    }
    const existing = grid.get(keyOf(date, emp.id));
    if (existing && existing.status !== CellStatus.UNASSIGNED && existing.status !== CellStatus.OFF) {
      return false;
    }
    return true;
  };

  // Helper to score candidate fairness (lower score = higher priority to be assigned)
  const scoreForShift = (emp: Employee, shift: 'MORNING' | 'EVENING', dayIndex: number): number => {
    const m = morningCounts.get(emp.id) ?? 0;
    const e = eveningCounts.get(emp.id) ?? 0;
    const n = nightCounts.get(emp.id) ?? 0;
    const total = m + e + n;
    const hist = histMap.get(emp.id);

    const shiftSpecific = shift === 'MORNING' ? m : e;
    const histShift = shift === 'MORNING' ? (hist?.morningCount ?? 0) : (hist?.eveningCount ?? 0);
    const histTotal = hist?.totalDutyCount ?? 0;

    // Avoid consecutive Evening -> Morning quick turnaround when alternatives exist
    let turnaroundPenalty = 0;
    if (shift === 'MORNING' && dayIndex > 0) {
      const prev = grid.get(keyOf(calendar.days[dayIndex - 1].date, emp.id));
      if (prev?.status === CellStatus.EVENING) {
        turnaroundPenalty = 15;
      }
    }

    // Reserve capacity for employees who still need remaining Monthly D/o days
    const currentDo = doCounts.get(emp.id) ?? 0;
    const doDeficit = Math.max(0, calendar.totalMonthlyDoEntitlement - currentDo);
    const remainingDays = calendar.daysInMonth - dayIndex;
    const doPressurePenalty = doDeficit >= remainingDays ? 50 : 0;

    if (config.generalDutyBalanceStrategy === 'TOTAL_EQUITY_ONLY') {
      return total * 10 + histTotal * 0.5 + turnaroundPenalty + doPressurePenalty + emp.id * 0.001;
    }

    // Default: SHIFT_AND_TOTAL_EQUITY
    return (
      total * 10 +
      shiftSpecific * 6 +
      histShift * 0.4 +
      histTotal * 0.2 +
      turnaroundPenalty +
      doPressurePenalty +
      emp.id * 0.001
    );
  };

  // Step 1: Allocate Morning ('স') & Evening ('বি') day-by-day
  for (let dayIdx = 0; dayIdx < calendar.daysInMonth; dayIdx++) {
    const day = calendar.days[dayIdx];

    // Morning shift allocation
    const currentMorning = dutyEligibleEmployees.filter(
      (e) => grid.get(keyOf(day.date, e.id))?.status === CellStatus.MORNING
    ).length;
    let morningNeeded = Math.max(0, config.morningStaffing - currentMorning);

    if (morningNeeded > 0) {
      const morningCandidates = dutyEligibleEmployees
        .filter((e) => isAvailableForGeneralDuty(e, day.date))
        .sort((a, b) => scoreForShift(a, 'MORNING', dayIdx) - scoreForShift(b, 'MORNING', dayIdx));

      for (const emp of morningCandidates) {
        if (morningNeeded <= 0) break;
        grid.set(keyOf(day.date, emp.id), {
          date: day.date,
          employeeId: emp.id,
          status: CellStatus.MORNING,
          isLocked: false,
        });
        morningCounts.set(emp.id, (morningCounts.get(emp.id) ?? 0) + 1);
        morningNeeded -= 1;
      }

      if (morningNeeded > 0) {
        conflicts.push({
          id: `morning-shortage-${day.date}`,
          code: 'MORNING_STAFFING_SHORTAGE',
          severity: ConflictSeverity.ERROR,
          date: day.date,
          message: `Morning (স) staffing shortage on ${day.date}: required ${config.morningStaffing}, assigned ${config.morningStaffing - morningNeeded}.`,
          ruleReference: 'Section 5.2 / Section 10.2',
        });
      }
    }

    // Evening shift allocation
    const currentEvening = dutyEligibleEmployees.filter(
      (e) => grid.get(keyOf(day.date, e.id))?.status === CellStatus.EVENING
    ).length;
    let eveningNeeded = Math.max(0, config.eveningStaffing - currentEvening);

    if (eveningNeeded > 0) {
      const eveningCandidates = dutyEligibleEmployees
        .filter((e) => isAvailableForGeneralDuty(e, day.date))
        .sort((a, b) => scoreForShift(a, 'EVENING', dayIdx) - scoreForShift(b, 'EVENING', dayIdx));

      for (const emp of eveningCandidates) {
        if (eveningNeeded <= 0) break;
        grid.set(keyOf(day.date, emp.id), {
          date: day.date,
          employeeId: emp.id,
          status: CellStatus.EVENING,
          isLocked: false,
        });
        eveningCounts.set(emp.id, (eveningCounts.get(emp.id) ?? 0) + 1);
        eveningNeeded -= 1;
      }

      if (eveningNeeded > 0) {
        conflicts.push({
          id: `evening-shortage-${day.date}`,
          code: 'EVENING_STAFFING_SHORTAGE',
          severity: ConflictSeverity.ERROR,
          date: day.date,
          message: `Evening (বি) staffing shortage on ${day.date}: required ${config.eveningStaffing}, assigned ${config.eveningStaffing - eveningNeeded}.`,
          ruleReference: 'Section 5.2 / Section 10.2',
        });
      }
    }
  }

  // Step 2: Fill remaining unassigned days as Monthly D/o (up to entitlement) or Off
  // Prefer placing Monthly D/o on Fridays & Government Holidays first, then remaining free days.
  for (const emp of activeEmployees) {
    const freeDays: Array<{ date: string; priority: number }> = [];

    for (const day of calendar.days) {
      const existing = grid.get(keyOf(day.date, emp.id));
      if (!existing || existing.status === CellStatus.UNASSIGNED) {
        const priority = day.isFriday || day.isGovtHoliday ? 1 : 2;
        freeDays.push({ date: day.date, priority });
      }
    }

    freeDays.sort((a, b) => a.priority - b.priority || a.date.localeCompare(b.date));

    let currentDo = doCounts.get(emp.id) ?? 0;
    for (const fd of freeDays) {
      if (currentDo < calendar.totalMonthlyDoEntitlement) {
        grid.set(keyOf(fd.date, emp.id), {
          date: fd.date,
          employeeId: emp.id,
          status: CellStatus.DO,
          isLocked: false,
        });
        currentDo += 1;
      } else {
        grid.set(keyOf(fd.date, emp.id), {
          date: fd.date,
          employeeId: emp.id,
          status: CellStatus.OFF,
          isLocked: false,
        });
      }
    }
    doCounts.set(emp.id, currentDo);
  }

  return {
    assignments: Array.from(grid.values()),
    conflicts,
  };
}
