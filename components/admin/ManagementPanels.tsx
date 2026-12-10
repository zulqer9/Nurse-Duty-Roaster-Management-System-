'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarPlus,
  Edit3,
  Plus,
  QrCode,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  AvailabilitySuggestion,
  CellStatus,
  ConflictItem,
  ConflictSeverity,
  Employee,
  GovtHoliday,
  LeaveTrainingRecord,
  LeaveType,
  MonthCalendar,
  RosterComparisonRow,
  RosterRecord,
  ShiftCode,
} from '@/lib/domain/types';
import { formatDateBn, toBanglaDigits } from '@/lib/domain/calendar';
import { CELL_DISPLAY, LEAVE_TYPE_LABELS } from '../status-helpers';
import MiniManual from '../MiniManual';
import { SingleNurseQrModal } from '../QrCodeModal';
import SupervisorOverrideModal from './SupervisorOverrideModal';

/* ============================================================================
   1. EMPLOYEES PANEL (Single Department 'নার্সিং' + Full Add/Edit/QR/Reserved D/o)
   ============================================================================ */

interface EmployeesPanelProps {
  token: string;
  employees: Employee[];
  onOpenBulkQr: () => void;
  onRefresh: () => Promise<void>;
}

export function EmployeesPanel({
  token,
  employees,
  onOpenBulkQr,
  onRefresh,
}: EmployeesPanelProps) {
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Add Nurse state (Department is hardcoded to 'নার্সিং' server-side & UI)
  const [name, setName] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [designation, setDesignation] = useState('সিনিয়র স্টাফ নার্স');
  const [nightDutyEligible, setNightDutyEligible] = useState(true);
  const [initialReservedDo, setInitialReservedDo] = useState(0);

  // Edit Nurse modal state
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    employeeCode: '',
    designation: '',
    nightSequenceOrder: 1,
    isActive: true,
    dutyEligible: true,
    nightDutyEligible: true,
  });

  // Personal Reserved D/o adjustment modal state
  const [resDoEmp, setResDoEmp] = useState<Employee | null>(null);
  const [resDoDelta, setResDoDelta] = useState(1);
  const [resDoDate, setResDoDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [resDoReason, setResDoReason] = useState('');

  // Single QR preview
  const [qrEmp, setQrEmp] = useState<Employee | null>(null);

  const openEdit = (emp: Employee) => {
    setEditingEmp(emp);
    setEditForm({
      name: emp.name,
      employeeCode: emp.employeeCode,
      designation: emp.designation,
      nightSequenceOrder: emp.nightSequenceOrder,
      isActive: emp.isActive,
      dutyEligible: emp.dutyEligible,
      nightDutyEligible: emp.nightDutyEligible,
    });
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/admin/employees', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: name.trim(),
          employeeCode: employeeCode.trim(),
          designation: designation.trim() || 'সিনিয়র স্টাফ নার্স',
          nightDutyEligible,
          dutyEligible: true,
          isActive: true,
          initialPersonalReservedDo: Number(initialReservedDo) || 0,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'নার্স যোগ করা যায়নি।');
      setName('');
      setEmployeeCode('');
      setInitialReservedDo(0);
      setBanner({ type: 'ok', text: `${json.employee.name} সফলভাবে নার্সিং তালিকায় যুক্ত হয়েছেন।` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'ত্রুটি হয়েছে।' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/employees/${editingEmp.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: editForm.name.trim(),
          employeeCode: editForm.employeeCode.trim(),
          designation: editForm.designation.trim(),
          nightSequenceOrder: Number(editForm.nightSequenceOrder),
          isActive: editForm.isActive,
          dutyEligible: editForm.dutyEligible,
          nightDutyEligible: editForm.nightDutyEligible,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'তথ্য আপডেট করা যায়নি।');
      setEditingEmp(null);
      setBanner({ type: 'ok', text: `${json.employee.name}-এর তথ্য সফলভাবে আপডেট হয়েছে।` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'আপডেট ব্যর্থ হয়েছে।' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveReservedDo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resDoEmp) return;
    setBusy(true);
    setBanner(null);
    try {
      const deltaNum = Number(resDoDelta);
      const res = await fetch('/api/admin/reserved-do', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          employeeId: resDoEmp.id,
          date: resDoDate,
          delta: deltaNum,
          entryType: deltaNum > 0 ? 'MANUAL_CREDIT' : 'MANUAL_USE',
          reason: resDoReason.trim() || 'সুপারভাইজার সমন্বয়',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'নিজস্ব জমানো ছুটি আপডেট করা যায়নি।');
      setResDoEmp(null);
      setResDoReason('');
      setBanner({
        type: 'ok',
        text: `${resDoEmp.name}-এর নিজস্ব জমানো ছুটি আপডেট হয়েছে (বর্তমান ব্যালেন্স: ${toBanglaDigits(json.newBalance)} দিন)।`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'ত্রুটি হয়েছে।' });
    } finally {
      setBusy(false);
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

      {/* Add Nurse Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-teal-700" />
              নতুন নার্সিং অফিসার যোগ করুন
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              বিভাগ: নার্সিং (স্বয়ংক্রিয়ভাবে নির্ধারিত)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenBulkQr}
              className="min-h-[42px] px-3.5 rounded-xl bg-slate-900 text-white text-xs sm:text-sm font-semibold hover:bg-slate-800 flex items-center gap-1.5"
            >
              <QrCode className="w-4 h-4" />
              <span>ওয়ার্ডের দেয়ালের সব QR শিট</span>
            </button>
            <MiniManual
              title="নার্স তালিকা সাহায্য"
              whatIsIt="এখান থেকে নতুন নার্স যোগ করা, নাম/পদবী/রাতের সিরিয়াল এডিট করা, নিজস্ব জমানো ছুটি যোগ-বিয়োগ করা এবং QR কোড বের করা যায়।"
              howToUse="প্রতিটি নার্সের পাশে 'এডিট', 'নিজস্ব ছুটি' এবং 'QR' বাটন আছে। সব নার্সের QR একসাথে প্রিন্ট করে ওয়ার্ডের দেয়ালে লাগাতে উপরের কালো বাটনে চাপ দিন।"
              compact
            />
          </div>
        </div>

        <form onSubmit={handleAddEmployee} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="নার্সের পূর্ণ নাম *"
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm lg:col-span-2"
          />
          <input
            type="text"
            required
            value={employeeCode}
            onChange={(e) => setEmployeeCode(e.target.value)}
            placeholder="কোড (যেমন NUR-123) *"
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <input
            type="text"
            value={designation}
            onChange={(e) => setDesignation(e.target.value)}
            placeholder="পদবী"
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <input
            type="number"
            min={0}
            max={60}
            value={initialReservedDo}
            onChange={(e) => setInitialReservedDo(Number(e.target.value))}
            placeholder="শুরুর নিজস্ব ছুটি"
            title="শুরুর নিজস্ব জমানো ছুটি (R-D/o)"
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={nightDutyEligible}
                onChange={(e) => setNightDutyEligible(e.target.checked)}
                className="w-4 h-4 accent-teal-700"
              />
              রাতের ডিউটির জন্য উপযুক্ত
            </label>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[46px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50 flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>নার্স যোগ করুন</span>
            </button>
          </div>
        </form>
      </section>

      {/* Nurse List */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h3 className="text-base font-bold text-slate-900 mb-3">
          নার্সিং অফিসার তালিকা ({toBanglaDigits(employees.length)} জন)
        </h3>
        <div className="space-y-2">
          {employees.map((emp) => (
            <div
              key={emp.id}
              className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                emp.isActive ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-75'
              }`}
            >
              <div className="min-w-0">
                <p className="text-sm sm:text-base font-bold text-slate-900">
                  {toBanglaDigits(emp.nightSequenceOrder)}. {emp.name}{' '}
                  <span className="text-xs font-normal text-slate-500">({emp.employeeCode})</span>
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  {emp.designation} · {emp.isActive ? 'সক্রিয়' : 'নিষ্ক্রিয়'} ·{' '}
                  {emp.nightDutyEligible ? 'রাতের ডিউটি উপযুক্ত' : 'রাতের ডিউটি অব্যাহতি'} · নিজস্ব জমানো ছুটি:{' '}
                  <strong className="text-purple-800">
                    {toBanglaDigits(emp.personalReservedDoBalance)} দিন
                  </strong>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openEdit(emp)}
                  className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-1"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>এডিট</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResDoEmp(emp);
                    setResDoDelta(1);
                    setResDoReason('');
                  }}
                  className="min-h-[40px] px-3 rounded-lg border border-purple-200 bg-purple-50 text-xs font-semibold text-purple-900 hover:bg-purple-100"
                >
                  নিজস্ব ছুটি +/-
                </button>
                <button
                  type="button"
                  onClick={() => setQrEmp(emp)}
                  className="min-h-[40px] px-3 rounded-lg border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-900 hover:bg-teal-100 flex items-center gap-1"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>QR</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Edit Nurse Modal */}
      {editingEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-slate-900">নার্সের তথ্য এডিট করুন</h3>
              <button
                type="button"
                onClick={() => setEditingEmp(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">নাম *</label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">কোড *</label>
                  <input
                    type="text"
                    required
                    value={editForm.employeeCode}
                    onChange={(e) => setEditForm((f) => ({ ...f, employeeCode: e.target.value }))}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">রাতের সিরিয়াল</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={editForm.nightSequenceOrder}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, nightSequenceOrder: Number(e.target.value) }))
                    }
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">পদবী</label>
                <input
                  type="text"
                  value={editForm.designation}
                  onChange={(e) => setEditForm((f) => ({ ...f, designation: e.target.value }))}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="space-y-2 pt-1 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editForm.isActive}
                    onChange={(e) => setEditForm((f) => ({ ...f, isActive: e.target.checked }))}
                    className="w-4 h-4 accent-teal-700"
                  />
                  সক্রিয় নার্সিং অফিসার
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editForm.dutyEligible}
                    onChange={(e) => setEditForm((f) => ({ ...f, dutyEligible: e.target.checked }))}
                    className="w-4 h-4 accent-teal-700"
                  />
                  সাধারণ ডিউটির উপযুক্ত
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editForm.nightDutyEligible}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, nightDutyEligible: e.target.checked }))
                    }
                    className="w-4 h-4 accent-teal-700"
                  />
                  রাতের ডিউটির উপযুক্ত
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingEmp(null)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-300 text-sm font-semibold"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[44px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800"
                >
                  আপডেট সেভ করুন
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Personal Reserved D/o Modal */}
      {resDoEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">নিজস্ব জমানো ছুটি (R-D/o) সমন্বয়</h3>
                <p className="text-xs text-slate-500">
                  {resDoEmp.name} · বর্তমান জমা: {toBanglaDigits(resDoEmp.personalReservedDoBalance)} দিন
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResDoEmp(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveReservedDo} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    সংখ্যা (+ যোগ / - ব্যবহার)
                  </label>
                  <input
                    type="number"
                    required
                    min={-15}
                    max={15}
                    value={resDoDelta}
                    onChange={(e) => setResDoDelta(Number(e.target.value))}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">তারিখ</label>
                  <input
                    type="date"
                    required
                    value={resDoDate}
                    onChange={(e) => setResDoDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">কারণ *</label>
                <input
                  type="text"
                  required
                  value={resDoReason}
                  onChange={(e) => setResDoReason(e.target.value)}
                  placeholder="যেমন: অতিরিক্ত ডিউটি করায় ১ দিন জমা..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResDoEmp(null)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-300 text-sm font-semibold"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[44px] px-5 rounded-xl bg-purple-700 text-white text-sm font-semibold hover:bg-purple-800"
                >
                  সেভ করুন
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {qrEmp && <SingleNurseQrModal employee={qrEmp} onClose={() => setQrEmp(null)} />}
    </div>
  );
}

/* ============================================================================
   2. HOLIDAYS PANEL (Same-date Friday + Holiday = 1 D/o + Full Add/Edit/Delete)
   ============================================================================ */

interface HolidaysPanelProps {
  token: string;
  monthKey: string;
  calendar: MonthCalendar;
  onRefresh: () => Promise<void>;
}

export function HolidaysPanel({ token, monthKey, calendar, onRefresh }: HolidaysPanelProps) {
  const [holidays, setHolidays] = useState<GovtHoliday[]>([]);
  const [date, setDate] = useState(`${monthKey}-15`);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<GovtHoliday | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editName, setEditName] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/holidays', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => res.json())
      .then((json) => {
        if (active && json.holidays) setHolidays(json.holidays);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token, reloadTick]);

  const load = async () => setReloadTick((t) => t + 1);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const res = await fetch('/api/admin/holidays', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ date, name: name.trim() }),
    });
    const json = await res.json();
    if (!res.ok) {
      setBanner({ type: 'err', text: json.error || 'ছুটি যোগ করা যায়নি।' });
      return;
    }
    setName('');
    setBanner({ type: 'ok', text: 'সরকারি ছুটি সফলভাবে যোগ হয়েছে।' });
    await load();
    await onRefresh();
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const res = await fetch(`/api/admin/holidays/${editing.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ date: editDate, name: editName.trim() }),
    });
    const json = await res.json();
    if (!res.ok) {
      setBanner({ type: 'err', text: json.error || 'আপডেট করা যায়নি।' });
      return;
    }
    setEditing(null);
    setBanner({ type: 'ok', text: 'সরকারি ছুটির তথ্য আপডেট হয়েছে।' });
    await load();
    await onRefresh();
  };

  const handleDelete = async (id: number) => {
    const res = await fetch(`/api/admin/holidays/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setBanner({ type: 'ok', text: 'ছুটি মুছে ফেলা হয়েছে।' });
      await load();
      await onRefresh();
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
            <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <CalendarPlus className="w-5 h-5 text-teal-700" />
              সরকারি ছুটির তালিকা ও মাসিক D/o হিসাব
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              এই মাসে শুক্রবার: {toBanglaDigits(calendar.totalFridays)} টি · সরকারি ছুটি:{' '}
              {toBanglaDigits(calendar.totalGovtHolidays)} টি · মোট প্রাপ্য D/o:{' '}
              <strong className="text-emerald-800">
                {toBanglaDigits(calendar.totalMonthlyDoEntitlement)} দিন
              </strong>{' '}
              (একই তারিখে শুক্রবার ও সরকারি ছুটি পড়লে ১ দিন D/o ধরা হয়)।
            </p>
          </div>
          <MiniManual
            title="ছুটির নিয়ম"
            whatIsIt="সরকারি ছুটি ও শুক্রবারের সংখ্যা অনুযায়ী প্রতি মাসে প্রত্যেক নার্স কত দিন মাসিক ছুটি (D/o) পাবেন তা এখান থেকে নির্ধারিত হয়।"
            howToUse="নতুন সরকারি ছুটির তারিখ ও নাম দিয়ে যোগ করুন। একই তারিখে শুক্রবার ও সরকারি ছুটি হলে ১ দিন, আর ভিন্ন তারিখে হলে ২ দিন D/o হিসাব হবে।"
            compact
          />
        </div>

        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <input
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="সরকারি ছুটির নাম (যেমন: স্বাধীনতা দিবস)"
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <button
            type="submit"
            className="min-h-[46px] rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800"
          >
            সরকারি ছুটি যোগ করুন
          </button>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-2">
        {holidays.length === 0 ? (
          <p className="text-sm text-slate-500 text-center py-6">কোনো সরকারি ছুটি যোগ করা হয়নি।</p>
        ) : (
          holidays.map((h) => (
            <div
              key={h.id}
              className="rounded-xl border border-slate-200 px-3.5 py-3 flex flex-wrap items-center justify-between gap-2"
            >
              <div>
                <p className="text-sm font-bold text-slate-900">{h.name}</p>
                <p className="text-xs text-slate-500">{formatDateBn(h.date)}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(h);
                    setEditDate(h.date);
                    setEditName(h.name);
                  }}
                  className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                >
                  <Edit3 className="w-3.5 h-3.5" /> এডিট
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(h.id)}
                  className="min-h-[40px] px-3 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-red-700 hover:bg-red-100 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> মুছুন
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 border border-slate-200">
            <h3 className="text-base font-bold text-slate-900 mb-3">সরকারি ছুটি এডিট করুন</h3>
            <form onSubmit={handleSaveEdit} className="space-y-3">
              <input
                type="date"
                required
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-300 text-sm font-semibold"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold"
                >
                  আপডেট করুন
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   3. LEAVES & TRAINING PANEL (Full Add + Edit + Delete CRUD)
   ============================================================================ */

interface LeavesPanelProps {
  token: string;
  monthKey: string;
  employees: Employee[];
  onRefresh: () => Promise<void>;
}

export function LeavesPanel({ token, monthKey, employees, onRefresh }: LeavesPanelProps) {
  const [leaves, setLeaves] = useState<LeaveTrainingRecord[]>([]);
  const [employeeId, setEmployeeId] = useState<number>(employees[0]?.id ?? 0);
  const [type, setType] = useState<LeaveType>(LeaveType.SHORT_LEAVE);
  const [startDate, setStartDate] = useState(`${monthKey}-05`);
  const [endDate, setEndDate] = useState(`${monthKey}-07`);
  const [notes, setNotes] = useState('');
  const [editing, setEditing] = useState<LeaveTrainingRecord | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const empMap = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/leaves', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => res.json())
      .then((json) => {
        if (active && json.leaves) setLeaves(json.leaves);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token, reloadTick]);

  const load = async () => setReloadTick((t) => t + 1);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const res = await fetch('/api/admin/leaves', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        employeeId: Number(employeeId),
        type,
        startDate,
        endDate,
        blocksAllDuty: true,
        blocksNightDuty: true,
        notes: notes.trim() || undefined,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setBanner({ type: 'err', text: json.error || 'ছুটি/প্রশিক্ষণ যোগ করা যায়নি।' });
      return;
    }
    setNotes('');
    setBanner({ type: 'ok', text: 'ছুটি/প্রশিক্ষণ সফলভাবে সংরক্ষিত হয়েছে।' });
    await load();
    await onRefresh();
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const res = await fetch(`/api/admin/leaves/${editing.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        employeeId: editing.employeeId,
        type: editing.type,
        startDate: editing.startDate,
        endDate: editing.endDate,
        blocksAllDuty: editing.blocksAllDuty,
        blocksNightDuty: editing.blocksNightDuty,
        notes: editing.notes ?? '',
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setBanner({ type: 'err', text: json.error || 'আপডেট ব্যর্থ হয়েছে।' });
      return;
    }
    setEditing(null);
    setBanner({ type: 'ok', text: 'ছুটি/প্রশিক্ষণের তথ্য আপডেট হয়েছে।' });
    await load();
    await onRefresh();
  };

  const handleDelete = async (id: number) => {
    const res = await fetch(`/api/admin/leaves/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setBanner({ type: 'ok', text: 'রেকর্ড মুছে ফেলা হয়েছে।' });
      await load();
      await onRefresh();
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
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            নার্সদের ছুটি ও প্রশিক্ষণ যোগ করুন
          </h2>
          <MiniManual
            title="ছুটি ও প্রশিক্ষণ সাহায্য"
            whatIsIt="কোনো নার্স ছুটিতে বা প্রশিক্ষণে থাকলে তা এখানে এন্ট্রি করলে রোস্টার তৈরির সময় ওই দিনগুলোতে স্বয়ংক্রিয়ভাবে ডিউটি বসবে না।"
            howToUse="নার্সের নাম, ছুটির ধরন এবং শুরু-শেষের তারিখ দিয়ে সংরক্ষণ করুন। প্রয়োজনে নিচের তালিকা থেকে যেকোনো সময় এডিট বা মুছতে পারবেন।"
            compact
          />
        </div>

        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <select
            value={employeeId}
            onChange={(e) => setEmployeeId(Number(e.target.value))}
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          >
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
          <select
            value={type}
            onChange={(e) => setType(e.target.value as LeaveType)}
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          >
            {Object.values(LeaveType).map((lt) => (
              <option key={lt} value={lt}>
                {LEAVE_TYPE_LABELS[lt]}
              </option>
            ))}
          </select>
          <input
            type="date"
            required
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <input
            type="date"
            required
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="মন্তব্য (ঐচ্ছিক)"
            className="min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
          />
          <div className="sm:col-span-2 lg:col-span-5 flex justify-end">
            <button
              type="submit"
              className="min-h-[46px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800"
            >
              ছুটি / প্রশিক্ষণ যোগ করুন
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-2">
        {leaves.length === 0 ? (
          <p className="text-sm text-slate-500 text-center py-6">কোনো ছুটি বা প্রশিক্ষণের রেকর্ড নেই।</p>
        ) : (
          leaves.map((l) => {
            const emp = empMap.get(l.employeeId);
            return (
              <div
                key={l.id}
                className="rounded-xl border border-slate-200 px-3.5 py-3 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    {emp?.name ?? `নার্স #${l.employeeId}`} ·{' '}
                    <span className="font-medium text-teal-800">{LEAVE_TYPE_LABELS[l.type]}</span>
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {formatDateBn(l.startDate)} থেকে {formatDateBn(l.endDate)}
                    {l.notes ? ` · ${l.notes}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditing({ ...l })}
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 flex items-center gap-1"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> এডিট
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(l.id)}
                    className="min-h-[40px] px-3 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-red-700 flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> মুছুন
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 border border-slate-200">
            <h3 className="text-base font-bold text-slate-900 mb-3">ছুটি / প্রশিক্ষণ এডিট করুন</h3>
            <form onSubmit={handleSaveEdit} className="space-y-3">
              <select
                value={editing.type}
                onChange={(e) => setEditing({ ...editing, type: e.target.value as LeaveType })}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              >
                {Object.values(LeaveType).map((lt) => (
                  <option key={lt} value={lt}>
                    {LEAVE_TYPE_LABELS[lt]}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="date"
                  required
                  value={editing.startDate}
                  onChange={(e) => setEditing({ ...editing, startDate: e.target.value })}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
                <input
                  type="date"
                  required
                  value={editing.endDate}
                  onChange={(e) => setEditing({ ...editing, endDate: e.target.value })}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <input
                type="text"
                value={editing.notes ?? ''}
                onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                placeholder="মন্তব্য"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-300 text-sm font-semibold"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold"
                >
                  আপডেট সেভ করুন
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   4. EXCHANGE & MASTER-VS-RUNNING DIFF PANEL (With Supervisor Override Modal)
   ============================================================================ */

interface ExchangeDiffPanelProps {
  token: string;
  monthKey: string;
  calendar: MonthCalendar;
  employees: Employee[];
  running: RosterRecord | null;
  comparison: RosterComparisonRow[];
  onRefresh: () => Promise<void>;
}

export function ExchangeDiffPanel({
  token,
  monthKey,
  calendar,
  employees,
  running,
  comparison,
  onRefresh,
}: ExchangeDiffPanelProps) {
  const [date, setDate] = useState(calendar.days[0]?.date ?? `${monthKey}-01`);
  const [shift, setShift] = useState<ShiftCode>(ShiftCode.NIGHT);
  const [originalEmployeeId, setOriginalEmployeeId] = useState<number>(0);
  const [replacementEmployeeId, setReplacementEmployeeId] = useState<number>(0);
  const [reason, setReason] = useState('');
  const [sameDayEmergency, setSameDayEmergency] = useState(false);

  const [suggestions, setSuggestions] = useState<AvailabilitySuggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [overrideCtx, setOverrideCtx] = useState<{
    conflicts: ConflictItem[];
    error: string | null;
  } | null>(null);

  const assignedOnDateShift = useMemo(() => {
    if (!running) return [];
    const targetStatus =
      shift === ShiftCode.MORNING
        ? CellStatus.MORNING
        : shift === ShiftCode.EVENING
          ? CellStatus.EVENING
          : CellStatus.NIGHT;
    return running.assignments
      .filter((a) => a.date === date && a.status === targetStatus)
      .map((a) => employees.find((e) => e.id === a.employeeId))
      .filter((e): e is Employee => Boolean(e));
  }, [running, date, shift, employees]);

  const effectiveOriginalEmployeeId = useMemo(() => {
    if (assignedOnDateShift.some((e) => e.id === originalEmployeeId)) {
      return originalEmployeeId;
    }
    return assignedOnDateShift[0]?.id ?? 0;
  }, [assignedOnDateShift, originalEmployeeId]);

  useEffect(() => {
    if (!date) return;
    let active = true;
    fetch(
      `/api/public/availability?month=${encodeURIComponent(monthKey)}&date=${encodeURIComponent(date)}&type=RUNNING&shift=${shift}`
    )
      .then((r) => r.json())
      .then((json) => {
        if (!active) return;
        const list: AvailabilitySuggestion[] = json.suggestions ?? [];
        setSuggestions(list);
        const firstGood = list.find((s) => s.availability === 'AVAILABLE');
        if (firstGood) setReplacementEmployeeId(firstGood.employeeId);
      })
      .catch(() => {
        if (active) setSuggestions([]);
      });
    return () => {
      active = false;
    };
  }, [monthKey, date, shift]);

  const submitExchange = async (override?: { overridePassword: string; reason: string }) => {
    if (!running) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/admin/rosters/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          rosterId: running.id,
          date,
          shift,
          originalEmployeeId: Number(effectiveOriginalEmployeeId),
          replacementEmployeeId: Number(replacementEmployeeId),
          reason: override?.reason || reason.trim() || 'সুপারভাইজার অনুমোদিত ডিউটি বদলি',
          sameDayEmergency,
          allowDoubleDutyConfirm: Boolean(override),
          supervisorOverride: Boolean(override),
          overridePassword: override?.overridePassword,
        }),
      });
      const json = await res.json();
      if ((res.status === 409 || res.status === 422) && json.valid === false) {
        const conflicts: ConflictItem[] = (json.errors ?? []).map(
          (item: string | ConflictItem, i: number) =>
            typeof item === 'string'
              ? {
                  id: `ex-${i}`,
                  code: `EXCHANGE_${i}`,
                  severity: ConflictSeverity.ERROR,
                  date,
                  message: item,
                  ruleReference: 'Exchange Rule',
                }
              : item
        );
        setOverrideCtx({ conflicts, error: null });
        return;
      }
      if (!res.ok) {
        if (override) {
          setOverrideCtx((prev) =>
            prev ? { ...prev, error: json.error || 'পাসওয়ার্ড সঠিক নয়।' } : null
          );
          return;
        }
        throw new Error(json.error || 'ডিউটি বদলি সম্পন্ন করা যায়নি।');
      }
      setOverrideCtx(null);
      setReason('');
      setBanner({
        type: 'ok',
        text:
          shift === ShiftCode.NIGHT
            ? 'রাতের ডিউটি বদলি সম্পন্ন হয়েছে এবং পরের ২ দিনের N/o → D/o স্বয়ংক্রিয়ভাবে আপডেট করা হয়েছে।'
            : 'ডিউটি বদলি সফলভাবে সম্পন্ন হয়েছে এবং রানিং রোস্টারে আপডেট হয়েছে।',
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'ত্রুটি হয়েছে।' });
    } finally {
      setBusy(false);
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
        <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-teal-700" />
              রানিং রোস্টারে ডিউটি বদলি (Exchange / Replacement)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              রাতের ডিউটি বদলি করলে সিস্টেম নিজেই পরের N/o ও D/o বিশ্রামের দিন সমন্বয় করে দেয়।
            </p>
          </div>
          <MiniManual
            title="বদলি সাহায্য"
            whatIsIt="মাসের মাঝখানে কোনো নার্স অসুস্থ হলে বা ছুটি নিলে তাঁর বদলে ফ্রি থাকা অন্য নার্সকে বসানো যায়—মূল মাস্টার রোস্টার অক্ষত থাকে।"
            howToUse="তারিখ, শিফট, কার ডিউটি বদলাবেন এবং কে বদলি করবেন নির্বাচন করে কারণ লিখুন। কোনো নিয়ম ভঙ্গ হলে সুপারভাইজার পাসওয়ার্ড দিয়ে জোরপূর্বক অনুমোদন করতে পারবেন।"
            compact
          />
        </div>

        {!running ? (
          <p className="text-sm text-slate-600 bg-slate-50 rounded-xl p-4">
            এই মাসের মাস্টার রোস্টার এখনো অনুমোদিত হয়নি। আগে &ldquo;রোস্টার তৈরি ও সম্পাদনা&rdquo; থেকে মাস্টার অনুমোদন করুন।
          </p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">তারিখ</label>
                <select
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
                >
                  {calendar.days.map((d) => (
                    <option key={d.date} value={d.date}>
                      {toBanglaDigits(d.dayOfMonth)} ({d.weekdayBn})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">শিফট</label>
                <select
                  value={shift}
                  onChange={(e) => setShift(e.target.value as ShiftCode)}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
                >
                  <option value={ShiftCode.NIGHT}>রাত (রা)</option>
                  <option value={ShiftCode.MORNING}>সকাল (স)</option>
                  <option value={ShiftCode.EVENING}>বিকেল (বি)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  যাঁর ডিউটি বদলাবেন
                </label>
                <select
                  value={effectiveOriginalEmployeeId}
                  onChange={(e) => setOriginalEmployeeId(Number(e.target.value))}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
                >
                  {assignedOnDateShift.length === 0 ? (
                    <option value={0}>এই শিফটে কেউ নেই</option>
                  ) : (
                    assignedOnDateShift.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  যিনি বদলি ডিউটি করবেন
                </label>
                <select
                  value={replacementEmployeeId}
                  onChange={(e) => setReplacementEmployeeId(Number(e.target.value))}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
                >
                  {employees
                    .filter((e) => e.isActive && e.id !== effectiveOriginalEmployeeId)
                    .map((e) => {
                      const sug = suggestions.find((s) => s.employeeId === e.id);
                      const tag =
                        sug?.availability === 'AVAILABLE' && sug.priorityRank === 1
                          ? '✓ ফ্রি (সর্বোত্তম)'
                          : sug?.availability === 'AVAILABLE'
                            ? '✓ ফ্রি (D/o)'
                            : '⚠ ব্যস্ত/নিষেধ';
                      return (
                        <option key={e.id} value={e.id}>
                          {e.name} — {tag}
                        </option>
                      );
                    })}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="বদলির কারণ লিখুন (যেমন: অসুস্থতাজনিত ছুটি) *"
                className="flex-1 min-w-[220px] min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm"
              />
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={sameDayEmergency}
                  onChange={(e) => setSameDayEmergency(e.target.checked)}
                  className="w-4 h-4 accent-red-600"
                />
                জরুরি একই দিনের বদলি
              </label>
              <button
                type="button"
                disabled={busy || !effectiveOriginalEmployeeId || !replacementEmployeeId}
                onClick={() => submitExchange()}
                className="min-h-[46px] px-5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50"
              >
                {busy ? 'সম্পন্ন হচ্ছে...' : 'ডিউটি বদলি নিশ্চিত করুন'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Master vs Running Comparison Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h3 className="text-base font-bold text-slate-900 mb-3 flex items-center gap-2">
          <Users className="w-4 h-4 text-teal-700" />
          মাস্টার বনাম রানিং পরিবর্তন তালিকা ({toBanglaDigits(comparison.length)} টি)
        </h3>
        {comparison.length === 0 ? (
          <p className="text-sm text-slate-500 text-center py-6">
            মূল মাস্টার অনুমোদনের পর এখনো কোনো পরিবর্তন হয়নি।
          </p>
        ) : (
          <div className="space-y-2">
            {comparison.map((c, idx) => (
              <div
                key={`${c.date}-${c.employeeId}-${idx}`}
                className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <div>
                  <p className="font-bold text-slate-900">
                    {c.employeeName} · {formatDateBn(c.date)}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">কারণ: {c.changeReason}</p>
                </div>
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <span className={`px-2.5 py-1 rounded-lg ${CELL_DISPLAY[c.originalStatus].cellClass}`}>
                    {CELL_DISPLAY[c.originalStatus].shortLabel}
                  </span>
                  <span>→</span>
                  <span className={`px-2.5 py-1 rounded-lg ${CELL_DISPLAY[c.updatedStatus].cellClass}`}>
                    {CELL_DISPLAY[c.updatedStatus].shortLabel}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <SupervisorOverrideModal
        open={Boolean(overrideCtx)}
        conflicts={overrideCtx?.conflicts ?? []}
        defaultReason={reason}
        submitting={busy}
        error={overrideCtx?.error ?? null}
        onCancel={() => setOverrideCtx(null)}
        onConfirm={async (payload) => {
          await submitExchange(payload);
        }}
      />
    </div>
  );
}
