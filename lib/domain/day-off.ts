/**
 * D/o, N/o & Monthly Balance Ledger Business Logic Module
 * Updated with:
 *  - Plain Duty Balance metrics (`nightDutyBalance`, `monthlyDoOwed`, `personalReservedDoBalance`)
 *  - Cross-Month N/o -> D/o enforcement support
 *  - Authorized Same-Date Friday + Govt Holiday = 1 D/o entitlement
 *  - Strictly separate Personal Reserved D/o ledger
 */

import {
  CellStatus,
  Employee,
  EmployeeMonthlyLedger,
  MonthCalendar,
  NightAllocationTarget,
  OrganizationConfig,
  PreviousMonthCarryOver,
  RosterAssignment,
  SINGLE_DEPARTMENT,
} from './types';

/**
 * Ensures mandatory N/o -> D/o cells exist immediately after every Night Duty block
 * (including cross-month carry-over on Days 1 & 2) without overwriting Leave/Training cells.
 */
export function enforcePostNightNoDoSequence(
  calendar: MonthCalendar,
  assignments: RosterAssignment[],
  previousMonthCarryOvers: PreviousMonthCarryOver[] = []
): RosterAssignment[] {
  const map = new Map<string, RosterAssignment>();
  const keyOf = (date: string, empId: number) => `${date}|${empId}`;
  const empIds = new Set<number>();

  for (const a of assignments) {
    map.set(keyOf(a.date, a.employeeId), { ...a });
    empIds.add(a.employeeId);
  }

  // Enforce cross-month carry-over N/o -> D/o on Days 1 & 2
  for (const co of previousMonthCarryOvers) {
    empIds.add(co.employeeId);
    if (co.day1Status && calendar.days.length >= 1) {
      const d1 = calendar.days[0].date;
      const ex1 = map.get(keyOf(d1, co.employeeId));
      if (
        !ex1 ||
        (ex1.status !== CellStatus.LEAVE &&
          ex1.status !== CellStatus.TRAINING &&
          !ex1.isLocked)
      ) {
        map.set(keyOf(d1, co.employeeId), {
          date: d1,
          employeeId: co.employeeId,
          status: co.day1Status,
          isLocked: ex1?.isLocked ?? true,
          note: ex1?.note ?? 'গত মাসের রাতের ডিউটির পর বাধ্যতামূলক ছুটি',
        });
      }
    }
    if (co.day2Status && calendar.days.length >= 2) {
      const d2 = calendar.days[1].date;
      const ex2 = map.get(keyOf(d2, co.employeeId));
      if (
        !ex2 ||
        (ex2.status !== CellStatus.LEAVE &&
          ex2.status !== CellStatus.TRAINING &&
          !ex2.isLocked)
      ) {
        map.set(keyOf(d2, co.employeeId), {
          date: d2,
          employeeId: co.employeeId,
          status: co.day2Status,
          isLocked: ex2?.isLocked ?? true,
          note: ex2?.note ?? 'গত মাসের রাতের ডিউটির পর বাধ্যতামূলক D/o',
        });
      }
    }
  }

  for (const empId of empIds) {
    for (let i = 0; i < calendar.daysInMonth; i++) {
      const cur = map.get(keyOf(calendar.days[i].date, empId));
      const next =
        i + 1 < calendar.daysInMonth
          ? map.get(keyOf(calendar.days[i + 1].date, empId))
          : undefined;

      // End of a consecutive night block
      if (cur?.status === CellStatus.NIGHT && next?.status !== CellStatus.NIGHT) {
        if (i + 1 < calendar.daysInMonth) {
          const noDate = calendar.days[i + 1].date;
          const existingNo = map.get(keyOf(noDate, empId));
          if (
            !existingNo ||
            (existingNo.status !== CellStatus.LEAVE &&
              existingNo.status !== CellStatus.TRAINING &&
              !existingNo.isLocked)
          ) {
            map.set(keyOf(noDate, empId), {
              date: noDate,
              employeeId: empId,
              status: CellStatus.NO,
              isLocked: existingNo?.isLocked ?? false,
            });
          }
        }
        if (i + 2 < calendar.daysInMonth) {
          const doDate = calendar.days[i + 2].date;
          const existingDo = map.get(keyOf(doDate, empId));
          if (
            !existingDo ||
            (existingDo.status !== CellStatus.LEAVE &&
              existingDo.status !== CellStatus.TRAINING &&
              !existingDo.isLocked)
          ) {
            map.set(keyOf(doDate, empId), {
              date: doDate,
              employeeId: empId,
              status: CellStatus.DO,
              isLocked: existingDo?.isLocked ?? false,
            });
          }
        }
      }
    }
  }

  return Array.from(map.values());
}

