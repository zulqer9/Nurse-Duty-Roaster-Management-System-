/**
 * Core Domain Types for Nursing Duty Roster Management System
 * Updated with Authorized Business & UI Rules:
 *  - Single Department hardcoded to "নার্সিং" (Nursing)
 *  - Same-date Friday + Govt Holiday = 1 D/o; different dates = 2 D/o
 *  - Consecutive Single-Block Night Duties + Cross-Month N/o -> D/o carry-over
 *  - Plain-Bengali Duty Balance tracking & Interactive Night Staffing (S) options
 */

export const SINGLE_DEPARTMENT = 'নার্সিং';
export const DEFAULT_ORG_NAME_BN = 'নার্সিং বিভাগ';

export enum ShiftCode {
  MORNING = 'MORNING', // বাংলা কোড: স
  EVENING = 'EVENING', // বাংলা কোড: বি
  NIGHT = 'NIGHT',     // বাংলা কোড: রা
}

export const SHIFT_BANGLA_CODE: Record<ShiftCode, string> = {
  [ShiftCode.MORNING]: 'স',
  [ShiftCode.EVENING]: 'বি',
  [ShiftCode.NIGHT]: 'রা',
};

export const SHIFT_LABELS: Record<ShiftCode, { en: string; bn: string; code: string }> = {
  [ShiftCode.MORNING]: { en: 'Morning', bn: 'সকাল', code: 'স' },
  [ShiftCode.EVENING]: { en: 'Evening', bn: 'বিকেল', code: 'বি' },
  [ShiftCode.NIGHT]: { en: 'Night', bn: 'রাত', code: 'রা' },
};

export enum CellStatus {
  MORNING = 'MORNING',
  EVENING = 'EVENING',
  NIGHT = 'NIGHT',
  NO = 'NO',                   // Night Off (N/o) - mandatory day 1 after Night Duty
  DO = 'DO',                   // Day Off (D/o) - mandatory day 2 after Night Duty or Monthly D/o
  OFF = 'OFF',                 // Regular Off / Free
  RESERVED_DO = 'RESERVED_DO', // Personal Reserved D/o (strictly separate ledger)
  LEAVE = 'LEAVE',             // Short / Long / Annual Leave
  TRAINING = 'TRAINING',       // Training restriction
  UNASSIGNED = 'UNASSIGNED',
}

export enum LeaveType {
  SHORT_LEAVE = 'SHORT_LEAVE',
  LONG_LEAVE = 'LONG_LEAVE',
  ANNUAL_LEAVE = 'ANNUAL_LEAVE',
  TRAINING = 'TRAINING',
  OTHER_RESTRICTION = 'OTHER_RESTRICTION',
}

export enum RosterType {
  DRAFT = 'DRAFT',
  MASTER = 'MASTER',
  RUNNING = 'RUNNING',
}

export enum RosterStatus {
  DRAFT = 'DRAFT',
  APPROVED = 'APPROVED',
  ACTIVE = 'ACTIVE',
  SUPERSEDED = 'SUPERSEDED',
}

export enum ConflictSeverity {
  ERROR = 'ERROR',
  WARNING = 'WARNING',
}

export interface PreviousMonthCarryOver {
  employeeId: number;
  /** Mandatory rest on Day 1 of current month if previous month ended on NIGHT (NO) or NO (DO) */
  day1Status?: CellStatus.NO | CellStatus.DO;
  /** Mandatory rest on Day 2 of current month if previous month ended on NIGHT (DO) */
  day2Status?: CellStatus.DO;
}

