'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  Moon,
  Save,
  Shuffle,
  Sparkles,
  Unlock,
} from 'lucide-react';
import {
  CellStatus,
  ConflictItem,
  DynamicStaffingCandidateEval,
  Employee,
  MonthCalendar,
  OrgConfig,
  RosterAssignmentCell,
  RosterRecord,
  RosterType,
  ShiftCode,
} from '@/lib/domain/types';
import { formatMonthTitleBn, toBanglaDigits } from '@/lib/domain/calendar';
import { CELL_DISPLAY, formatSecondaryShiftCode } from '../status-helpers';
import MiniManual from '../MiniManual';
import SupervisorOverrideModal from './SupervisorOverrideModal';
import { exportMonthlyRosterExcel, exportMonthlyRosterPdf } from '@/lib/exports';

interface NightPreviewPayload {
  monthKey: string;
  daysInMonth: number;
  eligibleCount: number;
  excludedLongLeaveCount: number;
  recommendedS: number;
  options: DynamicStaffingCandidateEval[];
}

interface RosterWorkbenchProps {
  token: string;
  monthKey: string;
  config: OrgConfig;
  calendar: MonthCalendar;
  employees: Employee[];
  draft: RosterRecord | null;
  master: RosterRecord | null;
  running: RosterRecord | null;
  onRefresh: () => Promise<void>;
}

const EDITABLE_STATUSES: CellStatus[] = [
  CellStatus.MORNING,
  CellStatus.EVENING,
  CellStatus.NIGHT,
  CellStatus.NO,
  CellStatus.DO,
  CellStatus.OFF,
  CellStatus.RESERVED_DO,
  CellStatus.LEAVE,
  CellStatus.TRAINING,
];

