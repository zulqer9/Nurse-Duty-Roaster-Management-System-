/**
 * Night Duty Allocation Engine (Consecutive Single-Block Edition)
 *
 * Enforced Rules:
 *  - Formula: N = (D * S) / E
 *  - Strict Consecutive Single Block: Every eligible nurse works their entire monthly Night Duty
 *    as ONE unbroken consecutive block inside the month (e.g., 4 or 5 straight nights, no gaps/splits).
 *  - Cross-Month N/o -> D/o Carry-Over: Respects mandatory N/o (Day 1) and D/o (Day 2) carried
 *    forward from previous month's month-end Night block.
 *  - Mandatory Next-Month Adjustment: Nurses who worked extra nights last month receive the shorter
 *    block (-1 night) this month.
 *  - Long Leave Exclusion: Excluded from E for the month.
 *  - Short Leave Forward-Shifting: Nurses whose short leave collides with early slots shift to
 *    non-overlapping later slots and shift history is recorded.
 *  - Interactive Night Staffing (S) Option Preview for the Nursing Supervisor.
 */

import { dateRangeOverlapsMonth, isDateInRange, toBanglaDigits } from './calendar';
import {
  CellStatus,
  ConflictItem,
  ConflictSeverity,
  DynamicStaffingCandidateEval,
  Employee,
  LeaveTrainingRecord,
  LeaveType,
  MonthCalendar,
  NightAllocationResult,
  NightAllocationTarget,
  NightSequenceShiftEvent,
  PreviousMonthCarryOver,
  RosterAssignment,
} from './types';

export interface PreviousMonthNightRecord {
  employeeId: number;
  nightDutyCount: number;
  standardNightCount: number;
}

export interface NightAllocationInput {
  calendar: MonthCalendar;
  employees: Employee[];
  leaves: LeaveTrainingRecord[];
  previousMonthNightRecords: PreviousMonthNightRecord[];
  previousMonthCarryOvers?: PreviousMonthCarryOver[];
  overrideNightStaffing?: number;
  candidateStaffingValues: number[];
  nightBlockLength: number;
  lockedAssignments?: RosterAssignment[];
}

export const DYNAMIC_S_ASSUMPTION_NOTE =
  'প্রতি রাতে কতজন নার্স থাকবেন (S) তা মাসিক দিন সংখ্যা (D) ও যোগ্য নার্স সংখ্যা (E) অনুযায়ী হিসাব করা হয়। প্রত্যেকে টানা একটানা রাতের ডিউটি (কোনো বিরতি ছাড়া) পান এবং আগের মাসে বেশি রাত করলে পরের মাসে কম রাত পান।';

export function hasLongLeaveInMonth(
  employeeId: number,
  monthKey: string,
  leaves: LeaveTrainingRecord[],
  calendar: MonthCalendar
): boolean {
  const empLeaves = leaves.filter(
    (l) => l.employeeId === employeeId && dateRangeOverlapsMonth(l.startDate, l.endDate, monthKey)
  );
  for (const l of empLeaves) {
    if (l.type === LeaveType.LONG_LEAVE) return true;
    if (l.blocksNightDuty || l.blocksAllDuty) {
      const monthStart = calendar.days[0].date;
      const monthEnd = calendar.days[calendar.days.length - 1].date;
      if (l.startDate <= monthStart && l.endDate >= monthEnd) {
        return true;
      }
    }
  }
  return false;
}

export function getShortLeaveDatesInMonth(
  employeeId: number,
  calendar: MonthCalendar,
  leaves: LeaveTrainingRecord[]
): string[] {
  const dates: string[] = [];
  const empLeaves = leaves.filter(
    (l) =>
      l.employeeId === employeeId &&
      l.type !== LeaveType.LONG_LEAVE &&
      (l.blocksNightDuty || l.blocksAllDuty)
  );
  for (const day of calendar.days) {
    if (empLeaves.some((l) => isDateInRange(day.date, l.startDate, l.endDate))) {
      dates.push(day.date);
    }
  }
  return dates;
}

export function isEmployeeBlockedOnDateForNight(
  employeeId: number,
  date: string,
  leaves: LeaveTrainingRecord[]
): boolean {
  return leaves.some(
    (l) =>
      l.employeeId === employeeId &&
      (l.blocksAllDuty || l.blocksNightDuty) &&
      isDateInRange(date, l.startDate, l.endDate)
  );
}

/**
 * Extracts cross-month N/o -> D/o carry-over requirements from the final 2 days
 * of the previous month's roster.
 */
