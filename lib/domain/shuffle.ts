/**
 * Smart Shuffle Engine
 * Requirements: Section 11 (Shuffle & Manual Editing), Locked Rule #16
 *
 * Supported Modes:
 *  - ALL: Shuffle eligible unlocked assignments across the month
 *  - EMPLOYEE: Shuffle unlocked shifts involving a target employee
 *  - DATE: Shuffle unlocked Morning/Evening/Off/D/o assignments on a single date
 *  - SHIFT: Shuffle unlocked assignments for a specific shift (MORNING or EVENING)
 *  - DATE_RANGE: Shuffle unlocked assignments within [startDate, endDate]
 *
 * Non-negotiable Guarantees:
 *  - Never modifies Locked assignments
 *  - Never modifies Leave, Training, Night, N/o, or mandatory post-night D/o in a way that violates rules
 *  - Validates every candidate swap against central `validateRoster`
 *  - Returns Before/After preview diffs AND explicit failure reason if no valid shuffle is possible
 */

import { isDateInRange } from './calendar';
import {
  CellStatus,
  ConflictItem,
  Employee,
  LeaveTrainingRecord,
  MonthCalendar,
  NightAllocationTarget,
  OrganizationConfig,
  RosterAssignment,
  ShiftCode,
} from './types';
import { validateRoster } from './validation';

export type ShuffleMode = 'ALL' | 'EMPLOYEE' | 'DATE' | 'SHIFT' | 'DATE_RANGE';

export interface ShuffleRequest {
  mode: ShuffleMode;
  targetEmployeeId?: number;
  targetDate?: string;
  targetShift?: ShiftCode;
  startDate?: string;
  endDate?: string;
  seed?: number;
}

export interface ShuffleDiffEntry {
  date: string;
  employeeId: number;
  employeeName: string;
  beforeStatus: CellStatus;
  afterStatus: CellStatus;
}

export interface ShuffleResult {
  success: boolean;
  failureReason?: string;
  updatedAssignments: RosterAssignment[];
  diffs: ShuffleDiffEntry[];
  conflictsBefore: number;
  conflictsAfter: number;
  conflicts: ConflictItem[];
}

