'use client';

import React, { useEffect, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  History,
  KeyRound,
  Printer,
  QrCode,
  Settings,
  Upload,
} from 'lucide-react';
import {
  AuditLogEntry,
  Employee,
  LeaveTrainingRecord,
  MonthCalendar,
  OrgConfig,
  RosterComparisonRow,
  RosterRecord,
  RosterType,
} from '@/lib/domain/types';
import { formatMonthTitleBn, toBanglaDigits } from '@/lib/domain/calendar';
import MiniManual from '../MiniManual';
import {
  exportAuditHistoryReport,
  exportDoBalanceReport,
  exportLeaveTrainingReport,
  exportMasterVsRunningReport,
  exportMonthlyRosterExcel,
  exportMonthlyRosterPdf,
  exportNightDistributionReport,
} from '@/lib/exports';

/* ============================================================================
   1. REPORTS & A3 PRINT PANEL
   ============================================================================ */

interface ReportsPanelProps {
  token: string;
  monthKey: string;
  config: OrgConfig;
  calendar: MonthCalendar;
  employees: Employee[];
  leaves: LeaveTrainingRecord[];
  master: RosterRecord | null;
  running: RosterRecord | null;
  draft: RosterRecord | null;
  comparison: RosterComparisonRow[];
  onOpenBulkQr: () => void;
}