export function extractPreviousMonthCarryOvers(
  prevMonthDays: string[],
  prevAssignments: RosterAssignment[]
): PreviousMonthCarryOver[] {
  if (prevMonthDays.length === 0) return [];
  const lastDay = prevMonthDays[prevMonthDays.length - 1];
  const secondLastDay = prevMonthDays.length >= 2 ? prevMonthDays[prevMonthDays.length - 2] : null;

  const byEmp = new Map<number, { last?: CellStatus; secondLast?: CellStatus }>();
  for (const a of prevAssignments) {
    if (a.date === lastDay) {
      const entry = byEmp.get(a.employeeId) ?? {};
      entry.last = a.status;
      byEmp.set(a.employeeId, entry);
    } else if (secondLastDay && a.date === secondLastDay) {
      const entry = byEmp.get(a.employeeId) ?? {};
      entry.secondLast = a.status;
      byEmp.set(a.employeeId, entry);
    }
  }

  const carryOvers: PreviousMonthCarryOver[] = [];
  for (const [employeeId, rec] of byEmp.entries()) {
    if (rec.last === CellStatus.NIGHT) {
      // Ended previous month on Night -> Day 1 = N/o, Day 2 = D/o
      carryOvers.push({
        employeeId,
        day1Status: CellStatus.NO,
        day2Status: CellStatus.DO,
      });
    } else if (rec.last === CellStatus.NO && rec.secondLast === CellStatus.NIGHT) {
      // Ended previous month on N/o after Night -> Day 1 = D/o
      carryOvers.push({
        employeeId,
        day1Status: CellStatus.DO,
      });
    }
  }

  return carryOvers;
}

interface LaneBlockSlot {
  slotId: number;
  laneIndex: number;
  startDayIdx: number;
  length: number;
}

/**
 * Computes exact consecutive block slots covering `daysInMonth` across `selectedS` parallel lanes
 * for `eligibleCount` nurses so every single day has `selectedS` nurses and every nurse works
 * ONE unbroken consecutive block inside the month.
 *
 * Strategy:
 *  1. First attempts exact `{base, base+1}` partition across all `selectedS` lanes via bounded DP.
 *  2. If mathematically impossible for exact `{base, base+1}` (e.g., D=31, S=3, E=20), distributes
 *     nurses evenly across lanes (`floor(E/S)` / `ceil(E/S)`) and splits each lane's `D` days into
 *     balanced consecutive blocks (`floor(D/m)` / `ceil(D/m)`), keeping every nurse in 1 unbroken block.
 */
function buildConsecutiveLaneSlots(
  daysInMonth: number,
  selectedS: number,
  eligibleCount: number
): LaneBlockSlot[] {
  if (eligibleCount <= 0 || selectedS <= 0) return [];

  const totalSlots = daysInMonth * selectedS;
  const base = Math.floor(totalSlots / eligibleCount);
  const remainder = totalSlots % eligibleCount;

  // Attempt exact {base, base + 1} lane partitioning when base >= 1
  if (base >= 1) {
    const exactLanes = tryExactTwoValueLanePartition(
      daysInMonth,
      selectedS,
      eligibleCount,
      base,
      remainder
    );
    if (exactLanes) {
      return materializeLaneSlots(exactLanes);
    }
  }

  // Fallback: evenly distribute E nurses across S lanes, each lane sums exactly to D
  const lanes: number[][] = [];
  const basePerLane = Math.floor(eligibleCount / selectedS);
  const extraNurses = eligibleCount % selectedS;

  for (let lane = 0; lane < selectedS; lane++) {
    const nursesInLane = Math.max(1, basePerLane + (lane < extraNurses ? 1 : 0));
    const blockBase = Math.floor(daysInMonth / nursesInLane);
    const blockRem = daysInMonth % nursesInLane;
    const laneBlocks: number[] = [];
    for (let i = 0; i < nursesInLane; i++) {
      // Interleave longer & shorter blocks for smooth staggered transitions
      const len = i < blockRem ? blockBase + 1 : blockBase;
      if (len > 0) laneBlocks.push(len);
    }
    lanes.push(laneBlocks);
  }

  return materializeLaneSlots(lanes);
}

/**
 * Checks whether `rem` copies of `(base + 1)` and `(E - rem)` copies of `base`
 * can be partitioned into `S` lanes each summing to `D`.
 */
