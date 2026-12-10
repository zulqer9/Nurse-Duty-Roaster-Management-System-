/**
 * Central Roster Validation & Conflict Detection Engine
 * Enforces:
 *  - Daily Staffing Requirements (Morning 'স', Evening 'বি', Night 'রা')
 *  - Employee Eligibility (Active, Duty Eligible, Night Duty Eligible)
 *  - Leave & Training Conflicts + Long Leave Night Exclusion
 *  - Duplicate Duty / Unconfirmed Double Duty
 *  - Mandatory Night Duty -> N/o -> D/o Sequence (including Cross-Month Day 1 & Day 2 carry-over!)
 *  - Consecutive Night Block Check (warns if split blocks exist)
 *  - Locked Assignment integrity
 */

import { isDateInRange, toBanglaDigits } from './calendar';
import {
  CellStatus,
  ConflictItem,
  ConflictSeverity,
  Employee,
  LeaveTrainingRecord,
  LeaveType,
  MonthCalendar,
  NightAllocationTarget,
  OrganizationConfig,
  PreviousMonthCarryOver,
  RosterAssignment,
} from './types';

export interface ValidateRosterInput {
  calendar: MonthCalendar;
  employees: Employee[];
  leaves: LeaveTrainingRecord[];
  assignments: RosterAssignment[];
  config: OrganizationConfig;
  selectedNightStaffing: number;
  nightTargets?: NightAllocationTarget[];
  lockedReferenceAssignments?: RosterAssignment[];
  previousMonthCarryOvers?: PreviousMonthCarryOver[];
}

const VALID_CELL_STATUSES = new Set<string>(Object.values(CellStatus));

export function isWorkingShift(status: CellStatus): boolean {
  return (
    status === CellStatus.MORNING ||
    status === CellStatus.EVENING ||
    status === CellStatus.NIGHT
  );
}

