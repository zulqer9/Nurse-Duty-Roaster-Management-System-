/**
 * Client-side Official A3 Landscape Excel (.xlsx) & Bengali-Shaped PDF (.pdf) Export Engine
 *
 * Exact Match to Official Hospital A3 Landscape Sheet:
 *  - Page 1 / Sheet 1:
 *      Header: "____________ মাসের নার্সিং অফিসারদের ডিউটি রোস্টার"
 *      Date Range: "তারিখ: ০১ / __ / ২০২_ ইং হইতে __ / __ / ২০২_ ইং পর্যন্ত"
 *      Grid: নং | নাম ও পদবী (তারিখ ও বার) | 1..31 (with Bengali weekdays) | 35 rows minimum
 *      Vivid red highlight on Night Duty ('রা') + clean Bengali codes ('স', 'বি', 'রা', 'N/o', 'D/o', 'Off')
 *  - Page 2 / Sheet 2:
 *      Plain-Bengali Summary & Duty Balance Ledger (Night extra/deficit, Monthly D/o owed/extra, Reserved D/o)
 *
 * Uses native browser HarfBuzz Bengali text shaping on high-DPI offscreen canvas embedded in A3 Landscape PDF
 * so every Bengali conjunct (যুক্তবর্ণ) renders with 100% print fidelity.
 */

'use client';

import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import {
  AuditLogEntry,
  CellStatus,
  Employee,
  EmployeeMonthlyLedger,
  LeaveTrainingRecord,
  MonthCalendar,
  RosterComparisonRow,
  RosterRecord,
} from './domain/types';
import {
  formatMonthTitleBn,
  MONTH_NAMES_BN,
  pad2,
  toBanglaDigits,
} from './domain/calendar';

export function statusToBanglaCode(status: CellStatus, secondary?: string | null): string {
  const base = (() => {
    switch (status) {
      case CellStatus.MORNING:
        return 'স';
      case CellStatus.EVENING:
        return 'বি';
      case CellStatus.NIGHT:
        return 'রা';
      case CellStatus.NO:
        return 'N/o';
      case CellStatus.DO:
        return 'D/o';
      case CellStatus.OFF:
        return 'Off';
      case CellStatus.RESERVED_DO:
        return 'R-D/o';
      case CellStatus.LEAVE:
        return 'ছুটি';
      case CellStatus.TRAINING:
        return 'প্রশি.';
      default:
        return '-';
    }
  })();
  if (!secondary) return base;
  const secCode = secondary === 'MORNING' ? 'স' : secondary === 'EVENING' ? 'বি' : 'রা';
  return `${base}+${secCode}`;
}

function getCellPdfColors(status: CellStatus): { bg: string; fg: string; bold: boolean } {
  switch (status) {
    case CellStatus.NIGHT:
      return { bg: '#FEE2E2', fg: '#B91C1C', bold: true };
    case CellStatus.MORNING:
      return { bg: '#E0F2FE', fg: '#0369A1', bold: true };
    case CellStatus.EVENING:
      return { bg: '#FEF3C7', fg: '#92400E', bold: true };
    case CellStatus.DO:
      return { bg: '#DCFCE7', fg: '#166534', bold: true };
    case CellStatus.NO:
      return { bg: '#F1F5F9', fg: '#334155', bold: false };
    case CellStatus.RESERVED_DO:
      return { bg: '#F3E8FF', fg: '#6B21A8', bold: true };
    case CellStatus.LEAVE:
      return { bg: '#FFE4E6', fg: '#9F1239', bold: true };
    case CellStatus.TRAINING:
      return { bg: '#FFEDD5', fg: '#9A3412', bold: true };
    default:
      return { bg: '#FFFFFF', fg: '#64748B', bold: false };
  }
}

function downloadWorkbook(wb: XLSX.WorkBook, filename: string) {
  XLSX.writeFile(wb, filename);
}

async function ensureFontsReady() {
  if (typeof document !== 'undefined' && document.fonts) {
    try {
      await document.fonts.ready;
    } catch {
      // continue with available fonts
    }
  }
}

const BN_FONT_STACK = '"Hind Siliguri", "Noto Sans Bengali", system-ui, sans-serif';

function buildA3HeaderTexts(calendar: MonthCalendar, label: 'Master' | 'Running' | 'Draft') {
  const monthNameBn = MONTH_NAMES_BN[calendar.month - 1] ?? String(calendar.month);
  const yearBn = toBanglaDigits(calendar.year);
  const monthPadBn = toBanglaDigits(pad2(calendar.month));
  const lastDayBn = toBanglaDigits(pad2(calendar.daysInMonth));
  const labelBn =
    label === 'Master' ? 'মাস্টার' : label === 'Running' ? 'রানিং' : 'খসড়া';

  const mainTitle = `${monthNameBn} ${yearBn} মাসের নার্সিং অফিসারদের ডিউটি রোস্টার (${labelBn})`;
  const dateRange = `তারিখ: ০১ / ${monthPadBn} / ${yearBn} ইং হইতে ${lastDayBn} / ${monthPadBn} / ${yearBn} ইং পর্যন্ত`;
  return { mainTitle, dateRange, monthTitleBn: formatMonthTitleBn(calendar.monthKey) };
}

