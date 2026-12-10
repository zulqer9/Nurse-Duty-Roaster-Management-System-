/**
 * Calendar & Holiday Business Logic Module
 * Updated with Authorized Holiday Override Rule:
 *  - Same date Friday + Government Holiday = ONE (1) D/o Entitlement
 *  - Different dates = TWO (2) D/o Entitlements (1 for Friday + 1 for separate Holiday)
 */

import { CalendarDay, GovtHoliday, MonthCalendar } from './types';

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const WEEKDAY_NAMES_BN = [
  'রবিবার',
  'সোমবার',
  'মঙ্গলবার',
  'বুধবার',
  'বৃহস্পতিবার',
  'শুক্রবার',
  'শনিবার',
];

export const WEEKDAY_SHORT_BN = [
  'রবি',
  'সোম',
  'মঙ্গল',
  'বুধ',
  'বৃহঃ',
  'শুক্র',
  'শনি',
];

export const MONTH_NAMES_BN = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function toBanglaDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export function formatMonthTitleBn(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return toBanglaDigits(monthKey);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const monthName = MONTH_NAMES_BN[month - 1] ?? match[2];
  return `${monthName} ${toBanglaDigits(year)}`;
}

export function formatDateBn(dateISO: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!match) return toBanglaDigits(dateISO);
  const [, y, m, d] = match;
  const monthName = MONTH_NAMES_BN[Number(m) - 1] ?? m;
  return `${toBanglaDigits(Number(d))} ${monthName} ${toBanglaDigits(y)}`;
}

export function formatShortDateBn(dateISO: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!match) return toBanglaDigits(dateISO);
  const [, , m, d] = match;
  const monthName = MONTH_NAMES_BN[Number(m) - 1] ?? m;
  return `${toBanglaDigits(Number(d))} ${monthName}`;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatMonthKey(year: number, month: number): string {
  return `${year}-${pad2(month)}`;
}

export function parseMonthKey(monthKey: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    throw new Error(`অবৈধ মাসের ফরম্যাট: "${monthKey}"। YYYY-MM ফরম্যাট দিন।`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new Error(`অবৈধ মাস: "${monthKey}"।`);
  }
  return { year, month };
}

export function getPreviousMonthKey(monthKey: string): string {
  const { year, month } = parseMonthKey(monthKey);
  if (month === 1) {
    return formatMonthKey(year - 1, 12);
  }
  return formatMonthKey(year, month - 1);
}

export function getNextMonthKey(monthKey: string): string {
  const { year, month } = parseMonthKey(monthKey);
  if (month === 12) {
    return formatMonthKey(year + 1, 1);
  }
  return formatMonthKey(year, month + 1);
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  let current = monthKey;
  const steps = Math.abs(deltaMonths);
  for (let i = 0; i < steps; i++) {
    current = deltaMonths > 0 ? getNextMonthKey(current) : getPreviousMonthKey(current);
  }
  return current;
}

/**
 * Computes exact days in a month, handling 28/29 (leap year)/30/31 accurately.
 */
export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatDateISO(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function addDaysISO(dateISO: string, offsetDays: number): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return formatDateISO(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function isDateInRange(date: string, startDate: string, endDate: string): boolean {
  return date >= startDate && date <= endDate;
}

export function dateRangeOverlapsMonth(
  startDate: string,
  endDate: string,
  monthKey: string
): boolean {
  const { year, month } = parseMonthKey(monthKey);
  const days = getDaysInMonth(year, month);
  const monthStart = formatDateISO(year, month, 1);
  const monthEnd = formatDateISO(year, month, days);
  return startDate <= monthEnd && endDate >= monthStart;
}

/**
 * Builds the authoritative MonthCalendar with Friday & Government Holiday calculations.
 *
 * Authorized Holiday Override Rule:
 *  - If a date is BOTH Friday and a Government Holiday on the SAME date => ONE (1) D/o entitlement.
 *  - If Friday and a Government Holiday fall on DIFFERENT dates => TWO (2) D/o entitlements (1 each).
 */
export function buildMonthCalendar(
  monthKey: string,
  holidays: GovtHoliday[]
): MonthCalendar {
  const { year, month } = parseMonthKey(monthKey);
  const daysInMonth = getDaysInMonth(year, month);

  const holidaysByDate = new Map<string, GovtHoliday[]>();
  for (const h of holidays) {
    if (!h.date.startsWith(`${monthKey}-`)) continue;
    const list = holidaysByDate.get(h.date) ?? [];
    list.push(h);
    holidaysByDate.set(h.date, list);
  }

  const days: CalendarDay[] = [];
  let totalFridays = 0;
  let totalGovtHolidays = 0;
  let totalMonthlyDoEntitlement = 0;
  const overlappingFridayHolidays: string[] = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const date = formatDateISO(year, month, day);
    const weekdayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const isFriday = weekdayIndex === 5;
    const dayHolidays = holidaysByDate.get(date) ?? [];
    const isGovtHoliday = dayHolidays.length > 0;

    if (isFriday) totalFridays += 1;
    if (isGovtHoliday) totalGovtHolidays += 1;
    if (isFriday && isGovtHoliday) overlappingFridayHolidays.push(date);

    // Authorized Rule: Same date Friday + Govt Holiday = 1 D/o; separate dates = 1 each
    const doEntitlementCount = isFriday || isGovtHoliday ? 1 : 0;
    totalMonthlyDoEntitlement += doEntitlementCount;

    days.push({
      date,
      dayOfMonth: day,
      weekdayIndex,
      weekdayName: WEEKDAY_NAMES[weekdayIndex],
      weekdayShort: WEEKDAY_SHORT[weekdayIndex],
      weekdayBn: WEEKDAY_NAMES_BN[weekdayIndex],
      weekdayShortBn: WEEKDAY_SHORT_BN[weekdayIndex],
      isFriday,
      isGovtHoliday,
      holidayNames: dayHolidays.map((h) => h.name),
      doEntitlementCount,
    });
  }

  return {
    year,
    month,
    monthKey,
    daysInMonth,
    days,
    totalFridays,
    totalGovtHolidays,
    overlappingFridayHolidays,
    totalMonthlyDoEntitlement,
  };
}