export interface OrganizationConfig {
  id: number;
  orgName: string;
  morningStaffing: number;
  eveningStaffing: number;
  defaultNightStaffing: number;
  dynamicNightStaffingCandidates: number[];
  /**
   * Consecutive night mode:
   * Nights are assigned as a single unbroken consecutive block per nurse.
   * Stored for backward compatibility / configuration metadata.
   */
  nightBlockLength: number;
  monthlyDoCarryForwardMode: 'TRACK_ONLY_UNRESOLVED' | 'CARRY_FORWARD_ENABLED';
  generalDutyBalanceStrategy: 'SHIFT_AND_TOTAL_EQUITY' | 'TOTAL_EQUITY_ONLY';
  allowAdminConfirmedDoubleDuty: boolean;
  masterDeadlineDay: number;
  updatedAt: string;
}

export type OrgConfig = OrganizationConfig;

export interface Employee {
  id: number;
  employeeCode: string;
  name: string;
  designation: string;
  department: string; // Always SINGLE_DEPARTMENT ('নার্সিং')
  isActive: boolean;
  dutyEligible: boolean;
  nightDutyEligible: boolean;
  initialMonthlyDoBalance: number;
  personalReservedDoBalance: number; // Strictly separate from Monthly D/o
  nightSequenceOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface GovtHoliday {
  id: number;
  date: string; // YYYY-MM-DD
  name: string;
  description?: string;
}

export interface LeaveTrainingRecord {
  id: number;
  employeeId: number;
  type: LeaveType;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  blocksAllDuty: boolean;
  blocksNightDuty: boolean;
  notes?: string;
  createdAt: string;
}

export interface PersonalReservedDoEntry {
  id: number;
  employeeId: number;
  date: string;
  delta: number;
  entryType: 'MANUAL_CREDIT' | 'MANUAL_USE' | 'OPENING_BALANCE';
  reason: string;
  recordedBy: string;
  createdAt: string;
}

export interface CalendarDay {
  date: string; // YYYY-MM-DD
  dayOfMonth: number;
  weekdayIndex: number; // 0 = Sun, ..., 5 = Fri, 6 = Sat
  weekdayName: string;
  weekdayShort: string;
  weekdayBn: string;
  weekdayShortBn: string;
  isFriday: boolean;
  isGovtHoliday: boolean;
  holidayNames: string[];
  /**
   * Authorized Holiday Override Rule:
   * Same date Friday + Govt Holiday = ONE (1) D/o.
   * Different dates = TWO (2) D/o (1 for Friday + 1 for separate Holiday).
   */
  doEntitlementCount: number;
}

export interface MonthCalendar {
  year: number;
  month: number; // 1-12
  monthKey: string; // YYYY-MM
  daysInMonth: number;
  days: CalendarDay[];
  totalFridays: number;
  totalGovtHolidays: number;
  overlappingFridayHolidays: string[];
  totalMonthlyDoEntitlement: number;
}

export interface RosterAssignment {
  date: string; // YYYY-MM-DD
  employeeId: number;
  status: CellStatus;
  secondaryShift?: ShiftCode | null;
  isLocked: boolean;
  leaveRecordId?: number | null;
  note?: string;
}

export type RosterAssignmentCell = RosterAssignment;

export interface ConflictItem {
  id: string;
  code: string;
  severity: ConflictSeverity;
  date?: string;
  employeeId?: number;
  employeeName?: string;
  message: string;
  ruleReference: string;
}

export interface DynamicStaffingCandidateEval {
  s: number;
  totalSlots: number;
  averagePerEmployee: number;
  floorCount: number;
  ceilCount: number;
  remainder: number;
  spread: number;
  fairnessScore: number;
  feasible: boolean;
  reason: string;
  summaryBn?: string;
  detailBn?: string;
  recommended?: boolean;
}

export interface NightSequenceShiftEvent {
  employeeId: number;
  employeeName: string;
  reason: string;
  shortLeaveDates: string[];
  originalPosition: number;
  shiftedToPosition: number;
  replacedByEmployeeId?: number;
  replacedByEmployeeName?: string;
}

export interface NightAllocationTarget {
  employeeId: number;
  employeeName: string;
  previousMonthNightCount: number;
  previousMonthStandard: number;
  previousMonthExtra: number;
  mandatoryAdjustment: number; // -1 if extra in previous month, 0 otherwise
  targetNightCount: number;
  assignedNightCount: number;
}

export interface NightAllocationResult {
  daysInMonth: number;
  eligibleCount: number;
  excludedLongLeaveEmployeeIds: number[];
  selectedS: number;
  averageN: number;
  totalRequiredSlots: number;
  candidateEvaluations: DynamicStaffingCandidateEval[];
  dynamicSAssumptionNote: string;
  originalSequence: number[];
  effectiveSequence: number[];
  sequenceShiftHistory: NightSequenceShiftEvent[];
  targets: NightAllocationTarget[];
  assignments: RosterAssignment[];
  conflicts: ConflictItem[];
}

export interface EmployeeMonthlyLedger {
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  department: string;
  monthKey: string;
  monthlyDoEntitlement: number;
  actualMonthlyDo: number;
  /** actualMonthlyDo - monthlyDoEntitlement (positive = took extra D/o, negative = owed D/o) */
  monthlyDoDifference: number;
  /** monthlyDoEntitlement - actualMonthlyDo (positive = পাওনা D/o বাকি আছে, negative = অতিরিক্ত D/o নিয়েছেন) */
  monthlyDoOwed: number;
  carryForwardMonthlyDo: number;
  personalReservedDoBalance: number; // Strictly separate ledger
  personalReservedDoUsedInMonth: number;
  nightDutyCount: number;
  nightDutyTarget: number;
  /** nightDutyCount - floor(averageN) or nightDutyCount - nightDutyTarget */
  nightDutyBalance: number;
  previousMonthNightAdjustment: number;
  morningDutyCount: number;
  eveningDutyCount: number;
  generalDutyCount: number;
  totalDutyCount: number;
  noCount: number;
  offCount: number;
  leaveDays: number;
  trainingDays: number;
}

export interface RosterRecord {
  id: number;
  monthKey: string;
  type: RosterType;
  status: RosterStatus;
  version: number;
  parentRosterId?: number | null;
  selectedNightStaffing: number;
  morningStaffing: number;
  eveningStaffing: number;
  nightBlockLength: number;
  assignments: RosterAssignment[];
  nightMeta?: {
    formula: string;
    averageN: number;
    eligibleCount: number;
    excludedLongLeaveEmployeeIds: number[];
    candidateEvaluations: DynamicStaffingCandidateEval[];
    dynamicSAssumptionNote: string;
    originalSequence: number[];
    effectiveSequence: number[];
    sequenceShiftHistory: NightSequenceShiftEvent[];
    targets: NightAllocationTarget[];
  };
  ledgers: EmployeeMonthlyLedger[];
  conflicts: ConflictItem[];
  createdBy: string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  changeReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RosterComparisonRow {
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  date: string;
  originalStatus: CellStatus;
  updatedStatus: CellStatus;
  originalSecondaryShift?: ShiftCode | null;
  updatedSecondaryShift?: ShiftCode | null;
  changeReason: string;
  changedBy: string;
  timestamp: string;
  sameDayEmergency?: boolean;
}

export interface DutyExchangeRecord {
  id: number;
  rosterId: number;
  monthKey: string;
  date: string;
  shift: ShiftCode;
  originalEmployeeId: number;
  replacementEmployeeId: number;
  reason: string;
  sameDayEmergency: boolean;
  usedDoubleDutyOverride: boolean;
  actor: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: number;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  previousValue: string | null;
  newValue: string | null;
  reason: string | null;
  createdAt: string;
}

export interface AvailabilitySuggestion {
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  department: string;
  currentStatus: CellStatus;
  availability: 'AVAILABLE' | 'NOT_AVAILABLE';
  priorityRank: number; // 1 = Off (preferred), 2 = D/o (available), 99 = Not Available
  reason: string;
  canWorkNight: boolean;
  requiresDoubleDutyWarning: boolean;
}
