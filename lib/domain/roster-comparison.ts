/**
 * Master vs Running Comparison, Availability Suggestions, and Duty Exchange / Replacement Logic
 * Fixed & Upgraded:
 *  - Availability Suggestions strictly exclude mandatory post-night D/o (including cross-month carry-over!)
 *  - Night Duty Replacement auto-syncs post-night N/o -> D/o for both outgoing and incoming nurses
 *  - Supports Supervisor Password Override when explicitly authorized
 *  - Plain-Bengali availability reasons and error messages
 */

import { addDaysISO, isDateInRange } from './calendar';
import {
  AvailabilitySuggestion,
  CellStatus,
  ConflictItem,
  ConflictSeverity,
  Employee,
  LeaveTrainingRecord,
  MonthCalendar,
  NightAllocationTarget,
  OrganizationConfig,
  PreviousMonthCarryOver,
  RosterAssignment,
  RosterComparisonRow,
  ShiftCode,
  SINGLE_DEPARTMENT,
} from './types';
import { isWorkingShift, validateRoster } from './validation';

/**
 * Checks whether a D/o cell on `date` is a mandatory post-Night D/o
 * (either from `date - 2 = NIGHT` & `date - 1 = NO`, or cross-month carry-over on Day 1/2).
 */
export function isMandatoryPostNightDo(params: {
  employeeId: number;
  date: string;
  assignments: RosterAssignment[];
  previousMonthCarryOvers?: PreviousMonthCarryOver[];
  monthFirstDate?: string;
  monthSecondDate?: string;
}): boolean {
  const {
    employeeId,
    date,
    assignments,
    previousMonthCarryOvers = [],
    monthFirstDate,
    monthSecondDate,
  } = params;

  const co = previousMonthCarryOvers.find((c) => c.employeeId === employeeId);
  if (co) {
    if (monthFirstDate && date === monthFirstDate && co.day1Status === CellStatus.DO) {
      return true;
    }
    if (monthSecondDate && date === monthSecondDate && co.day2Status === CellStatus.DO) {
      return true;
    }
  }

  const prev1Date = addDaysISO(date, -1);
  const prev2Date = addDaysISO(date, -2);
  let prev1Status: CellStatus | undefined;
  let prev2Status: CellStatus | undefined;

  for (const a of assignments) {
    if (a.employeeId !== employeeId) continue;
    if (a.date === prev1Date) prev1Status = a.status;
    if (a.date === prev2Date) prev2Status = a.status;
  }

  return prev1Status === CellStatus.NO && prev2Status === CellStatus.NIGHT;
}

/**
 * Computes Availability Suggestions for a specific date:
 *  - Off = Available (Priority 1 - preferred replacement)
 *  - Regular Monthly D/o = Available (Priority 2)
 *  - Mandatory post-Night D/o = NOT Available (Bug Fix!)
 *  - Assigned Duty = Not Available (requires Double Duty confirmation)
 *  - Leave / Training / N/o / Reserved D/o = Not Available
 */
