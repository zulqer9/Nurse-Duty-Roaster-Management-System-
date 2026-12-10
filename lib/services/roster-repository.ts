/**
 * Central Data Access & Application Service Layer
 * Connects Domain Business Logic Modules to SQLite Persistence with:
 *  - Parameterized SQL queries
 *  - Transaction safety (ACID rollback on failure)
 *  - Immutability enforcement for Approved Master Rosters (Locked Rule #14)
 *  - Versioned Running Rosters (Locked Rule #15)
 *  - Historical Data Preservation (Locked Rule #17 — no deletion of employees/history)
 *  - Audit Logging for every critical mutation (Locked Rule #18)
 *  - Backup Snapshot Export & Validated Transactional Restore (Section 17.4)
 */

import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { buildMonthCalendar, getPreviousMonthKey } from '../domain/calendar';
import { calculateMonthlyLedgers, enforcePostNightNoDoSequence } from '../domain/day-off';
import { HistoricalDutyCounts } from '../domain/general-duty';
import {
  extractPreviousMonthCarryOvers,
  PreviousMonthNightRecord,
  previewNightStaffingOptions,
} from '../domain/night-duty';
import {
  compareMasterVsRunning,
  getAvailabilitySuggestionsForDate,
  validateAndApplyReplacement,
} from '../domain/roster-comparison';
import { generateMonthlyDraftRoster } from '../domain/roster-generation';
import { executeSmartShuffle, ShuffleRequest } from '../domain/shuffle';
import {
  AuditLogEntry,
  CellStatus,
  ConflictItem,
  DutyExchangeRecord,
  Employee,
  EmployeeMonthlyLedger,
  GovtHoliday,
  LeaveTrainingRecord,
  LeaveType,
  OrganizationConfig,
  PersonalReservedDoEntry,
  PreviousMonthCarryOver,
  RosterAssignment,
  RosterComparisonRow,
  RosterRecord,
  RosterStatus,
  RosterType,
  ShiftCode,
  SINGLE_DEPARTMENT,
} from '../domain/types';
import { validateRoster } from '../domain/validation';
import { getDb, runInTransaction } from '../db/database';

export class SupervisorOverrideRequiredError extends Error {
  public readonly conflicts: ConflictItem[];
  constructor(message: string, conflicts: ConflictItem[]) {
    super(message);
    this.name = 'SupervisorOverrideRequiredError';
    this.conflicts = conflicts;
  }
}

/* ---------- Mapping Helpers ---------- */

function mapConfig(row: Record<string, unknown>): OrganizationConfig {
  let candidates: number[] = [2, 3, 4];
  try {
    const parsed = JSON.parse(String(row.dynamic_night_candidates_json ?? '[2,3,4]'));
    if (Array.isArray(parsed) && parsed.length > 0) {
      candidates = parsed.map(Number).filter((n) => Number.isInteger(n) && n >= 1);
    }
  } catch {
    candidates = [2, 3, 4];
  }
  return {
    id: Number(row.id),
    orgName: String(row.org_name),
    morningStaffing: Number(row.morning_staffing),
    eveningStaffing: Number(row.evening_staffing),
    defaultNightStaffing: Number(row.default_night_staffing),
    dynamicNightStaffingCandidates: candidates,
    nightBlockLength: Number(row.night_block_length),
    monthlyDoCarryForwardMode:
      row.monthly_do_carry_forward_mode === 'CARRY_FORWARD_ENABLED'
        ? 'CARRY_FORWARD_ENABLED'
        : 'TRACK_ONLY_UNRESOLVED',
    generalDutyBalanceStrategy:
      row.general_duty_balance_strategy === 'TOTAL_EQUITY_ONLY'
        ? 'TOTAL_EQUITY_ONLY'
        : 'SHIFT_AND_TOTAL_EQUITY',
    allowAdminConfirmedDoubleDuty: Boolean(row.allow_admin_confirmed_double_duty),
    masterDeadlineDay: Number(row.master_deadline_day),
    updatedAt: String(row.updated_at),
  };
}

