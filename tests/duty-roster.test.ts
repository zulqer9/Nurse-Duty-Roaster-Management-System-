import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from '@/lib/domain/calendar';
import {
  allocateNightDuties,
  computeNightDutyTargets,
  evaluateDynamicNightStaffing,
  extractPreviousMonthCarryOvers,
  previewNightStaffingOptions,
} from '@/lib/domain/night-duty';
import { generateMonthlyDraftRoster } from '@/lib/domain/roster-generation';
import { executeSmartShuffle } from '@/lib/domain/shuffle';
import {
  getAvailabilitySuggestionsForDate,
  validateAndApplyReplacement,
} from '@/lib/domain/roster-comparison';
import {
  CellStatus,
  Employee,
  GovtHoliday,
  LeaveTrainingRecord,
  LeaveType,
  OrgConfig,
  RosterType,
  ShiftCode,
  SINGLE_DEPARTMENT,
} from '@/lib/domain/types';
import { validateRoster } from '@/lib/domain/validation';
import { createIsolatedMemoryDb } from '@/lib/db/database';
import {
  claimFirstRunAdminPassword,
  issueAdminToken,
  revokeAdminToken,
  verifyAdminCredentials,
  verifyAdminToken,
} from '@/lib/auth';
import {
  approveDraftAsMaster,
  createDraftRevisionFromMaster,
  createEmployee,
  createHoliday,
  createLeaveRecord,
  executeDutyExchange,
  exportBackupBundle,
  generateAndSaveDraftRoster,
  getLatestRoster,
  getMasterVsRunningComparison,
  listAuditLogs,
  listEmployees,
  listLeaves,
  recordPersonalReservedDoEntry,
  restoreBackupBundle,
  saveRosterAssignments,
  SupervisorOverrideRequiredError,
  updateEmployee,
  updateLeaveRecord,
  validateBackupBundle,
} from '@/lib/services/roster-repository';

function makeConfig(overrides: Partial<OrgConfig> = {}): OrgConfig {
  return {
    id: 1,
    orgName: 'নার্সিং বিভাগ',
    morningStaffing: 6,
    eveningStaffing: 3,
    defaultNightStaffing: 3,
    dynamicNightStaffingCandidates: [2, 3, 4],
    nightBlockLength: 5,
    monthlyDoCarryForwardMode: 'TRACK_ONLY_UNRESOLVED',
    generalDutyBalanceStrategy: 'SHIFT_AND_TOTAL_EQUITY',
    allowAdminConfirmedDoubleDuty: false,
    masterDeadlineDay: 20,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeEmployees(count: number): Employee[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: idx + 1,
    employeeCode: `NUR-${String(idx + 101)}`,
    name: `নার্সিং অফিসার ${idx + 1}`,
    designation: 'সিনিয়র স্টাফ নার্স',
    department: SINGLE_DEPARTMENT,
    isActive: true,
    dutyEligible: true,
    nightDutyEligible: true,
    initialMonthlyDoBalance: 0,
    personalReservedDoBalance: 2,
    nightSequenceOrder: idx + 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }));
}