export function getAvailabilitySuggestionsForDate(params: {
  date: string;
  employees: Employee[];
  assignments: RosterAssignment[];
  leaves: LeaveTrainingRecord[];
  shiftNeeded?: ShiftCode;
  previousMonthCarryOvers?: PreviousMonthCarryOver[];
  calendar?: MonthCalendar;
}): AvailabilitySuggestion[] {
  const {
    date,
    employees,
    assignments,
    leaves,
    shiftNeeded,
    previousMonthCarryOvers = [],
    calendar,
  } = params;

  const cellByEmp = new Map<number, RosterAssignment>();
  for (const a of assignments) {
    if (a.date === date) cellByEmp.set(a.employeeId, a);
  }

  const monthFirstDate = calendar?.days[0]?.date;
  const monthSecondDate = calendar?.days[1]?.date;
  const results: AvailabilitySuggestion[] = [];

  for (const emp of employees) {
    if (!emp.isActive) continue;
    const cell = cellByEmp.get(emp.id);
    const status = cell?.status ?? CellStatus.OFF;

    const hasLeave = leaves.some(
      (l) => l.employeeId === emp.id && l.blocksAllDuty && isDateInRange(date, l.startDate, l.endDate)
    );
    const hasNightBlock = leaves.some(
      (l) => l.employeeId === emp.id && l.blocksNightDuty && isDateInRange(date, l.startDate, l.endDate)
    );
    const canWorkNight = emp.dutyEligible && emp.nightDutyEligible && !hasLeave && !hasNightBlock;

    let availability: 'AVAILABLE' | 'NOT_AVAILABLE' = 'NOT_AVAILABLE';
    let priorityRank = 99;
    let reason = '';
    let requiresDoubleDutyWarning = false;

    if (!emp.dutyEligible) {
      reason = 'ডিউটির জন্য তালিকাভুক্ত নন';
    } else if (hasLeave || status === CellStatus.LEAVE || status === CellStatus.TRAINING) {
      reason = status === CellStatus.TRAINING ? 'প্রশিক্ষণে আছেন' : 'ছুটিতে আছেন';
    } else if (status === CellStatus.NO) {
      reason = 'রাতের ডিউটির পর বাধ্যতামূলক নাইট অফ (N/o)';
    } else if (status === CellStatus.RESERVED_DO) {
      reason = 'নিজস্ব জমানো ছুটিতে (R-D/o) আছেন';
    } else if (
      status === CellStatus.DO &&
      isMandatoryPostNightDo({
        employeeId: emp.id,
        date,
        assignments,
        previousMonthCarryOvers,
        monthFirstDate,
        monthSecondDate,
      })
    ) {
      reason = 'রাতের ডিউটির পর বাধ্যতামূলক বিশ্রাম (D/o)';
    } else if (shiftNeeded === ShiftCode.NIGHT && !canWorkNight) {
      reason = 'রাতের ডিউটির জন্য যোগ্য নন';
    } else if (status === CellStatus.OFF) {
      availability = 'AVAILABLE';
      priorityRank = 1;
      reason = 'ফ্রি দিন (বদলি ডিউটির জন্য সবচেয়ে উপযোগী)';
    } else if (status === CellStatus.DO) {
      availability = 'AVAILABLE';
      priorityRank = 2;
      reason = 'সাধারণ মাসিক ছুটি (D/o) — প্রয়োজনে বদলি হতে পারেন';
    } else if (isWorkingShift(status)) {
      availability = 'NOT_AVAILABLE';
      priorityRank = 50;
      const shiftBn =
        status === CellStatus.MORNING
          ? 'সকাল (স)'
          : status === CellStatus.EVENING
            ? 'বিকেল (বি)'
            : 'রাত (রা)';
      reason = `এই দিনে আগে থেকেই ${shiftBn} ডিউটি আছে`;
      requiresDoubleDutyWarning = true;
    } else {
      availability = 'AVAILABLE';
      priorityRank = 3;
      reason = 'খালি আছেন';
    }

    results.push({
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      employeeName: emp.name,
      department: SINGLE_DEPARTMENT,
      currentStatus: status,
      availability,
      priorityRank,
      reason,
      canWorkNight,
      requiresDoubleDutyWarning,
    });
  }

  return results.sort(
    (a, b) => a.priorityRank - b.priorityRank || a.employeeName.localeCompare(b.employeeName)
  );
}

export interface ExchangeExecutionInput {
  calendar: MonthCalendar;
  employees: Employee[];
  leaves: LeaveTrainingRecord[];
  assignments: RosterAssignment[];
  config: OrganizationConfig;
  selectedNightStaffing: number;
  nightTargets?: NightAllocationTarget[];
  previousMonthCarryOvers?: PreviousMonthCarryOver[];
  date: string;
  shift: ShiftCode;
  originalEmployeeId: number;
  replacementEmployeeId: number;
  originalNewStatus?: CellStatus;
  allowDoubleDutyConfirm?: boolean;
  supervisorOverride?: boolean;
}