function tryExactTwoValueLanePartition(
  D: number,
  S: number,
  E: number,
  base: number,
  rem: number
): number[][] | null {
  // Find all (a, b) nonnegative pairs such that a*(base+1) + b*base = D
  const validLaneConfigs: Array<{ a: number; b: number }> = [];
  const maxA = Math.floor(D / (base + 1));
  for (let a = 0; a <= maxA; a++) {
    const left = D - a * (base + 1);
    if (left >= 0 && left % base === 0) {
      const b = left / base;
      if (a + b >= 1) {
        validLaneConfigs.push({ a, b });
      }
    }
  }
  if (validLaneConfigs.length === 0) return null;

  const targetA = rem;
  const targetB = E - rem;

  // Small backtracking search (S <= 10 typically)
  const chosen: Array<{ a: number; b: number }> = [];
  const memo = new Set<string>();

  const dfs = (laneIdx: number, remA: number, remB: number): boolean => {
    if (laneIdx === S) {
      return remA === 0 && remB === 0;
    }
    const key = `${laneIdx}|${remA}|${remB}`;
    if (memo.has(key)) return false;

    for (const cfg of validLaneConfigs) {
      if (cfg.a <= remA && cfg.b <= remB) {
        chosen.push(cfg);
        if (dfs(laneIdx + 1, remA - cfg.a, remB - cfg.b)) {
          return true;
        }
        chosen.pop();
      }
    }
    memo.add(key);
    return false;
  };

  if (!dfs(0, targetA, targetB)) return null;

  return chosen.map((cfg, laneIdx) => {
    const blocks: number[] = [];
    // Alternate lengths across lanes so changeover dates don't all hit the exact same day
    if (laneIdx % 2 === 0) {
      for (let i = 0; i < cfg.a; i++) blocks.push(base + 1);
      for (let i = 0; i < cfg.b; i++) blocks.push(base);
    } else {
      for (let i = 0; i < cfg.b; i++) blocks.push(base);
      for (let i = 0; i < cfg.a; i++) blocks.push(base + 1);
    }
    return blocks;
  });
}

function materializeLaneSlots(lanes: number[][]): LaneBlockSlot[] {
  const slots: LaneBlockSlot[] = [];
  let slotId = 0;
  for (let laneIdx = 0; laneIdx < lanes.length; laneIdx++) {
    let cursor = 0;
    for (const len of lanes[laneIdx]) {
      slots.push({
        slotId: slotId++,
        laneIndex: laneIdx,
        startDayIdx: cursor,
        length: len,
      });
      cursor += len;
    }
  }
  return slots;
}

/**
 * Evaluates candidate Dynamic Night Staffing S values using approved formula N = (D * S) / E
 * and formats clear plain-Bengali option descriptions for the Nursing Supervisor.
 */
export function evaluateDynamicNightStaffing(
  daysInMonth: number,
  eligibleCount: number,
  candidates: number[],
  _nightBlockLength = 4
): { selectedS: number; evaluations: DynamicStaffingCandidateEval[] } {
  const cleanCandidates = Array.from(
    new Set(candidates.filter((c) => Number.isInteger(c) && c >= 1))
  ).sort((a, b) => a - b);

  if (cleanCandidates.length === 0) {
    cleanCandidates.push(2, 3, 4);
  }

  const evaluations: DynamicStaffingCandidateEval[] = cleanCandidates.map((s) => {
    const totalSlots = daysInMonth * s;
    if (eligibleCount <= 0) {
      return {
        s,
        totalSlots,
        averagePerEmployee: 0,
        floorCount: 0,
        ceilCount: 0,
        remainder: 0,
        spread: 0,
        fairnessScore: 0,
        feasible: false,
        recommended: false,
        reason: 'কোনো রাতের ডিউটির যোগ্য নার্স পাওয়া যায়নি।',
        summaryBn: `প্রতি রাতে ${toBanglaDigits(s)} জন — সম্ভব নয়`,
        detailBn: 'যোগ্য নার্স নেই।',
      };
    }

    const avg = totalSlots / eligibleCount;
    const floorCount = Math.floor(avg);
    const remainder = totalSlots % eligibleCount;
    const ceilCount = remainder === 0 ? floorCount : floorCount + 1;

    // Preview exact consecutive block distribution for this S
    const previewSlots = buildConsecutiveLaneSlots(daysInMonth, s, eligibleCount);
    const countsByLen = new Map<number, number>();
    for (const sl of previewSlots) {
      countsByLen.set(sl.length, (countsByLen.get(sl.length) ?? 0) + 1);
    }
    const lengths = Array.from(countsByLen.keys()).sort((a, b) => a - b);
    const minBlock = lengths[0] ?? floorCount;
    const maxBlock = lengths[lengths.length - 1] ?? ceilCount;
    const actualSpread = maxBlock - minBlock;

    // Need enough nurses so each night has S staff AND every nurse works a sustainable single block
    const feasible =
      eligibleCount >= s * 2 &&
      previewSlots.length === eligibleCount &&
      minBlock >= 1 &&
      maxBlock <= Math.ceil(daysInMonth / 2);

    const fractionalPart = avg - floorCount;
    const exactSplitBonus = actualSpread === 0 ? 1.0 : actualSpread === 1 ? 0.85 : 0.65;
    const balanceProximity =
      remainder === 0
        ? 1.0
        : 1.0 - Math.min(fractionalPart, 1 - fractionalPart) * 0.35;
    const workloadComfort =
      avg >= 3.0 && avg <= 6.5
        ? 1.0
        : avg < 3.0
          ? Math.max(0.25, avg / 3.0)
          : Math.max(0.15, 6.5 / avg);

    const fairnessScore = feasible
      ? Number(((exactSplitBonus * 45 + balanceProximity * 25 + workloadComfort * 30)).toFixed(2))
      : 0;

    let summaryBn = '';
    let detailBn = '';
    let reason = '';

    if (!feasible) {
      summaryBn = `প্রতি রাতে ${toBanglaDigits(s)} জন → নার্স সংখ্যা কম`;
      detailBn = `মোট ${toBanglaDigits(eligibleCount)} জন যোগ্য নার্স দিয়ে প্রতি রাতে ${toBanglaDigits(s)} জন দেওয়া সম্ভব নয়।`;
      reason = detailBn;
    } else if (lengths.length === 1) {
      summaryBn = `প্রতি রাতে ${toBanglaDigits(s)} জন → প্রত্যেকে টানা ${toBanglaDigits(minBlock)} রাত`;
      detailBn = `সমান বণ্টন: ${toBanglaDigits(eligibleCount)} জন নার্সের সবাই টানা ${toBanglaDigits(minBlock)} দিন করে রাতের ডিউটি পাবেন (গড় ${toBanglaDigits(avg.toFixed(1))} রাত)।`;
      reason = detailBn;
    } else {
      const breakdownParts = lengths
        .slice()
        .reverse()
        .map((len) => `${toBanglaDigits(countsByLen.get(len) ?? 0)} জন টানা ${toBanglaDigits(len)} রাত`);
      summaryBn = `প্রতি রাতে ${toBanglaDigits(s)} জন → প্রত্যেকে টানা ${toBanglaDigits(minBlock)}–${toBanglaDigits(maxBlock)} রাত`;
      detailBn = `${breakdownParts.join(' ও ')} পাবেন (গড় ${toBanglaDigits(avg.toFixed(1))} রাত)।`;
      reason = detailBn;
    }

    return {
      s,
      totalSlots,
      averagePerEmployee: Number(avg.toFixed(4)),
      floorCount: minBlock,
      ceilCount: maxBlock,
      remainder,
      spread: actualSpread,
      fairnessScore,
      feasible,
      recommended: false,
      reason,
      summaryBn,
      detailBn,
    };
  });

  const feasibleEvals = evaluations.filter((e) => e.feasible);
  const best =
    feasibleEvals.length > 0
      ? feasibleEvals.reduce((acc, cur) => (cur.fairnessScore > acc.fairnessScore ? cur : acc))
      : evaluations[0];

  if (best && best.feasible) {
    best.recommended = true;
  }

  return { selectedS: best.s, evaluations };
}

