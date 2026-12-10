import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { buildMonthCalendar, formatMonthKey } from '@/lib/domain/calendar';
import { CellStatus, RosterType, SINGLE_DEPARTMENT } from '@/lib/domain/types';
import {
  getAvailabilityForDate,
  getEmployeeByCode,
  getEmployeeById,
  getLatestRoster,
  listEmployees,
  listHolidays,
  listLeaves,
} from '@/lib/services/roster-repository';

const querySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  type: z.enum(['RUNNING', 'MASTER']).optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const numericId = Number(id);
    const employee =
      Number.isInteger(numericId) && numericId > 0
        ? getEmployeeById(numericId)
        : getEmployeeByCode(decodeURIComponent(id));

    if (!employee) {
      return NextResponse.json({ error: 'নার্সিং অফিসারের তথ্য পাওয়া যায়নি।' }, { status: 404 });
    }

    const empId = employee.id;
    const { searchParams } = new URL(req.url);
    const parsed = querySchema.safeParse({
      month: searchParams.get('month') ?? undefined,
      date: searchParams.get('date') ?? undefined,
      type: searchParams.get('type') ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: 'সঠিক তারিখ বা মাস নির্বাচন করুন।' }, { status: 400 });
    }

    const today = new Date();
    const defaultMonth = formatMonthKey(today.getUTCFullYear(), today.getUTCMonth() + 1);
    const monthKey = parsed.data.month ?? defaultMonth;
    const requestedType =
      parsed.data.type === 'MASTER' ? RosterType.MASTER : RosterType.RUNNING;

    const holidays = listHolidays(monthKey);
    const calendar = buildMonthCalendar(monthKey, holidays);

    const roster =
      getLatestRoster(monthKey, requestedType) ??
      getLatestRoster(monthKey, RosterType.MASTER);

    const todayISO = today.toISOString().slice(0, 10);
    const defaultDateInMonth = todayISO.startsWith(`${monthKey}-`)
      ? todayISO
      : calendar.days[0].date;

    const selectedDate =
      parsed.data.date && parsed.data.date.startsWith(`${monthKey}-`)
        ? parsed.data.date
        : defaultDateInMonth;

    const empAssignments = roster
      ? roster.assignments.filter((a) => a.employeeId === empId)
      : [];
    const byDate = new Map(empAssignments.map((a) => [a.date, a]));

    const monthlySchedule = calendar.days.map((day) => {
      const cell = byDate.get(day.date);
      const status = cell?.status ?? CellStatus.OFF;
      const isAvailable = status === CellStatus.OFF || status === CellStatus.DO;
      return {
        date: day.date,
        dayOfMonth: day.dayOfMonth,
        weekdayShort: day.weekdayShort,
        weekdayShortBn: day.weekdayShortBn,
        weekdayBn: day.weekdayBn,
        isFriday: day.isFriday,
        isGovtHoliday: day.isGovtHoliday,
        holidayNames: day.holidayNames,
        status,
        secondaryShift: cell?.secondaryShift ?? null,
        isAvailable,
      };
    });

    const ledger = roster?.ledgers.find((l) => l.employeeId === empId) ?? null;

    const allEmployees = listEmployees().filter((e) => e.isActive);
    const cellOnDateByEmp = new Map(
      (roster?.assignments ?? [])
        .filter((a) => a.date === selectedDate)
        .map((a) => [a.employeeId, a])
    );

    const otherEmployeesStatus = allEmployees
      .filter((e) => e.id !== empId)
      .map((e) => {
        const cell = cellOnDateByEmp.get(e.id);
        const st = cell?.status ?? CellStatus.OFF;
        return {
          employeeId: e.id,
          employeeCode: e.employeeCode,
          name: e.name,
          designation: e.designation,
          department: SINGLE_DEPARTMENT,
          status: st,
          secondaryShift: cell?.secondaryShift ?? null,
          isAvailable: st === CellStatus.OFF || st === CellStatus.DO,
        };
      });

    const availabilitySuggestions = getAvailabilityForDate(monthKey, selectedDate, requestedType);

    const empLeaves = listLeaves()
      .filter((l) => l.employeeId === empId && l.startDate <= `${monthKey}-31` && l.endDate >= `${monthKey}-01`)
      .map((l) => ({
        id: l.id,
        type: l.type,
        startDate: l.startDate,
        endDate: l.endDate,
      }));

    return NextResponse.json({
      monthKey,
      selectedDate,
      rosterType: roster?.type ?? requestedType,
      employee: {
        id: employee.id,
        employeeCode: employee.employeeCode,
        name: employee.name,
        designation: employee.designation,
        department: SINGLE_DEPARTMENT,
        isActive: employee.isActive,
        dutyEligible: employee.dutyEligible,
        nightDutyEligible: employee.nightDutyEligible,
        personalReservedDoBalance: employee.personalReservedDoBalance,
      },
      calendar: {
        daysInMonth: calendar.daysInMonth,
        totalFridays: calendar.totalFridays,
        totalGovtHolidays: calendar.totalGovtHolidays,
        totalMonthlyDoEntitlement: calendar.totalMonthlyDoEntitlement,
      },
      monthlySchedule,
      freeAvailableDays: monthlySchedule
        .filter((d) => d.isAvailable)
        .map((d) => ({
          date: d.date,
          status: d.status,
        })),
      summary: ledger,
      leaves: empLeaves,
      otherEmployeesStatus,
      availabilitySuggestions,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'প্রোফাইল লোড করা যায়নি।' },
      { status: 500 }
    );
  }
}