export interface ExchangeExecutionResult {
  valid: boolean;
  requiresDoubleDutyConfirmation: boolean;
  warnings: ConflictItem[];
  errors: ConflictItem[];
  updatedAssignments: RosterAssignment[];
}

/**
 * Validates and applies a Duty Exchange / Replacement.
 * Automatically syncs post-night N/o -> D/o when replacing a Night shift!
 * When `supervisorOverride` is true (after server-side Supervisor password verification),
 * applies the change while returning all rule warnings/errors for Audit Log transparency.
 */
export function validateAndApplyReplacement(
  input: ExchangeExecutionInput
): ExchangeExecutionResult {
  const {
    calendar,
    employees,
    leaves,
    assignments,
    config,
    selectedNightStaffing,
    nightTargets = [],
    previousMonthCarryOvers = [],
    date,
    shift,
    originalEmployeeId,
    replacementEmployeeId,
    originalNewStatus = CellStatus.OFF,
    allowDoubleDutyConfirm = false,
    supervisorOverride = false,
  } = input;

  const errors: ConflictItem[] = [];
  const warnings: ConflictItem[] = [];

  if (originalEmployeeId === replacementEmployeeId) {
    errors.push({
      id: 'exchange-same-emp',
      code: 'EXCHANGE_SAME_EMPLOYEE',
      severity: ConflictSeverity.ERROR,
      date,
      message: 'আগের নার্স এবং বদলি নার্স একই ব্যক্তি হতে পারবেন না।',
      ruleReference: 'Section 13',
    });
    return {
      valid: false,
      requiresDoubleDutyConfirmation: false,
      warnings,
      errors,
      updatedAssignments: assignments,
    };
  }

  const empById = new Map(employees.map((e) => [e.id, e]));
  const replEmp = empById.get(replacementEmployeeId);
  if (!replEmp || !replEmp.isActive || !replEmp.dutyEligible) {
    errors.push({
      id: 'exchange-ineligible',
      code: 'REPLACEMENT_INELIGIBLE',
      severity: ConflictSeverity.ERROR,
      date,
      employeeId: replacementEmployeeId,
      message: 'বদলি নার্স নিষ্ক্রিয় বা ডিউটির জন্য যোগ্য নন।',
      ruleReference: 'Section 13',
    });
  }
  if (shift === ShiftCode.NIGHT && replEmp && !replEmp.nightDutyEligible) {
    errors.push({
      id: 'exchange-night-ineligible',
      code: 'REPLACEMENT_NIGHT_INELIGIBLE',
      severity: ConflictSeverity.ERROR,
      date,
      employeeId: replacementEmployeeId,
      message: `${replEmp.name} রাতের ডিউটির (রা) জন্য যোগ্য নন।`,
      ruleReference: 'Section 13 / Section 7.5',
    });
  }

  const replLeave = leaves.find(
    (l) =>
      l.employeeId === replacementEmployeeId &&
      isDateInRange(date, l.startDate, l.endDate) &&
      (l.blocksAllDuty || (shift === ShiftCode.NIGHT && l.blocksNightDuty))
  );
  if (replLeave) {
    errors.push({
      id: 'exchange-leave-conflict',
      code: 'REPLACEMENT_ON_LEAVE',
      severity: ConflictSeverity.ERROR,
      date,
      employeeId: replacementEmployeeId,
      message: `${replEmp?.name ?? replacementEmployeeId} ${date} তারিখে ছুটি/প্রশিক্ষণে আছেন।`,
      ruleReference: 'Section 13 / Section 6',
    });
  }

  const keyOf = (d: string, id: number) => `${d}|${id}`;
  const grid = new Map<string, RosterAssignment>();
  for (const a of assignments) {
    grid.set(keyOf(a.date, a.employeeId), { ...a });
  }

  const origCell = grid.get(keyOf(date, originalEmployeeId));
  const replCell = grid.get(keyOf(date, replacementEmployeeId));
  const shiftAsCellStatus = shift as unknown as CellStatus;

  if (!origCell || origCell.status !== shiftAsCellStatus) {
    errors.push({
      id: 'exchange-orig-mismatch',
      code: 'ORIGINAL_SHIFT_MISMATCH',
      severity: ConflictSeverity.ERROR,
      date,
      employeeId: originalEmployeeId,
      message: `${date} তারিখে মূল নার্সের এই শিফটে ডিউটি নেই।`,
      ruleReference: 'Section 13',
    });
    // Cannot execute if original cell doesn't even hold this shift
    return {
      valid: false,
      requiresDoubleDutyConfirmation: false,
      warnings,
      errors,
      updatedAssignments: assignments,
    };
  }

  if (replCell && replCell.status === CellStatus.NO) {
    errors.push({
      id: 'exchange-breaks-no',
      code: 'REPLACEMENT_BREAKS_NO',
      severity: ConflictSeverity.ERROR,
      date,
      employeeId: replacementEmployeeId,
      message: `${replEmp?.name ?? replacementEmployeeId} ${date} তারিখে বাধ্যতামূলক নাইট অফে (N/o) আছেন।`,
      ruleReference: 'Section 13',
    });
  }

  if (
    replCell &&
    replCell.status === CellStatus.DO &&
    isMandatoryPostNightDo({
      employeeId: replacementEmployeeId,
      date,
      assignments,
      previousMonthCarryOvers,
      monthFirstDate: calendar.days[0]?.date,
      monthSecondDate: calendar.days[1]?.date,
    })
  ) {
    errors.push({
      id: 'exchange-breaks-post-night-do',
      code: 'REPLACEMENT_BREAKS_POST_NIGHT_DO',
      severity: ConflictSeverity.ERROR,
      date,
      employeeId: replacementEmployeeId,
      message: `${replEmp?.name ?? replacementEmployeeId} ${date} তারিখে রাতের ডিউটির পর বাধ্যতামূলক D/o ছুটিতে আছেন।`,
      ruleReference: 'Section 13',
    });
  }

  let requiresDoubleDutyConfirmation = false;
  if (replCell && isWorkingShift(replCell.status)) {
    requiresDoubleDutyConfirmation = true;
    warnings.push({
      id: 'exchange-double-duty',
      code: 'DOUBLE_DUTY_CONFIRMATION_REQUIRED',
      severity: ConflictSeverity.WARNING,
      date,
      employeeId: replacementEmployeeId,
      message: `${replEmp?.name ?? replacementEmployeeId}-এর ${date} তারিখে আগে থেকেই আরেকটি ডিউটি আছে। এটি ডাবল ডিউটি হবে।`,
      ruleReference: 'Section 13',
    });
    if (!allowDoubleDutyConfirm && !supervisorOverride) {
      return {
        valid: false,
        requiresDoubleDutyConfirmation: true,
        warnings,
        errors,
        updatedAssignments: assignments,
      };
    }
  }

  if (errors.length > 0 && !supervisorOverride) {
    return {
      valid: false,
      requiresDoubleDutyConfirmation,
      warnings,
      errors,
      updatedAssignments: assignments,
    };
  }

  // Apply primary shift replacement
  origCell.status = originalNewStatus;
  grid.set(keyOf(date, originalEmployeeId), origCell);

  if (replCell && isWorkingShift(replCell.status)) {
    replCell.secondaryShift = shift;
    grid.set(keyOf(date, replacementEmployeeId), replCell);
  } else {
    grid.set(keyOf(date, replacementEmployeeId), {
      date,
      employeeId: replacementEmployeeId,
      status: shiftAsCellStatus,
      isLocked: replCell?.isLocked ?? false,
      note: 'বদলি ডিউটি হিসেবে নির্ধারিত',
    });
  }

  // Bug Fix: Auto-sync post-night N/o -> D/o when replacing a Night shift!
  const dayIdx = calendar.days.findIndex((d) => d.date === date);
  if (shift === ShiftCode.NIGHT && dayIdx >= 0) {
    const next1Date = dayIdx + 1 < calendar.daysInMonth ? calendar.days[dayIdx + 1].date : null;
    const next2Date = dayIdx + 2 < calendar.daysInMonth ? calendar.days[dayIdx + 2].date : null;
    const prev1Date = dayIdx > 0 ? calendar.days[dayIdx - 1].date : null;

    // 1. Outgoing nurse: if they no longer end a Night block on `date`, clear orphaned N/o -> D/o on date+1 / date+2
    const origPrev = prev1Date ? grid.get(keyOf(prev1Date, originalEmployeeId)) : undefined;
    const origNext1 = next1Date ? grid.get(keyOf(next1Date, originalEmployeeId)) : undefined;
    const origNext2 = next2Date ? grid.get(keyOf(next2Date, originalEmployeeId)) : undefined;

    if (origNext1?.status === CellStatus.NO && !origNext1.isLocked) {
      if (origPrev?.status === CellStatus.NIGHT) {
        // Outgoing nurse's block now ends on date - 1 -> today (date) becomes N/o, date+1 becomes D/o
        origCell.status = CellStatus.NO;
        grid.set(keyOf(date, originalEmployeeId), origCell);
        origNext1.status = CellStatus.DO;
        grid.set(keyOf(next1Date!, originalEmployeeId), origNext1);
        if (origNext2?.status === CellStatus.DO && !origNext2.isLocked) {
          origNext2.status = CellStatus.OFF;
          grid.set(keyOf(next2Date!, originalEmployeeId), origNext2);
        }
      } else {
        origNext1.status = CellStatus.OFF;
        grid.set(keyOf(next1Date!, originalEmployeeId), origNext1);
        if (origNext2?.status === CellStatus.DO && !origNext2.isLocked) {
          origNext2.status = CellStatus.OFF;
          grid.set(keyOf(next2Date!, originalEmployeeId), origNext2);
        }
      }
    }

    // 2. Incoming replacement nurse: if next1 is NOT also Night, auto-assign N/o on next1 and D/o on next2
    //    when those cells are OFF/DO/UNASSIGNED (never silently overwrite another working shift)
    const replNext1 = next1Date ? grid.get(keyOf(next1Date, replacementEmployeeId)) : undefined;
    const replNext2 = next2Date ? grid.get(keyOf(next2Date, replacementEmployeeId)) : undefined;

    if (next1Date && replNext1?.status !== CellStatus.NIGHT) {
      if (
        !replNext1 ||
        replNext1.status === CellStatus.OFF ||
        replNext1.status === CellStatus.DO ||
        replNext1.status === CellStatus.UNASSIGNED
      ) {
        grid.set(keyOf(next1Date, replacementEmployeeId), {
          date: next1Date,
          employeeId: replacementEmployeeId,
          status: CellStatus.NO,
          isLocked: false,
          note: 'বদলি রাতের ডিউটির পর স্বয়ংক্রিয় N/o',
        });
      }
      if (
        next2Date &&
        (!replNext2 ||
          replNext2.status === CellStatus.OFF ||
          replNext2.status === CellStatus.UNASSIGNED)
      ) {
        grid.set(keyOf(next2Date, replacementEmployeeId), {
          date: next2Date,
          employeeId: replacementEmployeeId,
          status: CellStatus.DO,
          isLocked: false,
          note: 'বদলি রাতের ডিউটির পর স্বয়ংক্রিয় D/o',
        });
      }
    }
  }

  const updatedAssignments = Array.from(grid.values()).sort(
    (a, b) => a.date.localeCompare(b.date) || a.employeeId - b.employeeId
  );

  // Post-replacement full validation
  const postConflicts = validateRoster({
    calendar,
    employees,
    leaves,
    assignments: updatedAssignments,
    config,
    selectedNightStaffing,
    nightTargets,
    previousMonthCarryOvers,
  });

  const postErrors = postConflicts.filter(
    (c) =>
      c.severity === ConflictSeverity.ERROR &&
      (c.employeeId === replacementEmployeeId || c.employeeId === originalEmployeeId || c.date === date)
  );
  const postWarnings = postConflicts.filter(
    (c) =>
      c.severity === ConflictSeverity.WARNING &&
      (c.employeeId === replacementEmployeeId || c.employeeId === originalEmployeeId || c.date === date)
  );

  const allErrors = [...errors, ...postErrors];
  const allWarnings = [...warnings, ...postWarnings];
  const valid = supervisorOverride ? true : allErrors.length === 0;

  return {
    valid,
    requiresDoubleDutyConfirmation,
    warnings: allWarnings,
    errors: allErrors,
    updatedAssignments: valid ? updatedAssignments : assignments,
  };
}