/**
 * Helper to preview available Night Staffing (S) choices for the Supervisor before generating.
 */
export function previewNightStaffingOptions(params: {
  calendar: MonthCalendar;
  employees: Employee[];
  leaves: LeaveTrainingRecord[];
  candidateStaffingValues?: number[];
}): {
  daysInMonth: number;
  eligibleCount: number;
  excludedLongLeaveCount: number;
  recommendedS: number;
  options: DynamicStaffingCandidateEval[];
} {
  const { calendar, employees, leaves, candidateStaffingValues = [2, 3, 4, 5] } = params;
  let eligibleCount = 0;
  let excludedLongLeaveCount = 0;

  for (const emp of employees) {
    if (!emp.isActive || !emp.dutyEligible || !emp.nightDutyEligible) continue;
    if (hasLongLeaveInMonth(emp.id, calendar.monthKey, leaves, calendar)) {
      excludedLongLeaveCount += 1;
      continue;
    }
    eligibleCount += 1;
  }

  const { selectedS, evaluations } = evaluateDynamicNightStaffing(
    calendar.daysInMonth,
    eligibleCount,
    candidateStaffingValues,
    4
  );

  return {
    daysInMonth: calendar.daysInMonth,
    eligibleCount,
    excludedLongLeaveCount,
    recommendedS: selectedS,
    options: evaluations,
  };
}

/**
 * Computes Integer Night Duty targets per employee, enforcing Mandatory Next-Month Adjustment.
 * Reference is STRICTLY previous month only.
 */