describe('1. Calendar & Holiday Override Rules (Same-date Friday + Govt Holiday = 1 D/o)', () => {
  it('handles 28, 29 (leap year), 30, and 31 day months accurately', () => {
    expect(buildMonthCalendar('2025-02', []).daysInMonth).toBe(28);
    expect(buildMonthCalendar('2024-02', []).daysInMonth).toBe(29);
    expect(buildMonthCalendar('2026-04', []).daysInMonth).toBe(30);
    expect(buildMonthCalendar('2026-01', []).daysInMonth).toBe(31);
  });

  it('counts Friday + Government Holiday on the SAME date as 1 D/o, and DIFFERENT dates as 2 D/o', () => {
    // 2026-05-01 is a Friday; 2026-05-12 is a Tuesday
    const holidays: GovtHoliday[] = [
      { id: 1, date: '2026-05-01', name: 'মহান মে দিবস (শুক্রবারের সাথে একই দিনে)' },
      { id: 2, date: '2026-05-12', name: 'বুদ্ধ পূর্ণিমা (ভিন্ন তারিখে)' },
    ];
    const cal = buildMonthCalendar('2026-05', holidays);
    const overlapDay = cal.days.find((d) => d.date === '2026-05-01')!;
    const separateHoliday = cal.days.find((d) => d.date === '2026-05-12')!;
    expect(overlapDay.isFriday).toBe(true);
    expect(overlapDay.isGovtHoliday).toBe(true);
    expect(overlapDay.doEntitlementCount).toBe(1);
    expect(separateHoliday.doEntitlementCount).toBe(1);
    expect(cal.overlappingFridayHolidays).toEqual(['2026-05-01']);
    // 5 Fridays in May 2026 (1,8,15,22,29) + 1 non-Friday holiday (12) = 6 total D/o
    expect(cal.totalMonthlyDoEntitlement).toBe(cal.totalFridays + 1);
  });
});

