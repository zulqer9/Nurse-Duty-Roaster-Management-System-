/**
 * Automatic Roster Generation Orchestrator
 * Pipeline:
 *  1. Calendar & Holiday Calculation (Same-date Friday + Holiday = 1 D/o; different dates = 2 D/o)
 *  2. Employee Eligibility, Leave/Training Pre-population & Cross-Month N/o -> D/o Carry-Over
 *  3. Dynamic Night Staffing Calculation N = (D * S) / E (or Supervisor chosen S)
 *  4. Consecutive Single-Block Night Duty Allocation + Previous Month Adjustment
 *  5. Mandatory Post-Night N/o -> D/o Sequence Enforcement
 *  6. Fair General Duty (Morning 'স' & Evening 'বি') + Monthly D/o & Off Allocation
 *  7. Plain Duty Balance Ledger Calculation (Night Balance, Monthly D/o Owed, Separate Reserved D/o)
 *  8. Comprehensive Conflict Detection & Validation
 */

import { buildMonthCalendar, isDateInRange } from './calendar';
import { calculateMonthlyLedgers, enforcePostNightNoDoSequence } from './day-off';
import { allocateGeneralDutiesAndDayOffs, HistoricalDutyCounts } from './general-duty';
import { allocateNightDuties, PreviousMonthNightRecord } from './night-duty';
import {
  CellStatus,
  ConflictItem,
  Employee,
  EmployeeMonthlyLedger,
  GovtHoliday,
  LeaveTrainingRecord,
  LeaveType,
  MonthCalendar,
  NightAllocationResult,
  OrganizationConfig,
  PreviousMonthCarryOver,
  RosterAssignment,
} from './types';
import { validateRoster } from './validation';

export interface GenerateRosterInput {
  monthKey: string;
  employees: Employee[];
  holidays: GovtHoliday[];
  leaves: LeaveTrainingRecord[];
  config: OrganizationConfig;
  previousMonthNightRecords: PreviousMonthNightRecord[];
  previousMonthCarryOvers?: PreviousMonthCarryOver[];
  historicalDutyCounts?: HistoricalDutyCounts[];
  previousCarryForwardByEmployee?: Map<number, number>;
  overrideNightStaffing?: number;
  overrideNightBlockLength?: number;
  lockedAssignments?: RosterAssignment[];
}

export interface GeneratedDraftResult {
  calendar: MonthCalendar;
  selectedNightStaffing: number;
  nightBlockLength: number;
  nightResult: NightAllocationResult;
  assignments: RosterAssignment[];
  ledgers: EmployeeMonthlyLedger[];
  conflicts: ConflictItem[];
  isComplete: boolean;
}