export function computeNightDutyTargets(
  daysInMonth: number,
  selectedS: number,
  orderedEligibleEmployees: Employee[],
  previousMonthNightRecords: PreviousMonthNightRecord[],
  slotLengthsOverride?: number[]
): { targets: NightAllocationTarget[]; conflicts: ConflictItem[] } {
  const conflicts: ConflictItem[] = [];
  const E = orderedEligibleEmployees.length;
  const totalSlots = daysInMonth * selectedS;

  if (E === 0) {
    conflicts.push({
      id: 'night-no-eligible',
      code: 'NIGHT_NO_ELIGIBLE_EMPLOYEES',
      severity: ConflictSeverity.ERROR,
      message: 'এই মাসে রাতের ডিউটির জন্য কোনো যোগ্য নার্স পাওয়া যায়নি।',
      ruleReference: 'Section 7.1',
    });
    return { targets: [], conflicts };
  }

  const prevMap = new Map<number, PreviousMonthNightRecord>();
  for (const r of previousMonthNightRecords) {
    prevMap.set(r.employeeId, r);
  }

  // Exact sorted slot lengths descending (e.g. [5, 5, ..., 4, 4])
  let sortedSlotLengths: number[];
  if (slotLengthsOverride && slotLengthsOverride.length === E) {
    sortedSlotLengths = [...slotLengthsOverride].sort((a, b) => a - b);
  } else {
    const base = Math.floor(totalSlots / E);
    const remainder = totalSlots % E;
    sortedSlotLengths = [];
    for (let i = 0; i < E - remainder; i++) sortedSlotLengths.push(base);
    for (let i = 0; i < remainder; i++) sortedSlotLengths.push(base + 1);
  }

  const rawTargets: NightAllocationTarget[] = orderedEligibleEmployees.map((emp) => {
    const prev = prevMap.get(emp.id);
    const prevCount = prev ? prev.nightDutyCount : 0;
    const prevStd = prev ? prev.standardNightCount : 0;
    const prevExtra = prev ? Math.max(0, prevCount - prevStd) : 0;
    const mandatoryAdjustment = prevExtra > 0 ? -prevExtra : 0;

    return {
      employeeId: emp.id,
      employeeName: emp.name,
      previousMonthNightCount: prevCount,
      previousMonthStandard: prevStd,
      previousMonthExtra: prevExtra,
      mandatoryAdjustment,
      targetNightCount: sortedSlotLengths[0] ?? 0,
      assignedNightCount: 0,
    };
  });

  // Sort employees so those who did EXTRA nights last month (mandatoryAdjustment < 0)
  // get the SHORTEST block lengths first, and those who did FEWER nights get the longer blocks.
  const priorityOrder = [...rawTargets].sort((a, b) => {
    if (a.mandatoryAdjustment !== b.mandatoryAdjustment) {
      return a.mandatoryAdjustment - b.mandatoryAdjustment; // -1 comes before 0
    }
    return b.previousMonthNightCount - a.previousMonthNightCount;
  });

  const minLen = sortedSlotLengths[0] ?? 0;
  const maxLen = sortedSlotLengths[sortedSlotLengths.length - 1] ?? 0;
  const shortSlotsAvailable = sortedSlotLengths.filter((l) => l === minLen).length;
  const adjustedEmployees = priorityOrder.filter((t) => t.mandatoryAdjustment < 0);

  if (adjustedEmployees.length > shortSlotsAvailable && minLen < maxLen) {
    conflicts.push({
      id: 'night-adj-infeasible-rem',
      code: 'NIGHT_ADJUSTMENT_INFEASIBLE',
      severity: ConflictSeverity.WARNING,
      message: `গত মাসে ${toBanglaDigits(adjustedEmployees.length)} জন অতিরিক্ত রাতের ডিউটি করেছেন, কিন্তু এই মাসে কম রাতের স্লট আছে ${toBanglaDigits(shortSlotsAvailable)} টি। ব্যালেন্স ধরে রাখতে সর্বোচ্চ সমন্বয় করা হয়েছে।`,
      ruleReference: 'Section 7.4',
    });
  }

  // Assign ascending slot lengths to priorityOrder (adjusted nurses get shortest lengths first)
  for (let i = 0; i < priorityOrder.length; i++) {
    priorityOrder[i].targetNightCount = sortedSlotLengths[i];
  }

  return { targets: rawTargets, conflicts };
}

/**
 * Main Consecutive Single-Block Night Duty Allocation Runner.
 * Guarantees:
 *  - Each eligible nurse works ONE unbroken consecutive block of length `targetNightCount`.
 *  - Cross-month N/o (day 1) and D/o (day 2) carry-overs are pre-locked and respected.
 *  - Short leave dates are avoided by shifting the nurse to a compatible later block (recorded in shiftHistory).
 *  - Mandatory N/o (day + 1) and D/o (day + 2) follow immediately after the consecutive night block.
 */