export function ReportsPanel({
  token,
  monthKey,
  config,
  calendar,
  employees,
  leaves,
  master,
  running,
  draft,
  comparison,
  onOpenBulkQr,
}: ReportsPanelProps) {
  const [busy, setBusy] = useState(false);
  const activeRoster = running ?? master ?? draft;
  const activeLabel =
    activeRoster?.type === RosterType.MASTER
      ? 'Master'
      : activeRoster?.type === RosterType.RUNNING
        ? 'Running'
        : 'Draft';

  const runAsync = async (fn: () => Promise<void> | void) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const handleAuditExport = async (format: 'pdf' | 'excel') => {
    await runAsync(async () => {
      const res = await fetch('/api/admin/audit?limit=250', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      await exportAuditHistoryReport(config.orgName, json.logs ?? [], format);
    });
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <Printer className="w-5 h-5 text-teal-700" />
              অফিশিয়াল A3 প্রিন্ট, Excel এবং ওয়ার্ড QR শিট
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {formatMonthTitleBn(monthKey)} · পৃষ্ঠা ১: হুবহু ১–৩১ তারিখের A3 রোস্টার (৩৫ সারি, লাল রাত) · পৃষ্ঠা ২: সহজ বাংলা ব্যালেন্স সারাংশ
            </p>
          </div>
          <MiniManual
            title="প্রিন্ট সাহায্য"
            whatIsIt="এখান থেকে হাসপাতালের নির্ধারিত A3 আড়াআড়ি (Landscape) ফরম্যাটে বাংলা PDF ও Excel ডাউনলোড করা যায় এবং সব নার্সের QR শিট প্রিন্ট করা যায়।"
            howToUse="প্রিন্ট করার জন্য 'A3 PDF ডাউনলোড' বাটনে চাপ দিন—এটি ২ পৃষ্ঠার প্রস্তুত ফাইল নামিয়ে দেবে। দেয়ালের জন্য 'ওয়ার্ড QR শিট' ব্যবহার করুন।"
            compact
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            disabled={busy || !activeRoster}
            onClick={() =>
              activeRoster &&
              runAsync(() =>
                exportMonthlyRosterPdf({
                  orgName: config.orgName,
                  roster: activeRoster,
                  calendar,
                  employees,
                  label: activeLabel,
                })
              )
            }
            className="min-h-[60px] rounded-xl bg-teal-700 text-white p-4 text-left hover:bg-teal-800 disabled:opacity-50 flex items-center gap-3"
          >
            <Download className="w-6 h-6 shrink-0" />
            <div>
              <p className="text-sm font-bold">A3 রোস্টার PDF ডাউনলোড</p>
              <p className="text-xs text-teal-100">পৃষ্ঠা ১ (১–৩১ ছক) + পৃষ্ঠা ২ (সারাংশ)</p>
            </div>
          </button>

          <button
            type="button"
            disabled={busy || !activeRoster}
            onClick={() =>
              activeRoster &&
              exportMonthlyRosterExcel({
                orgName: config.orgName,
                roster: activeRoster,
                calendar,
                employees,
                label: activeLabel,
              })
            }
            className="min-h-[60px] rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-950 p-4 text-left hover:bg-emerald-100 disabled:opacity-50 flex items-center gap-3"
          >
            <FileSpreadsheet className="w-6 h-6 text-emerald-700 shrink-0" />
            <div>
              <p className="text-sm font-bold">A3 রোস্টার Excel ডাউনলোড</p>
              <p className="text-xs text-emerald-800">২টি শিট (ছক + ডিউটি ব্যালেন্স)</p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenBulkQr}
            className="min-h-[60px] rounded-xl bg-slate-900 text-white p-4 text-left hover:bg-slate-800 flex items-center gap-3"
          >
            <QrCode className="w-6 h-6 shrink-0" />
            <div>
              <p className="text-sm font-bold">সব নার্সের QR কোড শিট</p>
              <p className="text-xs text-slate-300">ওয়ার্ডের দেয়ালে লাগানোর PDF</p>
            </div>
          </button>
        </div>
      </section>

      {/* Secondary Reports */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h3 className="text-base font-bold text-slate-900 mb-3">অন্যান্য হিসাব রিপোর্ট</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[
            {
              title: 'রাতের ডিউটি বণ্টন রিপোর্ট',
              desc: 'গত মাসের সমন্বয়সহ প্রত্যেকের রাতের ডিউটির হিসাব',
              onPdf: () =>
                activeRoster && runAsync(() => exportNightDistributionReport(config.orgName, activeRoster, 'pdf')),
              onExcel: () =>
                activeRoster && runAsync(() => exportNightDistributionReport(config.orgName, activeRoster, 'excel')),
              disabled: !activeRoster,
            },
            {
              title: 'মাসিক D/o ও নিজস্ব ছুটি ব্যালেন্স',
              desc: 'কার কত D/o পাওনা বা অতিরিক্ত এবং নিজস্ব ছুটি জমা',
              onPdf: () =>
                activeRoster &&
                runAsync(() => exportDoBalanceReport(config.orgName, monthKey, activeRoster.ledgers, 'pdf')),
              onExcel: () =>
                activeRoster &&
                runAsync(() => exportDoBalanceReport(config.orgName, monthKey, activeRoster.ledgers, 'excel')),
              disabled: !activeRoster,
            },
            {
              title: 'ছুটি ও প্রশিক্ষণ রিপোর্ট',
              desc: 'এই মাসের সকল অনুমোদিত ছুটি ও প্রশিক্ষণ তালিকা',
              onPdf: () =>
                runAsync(() => exportLeaveTrainingReport(config.orgName, monthKey, leaves, employees, 'pdf')),
              onExcel: () =>
                runAsync(() => exportLeaveTrainingReport(config.orgName, monthKey, leaves, employees, 'excel')),
              disabled: false,
            },
            {
              title: 'মাস্টার বনাম রানিং পরিবর্তন রিপোর্ট',
              desc: 'মাস্টার অনুমোদনের পর সকল ডিউটি বদলির তালিকা',
              onPdf: () =>
                runAsync(() => exportMasterVsRunningReport(config.orgName, monthKey, comparison, 'pdf')),
              onExcel: () =>
                runAsync(() => exportMasterVsRunningReport(config.orgName, monthKey, comparison, 'excel')),
              disabled: false,
            },
            {
              title: 'অডিট লগ ও কাজের ইতিহাস',
              desc: 'সকল অনুমোদন, ওভাররাইড এবং পরিবর্তনের রেকর্ড',
              onPdf: () => handleAuditExport('pdf'),
              onExcel: () => handleAuditExport('excel'),
              disabled: false,
            },
          ].map((rep) => (
            <div
              key={rep.title}
              className="rounded-xl border border-slate-200 p-3.5 flex flex-wrap items-center justify-between gap-2.5"
            >
              <div>
                <p className="text-sm font-bold text-slate-900">{rep.title}</p>
                <p className="text-xs text-slate-500">{rep.desc}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy || rep.disabled}
                  onClick={rep.onPdf}
                  className="min-h-[38px] px-3 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-40"
                >
                  PDF
                </button>
                <button
                  type="button"
                  disabled={busy || rep.disabled}
                  onClick={rep.onExcel}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40"
                >
                  Excel
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/* ============================================================================
   2. SETTINGS & PASSWORD PANEL
   ============================================================================ */

interface SettingsPanelProps {
  token: string;
  config: OrgConfig;
  onRefresh: () => Promise<void>;
}

export function SettingsPanel({ token, config, onRefresh }: SettingsPanelProps) {
  const [orgName, setOrgName] = useState(config.orgName);
  const [morningStaffing, setMorningStaffing] = useState(config.morningStaffing);
  const [eveningStaffing, setEveningStaffing] = useState(config.eveningStaffing);
  const [defaultNightStaffing, setDefaultNightStaffing] = useState(config.defaultNightStaffing);
  const [candidatesText, setCandidatesText] = useState(
    config.dynamicNightStaffingCandidates.join(', ')
  );
  const [carryMode, setCarryMode] = useState(config.monthlyDoCarryForwardMode);
  const [allowDouble, setAllowDouble] = useState(config.allowAdminConfirmedDoubleDuty);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Password Change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwBanner, setPwBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const parsedCandidates = candidatesText
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 100);

    const res = await fetch('/api/admin/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        orgName: orgName.trim(),
        morningStaffing: Number(morningStaffing),
        eveningStaffing: Number(eveningStaffing),
        defaultNightStaffing: Number(defaultNightStaffing),
        dynamicNightStaffingCandidates:
          parsedCandidates.length > 0 ? parsedCandidates : [3, 4],
        monthlyDoCarryForwardMode: carryMode,
        allowAdminConfirmedDoubleDuty: allowDouble,
        reason: 'সুপারভাইজার সেটিংস হালনাগাদ',
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setBanner({ type: 'err', text: json.error || 'সেটিংস সেভ করা যায়নি।' });
      return;
    }
    setBanner({ type: 'ok', text: 'নিয়ম ও সেটিংস সফলভাবে সংরক্ষিত হয়েছে।' });
    await onRefresh();
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwBanner(null);
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const json = await res.json();
    if (!res.ok) {
      setPwBanner({ type: 'err', text: json.error || 'পাসওয়ার্ড পরিবর্তন ব্যর্থ হয়েছে।' });
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setPwBanner({ type: 'ok', text: 'সুপারভাইজার পাসওয়ার্ড সফলভাবে পরিবর্তিত হয়েছে।' });
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
          <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
            <Settings className="w-5 h-5 text-teal-700" />
            হাসপাতাল ও রোস্টারের নিয়মাবলি
          </h2>
          <MiniManual
            title="সেটিংস সাহায্য"
            whatIsIt="প্রতি শিফটে কতজন নার্স থাকবেন, রাতের বিকল্প সংখ্যা (যেমন ৩, ৪) এবং হাসপাতালের নাম এখান থেকে ঠিক করা যায়।"
            howToUse="প্রয়োজনীয় সংখ্যাগুলো বদলে 'সেটিংস সেভ করুন' বাটনে চাপ দিন। নতুন খসড়া রোস্টার তৈরির সময় এই নিয়ম কাজ করবে।"
            compact
          />
        </div>

        {banner && (
          <div
            className={`mb-3 rounded-xl border px-4 py-2.5 text-sm font-semibold ${
              banner.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {banner.text}
          </div>
        )}

        <form onSubmit={handleSaveConfig} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                হাসপাতাল / বিভাগের নাম
              </label>
              <input
                type="text"
                required
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                রাতের স্টাফিং বিকল্পসমূহ (কমা দিয়ে, যেমন: 3, 4)
              </label>
              <input
                type="text"
                value={candidatesText}
                onChange={(e) => setCandidatesText(e.target.value)}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">সকালের স্টাফ</label>
              <input
                type="number"
                min={0}
                max={200}
                value={morningStaffing}
                onChange={(e) => setMorningStaffing(Number(e.target.value))}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">বিকেলের স্টাফ</label>
              <input
                type="number"
                min={0}
                max={200}
                value={eveningStaffing}
                onChange={(e) => setEveningStaffing(Number(e.target.value))}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                ডিফল্ট রাতের স্টাফ (S)
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={defaultNightStaffing}
                onChange={(e) => setDefaultNightStaffing(Number(e.target.value))}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                মাসিক D/o ক্যারি-ফরওয়ার্ড নিয়ম
              </label>
              <select
                value={carryMode}
                onChange={(e) =>
                  setCarryMode(
                    e.target.value as 'TRACK_ONLY_UNRESOLVED' | 'CARRY_FORWARD_ENABLED'
                  )
                }
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="TRACK_ONLY_UNRESOLVED">শুধু হিসাব দেখাও (মাস শেষে আলাদা)</option>
                <option value="CARRY_FORWARD_ENABLED">পরের মাসে পাওনা D/o যোগ করো</option>
              </select>
            </div>
            <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 pt-4">
              <input
                type="checkbox"
                checked={allowDouble}
                onChange={(e) => setAllowDouble(e.target.checked)}
                className="w-4 h-4 accent-teal-700"
              />
              জরুরি অবস্থায় সুপারভাইজার অনুমতিতে ডাবল ডিউটি অনুমোদন
            </label>
          </div>

          <button
            type="submit"
            className="min-h-[46px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800"
          >
            সেটিংস সেভ করুন
          </button>
        </form>
      </section>

      {/* Change Supervisor Password */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2 mb-3">
          <KeyRound className="w-5 h-5 text-teal-700" />
          সুপারভাইজার পাসওয়ার্ড পরিবর্তন
        </h3>
        {pwBanner && (
          <div
            className={`mb-3 rounded-xl border px-4 py-2.5 text-sm font-semibold ${
              pwBanner.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {pwBanner.text}
          </div>
        )}
        <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="বর্তমান পাসওয়ার্ড"
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="নতুন পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)"
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <button
            type="submit"
            className="min-h-[46px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
          >
            পাসওয়ার্ড পরিবর্তন করুন
          </button>
        </form>
      </section>
    </div>
  );
}

/* ============================================================================
   3. AUDIT LOG & BACKUP/RESTORE PANEL
   ============================================================================ */

interface AuditBackupPanelProps {
  token: string;
  onRefresh: () => Promise<void>;
}

export function AuditBackupPanel({ token, onRefresh }: AuditBackupPanelProps) {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/admin/audit?limit=120', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((json) => setLogs(json.logs ?? []))
      .catch(() => setLogs([]));
  }, [token]);

  const handleDownloadBackup = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/admin/backup', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const bundle = await res.json();
      if (!res.ok) throw new Error(bundle.error || 'ব্যাকআপ ডাউনলোড ব্যর্থ হয়েছে।');
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Nursing_Roster_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBanner({ type: 'ok', text: 'সম্পূর্ণ সিস্টেম ব্যাকআপ (চেকসামসহ) ডাউনলোড হয়েছে।' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'ত্রুটি হয়েছে।' });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setBanner(null);
    try {
      const text = await file.text();
      const bundle = JSON.parse(text);
      const res = await fetch('/api/admin/backup/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ bundle, dryRun: false }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'ব্যাকআপ রিস্টোর করা যায়নি।');
      setBanner({ type: 'ok', text: 'ব্যাকআপ সফলভাবে রিস্টোর হয়েছে!' });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'ফাইলটি সঠিক নয়।' });
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-semibold ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {banner.text}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              সম্পূর্ণ সিস্টেম ব্যাকআপ ও রিস্টোর
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              সব নার্স, রোস্টার, ছুটি ও অডিট লগ এক ফাইলে সুরক্ষিতভাবে সংরক্ষণ করুন।
            </p>
          </div>
          <MiniManual
            title="ব্যাকআপ সাহায্য"
            whatIsIt="মাসে অন্তত একবার ব্যাকআপ ফাইল ডাউনলোড করে রাখলে কখনো ডেটা হারাবে না।"
            howToUse="'ব্যাকআপ ডাউনলোড' বাটনে চাপ দিয়ে JSON ফাইল কম্পিউটারে বা গুগল ড্রাইভে রাখুন। দরকার হলে 'রিস্টোর' দিয়ে ফিরিয়ে আনুন।"
            compact
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={handleDownloadBackup}
            className="min-h-[46px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>ব্যাকআপ ডাউনলোড করুন</span>
          </button>

          <label className="min-h-[46px] px-5 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 flex items-center gap-2 cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>ব্যাকআপ ফাইল রিস্টোর করুন</span>
            <input
              type="file"
              accept="application/json"
              onChange={handleRestoreFile}
              className="hidden"
            />
          </label>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2 mb-3">
          <History className="w-5 h-5 text-teal-700" />
          সর্বশেষ কাজের ইতিহাস ও ওভাররাইড লগ ({toBanglaDigits(logs.length)} টি)
        </h3>
        <div className="space-y-2 max-h-[460px] overflow-y-auto">
          {logs.map((l) => (
            <div
              key={l.id}
              className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs flex flex-wrap items-start justify-between gap-2"
            >
              <div>
                <p className="font-bold text-slate-900">
                  {l.action === 'SUPERVISOR_RULE_OVERRIDE'
                    ? '⚠ সুপারভাইজার নিয়ম ওভাররাইড'
                    : l.action}{' '}
                  · <span className="font-medium text-teal-800">{l.actor}</span>
                </p>
                {l.reason && <p className="text-slate-600 mt-0.5">কারণ: {l.reason}</p>}
              </div>
              <span className="text-slate-400 tabular-nums shrink-0">
                {toBanglaDigits(l.createdAt.slice(0, 16).replace('T', ' '))}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
