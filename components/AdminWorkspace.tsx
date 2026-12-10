'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Download,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Printer,
  QrCode,
  Settings,
  Sparkles,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  Employee,
  LeaveTrainingRecord,
  MonthCalendar,
  OrgConfig,
  RosterComparisonRow,
  RosterRecord,
  RosterType,
} from '@/lib/domain/types';
import { formatMonthTitleBn, shiftMonthKey, toBanglaDigits } from '@/lib/domain/calendar';
import MiniManual from './MiniManual';
import { BulkWardQrSheetModal } from './QrCodeModal';
import RosterWorkbench from './admin/RosterWorkbench';
import {
  EmployeesPanel,
  ExchangeDiffPanel,
  HolidaysPanel,
  LeavesPanel,
} from './admin/ManagementPanels';
import {
  AuditBackupPanel,
  ReportsPanel,
  SettingsPanel,
} from './admin/GovernancePanels';
import { exportMonthlyRosterPdf } from '@/lib/exports';

type AdminSection =
  | 'dashboard'
  | 'roster'
  | 'exchange'
  | 'employees'
  | 'holidays'
  | 'leaves'
  | 'reports'
  | 'settings'
  | 'audit';

interface AdminPayload {
  monthKey: string;
  availableMonths: string[];
  config: OrgConfig;
  calendar: MonthCalendar;
  employees: Employee[];
  leaves: LeaveTrainingRecord[];
  draft: RosterRecord | null;
  master: RosterRecord | null;
  running: RosterRecord | null;
  comparison: RosterComparisonRow[];
}

interface AdminWorkspaceProps {
  token: string;
  actor: string;
  onSwitchToPublic: () => void;
  onLogout: () => void;
}

function getCurrentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export default function AdminWorkspace({
  token,
  actor,
  onSwitchToPublic,
  onLogout,
}: AdminWorkspaceProps) {
  const [monthKey, setMonthKey] = useState<string>(getCurrentMonthKey);
  const [section, setSection] = useState<AdminSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [bulkQrOpen, setBulkQrOpen] = useState(false);

  const [data, setData] = useState<AdminPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    fetch(`/api/admin/rosters?month=${encodeURIComponent(monthKey)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'সুপারভাইজার ডেটা লোড করা যায়নি।');
        return json as AdminPayload;
      })
      .then((json) => {
        if (!active) return;
        setData(json);
        setError('');
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'লোড করতে সমস্যা হয়েছে।');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [monthKey, token, reloadTick]);

  const loadData = useCallback(async () => {
    setReloadTick((t) => t + 1);
  }, []);

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: 'ড্যাশবোর্ড', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'roster', label: 'রোস্টার তৈরি ও সম্পাদনা', icon: <CalendarDays className="w-4 h-4" /> },
    { id: 'exchange', label: 'ডিউটি বদলি ও তুলনা', icon: <ArrowLeftRight className="w-4 h-4" /> },
    { id: 'employees', label: 'নার্স তালিকা ও QR', icon: <Users className="w-4 h-4" /> },
    { id: 'holidays', label: 'সরকারি ছুটি', icon: <CalendarPlus className="w-4 h-4" /> },
    { id: 'leaves', label: 'ছুটি ও প্রশিক্ষণ', icon: <UserCheck className="w-4 h-4" /> },
    { id: 'reports', label: 'A3 প্রিন্ট ও রিপোর্ট', icon: <Printer className="w-4 h-4" /> },
    { id: 'settings', label: 'নিয়ম ও পাসওয়ার্ড', icon: <Settings className="w-4 h-4" /> },
    { id: 'audit', label: 'অডিট ও ব্যাকআপ', icon: <History className="w-4 h-4" /> },
  ];

  const activeNursesCount = data?.employees.filter((e) => e.isActive).length ?? 0;
  const nightEligibleCount =
    data?.employees.filter((e) => e.isActive && e.nightDutyEligible).length ?? 0;
  const activeExportRoster = data?.running ?? data?.master ?? data?.draft ?? null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* Compact Top Bar */}
      <header className="sticky top-0 z-30 h-[56px] border-b border-slate-200 bg-white no-print">
        <div className="h-full max-w-7xl mx-auto px-3 sm:px-5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="মেনু খুলুন"
              className="lg:hidden min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-700"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                নার্সিং সুপারভাইজার প্যানেল
              </h1>
              <p className="text-[11px] text-slate-500 truncate">
                {actor} · নার্সিং বিভাগ
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSwitchToPublic}
              className="min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>পাবলিক ভিউ</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[40px] px-3 rounded-xl border border-red-200 bg-red-50 text-xs sm:text-sm font-semibold text-red-800 hover:bg-red-100 flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">লগআউট</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 max-w-7xl w-full mx-auto flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-200 bg-white p-3.5 no-print">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl text-sm font-semibold flex items-center gap-2.5 text-left transition-colors ${
                    active
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Mobile Slide-Over Menu */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-950/50"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="relative z-10 w-72 max-w-[82vw] bg-white h-full p-4 flex flex-col">
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200">
                <p className="text-base font-bold text-slate-900">সুপারভাইজার মেনু</p>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1 overflow-y-auto">
                {navItems.map((item) => {
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSection(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm font-semibold flex items-center gap-2.5 text-left ${
                        active ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </div>
        )}

        {/* Main Workspace Content */}
        <main className="flex-1 min-w-0 p-3.5 sm:p-5 space-y-4">
          {/* Month Switcher Strip */}
          <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMonthKey((m) => shiftMonthKey(m, -1))}
                aria-label="আগের মাস"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <div className="px-2 min-w-[140px] text-center">
                <p className="text-base sm:text-lg font-bold text-slate-900">
                  {formatMonthTitleBn(monthKey)}
                </p>
                <p className="text-xs text-slate-500">
                  {data?.master ? 'মাস্টার অনুমোদিত' : data?.draft ? 'খসড়া প্রস্তুত' : 'নতুন মাস'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMonthKey((m) => shiftMonthKey(m, 1))}
                aria-label="পরের মাস"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setBulkQrOpen(true)}
                className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-1.5"
              >
                <QrCode className="w-4 h-4 text-teal-700" />
                <span>ওয়ার্ড QR শিট</span>
              </button>
              {activeExportRoster && data && (
                <button
                  type="button"
                  onClick={() =>
                    exportMonthlyRosterPdf({
                      orgName: data.config.orgName,
                      roster: activeExportRoster,
                      calendar: data.calendar,
                      employees: data.employees,
                      label:
                        activeExportRoster.type === RosterType.MASTER
                          ? 'Master'
                          : activeExportRoster.type === RosterType.RUNNING
                            ? 'Running'
                            : 'Draft',
                    })
                  }
                  className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 text-white text-xs sm:text-sm font-semibold hover:bg-teal-800 flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>A3 PDF</span>
                </button>
              )}
            </div>
          </div>

          {loading && !data ? (
            <div className="h-64 rounded-2xl bg-white border border-slate-200 animate-pulse" />
          ) : error ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm font-semibold text-red-900">
              {error}
            </div>
          ) : data ? (
            <>
              {section === 'dashboard' && (
                <div className="space-y-4">
                  <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
                      <div>
                        <h2 className="text-lg font-bold text-slate-900">
                          {formatMonthTitleBn(monthKey)} — এক নজরে নার্সিং বিভাগ
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          একটি মাত্র বিভাগ: নার্সিং · সহজ বাংলা সুপারভাইজার ড্যাশবোর্ড
                        </p>
                      </div>
                      <MiniManual
                        title="ড্যাশবোর্ড সাহায্য"
                        whatIsIt="এখানে এই মাসের রোস্টার অবস্থা, সক্রিয় নার্সের সংখ্যা এবং দ্রুত কাজের বাটনগুলো একসাথে রাখা হয়েছে।"
                        howToUse="নতুন রোস্টার বানাতে 'রোস্টার তৈরি ও সম্পাদনা', বদলি করতে 'ডিউটি বদলি', আর প্রিন্টের জন্য 'A3 PDF' বাটনে চাপ দিন।"
                        compact
                      />
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                        <p className="text-xs text-slate-500">সক্রিয় নার্স</p>
                        <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                          {toBanglaDigits(activeNursesCount)} জন
                        </p>
                      </div>
                      <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5">
                        <p className="text-xs text-red-800">রাতের উপযুক্ত নার্স</p>
                        <p className="text-2xl font-bold text-[#B91C1C] tabular-nums mt-0.5">
                          {toBanglaDigits(nightEligibleCount)} জন
                        </p>
                      </div>
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                        <p className="text-xs text-emerald-800">মাসিক প্রাপ্য D/o</p>
                        <p className="text-2xl font-bold text-emerald-900 tabular-nums mt-0.5">
                          {toBanglaDigits(data.calendar.totalMonthlyDoEntitlement)} দিন
                        </p>
                      </div>
                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                        <p className="text-xs text-amber-800">মাস্টার → রানিং বদলি</p>
                        <p className="text-2xl font-bold text-amber-900 tabular-nums mt-0.5">
                          {toBanglaDigits(data.comparison.length)} টি
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <button
                        type="button"
                        onClick={() => setSection('roster')}
                        className="min-h-[68px] rounded-xl bg-teal-700 text-white p-4 text-left hover:bg-teal-800 flex items-center gap-3"
                      >
                        <Sparkles className="w-6 h-6 shrink-0" />
                        <div>
                          <p className="text-sm font-bold">রোস্টার তৈরি ও সম্পাদনা</p>
                          <p className="text-xs text-teal-100">রাতের স্টাফ নির্বাচন, শাফল ও অনুমোদন</p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSection('exchange')}
                        className="min-h-[68px] rounded-xl border border-slate-300 bg-white text-slate-900 p-4 text-left hover:bg-slate-50 flex items-center gap-3"
                      >
                        <ArrowLeftRight className="w-6 h-6 text-teal-700 shrink-0" />
                        <div>
                          <p className="text-sm font-bold">ডিউটি বদলি করুন</p>
                          <p className="text-xs text-slate-500">ফ্রি সহকর্মী দেখে নিরাপদ বদলি</p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSection('reports')}
                        className="min-h-[68px] rounded-xl border border-slate-300 bg-white text-slate-900 p-4 text-left hover:bg-slate-50 flex items-center gap-3"
                      >
                        <Printer className="w-6 h-6 text-teal-700 shrink-0" />
                        <div>
                          <p className="text-sm font-bold">A3 প্রিন্ট ও Excel</p>
                          <p className="text-xs text-slate-500">অফিশিয়াল ফরম্যাট ও সব QR শিট</p>
                        </div>
                      </button>
                    </div>
                  </section>
                </div>
              )}

              {section === 'roster' && (
                <RosterWorkbench
                  token={token}
                  monthKey={monthKey}
                  config={data.config}
                  calendar={data.calendar}
                  employees={data.employees}
                  draft={data.draft}
                  master={data.master}
                  running={data.running}
                  onRefresh={loadData}
                />
              )}

              {section === 'exchange' && (
                <ExchangeDiffPanel
                  token={token}
                  monthKey={monthKey}
                  calendar={data.calendar}
                  employees={data.employees}
                  running={data.running}
                  comparison={data.comparison}
                  onRefresh={loadData}
                />
              )}

              {section === 'employees' && (
                <EmployeesPanel
                  token={token}
                  employees={data.employees}
                  onOpenBulkQr={() => setBulkQrOpen(true)}
                  onRefresh={loadData}
                />
              )}

              {section === 'holidays' && (
                <HolidaysPanel
                  token={token}
                  monthKey={monthKey}
                  calendar={data.calendar}
                  onRefresh={loadData}
                />
              )}

              {section === 'leaves' && (
                <LeavesPanel
                  token={token}
                  monthKey={monthKey}
                  employees={data.employees}
                  onRefresh={loadData}
                />
              )}

              {section === 'reports' && (
                <ReportsPanel
                  token={token}
                  monthKey={monthKey}
                  config={data.config}
                  calendar={data.calendar}
                  employees={data.employees}
                  leaves={data.leaves}
                  master={data.master}
                  running={data.running}
                  draft={data.draft}
                  comparison={data.comparison}
                  onOpenBulkQr={() => setBulkQrOpen(true)}
                />
              )}

              {section === 'settings' && (
                <SettingsPanel token={token} config={data.config} onRefresh={loadData} />
              )}

              {section === 'audit' && <AuditBackupPanel token={token} onRefresh={loadData} />}
            </>
          ) : null}
        </main>
      </div>

      {/* Bulk Ward Wall QR Sheet Modal */}
      {bulkQrOpen && data && (
        <BulkWardQrSheetModal
          employees={data.employees}
          orgName={data.config.orgName}
          onClose={() => setBulkQrOpen(false)}
        />
      )}
    </div>
  );
}