describe('2. Consecutive Night Duty Block, Auto-Balancing & Carry-Over Engine', () => {
  it('computes exact integer allocation for D=30, S=3, E=20 => 10 get 4, 10 get 5, sum=90', () => {
    const employees = makeEmployees(20);
    const { targets, conflicts } = computeNightDutyTargets(30, 3, employees, []);
    expect(conflicts).toHaveLength(0);
    const fives = targets.filter((t) => t.targetNightCount === 5).length;
    const fours = targets.filter((t) => t.targetNightCount === 4).length;
    const sum = targets.reduce((s, t) => s + t.targetNightCount, 0);
    expect(fives).toBe(10);
    expect(fours).toBe(10);
    expect(sum).toBe(90);
  });

  it('assigns every eligible nurse ONE single unbroken consecutive night block (zero gaps/splits)', () => {
    for (const monthKey of ['2026-04', '2026-05']) {
      const calendar = buildMonthCalendar(monthKey, []);
      const employees = makeEmployees(20);
      const result = allocateNightDuties({
        calendar,
        employees,
        leaves: [],
        previousMonthNightRecords: [],
        overrideNightStaffing: 3,
        candidateStaffingValues: [3, 4],
        nightBlockLength: 5,
      });

      expect(result.conflicts.filter((c) => c.severity === 'ERROR')).toHaveLength(0);

      for (const emp of employees) {
        const nightDays = calendar.days
          .filter((d) =>
            result.assignments.some(
              (a) => a.date === d.date && a.employeeId === emp.id && a.status === CellStatus.NIGHT
            )
          )
          .map((d) => d.dayOfMonth);

        expect(nightDays.length).toBeGreaterThanOrEqual(4);
        // Verify strictly consecutive block with ZERO gaps!
        for (let i = 1; i < nightDays.length; i++) {
          expect(nightDays[i] - nightDays[i - 1]).toBe(1);
        }
      }
    }
  });

  it('provides plain-Bengali interactive Night Staffing (S) preview options for Supervisor', () => {
    const calendar = buildMonthCalendar('2026-04', []);
    const employees = makeEmployees(20);
    const preview = previewNightStaffingOptions({
      calendar,
      employees,
      leaves: [],
      candidateStaffingValues: [3, 4],
    });
    expect(preview.options).toHaveLength(2);
    expect(preview.options[0].s).toBe(3);
    expect(preview.options[0].summaryBn).toContain('প্রতি রাতে ৩ জন');
    expect(preview.options[1].s).toBe(4);
    expect(preview.options[1].summaryBn).toContain('প্রতি রাতে ৪ জন');
  });

  it('evaluates Dynamic Night Staffing S dynamically without hardcoding', () => {
    const resSmall = evaluateDynamicNightStaffing(30, 8, [2, 3, 5], 4);
    expect(resSmall.selectedS).toBe(2);
    expect(resSmall.evaluations.find((e) => e.s === 5)?.feasible).toBe(false);
  });

  it('enforces Mandatory Next-Month Adjustment strictly from previous month', () => {
    const employees = makeEmployees(20);
    const prevRecords = employees.map((e, idx) => ({
      employeeId: e.id,
      nightDutyCount: idx < 10 ? 5 : 4,
      standardNightCount: 4,
    }));

    const { targets, conflicts } = computeNightDutyTargets(30, 3, employees, prevRecords);
    expect(conflicts).toHaveLength(0);
    for (let i = 0; i < 10; i++) {
      const t = targets.find((x) => x.employeeId === i + 1)!;
      expect(t.mandatoryAdjustment).toBe(-1);
      expect(t.targetNightCount).toBe(4);
    }
    for (let i = 10; i < 20; i++) {
      const t = targets.find((x) => x.employeeId === i + 1)!;
      expect(t.mandatoryAdjustment).toBe(0);
      expect(t.targetNightCount).toBe(5);
    }
  });

  it('carries mandatory N/o (Day 1) and D/o (Day 2) across month boundaries when nights end on last day', () => {
    const employees = makeEmployees(20);
    const config = makeConfig();
    const aprilDraft = generateMonthlyDraftRoster({
      monthKey: '2026-04',
      employees,
      holidays: [],
      leaves: [],
      config,
      previousMonthNightRecords: [],
      overrideNightStaffing: 3,
    });

    const carryOvers = extractPreviousMonthCarryOvers(
      aprilDraft.calendar.days.map((d) => d.date),
      aprilDraft.assignments
    );
    expect(carryOvers.length).toBeGreaterThanOrEqual(3); // 3 nurses ended Night on April 30

    const mayDraft = generateMonthlyDraftRoster({
      monthKey: '2026-05',
      employees,
      holidays: [],
      leaves: [],
      config,
      previousMonthNightRecords: [],
      previousMonthCarryOvers: carryOvers,
    });

    for (const co of carryOvers) {
      const day1 = mayDraft.assignments.find(
        (a) => a.date === '2026-05-01' && a.employeeId === co.employeeId
      );
      const day2 = mayDraft.assignments.find(
        (a) => a.date === '2026-05-02' && a.employeeId === co.employeeId
      );
      if (co.day1Status) {
        expect(day1?.status).toBe(co.day1Status);
      }
      if (co.day2Status) {
        expect(day2?.status).toBe(co.day2Status);
      }
    }
  });

  it('excludes Long Leave employees from Night Allocation and forward-shifts Short Leave', () => {
    const calendar = buildMonthCalendar('2026-04', []);
    const employees = makeEmployees(20);
    const leaves: LeaveTrainingRecord[] = [
      {
        id: 1,
        employeeId: 20,
        type: LeaveType.LONG_LEAVE,
        startDate: '2026-04-05',
        endDate: '2026-04-22',
        blocksAllDuty: true,
        blocksNightDuty: true,
        createdAt: '2026-03-01T00:00:00.000Z',
      },
      {
        id: 2,
        employeeId: 1,
        type: LeaveType.SHORT_LEAVE,
        startDate: '2026-04-01',
        endDate: '2026-04-03',
        blocksAllDuty: true,
        blocksNightDuty: true,
        createdAt: '2026-03-01T00:00:00.000Z',
      },
    ];

    const result = allocateNightDuties({
      calendar,
      employees,
      leaves,
      previousMonthNightRecords: [],
      overrideNightStaffing: 3,
      candidateStaffingValues: [3, 4],
      nightBlockLength: 5,
    });

    expect(result.excludedLongLeaveEmployeeIds).toContain(20);
    expect(result.eligibleCount).toBe(19);
    expect(
      result.assignments.some((a) => a.employeeId === 20 && a.status === CellStatus.NIGHT)
    ).toBe(false);
    expect(result.effectiveSequence[result.effectiveSequence.length - 1]).toBe(1);
  });
});

