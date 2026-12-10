import { CellStatus, EmployeeMonthlyLedger, LeaveType, ShiftCode } from '@/lib/domain/types';
import { formatMonthTitleBn, toBanglaDigits } from '@/lib/domain/calendar';

export interface CellDisplayMeta {
  code: string;
  shortLabel: string;
  fullLabel: string;
  cellClass: string;
  strongBadgeClass: string;
  textClass: string;
}

/**
 * 100% Bengali Shift & Status Visual System
 * Crucial Visual Priority:
 *  - Night Duty ('রা'): Vivid Red highlight so nurses spot Night Duties immediately!
 *  - Distinct color-coding paired with Bengali text codes for every other shift.
 */
export const CELL_DISPLAY: Record<CellStatus, CellDisplayMeta> = {
  [CellStatus.NIGHT]: {
    code: 'রা',
    shortLabel: 'রাত',
    fullLabel: 'রাতের ডিউটি (রা)',
    cellClass: 'bg-[#DC2626] text-white font-bold',
    strongBadgeClass: 'bg-[#DC2626] text-white font-bold',
    textClass: 'text-[#B91C1C]',
  },
  [CellStatus.MORNING]: {
    code: 'স',
    shortLabel: 'সকাল',
    fullLabel: 'সকালের ডিউটি (স)',
    cellClass: 'bg-[#E0F2FE] text-[#0369A1] font-semibold',
    strongBadgeClass: 'bg-[#0284C7] text-white font-semibold',
    textClass: 'text-[#0369A1]',
  },
  [CellStatus.EVENING]: {
    code: 'বি',
    shortLabel: 'বিকেল',
    fullLabel: 'বিকেলের ডিউটি (বি)',
    cellClass: 'bg-[#FEF3C7] text-[#92400E] font-semibold',
    strongBadgeClass: 'bg-[#D97706] text-white font-semibold',
    textClass: 'text-[#B45309]',
  },
  [CellStatus.NO]: {
    code: 'N/o',
    shortLabel: 'নাইট অফ',
    fullLabel: 'নাইট অফ — রাতের পর ১ম বিশ্রাম (N/o)',
    cellClass: 'bg-[#E2E8F0] text-[#334155] font-medium',
    strongBadgeClass: 'bg-[#475569] text-white font-medium',
    textClass: 'text-[#475569]',
  },
  [CellStatus.DO]: {
    code: 'D/o',
    shortLabel: 'মাসিক ছুটি',
    fullLabel: 'মাসিক ছুটি (D/o)',
    cellClass: 'bg-[#DCFCE7] text-[#166534] font-semibold',
    strongBadgeClass: 'bg-[#16A34A] text-white font-semibold',
    textClass: 'text-[#15803D]',
  },
  [CellStatus.OFF]: {
    code: 'Off',
    shortLabel: 'ফ্রি',
    fullLabel: 'ফ্রি দিন (Off)',
    cellClass: 'bg-white text-[#64748B]',
    strongBadgeClass: 'bg-[#F1F5F9] text-[#475569]',
    textClass: 'text-[#64748B]',
  },
  [CellStatus.RESERVED_DO]: {
    code: 'R-D/o',
    shortLabel: 'নিজস্ব ছুটি',
    fullLabel: 'নিজস্ব জমানো ছুটি (R-D/o)',
    cellClass: 'bg-[#F3E8FF] text-[#6B21A8] font-semibold',
    strongBadgeClass: 'bg-[#7E22CE] text-white font-semibold',
    textClass: 'text-[#6B21A8]',
  },
  [CellStatus.LEAVE]: {
    code: 'ছুটি',
    shortLabel: 'ছুটি',
    fullLabel: 'অনুমোদিত ছুটি',
    cellClass: 'bg-[#FFE4E6] text-[#9F1239] font-medium',
    strongBadgeClass: 'bg-[#BE123C] text-white font-medium',
    textClass: 'text-[#BE123C]',
  },
  [CellStatus.TRAINING]: {
    code: 'প্রশি.',
    shortLabel: 'প্রশিক্ষণ',
    fullLabel: 'প্রশিক্ষণ',
    cellClass: 'bg-[#FFEDD5] text-[#9A3412] font-medium',
    strongBadgeClass: 'bg-[#C2410C] text-white font-medium',
    textClass: 'text-[#C2410C]',
  },
  [CellStatus.UNASSIGNED]: {
    code: '—',
    shortLabel: 'খালি',
    fullLabel: 'নির্ধারিত নয়',
    cellClass: 'bg-[#F8FAFC] text-[#94A3B8]',
    strongBadgeClass: 'bg-[#E2E8F0] text-[#64748B]',
    textClass: 'text-[#94A3B8]',
  },
};

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  [LeaveType.SHORT_LEAVE]: 'স্বল্পকালীন ছুটি (রাতের সিরিয়াল পরের দিকে সরে যাবে)',
  [LeaveType.LONG_LEAVE]: 'দীর্ঘ ছুটি (এই মাসে রাতের ডিউটি থাকবে না)',
  [LeaveType.ANNUAL_LEAVE]: 'বার্ষিক ছুটি (মাসিক D/o থেকে আলাদা)',
  [LeaveType.TRAINING]: 'প্রশিক্ষণ',
  [LeaveType.OTHER_RESTRICTION]: 'অন্যান্য সুপারভাইজার নিষেধাজ্ঞা',
};