/**
 * 1. Official A3 Landscape Excel Workbook (.xlsx)
 *  - Sheet 1: Exact A3 1-31 grid (padded to 35 rows) matching hospital reference
 *  - Sheet 2: Plain-Bengali Summary & Duty Balance Ledger
 */
export function exportMonthlyRosterExcel(params: {
  orgName: string;
  roster: RosterRecord;
  calendar: MonthCalendar;
  employees: Employee[];
  label: 'Master' | 'Running' | 'Draft';
}) {
  const { roster, calendar, employees, label } = params;
  const grid = new Map(roster.assignments.map((a) => [`${a.date}|${a.employeeId}`, a]));
  const activeEmps = employees.filter(
    (e) => e.isActive || roster.assignments.some((a) => a.employeeId === e.id)
  );

  const { mainTitle, dateRange } = buildA3HeaderTexts(calendar, label);
  const dayByNumber = new Map(calendar.days.map((d) => [d.dayOfMonth, d]));

  // Always 31 day columns (matching attached A3 sheet)
  const dayNumbers = Array.from({ length: 31 }, (_, i) => i + 1);

  const titleRow: (string | number)[] = Array(33).fill('');
  titleRow[2] = mainTitle;
  titleRow[22] = dateRange;

  const headerRow1: (string | number)[] = [
    'নং',
    'নাম ও পদবী',
    ...dayNumbers.map((d) => toBanglaDigits(d)),
  ];

  const headerRow2: (string | number)[] = [
    '',
    'তারিখ ও বার',
    ...dayNumbers.map((d) => {
      const info = dayByNumber.get(d);
      if (!info) return '—';
      return `${info.weekdayShortBn}${info.isGovtHoliday ? '*' : ''}`;
    }),
  ];

  const totalRows = Math.max(35, activeEmps.length);
  const bodyRows: (string | number)[][] = [];

  for (let i = 0; i < totalRows; i++) {
    const emp = activeEmps[i];
    if (!emp) {
      bodyRows.push([toBanglaDigits(i + 1), '', ...Array(31).fill('')]);
      continue;
    }
    const cells = dayNumbers.map((d) => {
      const info = dayByNumber.get(d);
      if (!info) return '';
      const c = grid.get(`${info.date}|${emp.id}`);
      return c ? statusToBanglaCode(c.status, c.secondaryShift) : '';
    });
    bodyRows.push([toBanglaDigits(i + 1), `${emp.name} (${emp.designation})`, ...cells]);
  }

  const footerRow: (string | number)[] = [
    'সংকেত:',
    'স = সকাল, বি = বিকেল, রা = রাত, N/o = নাইট অফ, D/o = মাসিক ছুটি, Off = ফ্রি, R-D/o = নিজস্ব ছুটি, ছুটি = অনুমোদিত ছুটি, প্রশি. = প্রশিক্ষণ',
  ];

  const ws = XLSX.utils.aoa_to_sheet([titleRow, [], headerRow1, headerRow2, ...bodyRows, [], footerRow]);
  ws['!merges'] = [
    { s: { r: 0, c: 2 }, e: { r: 0, c: 21 } },
    { s: { r: 0, c: 22 }, e: { r: 0, c: 32 } },
    { s: { r: 2, c: 0 }, e: { r: 3, c: 0 } },
  ];
  ws['!cols'] = [
    { wch: 5 },
    { wch: 30 },
    ...dayNumbers.map(() => ({ wch: 5.5 })),
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'A3_রোস্টার');

  // Sheet 2: Plain-Bengali Summary & Duty Balance Ledger
  const ledgerRows: (string | number)[][] = [
    [`${mainTitle} — মাসিক ডিউটি সারাংশ ও ব্যালেন্স`],
    [
      `রাতের স্টাফিং: প্রতি রাতে ${toBanglaDigits(roster.selectedNightStaffing)} জন | মাসিক প্রাপ্য D/o: ${toBanglaDigits(calendar.totalMonthlyDoEntitlement)} দিন (একই দিনে শুক্রবার ও সরকারি ছুটি = ১ দিন)`,
    ],
    [],
    [
      'নং',
      'কোড',
      'নার্সিং অফিসারের নাম',
      'সকাল (স)',
      'বিকেল (বি)',
      'রাত (রা)',
      'মোট ডিউটি',
      'নাইট অফ (N/o)',
      'মাসিক D/o প্রাপ্য',
      'মাসিক D/o পেয়েছেন',
      'D/o পাওনা/অতিরিক্ত',
      'রাতের ব্যালেন্স',
      'নিজস্ব জমানো ছুটি (R-D/o)',
    ],
    ...roster.ledgers.map((l, idx) => {
      const doOwed = l.monthlyDoOwed ?? l.monthlyDoEntitlement - l.actualMonthlyDo;
      const nightBal = l.nightDutyBalance ?? l.nightDutyCount - l.nightDutyTarget;
      return [
        toBanglaDigits(idx + 1),
        l.employeeCode,
        l.employeeName,
        toBanglaDigits(l.morningDutyCount),
        toBanglaDigits(l.eveningDutyCount),
        toBanglaDigits(l.nightDutyCount),
        toBanglaDigits(l.totalDutyCount),
        toBanglaDigits(l.noCount),
        toBanglaDigits(l.monthlyDoEntitlement),
        toBanglaDigits(l.actualMonthlyDo),
        doOwed > 0
          ? `${toBanglaDigits(doOwed)} দিন পাওনা`
          : doOwed < 0
            ? `${toBanglaDigits(Math.abs(doOwed))} দিন অতিরিক্ত`
            : 'সমান',
        nightBal > 0
          ? `${toBanglaDigits(nightBal)} রাত বেশি`
          : nightBal < 0
            ? `${toBanglaDigits(Math.abs(nightBal))} রাত কম`
            : 'সমান',
        toBanglaDigits(l.personalReservedDoBalance),
      ];
    }),
  ];
  const wsLedger = XLSX.utils.aoa_to_sheet(ledgerRows);
  wsLedger['!cols'] = [
    { wch: 5 },
    { wch: 11 },
    { wch: 26 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 11 },
    { wch: 13 },
    { wch: 15 },
    { wch: 16 },
    { wch: 18 },
    { wch: 15 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsLedger, 'ব্যালেন্স_সারাংশ');

  downloadWorkbook(wb, `Nursing_Roster_A3_${label}_${roster.monthKey}_v${roster.version}.xlsx`);
}

/**
 * 2. Official A3 Landscape PDF (.pdf) with 100% Native Bengali Shaping
 *  - Page 1: Exact A3 Landscape 1-31 grid (35 rows, red Night Duty 'রা') matching attached hospital format
 *  - Page 2: Plain-Bengali Summary & Duty Balance Ledger
 */
export async function exportMonthlyRosterPdf(params: {
  orgName: string;
  roster: RosterRecord;
  calendar: MonthCalendar;
  employees: Employee[];
  label: 'Master' | 'Running' | 'Draft';
}) {
  await ensureFontsReady();
  const { roster, calendar, employees, label } = params;
  const grid = new Map(roster.assignments.map((a) => [`${a.date}|${a.employeeId}`, a]));
  const activeEmps = employees.filter(
    (e) => e.isActive || roster.assignments.some((a) => a.employeeId === e.id)
  );
  const dayByNumber = new Map(calendar.days.map((d) => [d.dayOfMonth, d]));
  const { mainTitle, dateRange } = buildA3HeaderTexts(calendar, label);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3' });

  // High-DPI canvas proportions for A3 Landscape (420mm x 297mm -> 2520 x 1782 px @ ~152 DPI)
  const W = 2520;
  const H = 1782;
  const rowsPerPage = 35;
  const gridPageCount = Math.max(1, Math.ceil(Math.max(35, activeEmps.length) / rowsPerPage));

  for (let gp = 0; gp < gridPageCount; gp++) {
    if (gp > 0) doc.addPage('a3', 'landscape');

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // Top Title & Date Range (matching attached reference PDF layout!)
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 34px ${BN_FONT_STACK}`;
    ctx.fillText(mainTitle, W * 0.45, 58);

    // Subtle underline beneath header just like official form
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(W * 0.16, 82);
    ctx.lineTo(W * 0.74, 82);
    ctx.stroke();

    ctx.textAlign = 'right';
    ctx.font = `600 22px ${BN_FONT_STACK}`;
    ctx.fillStyle = '#1E293B';
    ctx.fillText(dateRange, W - 56, 60);

    // Table geometry
    const marginX = 56;
    const topY = 104;
    const tableW = W - marginX * 2;
    const colNoW = 68;
    const colNameW = 420;
    const dayCols = 31;
    const dayColW = (tableW - colNoW - colNameW) / dayCols;

    const headerRow1H = 44;
    const headerRow2H = 38;
    const bodyRowH = 42;

    // Header backgrounds
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(marginX, topY, tableW, headerRow1H + headerRow2H);

    // Highlight Fridays & Holidays in header row
    for (let d = 1; d <= dayCols; d++) {
      const info = dayByNumber.get(d);
      const x = marginX + colNoW + colNameW + (d - 1) * dayColW;
      if (!info) {
        ctx.fillStyle = '#F1F5F9';
        ctx.fillRect(x, topY, dayColW, headerRow1H + headerRow2H);
      } else if (info.isFriday || info.isGovtHoliday) {
        ctx.fillStyle = '#ECFDF5';
        ctx.fillRect(x, topY, dayColW, headerRow1H + headerRow2H);
      }
    }

    // Header labels
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'center';
    ctx.font = `700 22px ${BN_FONT_STACK}`;
    ctx.fillText('নং', marginX + colNoW / 2, topY + (headerRow1H + headerRow2H) / 2);

    ctx.font = `700 23px ${BN_FONT_STACK}`;
    ctx.fillText('নাম ও পদবী', marginX + colNoW + colNameW / 2, topY + headerRow1H / 2);
    ctx.font = `600 19px ${BN_FONT_STACK}`;
    ctx.fillStyle = '#334155';
    ctx.fillText('তারিখ ও বার', marginX + colNoW + colNameW / 2, topY + headerRow1H + headerRow2H / 2);

    for (let d = 1; d <= dayCols; d++) {
      const x = marginX + colNoW + colNameW + (d - 1) * dayColW;
      const info = dayByNumber.get(d);

      ctx.fillStyle = info?.isFriday || info?.isGovtHoliday ? '#166534' : '#0F172A';
      ctx.font = `700 21px ${BN_FONT_STACK}`;
      ctx.fillText(toBanglaDigits(d), x + dayColW / 2, topY + headerRow1H / 2);

      ctx.fillStyle = info?.isFriday || info?.isGovtHoliday ? '#15803D' : '#475569';
      ctx.font = `600 16px ${BN_FONT_STACK}`;
      ctx.fillText(
        info ? `${info.weekdayShortBn}${info.isGovtHoliday ? '*' : ''}` : '—',
        x + dayColW / 2,
        topY + headerRow1H + headerRow2H / 2
      );
    }

    // Body 35 rows
    const bodyStartY = topY + headerRow1H + headerRow2H;
    for (let r = 0; r < rowsPerPage; r++) {
      const globalIdx = gp * rowsPerPage + r;
      const emp = activeEmps[globalIdx];
      const y = bodyStartY + r * bodyRowH;

      // Subtle alternating stripe on name column only
      if (r % 2 === 1) {
        ctx.fillStyle = '#FAFAFA';
        ctx.fillRect(marginX, y, colNoW + colNameW, bodyRowH);
      }

      // Row Number
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'center';
      ctx.font = `600 19px ${BN_FONT_STACK}`;
      ctx.fillText(toBanglaDigits(globalIdx + 1), marginX + colNoW / 2, y + bodyRowH / 2);

      if (emp) {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#0F172A';
        ctx.font = `700 19px ${BN_FONT_STACK}`;
        ctx.fillText(emp.name, marginX + colNoW + 12, y + 15, colNameW - 22);

        ctx.fillStyle = '#475569';
        ctx.font = `500 14px ${BN_FONT_STACK}`;
        ctx.fillText(
          `${emp.designation} · ${emp.employeeCode}`,
          marginX + colNoW + 12,
          y + 32,
          colNameW - 22
        );

        for (let d = 1; d <= dayCols; d++) {
          const info = dayByNumber.get(d);
          const x = marginX + colNoW + colNameW + (d - 1) * dayColW;
          if (!info) {
            ctx.fillStyle = '#F8FAFC';
            ctx.fillRect(x, y, dayColW, bodyRowH);
            continue;
          }
          const cell = grid.get(`${info.date}|${emp.id}`);
          const status = cell?.status ?? CellStatus.OFF;
          const colors = getCellPdfColors(status);
          ctx.fillStyle = colors.bg;
          ctx.fillRect(x, y, dayColW, bodyRowH);

          ctx.fillStyle = colors.fg;
          ctx.textAlign = 'center';
          ctx.font = `${colors.bold ? '700' : '500'} ${status === CellStatus.NIGHT ? 21 : 17}px ${BN_FONT_STACK}`;
          const code = statusToBanglaCode(status, cell?.secondaryShift);
          ctx.fillText(code, x + dayColW / 2, y + bodyRowH / 2, dayColW - 4);
        }
      }
    }

    // Crisp black table grid lines
    const totalTableH = headerRow1H + headerRow2H + rowsPerPage * bodyRowH;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(marginX, topY, tableW, totalTableH);

    // Horizontal lines
    ctx.beginPath();
    ctx.moveTo(marginX + colNoW, topY + headerRow1H);
    ctx.lineTo(marginX + tableW, topY + headerRow1H);
    ctx.moveTo(marginX, bodyStartY);
    ctx.lineTo(marginX + tableW, bodyStartY);
    for (let r = 1; r < rowsPerPage; r++) {
      const y = bodyStartY + r * bodyRowH;
      ctx.moveTo(marginX, y);
      ctx.lineTo(marginX + tableW, y);
    }
    ctx.stroke();

    // Vertical lines
    ctx.beginPath();
    ctx.moveTo(marginX + colNoW, topY);
    ctx.lineTo(marginX + colNoW, topY + totalTableH);
    ctx.moveTo(marginX + colNoW + colNameW, topY);
    ctx.lineTo(marginX + colNoW + colNameW, topY + totalTableH);
    for (let d = 1; d < dayCols; d++) {
      const x = marginX + colNoW + colNameW + d * dayColW;
      ctx.moveTo(x, topY);
      ctx.lineTo(x, topY + totalTableH);
    }
    ctx.stroke();

    // Footer legend + Signatures
    const footY = topY + totalTableH + 34;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.font = `600 18px ${BN_FONT_STACK}`;
    ctx.fillText(
      'সংকেত: স = সকাল | বি = বিকেল | রা = রাত (লাল) | N/o = নাইট অফ | D/o = মাসিক ছুটি | Off = ফ্রি | R-D/o = নিজস্ব ছুটি | * = সরকারি ছুটি',
      marginX,
      footY
    );

    const sigY = H - 36;
    ctx.fillStyle = '#0F172A';
    ctx.font = `600 20px ${BN_FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.fillText('প্রস্তুতকারী: নার্সিং সুপারভাইজার', marginX, sigY);
    ctx.textAlign = 'right';
    ctx.fillText('অনুমোদনকারী: তত্ত্বাবধায়ক / বিভাগীয় প্রধান', W - marginX, sigY);

    doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 420, 297);
  }

  // Page 2: Summary & Plain-Bengali Duty Balance Sheet (A3 Landscape)
  doc.addPage('a3', 'landscape');
  const sumCanvas = document.createElement('canvas');
  sumCanvas.width = W;
  sumCanvas.height = H;
  const sctx = sumCanvas.getContext('2d');
  if (sctx) {
    sctx.fillStyle = '#FFFFFF';
    sctx.fillRect(0, 0, W, H);

    sctx.fillStyle = '#0F172A';
    sctx.textAlign = 'left';
    sctx.textBaseline = 'middle';
    sctx.font = `700 34px ${BN_FONT_STACK}`;
    sctx.fillText(`${mainTitle} — সারাংশ ও ডিউটি ব্যালেন্স (পৃষ্ঠা ২)`, 56, 60);

    sctx.fillStyle = '#475569';
    sctx.font = `500 21px ${BN_FONT_STACK}`;
    sctx.fillText(
      `প্রতি রাতে স্টাফ: ${toBanglaDigits(roster.selectedNightStaffing)} জন  |  মাসিক প্রাপ্য D/o: ${toBanglaDigits(calendar.totalMonthlyDoEntitlement)} দিন (একই দিনে শুক্রবার ও সরকারি ছুটি = ১ দিন)`,
      56,
      100
    );

    const cols = [
      { label: 'নং', w: 70, align: 'center' as const },
      { label: 'কোড', w: 150, align: 'center' as const },
      { label: 'নার্সিং অফিসারের নাম', w: 420, align: 'left' as const },
      { label: 'সকাল (স)', w: 150, align: 'center' as const },
      { label: 'বিকেল (বি)', w: 150, align: 'center' as const },
      { label: 'রাত (রা)', w: 150, align: 'center' as const },
      { label: 'মোট ডিউটি', w: 160, align: 'center' as const },
      { label: 'D/o পেয়েছেন', w: 180, align: 'center' as const },
      { label: 'রাতের ব্যালেন্স', w: 320, align: 'left' as const },
      { label: 'মাসিক D/o ব্যালেন্স', w: 360, align: 'left' as const },
      { label: 'নিজস্ব জমানো ছুটি', w: 298, align: 'center' as const },
    ];

    const startX = 56;
    const startY = 140;
    const headerH = 54;
    const rowH = 48;
    const totalW = cols.reduce((s, c) => s + c.w, 0);

    // Header row
    sctx.fillStyle = '#0F172A';
    sctx.fillRect(startX, startY, totalW, headerH);
    let cx = startX;
    for (const c of cols) {
      sctx.fillStyle = '#FFFFFF';
      sctx.font = `700 20px ${BN_FONT_STACK}`;
      sctx.textAlign = c.align;
      const tx = c.align === 'center' ? cx + c.w / 2 : cx + 14;
      sctx.fillText(c.label, tx, startY + headerH / 2, c.w - 16);
      cx += c.w;
    }

    const displayLedgers = roster.ledgers.slice(0, 32);
    displayLedgers.forEach((l, idx) => {
      const y = startY + headerH + idx * rowH;
      sctx.fillStyle = idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      sctx.fillRect(startX, y, totalW, rowH);

      const doOwed = l.monthlyDoOwed ?? l.monthlyDoEntitlement - l.actualMonthlyDo;
      const nightBal = l.nightDutyBalance ?? l.nightDutyCount - l.nightDutyTarget;
      const nightText =
        nightBal > 0
          ? `${toBanglaDigits(nightBal)} রাত বেশি (পরের মাসে কম)`
          : nightBal < 0
            ? `${toBanglaDigits(Math.abs(nightBal))} রাত কম`
            : 'সমান আছে';
      const doText =
        doOwed > 0
          ? `${toBanglaDigits(doOwed)} দিন পাওনা আছে`
          : doOwed < 0
            ? `${toBanglaDigits(Math.abs(doOwed))} দিন অতিরিক্ত নিয়েছেন`
            : 'পুরোপুরি সমান';

      const values = [
        toBanglaDigits(idx + 1),
        l.employeeCode,
        l.employeeName,
        toBanglaDigits(l.morningDutyCount),
        toBanglaDigits(l.eveningDutyCount),
        toBanglaDigits(l.nightDutyCount),
        toBanglaDigits(l.totalDutyCount),
        `${toBanglaDigits(l.actualMonthlyDo)} / ${toBanglaDigits(l.monthlyDoEntitlement)}`,
        nightText,
        doText,
        `${toBanglaDigits(l.personalReservedDoBalance)} দিন`,
      ];

      let vx = startX;
      values.forEach((val, colIdx) => {
        const c = cols[colIdx];
        sctx.fillStyle =
          colIdx === 5 ? '#B91C1C' : colIdx === 8 && nightBal > 0 ? '#B91C1C' : '#0F172A';
        sctx.font = `${colIdx === 2 || colIdx === 5 ? '700' : '500'} 19px ${BN_FONT_STACK}`;
        sctx.textAlign = c.align;
        const tx = c.align === 'center' ? vx + c.w / 2 : vx + 14;
        sctx.fillText(val, tx, y + rowH / 2, c.w - 18);
        vx += c.w;
      });
    });

    // Borders
    const fullH = headerH + displayLedgers.length * rowH;
    sctx.strokeStyle = '#CBD5E1';
    sctx.lineWidth = 1.5;
    sctx.strokeRect(startX, startY, totalW, fullH);
    for (let r = 1; r <= displayLedgers.length; r++) {
      const y = startY + headerH + r * rowH;
      sctx.beginPath();
      sctx.moveTo(startX, y);
      sctx.lineTo(startX + totalW, y);
      sctx.stroke();
    }
    let bx = startX;
    for (let ci = 0; ci < cols.length - 1; ci++) {
      bx += cols[ci].w;
      sctx.beginPath();
      sctx.moveTo(bx, startY);
      sctx.lineTo(bx, startY + fullH);
      sctx.stroke();
    }

    doc.addImage(sumCanvas.toDataURL('image/png'), 'PNG', 0, 0, 420, 297);
  }

  doc.save(`Nursing_Roster_A3_${label}_${roster.monthKey}_v${roster.version}.pdf`);
}

/**
 * Helper for Bengali Canvas-based A4 Landscape PDF Table for secondary reports
 */
async function exportBengaliTablePdf(params: {
  title: string;
  subtitle: string;
  filenameBase: string;
  headers: string[];
  rows: (string | number)[][];
}) {
  await ensureFontsReady();
  const { title, subtitle, filenameBase, headers, rows } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = 2100;
  const H = 1485;
  const rowsPerPage = 24;
  const totalPages = Math.max(1, Math.ceil(Math.max(1, rows.length) / rowsPerPage));

  for (let p = 0; p < totalPages; p++) {
    if (p > 0) doc.addPage('a4', 'landscape');
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 32px ${BN_FONT_STACK}`;
    ctx.fillText(title, 60, 62);

    ctx.fillStyle = '#475569';
    ctx.font = `500 20px ${BN_FONT_STACK}`;
    ctx.fillText(subtitle, 60, 102);

    const startX = 60;
    const startY = 142;
    const tableW = W - 120;
    const colW = tableW / Math.max(1, headers.length);
    const headerH = 50;
    const rowH = 48;

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(startX, startY, tableW, headerH);
    headers.forEach((h, idx) => {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 18px ${BN_FONT_STACK}`;
      ctx.fillText(h, startX + idx * colW + 12, startY + headerH / 2, colW - 20);
    });

    const pageRows = rows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    pageRows.forEach((row, rIdx) => {
      const y = startY + headerH + rIdx * rowH;
      ctx.fillStyle = rIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      ctx.fillRect(startX, y, tableW, rowH);
      row.forEach((val, cIdx) => {
        ctx.fillStyle = '#0F172A';
        ctx.font = `500 18px ${BN_FONT_STACK}`;
        ctx.fillText(String(val), startX + cIdx * colW + 12, y + rowH / 2, colW - 20);
      });
    });

    const fullH = headerH + pageRows.length * rowH;
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(startX, startY, tableW, fullH);

    doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 297, 210);
  }

  doc.save(`${filenameBase}.pdf`);
}