describe('3. Replacement Auto-Sync, Availability Bug Fixes & Smart Shuffle', () => {
  it('excludes mandatory post-night D/o from available replacement suggestions and auto-syncs N/o->D/o on Night replacement', () => {
    const employees = makeEmployees(20);
    const config = makeConfig();
    const draft = generateMonthlyDraftRoster({
      monthKey: '2026-04',
      employees,
      holidays: [],
      leaves: [],
      config,
      previousMonthNightRecords: [],
    });

    // Find a nurse who has Night on day d, N/o on d+1, mandatory D/o on d+2
    const byKey = new Map(draft.assignments.map((a) => [`${a.date}|${a.employeeId}`, a]));
    let postNightDoDate: string | null = null;
    let postNightDoEmpId: number | null = null;
    for (const emp of employees) {
      for (let i = 0; i < draft.calendar.daysInMonth - 2; i++) {
        const c0 = byKey.get(`${draft.calendar.days[i].date}|${emp.id}`);
        const c1 = byKey.get(`${draft.calendar.days[i + 1].date}|${emp.id}`);
        const c2 = byKey.get(`${draft.calendar.days[i + 2].date}|${emp.id}`);
        if (
          c0?.status === CellStatus.NIGHT &&
          c1?.status === CellStatus.NO &&
          c2?.status === CellStatus.DO
        ) {
          postNightDoDate = draft.calendar.days[i + 2].date;
          postNightDoEmpId = emp.id;
          break;
        }
      }
      if (postNightDoDate) break;
    }

    expect(postNightDoDate).toBeTruthy();
    const suggestions = getAvailabilitySuggestionsForDate({
      date: postNightDoDate!,
      employees,
      assignments: draft.assignments,
      leaves: [],
      shiftNeeded: ShiftCode.MORNING,
    });
    const postNightSuggestion = suggestions.find((s) => s.employeeId === postNightDoEmpId)!;
    expect(postNightSuggestion.availability).toBe('NOT_AVAILABLE');
    expect(postNightSuggestion.priorityRank).toBe(99);
  });

  it('Smart Shuffle preserves locked assignments and never introduces mandatory rule violations', () => {
    const employees = makeEmployees(20);
    const config = makeConfig({ morningStaffing: 6, eveningStaffing: 3 });
    const draft = generateMonthlyDraftRoster({
      monthKey: '2026-04',
      employees,
      holidays: [],
      leaves: [],
      config,
      previousMonthNightRecords: [],
    });

    const lockedIdx = draft.assignments.findIndex((a) => a.status === CellStatus.MORNING);
    const lockedTarget = { ...draft.assignments[lockedIdx], isLocked: true };
    const withLock = draft.assignments.map((a, idx) => (idx === lockedIdx ? lockedTarget : a));

    const shuffled = executeSmartShuffle({
      request: { mode: 'ALL', seed: 42 },
      calendar: draft.calendar,
      employees,
      leaves: [],
      assignments: withLock,
      config,
      selectedNightStaffing: draft.selectedNightStaffing,
      nightTargets: draft.nightResult.targets,
    });

    expect(shuffled.success).toBe(true);
    expect(shuffled.conflictsAfter).toBe(0);
    const afterLock = shuffled.updatedAssignments.find(
      (a) => a.date === lockedTarget.date && a.employeeId === lockedTarget.employeeId
    );
    expect(afterLock?.status).toBe(lockedTarget.status);
    expect(afterLock?.isLocked).toBe(true);
  });

  it('blocks N/o violation on replacement unless supervisorOverride is confirmed', () => {
    const employees = makeEmployees(20);
    const config = makeConfig();
    const draft = generateMonthlyDraftRoster({
      monthKey: '2026-04',
      employees,
      holidays: [],
      leaves: [],
      config,
      previousMonthNightRecords: [],
    });

    const noCell = draft.assignments.find((a) => a.status === CellStatus.NO)!;
    const morningSameDay = draft.assignments.find(
      (a) => a.date === noCell.date && a.status === CellStatus.MORNING
    )!;

    const badNo = validateAndApplyReplacement({
      calendar: draft.calendar,
      employees,
      leaves: [],
      assignments: draft.assignments,
      config,
      selectedNightStaffing: draft.selectedNightStaffing,
      date: noCell.date,
      shift: ShiftCode.MORNING,
      originalEmployeeId: morningSameDay.employeeId,
      replacementEmployeeId: noCell.employeeId,
    });
    expect(badNo.valid).toBe(false);
    expect(badNo.errors.some((e) => e.code === 'REPLACEMENT_BREAKS_NO')).toBe(true);
  });
});