export function formatSecondaryShiftCode(shift?: ShiftCode | null): string {
  if (!shift) return '';
  if (shift === ShiftCode.MORNING) return '+স';
  if (shift === ShiftCode.EVENING) return '+বি';
  if (shift === ShiftCode.NIGHT) return '+রা';
  return '';
}

export function formatMonthTitle(monthKey: string): string {
  return formatMonthTitleBn(monthKey);
}

/**
 * Plain-Bengali Duty Balance helper (zero technical jargon for nurses & supervisor).
 */
export function describeDutyBalancesBn(ledger: EmployeeMonthlyLedger | null | undefined, reservedBalance = 0) {
  if (!ledger) {
    return {
      nightSummary: 'এই মাসের হিসাব এখনো তৈরি হয়নি',
      nightTone: 'neutral' as const,
      doSummary: 'মাসিক ছুটির হিসাব নেই',
      doTone: 'neutral' as const,
      reservedSummary: `${toBanglaDigits(reservedBalance)} দিন নিজস্ব জমানো ছুটি আছে`,
    };
  }

  const nightBal = ledger.nightDutyBalance ?? (ledger.nightDutyCount - ledger.nightDutyTarget);
  let nightSummary = `রাতের ডিউটি সমান আছে (${toBanglaDigits(ledger.nightDutyCount)} রাত)`;
  let nightTone: 'extra' | 'owed' | 'neutral' = 'neutral';
  if (nightBal > 0) {
    nightSummary = `রাতের ডিউটি ${toBanglaDigits(nightBal)} দিন বেশি করেছেন (আগামী মাসে কম পাবেন)`;
    nightTone = 'extra';
  } else if (nightBal < 0) {
    nightSummary = `রাতের ডিউটি ${toBanglaDigits(Math.abs(nightBal))} দিন কম করেছেন`;
    nightTone = 'owed';
  } else if (ledger.previousMonthNightAdjustment < 0) {
    nightSummary = `গত মাসে বেশি করায় এই মাসে ${toBanglaDigits(Math.abs(ledger.previousMonthNightAdjustment))} রাত কম দেওয়া হয়েছে`;
    nightTone = 'neutral';
  }

  const doOwed = ledger.monthlyDoOwed ?? (ledger.monthlyDoEntitlement - ledger.actualMonthlyDo);
  let doSummary = `মাসিক ছুটি (D/o) পুরোপুরি পেয়েছেন (${toBanglaDigits(ledger.actualMonthlyDo)}/${toBanglaDigits(ledger.monthlyDoEntitlement)} দিন)`;
  let doTone: 'extra' | 'owed' | 'neutral' = 'neutral';
  if (doOwed > 0) {
    doSummary = `মাসিক ছুটি (D/o) আরও ${toBanglaDigits(doOwed)} দিন পাওনা আছে`;
    doTone = 'owed';
  } else if (doOwed < 0) {
    doSummary = `মাসিক ছুটি (D/o) ${toBanglaDigits(Math.abs(doOwed))} দিন অতিরিক্ত নিয়েছেন`;
    doTone = 'extra';
  }

  const resVal = ledger.personalReservedDoBalance ?? reservedBalance;
  const reservedSummary =
    resVal > 0
      ? `নিজস্ব জমানো ছুটি ${toBanglaDigits(resVal)} দিন জমা আছে`
      : resVal < 0
        ? `নিজস্ব ছুটি ${toBanglaDigits(Math.abs(resVal))} দিন আগাম নেওয়া আছে`
        : 'নিজস্ব জমানো ছুটি ০ দিন';

  return {
    nightSummary,
    nightTone,
    doSummary,
    doTone,
    reservedSummary,
  };
}