export async function exportTableReport(params: {
  title: string;
  subtitle: string;
  filenameBase: string;
  headers: string[];
  rows: (string | number)[][];
  format: 'excel' | 'pdf';
}) {
  const { title, subtitle, filenameBase, headers, rows, format } = params;
  if (format === 'excel') {
    const ws = XLSX.utils.aoa_to_sheet([[title], [subtitle], [], headers, ...rows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'রিপোর্ট');
    downloadWorkbook(wb, `${filenameBase}.xlsx`);
  } else {
    await exportBengaliTablePdf({ title, subtitle, filenameBase, headers, rows });
  }
}

export async function exportDailyRoster(params: {
  orgName: string;
  date: string;
  roster: RosterRecord;
  employees: Employee[];
  format: 'excel' | 'pdf';
}) {
  const { orgName, date, roster, employees, format } = params;
  const cells = new Map(
    roster.assignments.filter((a) => a.date === date).map((a) => [a.employeeId, a])
  );
  const rows = employees
    .filter((e) => e.isActive)
    .map((e) => {
      const c = cells.get(e.id);
      const status = c?.status ?? CellStatus.OFF;
      return [
        e.employeeCode,
        e.name,
        e.designation,
        statusToBanglaCode(status, c?.secondaryShift),
        status === CellStatus.OFF || status === CellStatus.DO ? 'ফ্রি / বদলি সম্ভব' : 'ব্যস্ত',
      ];
    });

  await exportTableReport({
    title: `${orgName} — দৈনিক ডিউটি তালিকা (${toBanglaDigits(date)})`,
    subtitle: 'নার্সিং বিভাগ',
    filenameBase: `Daily_Duty_${date}`,
    headers: ['কোড', 'নার্সের নাম', 'পদবী', 'ডিউটি', 'অবস্থা'],
    rows,
    format,
  });
}

export async function exportEmployeeMonthlyReport(params: {
  orgName: string;
  employee: Employee;
  roster: RosterRecord;
  calendar: MonthCalendar;
  format: 'excel' | 'pdf';
}) {
  const { orgName, employee, roster, calendar, format } = params;
  const byDate = new Map(
    roster.assignments.filter((a) => a.employeeId === employee.id).map((a) => [a.date, a])
  );
  const ledger = roster.ledgers.find((l) => l.employeeId === employee.id);

  const rows = calendar.days.map((d) => {
    const c = byDate.get(d.date);
    const status = c?.status ?? CellStatus.OFF;
    return [
      toBanglaDigits(d.date),
      d.weekdayBn,
      d.isFriday ? 'হ্যাঁ' : '—',
      d.isGovtHoliday ? d.holidayNames.join(', ') : '—',
      statusToBanglaCode(status, c?.secondaryShift),
    ];
  });

  await exportTableReport({
    title: `${orgName} — ${employee.name} (${formatMonthTitleBn(roster.monthKey)})`,
    subtitle: `সকাল: ${toBanglaDigits(ledger?.morningDutyCount ?? 0)} | বিকেল: ${toBanglaDigits(ledger?.eveningDutyCount ?? 0)} | রাত: ${toBanglaDigits(ledger?.nightDutyCount ?? 0)} | মাসিক D/o: ${toBanglaDigits(ledger?.actualMonthlyDo ?? 0)}/${toBanglaDigits(ledger?.monthlyDoEntitlement ?? calendar.totalMonthlyDoEntitlement)} | নিজস্ব ছুটি: ${toBanglaDigits(employee.personalReservedDoBalance)}`,
    filenameBase: `Nurse_Report_${employee.employeeCode}_${roster.monthKey}`,
    headers: ['তারিখ', 'বার', 'শুক্রবার', 'সরকারি ছুটি', 'ডিউটি'],
    rows,
    format,
  });
}

export async function exportNightDistributionReport(
  orgName: string,
  roster: RosterRecord,
  format: 'excel' | 'pdf'
) {
  await exportTableReport({
    title: `${orgName} — রাতের ডিউটি বণ্টন রিপোর্ট (${formatMonthTitleBn(roster.monthKey)})`,
    subtitle: `প্রতি রাতে ${toBanglaDigits(roster.selectedNightStaffing)} জন নার্স`,
    filenameBase: `Night_Duty_Report_${roster.monthKey}`,
    headers: ['কোড', 'নার্সের নাম', 'গত মাসের সমন্বয়', 'নির্ধারিত রাত', 'মোট রাত', 'নাইট অফ', 'মোট ডিউটি'],
    rows: roster.ledgers.map((l) => [
      l.employeeCode,
      l.employeeName,
      toBanglaDigits(l.previousMonthNightAdjustment),
      toBanglaDigits(l.nightDutyTarget),
      toBanglaDigits(l.nightDutyCount),
      toBanglaDigits(l.noCount),
      toBanglaDigits(l.totalDutyCount),
    ]),
    format,
  });
}

export async function exportDoBalanceReport(
  orgName: string,
  monthKey: string,
  ledgers: EmployeeMonthlyLedger[],
  format: 'excel' | 'pdf'
) {
  await exportTableReport({
    title: `${orgName} — মাসিক ছুটি (D/o) ও নিজস্ব ছুটি ব্যালেন্স (${formatMonthTitleBn(monthKey)})`,
    subtitle: 'একই দিনে শুক্রবার ও সরকারি ছুটি = ১ দিন D/o। নিজস্ব জমানো ছুটি আলাদাভাবে হিসাব করা হয়।',
    filenameBase: `DO_Balance_${monthKey}`,
    headers: ['কোড', 'নার্সের নাম', 'প্রাপ্য D/o', 'পেয়েছেন D/o', 'পাওনা/অতিরিক্ত', 'নিজস্ব জমানো ছুটি'],
    rows: ledgers.map((l) => {
      const owed = l.monthlyDoOwed ?? l.monthlyDoEntitlement - l.actualMonthlyDo;
      return [
        l.employeeCode,
        l.employeeName,
        toBanglaDigits(l.monthlyDoEntitlement),
        toBanglaDigits(l.actualMonthlyDo),
        owed > 0 ? `${toBanglaDigits(owed)} পাওনা` : owed < 0 ? `${toBanglaDigits(Math.abs(owed))} অতিরিক্ত` : 'সমান',
        `${toBanglaDigits(l.personalReservedDoBalance)} দিন`,
      ];
    }),
    format,
  });
}

export async function exportLeaveTrainingReport(
  orgName: string,
  monthKey: string,
  leaves: LeaveTrainingRecord[],
  employees: Employee[],
  format: 'excel' | 'pdf'
) {
  const empById = new Map(employees.map((e) => [e.id, e]));
  await exportTableReport({
    title: `${orgName} — ছুটি ও প্রশিক্ষণ রিপোর্ট (${formatMonthTitleBn(monthKey)})`,
    subtitle: 'স্বল্পকালীন, দীর্ঘ, বার্ষিক ছুটি ও প্রশিক্ষণের তালিকা',
    filenameBase: `Leave_Training_${monthKey}`,
    headers: ['কোড', 'নার্সের নাম', 'ধরন', 'শুরু', 'শেষ', 'মন্তব্য'],
    rows: leaves.map((l) => {
      const emp = empById.get(l.employeeId);
      return [
        emp?.employeeCode ?? String(l.employeeId),
        emp?.name ?? `নার্স #${l.employeeId}`,
        l.type,
        toBanglaDigits(l.startDate),
        toBanglaDigits(l.endDate),
        l.notes || '—',
      ];
    }),
    format,
  });
}

export async function exportMasterVsRunningReport(
  orgName: string,
  monthKey: string,
  rows: RosterComparisonRow[],
  format: 'excel' | 'pdf'
) {
  await exportTableReport({
    title: `${orgName} — মাস্টার বনাম রানিং পরিবর্তন রিপোর্ট (${formatMonthTitleBn(monthKey)})`,
    subtitle: `মোট পরিবর্তন: ${toBanglaDigits(rows.length)} টি`,
    filenameBase: `Master_vs_Running_${monthKey}`,
    headers: ['তারিখ', 'নার্সের নাম', 'আগের (মাস্টার)', 'বর্তমান (রানিং)', 'কারণ', 'পরিবর্তনকারী'],
    rows: rows.map((r) => [
      toBanglaDigits(r.date),
      r.employeeName,
      statusToBanglaCode(r.originalStatus, r.originalSecondaryShift),
      statusToBanglaCode(r.updatedStatus, r.updatedSecondaryShift),
      r.changeReason,
      r.changedBy,
    ]),
    format,
  });
}

export async function exportAuditHistoryReport(
  orgName: string,
  logs: AuditLogEntry[],
  format: 'excel' | 'pdf'
) {
  await exportTableReport({
    title: `${orgName} — কাজের ইতিহাস ও অডিট লগ`,
    subtitle: `সর্বশেষ ${toBanglaDigits(logs.length)} টি কার্যক্রম`,
    filenameBase: `Audit_Log_${new Date().toISOString().slice(0, 10)}`,
    headers: ['সময়', 'কার্যসম্পাদনকারী', 'কাজ', 'বিভাগ', 'কারণ'],
    rows: logs.map((l) => [
      toBanglaDigits(l.createdAt.slice(0, 16).replace('T', ' ')),
      l.actor,
      l.action,
      l.entityType,
      l.reason || '—',
    ]),
    format,
  });
}
