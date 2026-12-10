'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Home,
  Moon,
  QrCode,
  Search,
  ShieldCheck,
  Sun,
  Sunset,
  Table2,
  User,
  Users,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  AvailabilitySuggestion,
  CellStatus,
  Employee,
  EmployeeMonthlyLedger,
  MonthCalendar,
  RosterRecord,
  RosterType,
  ShiftCode,
} from '@/lib/domain/types';
import {
  formatDateBn,
  formatMonthTitleBn,
  formatShortDateBn,
  shiftMonthKey,
  toBanglaDigits,
} from '@/lib/domain/calendar';
import {
  CELL_DISPLAY,
  describeDutyBalancesBn,
  formatSecondaryShiftCode,
} from './status-helpers';
import MiniManual from './MiniManual';
import { SingleNurseQrModal } from './QrCodeModal';
import {
  exportEmployeeMonthlyReport,
  exportMonthlyRosterExcel,
  exportMonthlyRosterPdf,
} from '@/lib/exports';

type PublicTab = 'today' | 'profile' | 'grid' | 'changes';

interface PublicChangeRow {
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  date: string;
  originalStatus: CellStatus;
  updatedStatus: CellStatus;
  changeReason: string;
  changedBy: string;
  sameDayEmergency: boolean;
  timestamp: string;
}

interface PublicRosterPayload {
  orgName: string;
  monthKey: string;
  availableMonths: string[];
  calendar: MonthCalendar;
  hasMaster: boolean;
  hasRunning: boolean;
  roster: RosterRecord | null;
  employees: Employee[];
  masterVsRunningCount: number;
  masterVsRunning: PublicChangeRow[];
}

interface EmployeeProfilePayload {
  monthKey: string;
  selectedDate: string;
  rosterType: RosterType;
  employee: Employee;
  calendar: {
    daysInMonth: number;
    totalFridays: number;
    totalGovtHolidays: number;
    totalMonthlyDoEntitlement: number;
  };
  monthlySchedule: Array<{
    date: string;
    dayOfMonth: number;
    weekdayShort: string;
    weekdayShortBn: string;
    weekdayBn: string;
    isFriday: boolean;
    isGovtHoliday: boolean;
    holidayNames: string[];
    status: CellStatus;
    secondaryShift: ShiftCode | null;
    isAvailable: boolean;
  }>;
  summary: EmployeeMonthlyLedger | null;
  availabilitySuggestions: AvailabilitySuggestion[];
}

interface PublicRosterViewProps {
  initialNurseCode?: string | null;
  isAdminAuthenticated: boolean;
  onOpenAdmin: () => void;
}

function getCurrentMonthKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function PublicRosterView({
  initialNurseCode,
  isAdminAuthenticated,
  onOpenAdmin,
}: PublicRosterViewProps) {
  const [monthKey, setMonthKey] = useState<string>(getCurrentMonthKey);
  const [rosterType, setRosterType] = useState<'RUNNING' | 'MASTER'>('RUNNING');
  const [activeTab, setActiveTab] = useState<PublicTab>(initialNurseCode ? 'profile' : 'today');

  const [data, setData] = useState<PublicRosterPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [manualNurseId, setManualNurseId] = useState<number | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(getTodayIso);
  const [profile, setProfile] = useState<EmployeeProfilePayload | null>(null);
  const [profileLoading, setProfileLoading] = useState<boolean>(false);
  const [expandedAvailDate, setExpandedAvailDate] = useState<string | null>(null);

  const [qrModalEmployee, setQrModalEmployee] = useState<Employee | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);

  // Fetch main public monthly roster
  useEffect(() => {
    let active = true;
    fetch(`/api/public/roster?month=${encodeURIComponent(monthKey)}&type=${rosterType}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'রোস্টার লোড করা যায়নি।');
        return json as PublicRosterPayload;
      })
      .then((json) => {
        if (!active) return;
        setData(json);
        setError('');
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'রোস্টার লোড করতে সমস্যা হয়েছে।');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [monthKey, rosterType, reloadTick]);

  const loadRoster = useCallback(() => {
    setLoading(true);
    setReloadTick((t) => t + 1);
  }, []);

  // Derived active nurse ID (manual selection > QR initialNurseCode > first employee)
  const selectedNurseId = useMemo(() => {
    if (manualNurseId !== null) return manualNurseId;
    if (!data?.employees?.length) return null;
    if (initialNurseCode) {
      const found = data.employees.find(
        (e) => e.employeeCode.toLowerCase() === initialNurseCode.toLowerCase()
      );
      if (found) return found.id;
    }
    return data.employees[0].id;
  }, [manualNurseId, data, initialNurseCode]);

  const effectiveTab: PublicTab =
    activeTab === 'today' && initialNurseCode && manualNurseId === null ? 'profile' : activeTab;

  // Fetch selected nurse profile when nurse/month/date changes
  useEffect(() => {
    if (!selectedNurseId) return;
    let active = true;

    const dateParam = selectedDate.startsWith(`${monthKey}-`)
      ? `&date=${encodeURIComponent(selectedDate)}`
      : '';

    fetch(
      `/api/public/employees/${selectedNurseId}?month=${encodeURIComponent(monthKey)}&type=${rosterType}${dateParam}`
    )
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        if (!json.error) {
          setProfile(json);
        }
        setProfileLoading(false);
      })
      .catch(() => {
        if (active) setProfileLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedNurseId, monthKey, rosterType, selectedDate]);

  const openNurseProfile = useCallback((emp: Employee) => {
    setManualNurseId(emp.id);
    setProfileLoading(true);
    setExpandedAvailDate(null);
    setActiveTab('profile');
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('nurse', emp.employeeCode);
      window.history.replaceState({}, '', url.toString());
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const todayIso = useMemo(() => getTodayIso(), []);
  const activeDayIso = useMemo(() => {
    if (!data?.calendar?.days?.length) return todayIso;
    if (data.calendar.days.some((d) => d.date === todayIso)) return todayIso;
    return data.calendar.days[0].date;
  }, [data, todayIso]);

  const assignmentMap = useMemo(() => {
    const map = new Map<string, { status: CellStatus; secondaryShift?: ShiftCode | null }>();
    for (const a of data?.roster?.assignments ?? []) {
      map.set(`${a.date}|${a.employeeId}`, {
        status: a.status,
        secondaryShift: a.secondaryShift ?? null,
      });
    }
    return map;
  }, [data?.roster?.assignments]);

  // Today's Ward Summary (Morning / Evening / Night / Free)
  const todayStats = useMemo(() => {
    const emps = data?.employees ?? [];
    const nightNurses: Employee[] = [];
    const morningNurses: Employee[] = [];
    const eveningNurses: Employee[] = [];
    const freeNurses: Employee[] = [];

    for (const emp of emps) {
      const cell = assignmentMap.get(`${activeDayIso}|${emp.id}`);
      const st = cell?.status ?? CellStatus.OFF;
      if (st === CellStatus.NIGHT) nightNurses.push(emp);
      else if (st === CellStatus.MORNING) morningNurses.push(emp);
      else if (st === CellStatus.EVENING) eveningNurses.push(emp);
      else if (st === CellStatus.OFF || st === CellStatus.DO) freeNurses.push(emp);
    }
    return { nightNurses, morningNurses, eveningNurses, freeNurses };
  }, [data?.employees, assignmentMap, activeDayIso]);

  const filteredNurses = useMemo(() => {
    const emps = data?.employees ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return emps;
    return emps.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.employeeCode.toLowerCase().includes(q) ||
        e.designation.toLowerCase().includes(q)
    );
  }, [data?.employees, searchQuery]);

  // Find consecutive Night Duty block(s) for the selected nurse profile
  const nightBlocks = useMemo(() => {
    if (!profile?.monthlySchedule?.length) return [];
    const blocks: Array<{ start: string; end: string; count: number }> = [];
    let currentStart: string | null = null;
    let currentEnd: string | null = null;
    let count = 0;

    for (const day of profile.monthlySchedule) {
      if (day.status === CellStatus.NIGHT) {
        if (!currentStart) currentStart = day.date;
        currentEnd = day.date;
        count += 1;
      } else if (currentStart && currentEnd) {
        blocks.push({ start: currentStart, end: currentEnd, count });
        currentStart = null;
        currentEnd = null;
        count = 0;
      }
    }
    if (currentStart && currentEnd) {
      blocks.push({ start: currentStart, end: currentEnd, count });
    }
    return blocks;
  }, [profile]);

  const selectedNurse = useMemo(
    () => data?.employees.find((e) => e.id === selectedNurseId) ?? profile?.employee ?? null,
    [data?.employees, selectedNurseId, profile?.employee]
  );

  const handleDownloadA3Pdf = async () => {
    if (!data?.roster || !data?.calendar) return;
    setExporting(true);
    try {
      await exportMonthlyRosterPdf({
        orgName: data.orgName,
        roster: data.roster,
        calendar: data.calendar,
        employees: data.employees,
        label: data.roster.type === RosterType.MASTER ? 'Master' : 'Running',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadA3Excel = () => {
    if (!data?.roster || !data?.calendar) return;
    exportMonthlyRosterExcel({
      orgName: data.orgName,
      roster: data.roster,
      calendar: data.calendar,
      employees: data.employees,
      label: data.roster.type === RosterType.MASTER ? 'Master' : 'Running',
    });
  };

  const handleDownloadPersonalPdf = async () => {
    if (!selectedNurse || !data?.roster || !data?.calendar) return;
    setExporting(true);
    try {
      await exportEmployeeMonthlyReport({
        orgName: data.orgName,
        employee: selectedNurse,
        roster: data.roster,
        calendar: data.calendar,
        format: 'pdf',
      });
    } finally {
      setExporting(false);
    }
  };

  const dutyBalanceBn = useMemo(
    () => describeDutyBalancesBn(profile?.summary, selectedNurse?.personalReservedDoBalance ?? 0),
    [profile?.summary, selectedNurse?.personalReservedDoBalance]
  );

  const navItems: Array<{ id: PublicTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'today', label: 'আজকে', icon: <Home className="w-5 h-5" /> },
    { id: 'profile', label: 'আমার ডিউটি', icon: <User className="w-5 h-5" /> },
    { id: 'grid', label: 'মাসের ছক', icon: <Table2 className="w-5 h-5" /> },
    {
      id: 'changes',
      label: 'পরিবর্তন',
      icon: <ArrowLeftRight className="w-5 h-5" />,
      badge: data?.masterVsRunningCount || undefined,
    },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 pb-24 md:pb-10">
      {/* Compact 52px Sticky Header */}
      <header className="sticky top-0 z-30 h-[52px] border-b border-slate-200 bg-white/95 backdrop-blur-xs no-print">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-2 px-3 sm:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-white">
              <CalendarDays className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm sm:text-base font-bold text-slate-900 leading-tight">
                {data?.orgName || 'নার্সিং ডিউটি রোস্টার'}
              </h1>
              <p className="hidden sm:block truncate text-[11px] text-slate-500">
                নার্সিং বিভাগ · সবার জন্য উন্মুক্ত রোস্টার
              </p>
            </div>
          </div>

          {/* Desktop inline navigation */}
          <nav className="hidden md:flex items-center gap-1" aria-label="মূল মেনু">
            {navItems.map((item) => {
              const active = effectiveTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative min-h-[38px] px-3.5 rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-teal-50 text-teal-800'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge ? (
                    <span className="ml-0.5 text-xs font-bold text-red-600 tabular-nums">
                      ({toBanglaDigits(item.badge)})
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Single Action: Supervisor Login / Panel */}
          <button
            type="button"
            onClick={onOpenAdmin}
            className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
            <span>{isAdminAuthenticated ? 'সুপারভাইজার প্যানেল' : 'সুপারভাইজার'}</span>
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-6xl px-3 sm:px-5 pt-4">
        {/* Month Bar (Simple Previous / Current / Next) */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMonthKey((m) => shiftMonthKey(m, -1))}
              aria-label="আগের মাস"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="px-2 text-center min-w-[132px]">
              <p className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                {formatMonthTitleBn(monthKey)}
              </p>
              <p className="text-xs text-slate-500">
                {data?.roster
                  ? data.roster.type === RosterType.MASTER
                    ? 'মূল মাস্টার রোস্টার'
                    : 'চলতি রানিং রোস্টার'
                  : 'এই মাসের রোস্টার তৈরি হয়নি'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMonthKey((m) => shiftMonthKey(m, 1))}
              aria-label="পরের মাস"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          {/* Running vs Master quick switch */}
          {data?.hasMaster && data?.hasRunning && (
            <div className="flex items-center rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => setRosterType('RUNNING')}
                className={`min-h-[38px] px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                  rosterType === 'RUNNING'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                চলতি (রানিং)
              </button>
              <button
                type="button"
                onClick={() => setRosterType('MASTER')}
                className={`min-h-[38px] px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                  rosterType === 'MASTER'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                মূল (মাস্টার)
              </button>
            </div>
          )}
        </div>

        {/* Loading / Error states */}
        {loading && !data ? (
          <div className="space-y-3">
            <div className="h-32 rounded-2xl bg-white border border-slate-200 animate-pulse" />
            <div className="h-64 rounded-2xl bg-white border border-slate-200 animate-pulse" />
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-center">
            <p className="text-sm font-semibold text-red-800">{error}</p>
            <button
              type="button"
              onClick={loadRoster}
              className="mt-3 min-h-[44px] px-4 rounded-xl bg-red-700 text-white text-sm font-semibold"
            >
              আবার চেষ্টা করুন
            </button>
          </div>
        ) : !data?.roster ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
            <CalendarDays className="w-10 h-10 text-slate-400 mx-auto mb-3" />
            <h2 className="text-lg font-bold text-slate-900">
              {formatMonthTitleBn(monthKey)} মাসের রোস্টার এখনো প্রকাশ করা হয়নি
            </h2>
            <p className="text-sm text-slate-600 mt-1.5 max-w-md mx-auto">
              নার্সিং সুপারভাইজার এই মাসের রোস্টার অনুমোদন করার পর এখানে সবার ডিউটি দেখা যাবে। অন্য মাস দেখতে উপরের তীর চিহ্নে চাপ দিন।
            </p>
          </div>
        ) : (
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16 }}
          >
            {/* ==================== TAB 1: TODAY WARD FEED ==================== */}
            {effectiveTab === 'today' && (
              <div className="space-y-4">
                {/* Today's Hero Summary Card */}
                <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                    <div>
                      <p className="text-xs font-semibold text-teal-700">
                        {activeDayIso === todayIso ? 'আজকের ওয়ার্ডের ডিউটি' : 'মাসের ১ম দিনের ডিউটি'}
                      </p>
                      <h2 className="text-xl sm:text-2xl font-bold text-slate-900 mt-0.5">
                        {formatDateBn(activeDayIso)}
                      </h2>
                    </div>
                    <MiniManual
                      title="সাহায্য"
                      whatIsIt="এখানে আজকে কোন নার্সের কী ডিউটি তা এক নজরে দেখা যায়। লাল বক্সে আজকের রাতের ডিউটির নার্সদের নাম দেওয়া আছে।"
                      howToUse="নিচের সার্চ বক্সে নিজের নাম লিখুন অথবা নামের ওপর ট্যাপ করুন—তাহলেই পুরো মাসের ডিউটি, রাতের ব্লক ও ছুটির হিসাব দেখতে পাবেন।"
                      compact
                    />
                  </div>

                  {/* Vivid Red Night Duty Highlight Card */}
                  <div className="rounded-xl border border-red-200 bg-[#FEF2F2] p-3.5 sm:p-4 mb-3.5">
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-2 text-[#B91C1C]">
                        <Moon className="w-5 h-5 shrink-0" />
                        <h3 className="text-base font-bold">
                          রাতের ডিউটি ({toBanglaDigits(todayStats.nightNurses.length)} জন)
                        </h3>
                      </div>
                      <span className="text-xs font-semibold text-[#B91C1C]">লাল চিহ্ন = রাত</span>
                    </div>
                    {todayStats.nightNurses.length === 0 ? (
                      <p className="text-sm text-red-700">এই তারিখে রাতের ডিউটি নির্ধারিত নেই।</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {todayStats.nightNurses.map((emp) => (
                          <button
                            key={emp.id}
                            type="button"
                            onClick={() => openNurseProfile(emp)}
                            className="min-h-[48px] w-full rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-bold truncate">{emp.name}</p>
                              <p className="text-xs text-red-100 truncate">
                                {emp.designation} · {emp.employeeCode}
                              </p>
                            </div>
                            <span className="text-xs font-bold shrink-0">রা</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Morning / Evening / Free clean 3-column summary */}
                  <div className="grid grid-cols-3 gap-2 sm:gap-3">
                    <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-center">
                      <Sun className="w-4 h-4 text-sky-700 mx-auto mb-1" />
                      <p className="text-lg sm:text-xl font-bold text-sky-900 tabular-nums">
                        {toBanglaDigits(todayStats.morningNurses.length)}
                      </p>
                      <p className="text-xs font-medium text-sky-800">সকাল (স)</p>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-center">
                      <Sunset className="w-4 h-4 text-amber-700 mx-auto mb-1" />
                      <p className="text-lg sm:text-xl font-bold text-amber-900 tabular-nums">
                        {toBanglaDigits(todayStats.eveningNurses.length)}
                      </p>
                      <p className="text-xs font-medium text-amber-800">বিকেল (বি)</p>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-center">
                      <Users className="w-4 h-4 text-emerald-700 mx-auto mb-1" />
                      <p className="text-lg sm:text-xl font-bold text-emerald-900 tabular-nums">
                        {toBanglaDigits(todayStats.freeNurses.length)}
                      </p>
                      <p className="text-xs font-medium text-emerald-800">ফ্রি / D/o</p>
                    </div>
                  </div>
                </section>

                {/* Nurse Search & Scrollable Directory Feed */}
                <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h2 className="text-lg font-bold text-slate-900">
                      সব নার্সের তালিকা ({toBanglaDigits(data.employees.length)} জন)
                    </h2>
                    <span className="text-xs text-slate-500">
                      নামের ওপর ট্যাপ করলে পুরো মাসের ডিউটি খুলবে
                    </span>
                  </div>

                  {/* Large Mobile-Friendly Search Input */}
                  <div className="relative mb-3.5">
                    <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="নিজের নাম বা কোড লিখে খুঁজুন..."
                      className="w-full min-h-[48px] rounded-xl border border-slate-300 bg-slate-50 pl-11 pr-4 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-700 focus:outline-none"
                    />
                  </div>

                  {/* Feed-Style Nurse Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {filteredNurses.map((emp) => {
                      const cell = assignmentMap.get(`${activeDayIso}|${emp.id}`);
                      const status = cell?.status ?? CellStatus.OFF;
                      const meta = CELL_DISPLAY[status];
                      const sec = formatSecondaryShiftCode(cell?.secondaryShift);
                      const isNight = status === CellStatus.NIGHT;
                      const ledger = data.roster?.ledgers.find((l) => l.employeeId === emp.id);

                      return (
                        <div
                          key={emp.id}
                          className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 transition-colors ${
                            isNight
                              ? 'border-red-300 bg-red-50/60'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => openNurseProfile(emp)}
                            className="flex-1 min-w-0 text-left min-h-[44px] flex flex-col justify-center"
                          >
                            <p className="text-base font-bold text-slate-900 truncate">
                              {emp.name}
                            </p>
                            <p className="text-xs text-slate-500 truncate mt-0.5">
                              {emp.designation} · {emp.employeeCode}
                              {ledger ? ` · রাত: ${toBanglaDigits(ledger.nightDutyCount)} দিন` : ''}
                            </p>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => openNurseProfile(emp)}
                              className={`min-h-[40px] min-w-[68px] px-2.5 rounded-lg text-xs sm:text-sm flex items-center justify-center ${meta.cellClass}`}
                            >
                              {meta.shortLabel}
                              {sec}
                            </button>
                            <button
                              type="button"
                              onClick={() => setQrModalEmployee(emp)}
                              aria-label={`${emp.name} এর QR কোড`}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                            >
                              <QrCode className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}

            {/* ==================== TAB 2: PERSONAL NURSE PROFILE ==================== */}
            {effectiveTab === 'profile' && (
              <div className="space-y-4">
                {/* Nurse Picker + QR + PDF Action Bar */}
                <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                    <div className="flex-1 min-w-[220px]">
                      <label
                        htmlFor="nurse-profile-select"
                        className="block text-xs font-semibold text-slate-500 mb-1"
                      >
                        যাঁর ডিউটি দেখছেন (বদলাতে নিচে চাপ দিন)
                      </label>
                      <select
                        id="nurse-profile-select"
                        value={selectedNurseId ?? ''}
                        onChange={(e) => {
                          const emp = data.employees.find((x) => x.id === Number(e.target.value));
                          if (emp) openNurseProfile(emp);
                        }}
                        className="w-full min-h-[48px] rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-base font-bold text-slate-900 focus:bg-white focus:border-teal-700 focus:outline-none"
                      >
                        {data.employees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.name} ({emp.employeeCode})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-2 self-end">
                      {selectedNurse && (
                        <button
                          type="button"
                          onClick={() => setQrModalEmployee(selectedNurse)}
                          className="min-h-[48px] px-4 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 flex items-center gap-2 whitespace-nowrap"
                        >
                          <QrCode className="w-4 h-4" />
                          <span>QR / লিংক সেভ</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleDownloadPersonalPdf}
                        disabled={exporting || !selectedNurse}
                        className="min-h-[48px] px-3.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                      >
                        <Download className="w-4 h-4" />
                        <span className="hidden sm:inline">PDF সেভ</span>
                      </button>
                    </div>
                  </div>

                  <MiniManual
                    title="প্রোফাইল সাহায্য"
                    whatIsIt="এটি আপনার নিজের পুরো মাসের ডিউটি, টানা রাতের তারিখ এবং কত দিন ছুটি পাওনা বা বেশি আছে তার সহজ হিসাব।"
                    howToUse="'QR / লিংক সেভ' বাটনে চাপ দিয়ে নিজের লিংকটি ফোনে সেভ করে রাখুন। যেকোনো তারিখের ওপর ট্যাপ করলে সেই দিনে আর কে কে ফ্রি আছেন দেখতে পাবেন।"
                    compact
                  />
                </section>

                {profileLoading && !profile ? (
                  <div className="h-56 rounded-2xl bg-white border border-slate-200 animate-pulse" />
                ) : profile ? (
                  <>
                    {/* Vivid Red Consecutive Night Duty Banner */}
                    <section className="rounded-2xl border-2 border-red-300 bg-[#FEF2F2] p-4 sm:p-5">
                      <div className="flex items-start gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#DC2626] text-white">
                          <Moon className="h-6 w-6" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <h2 className="text-base sm:text-lg font-bold text-[#991B1B]">
                            এই মাসে আপনার রাতের ডিউটি
                          </h2>
                          {nightBlocks.length === 0 ? (
                            <p className="text-sm text-red-800 mt-1">
                              এই মাসে আপনার কোনো রাতের ডিউটি নেই।
                            </p>
                          ) : (
                            <div className="mt-1.5 space-y-1">
                              {nightBlocks.map((b, i) => (
                                <p key={i} className="text-base font-bold text-[#B91C1C]">
                                  {formatShortDateBn(b.start)} থেকে {formatShortDateBn(b.end)} পর্যন্ত — টানা{' '}
                                  {toBanglaDigits(b.count)} রাত
                                </p>
                              ))}
                              <p className="text-xs text-red-700 mt-1">
                                রাতের ডিউটি শেষ হওয়ার পরের ২ দিন বাধ্যতামূলক বিশ্রাম (১ম দিন N/o, ২য় দিন D/o)।
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    </section>

                    {/* Plain-Bengali Duty Balance Card */}
                    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <h2 className="text-base sm:text-lg font-bold text-slate-900">
                          আমার ডিউটি ও ছুটির হিসাব ({formatMonthTitleBn(monthKey)})
                        </h2>
                        <MiniManual
                          title="হিসাব বুঝুন"
                          whatIsIt="এখানে আপনার রাতের ডিউটি কম/বেশি, এই মাসের প্রাপ্য D/o ছুটি এবং আপনার নিজস্ব জমানো ছুটি আলাদাভাবে দেখানো হয়েছে।"
                          howToUse="এই মাসে যদি ১ রাত বেশি করেন, তবে পরের মাসে স্বয়ংক্রিয়ভাবে ১ রাত কম পাবেন। নিজস্ব জমানো ছুটি সব সময় আলাদা থাকে।"
                          compact
                        />
                      </div>

                      {/* 4 Quick Numeric Tiles */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-3.5">
                        <div className="rounded-xl border border-red-200 bg-red-50/70 p-3 text-center">
                          <p className="text-xl font-bold text-[#B91C1C] tabular-nums">
                            {toBanglaDigits(profile.summary?.nightDutyCount ?? 0)}
                          </p>
                          <p className="text-xs font-semibold text-[#991B1B]">রাতের ডিউটি</p>
                        </div>
                        <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-center">
                          <p className="text-xl font-bold text-sky-800 tabular-nums">
                            {toBanglaDigits(profile.summary?.morningDutyCount ?? 0)}
                          </p>
                          <p className="text-xs font-semibold text-sky-900">সকালের ডিউটি</p>
                        </div>
                        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-center">
                          <p className="text-xl font-bold text-amber-800 tabular-nums">
                            {toBanglaDigits(profile.summary?.eveningDutyCount ?? 0)}
                          </p>
                          <p className="text-xs font-semibold text-amber-900">বিকেলের ডিউটি</p>
                        </div>
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-center">
                          <p className="text-xl font-bold text-emerald-800 tabular-nums">
                            {toBanglaDigits(profile.summary?.actualMonthlyDo ?? 0)} /{' '}
                            {toBanglaDigits(
                              profile.summary?.monthlyDoEntitlement ??
                                profile.calendar.totalMonthlyDoEntitlement
                            )}
                          </p>
                          <p className="text-xs font-semibold text-emerald-900">মাসিক D/o ছুটি</p>
                        </div>
                      </div>

                      {/* Everyday Plain-Bengali Status Sentences */}
                      <div className="space-y-2 text-sm">
                        <div
                          className={`rounded-xl border px-3.5 py-2.5 font-medium ${
                            dutyBalanceBn.nightTone === 'extra'
                              ? 'border-red-200 bg-red-50 text-red-900'
                              : dutyBalanceBn.nightTone === 'owed'
                                ? 'border-amber-200 bg-amber-50 text-amber-900'
                                : 'border-slate-200 bg-slate-50 text-slate-800'
                          }`}
                        >
                          <span className="font-bold">রাতের হিসাব: </span>
                          {dutyBalanceBn.nightSummary}
                        </div>
                        <div
                          className={`rounded-xl border px-3.5 py-2.5 font-medium ${
                            dutyBalanceBn.doTone === 'owed'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                              : dutyBalanceBn.doTone === 'extra'
                                ? 'border-amber-200 bg-amber-50 text-amber-900'
                                : 'border-slate-200 bg-slate-50 text-slate-800'
                          }`}
                        >
                          <span className="font-bold">মাসিক D/o হিসাব: </span>
                          {dutyBalanceBn.doSummary}
                        </div>
                        <div className="rounded-xl border border-purple-200 bg-purple-50/70 px-3.5 py-2.5 font-medium text-purple-900">
                          <span className="font-bold">নিজস্ব জমানো ছুটি: </span>
                          {dutyBalanceBn.reservedSummary}
                        </div>
                      </div>
                    </section>

                    {/* Day-by-Day Vertical Feed (Facebook-feed simplicity!) */}
                    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <div>
                          <h2 className="text-base sm:text-lg font-bold text-slate-900">
                            প্রতিদিনের ডিউটির তালিকা
                          </h2>
                          <p className="text-xs text-slate-500">
                            যেকোনো তারিখে ট্যাপ করলে সেই দিনে কোন কোন সহকর্মী ফ্রি আছেন দেখতে পারবেন
                          </p>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {profile.monthlySchedule.map((day) => {
                          const meta = CELL_DISPLAY[day.status];
                          const sec = formatSecondaryShiftCode(day.secondaryShift);
                          const isNight = day.status === CellStatus.NIGHT;
                          const isToday = day.date === todayIso;
                          const isExpanded = expandedAvailDate === day.date;

                          return (
                            <div
                              key={day.date}
                              className={`rounded-xl border transition-colors ${
                                isNight
                                  ? 'border-red-300 bg-[#FEF2F2]'
                                  : isToday
                                    ? 'border-teal-400 bg-teal-50/40'
                                    : 'border-slate-200 bg-white'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (isExpanded) {
                                    setExpandedAvailDate(null);
                                  } else {
                                    setSelectedDate(day.date);
                                    setExpandedAvailDate(day.date);
                                  }
                                }}
                                className="w-full min-h-[56px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div
                                    className={`w-11 h-11 rounded-xl flex flex-col items-center justify-center shrink-0 tabular-nums ${
                                      isNight
                                        ? 'bg-[#DC2626] text-white'
                                        : day.isFriday || day.isGovtHoliday
                                          ? 'bg-emerald-100 text-emerald-900'
                                          : 'bg-slate-100 text-slate-800'
                                    }`}
                                  >
                                    <span className="text-base font-bold leading-none">
                                      {toBanglaDigits(day.dayOfMonth)}
                                    </span>
                                    <span className="text-[11px] font-medium mt-0.5 leading-none">
                                      {day.weekdayShortBn}
                                    </span>
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-sm sm:text-base font-bold text-slate-900 truncate">
                                      {day.weekdayBn}
                                      {isToday ? ' · আজকে' : ''}
                                    </p>
                                    <p className="text-xs text-slate-500 truncate">
                                      {day.isGovtHoliday
                                        ? `সরকারি ছুটি: ${day.holidayNames.join(', ')}`
                                        : day.isFriday
                                          ? 'সাপ্তাহিক শুক্রবার'
                                          : 'কে ফ্রি আছেন দেখতে ট্যাপ করুন'}
                                    </p>
                                  </div>
                                </div>

                                <div
                                  className={`min-h-[38px] min-w-[82px] px-3 rounded-lg text-xs sm:text-sm flex items-center justify-center shrink-0 ${meta.cellClass}`}
                                >
                                  {meta.shortLabel}
                                  {sec}
                                </div>
                              </button>

                              {/* Expanded Colleague Availability Drawer */}
                              {isExpanded && (
                                <div className="border-t border-slate-200/80 bg-white/90 px-3.5 py-3 rounded-b-xl">
                                  <p className="text-xs font-bold text-slate-700 mb-2">
                                    {formatShortDateBn(day.date)} তারিখে বদলির জন্য ফ্রি সহকর্মী:
                                  </p>
                                  {profile.selectedDate !== day.date ? (
                                    <p className="text-xs text-slate-500">লোড হচ্ছে...</p>
                                  ) : (
                                    (() => {
                                      const freeList = profile.availabilitySuggestions.filter(
                                        (s) =>
                                          s.employeeId !== profile.employee.id &&
                                          s.availability === 'AVAILABLE'
                                      );
                                      if (freeList.length === 0) {
                                        return (
                                          <p className="text-xs text-slate-600">
                                            এই তারিখে কোনো ফ্রি সহকর্মী নেই। জরুরি প্রয়োজনে নার্সিং সুপারভাইজারের সাথে কথা বলুন।
                                          </p>
                                        );
                                      }
                                      return (
                                        <div className="space-y-1.5">
                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                            {freeList.slice(0, 8).map((s) => (
                                              <div
                                                key={s.employeeId}
                                                className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                                              >
                                                <span className="font-semibold text-slate-900 truncate">
                                                  {s.employeeName}
                                                </span>
                                                <span className="font-semibold text-emerald-800 shrink-0">
                                                  {CELL_DISPLAY[s.currentStatus]?.shortLabel}
                                                </span>
                                              </div>
                                            ))}
                                          </div>
                                          <p className="text-[11px] text-slate-500 pt-1">
                                            নোট: রাতের পরের বাধ্যতামূলক N/o এবং D/o ছুটি থাকা সহকর্মীদের এখানে দেখানো হয় না। ডিউটি বদলি করতে নার্সিং সুপারভাইজারকে জানান।
                                          </p>
                                        </div>
                                      );
                                    })()
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  </>
                ) : null}
              </div>
            )}

            {/* ==================== TAB 3: FULL MONTH GRID & A3 EXPORT ==================== */}
            {effectiveTab === 'grid' && (
              <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      {formatMonthTitleBn(monthKey)} — পূর্ণাঙ্গ মাসিক রোস্টার
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      প্রতি রাতে {toBanglaDigits(data.roster.selectedNightStaffing)} জন · মাসিক প্রাপ্য D/o:{' '}
                      {toBanglaDigits(data.calendar.totalMonthlyDoEntitlement)} দিন
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadA3Pdf}
                      disabled={exporting}
                      className="min-h-[44px] px-3.5 rounded-xl bg-teal-700 text-white text-xs sm:text-sm font-semibold hover:bg-teal-800 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      <Download className="w-4 h-4" />
                      <span>{exporting ? 'তৈরি হচ্ছে...' : 'A3 PDF ডাউনলোড'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadA3Excel}
                      className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                      <span>Excel ডাউনলোড</span>
                    </button>
                    <MiniManual
                      title="ছক সাহায্য"
                      whatIsIt="এটি পুরো মাসের ১ থেকে ৩১ তারিখের সম্পূর্ণ ডিউটি ছক—হাসপাতালের অফিশিয়াল A3 রোস্টারের মতোই।"
                      howToUse="ডানে-বামে স্ক্রল করে সব তারিখ দেখুন। লাল রঙের 'রা' হলো রাতের ডিউটি। যেকোনো নামের ওপর ট্যাপ করলে তাঁর প্রোফাইল খুলবে।"
                      compact
                    />
                  </div>
                </div>

                {/* Color Legend Bar */}
                <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#B91C1C]">
                    <span className="inline-block w-5 h-5 rounded bg-[#DC2626] text-white text-center leading-5">
                      রা
                    </span>
                    রাত
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-sky-800">
                    <span className="inline-block w-5 h-5 rounded bg-[#E0F2FE] text-center leading-5">
                      স
                    </span>
                    সকাল
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-amber-800">
                    <span className="inline-block w-5 h-5 rounded bg-[#FEF3C7] text-center leading-5">
                      বি
                    </span>
                    বিকেল
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                    <span className="inline-block px-1 h-5 rounded bg-[#E2E8F0] text-center leading-5">
                      N/o
                    </span>
                    নাইট অফ
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-800">
                    <span className="inline-block px-1 h-5 rounded bg-[#DCFCE7] text-center leading-5">
                      D/o
                    </span>
                    মাসিক ছুটি
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-purple-800">
                    <span className="inline-block px-1 h-5 rounded bg-[#F3E8FF] text-center leading-5">
                      R-D/o
                    </span>
                    নিজস্ব ছুটি
                  </span>
                </div>

                {/* Scrollable Full Month Table */}
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-slate-800">
                        <th className="sticky left-0 z-20 bg-slate-100 border-b border-r border-slate-200 px-3 py-2 text-left font-bold min-w-[165px]">
                          নার্সের নাম
                        </th>
                        {data.calendar.days.map((day) => (
                          <th
                            key={day.date}
                            className={`border-b border-r border-slate-200 px-1 py-1.5 text-center min-w-[36px] ${
                              day.isFriday || day.isGovtHoliday
                                ? 'bg-emerald-50 text-emerald-900'
                                : ''
                            }`}
                          >
                            <div className="font-bold tabular-nums">
                              {toBanglaDigits(day.dayOfMonth)}
                            </div>
                            <div className="text-[10px] font-medium">
                              {day.weekdayShortBn}
                              {day.isGovtHoliday ? '*' : ''}
                            </div>
                          </th>
                        ))}
                        <th className="border-b border-slate-200 px-2 py-1.5 text-center font-bold bg-red-50 text-[#B91C1C] min-w-[44px]">
                          রাত
                        </th>
                        <th className="border-b border-slate-200 px-2 py-1.5 text-center font-bold bg-emerald-50 text-emerald-900 min-w-[48px]">
                          D/o
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.employees.map((emp, idx) => {
                        const ledger = data.roster?.ledgers.find((l) => l.employeeId === emp.id);
                        return (
                          <tr
                            key={emp.id}
                            className={idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'}
                          >
                            <td className="sticky left-0 z-10 bg-inherit border-b border-r border-slate-200 px-3 py-2">
                              <button
                                type="button"
                                onClick={() => openNurseProfile(emp)}
                                className="text-left hover:text-teal-700 font-semibold text-slate-900 block truncate max-w-[150px]"
                              >
                                {toBanglaDigits(idx + 1)}. {emp.name}
                              </button>
                            </td>
                            {data.calendar.days.map((day) => {
                              const cell = assignmentMap.get(`${day.date}|${emp.id}`);
                              const st = cell?.status ?? CellStatus.OFF;
                              const meta = CELL_DISPLAY[st];
                              const sec = formatSecondaryShiftCode(cell?.secondaryShift);
                              return (
                                <td
                                  key={day.date}
                                  className={`border-b border-r border-slate-200 px-0.5 py-1.5 text-center ${meta.cellClass}`}
                                >
                                  {meta.code}
                                  {sec}
                                </td>
                              );
                            })}
                            <td className="border-b border-r border-slate-200 px-2 py-1.5 text-center font-bold text-[#B91C1C] tabular-nums bg-red-50/40">
                              {toBanglaDigits(ledger?.nightDutyCount ?? 0)}
                            </td>
                            <td className="border-b border-slate-200 px-2 py-1.5 text-center font-bold text-emerald-800 tabular-nums bg-emerald-50/40">
                              {toBanglaDigits(ledger?.actualMonthlyDo ?? 0)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* ==================== TAB 4: MASTER VS RUNNING CHANGES ==================== */}
            {effectiveTab === 'changes' && (
              <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      মাস্টার থেকে রানিং রোস্টারের পরিবর্তন
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      মূল রোস্টার অনুমোদনের পর যেসব ডিউটি বদলি বা পরিবর্তন করা হয়েছে তার স্বচ্ছ তালিকা
                    </p>
                  </div>
                  <MiniManual
                    title="পরিবর্তন সাহায্য"
                    whatIsIt="মাসের শুরুতে অনুমোদিত মূল (মাস্টার) রোস্টারের সাথে বর্তমান (রানিং) রোস্টারের সব পার্থক্য এখানে দেখা যায়।"
                    howToUse="কোন তারিখে, কার ডিউটি কী থেকে কী বদলানো হয়েছে এবং কী কারণে—সবাই এখান থেকে স্বচ্ছভাবে দেখতে পারবেন।"
                    compact
                  />
                </div>

                {data.masterVsRunning.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center">
                    <ArrowLeftRight className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-slate-700">
                      এই মাসে এখনো কোনো ডিউটি পরিবর্তন হয়নি
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      মূল মাস্টার রোস্টার এবং বর্তমান রানিং রোস্টার পুরোপুরি একই আছে।
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {data.masterVsRunning.map((row, idx) => {
                      const origMeta = CELL_DISPLAY[row.originalStatus];
                      const updMeta = CELL_DISPLAY[row.updatedStatus];
                      return (
                        <div
                          key={`${row.date}-${row.employeeId}-${idx}`}
                          className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-base font-bold text-slate-900">
                                {row.employeeName}{' '}
                                <span className="text-xs font-normal text-slate-500">
                                  ({row.employeeCode})
                                </span>
                              </p>
                              <p className="text-xs text-slate-500 mt-0.5">
                                তারিখ: {formatDateBn(row.date)}
                                {row.sameDayEmergency ? ' · জরুরি একই দিনের পরিবর্তন' : ''}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 text-xs font-semibold">
                              <span className={`px-2.5 py-1.5 rounded-lg ${origMeta.cellClass}`}>
                                {origMeta.shortLabel}
                              </span>
                              <span className="text-slate-400">→</span>
                              <span className={`px-2.5 py-1.5 rounded-lg ${updMeta.cellClass}`}>
                                {updMeta.shortLabel}
                              </span>
                            </div>
                          </div>

                          <p className="mt-2.5 text-sm text-slate-700 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
                            <span className="font-semibold text-slate-900">কারণ: </span>
                            {row.changeReason || 'সুপারভাইজার কর্তৃক আপডেট'}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </motion.div>
        )}
      </main>

      {/* Fixed 64px Mobile Thumb-Zone Bottom Navigation */}
      <nav
        aria-label="মোবাইল নেভিগেশন"
        className="fixed bottom-0 inset-x-0 z-30 h-[64px] border-t border-slate-200 bg-white/95 backdrop-blur-xs md:hidden no-print"
      >
        <div className="grid h-full grid-cols-4">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                  active ? 'text-teal-700' : 'text-slate-500'
                }`}
              >
                {active && (
                  <span className="absolute top-0 inset-x-4 h-0.5 rounded-b bg-teal-700" />
                )}
                <div className="relative">
                  {item.icon}
                  {item.badge ? (
                    <span className="absolute -top-1.5 -right-3 text-[10px] font-bold text-red-600 tabular-nums">
                      {toBanglaDigits(item.badge)}
                    </span>
                  ) : null}
                </div>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Single Nurse QR Modal */}
      {qrModalEmployee && (
        <SingleNurseQrModal
          employee={qrModalEmployee}
          onClose={() => setQrModalEmployee(null)}
        />
      )}
    </div>
  );
}