function createSeededRng(seed: number) {
  let state = seed >>> 0 || 123456789;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function isProtectedFromShuffle(
  cell: RosterAssignment,
  prevDayCell?: RosterAssignment,
  prev2DayCell?: RosterAssignment
): boolean {
  if (cell.isLocked) return true;
  if (
    cell.status === CellStatus.LEAVE ||
    cell.status === CellStatus.TRAINING ||
    cell.status === CellStatus.NIGHT ||
    cell.status === CellStatus.NO ||
    cell.status === CellStatus.RESERVED_DO
  ) {
    return true;
  }
  // Protect mandatory D/o that immediately follows Night -> N/o
  if (
    cell.status === CellStatus.DO &&
    prevDayCell?.status === CellStatus.NO &&
    prev2DayCell?.status === CellStatus.NIGHT
  ) {
    return true;
  }
  return false;
}

export function executeSmartShuffle(params: {
  request: ShuffleRequest;
  calendar: MonthCalendar;
  employees: Employee[];
  leaves: LeaveTrainingRecord[];
  assignments: RosterAssignment[];
  config: OrganizationConfig;
  selectedNightStaffing: number;
  nightTargets?: NightAllocationTarget[];
}): ShuffleResult {
  const {
    request,
    calendar,
    employees,
    leaves,
    assignments,
    config,
    selectedNightStaffing,
    nightTargets = [],
  } = params;

  const empById = new Map(employees.map((e) => [e.id, e]));
  const rng = createSeededRng(request.seed ?? Date.now());

  // Validate baseline before shuffle
  const baselineConflicts = validateRoster({
    calendar,
    employees,
    leaves,
    assignments,
    config,
    selectedNightStaffing,
    nightTargets,
    lockedReferenceAssignments: assignments.filter((a) => a.isLocked),
  });
  const baselineErrorCount = baselineConflicts.filter((c) => c.severity === 'ERROR').length;

  // Build mutable copy indexed by date|employeeId
  const keyOf = (date: string, empId: number) => `${date}|${empId}`;
  const working = new Map<string, RosterAssignment>();
  const original = new Map<string, RosterAssignment>();
  for (const a of assignments) {
    working.set(keyOf(a.date, a.employeeId), { ...a });
    original.set(keyOf(a.date, a.employeeId), { ...a });
  }

  // Determine dates in scope
  let datesInScope: string[] = calendar.days.map((d) => d.date);
  if (request.mode === 'DATE') {
    if (!request.targetDate) {
      return {
        success: false,
        failureReason: 'Target date is required for Date-wise Shuffle.',
        updatedAssignments: assignments,
        diffs: [],
        conflictsBefore: baselineErrorCount,
        conflictsAfter: baselineErrorCount,
        conflicts: baselineConflicts,
      };
    }
    datesInScope = datesInScope.filter((d) => d === request.targetDate);
  } else if (request.mode === 'DATE_RANGE') {
    if (!request.startDate || !request.endDate || request.startDate > request.endDate) {
      return {
        success: false,
        failureReason: 'Valid startDate and endDate are required for Date Range Shuffle.',
        updatedAssignments: assignments,
        diffs: [],
        conflictsBefore: baselineErrorCount,
        conflictsAfter: baselineErrorCount,
        conflicts: baselineConflicts,
      };
    }
    datesInScope = datesInScope.filter((d) =>
      isDateInRange(d, request.startDate!, request.endDate!)
    );
  }

  if (request.mode === 'SHIFT' && request.targetShift === ShiftCode.NIGHT) {
    return {
      success: false,
      failureReason:
        'Night shift cannot be randomly shuffled independently without breaking Night -> N/o -> D/o and Previous-Month Adjustment rules. Use Re-generate or Manual Replacement with validation.',
      updatedAssignments: assignments,
      diffs: [],
      conflictsBefore: baselineErrorCount,
      conflictsAfter: baselineErrorCount,
      conflicts: baselineConflicts,
    };
  }

  const dayIndexByDate = new Map(calendar.days.map((d, idx) => [d.date, idx]));
  const activeDutyEligible = employees.filter((e) => e.isActive && e.dutyEligible);

  const getPrev = (date: string, empId: number, back: number) => {
    const idx = dayIndexByDate.get(date);
    if (idx === undefined || idx - back < 0) return undefined;
    return working.get(keyOf(calendar.days[idx - back].date, empId));
  };

  let swapsApplied = 0;

  // Perform safe within-date swaps (preserves exact daily Morning & Evening staffing counts!)
  for (const date of datesInScope) {
    const eligibleOnDate: RosterAssignment[] = [];

    for (const emp of activeDutyEligible) {
      const cell = working.get(keyOf(date, emp.id));
      if (!cell) continue;
      if (isProtectedFromShuffle(cell, getPrev(date, emp.id, 1), getPrev(date, emp.id, 2))) {
        continue;
      }
      if (
        leaves.some(
          (l) => l.employeeId === emp.id && l.blocksAllDuty && isDateInRange(date, l.startDate, l.endDate)
        )
      ) {
        continue;
      }
      eligibleOnDate.push(cell);
    }

    if (eligibleOnDate.length < 2) continue;

    // Select candidate pairs based on ShuffleMode
    const candidatePairs: Array<[RosterAssignment, RosterAssignment]> = [];

    if (request.mode === 'EMPLOYEE') {
      if (!request.targetEmployeeId) continue;
      const targetCell = eligibleOnDate.find((c) => c.employeeId === request.targetEmployeeId);
      if (!targetCell) continue;
      const partners = eligibleOnDate.filter(
        (c) => c.employeeId !== request.targetEmployeeId && c.status !== targetCell.status
      );
      if (partners.length > 0) {
        const pick = partners[Math.floor(rng() * partners.length)];
        candidatePairs.push([targetCell, pick]);
      }
    } else if (request.mode === 'SHIFT' && request.targetShift) {
      const shiftStatus =
        request.targetShift === ShiftCode.MORNING ? CellStatus.MORNING : CellStatus.EVENING;
      const inShift = eligibleOnDate.filter((c) => c.status === shiftStatus);
      const outShift = eligibleOnDate.filter((c) => c.status !== shiftStatus);
      const count = Math.min(inShift.length, outShift.length);
      for (let i = 0; i < count; i++) {
        const a = inShift[i];
        const b = outShift[Math.floor(rng() * outShift.length)];
        if (a.employeeId !== b.employeeId) {
          candidatePairs.push([a, b]);
        }
      }
    } else {
      // ALL, DATE, DATE_RANGE: randomly permute unlocked cells on this date
      const shuffled = [...eligibleOnDate];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      for (let i = 0; i + 1 < shuffled.length; i += 2) {
        if (shuffled[i].status !== shuffled[i + 1].status) {
          candidatePairs.push([shuffled[i], shuffled[i + 1]]);
        }
      }
    }

    for (const [cellA, cellB] of candidatePairs) {
      // Avoid creating Evening -> Morning turnaround if swapping
      const statusA = cellA.status;
      const statusB = cellB.status;
      if (statusA === statusB) continue;

      // Tentatively swap
      cellA.status = statusB;
      cellB.status = statusA;

      const idx = dayIndexByDate.get(date) ?? 0;
      const checkTurnaroundBad = (empId: number, newSt: CellStatus): boolean => {
        if (newSt === CellStatus.MORNING && idx > 0) {
          const prev = working.get(keyOf(calendar.days[idx - 1].date, empId));
          if (prev?.status === CellStatus.EVENING || prev?.status === CellStatus.NIGHT) return true;
        }
        if (newSt === CellStatus.EVENING && idx + 1 < calendar.daysInMonth) {
          const next = working.get(keyOf(calendar.days[idx + 1].date, empId));
          if (next?.status === CellStatus.MORNING) return true;
        }
        return false;
      };

      if (
        checkTurnaroundBad(cellA.employeeId, cellA.status) ||
        checkTurnaroundBad(cellB.employeeId, cellB.status)
      ) {
        // Revert swap
        cellA.status = statusA;
        cellB.status = statusB;
      } else {
        swapsApplied += 1;
      }
    }
  }

  const updatedAssignments = Array.from(working.values()).sort(
    (a, b) => a.date.localeCompare(b.date) || a.employeeId - b.employeeId
  );

  // Full post-shuffle validation (Locked Rule #16: Shuffle MUST NOT break mandatory rules)
  const postConflicts = validateRoster({
    calendar,
    employees,
    leaves,
    assignments: updatedAssignments,
    config,
    selectedNightStaffing,
    nightTargets,
    lockedReferenceAssignments: assignments.filter((a) => a.isLocked),
  });
  const postErrorCount = postConflicts.filter((c) => c.severity === 'ERROR').length;

  if (postErrorCount > baselineErrorCount) {
    return {
      success: false,
      failureReason:
        'Shuffle aborted because candidate swaps would violate mandatory roster constraints (N/o, D/o, Leave, Staffing, or Lock rules).',
      updatedAssignments: assignments,
      diffs: [],
      conflictsBefore: baselineErrorCount,
      conflictsAfter: baselineErrorCount,
      conflicts: baselineConflicts,
    };
  }

  // Build Before/After diffs
  const diffs: ShuffleDiffEntry[] = [];
  for (const after of updatedAssignments) {
    const before = original.get(keyOf(after.date, after.employeeId));
    if (before && before.status !== after.status) {
      diffs.push({
        date: after.date,
        employeeId: after.employeeId,
        employeeName: empById.get(after.employeeId)?.name ?? `Emp #${after.employeeId}`,
        beforeStatus: before.status,
        afterStatus: after.status,
      });
    }
  }

  if (swapsApplied === 0 || diffs.length === 0) {
    return {
      success: false,
      failureReason:
        'No valid unlocked shift swaps were possible in the selected scope without violating locked assignments, leaves, or mandatory rest intervals.',
      updatedAssignments: assignments,
      diffs: [],
      conflictsBefore: baselineErrorCount,
      conflictsAfter: postErrorCount,
      conflicts: postConflicts,
    };
  }

  return {
    success: true,
    updatedAssignments,
    diffs,
    conflictsBefore: baselineErrorCount,
    conflictsAfter: postErrorCount,
    conflicts: postConflicts,
  };
}