export default function RosterWorkbench({
  token,
  monthKey,
  config,
  calendar,
  employees,
  draft,
  master,
  running,
  onRefresh,
}: RosterWorkbenchProps) {
  const [selectedLayer, setSelectedLayer] = useState<'DRAFT' | 'RUNNING' | 'MASTER'>(() =>
    running ? 'RUNNING' : draft ? 'DRAFT' : 'MASTER'
  );
  const [nightPreview, setNightPreview] = useState<NightPreviewPayload | null>(null);
  const [selectedNightS, setSelectedNightS] = useState<number>(config.defaultNightStaffing);

  const [editedRosterKey, setEditedRosterKey] = useState<string | null>(null);
  const [editedCells, setEditedCells] = useState<RosterAssignmentCell[]>([]);
  const [selectedCellKey, setSelectedCellKey] = useState<string | null>(null);
  const [saveReason, setSaveReason] = useState('');
  const [enforceNoDoAuto, setEnforceNoDoAuto] = useState(true);
  const [sameDayEmergency, setSameDayEmergency] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Supervisor Password Override Modal State
  const [overrideCtx, setOverrideCtx] = useState<{
    action: 'SAVE' | 'APPROVE';
    conflicts: ConflictItem[];
    error: string | null;
  } | null>(null);

  // Smart Shuffle state
  const [shuffleMode, setShuffleMode] = useState<'ALL' | 'DATE' | 'EMPLOYEE'>('ALL');
  const [shuffleDate, setShuffleDate] = useState<string>(calendar.days[0]?.date ?? '');
  const [shuffleEmpId, setShuffleEmpId] = useState<number>(employees[0]?.id ?? 0);

  const activeLayer: 'DRAFT' | 'RUNNING' | 'MASTER' =
    selectedLayer === 'RUNNING' && !running && draft
      ? 'DRAFT'
      : selectedLayer === 'DRAFT' && !draft && running
        ? 'RUNNING'
        : selectedLayer;

  const setActiveLayer = (layer: 'DRAFT' | 'RUNNING' | 'MASTER') => {
    setSelectedLayer(layer);
    setSelectedCellKey(null);
    setEditedRosterKey(null);
  };

  const activeRoster: RosterRecord | null = useMemo(() => {
    if (activeLayer === 'DRAFT') return draft;
    if (activeLayer === 'RUNNING') return running;
    return master;
  }, [activeLayer, draft, running, master]);

  const activeRosterKey = activeRoster
    ? `${activeRoster.id}-${activeRoster.version}-${activeRoster.updatedAt}`
    : null;

  const isReadOnlyMaster = activeLayer === 'MASTER';
  const hasUnsavedChanges = Boolean(activeRosterKey && editedRosterKey === activeRosterKey);

  const localCells: RosterAssignmentCell[] = useMemo(() => {
    if (hasUnsavedChanges) return editedCells;
    return activeRoster ? activeRoster.assignments.map((a) => ({ ...a })) : [];
  }, [hasUnsavedChanges, editedCells, activeRoster]);

  // Fetch interactive Bengali Night Staffing (S) options
  useEffect(() => {
    let active = true;
    fetch(`/api/admin/rosters/night-options?month=${encodeURIComponent(monthKey)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        if (json.options) {
          setNightPreview(json);
          setSelectedNightS(json.recommendedS ?? config.defaultNightStaffing);
        }
      })
      .catch(() => {
        // keep default
      });
    return () => {
      active = false;
    };
  }, [monthKey, token, config.defaultNightStaffing]);

  const activeEmployees = useMemo(
    () =>
      employees.filter(
        (e) => e.isActive || localCells.some((c) => c.employeeId === e.id)
      ),
    [employees, localCells]
  );

  const cellMap = useMemo(() => {
    const m = new Map<string, RosterAssignmentCell>();
    for (const c of localCells) m.set(`${c.date}|${c.employeeId}`, c);
    return m;
  }, [localCells]);

  // Live inline duty balance calculation per nurse while Supervisor edits!
  const liveRowStats = useMemo(() => {
    const map = new Map<
      number,
      { night: number; morning: number; evening: number; doCount: number; targetNight: number; targetDo: number }
    >();
    const ledgerByEmp = new Map((activeRoster?.ledgers ?? []).map((l) => [l.employeeId, l]));

    for (const emp of activeEmployees) {
      const baseLedger = ledgerByEmp.get(emp.id);
      map.set(emp.id, {
        night: 0,
        morning: 0,
        evening: 0,
        doCount: 0,
        targetNight: baseLedger?.nightDutyTarget ?? 0,
        targetDo: baseLedger?.monthlyDoEntitlement ?? calendar.totalMonthlyDoEntitlement,
      });
    }

    for (const c of localCells) {
      const stat = map.get(c.employeeId);
      if (!stat) continue;
      if (c.status === CellStatus.NIGHT) stat.night += 1;
      else if (c.status === CellStatus.MORNING) stat.morning += 1;
      else if (c.status === CellStatus.EVENING) stat.evening += 1;
      else if (c.status === CellStatus.DO) stat.doCount += 1;
    }
    return map;
  }, [activeEmployees, localCells, activeRoster?.ledgers, calendar.totalMonthlyDoEntitlement]);

  const handleGenerateDraft = async () => {
    setBusyAction('generate');
    setBanner(null);
    try {
      const res = await fetch('/api/admin/rosters/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          monthKey,
          overrideNightStaffing: selectedNightS,
          preserveExistingLocks: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'খসড়া রোস্টার তৈরি করা যায়নি।');
      setBanner({
        type: 'ok',
        text: `${formatMonthTitleBn(monthKey)} মাসের নতুন খসড়া রোস্টার তৈরি হয়েছে (প্রতি রাতে ${toBanglaDigits(selectedNightS)} জন, একটানা রাতের ব্লকসহ)।`,
      });
      setActiveLayer('DRAFT');
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'রোস্টার তৈরিতে ত্রুটি হয়েছে।',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const updateSingleCell = (
    date: string,
    employeeId: number,
    patch: Partial<RosterAssignmentCell>
  ) => {
    if (isReadOnlyMaster || !activeRosterKey) return;
    const base = localCells;
    const idx = base.findIndex((c) => c.date === date && c.employeeId === employeeId);
    const next =
      idx === -1
        ? [
            ...base,
            {
              date,
              employeeId,
              status: patch.status ?? CellStatus.OFF,
              isLocked: patch.isLocked ?? false,
              secondaryShift: patch.secondaryShift ?? null,
            },
          ]
        : base.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    setEditedCells(next);
    setEditedRosterKey(activeRosterKey);
  };

  const submitSave = async (override?: { overridePassword: string; reason: string }) => {
    if (!activeRoster || isReadOnlyMaster) return;
    setBusyAction('save');
    setBanner(null);
    try {
      const res = await fetch('/api/admin/rosters/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          rosterId: activeRoster.id,
          assignments: localCells,
          reason:
            override?.reason ||
            saveReason.trim() ||
            'সুপারভাইজার কর্তৃক রোস্টার হালনাগাদ',
          sameDayEmergency,
          enforceNoDoAuto,
          supervisorOverride: Boolean(override),
          overridePassword: override?.overridePassword,
        }),
      });
      const json = await res.json();
      if (res.status === 422 && json.requiresSupervisorOverride) {
        setOverrideCtx({
          action: 'SAVE',
          conflicts: json.conflicts ?? [],
          error: null,
        });
        return;
      }
      if (!res.ok) {
        if (override) {
          setOverrideCtx((prev) =>
            prev ? { ...prev, error: json.error || 'পাসওয়ার্ড সঠিক নয়।' } : null
          );
          return;
        }
        throw new Error(json.error || 'রোস্টার সেভ করা যায়নি।');
      }
      setOverrideCtx(null);
      setEditedRosterKey(null);
      setSaveReason('');
      setBanner({
        type: 'ok',
        text: override
          ? 'সুপারভাইজার পাসওয়ার্ড ওভাররাইডসহ রোস্টার সফলভাবে সেভ হয়েছে এবং অডিট লগে রেকর্ড হয়েছে।'
          : 'রোস্টারের পরিবর্তন সফলভাবে সেভ হয়েছে।',
      });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'রোস্টার সেভ ব্যর্থ হয়েছে।',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const submitApprove = async (override?: { overridePassword: string; reason: string }) => {
    if (!draft) return;
    setBusyAction('approve');
    setBanner(null);
    try {
      const res = await fetch('/api/admin/rosters/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          draftRosterId: draft.id,
          reason: override?.reason || 'মাস্টার রোস্টার অনুমোদন ও প্রকাশ করা হয়েছে',
          supervisorOverride: Boolean(override),
          overridePassword: override?.overridePassword,
        }),
      });
      const json = await res.json();
      if (res.status === 422 && json.requiresSupervisorOverride) {
        setOverrideCtx({
          action: 'APPROVE',
          conflicts: json.conflicts ?? [],
          error: null,
        });
        return;
      }
      if (!res.ok) {
        if (override) {
          setOverrideCtx((prev) =>
            prev ? { ...prev, error: json.error || 'পাসওয়ার্ড সঠিক নয়।' } : null
          );
          return;
        }
        throw new Error(json.error || 'মাস্টার অনুমোদন করা যায়নি।');
      }
      setOverrideCtx(null);
      setActiveLayer('RUNNING');
      setBanner({
        type: 'ok',
        text: 'খসড়া রোস্টারটি স্থায়ী মাস্টার রোস্টার হিসেবে অনুমোদিত হয়েছে এবং সবার জন্য প্রকাশিত হয়েছে!',
      });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'মাস্টার অনুমোদনে সমস্যা হয়েছে।',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSmartShuffle = async () => {
    if (!activeRoster || isReadOnlyMaster) return;
    setBusyAction('shuffle');
    setBanner(null);
    try {
      const res = await fetch('/api/admin/rosters/shuffle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          rosterId: activeRoster.id,
          action: 'APPLY',
          mode: shuffleMode,
          targetDate: shuffleMode === 'DATE' ? shuffleDate : undefined,
          targetEmployeeId: shuffleMode === 'EMPLOYEE' ? shuffleEmpId : undefined,
          seed: Date.now() % 100000,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'স্মার্ট শাফল ব্যর্থ হয়েছে।');
      if (json.result && !json.result.success) {
        throw new Error(json.result.message || 'শাফল করা সম্ভব হয়নি।');
      }
      setBanner({
        type: 'ok',
        text: `স্মার্ট শাফল সম্পন্ন হয়েছে (${toBanglaDigits(json.result?.diffs?.length ?? 0)} টি ঘর নতুন করে সাজানো হয়েছে, লক করা ঘর অক্ষত আছে)।`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'শাফল করতে সমস্যা হয়েছে।',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const selectedCellObj = useMemo(() => {
    if (!selectedCellKey) return null;
    const [date, empIdStr] = selectedCellKey.split('|');
    const empId = Number(empIdStr);
    const emp = activeEmployees.find((e) => e.id === empId);
    const cell = cellMap.get(selectedCellKey);
    return { date, empId, emp, cell };
  }, [selectedCellKey, activeEmployees, cellMap]);

  return (
    <div className="space-y-4">
      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-semibold flex items-center justify-between gap-2 ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline shrink-0"
          >
            বন্ধ করুন
          </button>
        </div>
      )}

      {/* STEP 1: Interactive Night Duty Staffing (S) Option Picker + Draft Generator */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <div className="flex items-center gap-2 text-[#B91C1C]">
              <Moon className="w-5 h-5" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                ধাপ ১: রাতের ডিউটির স্টাফ সংখ্যা (S) নির্বাচন ও খসড়া তৈরি
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              {formatMonthTitleBn(monthKey)} ({toBanglaDigits(calendar.daysInMonth)} দিন) · রাতের জন্য উপযুক্ত নার্স:{' '}
              {toBanglaDigits(nightPreview?.eligibleCount ?? 0)} জন
              {nightPreview && nightPreview.excludedLongLeaveCount > 0
                ? ` · দীর্ঘ ছুটিতে বাদ: ${toBanglaDigits(nightPreview.excludedLongLeaveCount)} জন`
                : ''}
            </p>
          </div>
          <MiniManual
            title="রাতের নিয়ম"
            whatIsIt="এখানে প্রতি রাতে কতজন নার্স ডিউটি করবেন (S) তা বেছে নিলে সিস্টেম নিজেই প্রত্যেকের জন্য একটানা ৪–৫ রাত (অথবা ৬–৭ রাত) ভাগ করে দেয়।"
            howToUse="পছন্দের কার্ডে ট্যাপ করুন (যেমন 'প্রতি রাতে ৩ জন') এবং 'নতুন খসড়া রোস্টার তৈরি করুন' বাটনে চাপ দিন। আগের মাসের অতিরিক্ত রাত নিজে থেকেই সমন্বয় হবে।"
            compact
          />
        </div>

        {/* Interactive S Option Cards */}
        {nightPreview?.options?.length ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 mb-4">
            {nightPreview.options.map((cand) => {
              const selected = selectedNightS === cand.s;
              return (
                <button
                  key={cand.s}
                  type="button"
                  onClick={() => setSelectedNightS(cand.s)}
                  className={`rounded-xl border-2 p-3.5 text-left transition-colors ${
                    selected
                      ? 'border-[#DC2626] bg-[#FEF2F2]'
                      : 'border-slate-200 bg-slate-50/70 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">
                      {cand.summaryBn || `প্রতি রাতে ${toBanglaDigits(cand.s)} জন`}
                    </span>
                    {cand.recommended && (
                      <span className="text-[11px] font-bold text-teal-800 bg-teal-100 px-2 py-0.5 rounded-md shrink-0">
                        প্রস্তাবিত
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    {cand.detailBn || `মোট রাতের স্লট: ${toBanglaDigits(cand.totalSlots)}`}
                  </p>
                </button>
              );
            })}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleGenerateDraft}
            disabled={busyAction !== null}
            className="min-h-[48px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50 flex items-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            <span>
              {busyAction === 'generate'
                ? 'খসড়া তৈরি হচ্ছে...'
                : 'নতুন খসড়া রোস্টার তৈরি করুন'}
            </span>
          </button>

          {draft && (
            <button
              type="button"
              onClick={() => submitApprove()}
              disabled={busyAction !== null}
              className="min-h-[48px] px-5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>
                {busyAction === 'approve'
                  ? 'অনুমোদন হচ্ছে...'
                  : 'খসড়াকে মাস্টার হিসেবে অনুমোদন করুন'}
              </span>
            </button>
          )}
        </div>
      </section>

      {/* STEP 2: Layer Switcher + Smart Shuffle + Exports */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center rounded-xl border border-slate-200 bg-slate-50 p-1">
            {(['DRAFT', 'RUNNING', 'MASTER'] as const).map((layer) => {
              const label =
                layer === 'DRAFT'
                  ? `খসড়া${draft ? '' : ' (নেই)'}`
                  : layer === 'RUNNING'
                    ? `চলতি রানিং${running ? '' : ' (নেই)'}`
                    : `মূল মাস্টার${master ? '' : ' (নেই)'}`;
              return (
                <button
                  key={layer}
                  type="button"
                  onClick={() => setActiveLayer(layer)}
                  className={`min-h-[40px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                    activeLayer === layer
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeRoster && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportMonthlyRosterPdf({
                      orgName: config.orgName,
                      roster: activeRoster,
                      calendar,
                      employees,
                      label:
                        activeRoster.type === RosterType.MASTER
                          ? 'Master'
                          : activeRoster.type === RosterType.RUNNING
                            ? 'Running'
                            : 'Draft',
                    })
                  }
                  className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 text-white text-xs sm:text-sm font-semibold hover:bg-teal-800 flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>A3 PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportMonthlyRosterExcel({
                      orgName: config.orgName,
                      roster: activeRoster,
                      calendar,
                      employees,
                      label:
                        activeRoster.type === RosterType.MASTER
                          ? 'Master'
                          : activeRoster.type === RosterType.RUNNING
                            ? 'Running'
                            : 'Draft',
                    })
                  }
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                  <span>Excel</span>
                </button>
              </>
            )}
            <MiniManual
              title="সম্পাদনা সাহায্য"
              whatIsIt="এখান থেকে আপনি যেকোনো ঘরের ডিউটি পরিবর্তন, লক (তালা) করা এবং স্মার্ট শাফল করতে পারবেন। প্রতিটি সারির পাশে সেই নার্সের রাত ও D/o ব্যালেন্স সরাসরি দেখা যায়।"
              howToUse="যেকোনো তারিখের ঘরে ট্যাপ করলে নিচে শিফট বদলানোর বাটন আসবে। কোনো নিয়ম ভঙ্গ হলে সিস্টেম সতর্ক করবে—জরুরি হলে পাসওয়ার্ড দিয়ে সেভ করতে পারবেন।"
              compact
            />
          </div>
        </div>

        {/* Smart Shuffle Compact Strip */}
        {activeRoster && !isReadOnlyMaster && (
          <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <Shuffle className="w-4 h-4 text-teal-700" />
              স্মার্ট শাফল:
            </span>
            <select
              value={shuffleMode}
              onChange={(e) => setShuffleMode(e.target.value as 'ALL' | 'DATE' | 'EMPLOYEE')}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
            >
              <option value="ALL">পুরো মাস (লক ছাড়া)</option>
              <option value="DATE">নির্দিষ্ট তারিখ</option>
              <option value="EMPLOYEE">নির্দিষ্ট নার্স</option>
            </select>
            {shuffleMode === 'DATE' && (
              <select
                value={shuffleDate}
                onChange={(e) => setShuffleDate(e.target.value)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                {calendar.days.map((d) => (
                  <option key={d.date} value={d.date}>
                    {toBanglaDigits(d.dayOfMonth)} ({d.weekdayShortBn})
                  </option>
                ))}
              </select>
            )}
            {shuffleMode === 'EMPLOYEE' && (
              <select
                value={shuffleEmpId}
                onChange={(e) => setShuffleEmpId(Number(e.target.value))}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                {activeEmployees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={handleSmartShuffle}
              disabled={busyAction !== null}
              className="min-h-[40px] px-3.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              {busyAction === 'shuffle' ? 'শাফল হচ্ছে...' : 'শাফল প্রয়োগ করুন'}
            </button>
          </div>
        )}

        {isReadOnlyMaster && activeRoster && (
          <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
            মূল মাস্টার রোস্টারটি স্থায়ীভাবে সংরক্ষিত (পরিবর্তন করা যায় না)। মাসের মাঝের যেকোনো বদলি করতে &ldquo;চলতি রানিং&rdquo; ট্যাবে যান।
          </div>
        )}

        {/* Active Cell Quick Editor Bar */}
        {selectedCellObj && !isReadOnlyMaster && (
          <div className="mb-3 rounded-xl border-2 border-teal-600 bg-teal-50/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <p className="text-sm font-bold text-teal-950">
                সম্পাদনা: {selectedCellObj.emp?.name} · তারিখ: {toBanglaDigits(selectedCellObj.date)}
              </p>
              <button
                type="button"
                onClick={() =>
                  updateSingleCell(selectedCellObj.date, selectedCellObj.empId, {
                    isLocked: !selectedCellObj.cell?.isLocked,
                  })
                }
                className="min-h-[38px] px-3 rounded-lg border border-teal-300 bg-white text-xs font-semibold text-teal-900 flex items-center gap-1.5"
              >
                {selectedCellObj.cell?.isLocked ? (
                  <>
                    <Lock className="w-3.5 h-3.5 text-amber-600" /> লক খোলা করুন
                  </>
                ) : (
                  <>
                    <Unlock className="w-3.5 h-3.5" /> এই ঘর লক করুন
                  </>
                )}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {EDITABLE_STATUSES.map((st) => {
                const meta = CELL_DISPLAY[st];
                const isCur = selectedCellObj.cell?.status === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() =>
                      updateSingleCell(selectedCellObj.date, selectedCellObj.empId, {
                        status: st,
                      })
                    }
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-bold border transition-all ${
                      meta.cellClass
                    } ${isCur ? 'ring-2 ring-slate-900 ring-offset-1' : 'border-slate-300'}`}
                  >
                    {meta.code} ({meta.shortLabel})
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Roster Grid with Live Inline Duty Balance Column */}
        {!activeRoster ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-10 text-center">
            <p className="text-sm font-semibold text-slate-700">
              এই ধাপে এখনো কোনো রোস্টার নেই। উপরের &ldquo;নতুন খসড়া রোস্টার তৈরি করুন&rdquo; বাটনে চাপ দিন।
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-800">
                  <th className="sticky left-0 z-20 bg-slate-100 border-b border-r border-slate-200 px-3 py-2 text-left font-bold min-w-[200px]">
                    নার্সের নাম ও লাইভ ব্যালেন্স
                  </th>
                  {calendar.days.map((d) => (
                    <th
                      key={d.date}
                      className={`border-b border-r border-slate-200 px-1 py-1.5 text-center min-w-[38px] ${
                        d.isFriday || d.isGovtHoliday ? 'bg-emerald-50 text-emerald-900' : ''
                      }`}
                    >
                      <div className="font-bold tabular-nums">{toBanglaDigits(d.dayOfMonth)}</div>
                      <div className="text-[10px]">
                        {d.weekdayShortBn}
                        {d.isGovtHoliday ? '*' : ''}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeEmployees.map((emp, idx) => {
                  const st = liveRowStats.get(emp.id);
                  const nightDiff = st ? st.night - st.targetNight : 0;
                  const doOwed = st ? st.targetDo - st.doCount : 0;

                  return (
                    <tr key={emp.id} className={idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'}>
                      <td className="sticky left-0 z-10 bg-inherit border-b border-r border-slate-200 px-3 py-2">
                        <p className="font-bold text-slate-900 truncate max-w-[185px]">
                          {toBanglaDigits(idx + 1)}. {emp.name}
                        </p>
                        {/* Live Duty Balance Summary right next to nurse while editing! */}
                        {st && (
                          <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                            <span className="font-bold text-[#B91C1C]">
                              রাত {toBanglaDigits(st.night)}
                              {nightDiff > 0
                                ? ` (+${toBanglaDigits(nightDiff)})`
                                : nightDiff < 0
                                  ? ` (-${toBanglaDigits(Math.abs(nightDiff))})`
                                  : ''}
                            </span>
                            {' · '}
                            <span
                              className={
                                doOwed > 0
                                  ? 'font-bold text-emerald-700'
                                  : doOwed < 0
                                    ? 'font-bold text-amber-700'
                                    : 'text-slate-600'
                              }
                            >
                              D/o {toBanglaDigits(st.doCount)}/{toBanglaDigits(st.targetDo)}
                              {doOwed > 0
                                ? ` (${toBanglaDigits(doOwed)} পাওনা)`
                                : doOwed < 0
                                  ? ` (+${toBanglaDigits(Math.abs(doOwed))})`
                                  : ''}
                            </span>
                          </p>
                        )}
                      </td>
                      {calendar.days.map((d) => {
                        const key = `${d.date}|${emp.id}`;
                        const cell = cellMap.get(key);
                        const status = cell?.status ?? CellStatus.OFF;
                        const meta = CELL_DISPLAY[status];
                        const isSelected = selectedCellKey === key;
                        const sec = formatSecondaryShiftCode(cell?.secondaryShift);

                        return (
                          <td
                            key={d.date}
                            className={`border-b border-r border-slate-200 p-0 text-center ${meta.cellClass} ${
                              isSelected ? 'ring-2 ring-inset ring-slate-900' : ''
                            }`}
                          >
                            <button
                              type="button"
                              disabled={isReadOnlyMaster}
                              onClick={() => setSelectedCellKey(isSelected ? null : key)}
                              className="w-full min-h-[38px] px-0.5 flex flex-col items-center justify-center leading-tight disabled:cursor-default"
                            >
                              <span>
                                {meta.code}
                                {sec}
                              </span>
                              {cell?.isLocked && (
                                <span className="text-[8px] opacity-80">🔒</span>
                              )}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Save Bar */}
        {activeRoster && !isReadOnlyMaster && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
              <input
                type="text"
                value={saveReason}
                onChange={(e) => setSaveReason(e.target.value)}
                placeholder="পরিবর্তনের কারণ লিখুন (ঐচ্ছিক)..."
                className="flex-1 min-w-[200px] min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={enforceNoDoAuto}
                  onChange={(e) => setEnforceNoDoAuto(e.target.checked)}
                  className="w-4 h-4 accent-teal-700"
                />
                রাতের পর N/o → D/o স্বয়ংক্রিয়ভাবে বসাও
              </label>
              {activeLayer === 'RUNNING' && (
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={sameDayEmergency}
                    onChange={(e) => setSameDayEmergency(e.target.checked)}
                    className="w-4 h-4 accent-red-600"
                  />
                  জরুরি একই দিনের পরিবর্তন
                </label>
              )}
            </div>

            <button
              type="button"
              onClick={() => submitSave()}
              disabled={busyAction !== null || !hasUnsavedChanges}
              className="min-h-[46px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50 flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              <span>
                {busyAction === 'save'
                  ? 'সেভ হচ্ছে...'
                  : hasUnsavedChanges
                    ? 'পরিবর্তন সেভ করুন'
                    : 'সব সেভ আছে'}
              </span>
            </button>
          </div>
        )}

        {/* Active Roster Conflicts Indicator */}
        {activeRoster && activeRoster.conflicts.length > 0 && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
            <div className="flex items-center gap-2 text-amber-900 font-bold text-sm mb-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                সতর্কতা ও অমিল ({toBanglaDigits(activeRoster.conflicts.length)} টি)
              </span>
            </div>
            <div className="space-y-1 max-h-40 overflow-y-auto text-xs text-amber-900">
              {activeRoster.conflicts.map((c, i) => (
                <p key={i}>• {c.message}</p>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Supervisor Password Override Modal */}
      <SupervisorOverrideModal
        open={Boolean(overrideCtx)}
        conflicts={overrideCtx?.conflicts ?? []}
        defaultReason={saveReason}
        submitting={busyAction === 'save' || busyAction === 'approve'}
        error={overrideCtx?.error ?? null}
        onCancel={() => setOverrideCtx(null)}
        onConfirm={async (payload) => {
          if (overrideCtx?.action === 'APPROVE') {
            await submitApprove(payload);
          } else {
            await submitSave(payload);
          }
        }}
      />
    </div>
  );
}