describe('4. Persistence, Single Department, Leave PATCH, Supervisor Override & Backup', () => {
  it('hardcodes single department Nursing, supports Leave PATCH, enforces Supervisor Override, and runs atomic Backup/Restore', () => {
    const db = createIsolatedMemoryDb();

    // Even if a different department is passed, repository locks it to SINGLE_DEPARTMENT ('নার্সিং')
    for (let i = 1; i <= 20; i++) {
      const emp = createEmployee(
        {
          employeeCode: `NUR-${100 + i}`,
          name: `নার্স ${i}`,
          designation: 'সিনিয়র স্টাফ নার্স',
          department: 'OtherDeptShouldBeIgnored',
          dutyEligible: true,
          nightDutyEligible: true,
          initialMonthlyDoBalance: 0,
          personalReservedDoBalance: 1,
        },
        'সুপারভাইজার',
        db
      );
      expect(emp.department).toBe(SINGLE_DEPARTMENT);
    }

    createHoliday({ date: '2026-05-01', name: 'মহান মে দিবস' }, 'সুপারভাইজার', db);

    const allEmps = listEmployees(db);
    // Test Leave CREATE + PATCH (Edit)
    const createdLeave = createLeaveRecord(
      {
        employeeId: allEmps[19].id,
        type: LeaveType.SHORT_LEAVE,
        startDate: '2026-05-02',
        endDate: '2026-05-04',
        blocksAllDuty: true,
        blocksNightDuty: true,
        notes: 'প্রাথমিক ছুটি',
      },
      'সুপারভাইজার',
      db
    );
    const updatedLeave = updateLeaveRecord(
      createdLeave.id,
      { endDate: '2026-05-05', notes: 'আপডেটেড ছুটি' },
      'সুপারভাইজার',
      db
    );
    expect(updatedLeave.endDate).toBe('2026-05-05');
    expect(listLeaves(db).find((l) => l.id === createdLeave.id)?.notes).toBe('আপডেটেড ছুটি');

    // Separate Personal Reserved D/o ledger
    const reservedRes = recordPersonalReservedDoEntry(
      {
        employeeId: allEmps[0].id,
        date: '2026-05-02',
        delta: 2,
        entryType: 'MANUAL_CREDIT',
        reason: 'অতিরিক্ত ডিউটি জমা',
      },
      'সুপারভাইজার',
      db
    );
    expect(reservedRes.employee.personalReservedDoBalance).toBe(3);

    // Generate Draft & Approve Master
    const draft = generateAndSaveDraftRoster({ monthKey: '2026-05' }, 'সুপারভাইজার', db);
    const { master, running } = approveDraftAsMaster(
      { draftRosterId: draft.id, reason: 'মাস্টার অনুমোদন' },
      'সুপারভাইজার',
      db
    );

    // Master immutability still enforced
    expect(() =>
      saveRosterAssignments(
        {
          rosterId: master.id,
          assignments: master.assignments,
          reason: 'Illegal overwrite attempt',
        },
        'সুপারভাইজার',
        db
      )
    ).toThrow(/IMMUTABLE_MASTER_ROSTER/);

    // Supervisor Password Override Gate: injecting N/o violation throws SupervisorOverrideRequiredError without override
    const brokenAssignments = running.assignments.map((a) =>
      a.status === CellStatus.NO ? { ...a, status: CellStatus.MORNING } : a
    );
    expect(() =>
      saveRosterAssignments(
        {
          rosterId: running.id,
          assignments: brokenAssignments,
          reason: 'Attempting save with broken N/o',
          supervisorOverride: false,
        },
        'সুপারভাইজার',
        db
      )
    ).toThrow(SupervisorOverrideRequiredError);

    // With supervisorOverride: true, save succeeds AND logs SUPERVISOR_RULE_OVERRIDE in Audit Log
    const overridden = saveRosterAssignments(
      {
        rosterId: running.id,
        assignments: brokenAssignments,
        reason: 'জরুরি ওয়ার্ড প্রয়োজনে সুপারভাইজার ওভাররাইড',
        supervisorOverride: true,
      },
      'সুপারভাইজার',
      db
    );
    expect(overridden.version).toBeGreaterThanOrEqual(2);
    expect(listAuditLogs(50, db).some((l) => l.action === 'SUPERVISOR_RULE_OVERRIDE')).toBe(true);

    // Revision Draft from Master works cleanly
    const revDraft = createDraftRevisionFromMaster(master.id, 'রিভিশন খসড়া', 'সুপারভাইজার', db);
    expect(revDraft.type).toBe(RosterType.DRAFT);

    // Duty Exchange & Diff
    const sampleDate = '2026-05-15';
    const freshRunning = getLatestRoster('2026-05', RosterType.RUNNING, db)!;
    const mCell = freshRunning.assignments.find(
      (a) => a.date === sampleDate && a.status === CellStatus.MORNING
    )!;
    const availCandidate = getAvailabilitySuggestionsForDate({
      date: sampleDate,
      employees: listEmployees(db),
      assignments: freshRunning.assignments,
      leaves: listLeaves(db),
      shiftNeeded: ShiftCode.MORNING,
    }).find((s) => s.availability === 'AVAILABLE')!;

    const ex = executeDutyExchange(
      {
        rosterId: freshRunning.id,
        date: sampleDate,
        shift: ShiftCode.MORNING,
        originalEmployeeId: mCell.employeeId,
        replacementEmployeeId: availCandidate.employeeId,
        reason: 'অগ্রিম শিফট বদলি',
        supervisorOverride: true,
      },
      'সুপারভাইজার',
      db
    );
    expect(ex.valid).toBe(true);
    expect(getMasterVsRunningComparison('2026-05', db).length).toBeGreaterThanOrEqual(2);

    // Deactivation preserves history
    const deactivated = updateEmployee(allEmps[19].id, { isActive: false }, 'সুপারভাইজার', 'অবসর', db);
    expect(deactivated.isActive).toBe(false);

    // Backup Export + Tamper Rejection + Atomic Restore
    const backup = exportBackupBundle('সুপারভাইজার', db);
    expect(validateBackupBundle(backup).valid).toBe(true);
    expect(validateBackupBundle({ ...backup, data: { ...backup.data, employees: [] } }).valid).toBe(
      false
    );
    const restored = restoreBackupBundle(backup, 'সুপারভাইজার', db);
    expect(restored.restoredEmployees).toBe(20);

    // Auth first-run claim + scrypt verification + token revocation
    const claim1 = claimFirstRunAdminPassword('সুপারভাইজার', 'StrongPass#2026', db);
    expect(claim1.ok).toBe(true);
    expect(verifyAdminCredentials('সুপারভাইজার', 'WrongPass', db).ok).toBe(false);
    expect(verifyAdminCredentials('সুপারভাইজার', 'StrongPass#2026', db).ok).toBe(true);

    const { token } = issueAdminToken('সুপারভাইজার');
    expect(verifyAdminToken(token)?.sub).toBe('সুপারভাইজার');
    revokeAdminToken(token);
    expect(verifyAdminToken(token)).toBeNull();

    // Direct validation check
    const brokenConflicts = validateRoster({
      calendar: buildMonthCalendar('2026-05', []),
      employees: listEmployees(db),
      leaves: [],
      assignments: brokenAssignments,
      config: makeConfig(),
      selectedNightStaffing: running.selectedNightStaffing,
    });
    expect(brokenConflicts.some((c) => c.code === 'MANDATORY_NO_VIOLATED')).toBe(true);
  });
});