export function allocateNightDuties(input: NightAllocationInput): NightAllocationResult {
  const {
    calendar,
    employees,
    leaves,
    previousMonthNightRecords,
    previousMonthCarryOvers = [],
    overrideNightStaffing,
    candidateStaffingValues,
    lockedAssignments = [],
  } = input;

  const conflicts: ConflictItem[] = [];

  // 1. Filter Night-Eligible Employees (Active + DutyEligible + NightDutyEligible - Long Leave)
  const excludedLongLeaveEmployeeIds: number[] = [];
  const eligibleEmployees: Employee[] = [];

  for (const emp of employees) {
    if (!emp.isActive || !emp.dutyEligible || !emp.nightDutyEligible) continue;
    if (hasLongLeaveInMonth(emp.id, calendar.monthKey, leaves, calendar)) {
      excludedLongLeaveEmployeeIds.push(emp.id);
      continue;
    }
    eligibleEmployees.push(emp);
  }

  const orderedOriginal = [...eligibleEmployees].sort(
    (a, b) => a.nightSequenceOrder - b.nightSequenceOrder || a.id - b.id
  );
  const originalSequence = orderedOriginal.map((e) => e.id);

  // 2. Dynamic Night Staffing S evaluation (or Supervisor override)
  const { selectedS: dynamicS, evaluations } = evaluateDynamicNightStaffing(
    calendar.daysInMonth,
    orderedOriginal.length,
    candidateStaffingValues,
    4
  );
  const selectedS =
    overrideNightStaffing && overrideNightStaffing >= 1 ? overrideNightStaffing : dynamicS;

  const totalRequiredSlots = calendar.daysInMonth * selectedS;
  const averageN =
    orderedOriginal.length > 0
      ? Number((totalRequiredSlots / orderedOriginal.length).toFixed(4))
      : 0;

  // Grid map: `${date}|${employeeId}` -> RosterAssignment
  const grid = new Map<string, RosterAssignment>();
  const keyOf = (date: string, empId: number) => `${date}|${empId}`;

  // 3. Pre-seed Cross-Month N/o -> D/o carry-overs (Days 1 & 2)
  const carryOverMap = new Map<number, PreviousMonthCarryOver>();
  for (const co of previousMonthCarryOvers) {
    carryOverMap.set(co.employeeId, co);
    if (co.day1Status && calendar.days.length >= 1) {
      const d1 = calendar.days[0].date;
      if (!isEmployeeBlockedOnDateForNight(co.employeeId, d1, leaves)) {
        grid.set(keyOf(d1, co.employeeId), {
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
      if (!isEmployeeBlockedOnDateForNight(co.employeeId, d2, leaves)) {
        grid.set(keyOf(d2, co.employeeId), {
          date: d2,
          employeeId: co.employeeId,
          status: co.day2Status,
          isLocked: true,
          note: 'গত মাসের শেষ রাতের ডিউটির পর বাধ্যতামূলক D/o',
        });
      }
    }
  }

  // Pre-seed user/leave locked assignments
  for (const lock of lockedAssignments) {
    grid.set(keyOf(lock.date, lock.employeeId), { ...lock });
  }

  if (orderedOriginal.length === 0) {
    conflicts.push({
      id: 'night-no-eligible',
      code: 'NIGHT_NO_ELIGIBLE_EMPLOYEES',
      severity: ConflictSeverity.ERROR,
      message: 'এই মাসে রাতের ডিউটির জন্য কোনো যোগ্য নার্স পাওয়া যায়নি।',
      ruleReference: 'Section 7.1',
    });
    return {
      daysInMonth: calendar.daysInMonth,
      eligibleCount: 0,
      excludedLongLeaveEmployeeIds,
      selectedS,
      averageN: 0,
      totalRequiredSlots,
      candidateEvaluations: evaluations,
      dynamicSAssumptionNote: DYNAMIC_S_ASSUMPTION_NOTE,
      originalSequence: [],
      effectiveSequence: [],
      sequenceShiftHistory: [],
      targets: [],
      assignments: Array.from(grid.values()),
      conflicts,
    };
  }

  // 4. Build exact consecutive lane slots (every slot is 1 unbroken block inside the month)
  const laneSlots = buildConsecutiveLaneSlots(
    calendar.daysInMonth,
    selectedS,
    orderedOriginal.length
  );

  const slotLengths = laneSlots.map((sl) => sl.length);

  // 5. Compute targets matching the exact slot lengths + Mandatory Next-Month Adjustment
  const { targets, conflicts: targetConflicts } = computeNightDutyTargets(
    calendar.daysInMonth,
    selectedS,
    orderedOriginal,
    previousMonthNightRecords,
    laneSlots.length === orderedOriginal.length ? slotLengths : undefined
  );
  conflicts.push(...targetConflicts);

  const targetByEmpId = new Map(targets.map((t) => [t.employeeId, t]));
  const empById = new Map(orderedOriginal.map((e) => [e.id, e]));

  // Check whether an employee can take a specific contiguous slot without violating Leave, CarryOver, or Locks
  const isSlotValidForEmployee = (empId: number, slot: LaneBlockSlot): boolean => {
    const co = carryOverMap.get(empId);
    if (co?.day2Status && slot.startDayIdx <= 1) return false;
    if (co?.day1Status && slot.startDayIdx === 0) return false;

    for (let offset = 0; offset < slot.length; offset++) {
      const idx = slot.startDayIdx + offset;
      if (idx >= calendar.daysInMonth) return false;
      const date = calendar.days[idx].date;
      if (isEmployeeBlockedOnDateForNight(empId, date, leaves)) return false;
      const existing = grid.get(keyOf(date, empId));
      if (
        existing &&
        existing.status !== CellStatus.UNASSIGNED &&
        existing.status !== CellStatus.OFF &&
        existing.status !== CellStatus.NIGHT
      ) {
        return false;
      }
    }

    // Check post-block N/o and D/o don't collide with locked working shifts
    const noIdx = slot.startDayIdx + slot.length;
    const doIdx = slot.startDayIdx + slot.length + 1;
    if (noIdx < calendar.daysInMonth) {
      const ex = grid.get(keyOf(calendar.days[noIdx].date, empId));
      if (
        ex &&
        ex.isLocked &&
        ex.status !== CellStatus.NO &&
        ex.status !== CellStatus.LEAVE &&
        ex.status !== CellStatus.TRAINING
      ) {
        return false;
      }
    }
    if (doIdx < calendar.daysInMonth) {
      const ex = grid.get(keyOf(calendar.days[doIdx].date, empId));
      if (
        ex &&
        ex.isLocked &&
        ex.status !== CellStatus.DO &&
        ex.status !== CellStatus.LEAVE &&
        ex.status !== CellStatus.TRAINING
      ) {
        return false;
      }
    }

    return true;
  };

  // 6. Match nurses to consecutive slots preserving targetNightCount, Sequence Order & Short Leave Forward-Shifting
  // Sort slots chronologically (startDayIdx ASC, laneIndex ASC)
  const chronoSlots = [...laneSlots].sort(
    (a, b) => a.startDayIdx - b.startDayIdx || a.laneIndex - b.laneIndex
  );

  // Use maximum bipartite matching with preference ordering (exact target length first, sequence order preserved)
  const slotToEmp = new Map<number, number>();
  const empToSlot = new Map<number, number>();
  const seqIdxMap = new Map(originalSequence.map((id, i) => [id, i]));

  // First pass: assign each slot preferring exact target length + earliest sequence order + valid dates
  const assignWithAugmentingPaths = (strictTargetMatch: boolean) => {
    const unassignedSlots = chronoSlots.filter((sl) => !slotToEmp.has(sl.slotId));

    const tryMatchSlot = (
      slot: LaneBlockSlot,
      visitedEmps: Set<number>
    ): boolean => {
      // Candidate nurses sorted by natural sequence order & target fit
      const candidates = [...orderedOriginal]
        .filter((emp) => {
          if (visitedEmps.has(emp.id)) return false;
          if (!isSlotValidForEmployee(emp.id, slot)) return false;
          const t = targetByEmpId.get(emp.id)!;
          if (strictTargetMatch && t.targetNightCount !== slot.length) return false;
          return true;
        })
        .sort((a, b) => {
          const ta = targetByEmpId.get(a.id)!;
          const tb = targetByEmpId.get(b.id)!;
          const diffA = Math.abs(ta.targetNightCount - slot.length);
          const diffB = Math.abs(tb.targetNightCount - slot.length);
          if (diffA !== diffB) return diffA - diffB;
          // Prefer nurses without short leave on early slots so short-leave nurses shift forward cleanly
          const sa = seqIdxMap.get(a.id) ?? 0;
          const sb = seqIdxMap.get(b.id) ?? 0;
          return sa - sb;
        });

      for (const emp of candidates) {
        visitedEmps.add(emp.id);
        const currentSlotId = empToSlot.get(emp.id);
        if (currentSlotId === undefined) {
          slotToEmp.set(slot.slotId, emp.id);
          empToSlot.set(emp.id, slot.slotId);
          return true;
        }
        const prevSlot = chronoSlots.find((s) => s.slotId === currentSlotId)!;
        if (tryMatchSlot(prevSlot, visitedEmps)) {
          slotToEmp.set(slot.slotId, emp.id);
          empToSlot.set(emp.id, slot.slotId);
          return true;
        }
      }
      return false;
    };

    for (const slot of unassignedSlots) {
      tryMatchSlot(slot, new Set<number>());
    }
  };

  assignWithAugmentingPaths(true);
  assignWithAugmentingPaths(false);

  // Build effective sequence & Short Leave Forward-Shifting history
  const matchedChronoEmpIds: number[] = [];
  for (const sl of chronoSlots) {
    const empId = slotToEmp.get(sl.slotId);
    if (empId !== undefined) matchedChronoEmpIds.push(empId);
  }
  const unmatchedEmps = originalSequence.filter((id) => !empToSlot.has(id));
  const effectiveSequence = [...matchedChronoEmpIds, ...unmatchedEmps];

  const shiftHistory: NightSequenceShiftEvent[] = [];
  for (let i = 0; i < originalSequence.length; i++) {
    const empId = originalSequence[i];
    const shortLeaveDates = getShortLeaveDatesInMonth(empId, calendar, leaves);
    if (shortLeaveDates.length === 0) continue;
    const newPos = effectiveSequence.indexOf(empId);
    if (newPos > i) {
      const emp = empById.get(empId);
      const replacerId = effectiveSequence[i];
      const replacer = replacerId && replacerId !== empId ? empById.get(replacerId) : undefined;
      shiftHistory.push({
        employeeId: empId,
        employeeName: emp?.name ?? `নার্স #${empId}`,
        reason: 'স্বল্পকালীন ছুটির কারণে রাতের ডিউটির সিরিয়াল সামনে সরিয়ে পরের খালি সময়ে দেওয়া হয়েছে।',
        shortLeaveDates,
        originalPosition: i + 1,
        shiftedToPosition: newPos + 1,
        replacedByEmployeeId: replacer?.id,
        replacedByEmployeeName: replacer?.name,
      });
    }
  }

  // 7. Write matched consecutive blocks + mandatory post-night N/o -> D/o onto grid
  for (const slot of chronoSlots) {
    const empId = slotToEmp.get(slot.slotId);
    if (empId === undefined) {
      for (let offset = 0; offset < slot.length; offset++) {
        const d = calendar.days[slot.startDayIdx + offset].date;
        conflicts.push({
          id: `night-shortage-${d}-${slot.laneIndex}`,
          code: 'NIGHT_SEQUENCE_NO_CANDIDATE',
          severity: ConflictSeverity.ERROR,
          date: d,
          message: `${d} তারিখে রাতের ডিউটির জন্য যথেষ্ট যোগ্য নার্স পাওয়া যায়নি।`,
          ruleReference: 'Section 7.4 / Section 8.3',
        });
      }
      continue;
    }

    for (let offset = 0; offset < slot.length; offset++) {
      const d = calendar.days[slot.startDayIdx + offset].date;
      grid.set(keyOf(d, empId), {
        date: d,
        employeeId: empId,
        status: CellStatus.NIGHT,
        isLocked: false,
      });
    }

    const t = targetByEmpId.get(empId);
    if (t) {
      t.assignedNightCount = slot.length;
    }

    // Mandatory N/o (day + length) & D/o (day + length + 1) inside current month
    // (If block ends on last 1-2 days of month, N/o and D/o automatically carry over into next month!)
    const noIdx = slot.startDayIdx + slot.length;
    const doIdx = slot.startDayIdx + slot.length + 1;
    if (noIdx < calendar.daysInMonth) {
      const noDate = calendar.days[noIdx].date;
      if (!isEmployeeBlockedOnDateForNight(empId, noDate, leaves)) {
        grid.set(keyOf(noDate, empId), {
          date: noDate,
          employeeId: empId,
          status: CellStatus.NO,
          isLocked: false,
        });
      }
    }
    if (doIdx < calendar.daysInMonth) {
      const doDate = calendar.days[doIdx].date;
      if (!isEmployeeBlockedOnDateForNight(empId, doDate, leaves)) {
        grid.set(keyOf(doDate, empId), {
          date: doDate,
          employeeId: empId,
          status: CellStatus.DO,
          isLocked: false,
        });
      }
    }
  }

  for (const t of targets) {
    if (t.assignedNightCount !== t.targetNightCount) {
      conflicts.push({
        id: `night-target-mismatch-${t.employeeId}`,
        code: 'NIGHT_TARGET_MISMATCH',
        severity: ConflictSeverity.WARNING,
        employeeId: t.employeeId,
        employeeName: t.employeeName,
        message: `${t.employeeName}: নির্ধারিত ${toBanglaDigits(t.targetNightCount)} রাতের বদলে ${toBanglaDigits(t.assignedNightCount)} রাত দেওয়া হয়েছে (ছুটি বা বিশ্রামের কারণে)।`,
        ruleReference: 'Section 7.3',
      });
    }
  }

  return {
    daysInMonth: calendar.daysInMonth,
    eligibleCount: orderedOriginal.length,
    excludedLongLeaveEmployeeIds,
    selectedS,
    averageN,
    totalRequiredSlots,
    candidateEvaluations: evaluations,
    dynamicSAssumptionNote: DYNAMIC_S_ASSUMPTION_NOTE,
    originalSequence,
    effectiveSequence,
    sequenceShiftHistory: shiftHistory,
    targets,
    assignments: Array.from(grid.values()),
    conflicts,
  };
}