function mapEmployee(row: Record<string, unknown>): Employee {
  return {
    id: Number(row.id),
    employeeCode: String(row.employee_code),
    name: String(row.name),
    designation: String(row.designation ?? ''),
    department: SINGLE_DEPARTMENT,
    isActive: Boolean(row.is_active),
    dutyEligible: Boolean(row.duty_eligible),
    nightDutyEligible: Boolean(row.night_duty_eligible),
    initialMonthlyDoBalance: Number(row.initial_monthly_do_balance ?? 0),
    personalReservedDoBalance: Number(row.personal_reserved_do_balance ?? 0),
    nightSequenceOrder: Number(row.night_sequence_order ?? 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapHoliday(row: Record<string, unknown>): GovtHoliday {
  return {
    id: Number(row.id),
    date: String(row.date),
    name: String(row.name),
    description: row.description ? String(row.description) : undefined,
  };
}

function mapLeave(row: Record<string, unknown>): LeaveTrainingRecord {
  return {
    id: Number(row.id),
    employeeId: Number(row.employee_id),
    type: String(row.type) as LeaveType,
    startDate: String(row.start_date),
    endDate: String(row.end_date),
    blocksAllDuty: Boolean(row.blocks_all_duty),
    blocksNightDuty: Boolean(row.blocks_night_duty),
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: String(row.created_at),
  };
}

function mapRoster(row: Record<string, unknown>): RosterRecord {
  return {
    id: Number(row.id),
    monthKey: String(row.month_key),
    type: String(row.type) as RosterType,
    status: String(row.status) as RosterStatus,
    version: Number(row.version),
    parentRosterId: row.parent_roster_id ? Number(row.parent_roster_id) : null,
    selectedNightStaffing: Number(row.selected_night_staffing),
    morningStaffing: Number(row.morning_staffing),
    eveningStaffing: Number(row.evening_staffing),
    nightBlockLength: Number(row.night_block_length),
    assignments: JSON.parse(String(row.assignments_json)) as RosterAssignment[],
    nightMeta: row.night_meta_json ? JSON.parse(String(row.night_meta_json)) : undefined,
    ledgers: JSON.parse(String(row.ledgers_json)) as EmployeeMonthlyLedger[],
    conflicts: JSON.parse(String(row.conflicts_json)) as ConflictItem[],
    createdBy: String(row.created_by),
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    approvedAt: row.approved_at ? String(row.approved_at) : null,
    changeReason: row.change_reason ? String(row.change_reason) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/* ---------- Audit Log ---------- */

export function writeAuditLog(
  db: DatabaseSync,
  entry: {
    actor: string;
    action: string;
    entityType: string;
    entityId: string;
    previousValue?: unknown;
    newValue?: unknown;
    reason?: string | null;
  }
): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO audit_logs (actor, action, entity_type, entity_id, previous_value, new_value, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.actor,
    entry.action,
    entry.entityType,
    entry.entityId,
    entry.previousValue !== undefined ? JSON.stringify(entry.previousValue) : null,
    entry.newValue !== undefined ? JSON.stringify(entry.newValue) : null,
    entry.reason ?? null,
    now
  );
}

export function listAuditLogs(limit = 100, db: DatabaseSync = getDb()): AuditLogEntry[] {
  const rows = db
    .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
    .all(Math.min(500, Math.max(1, limit))) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: Number(r.id),
    actor: String(r.actor),
    action: String(r.action),
    entityType: String(r.entity_type),
    entityId: String(r.entity_id),
    previousValue: r.previous_value ? String(r.previous_value) : null,
    newValue: r.new_value ? String(r.new_value) : null,
    reason: r.reason ? String(r.reason) : null,
    createdAt: String(r.created_at),
  }));
}

/* ---------- Organization Config ---------- */

export function getOrgConfig(db: DatabaseSync = getDb()): OrganizationConfig {
  const row = db.prepare('SELECT * FROM org_config WHERE id = 1').get() as Record<string, unknown>;
  return mapConfig(row);
}

export function updateOrgConfig(
  updates: Partial<Omit<OrganizationConfig, 'id' | 'updatedAt'>>,
  actor: string,
  reason: string,
  db: DatabaseSync = getDb()
): OrganizationConfig {
  const prev = getOrgConfig(db);
  const next: OrganizationConfig = {
    ...prev,
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  runInTransaction(db, () => {
    db.prepare(
      `UPDATE org_config SET
        org_name = ?,
        morning_staffing = ?,
        evening_staffing = ?,
        default_night_staffing = ?,
        dynamic_night_candidates_json = ?,
        night_block_length = ?,
        monthly_do_carry_forward_mode = ?,
        general_duty_balance_strategy = ?,
        allow_admin_confirmed_double_duty = ?,
        master_deadline_day = ?,
        updated_at = ?
       WHERE id = 1`
    ).run(
      next.orgName,
      next.morningStaffing,
      next.eveningStaffing,
      next.defaultNightStaffing,
      JSON.stringify(next.dynamicNightStaffingCandidates),
      next.nightBlockLength,
      next.monthlyDoCarryForwardMode,
      next.generalDutyBalanceStrategy,
      next.allowAdminConfirmedDoubleDuty ? 1 : 0,
      next.masterDeadlineDay,
      next.updatedAt
    );

    writeAuditLog(db, {
      actor,
      action: 'UPDATE_ORG_CONFIG',
      entityType: 'ORG_CONFIG',
      entityId: '1',
      previousValue: prev,
      newValue: next,
      reason,
    });
  });

  return next;
}

/* ---------- Employees & Personal Reserved D/o ---------- */

export function listEmployees(db: DatabaseSync = getDb()): Employee[] {
  const rows = db
    .prepare('SELECT * FROM employees ORDER BY is_active DESC, night_sequence_order ASC, id ASC')
    .all() as Record<string, unknown>[];
  return rows.map(mapEmployee);
}

export function getEmployeeById(id: number, db: DatabaseSync = getDb()): Employee | null {
  const row = db.prepare('SELECT * FROM employees WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapEmployee(row) : null;
}

export function getEmployeeByCode(code: string, db: DatabaseSync = getDb()): Employee | null {
  const row = db
    .prepare('SELECT * FROM employees WHERE LOWER(employee_code) = LOWER(?)')
    .get(code.trim()) as Record<string, unknown> | undefined;
  return row ? mapEmployee(row) : null;
}

export function createEmployee(
  input: {
    employeeCode: string;
    name: string;
    designation: string;
    department: string;
    dutyEligible: boolean;
    nightDutyEligible: boolean;
    initialMonthlyDoBalance: number;
    personalReservedDoBalance: number;
    nightSequenceOrder?: number;
  },
  actor: string,
  db: DatabaseSync = getDb()
): Employee {
  const now = new Date().toISOString();
  const maxOrderRow = db
    .prepare('SELECT COALESCE(MAX(night_sequence_order), 0) as maxOrder FROM employees')
    .get() as { maxOrder: number };
  const seqOrder = input.nightSequenceOrder ?? maxOrderRow.maxOrder + 1;

  return runInTransaction(db, () => {
    const info = db
      .prepare(
        `INSERT INTO employees (
          employee_code, name, designation, department, is_active,
          duty_eligible, night_duty_eligible, initial_monthly_do_balance,
          personal_reserved_do_balance, night_sequence_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.employeeCode.trim(),
        input.name.trim(),
        input.designation.trim(),
        SINGLE_DEPARTMENT,
        input.dutyEligible ? 1 : 0,
        input.nightDutyEligible ? 1 : 0,
        input.initialMonthlyDoBalance,
        input.personalReservedDoBalance,
        seqOrder,
        now,
        now
      );
    const id = Number(info.lastInsertRowid);

    if (input.personalReservedDoBalance !== 0) {
      db.prepare(
        `INSERT INTO personal_reserved_do_entries (employee_id, date, delta, entry_type, reason, recorded_by, created_at)
         VALUES (?, ?, ?, 'OPENING_BALANCE', 'Initial Personal Reserved D/o opening balance', ?, ?)`
      ).run(id, now.slice(0, 10), input.personalReservedDoBalance, actor, now);
    }

    const created = getEmployeeById(id, db)!;
    writeAuditLog(db, {
      actor,
      action: 'CREATE_EMPLOYEE',
      entityType: 'EMPLOYEE',
      entityId: String(id),
      newValue: created,
      reason: 'Added new employee',
    });
    return created;
  });
}

/**
 * Updates employee details or deactivates (NEVER deletes historical records per Section 3.2 & Locked Rule #17).
 */
export function updateEmployee(
  id: number,
  updates: Partial<{
    employeeCode: string;
    name: string;
    designation: string;
    department: string;
    isActive: boolean;
    dutyEligible: boolean;
    nightDutyEligible: boolean;
    initialMonthlyDoBalance: number;
    nightSequenceOrder: number;
  }>,
  actor: string,
  reason: string,
  db: DatabaseSync = getDb()
): Employee {
  const prev = getEmployeeById(id, db);
  if (!prev) {
    throw new Error('Employee not found.');
  }

  const next: Employee = {
    ...prev,
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  runInTransaction(db, () => {
    db.prepare(
      `UPDATE employees SET
        employee_code = ?,
        name = ?,
        designation = ?,
        department = ?,
        is_active = ?,
        duty_eligible = ?,
        night_duty_eligible = ?,
        initial_monthly_do_balance = ?,
        night_sequence_order = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      next.employeeCode.trim(),
      next.name.trim(),
      next.designation.trim(),
      SINGLE_DEPARTMENT,
      next.isActive ? 1 : 0,
      next.dutyEligible ? 1 : 0,
      next.nightDutyEligible ? 1 : 0,
      next.initialMonthlyDoBalance,
      next.nightSequenceOrder,
      next.updatedAt,
      id
    );

    writeAuditLog(db, {
      actor,
      action: prev.isActive && !next.isActive ? 'DEACTIVATE_EMPLOYEE' : 'UPDATE_EMPLOYEE',
      entityType: 'EMPLOYEE',
      entityId: String(id),
      previousValue: prev,
      newValue: next,
      reason,
    });
  });

  return next;
}

/**
 * Separate Personal Reserved D/o Ledger entry (Locked Rule #2 & Section 8.2).
 * Never touches Monthly D/o Entitlement or Monthly D/o Balance.
 */
export function recordPersonalReservedDoEntry(
  input: {
    employeeId: number;
    date: string;
    delta: number;
    entryType: 'MANUAL_CREDIT' | 'MANUAL_USE' | 'OPENING_BALANCE';
    reason: string;
  },
  actor: string,
  db: DatabaseSync = getDb()
): { employee: Employee; entry: PersonalReservedDoEntry } {
  const emp = getEmployeeById(input.employeeId, db);
  if (!emp) throw new Error('Employee not found.');

  const now = new Date().toISOString();
  const newBalance = emp.personalReservedDoBalance + input.delta;

  return runInTransaction(db, () => {
    const info = db
      .prepare(
        `INSERT INTO personal_reserved_do_entries (employee_id, date, delta, entry_type, reason, recorded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(input.employeeId, input.date, input.delta, input.entryType, input.reason, actor, now);

    db.prepare(
      'UPDATE employees SET personal_reserved_do_balance = ?, updated_at = ? WHERE id = ?'
    ).run(newBalance, now, input.employeeId);

    const updatedEmp = getEmployeeById(input.employeeId, db)!;
    const entry: PersonalReservedDoEntry = {
      id: Number(info.lastInsertRowid),
      employeeId: input.employeeId,
      date: input.date,
      delta: input.delta,
      entryType: input.entryType,
      reason: input.reason,
      recordedBy: actor,
      createdAt: now,
    };

    writeAuditLog(db, {
      actor,
      action: 'RECORD_PERSONAL_RESERVED_DO',
      entityType: 'PERSONAL_RESERVED_DO',
      entityId: String(input.employeeId),
      previousValue: { personalReservedDoBalance: emp.personalReservedDoBalance },
      newValue: { personalReservedDoBalance: newBalance, entry },
      reason: input.reason,
    });

    return { employee: updatedEmp, entry };
  });
}

export function listPersonalReservedDoEntries(
  employeeId?: number,
  db: DatabaseSync = getDb()
): PersonalReservedDoEntry[] {
  const rows = (
    employeeId
      ? db
          .prepare('SELECT * FROM personal_reserved_do_entries WHERE employee_id = ? ORDER BY date DESC, id DESC')
          .all(employeeId)
      : db.prepare('SELECT * FROM personal_reserved_do_entries ORDER BY date DESC, id DESC LIMIT 200').all()
  ) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: Number(r.id),
    employeeId: Number(r.employee_id),
    date: String(r.date),
    delta: Number(r.delta),
    entryType: String(r.entry_type) as PersonalReservedDoEntry['entryType'],
    reason: String(r.reason),
    recordedBy: String(r.recorded_by),
    createdAt: String(r.created_at),
  }));
}

/* ---------- Government Holidays ---------- */

export function listHolidays(monthKey?: string, db: DatabaseSync = getDb()): GovtHoliday[] {
  const rows = (
    monthKey
      ? db
          .prepare('SELECT * FROM govt_holidays WHERE date LIKE ? ORDER BY date ASC')
          .all(`${monthKey}-%`)
      : db.prepare('SELECT * FROM govt_holidays ORDER BY date ASC').all()
  ) as Record<string, unknown>[];
  return rows.map(mapHoliday);
}

export function createHoliday(
  input: { date: string; name: string; description?: string },
  actor: string,
  db: DatabaseSync = getDb()
): GovtHoliday {
  const now = new Date().toISOString();
  return runInTransaction(db, () => {
    const info = db
      .prepare('INSERT INTO govt_holidays (date, name, description, created_at) VALUES (?, ?, ?, ?)')
      .run(input.date, input.name.trim(), input.description?.trim() ?? '', now);
    const created: GovtHoliday = {
      id: Number(info.lastInsertRowid),
      date: input.date,
      name: input.name.trim(),
      description: input.description?.trim() ?? '',
    };
    writeAuditLog(db, {
      actor,
      action: 'ADD_GOVT_HOLIDAY',
      entityType: 'GOVT_HOLIDAY',
      entityId: String(created.id),
      newValue: created,
      reason: 'Added government holiday',
    });
    return created;
  });
}

export function updateHoliday(
  id: number,
  input: { date: string; name: string; description?: string },
  actor: string,
  db: DatabaseSync = getDb()
): GovtHoliday {
  const prevRow = db.prepare('SELECT * FROM govt_holidays WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!prevRow) throw new Error('Holiday not found.');
  const prev = mapHoliday(prevRow);

  const next: GovtHoliday = {
    id,
    date: input.date,
    name: input.name.trim(),
    description: input.description?.trim() ?? '',
  };

  runInTransaction(db, () => {
    db.prepare('UPDATE govt_holidays SET date = ?, name = ?, description = ? WHERE id = ?').run(
      next.date,
      next.name,
      next.description ?? '',
      id
    );
    writeAuditLog(db, {
      actor,
      action: 'UPDATE_GOVT_HOLIDAY',
      entityType: 'GOVT_HOLIDAY',
      entityId: String(id),
      previousValue: prev,
      newValue: next,
      reason: 'Updated government holiday',
    });
  });

  return next;
}

export function deleteHoliday(id: number, actor: string, db: DatabaseSync = getDb()): void {
  const prevRow = db.prepare('SELECT * FROM govt_holidays WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!prevRow) throw new Error('Holiday not found.');
  const prev = mapHoliday(prevRow);

  runInTransaction(db, () => {
    db.prepare('DELETE FROM govt_holidays WHERE id = ?').run(id);
    writeAuditLog(db, {
      actor,
      action: 'REMOVE_GOVT_HOLIDAY',
      entityType: 'GOVT_HOLIDAY',
      entityId: String(id),
      previousValue: prev,
      reason: 'Removed government holiday',
    });
  });
}

/* ---------- Leave & Training ---------- */

export function listLeaves(db: DatabaseSync = getDb()): LeaveTrainingRecord[] {
  const rows = db
    .prepare('SELECT * FROM leave_training ORDER BY start_date DESC, id DESC')
    .all() as Record<string, unknown>[];
  return rows.map(mapLeave);
}

export function createLeaveRecord(
  input: {
    employeeId: number;
    type: LeaveType;
    startDate: string;
    endDate: string;
    blocksAllDuty: boolean;
    blocksNightDuty: boolean;
    notes?: string;
  },
  actor: string,
  db: DatabaseSync = getDb()
): LeaveTrainingRecord {
  if (input.startDate > input.endDate) {
    throw new Error('Leave startDate cannot be after endDate.');
  }
  const emp = getEmployeeById(input.employeeId, db);
  if (!emp) throw new Error('Employee not found.');

  const now = new Date().toISOString();
  return runInTransaction(db, () => {
    const info = db
      .prepare(
        `INSERT INTO leave_training (employee_id, type, start_date, end_date, blocks_all_duty, blocks_night_duty, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.employeeId,
        input.type,
        input.startDate,
        input.endDate,
        input.blocksAllDuty ? 1 : 0,
        input.blocksNightDuty ? 1 : 0,
        input.notes?.trim() ?? '',
        now
      );
    const created: LeaveTrainingRecord = {
      id: Number(info.lastInsertRowid),
      employeeId: input.employeeId,
      type: input.type,
      startDate: input.startDate,
      endDate: input.endDate,
      blocksAllDuty: input.blocksAllDuty,
      blocksNightDuty: input.blocksNightDuty,
      notes: input.notes?.trim() ?? '',
      createdAt: now,
    };
    writeAuditLog(db, {
      actor,
      action: 'CREATE_LEAVE_TRAINING',
      entityType: 'LEAVE_TRAINING',
      entityId: String(created.id),
      newValue: created,
      reason: `Recorded ${input.type} for ${emp.name}`,
    });
    return created;
  });
}

export function updateLeaveRecord(
  id: number,
  input: {
    employeeId?: number;
    type?: LeaveType;
    startDate?: string;
    endDate?: string;
    blocksAllDuty?: boolean;
    blocksNightDuty?: boolean;
    notes?: string;
  },
  actor: string,
  db: DatabaseSync = getDb()
): LeaveTrainingRecord {
  const prevRow = db.prepare('SELECT * FROM leave_training WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!prevRow) throw new Error('ছুটি বা প্রশিক্ষণের তথ্য পাওয়া যায়নি।');
  const prev = mapLeave(prevRow);

  const next: LeaveTrainingRecord = {
    ...prev,
    employeeId: input.employeeId ?? prev.employeeId,
    type: input.type ?? prev.type,
    startDate: input.startDate ?? prev.startDate,
    endDate: input.endDate ?? prev.endDate,
    blocksAllDuty: input.blocksAllDuty ?? prev.blocksAllDuty,
    blocksNightDuty: input.blocksNightDuty ?? prev.blocksNightDuty,
    notes: input.notes !== undefined ? input.notes.trim() : prev.notes,
  };

  if (next.startDate > next.endDate) {
    throw new Error('শুরুর তারিখ শেষের তারিখের পরে হতে পারবে না।');
  }

  runInTransaction(db, () => {
    db.prepare(
      `UPDATE leave_training SET
        employee_id = ?, type = ?, start_date = ?, end_date = ?,
        blocks_all_duty = ?, blocks_night_duty = ?, notes = ?
       WHERE id = ?`
    ).run(
      next.employeeId,
      next.type,
      next.startDate,
      next.endDate,
      next.blocksAllDuty ? 1 : 0,
      next.blocksNightDuty ? 1 : 0,
      next.notes ?? '',
      id
    );
    writeAuditLog(db, {
      actor,
      action: 'UPDATE_LEAVE_TRAINING',
      entityType: 'LEAVE_TRAINING',
      entityId: String(id),
      previousValue: prev,
      newValue: next,
      reason: 'ছুটি/প্রশিক্ষণের তথ্য সংশোধন করা হয়েছে',
    });
  });

  return next;
}

export function deleteLeaveRecord(id: number, actor: string, db: DatabaseSync = getDb()): void {
  const prevRow = db.prepare('SELECT * FROM leave_training WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!prevRow) throw new Error('Leave/Training record not found.');
  const prev = mapLeave(prevRow);

  runInTransaction(db, () => {
    db.prepare('DELETE FROM leave_training WHERE id = ?').run(id);
    writeAuditLog(db, {
      actor,
      action: 'REMOVE_LEAVE_TRAINING',
      entityType: 'LEAVE_TRAINING',
      entityId: String(id),
      previousValue: prev,
      reason: 'Removed leave/training restriction',
    });
  });
}

/* ---------- Rosters (Draft, Immutable Master, Versioned Running) ---------- */

export function getLatestRoster(
  monthKey: string,
  type: RosterType,
  db: DatabaseSync = getDb()
): RosterRecord | null {
  const row = db
    .prepare('SELECT * FROM rosters WHERE month_key = ? AND type = ? ORDER BY version DESC, id DESC LIMIT 1')
    .get(monthKey, type) as Record<string, unknown> | undefined;
  return row ? mapRoster(row) : null;
}

export function getRosterById(id: number, db: DatabaseSync = getDb()): RosterRecord | null {
  const row = db.prepare('SELECT * FROM rosters WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapRoster(row) : null;
}

export function listRostersForMonth(monthKey: string, db: DatabaseSync = getDb()): RosterRecord[] {
  const rows = db
    .prepare('SELECT * FROM rosters WHERE month_key = ? ORDER BY type ASC, version DESC, id DESC')
    .all(monthKey) as Record<string, unknown>[];
  return rows.map(mapRoster);
}

export function listAllRosterMonths(db: DatabaseSync = getDb()): string[] {
  const rows = db
    .prepare('SELECT DISTINCT month_key FROM rosters ORDER BY month_key DESC')
    .all() as Array<{ month_key: string }>;
  return rows.map((r) => r.month_key);
}

export function getPreviousMonthContext(
  monthKey: string,
  db: DatabaseSync = getDb()
): {
  previousMonthNightRecords: PreviousMonthNightRecord[];
  previousMonthCarryOvers: PreviousMonthCarryOver[];
  historicalDutyCounts: HistoricalDutyCounts[];
  previousCarryForwardByEmployee: Map<number, number>;
} {
  const prevMonthKey = getPreviousMonthKey(monthKey);
  const prevRoster =
    getLatestRoster(prevMonthKey, RosterType.RUNNING, db) ??
    getLatestRoster(prevMonthKey, RosterType.MASTER, db);

  if (!prevRoster) {
    return {
      previousMonthNightRecords: [],
      previousMonthCarryOvers: [],
      historicalDutyCounts: [],
      previousCarryForwardByEmployee: new Map<number, number>(),
    };
  }

  const prevCal = buildMonthCalendar(prevMonthKey, []);
  const daysInPrev = prevCal.daysInMonth;
  const eligibleCount =
    prevRoster.nightMeta?.eligibleCount ??
    Math.max(1, prevRoster.ledgers.filter((l) => l.nightDutyCount > 0).length);
  const prevStd = Math.floor(
    (daysInPrev * prevRoster.selectedNightStaffing) / Math.max(1, eligibleCount)
  );

  const previousMonthNightRecords: PreviousMonthNightRecord[] = prevRoster.ledgers.map((l) => ({
    employeeId: l.employeeId,
    nightDutyCount: l.nightDutyCount,
    standardNightCount: prevStd,
  }));

  const previousMonthCarryOvers = extractPreviousMonthCarryOvers(
    prevCal.days.map((d) => d.date),
    prevRoster.assignments
  );

  const historicalDutyCounts: HistoricalDutyCounts[] = prevRoster.ledgers.map((l) => ({
    employeeId: l.employeeId,
    morningCount: l.morningDutyCount,
    eveningCount: l.eveningDutyCount,
    totalDutyCount: l.totalDutyCount,
  }));

  const previousCarryForwardByEmployee = new Map<number, number>(
    prevRoster.ledgers.map((l) => [l.employeeId, l.carryForwardMonthlyDo ?? 0])
  );

  return {
    previousMonthNightRecords,
    previousMonthCarryOvers,
    historicalDutyCounts,
    previousCarryForwardByEmployee,
  };
}

export function getPreviousMonthNightRecords(
  monthKey: string,
  db: DatabaseSync = getDb()
): PreviousMonthNightRecord[] {
  return getPreviousMonthContext(monthKey, db).previousMonthNightRecords;
}

export function getNightStaffingPreview(monthKey: string, db: DatabaseSync = getDb()) {
  const config = getOrgConfig(db);
  const employees = listEmployees(db);
  const holidays = listHolidays(monthKey, db);
  const leaves = listLeaves(db);
  const calendar = buildMonthCalendar(monthKey, holidays);

  return previewNightStaffingOptions({
    calendar,
    employees,
    leaves,
    candidateStaffingValues:
      config.dynamicNightStaffingCandidates.length > 0
        ? config.dynamicNightStaffingCandidates
        : [2, 3, 4, 5],
  });
}

export function generateAndSaveDraftRoster(
  params: {
    monthKey: string;
    overrideNightStaffing?: number;
    overrideNightBlockLength?: number;
    preserveExistingLocks?: boolean;
  },
  actor: string,
  db: DatabaseSync = getDb()
): RosterRecord {
  const config = getOrgConfig(db);
  const employees = listEmployees(db);
  const holidays = listHolidays(params.monthKey, db);
  const leaves = listLeaves(db);
  const prevCtx = getPreviousMonthContext(params.monthKey, db);

  const existingDraft = getLatestRoster(params.monthKey, RosterType.DRAFT, db);
  const lockedAssignments =
    params.preserveExistingLocks && existingDraft
      ? existingDraft.assignments.filter((a) => a.isLocked)
      : [];

  const generated = generateMonthlyDraftRoster({
    monthKey: params.monthKey,
    employees,
    holidays,
    leaves,
    config,
    previousMonthNightRecords: prevCtx.previousMonthNightRecords,
    previousMonthCarryOvers: prevCtx.previousMonthCarryOvers,
    historicalDutyCounts: prevCtx.historicalDutyCounts,
    previousCarryForwardByEmployee: prevCtx.previousCarryForwardByEmployee,
    overrideNightStaffing: params.overrideNightStaffing,
    overrideNightBlockLength: params.overrideNightBlockLength,
    lockedAssignments,
  });

  const nextVersion = existingDraft ? existingDraft.version + 1 : 1;
  const now = new Date().toISOString();

  const nightMeta = {
    formula: `N = (${generated.calendar.daysInMonth} × ${generated.selectedNightStaffing}) ÷ ${generated.nightResult.eligibleCount}`,
    averageN: generated.nightResult.averageN,
    eligibleCount: generated.nightResult.eligibleCount,
    excludedLongLeaveEmployeeIds: generated.nightResult.excludedLongLeaveEmployeeIds,
    candidateEvaluations: generated.nightResult.candidateEvaluations,
    dynamicSAssumptionNote: generated.nightResult.dynamicSAssumptionNote,
    originalSequence: generated.nightResult.originalSequence,
    effectiveSequence: generated.nightResult.effectiveSequence,
    sequenceShiftHistory: generated.nightResult.sequenceShiftHistory,
    targets: generated.nightResult.targets,
  };

  return runInTransaction(db, () => {
    const info = db
      .prepare(
        `INSERT INTO rosters (
          month_key, type, status, version, parent_roster_id,
          selected_night_staffing, morning_staffing, evening_staffing, night_block_length,
          assignments_json, night_meta_json, ledgers_json, conflicts_json,
          created_by, change_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.monthKey,
        RosterType.DRAFT,
        RosterStatus.DRAFT,
        nextVersion,
        existingDraft?.id ?? null,
        generated.selectedNightStaffing,
        config.morningStaffing,
        config.eveningStaffing,
        generated.nightBlockLength,
        JSON.stringify(generated.assignments),
        JSON.stringify(nightMeta),
        JSON.stringify(generated.ledgers),
        JSON.stringify(generated.conflicts),
        actor,
        `Automatic Draft Roster v${nextVersion} generated`,
        now,
        now
      );

    const created = getRosterById(Number(info.lastInsertRowid), db)!;
    writeAuditLog(db, {
      actor,
      action: 'GENERATE_DRAFT_ROSTER',
      entityType: 'ROSTER',
      entityId: String(created.id),
      newValue: {
        monthKey: created.monthKey,
        version: created.version,
        selectedNightStaffing: created.selectedNightStaffing,
        conflictCount: created.conflicts.length,
      },
      reason: created.changeReason,
    });

    return created;
  });
}

/**
 * Saves manual edits to a DRAFT roster or creates a new version of a RUNNING roster.
 * STRICTLY BLOCKS direct modification of an APPROVED MASTER roster (Locked Rule #14).
 */
export function saveRosterAssignments(
  params: {
    rosterId: number;
    assignments: RosterAssignment[];
    reason: string;
    sameDayEmergency?: boolean;
    enforceNoDoAuto?: boolean;
    supervisorOverride?: boolean;
  },
  actor: string,
  db: DatabaseSync = getDb()
): RosterRecord {
  const existing = getRosterById(params.rosterId, db);
  if (!existing) throw new Error('রোস্টার পাওয়া যায়নি।');

  // Locked Rule #14: Approved Master Roster is IMMUTABLE!
  if (existing.type === RosterType.MASTER && existing.status === RosterStatus.APPROVED) {
    throw new Error(
      'IMMUTABLE_MASTER_ROSTER: অনুমোদিত মাস্টার রোস্টার সরাসরি পরিবর্তন করা যাবে না। নতুন সংশোধনী তৈরি করুন অথবা রানিং রোস্টার সম্পাদনা করুন।'
    );
  }

  const config = getOrgConfig(db);
  const employees = listEmployees(db);
  const holidays = listHolidays(existing.monthKey, db);
  const leaves = listLeaves(db);
  const calendar = buildMonthCalendar(existing.monthKey, holidays);
  const prevCtx = getPreviousMonthContext(existing.monthKey, db);

  const processedAssignments = params.enforceNoDoAuto
    ? enforcePostNightNoDoSequence(calendar, params.assignments, prevCtx.previousMonthCarryOvers)
    : params.assignments;

  const ledgers = calculateMonthlyLedgers({
    calendar,
    employees,
    assignments: processedAssignments,
    nightTargets: existing.nightMeta?.targets,
    config,
    previousCarryForwardByEmployee: prevCtx.previousCarryForwardByEmployee,
  });

  const conflicts = validateRoster({
    calendar,
    employees,
    leaves,
    assignments: processedAssignments,
    config,
    selectedNightStaffing: existing.selectedNightStaffing,
    nightTargets: existing.nightMeta?.targets,
    previousMonthCarryOvers: prevCtx.previousMonthCarryOvers,
  });

  const errorConflicts = conflicts.filter((c) => c.severity === 'ERROR');
  if (errorConflicts.length > 0 && !params.supervisorOverride) {
    throw new SupervisorOverrideRequiredError(
      'নিয়ম লঙ্ঘনের সতর্কতা রয়েছে। পরিবর্তন সেভ করতে সুপারভাইজারের পাসওয়ার্ড দিয়ে নিশ্চিত করুন।',
      errorConflicts
    );
  }

  const now = new Date().toISOString();

  return runInTransaction(db, () => {
    if (params.supervisorOverride && errorConflicts.length > 0) {
      writeAuditLog(db, {
        actor,
        action: 'SUPERVISOR_RULE_OVERRIDE',
        entityType: 'ROSTER',
        entityId: String(existing.id),
        newValue: {
          overriddenCodes: errorConflicts.map((c) => c.code),
          conflictCount: errorConflicts.length,
        },
        reason: params.reason,
      });
    }

    if (existing.type === RosterType.DRAFT) {
      db.prepare(
        `UPDATE rosters SET
          assignments_json = ?,
          ledgers_json = ?,
          conflicts_json = ?,
          change_reason = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        JSON.stringify(processedAssignments),
        JSON.stringify(ledgers),
        JSON.stringify(conflicts),
        params.reason,
        now,
        existing.id
      );

      writeAuditLog(db, {
        actor,
        action: 'UPDATE_DRAFT_ROSTER',
        entityType: 'ROSTER',
        entityId: String(existing.id),
        previousValue: { conflictCount: existing.conflicts.length },
        newValue: { conflictCount: conflicts.length, supervisorOverride: Boolean(params.supervisorOverride) },
        reason: params.reason,
      });

      return getRosterById(existing.id, db)!;
    }

    // Locked Rule #15: Running Roster is VERSIONED (creates a new version row and records cell diffs)
    const nextVersion = existing.version + 1;
    db.prepare('UPDATE rosters SET status = ?, updated_at = ? WHERE id = ?').run(
      RosterStatus.SUPERSEDED,
      now,
      existing.id
    );

    const info = db
      .prepare(
        `INSERT INTO rosters (
          month_key, type, status, version, parent_roster_id,
          selected_night_staffing, morning_staffing, evening_staffing, night_block_length,
          assignments_json, night_meta_json, ledgers_json, conflicts_json,
          created_by, change_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        existing.monthKey,
        RosterType.RUNNING,
        RosterStatus.ACTIVE,
        nextVersion,
        existing.parentRosterId ?? existing.id,
        existing.selectedNightStaffing,
        existing.morningStaffing,
        existing.eveningStaffing,
        existing.nightBlockLength,
        JSON.stringify(processedAssignments),
        existing.nightMeta ? JSON.stringify(existing.nightMeta) : null,
        JSON.stringify(ledgers),
        JSON.stringify(conflicts),
        actor,
        params.reason,
        now,
        now
      );

    const newRosterId = Number(info.lastInsertRowid);

    // Record cell-level change history
    const prevMap = new Map(existing.assignments.map((a) => [`${a.date}|${a.employeeId}`, a]));
    const insertDiff = db.prepare(
      `INSERT INTO roster_cell_changes (
        roster_id, month_key, date, employee_id, previous_status, new_status,
        previous_secondary_shift, new_secondary_shift, reason, same_day_emergency, changed_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    let changedCount = 0;
    for (const a of processedAssignments) {
      const prev = prevMap.get(`${a.date}|${a.employeeId}`);
      if (
        !prev ||
        prev.status !== a.status ||
        (prev.secondaryShift ?? null) !== (a.secondaryShift ?? null)
      ) {
        insertDiff.run(
          newRosterId,
          existing.monthKey,
          a.date,
          a.employeeId,
          prev?.status ?? CellStatus.UNASSIGNED,
          a.status,
          prev?.secondaryShift ?? null,
          a.secondaryShift ?? null,
          params.reason,
          params.sameDayEmergency ? 1 : 0,
          actor,
          now
        );
        changedCount += 1;
      }
    }

    writeAuditLog(db, {
      actor,
      action: 'UPDATE_RUNNING_ROSTER_VERSION',
      entityType: 'ROSTER',
      entityId: String(newRosterId),
      previousValue: { version: existing.version, rosterId: existing.id },
      newValue: { version: nextVersion, changedCount, sameDayEmergency: Boolean(params.sameDayEmergency) },
      reason: params.reason,
    });

    return getRosterById(newRosterId, db)!;
  });
}

/**
 * Approves a Draft Roster into an Immutable Master Snapshot (Section 12.1, Locked Rule #14)
 * and automatically initializes the Operational Running Roster v1 if none exists yet.
 */
export function approveDraftAsMaster(
  params: { draftRosterId: number; reason: string; allowWithWarnings?: boolean; supervisorOverride?: boolean },
  actor: string,
  db: DatabaseSync = getDb()
): { master: RosterRecord; running: RosterRecord } {
  const draft = getRosterById(params.draftRosterId, db);
  if (!draft || draft.type !== RosterType.DRAFT) {
    throw new Error('শুধুমাত্র খসড়া রোস্টার মাস্টার হিসেবে অনুমোদন করা যাবে।');
  }

  const errorConflicts = draft.conflicts.filter((c) => c.severity === 'ERROR');
  if (errorConflicts.length > 0 && !params.supervisorOverride) {
    throw new SupervisorOverrideRequiredError(
      'খসড়া রোস্টারে নিয়ম লঙ্ঘনের সতর্কতা রয়েছে। অনুমোদন করতে সুপারভাইজারের পাসওয়ার্ড দিয়ে নিশ্চিত করুন।',
      errorConflicts
    );
  }

  const existingMaster = getLatestRoster(draft.monthKey, RosterType.MASTER, db);
  const nextMasterVersion = existingMaster ? existingMaster.version + 1 : 1;
  const now = new Date().toISOString();

  return runInTransaction(db, () => {
    if (existingMaster) {
      db.prepare('UPDATE rosters SET status = ?, updated_at = ? WHERE id = ?').run(
        RosterStatus.SUPERSEDED,
        now,
        existingMaster.id
      );
    }

    const masterInfo = db
      .prepare(
        `INSERT INTO rosters (
          month_key, type, status, version, parent_roster_id,
          selected_night_staffing, morning_staffing, evening_staffing, night_block_length,
          assignments_json, night_meta_json, ledgers_json, conflicts_json,
          created_by, approved_by, approved_at, change_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        draft.monthKey,
        RosterType.MASTER,
        RosterStatus.APPROVED,
        nextMasterVersion,
        existingMaster?.id ?? draft.id,
        draft.selectedNightStaffing,
        draft.morningStaffing,
        draft.eveningStaffing,
        draft.nightBlockLength,
        JSON.stringify(draft.assignments),
        draft.nightMeta ? JSON.stringify(draft.nightMeta) : null,
        JSON.stringify(draft.ledgers),
        JSON.stringify(draft.conflicts),
        draft.createdBy,
        actor,
        now,
        params.reason,
        now,
        now
      );

    const masterId = Number(masterInfo.lastInsertRowid);

    // Create / branch Operational Running Roster from Approved Master
    const existingRunning = getLatestRoster(draft.monthKey, RosterType.RUNNING, db);
    const nextRunningVersion = existingRunning ? existingRunning.version + 1 : 1;
    if (existingRunning) {
      db.prepare('UPDATE rosters SET status = ?, updated_at = ? WHERE id = ?').run(
        RosterStatus.SUPERSEDED,
        now,
        existingRunning.id
      );
    }

    const runningInfo = db
      .prepare(
        `INSERT INTO rosters (
          month_key, type, status, version, parent_roster_id,
          selected_night_staffing, morning_staffing, evening_staffing, night_block_length,
          assignments_json, night_meta_json, ledgers_json, conflicts_json,
          created_by, change_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        draft.monthKey,
        RosterType.RUNNING,
        RosterStatus.ACTIVE,
        nextRunningVersion,
        masterId,
        draft.selectedNightStaffing,
        draft.morningStaffing,
        draft.eveningStaffing,
        draft.nightBlockLength,
        JSON.stringify(draft.assignments),
        draft.nightMeta ? JSON.stringify(draft.nightMeta) : null,
        JSON.stringify(draft.ledgers),
        JSON.stringify(draft.conflicts),
        actor,
        `Initialized Running Roster v${nextRunningVersion} from Approved Master v${nextMasterVersion}`,
        now,
        now
      );

    const master = getRosterById(masterId, db)!;
    const running = getRosterById(Number(runningInfo.lastInsertRowid), db)!;

    writeAuditLog(db, {
      actor,
      action: 'APPROVE_MASTER_ROSTER',
      entityType: 'ROSTER',
      entityId: String(master.id),
      previousValue: existingMaster ? { masterVersion: existingMaster.version } : null,
      newValue: {
        monthKey: master.monthKey,
        masterVersion: master.version,
        runningVersion: running.version,
      },
      reason: params.reason,
    });

    return { master, running };
  });
}

/**
 * Creates a new editable Draft Revision cloned from an Approved Master (Section 12.1)
 * so the Approved Master remains strictly immutable.
 */
export function createDraftRevisionFromMaster(
  masterRosterId: number,
  reason: string,
  actor: string,
  db: DatabaseSync = getDb()
): RosterRecord {
  const master = getRosterById(masterRosterId, db);
  if (!master || master.type !== RosterType.MASTER) {
    throw new Error('Master Roster not found.');
  }
  const latestDraft = getLatestRoster(master.monthKey, RosterType.DRAFT, db);
  const nextVersion = latestDraft ? latestDraft.version + 1 : 1;
  const now = new Date().toISOString();

  return runInTransaction(db, () => {
    const info = db
      .prepare(
        `INSERT INTO rosters (
          month_key, type, status, version, parent_roster_id,
          selected_night_staffing, morning_staffing, evening_staffing, night_block_length,
          assignments_json, night_meta_json, ledgers_json, conflicts_json,
          created_by, change_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        master.monthKey,
        RosterType.DRAFT,
        RosterStatus.DRAFT,
        nextVersion,
        master.id,
        master.selectedNightStaffing,
        master.morningStaffing,
        master.eveningStaffing,
        master.nightBlockLength,
        JSON.stringify(master.assignments),
        master.nightMeta ? JSON.stringify(master.nightMeta) : null,
        JSON.stringify(master.ledgers),
        JSON.stringify(master.conflicts),
        actor,
        `Draft revision cloned from Master v${master.version}: ${reason}`,
        now,
        now
      );

    const created = getRosterById(Number(info.lastInsertRowid), db)!;
    writeAuditLog(db, {
      actor,
      action: 'CREATE_MASTER_REVISION_DRAFT',
      entityType: 'ROSTER',
      entityId: String(created.id),
      previousValue: { masterId: master.id, masterVersion: master.version },
      newValue: { draftId: created.id, draftVersion: created.version },
      reason,
    });
    return created;
  });
}

/* ---------- Smart Shuffle Preview & Apply ---------- */

export function previewSmartShuffle(
  rosterId: number,
  request: ShuffleRequest,
  db: DatabaseSync = getDb()
) {
  const roster = getRosterById(rosterId, db);
  if (!roster) throw new Error('Roster not found.');
  if (roster.type === RosterType.MASTER && roster.status === RosterStatus.APPROVED) {
    throw new Error('Approved Master Roster is immutable and cannot be shuffled directly.');
  }
  const config = getOrgConfig(db);
  const employees = listEmployees(db);
  const holidays = listHolidays(roster.monthKey, db);
  const leaves = listLeaves(db);
  const calendar = buildMonthCalendar(roster.monthKey, holidays);

  return executeSmartShuffle({
    request,
    calendar,
    employees,
    leaves,
    assignments: roster.assignments,
    config,
    selectedNightStaffing: roster.selectedNightStaffing,
    nightTargets: roster.nightMeta?.targets,
  });
}

/* ---------- Duty Exchange & Replacement ---------- */

export function executeDutyExchange(
  params: {
    rosterId: number;
    date: string;
    shift: ShiftCode;
    originalEmployeeId: number;
    replacementEmployeeId: number;
    reason: string;
    sameDayEmergency?: boolean;
    allowDoubleDutyConfirm?: boolean;
    supervisorOverride?: boolean;
  },
  actor: string,
  db: DatabaseSync = getDb()
): {
  valid: boolean;
  requiresDoubleDutyConfirmation: boolean;
  requiresSupervisorOverride?: boolean;
  errors: ConflictItem[];
  warnings: ConflictItem[];
  updatedRoster?: RosterRecord;
  exchangeRecord?: DutyExchangeRecord;
} {
  const roster = getRosterById(params.rosterId, db);
  if (!roster) throw new Error('রোস্টার পাওয়া যায়নি।');
  if (roster.type === RosterType.MASTER && roster.status === RosterStatus.APPROVED) {
    throw new Error('অনুমোদিত মাস্টার রোস্টার সরাসরি বদলানো যাবে না। রানিং রোস্টারে বদলি করুন।');
  }

  const config = getOrgConfig(db);
  const employees = listEmployees(db);
  const holidays = listHolidays(roster.monthKey, db);
  const leaves = listLeaves(db);
  const calendar = buildMonthCalendar(roster.monthKey, holidays);
  const prevCtx = getPreviousMonthContext(roster.monthKey, db);

  const sim = validateAndApplyReplacement({
    calendar,
    employees,
    leaves,
    assignments: roster.assignments,
    config,
    selectedNightStaffing: roster.selectedNightStaffing,
    nightTargets: roster.nightMeta?.targets,
    previousMonthCarryOvers: prevCtx.previousMonthCarryOvers,
    date: params.date,
    shift: params.shift,
    originalEmployeeId: params.originalEmployeeId,
    replacementEmployeeId: params.replacementEmployeeId,
    allowDoubleDutyConfirm: params.allowDoubleDutyConfirm,
    supervisorOverride: params.supervisorOverride,
  });

  if (!sim.valid) {
    return {
      valid: false,
      requiresDoubleDutyConfirmation: sim.requiresDoubleDutyConfirmation,
      requiresSupervisorOverride: sim.errors.length > 0 || sim.requiresDoubleDutyConfirmation,
      errors: sim.errors,
      warnings: sim.warnings,
    };
  }

  const updatedRoster = saveRosterAssignments(
    {
      rosterId: roster.id,
      assignments: sim.updatedAssignments,
      reason: `ডিউটি বদলি (${params.shift} - ${params.date}): ${params.reason}`,
      sameDayEmergency: params.sameDayEmergency,
      supervisorOverride: params.supervisorOverride || sim.errors.length > 0,
    },
    actor,
    db
  );

  const now = new Date().toISOString();
  const exchangeInfo = db
    .prepare(
      `INSERT INTO duty_exchanges (
        roster_id, month_key, date, shift, original_employee_id, replacement_employee_id,
        reason, same_day_emergency, used_double_duty_override, actor, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      updatedRoster.id,
      updatedRoster.monthKey,
      params.date,
      params.shift,
      params.originalEmployeeId,
      params.replacementEmployeeId,
      params.reason,
      params.sameDayEmergency ? 1 : 0,
      params.allowDoubleDutyConfirm && sim.requiresDoubleDutyConfirmation ? 1 : 0,
      actor,
      now
    );

  const exchangeRecord: DutyExchangeRecord = {
    id: Number(exchangeInfo.lastInsertRowid),
    rosterId: updatedRoster.id,
    monthKey: updatedRoster.monthKey,
    date: params.date,
    shift: params.shift,
    originalEmployeeId: params.originalEmployeeId,
    replacementEmployeeId: params.replacementEmployeeId,
    reason: params.reason,
    sameDayEmergency: Boolean(params.sameDayEmergency),
    usedDoubleDutyOverride: Boolean(params.allowDoubleDutyConfirm && sim.requiresDoubleDutyConfirmation),
    actor,
    createdAt: now,
  };

  writeAuditLog(db, {
    actor,
    action: 'DUTY_EXCHANGE_REPLACEMENT',
    entityType: 'DUTY_EXCHANGE',
    entityId: String(exchangeRecord.id),
    newValue: exchangeRecord,
    reason: params.reason,
  });

  return {
    valid: true,
    requiresDoubleDutyConfirmation: sim.requiresDoubleDutyConfirmation,
    errors: [],
    warnings: sim.warnings,
    updatedRoster,
    exchangeRecord,
  };
}

export function listDutyExchanges(monthKey?: string, db: DatabaseSync = getDb()): DutyExchangeRecord[] {
  const rows = (
    monthKey
      ? db.prepare('SELECT * FROM duty_exchanges WHERE month_key = ? ORDER BY id DESC').all(monthKey)
      : db.prepare('SELECT * FROM duty_exchanges ORDER BY id DESC LIMIT 100').all()
  ) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: Number(r.id),
    rosterId: Number(r.roster_id),
    monthKey: String(r.month_key),
    date: String(r.date),
    shift: String(r.shift) as ShiftCode,
    originalEmployeeId: Number(r.original_employee_id),
    replacementEmployeeId: Number(r.replacement_employee_id),
    reason: String(r.reason),
    sameDayEmergency: Boolean(r.same_day_emergency),
    usedDoubleDutyOverride: Boolean(r.used_double_duty_override),
    actor: String(r.actor),
    createdAt: String(r.created_at),
  }));
}

export function getMasterVsRunningComparison(
  monthKey: string,
  db: DatabaseSync = getDb()
): RosterComparisonRow[] {
  const master = getLatestRoster(monthKey, RosterType.MASTER, db);
  const running = getLatestRoster(monthKey, RosterType.RUNNING, db);
  if (!master || !running) return [];

  const employees = listEmployees(db);
  const changeRows = db
    .prepare('SELECT * FROM roster_cell_changes WHERE month_key = ? ORDER BY id ASC')
    .all(monthKey) as Record<string, unknown>[];

  const changeLogByCell = new Map<
    string,
    { reason: string; changedBy: string; timestamp: string; sameDayEmergency: boolean }
  >();
  for (const r of changeRows) {
    changeLogByCell.set(`${r.date}|${r.employee_id}`, {
      reason: String(r.reason),
      changedBy: String(r.changed_by),
      timestamp: String(r.created_at),
      sameDayEmergency: Boolean(r.same_day_emergency),
    });
  }

  return compareMasterVsRunning({
    masterAssignments: master.assignments,
    runningAssignments: running.assignments,
    employees,
    changeLogByCell,
    fallbackActor: running.createdBy,
    fallbackTimestamp: running.updatedAt,
  });
}

export function getAvailabilityForDate(
  monthKey: string,
  date: string,
  rosterType: RosterType = RosterType.RUNNING,
  shiftNeeded?: ShiftCode,
  db: DatabaseSync = getDb()
) {
  const roster =
    getLatestRoster(monthKey, rosterType, db) ??
    getLatestRoster(monthKey, RosterType.MASTER, db) ??
    getLatestRoster(monthKey, RosterType.DRAFT, db);

  const employees = listEmployees(db);
  const leaves = listLeaves(db);
  const holidays = listHolidays(monthKey, db);
  const calendar = buildMonthCalendar(monthKey, holidays);
  const prevCtx = getPreviousMonthContext(monthKey, db);

  return getAvailabilitySuggestionsForDate({
    date,
    employees,
    assignments: roster?.assignments ?? [],
    leaves,
    shiftNeeded,
    previousMonthCarryOvers: prevCtx.previousMonthCarryOvers,
    calendar,
  });
}

/* ---------- Backup & Recovery (Section 17.4) ---------- */

export interface SystemBackupBundle {
  schemaVersion: number;
  exportedAt: string;
  exportedBy: string;
  checksumSha256: string;
  data: {
    orgConfig: Record<string, unknown>[];
    employees: Record<string, unknown>[];
    govtHolidays: Record<string, unknown>[];
    leaveTraining: Record<string, unknown>[];
    personalReservedDoEntries: Record<string, unknown>[];
    rosters: Record<string, unknown>[];
    rosterCellChanges: Record<string, unknown>[];
    dutyExchanges: Record<string, unknown>[];
    auditLogs: Record<string, unknown>[];
  };
}

function computeBackupChecksum(data: SystemBackupBundle['data']): string {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

/**
 * Exports full operational database snapshot (excluding admin password hashes for security!).
 */
export function exportBackupBundle(actor: string, db: DatabaseSync = getDb()): SystemBackupBundle {
  const data: SystemBackupBundle['data'] = {
    orgConfig: db.prepare('SELECT * FROM org_config').all() as Record<string, unknown>[],
    employees: db.prepare('SELECT * FROM employees ORDER BY id ASC').all() as Record<string, unknown>[],
    govtHolidays: db.prepare('SELECT * FROM govt_holidays ORDER BY id ASC').all() as Record<string, unknown>[],
    leaveTraining: db.prepare('SELECT * FROM leave_training ORDER BY id ASC').all() as Record<string, unknown>[],
    personalReservedDoEntries: db
      .prepare('SELECT * FROM personal_reserved_do_entries ORDER BY id ASC')
      .all() as Record<string, unknown>[],
    rosters: db.prepare('SELECT * FROM rosters ORDER BY id ASC').all() as Record<string, unknown>[],
    rosterCellChanges: db
      .prepare('SELECT * FROM roster_cell_changes ORDER BY id ASC')
      .all() as Record<string, unknown>[],
    dutyExchanges: db.prepare('SELECT * FROM duty_exchanges ORDER BY id ASC').all() as Record<string, unknown>[],
    auditLogs: db.prepare('SELECT * FROM audit_logs ORDER BY id ASC').all() as Record<string, unknown>[],
  };

  const checksumSha256 = computeBackupChecksum(data);

  writeAuditLog(db, {
    actor,
    action: 'EXPORT_BACKUP',
    entityType: 'BACKUP',
    entityId: checksumSha256.slice(0, 12),
    newValue: {
      employees: data.employees.length,
      rosters: data.rosters.length,
      auditLogs: data.auditLogs.length,
    },
    reason: 'Admin exported validated system backup',
  });

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    exportedBy: actor,
    checksumSha256,
    data,
  };
}

export function validateBackupBundle(bundle: SystemBackupBundle): { valid: boolean; error?: string } {
  if (!bundle || typeof bundle !== 'object' || bundle.schemaVersion !== 1 || !bundle.data) {
    return { valid: false, error: 'Invalid backup bundle structure or unsupported schema version.' };
  }
  const computed = computeBackupChecksum(bundle.data);
  if (computed !== bundle.checksumSha256) {
    return {
      valid: false,
      error: 'Backup integrity verification failed (SHA-256 checksum mismatch). Restore aborted.',
    };
  }
  if (!Array.isArray(bundle.data.employees) || !Array.isArray(bundle.data.rosters)) {
    return { valid: false, error: 'Backup data missing required employees or rosters arrays.' };
  }
  return { valid: true };
}

/**
 * Restores a validated backup atomically inside a single SQLite transaction.
 * Admin credentials are NEVER overwritten by backup restore.
 * If any error occurs, the entire transaction rolls back cleanly with zero partial updates.
 */
export function restoreBackupBundle(
  bundle: SystemBackupBundle,
  actor: string,
  db: DatabaseSync = getDb()
): { restoredEmployees: number; restoredRosters: number; restoredHolidays: number } {
  const check = validateBackupBundle(bundle);
  if (!check.valid) {
    throw new Error(check.error);
  }

  return runInTransaction(db, () => {
    // Delete in FK-safe order (never touching admin_credentials or schema_migrations)
    db.exec(`
      DELETE FROM duty_exchanges;
      DELETE FROM roster_cell_changes;
      DELETE FROM rosters;
      DELETE FROM personal_reserved_do_entries;
      DELETE FROM leave_training;
      DELETE FROM govt_holidays;
      DELETE FROM employees;
      DELETE FROM audit_logs;
    `);

    if (bundle.data.orgConfig.length > 0) {
      const c = bundle.data.orgConfig[0];
      db.prepare(
        `UPDATE org_config SET
          org_name = ?, morning_staffing = ?, evening_staffing = ?, default_night_staffing = ?,
          dynamic_night_candidates_json = ?, night_block_length = ?, monthly_do_carry_forward_mode = ?,
          general_duty_balance_strategy = ?, allow_admin_confirmed_double_duty = ?,
          master_deadline_day = ?, updated_at = ?
         WHERE id = 1`
      ).run(
        String(c.org_name),
        Number(c.morning_staffing),
        Number(c.evening_staffing),
        Number(c.default_night_staffing),
        String(c.dynamic_night_candidates_json),
        Number(c.night_block_length),
        String(c.monthly_do_carry_forward_mode),
        String(c.general_duty_balance_strategy),
        Number(c.allow_admin_confirmed_double_duty),
        Number(c.master_deadline_day),
        String(c.updated_at)
      );
    }

    const insEmp = db.prepare(
      `INSERT INTO employees (
        id, employee_code, name, designation, department, is_active, duty_eligible,
        night_duty_eligible, initial_monthly_do_balance, personal_reserved_do_balance,
        night_sequence_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const e of bundle.data.employees) {
      insEmp.run(
        Number(e.id),
        String(e.employee_code),
        String(e.name),
        String(e.designation ?? ''),
        String(e.department ?? ''),
        Number(e.is_active),
        Number(e.duty_eligible),
        Number(e.night_duty_eligible),
        Number(e.initial_monthly_do_balance ?? 0),
        Number(e.personal_reserved_do_balance ?? 0),
        Number(e.night_sequence_order ?? 1),
        String(e.created_at),
        String(e.updated_at)
      );
    }

    const insHol = db.prepare(
      'INSERT INTO govt_holidays (id, date, name, description, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    for (const h of bundle.data.govtHolidays) {
      insHol.run(Number(h.id), String(h.date), String(h.name), String(h.description ?? ''), String(h.created_at));
    }

    const insLeave = db.prepare(
      `INSERT INTO leave_training (id, employee_id, type, start_date, end_date, blocks_all_duty, blocks_night_duty, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const l of bundle.data.leaveTraining) {
      insLeave.run(
        Number(l.id),
        Number(l.employee_id),
        String(l.type),
        String(l.start_date),
        String(l.end_date),
        Number(l.blocks_all_duty),
        Number(l.blocks_night_duty),
        String(l.notes ?? ''),
        String(l.created_at)
      );
    }

    const insResDo = db.prepare(
      `INSERT INTO personal_reserved_do_entries (id, employee_id, date, delta, entry_type, reason, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of bundle.data.personalReservedDoEntries) {
      insResDo.run(
        Number(p.id),
        Number(p.employee_id),
        String(p.date),
        Number(p.delta),
        String(p.entry_type),
        String(p.reason),
        String(p.recorded_by),
        String(p.created_at)
      );
    }

    const insRos = db.prepare(
      `INSERT INTO rosters (
        id, month_key, type, status, version, parent_roster_id,
        selected_night_staffing, morning_staffing, evening_staffing, night_block_length,
        assignments_json, night_meta_json, ledgers_json, conflicts_json,
        created_by, approved_by, approved_at, change_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of bundle.data.rosters) {
      insRos.run(
        Number(r.id),
        String(r.month_key),
        String(r.type),
        String(r.status),
        Number(r.version),
        r.parent_roster_id !== null && r.parent_roster_id !== undefined ? Number(r.parent_roster_id) : null,
        Number(r.selected_night_staffing),
        Number(r.morning_staffing),
        Number(r.evening_staffing),
        Number(r.night_block_length),
        String(r.assignments_json),
        r.night_meta_json ? String(r.night_meta_json) : null,
        String(r.ledgers_json),
        String(r.conflicts_json),
        String(r.created_by),
        r.approved_by ? String(r.approved_by) : null,
        r.approved_at ? String(r.approved_at) : null,
        r.change_reason ? String(r.change_reason) : null,
        String(r.created_at),
        String(r.updated_at)
      );
    }

    const insDiff = db.prepare(
      `INSERT INTO roster_cell_changes (
        id, roster_id, month_key, date, employee_id, previous_status, new_status,
        previous_secondary_shift, new_secondary_shift, reason, same_day_emergency, changed_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const c of bundle.data.rosterCellChanges) {
      insDiff.run(
        Number(c.id),
        Number(c.roster_id),
        String(c.month_key),
        String(c.date),
        Number(c.employee_id),
        String(c.previous_status),
        String(c.new_status),
        c.previous_secondary_shift ? String(c.previous_secondary_shift) : null,
        c.new_secondary_shift ? String(c.new_secondary_shift) : null,
        String(c.reason),
        Number(c.same_day_emergency),
        String(c.changed_by),
        String(c.created_at)
      );
    }

    const insEx = db.prepare(
      `INSERT INTO duty_exchanges (
        id, roster_id, month_key, date, shift, original_employee_id, replacement_employee_id,
        reason, same_day_emergency, used_double_duty_override, actor, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const x of bundle.data.dutyExchanges) {
      insEx.run(
        Number(x.id),
        Number(x.roster_id),
        String(x.month_key),
        String(x.date),
        String(x.shift),
        Number(x.original_employee_id),
        Number(x.replacement_employee_id),
        String(x.reason),
        Number(x.same_day_emergency),
        Number(x.used_double_duty_override),
        String(x.actor),
        String(x.created_at)
      );
    }

    const insAudit = db.prepare(
      `INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, previous_value, new_value, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const a of bundle.data.auditLogs) {
      insAudit.run(
        Number(a.id),
        String(a.actor),
        String(a.action),
        String(a.entity_type),
        String(a.entity_id),
        a.previous_value ? String(a.previous_value) : null,
        a.new_value ? String(a.new_value) : null,
        a.reason ? String(a.reason) : null,
        String(a.created_at)
      );
    }

    writeAuditLog(db, {
      actor,
      action: 'RESTORE_BACKUP',
      entityType: 'BACKUP',
      entityId: bundle.checksumSha256.slice(0, 12),
      newValue: {
        restoredEmployees: bundle.data.employees.length,
        restoredRosters: bundle.data.rosters.length,
        restoredHolidays: bundle.data.govtHolidays.length,
      },
      reason: `Restored verified backup from ${bundle.exportedAt}`,
    });

    return {
      restoredEmployees: bundle.data.employees.length,
      restoredRosters: bundle.data.rosters.length,
      restoredHolidays: bundle.data.govtHolidays.length,
    };
  });
}
