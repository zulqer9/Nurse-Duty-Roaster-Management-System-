/**
 * SQLite Persistence Layer (Node.js built-in node:sqlite)
 * Single-Department Nursing Edition:
 *  - Hardcoded single department: "নার্সিং"
 *  - Consecutive Night Blocks + Cross-Month N/o -> D/o Carry-Over
 *  - Same-date Friday + Govt Holiday = 1 D/o
 *  - Authentic Bengali Nursing Officer sample dataset for immediate use
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { generateMonthlyDraftRoster } from '../domain/roster-generation';
import { extractPreviousMonthCarryOvers } from '../domain/night-duty';
import {
  CellStatus,
  DEFAULT_ORG_NAME_BN,
  Employee,
  GovtHoliday,
  LeaveTrainingRecord,
  LeaveType,
  OrganizationConfig,
  RosterStatus,
  RosterType,
  SINGLE_DEPARTMENT,
} from '../domain/types';
import {
  buildMonthCalendar,
  formatMonthKey,
  getNextMonthKey,
  getPreviousMonthKey,
} from '../domain/calendar';

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

function resolveDbPath(): string {
  const configured = process.env.DATABASE_PATH?.trim();
  if (configured === ':memory:') return ':memory:';
  const rel = configured || './data/roster.sqlite';
  const abs = path.isAbsolute(rel) ? rel : path.resolve(process.cwd(), rel);
  const dir = path.dirname(abs);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return abs;
}

export function getDb(customPath?: string): DatabaseSync {
  const targetPath = customPath ?? resolveDbPath();
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  runMigrations(db);
  if (targetPath !== ':memory:') {
    seedInitialSyntheticDataIfEmpty(db);
  }
  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

export function createIsolatedMemoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db);
  return db;
}

export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied1 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(1) as { version: number } | undefined;

  if (!applied1) {
    runInTransaction(db, () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_credentials (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          username TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          salt TEXT NOT NULL,
          claimed_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS org_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          org_name TEXT NOT NULL,
          morning_staffing INTEGER NOT NULL DEFAULT 6,
          evening_staffing INTEGER NOT NULL DEFAULT 3,
          default_night_staffing INTEGER NOT NULL DEFAULT 3,
          dynamic_night_candidates_json TEXT NOT NULL DEFAULT '[2,3,4,5]',
          night_block_length INTEGER NOT NULL DEFAULT 4,
          monthly_do_carry_forward_mode TEXT NOT NULL DEFAULT 'CARRY_FORWARD_ENABLED',
          general_duty_balance_strategy TEXT NOT NULL DEFAULT 'SHIFT_AND_TOTAL_EQUITY',
          allow_admin_confirmed_double_duty INTEGER NOT NULL DEFAULT 0,
          master_deadline_day INTEGER NOT NULL DEFAULT 20,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS employees (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          designation TEXT NOT NULL DEFAULT 'সিনিয়র স্টাফ নার্স',
          department TEXT NOT NULL DEFAULT 'নার্সিং',
          is_active INTEGER NOT NULL DEFAULT 1,
          duty_eligible INTEGER NOT NULL DEFAULT 1,
          night_duty_eligible INTEGER NOT NULL DEFAULT 1,
          initial_monthly_do_balance INTEGER NOT NULL DEFAULT 0,
          personal_reserved_do_balance INTEGER NOT NULL DEFAULT 0,
          night_sequence_order INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS govt_holidays (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          date TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT DEFAULT '',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_govt_holidays_date ON govt_holidays(date);

        CREATE TABLE IF NOT EXISTS leave_training (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_id INTEGER NOT NULL REFERENCES employees(id),
          type TEXT NOT NULL,
          start_date TEXT NOT NULL,
          end_date TEXT NOT NULL,
          blocks_all_duty INTEGER NOT NULL DEFAULT 1,
          blocks_night_duty INTEGER NOT NULL DEFAULT 1,
          notes TEXT DEFAULT '',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_leave_training_emp ON leave_training(employee_id);

        CREATE TABLE IF NOT EXISTS personal_reserved_do_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_id INTEGER NOT NULL REFERENCES employees(id),
          date TEXT NOT NULL,
          delta INTEGER NOT NULL,
          entry_type TEXT NOT NULL,
          reason TEXT NOT NULL,
          recorded_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_reserved_do_emp ON personal_reserved_do_entries(employee_id);

        CREATE TABLE IF NOT EXISTS rosters (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          month_key TEXT NOT NULL,
          type TEXT NOT NULL,
          status TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          parent_roster_id INTEGER REFERENCES rosters(id),
          selected_night_staffing INTEGER NOT NULL,
          morning_staffing INTEGER NOT NULL,
          evening_staffing INTEGER NOT NULL,
          night_block_length INTEGER NOT NULL DEFAULT 4,
          assignments_json TEXT NOT NULL,
          night_meta_json TEXT,
          ledgers_json TEXT NOT NULL,
          conflicts_json TEXT NOT NULL,
          created_by TEXT NOT NULL,
          approved_by TEXT,
          approved_at TEXT,
          change_reason TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_rosters_month_type ON rosters(month_key, type, version);

        CREATE TABLE IF NOT EXISTS roster_cell_changes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          roster_id INTEGER NOT NULL REFERENCES rosters(id),
          month_key TEXT NOT NULL,
          date TEXT NOT NULL,
          employee_id INTEGER NOT NULL REFERENCES employees(id),
          previous_status TEXT NOT NULL,
          new_status TEXT NOT NULL,
          previous_secondary_shift TEXT,
          new_secondary_shift TEXT,
          reason TEXT NOT NULL,
          same_day_emergency INTEGER NOT NULL DEFAULT 0,
          changed_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_cell_changes_month ON roster_cell_changes(month_key);

        CREATE TABLE IF NOT EXISTS duty_exchanges (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          roster_id INTEGER NOT NULL REFERENCES rosters(id),
          month_key TEXT NOT NULL,
          date TEXT NOT NULL,
          shift TEXT NOT NULL,
          original_employee_id INTEGER NOT NULL REFERENCES employees(id),
          replacement_employee_id INTEGER NOT NULL REFERENCES employees(id),
          reason TEXT NOT NULL,
          same_day_emergency INTEGER NOT NULL DEFAULT 0,
          used_double_duty_override INTEGER NOT NULL DEFAULT 0,
          actor TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          actor TEXT NOT NULL,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          previous_value TEXT,
          new_value TEXT,
          reason TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
      `);

      const now = new Date().toISOString();
      db.prepare(
        `INSERT OR IGNORE INTO org_config (
          id, org_name, morning_staffing, evening_staffing, default_night_staffing,
          dynamic_night_candidates_json, night_block_length, monthly_do_carry_forward_mode,
          general_duty_balance_strategy, allow_admin_confirmed_double_duty, master_deadline_day, updated_at
        ) VALUES (1, ?, 6, 3, 3, '[2,3,4,5]', 4, 'CARRY_FORWARD_ENABLED', 'SHIFT_AND_TOTAL_EQUITY', 0, 20, ?)`
      ).run(DEFAULT_ORG_NAME_BN, now);

      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(1, 'initial_duty_roster_schema', now);
    });
  }

  // Migration v2: Upgrade legacy multi-department English defaults/seed to Single-Department Bengali Nursing
  const applied2 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(2) as { version: number } | undefined;

  if (!applied2) {
    const now = new Date().toISOString();
    runInTransaction(db, () => {
      // Lock all employees to single department "নার্সিং"
      db.prepare('UPDATE employees SET department = ?').run(SINGLE_DEPARTMENT);

      // Update default English org_name and Night candidates
      const cfg = db.prepare('SELECT org_name, dynamic_night_candidates_json FROM org_config WHERE id = 1').get() as
        | { org_name: string; dynamic_night_candidates_json: string }
        | undefined;
      if (cfg && cfg.org_name === 'Central Operations Division') {
        db.prepare(
          `UPDATE org_config SET
            org_name = ?,
            morning_staffing = 6,
            dynamic_night_candidates_json = '[2,3,4,5]',
            night_block_length = 4,
            monthly_do_carry_forward_mode = 'CARRY_FORWARD_ENABLED',
            updated_at = ?
           WHERE id = 1`
        ).run(DEFAULT_ORG_NAME_BN, now);
      }

      // If database still contains the untouched legacy English synthetic seed, replace cleanly with Bengali Nursing seed
      const legacySeedEmp = db
        .prepare("SELECT id FROM employees WHERE employee_code = 'EMP-101' AND name = 'Md. Rafiqul Islam'")
        .get() as { id: number } | undefined;
      const userAuditCount = db
        .prepare("SELECT COUNT(*) as cnt FROM audit_logs WHERE actor != 'System Seed'")
        .get() as { cnt: number };

      if (legacySeedEmp && userAuditCount.cnt === 0) {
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
      }

      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(2, 'single_nursing_dept_bengali_v2', now);
    });
  }
}

function seedInitialSyntheticDataIfEmpty(db: DatabaseSync): void {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM employees').get() as { cnt: number };
  if (row.cnt > 0) return;

  const now = new Date().toISOString();
  const today = new Date();
  const currentMonthKey = formatMonthKey(today.getUTCFullYear(), today.getUTCMonth() + 1);
  const prevMonthKey = getPreviousMonthKey(currentMonthKey);
  const nextMonthKey = getNextMonthKey(currentMonthKey);

  // 22 Bengali Nursing Officers (20 active night-eligible, 1 day-only, 1 inactive historical)
  const syntheticNurses = [
    ['NUR-101', 'সালমা আক্তার', 'সিনিয়র স্টাফ নার্স', 1, 1, 1, 0, 2],
    ['NUR-102', 'নুসরাত জাহান', 'সিনিয়র স্টাফ নার্স', 1, 1, 1, 0, 1],
    ['NUR-103', 'ফারহানা ইয়াসমিন', 'নার্সিং অফিসার', 1, 1, 1, 0, 3],
    ['NUR-104', 'শারমিন সুলতানা', 'নার্সিং অফিসার', 1, 1, 1, 0, 0],
    ['NUR-105', 'তাসনিম তাবাসসুম', 'সিনিয়র স্টাফ নার্স', 1, 1, 1, 0, 2],
    ['NUR-106', 'সাদিয়া আফরিন', 'নার্সিং অফিসার', 1, 1, 1, 0, 1],
    ['NUR-107', 'রুবাইয়া খাতুন', 'সিনিয়র স্টাফ নার্স', 1, 1, 1, 0, 0],
    ['NUR-108', 'জান্নাতুল ফেরদৌস', 'নার্সিং অফিসার', 1, 1, 1, 0, 4],
    ['NUR-109', 'মাহমুদা বেগম', 'সিনিয়র স্টাফ নার্স', 1, 1, 1, 0, 1],
    ['NUR-110', 'ফারিহা রহমান', 'নার্সিং অফিসার', 1, 1, 1, 0, 2],
    ['NUR-111', 'নাদিয়া চৌধুরী', 'নার্সিং অফিসার', 1, 1, 1, 0, 0],
    ['NUR-112', 'মিম আক্তার', 'জুনিয়র স্টাফ নার্স', 1, 1, 1, 0, 1],
    ['NUR-113', 'আয়েশা সিদ্দিকা', 'সিনিয়র স্টাফ নার্স', 1, 1, 1, 0, 3],
    ['NUR-114', 'তানজিনা আক্তার', 'নার্সিং অফিসার', 1, 1, 1, 0, 0],
    ['NUR-115', 'সুমাইয়া ইসলাম', 'নার্সিং অফিসার', 1, 1, 1, 0, 2],
    ['NUR-116', 'রহিমা খাতুন', 'সিনিয়র স্টাফ নার্স', 1, 1, 1, 0, 1],
    ['NUR-117', 'কামরুন নাহার', 'নার্সিং অফিসার', 1, 1, 1, 0, 0],
    ['NUR-118', 'লাবনী আক্তার', 'জুনিয়র স্টাফ নার্স', 1, 1, 1, 0, 2],
    ['NUR-119', 'হাবিবা সুলতানা', 'নার্সিং অফিসার', 1, 1, 1, 0, 1],
    ['NUR-120', 'সাবিনা ইয়াসমিন', 'সিনিয়র স্টাফ নার্স', 1, 1, 1, 0, 0],
    ['NUR-121', 'মোঃ হাবিবুর রহমান', 'ডে নার্সিং অফিসার', 1, 1, 0, 0, 2],
    ['NUR-122', 'রেহানা পারভীন (অবসরপ্রাপ্ত)', 'সিনিয়র স্টাফ নার্স', 0, 0, 0, 0, 0],
  ] as const;

  runInTransaction(db, () => {
    const insertEmp = db.prepare(`
      INSERT INTO employees (
        employee_code, name, designation, department, is_active, duty_eligible,
        night_duty_eligible, initial_monthly_do_balance, personal_reserved_do_balance,
        night_sequence_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertedEmployees: Employee[] = [];
    syntheticNurses.forEach((e, idx) => {
      const info = insertEmp.run(
        e[0],
        e[1],
        e[2],
        SINGLE_DEPARTMENT,
        e[3],
        e[4],
        e[5],
        e[6],
        e[7],
        idx + 1,
        now,
        now
      );
      const id = Number(info.lastInsertRowid);
      insertedEmployees.push({
        id,
        employeeCode: e[0],
        name: e[1],
        designation: e[2],
        department: SINGLE_DEPARTMENT,
        isActive: Boolean(e[3]),
        dutyEligible: Boolean(e[4]),
        nightDutyEligible: Boolean(e[5]),
        initialMonthlyDoBalance: e[6],
        personalReservedDoBalance: e[7],
        nightSequenceOrder: idx + 1,
        createdAt: now,
        updatedAt: now,
      });

      if (e[7] > 0) {
        db.prepare(
          `INSERT INTO personal_reserved_do_entries (employee_id, date, delta, entry_type, reason, recorded_by, created_at)
           VALUES (?, ?, ?, 'OPENING_BALANCE', 'প্রারম্ভিক নিজস্ব জমানো ছুটি', 'সিস্টেম', ?)`
        ).run(id, `${currentMonthKey}-01`, e[7], now);
      }
    });

    const findFirstFriday = (mKey: string): string => {
      const [y, m] = mKey.split('-').map(Number);
      for (let d = 1; d <= 7; d++) {
        if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 5) {
          return `${mKey}-${String(d).padStart(2, '0')}`;
        }
      }
      return `${mKey}-05`;
    };

    const currentFridayOverlap = findFirstFriday(currentMonthKey);
    const holidaysSeed = [
      { date: `${prevMonthKey}-15`, name: 'সরকারি ছুটি', desc: 'সাধারণ সরকারি ছুটি' },
      {
        date: currentFridayOverlap,
        name: 'বিশেষ সরকারি দিবস (শুক্রবার)',
        desc: 'একই দিনে শুক্রবার ও সরকারি ছুটি হলে ১ দিন D/o হিসাব হয়',
      },
      { date: `${currentMonthKey}-16`, name: 'জাতীয় দিবস ছুটি', desc: 'সরকারি ছুটি' },
      { date: `${currentMonthKey}-25`, name: 'ধর্মীয় সরকারি ছুটি', desc: 'সরকারি ছুটি' },
      { date: `${nextMonthKey}-21`, name: 'সরকারি ছুটি', desc: 'সাধারণ সরকারি ছুটি' },
    ];

    const insertHoliday = db.prepare(
      'INSERT INTO govt_holidays (date, name, description, created_at) VALUES (?, ?, ?, ?)'
    );
    const holidays: GovtHoliday[] = [];
    for (const h of holidaysSeed) {
      const res = insertHoliday.run(h.date, h.name, h.desc, now);
      holidays.push({ id: Number(res.lastInsertRowid), date: h.date, name: h.name, description: h.desc });
    }

    const insertLeave = db.prepare(`
      INSERT INTO leave_training (employee_id, type, start_date, end_date, blocks_all_duty, blocks_night_duty, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const leaves: LeaveTrainingRecord[] = [];
    const addLeave = (
      empIdx: number,
      type: LeaveType,
      start: string,
      end: string,
      blocksAll: boolean,
      blocksNight: boolean,
      notes: string
    ) => {
      const empId = insertedEmployees[empIdx].id;
      const r = insertLeave.run(empId, type, start, end, blocksAll ? 1 : 0, blocksNight ? 1 : 0, notes, now);
      leaves.push({
        id: Number(r.lastInsertRowid),
        employeeId: empId,
        type,
        startDate: start,
        endDate: end,
        blocksAllDuty: blocksAll,
        blocksNightDuty: blocksNight,
        notes,
        createdAt: now,
      });
    };

    addLeave(2, LeaveType.SHORT_LEAVE, `${currentMonthKey}-04`, `${currentMonthKey}-06`, true, true, 'পারিবারিক স্বল্পকালীন ছুটি');
    addLeave(11, LeaveType.TRAINING, `${currentMonthKey}-10`, `${currentMonthKey}-14`, true, true, 'জরুরি নার্সিং প্রশিক্ষণ');
    addLeave(18, LeaveType.LONG_LEAVE, `${nextMonthKey}-05`, `${nextMonthKey}-22`, true, true, 'অনুমোদিত চিকিৎসা দীর্ঘ ছুটি');
    addLeave(1, LeaveType.SHORT_LEAVE, `${nextMonthKey}-03`, `${nextMonthKey}-05`, true, true, 'ব্যক্তিগত স্বল্পকালীন ছুটি');

    const config: OrganizationConfig = {
      id: 1,
      orgName: DEFAULT_ORG_NAME_BN,
      morningStaffing: 6,
      eveningStaffing: 3,
      defaultNightStaffing: 3,
      dynamicNightStaffingCandidates: [2, 3, 4, 5],
      nightBlockLength: 4,
      monthlyDoCarryForwardMode: 'CARRY_FORWARD_ENABLED',
      generalDutyBalanceStrategy: 'SHIFT_AND_TOTAL_EQUITY',
      allowAdminConfirmedDoubleDuty: false,
      masterDeadlineDay: 20,
      updatedAt: now,
    };

    const insertRoster = db.prepare(`
      INSERT INTO rosters (
        month_key, type, status, version, parent_roster_id,
        selected_night_staffing, morning_staffing, evening_staffing, night_block_length,
        assignments_json, night_meta_json, ledgers_json, conflicts_json,
        created_by, approved_by, approved_at, change_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // 1. Previous Month Approved Master
    const prevDraft = generateMonthlyDraftRoster({
      monthKey: prevMonthKey,
      employees: insertedEmployees,
      holidays,
      leaves,
      config,
      previousMonthNightRecords: [],
      overrideNightStaffing: 3,
    });

    insertRoster.run(
      prevMonthKey,
      RosterType.MASTER,
      RosterStatus.APPROVED,
      1,
      null,
      prevDraft.selectedNightStaffing,
      config.morningStaffing,
      config.eveningStaffing,
      prevDraft.nightBlockLength,
      JSON.stringify(prevDraft.assignments),
      JSON.stringify({
        formula: `N = (${prevDraft.calendar.daysInMonth} × ${prevDraft.selectedNightStaffing}) ÷ ${prevDraft.nightResult.eligibleCount}`,
        averageN: prevDraft.nightResult.averageN,
        eligibleCount: prevDraft.nightResult.eligibleCount,
        excludedLongLeaveEmployeeIds: prevDraft.nightResult.excludedLongLeaveEmployeeIds,
        candidateEvaluations: prevDraft.nightResult.candidateEvaluations,
        dynamicSAssumptionNote: prevDraft.nightResult.dynamicSAssumptionNote,
        originalSequence: prevDraft.nightResult.originalSequence,
        effectiveSequence: prevDraft.nightResult.effectiveSequence,
        sequenceShiftHistory: prevDraft.nightResult.sequenceShiftHistory,
        targets: prevDraft.nightResult.targets,
      }),
      JSON.stringify(prevDraft.ledgers),
      JSON.stringify(prevDraft.conflicts),
      'নার্সিং সুপারভাইজার',
      'নার্সিং সুপারভাইজার',
      now,
      'গত মাসের অনুমোদিত মাস্টার রোস্টার',
      now,
      now
    );

    const prevCal = buildMonthCalendar(prevMonthKey, holidays);
    const prevCarryOvers = extractPreviousMonthCarryOvers(
      prevCal.days.map((d) => d.date),
      prevDraft.assignments
    );
    const prevNightRecords = prevDraft.ledgers.map((l) => ({
      employeeId: l.employeeId,
      nightDutyCount: l.nightDutyCount,
      standardNightCount: Math.floor(
        (prevDraft.calendar.daysInMonth * prevDraft.selectedNightStaffing) /
          Math.max(1, prevDraft.nightResult.eligibleCount)
      ),
    }));
    const prevHistoricalCounts = prevDraft.ledgers.map((l) => ({
      employeeId: l.employeeId,
      morningCount: l.morningDutyCount,
      eveningCount: l.eveningDutyCount,
      totalDutyCount: l.totalDutyCount,
    }));
    const prevCarryForwardMap = new Map(prevDraft.ledgers.map((l) => [l.employeeId, l.carryForwardMonthlyDo]));

    // 2. Current Month Approved Master + Active Running Roster (with cross-month N/o -> D/o!)
    const currDraft = generateMonthlyDraftRoster({
      monthKey: currentMonthKey,
      employees: insertedEmployees,
      holidays,
      leaves,
      config,
      previousMonthNightRecords: prevNightRecords,
      previousMonthCarryOvers: prevCarryOvers,
      historicalDutyCounts: prevHistoricalCounts,
      previousCarryForwardByEmployee: prevCarryForwardMap,
      overrideNightStaffing: 3,
    });

    const currNightMetaJson = JSON.stringify({
      formula: `N = (${currDraft.calendar.daysInMonth} × ${currDraft.selectedNightStaffing}) ÷ ${currDraft.nightResult.eligibleCount}`,
      averageN: currDraft.nightResult.averageN,
      eligibleCount: currDraft.nightResult.eligibleCount,
      excludedLongLeaveEmployeeIds: currDraft.nightResult.excludedLongLeaveEmployeeIds,
      candidateEvaluations: currDraft.nightResult.candidateEvaluations,
      dynamicSAssumptionNote: currDraft.nightResult.dynamicSAssumptionNote,
      originalSequence: currDraft.nightResult.originalSequence,
      effectiveSequence: currDraft.nightResult.effectiveSequence,
      sequenceShiftHistory: currDraft.nightResult.sequenceShiftHistory,
      targets: currDraft.nightResult.targets,
    });

    const currMasterRes = insertRoster.run(
      currentMonthKey,
      RosterType.MASTER,
      RosterStatus.APPROVED,
      1,
      null,
      currDraft.selectedNightStaffing,
      config.morningStaffing,
      config.eveningStaffing,
      currDraft.nightBlockLength,
      JSON.stringify(currDraft.assignments),
      currNightMetaJson,
      JSON.stringify(currDraft.ledgers),
      JSON.stringify(currDraft.conflicts),
      'নার্সিং সুপারভাইজার',
      'নার্সিং সুপারভাইজার',
      now,
      'চলতি মাসের অনুমোদিত মাস্টার রোস্টার',
      now,
      now
    );
    const currMasterId = Number(currMasterRes.lastInsertRowid);

    const runningAssignments = currDraft.assignments.map((a) => ({ ...a }));
    const sampleDate = `${currentMonthKey}-12`;
    const morningCell = runningAssignments.find(
      (a) => a.date === sampleDate && a.status === CellStatus.MORNING
    );
    const offCell = runningAssignments.find(
      (a) => a.date === sampleDate && a.status === CellStatus.OFF
    );

    if (morningCell && offCell) {
      morningCell.status = CellStatus.OFF;
      offCell.status = CellStatus.MORNING;
    }

    const currRunningRes = insertRoster.run(
      currentMonthKey,
      RosterType.RUNNING,
      RosterStatus.ACTIVE,
      1,
      currMasterId,
      currDraft.selectedNightStaffing,
      config.morningStaffing,
      config.eveningStaffing,
      currDraft.nightBlockLength,
      JSON.stringify(runningAssignments),
      currNightMetaJson,
      JSON.stringify(currDraft.ledgers),
      JSON.stringify(currDraft.conflicts),
      'নার্সিং সুপারভাইজার',
      null,
      null,
      'মাস্টার রোস্টার থেকে রানিং রোস্টার চালু করা হয়েছে',
      now,
      now
    );
    const currRunningId = Number(currRunningRes.lastInsertRowid);

    if (morningCell && offCell) {
      db.prepare(
        `INSERT INTO roster_cell_changes (
          roster_id, month_key, date, employee_id, previous_status, new_status,
          reason, same_day_emergency, changed_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'নার্সিং সুপারভাইজার', ?)`
      ).run(
        currRunningId,
        currentMonthKey,
        sampleDate,
        morningCell.employeeId,
        CellStatus.MORNING,
        CellStatus.OFF,
        'জরুরি প্রয়োজনে সকাল শিফট বদলি করা হয়েছে',
        now
      );
      db.prepare(
        `INSERT INTO roster_cell_changes (
          roster_id, month_key, date, employee_id, previous_status, new_status,
          reason, same_day_emergency, changed_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'নার্সিং সুপারভাইজার', ?)`
      ).run(
        currRunningId,
        currentMonthKey,
        sampleDate,
        offCell.employeeId,
        CellStatus.OFF,
        CellStatus.MORNING,
        'ফ্রি তালিকা থেকে সকাল শিফটে বদলি দেওয়া হয়েছে',
        now
      );
    }

    // 3. Next Month Draft Roster (carries over current month's final N/o -> D/o!)
    const currCal = buildMonthCalendar(currentMonthKey, holidays);
    const currCarryOvers = extractPreviousMonthCarryOvers(
      currCal.days.map((d) => d.date),
      runningAssignments
    );
    const currNightRecords = currDraft.ledgers.map((l) => ({
      employeeId: l.employeeId,
      nightDutyCount: l.nightDutyCount,
      standardNightCount: Math.floor(
        (currDraft.calendar.daysInMonth * currDraft.selectedNightStaffing) /
          Math.max(1, currDraft.nightResult.eligibleCount)
      ),
    }));
    const currHistoricalCounts = currDraft.ledgers.map((l) => ({
      employeeId: l.employeeId,
      morningCount: l.morningDutyCount,
      eveningCount: l.eveningDutyCount,
      totalDutyCount: l.totalDutyCount,
    }));
    const currCarryForwardMap = new Map(currDraft.ledgers.map((l) => [l.employeeId, l.carryForwardMonthlyDo]));

    const nextDraft = generateMonthlyDraftRoster({
      monthKey: nextMonthKey,
      employees: insertedEmployees,
      holidays,
      leaves,
      config,
      previousMonthNightRecords: currNightRecords,
      previousMonthCarryOvers: currCarryOvers,
      historicalDutyCounts: currHistoricalCounts,
      previousCarryForwardByEmployee: currCarryForwardMap,
      overrideNightStaffing: 3,
    });

    insertRoster.run(
      nextMonthKey,
      RosterType.DRAFT,
      RosterStatus.DRAFT,
      1,
      null,
      nextDraft.selectedNightStaffing,
      config.morningStaffing,
      config.eveningStaffing,
      nextDraft.nightBlockLength,
      JSON.stringify(nextDraft.assignments),
      JSON.stringify({
        formula: `N = (${nextDraft.calendar.daysInMonth} × ${nextDraft.selectedNightStaffing}) ÷ ${nextDraft.nightResult.eligibleCount}`,
        averageN: nextDraft.nightResult.averageN,
        eligibleCount: nextDraft.nightResult.eligibleCount,
        excludedLongLeaveEmployeeIds: nextDraft.nightResult.excludedLongLeaveEmployeeIds,
        candidateEvaluations: nextDraft.nightResult.candidateEvaluations,
        dynamicSAssumptionNote: nextDraft.nightResult.dynamicSAssumptionNote,
        originalSequence: nextDraft.nightResult.originalSequence,
        effectiveSequence: nextDraft.nightResult.effectiveSequence,
        sequenceShiftHistory: nextDraft.nightResult.sequenceShiftHistory,
        targets: nextDraft.nightResult.targets,
      }),
      JSON.stringify(nextDraft.ledgers),
      JSON.stringify(nextDraft.conflicts),
      'নার্সিং সুপারভাইজার',
      null,
      null,
      'আগামী মাসের খসড়া রোস্টার তৈরি করা হয়েছে',
      now,
      now
    );

    db.prepare(
      `INSERT INTO audit_logs (actor, action, entity_type, entity_id, previous_value, new_value, reason, created_at)
       VALUES ('System Seed', 'INITIALIZE_NURSING_DATASET', 'SYSTEM', 'seed-v2', NULL, ?, 'নার্সিং বিভাগের প্রাথমিক রোস্টার ও তথ্য যুক্ত করা হয়েছে', ?)`
    ).run(
      JSON.stringify({ employees: insertedEmployees.length, months: [prevMonthKey, currentMonthKey, nextMonthKey] }),
      now
    );
  });
}