/**
 * Computes the complete Employee Monthly Balance Ledger including clear Duty Balance metrics:
 *  - Night Duty Balance: nightDutyCount - standardNightCount (positive = extra nights, negative = fewer)
 *  - Monthly D/o Owed: monthlyDoEntitlement - actualMonthlyDo (positive = D/o owed, negative = extra D/o taken)
 *  - Personal Reserved D/o: strictly separate balance
 */
export function calculateMonthlyLedgers(params: {
  calendar: MonthCalendar;
  employees: Employee[];
  assignments: RosterAssignment[];
  nightTargets?: NightAllocationTarget[];
  config: OrganizationConfig;
  previousCarryForwardByEmployee?: Map<number, number>;
}): EmployeeMonthlyLedger[] {
  const {
    calendar,
    employees,
    assignments,
    nightTargets = [],
    config,
    previousCarryForwardByEmployee = new Map<number, number>(),
  } = params;

  const targetMap = new Map(nightTargets.map((t) => [t.employeeId, t]));
  const byEmp = new Map<number, RosterAssignment[]>();

  for (const a of assignments) {
    const list = byEmp.get(a.employeeId) ?? [];
    list.push(a);
    byEmp.set(a.employeeId, list);
  }

  // Standard night count baseline for the month (minimum target among night-eligible staff)
  const nightTargetCounts = nightTargets.map((t) => t.targetNightCount).filter((n) => n > 0);
  const standardNightBaseline =
    nightTargetCounts.length > 0 ? Math.min(...nightTargetCounts) : 0;

  return employees
    .filter((e) => e.isActive || byEmp.has(e.id))
    .map((emp) => {
      const empCells = byEmp.get(emp.id) ?? [];
      let nightDutyCount = 0;
      let morningDutyCount = 0;
      let eveningDutyCount = 0;
      let actualMonthlyDo = 0;
      let noCount = 0;
      let offCount = 0;
      let leaveDays = 0;
      let trainingDays = 0;
      let personalReservedDoUsedInMonth = 0;

      for (const cell of empCells) {
        switch (cell.status) {
          case CellStatus.NIGHT:
            nightDutyCount += 1;
            break;
          case CellStatus.MORNING:
            morningDutyCount += 1;
            break;
          case CellStatus.EVENING:
            eveningDutyCount += 1;
            break;
          case CellStatus.DO:
            actualMonthlyDo += 1;
            break;
          case CellStatus.NO:
            noCount += 1;
            break;
          case CellStatus.OFF:
            offCount += 1;
            break;
          case CellStatus.LEAVE:
            leaveDays += 1;
            break;
          case CellStatus.TRAINING:
            trainingDays += 1;
            break;
          case CellStatus.RESERVED_DO:
            personalReservedDoUsedInMonth += 1;
            break;
          default:
            break;
        }
        if (cell.secondaryShift === 'MORNING') morningDutyCount += 1;
        if (cell.secondaryShift === 'EVENING') eveningDutyCount += 1;
        if (cell.secondaryShift === 'NIGHT') nightDutyCount += 1;
      }

      const monthlyDoEntitlement = calendar.totalMonthlyDoEntitlement;
      const prevCarry = previousCarryForwardByEmployee.get(emp.id) ?? emp.initialMonthlyDoBalance ?? 0;
      const monthlyDoDifference = actualMonthlyDo - monthlyDoEntitlement;
      const monthlyDoOwed = monthlyDoEntitlement - actualMonthlyDo;

      const carryForwardMonthlyDo =
        config.monthlyDoCarryForwardMode === 'CARRY_FORWARD_ENABLED'
          ? prevCarry + monthlyDoOwed
          : prevCarry;

      const targetInfo = targetMap.get(emp.id);
      const nightDutyTarget = targetInfo?.targetNightCount ?? nightDutyCount;
      // Night Duty Balance vs standard baseline (if eligible & assigned)
      const nightDutyBalance =
        emp.nightDutyEligible && standardNightBaseline > 0
          ? nightDutyCount - standardNightBaseline
          : 0;

      const generalDutyCount = morningDutyCount + eveningDutyCount;
      const totalDutyCount = generalDutyCount + nightDutyCount;

      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.name,
        department: SINGLE_DEPARTMENT,
        monthKey: calendar.monthKey,
        monthlyDoEntitlement,
        actualMonthlyDo,
        monthlyDoDifference,
        monthlyDoOwed,
        carryForwardMonthlyDo,
        personalReservedDoBalance: emp.personalReservedDoBalance,
        personalReservedDoUsedInMonth,
        nightDutyCount,
        nightDutyTarget,
        nightDutyBalance,
        previousMonthNightAdjustment: targetInfo?.mandatoryAdjustment ?? 0,
        morningDutyCount,
        eveningDutyCount,
        generalDutyCount,
        totalDutyCount,
        noCount,
        offCount,
        leaveDays,
        trainingDays,
      };
    });
}