/**
 * Compares Master Roster (immutable original) vs Running Roster (current operational).
 */
export function compareMasterVsRunning(params: {
  masterAssignments: RosterAssignment[];
  runningAssignments: RosterAssignment[];
  employees: Employee[];
  changeLogByCell?: Map<
    string,
    { reason: string; changedBy: string; timestamp: string; sameDayEmergency?: boolean }
  >;
  fallbackActor?: string;
  fallbackTimestamp?: string;
}): RosterComparisonRow[] {
  const {
    masterAssignments,
    runningAssignments,
    employees,
    changeLogByCell = new Map(),
    fallbackActor = 'নার্সিং সুপারভাইজার',
    fallbackTimestamp = new Date().toISOString(),
  } = params;

  const empById = new Map(employees.map((e) => [e.id, e]));
  const keyOf = (d: string, id: number) => `${d}|${id}`;

  const masterMap = new Map<string, RosterAssignment>();
  for (const a of masterAssignments) masterMap.set(keyOf(a.date, a.employeeId), a);

  const runningMap = new Map<string, RosterAssignment>();
  for (const a of runningAssignments) runningMap.set(keyOf(a.date, a.employeeId), a);

  const allKeys = new Set([...masterMap.keys(), ...runningMap.keys()]);
  const rows: RosterComparisonRow[] = [];

  for (const k of allKeys) {
    const m = masterMap.get(k);
    const r = runningMap.get(k);
    const origStatus = m?.status ?? CellStatus.UNASSIGNED;
    const updStatus = r?.status ?? CellStatus.UNASSIGNED;
    const origSec = m?.secondaryShift ?? null;
    const updSec = r?.secondaryShift ?? null;

    if (origStatus !== updStatus || origSec !== updSec) {
      const [date, empIdStr] = k.split('|');
      const empId = Number(empIdStr);
      const emp = empById.get(empId);
      const meta = changeLogByCell.get(k);

      rows.push({
        employeeId: empId,
        employeeCode: emp?.employeeCode ?? `NUR-${empId}`,
        employeeName: emp?.name ?? `নার্স #${empId}`,
        date,
        originalStatus: origStatus,
        updatedStatus: updStatus,
        originalSecondaryShift: origSec,
        updatedSecondaryShift: updSec,
        changeReason: meta?.reason ?? 'রানিং রোস্টারে পরিবর্তন',
        changedBy: meta?.changedBy ?? fallbackActor,
        timestamp: meta?.timestamp ?? fallbackTimestamp,
        sameDayEmergency: meta?.sameDayEmergency ?? false,
      });
    }
  }

  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName));
}