export function validateRoster(input: ValidateRosterInput): ConflictItem[] {
  const {
    calendar,
    employees,
    leaves,
    assignments,
    config,
    selectedNightStaffing,
    nightTargets = [],
    lockedReferenceAssignments = [],
    previousMonthCarryOvers = [],
  } = input;

  const conflicts: ConflictItem[] = [];
  const validDates = new Set(calendar.days.map((d) => d.date));
  const empById = new Map(employees.map((e) => [e.id, e]));
  const activeEmployees = employees.filter((e) => e.isActive);
  const carryOverMap = new Map(previousMonthCarryOvers.map((c) => [c.employeeId, c]));

  const grid = new Map<string, RosterAssignment>();
  const keyOf = (date: string, empId: number) => `${date}|${empId}`;

  for (const a of assignments) {
    const key = keyOf(a.date, a.employeeId);
    if (!validDates.has(a.date)) {
      conflicts.push({
        id: `invalid-date-${a.employeeId}-${a.date}`,
        code: 'INVALID_DATE',
        severity: ConflictSeverity.ERROR,
        date: a.date,
        employeeId: a.employeeId,
        employeeName: empById.get(a.employeeId)?.name,
        message: `${a.date} তারিখটি এই মাসের (${calendar.monthKey}) বাইরে।`,
        ruleReference: 'Section 10.2',
      });
      continue;
    }

    if (!VALID_CELL_STATUSES.has(a.status)) {
      conflicts.push({
        id: `invalid-shift-${a.employeeId}-${a.date}`,
        code: 'INVALID_SHIFT',
        severity: ConflictSeverity.ERROR,
        date: a.date,
        employeeId: a.employeeId,
        employeeName: empById.get(a.employeeId)?.name,
        message: `${a.date} তারিখে অবৈধ শিফট "${a.status}" দেওয়া হয়েছে।`,
        ruleReference: 'Section 10.2',
      });
      continue;
    }

    if (grid.has(key)) {
      conflicts.push({
        id: `dup-${a.employeeId}-${a.date}`,
        code: 'DUPLICATE_ASSIGNMENT',
        severity: ConflictSeverity.ERROR,
        date: a.date,
        employeeId: a.employeeId,
        employeeName: empById.get(a.employeeId)?.name,
        message: `${empById.get(a.employeeId)?.name ?? a.employeeId}-এর জন্য ${a.date} তারিখে একাধিক ডিউটি রয়েছে।`,
        ruleReference: 'Section 10.2',
      });
    }

    grid.set(key, a);
  }

  // 1. Locked Assignments preservation
  for (const refLock of lockedReferenceAssignments) {
    if (!refLock.isLocked) continue;
    const current = grid.get(keyOf(refLock.date, refLock.employeeId));
    if (!current || current.status !== refLock.status) {
      conflicts.push({
        id: `lock-violated-${refLock.employeeId}-${refLock.date}`,
        code: 'LOCKED_ASSIGNMENT_VIOLATED',
        severity: ConflictSeverity.ERROR,
        date: refLock.date,
        employeeId: refLock.employeeId,
        employeeName: empById.get(refLock.employeeId)?.name,
        message: `${empById.get(refLock.employeeId)?.name ?? refLock.employeeId}-এর ${refLock.date} তারিখের লক করা ডিউটি পরিবর্তন করা হয়েছে।`,
        ruleReference: 'Section 10.2 / Section 11',
      });
    }
  }

  // 2. Per-Employee Rules
  const nightCountByEmp = new Map<number, number>();

  for (const emp of activeEmployees) {
    let nightCount = 0;
    let nightBlocksCount = 0;

    // Cross-month N/o -> D/o carry-over verification on Day 1 & Day 2
    const co = carryOverMap.get(emp.id);
    if (co?.day1Status && calendar.days.length >= 1) {
      const d1 = calendar.days[0].date;
      const cell1 = grid.get(keyOf(d1, emp.id));
      if (
        cell1 &&
        cell1.status !== co.day1Status &&
        cell1.status !== CellStatus.LEAVE &&
        cell1.status !== CellStatus.TRAINING
      ) {
        conflicts.push({
          id: `cross-month-day1-${emp.id}-${d1}`,
          code:
            co.day1Status === CellStatus.NO ? 'MANDATORY_NO_VIOLATED' : 'MANDATORY_DO_VIOLATED',
          severity: ConflictSeverity.ERROR,
          date: d1,
          employeeId: emp.id,
          employeeName: emp.name,
          message: `গত মাসের শেষ রাতের ডিউটির পর ${emp.name}-এর ${d1} তারিখে বাধ্যতামূলক ${co.day1Status} থাকার কথা, কিন্তু ${cell1.status} দেওয়া হয়েছে।`,
          ruleReference: 'Cross-Month Night -> N/o -> D/o',
        });
      }
    }
    if (co?.day2Status && calendar.days.length >= 2) {
      const d2 = calendar.days[1].date;
      const cell2 = grid.get(keyOf(d2, emp.id));
      if (
        cell2 &&
        cell2.status !== co.day2Status &&
        cell2.status !== CellStatus.LEAVE &&
        cell2.status !== CellStatus.TRAINING
      ) {
        conflicts.push({
          id: `cross-month-day2-${emp.id}-${d2}`,
          code: 'MANDATORY_DO_VIOLATED',
          severity: ConflictSeverity.ERROR,
          date: d2,
          employeeId: emp.id,
          employeeName: emp.name,
          message: `গত মাসের শেষ রাতের ডিউটির পর ${emp.name}-এর ${d2} তারিখে বাধ্যতামূলক D/o থাকার কথা, কিন্তু ${cell2.status} দেওয়া হয়েছে।`,
          ruleReference: 'Cross-Month Night -> N/o -> D/o',
        });
      }
    }

    for (let i = 0; i < calendar.daysInMonth; i++) {
      const date = calendar.days[i].date;
      const cell = grid.get(keyOf(date, emp.id));

      if (!cell || cell.status === CellStatus.UNASSIGNED) {
        conflicts.push({
          id: `missing-${emp.id}-${date}`,
          code: 'MISSING_ASSIGNMENT',
          severity: ConflictSeverity.WARNING,
          date,
          employeeId: emp.id,
          employeeName: emp.name,
          message: `${emp.name}-এর ${date} তারিখে কোনো ডিউটি বা ছুটি দেওয়া হয়নি।`,
          ruleReference: 'Section 10.2',
        });
        continue;
      }

      if (isWorkingShift(cell.status) && !emp.dutyEligible) {
        conflicts.push({
          id: `ineligible-duty-${emp.id}-${date}`,
          code: 'EMPLOYEE_DUTY_INELIGIBLE',
          severity: ConflictSeverity.ERROR,
          date,
          employeeId: emp.id,
          employeeName: emp.name,
          message: `${emp.name} ডিউটির জন্য যোগ্য নন, তবুও ${date} তারিখে ডিউটি দেওয়া হয়েছে।`,
          ruleReference: 'Section 3.2',
        });
      }

      if (cell.status === CellStatus.NIGHT) {
        nightCount += 1;
        const prev = i > 0 ? grid.get(keyOf(calendar.days[i - 1].date, emp.id)) : undefined;
        if (!prev || prev.status !== CellStatus.NIGHT) {
          nightBlocksCount += 1;
        }
        if (!emp.nightDutyEligible) {
          conflicts.push({
            id: `ineligible-night-${emp.id}-${date}`,
            code: 'EMPLOYEE_NIGHT_INELIGIBLE',
            severity: ConflictSeverity.ERROR,
            date,
            employeeId: emp.id,
            employeeName: emp.name,
            message: `${emp.name} রাতের ডিউটির (রা) জন্য যোগ্য নন (${date})।`,
            ruleReference: 'Section 3.2 / Section 7.5',
          });
        }
      }

      // Leave & Training Conflicts
      const overlappingLeaves = leaves.filter(
        (l) => l.employeeId === emp.id && isDateInRange(date, l.startDate, l.endDate)
      );
      for (const l of overlappingLeaves) {
        if (l.blocksAllDuty && isWorkingShift(cell.status)) {
          conflicts.push({
            id: `leave-conflict-${emp.id}-${date}-${l.id}`,
            code: 'LEAVE_TRAINING_CONFLICT',
            severity: ConflictSeverity.ERROR,
            date,
            employeeId: emp.id,
            employeeName: emp.name,
            message: `${emp.name} ${l.startDate} থেকে ${l.endDate} পর্যন্ত ছুটি/প্রশিক্ষণে আছেন, ${date} তারিখে ডিউটি দেওয়া যাবে না।`,
            ruleReference: 'Section 6',
          });
        } else if (l.blocksNightDuty && cell.status === CellStatus.NIGHT) {
          conflicts.push({
            id: `night-leave-conflict-${emp.id}-${date}-${l.id}`,
            code: 'LEAVE_NIGHT_CONFLICT',
            severity: ConflictSeverity.ERROR,
            date,
            employeeId: emp.id,
            employeeName: emp.name,
            message: `${emp.name}-এর ${date} তারিখে রাতের ডিউটিতে নিষেধাজ্ঞা আছে।`,
            ruleReference: 'Section 6',
          });
        }
      }

      // Long Leave exclusion from entire month's Night Duty
      const hasLongLeave = leaves.some(
        (l) =>
          l.employeeId === emp.id &&
          l.type === LeaveType.LONG_LEAVE &&
          l.startDate <= calendar.days[calendar.daysInMonth - 1].date &&
          l.endDate >= calendar.days[0].date
      );
      if (hasLongLeave && cell.status === CellStatus.NIGHT) {
        conflicts.push({
          id: `long-leave-night-${emp.id}-${date}`,
          code: 'LONG_LEAVE_NIGHT_VIOLATION',
          severity: ConflictSeverity.ERROR,
          date,
          employeeId: emp.id,
          employeeName: emp.name,
          message: `${emp.name}-এর এই মাসে দীর্ঘ ছুটি থাকায় রাতের ডিউটি দেওয়া যাবে না (${date})।`,
          ruleReference: 'Section 6.3',
        });
      }

      // Double Duty Check
      if (cell.secondaryShift) {
        if (cell.status === CellStatus.NO || cell.status === CellStatus.DO) {
          conflicts.push({
            id: `double-duty-rest-${emp.id}-${date}`,
            code: 'DOUBLE_DUTY_BREAKS_REST',
            severity: ConflictSeverity.ERROR,
            date,
            employeeId: emp.id,
            employeeName: emp.name,
            message: `${emp.name}-এর ${date} তারিখের বাধ্যতামূলক ${cell.status} ছুটিতে ডাবল ডিউটি দেওয়া যাবে না।`,
            ruleReference: 'Section 13',
          });
        } else if (!config.allowAdminConfirmedDoubleDuty) {
          conflicts.push({
            id: `double-duty-disabled-${emp.id}-${date}`,
            code: 'DOUBLE_DUTY_WARNING',
            severity: ConflictSeverity.WARNING,
            date,
            employeeId: emp.id,
            employeeName: emp.name,
            message: `${emp.name}-এর ${date} তারিখে ডাবল ডিউটি দেওয়া হয়েছে—নার্সিং সুপারভাইজারের অনুমোদন প্রয়োজন।`,
            ruleReference: 'Section 13',
          });
        }
      }

      // Mandatory Night Duty -> N/o -> D/o Sequence inside current month
      if (cell.status === CellStatus.NIGHT) {
        const next1 =
          i + 1 < calendar.daysInMonth
            ? grid.get(keyOf(calendar.days[i + 1].date, emp.id))
            : undefined;
        const isEndOfBlock = !next1 || next1.status !== CellStatus.NIGHT;

        if (isEndOfBlock) {
          if (i + 1 < calendar.daysInMonth) {
            const noCell = grid.get(keyOf(calendar.days[i + 1].date, emp.id));
            if (
              noCell &&
              noCell.status !== CellStatus.NO &&
              noCell.status !== CellStatus.LEAVE &&
              noCell.status !== CellStatus.TRAINING
            ) {
              conflicts.push({
                id: `no-sequence-${emp.id}-${calendar.days[i + 1].date}`,
                code: 'MANDATORY_NO_VIOLATED',
                severity: ConflictSeverity.ERROR,
                date: calendar.days[i + 1].date,
                employeeId: emp.id,
                employeeName: emp.name,
                message: `রাতের ডিউটির পরের দিন (${calendar.days[i + 1].date}) ${emp.name}-এর বাধ্যতামূলক N/o ভঙ্গ হয়েছে।`,
                ruleReference: 'Section 8.3',
              });
            }
          }

          if (i + 2 < calendar.daysInMonth) {
            const doCell = grid.get(keyOf(calendar.days[i + 2].date, emp.id));
            if (
              doCell &&
              doCell.status !== CellStatus.DO &&
              doCell.status !== CellStatus.LEAVE &&
              doCell.status !== CellStatus.TRAINING
            ) {
              conflicts.push({
                id: `do-sequence-${emp.id}-${calendar.days[i + 2].date}`,
                code: 'MANDATORY_DO_VIOLATED',
                severity: ConflictSeverity.ERROR,
                date: calendar.days[i + 2].date,
                employeeId: emp.id,
                employeeName: emp.name,
                message: `রাতের ডিউটির ২য় দিন (${calendar.days[i + 2].date}) ${emp.name}-এর বাধ্যতামূলক D/o ভঙ্গ হয়েছে।`,
                ruleReference: 'Section 8.3',
              });
            }
          }
        }
      }
    }

    if (nightBlocksCount > 1) {
      conflicts.push({
        id: `split-night-block-${emp.id}`,
        code: 'SPLIT_NIGHT_BLOCK',
        severity: ConflictSeverity.WARNING,
        employeeId: emp.id,
        employeeName: emp.name,
        message: `${emp.name}-এর রাতের ডিউটি ভেঙে ${toBanglaDigits(nightBlocksCount)} ভাগে দেওয়া হয়েছে (টানা একসাথে থাকা উচিত)।`,
        ruleReference: 'Consecutive Night Rule',
      });
    }

    nightCountByEmp.set(emp.id, nightCount);
  }

  // 3. Inactive employee assigned duty check
  for (const a of assignments) {
    const emp = empById.get(a.employeeId);
    if (emp && !emp.isActive && isWorkingShift(a.status)) {
      conflicts.push({
        id: `inactive-duty-${emp.id}-${a.date}`,
        code: 'INACTIVE_EMPLOYEE_ASSIGNED',
        severity: ConflictSeverity.ERROR,
        date: a.date,
        employeeId: emp.id,
        employeeName: emp.name,
        message: `নিষ্ক্রিয় নার্স ${emp.name}-কে ${a.date} তারিখে ডিউটি দেওয়া যাবে না।`,
        ruleReference: 'Section 3.2',
      });
    }
  }

  // 4. Daily Staffing Coverage Verification
  for (const day of calendar.days) {
    let mCount = 0;
    let eCount = 0;
    let nCount = 0;

    for (const emp of activeEmployees) {
      const cell = grid.get(keyOf(day.date, emp.id));
      if (!cell) continue;
      if (cell.status === CellStatus.MORNING || cell.secondaryShift === 'MORNING') mCount += 1;
      if (cell.status === CellStatus.EVENING || cell.secondaryShift === 'EVENING') eCount += 1;
      if (cell.status === CellStatus.NIGHT || cell.secondaryShift === 'NIGHT') nCount += 1;
    }

    if (mCount < config.morningStaffing) {
      conflicts.push({
        id: `staff-m-${day.date}`,
        code: 'STAFFING_MORNING_SHORTAGE',
        severity: ConflictSeverity.ERROR,
        date: day.date,
        message: `${day.date} তারিখে সকাল (স) শিফটে নার্স কম আছে: ${toBanglaDigits(mCount)}/${toBanglaDigits(config.morningStaffing)} জন।`,
        ruleReference: 'Section 5.2',
      });
    }
    if (eCount < config.eveningStaffing) {
      conflicts.push({
        id: `staff-e-${day.date}`,
        code: 'STAFFING_EVENING_SHORTAGE',
        severity: ConflictSeverity.ERROR,
        date: day.date,
        message: `${day.date} তারিখে বিকেল (বি) শিফটে নার্স কম আছে: ${toBanglaDigits(eCount)}/${toBanglaDigits(config.eveningStaffing)} জন।`,
        ruleReference: 'Section 5.2',
      });
    }
    if (nCount < selectedNightStaffing) {
      conflicts.push({
        id: `staff-n-${day.date}`,
        code: 'STAFFING_NIGHT_SHORTAGE',
        severity: ConflictSeverity.ERROR,
        date: day.date,
        message: `${day.date} তারিখে রাত (রা) শিফটে নার্স কম আছে: ${toBanglaDigits(nCount)}/${toBanglaDigits(selectedNightStaffing)} জন।`,
        ruleReference: 'Section 5.2',
      });
    }
  }

  // 5. Mandatory Next-Month Night Adjustment verification
  for (const target of nightTargets) {
    const actual = nightCountByEmp.get(target.employeeId) ?? 0;
    if (target.mandatoryAdjustment < 0 && actual > target.targetNightCount) {
      conflicts.push({
        id: `night-adj-broken-${target.employeeId}`,
        code: 'MANDATORY_NEXT_MONTH_ADJUSTMENT_VIOLATED',
        severity: ConflictSeverity.ERROR,
        employeeId: target.employeeId,
        employeeName: target.employeeName,
        message: `${target.employeeName} গত মাসে অতিরিক্ত রাতের ডিউটি করেছেন, তাই এই মাসে ${toBanglaDigits(target.targetNightCount)} রাতের বেশি দেওয়া যাবে না (বর্তমানে ${toBanglaDigits(actual)} রাত)।`,
        ruleReference: 'Section 7.4',
      });
    }
  }

  return conflicts;
}