export function generateMonthlyDraftRoster(input: GenerateRosterInput): GeneratedDraftResult {
  const {
    monthKey,
    employees,
    holidays,
    leaves,
    config,
    previousMonthNightRecords,
    previousMonthCarryOvers = [],
    historicalDutyCounts = [],
    previousCarryForwardByEmployee,
    overrideNightStaffing,
    overrideNightBlockLength,
    lockedAssignments = [],
  } = input;

  const calendar = buildMonthCalendar(monthKey, holidays);
  const activeEmployees = employees.filter((e) => e.isActive);
  const blockLen = Math.max(1, overrideNightBlockLength ?? config.nightBlockLength ?? 4);

  const preSeededMap = new Map<string, RosterAssignment>();
  const keyOf = (date: string, empId: number) => `${date}|${empId}`;

  // 1. Pre-seed Leave & Training cells
  for (const emp of activeEmployees) {
    for (const day of calendar.days) {
      const empLeave = leaves.find(
        (l) =>
          l.employeeId === emp.id &&
          l.blocksAllDuty &&
          isDateInRange(day.date, l.startDate, l.endDate)
      );
      if (empLeave) {
        preSeededMap.set(keyOf(day.date, emp.id), {
          date: day.date,
          employeeId: emp.id,
          status:
            empLeave.type === LeaveType.TRAINING ? CellStatus.TRAINING : CellStatus.LEAVE,
          isLocked: true,
          leaveRecordId: empLeave.id,
          note: empLeave.notes ?? empLeave.type,
        });
      }
    }
  }

  // 2. Pre-seed Cross-Month N/o -> D/o carry-overs (unless Leave/Training already exists)
  for (const co of previousMonthCarryOvers) {
    if (co.day1Status && calendar.days.length >= 1) {
      const d1 = calendar.days[0].date;
      const k1 = keyOf(d1, co.employeeId);
      if (!preSeededMap.has(k1)) {
        preSeededMap.set(k1, {
          date: d1,
          employeeId: co.employeeId,
          status: co.day1Status,
          isLocked: true,
          note: 'গত মাসের শেষ রাতের ডিউটির পর বাধ্যতামূলক ছুটি',
        });
      }
    }
    if (co.day2Status && calendar.days.length >= 2) {
      const d2 = calendar.days[1].date;
      const k2 = keyOf(d2, co.employeeId);
      if (!preSeededMap.has(k2)) {
        preSeededMap.set(k2, {
          date: d2,
          employeeId: co.employeeId,
          status: co.day2Status,
          isLocked: true,
          note: 'গত মাসের শেষ রাতের ডিউটির পর বাধ্যতামূলক D/o',
        });
      }
    }
  }

  // 3. Merge Supervisor-supplied locked assignments
  const effectiveLocks: RosterAssignment[] = [...preSeededMap.values()];
  for (const lock of lockedAssignments) {
    const k = keyOf(lock.date, lock.employeeId);
    if (!preSeededMap.has(k) && lock.isLocked) {
      preSeededMap.set(k, { ...lock });
      effectiveLocks.push({ ...lock });
    }
  }

  // 4. Consecutive Night Duty Allocation + Post-Night N/o -> D/o
  const nightResult = allocateNightDuties({
    calendar,
    employees,
    leaves,
    previousMonthNightRecords,
    previousMonthCarryOvers,
    overrideNightStaffing,
    candidateStaffingValues:
      config.dynamicNightStaffingCandidates.length > 0
        ? config.dynamicNightStaffingCandidates
        : [2, 3, 4, 5],
    nightBlockLength: blockLen,
    lockedAssignments: effectiveLocks,
  });

  const combinedBeforeGeneral = new Map<string, RosterAssignment>(preSeededMap);
  for (const a of nightResult.assignments) {
    const k = keyOf(a.date, a.employeeId);
    if (!combinedBeforeGeneral.has(k)) {
      combinedBeforeGeneral.set(k, a);
    }
  }

  const afterNoDoEnforcement = enforcePostNightNoDoSequence(
    calendar,
    Array.from(combinedBeforeGeneral.values()),
    previousMonthCarryOvers
  );

  // 5. Fair General Duty (Morning & Evening) + Monthly D/o & Off Allocation
  const generalResult = allocateGeneralDutiesAndDayOffs({
    calendar,
    employees,
    leaves,
    existingAssignments: afterNoDoEnforcement,
    config,
    historicalDutyCounts,
  });

  const finalAssignments = generalResult.assignments.sort(
    (a, b) => a.date.localeCompare(b.date) || a.employeeId - b.employeeId
  );

  // 6. Monthly Duty Balance Ledgers
  const ledgers = calculateMonthlyLedgers({
    calendar,
    employees,
    assignments: finalAssignments,
    nightTargets: nightResult.targets,
    config,
    previousCarryForwardByEmployee,
  });

  // 7. Comprehensive Validation (including cross-month carry-overs)
  const validationConflicts = validateRoster({
    calendar,
    employees,
    leaves,
    assignments: finalAssignments,
    config,
    selectedNightStaffing: nightResult.selectedS,
    nightTargets: nightResult.targets,
    lockedReferenceAssignments: effectiveLocks,
    previousMonthCarryOvers,
  });

  const conflictMap = new Map<string, ConflictItem>();
  for (const c of [...nightResult.conflicts, ...generalResult.conflicts, ...validationConflicts]) {
    if (!conflictMap.has(c.id)) {
      conflictMap.set(c.id, c);
    }
  }
  const conflicts = Array.from(conflictMap.values());
  const hasErrors = conflicts.some((c) => c.severity === 'ERROR');

  return {
    calendar,
    selectedNightStaffing: nightResult.selectedS,
    nightBlockLength: Math.max(1, Math.round(nightResult.averageN || blockLen)),
    nightResult,
    assignments: finalAssignments,
    ledgers,
    conflicts,
    isComplete: !hasErrors,
  };
}
