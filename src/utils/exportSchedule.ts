import type * as XLSXTypes from 'xlsx-js-style';
import type { CellObject, CellStyle, WorkSheet } from 'xlsx-js-style';
import type { MonthlySchedule, ParsedShift, StaffGroup } from '../types/schedule.ts';
import {
  countRedHighlightShifts,
  formatStaffNameWithRedCount,
  formatYearMonthLabel,
  getDaysInYearMonth,
  getMonthWeekdays,
  isPersonalLeaveShift,
  parseShift,
} from './scheduleHelpers.ts';
import { computeMonthlyTargetInfo, loadHolidaysForMonth } from './autoSchedule.ts';

async function loadXlsx(): Promise<typeof XLSXTypes> {
  const mod = await import('xlsx-js-style');
  return 'default' in mod && mod.default
    ? (mod.default as unknown as typeof XLSXTypes)
    : mod;
}

interface GroupHexTheme {
  headerBg: string;
  cellBg: string;
}

const GROUP_HEX_THEMES: Record<StaffGroup, GroupHexTheme> = {
  '1조': { headerBg: 'F4E842', cellBg: 'FAF5AA' },
  '2조': { headerBg: 'B8C0D8', cellBg: 'DFE3ED' },
  '3조': { headerBg: 'A7F3D0', cellBg: 'D7FAE9' },
  '4조': { headerBg: 'BAE6FD', cellBg: 'DCF3FE' },
  '5조': { headerBg: 'FED7AA', cellBg: 'FFEDD9' },
  '야간조': { headerBg: 'E9D5FF', cellBg: 'F5ECFF' },
  '팀장': { headerBg: 'FDE68A', cellBg: 'FEF3C7' },
  '부팀장': { headerBg: '99F6E4', cellBg: 'CCFBF1' },
  '주간조': { headerBg: 'A5F3FC', cellBg: 'CFFAFE' },
  '기타': { headerBg: 'E2E8F0', cellBg: 'EDF1F6' },
};

const DEFAULT_FONT_NAME = 'Malgun Gothic';

const THIN_BORDER: NonNullable<CellStyle['border']> = {
  top: { style: 'medium', color: { rgb: '334155' } },
  bottom: { style: 'medium', color: { rgb: '334155' } },
  left: { style: 'medium', color: { rgb: '334155' } },
  right: { style: 'medium', color: { rgb: '334155' } },
};

const SUMMARY_BORDER: NonNullable<CellStyle['border']> = {
  top: { style: 'medium', color: { rgb: '1E293B' } },
  bottom: { style: 'medium', color: { rgb: '334155' } },
  left: { style: 'medium', color: { rgb: '334155' } },
  right: { style: 'medium', color: { rgb: '334155' } },
};

function getGroupHexTheme(group: StaffGroup): GroupHexTheme {
  return GROUP_HEX_THEMES[group] ?? GROUP_HEX_THEMES['기타'];
}

function getShiftExcelStyle(parsed: ParsedShift, group: StaffGroup): CellStyle {
  const groupTheme = getGroupHexTheme(group);
  const baseAlignment: CellStyle['alignment'] = {
    horizontal: 'center',
    vertical: 'center',
  };

  const fontSize = parsed.label.length >= 6 ? 9 : 10;

  if (parsed.isOff) {
    return {
      fill: {
        patternType: 'solid',
        fgColor: { rgb: parsed.label === '지정휴무' ? 'D9F2B4' : groupTheme.cellBg },
      },
      font: { name: DEFAULT_FONT_NAME, sz: 10, color: { rgb: '94A3B8' } },
      alignment: baseAlignment,
      border: THIN_BORDER,
      numFmt: '@',
    };
  }

  if (parsed.highlight === 'red') {
    return {
      fill: { patternType: 'solid', fgColor: { rgb: 'B92B27' } },
      font: { name: DEFAULT_FONT_NAME, sz: fontSize, bold: true, color: { rgb: 'FFFFFF' } },
      alignment: baseAlignment,
      border: THIN_BORDER,
      numFmt: '@',
    };
  }

  if (parsed.highlight === 'blue') {
    return {
      fill: { patternType: 'solid', fgColor: { rgb: '1A4388' } },
      font: { name: DEFAULT_FONT_NAME, sz: fontSize, bold: true, color: { rgb: 'FFFFFF' } },
      alignment: baseAlignment,
      border: THIN_BORDER,
      numFmt: '@',
    };
  }

  if (parsed.highlight === 'slash') {
    return {
      fill: { patternType: 'solid', fgColor: { rgb: 'FEE2E2' } },
      font: { name: DEFAULT_FONT_NAME, sz: fontSize, bold: true, color: { rgb: '991B1B' } },
      alignment: baseAlignment,
      border: {
        top: { style: 'medium', color: { rgb: 'DC2626' } },
        bottom: { style: 'medium', color: { rgb: 'DC2626' } },
        left: { style: 'medium', color: { rgb: 'DC2626' } },
        right: { style: 'medium', color: { rgb: 'DC2626' } },
        diagonal: { style: 'thin', color: { rgb: 'F87171' }, diagonalUp: true },
      },
      numFmt: '@',
    };
  }

  if (parsed.label === '주') {
    return {
      fill: { patternType: 'solid', fgColor: { rgb: 'E0F2FE' } },
      font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '0C4A6E' } },
      alignment: baseAlignment,
      border: THIN_BORDER,
      numFmt: '@',
    };
  }

  if (parsed.label === '교육') {
    return {
      fill: { patternType: 'solid', fgColor: { rgb: 'D1FAE5' } },
      font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '064E3B' } },
      alignment: baseAlignment,
      border: THIN_BORDER,
      numFmt: '@',
    };
  }

  if (parsed.label === '연차') {
    return {
      fill: { patternType: 'solid', fgColor: { rgb: 'DBEAFE' } },
      font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '1E3A8A' } },
      alignment: baseAlignment,
      border: THIN_BORDER,
      numFmt: '@',
    };
  }

  return {
    fill: { patternType: 'solid', fgColor: { rgb: groupTheme.cellBg } },
    font: { name: DEFAULT_FONT_NAME, sz: fontSize, bold: true, color: { rgb: '0F172A' } },
    alignment: baseAlignment,
    border: THIN_BORDER,
    numFmt: '@',
  };
}

function computeDailyTotals(schedule: MonthlySchedule, daysInMonth: number) {
  const totals = Array.from({ length: daysInMonth }, () => ({ working: 0, night: 0 }));
  for (const s of schedule.staff) {
    for (let i = 0; i < daysInMonth; i++) {
      const parsed = parseShift(s.shifts[i]);
      if (!parsed.isOff && !isPersonalLeaveShift(parsed)) {
        totals[i].working++;
        if (parsed.label === '야') {
          totals[i].night++;
        }
      }
    }
  }
  return totals;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportScheduleToCsv(schedule: MonthlySchedule): void {
  const daysInMonth = getDaysInYearMonth(schedule.yearMonth);
  const weekdays = getMonthWeekdays(schedule.yearMonth);
  const dailyTotals = computeDailyTotals(schedule, daysInMonth);

  const toCsvPlainText = (val: string): string => {
    if (!val) return '""';
    const escaped = val.replace(/"/g, '""');
    return `"=""${escaped}"""`;
  };

  const header = ['연번', '성명', '조', ...weekdays.map((w) => `${w.day}일(${w.label})`)];
  const lines = [header.join(',')];

  for (const s of schedule.staff) {
    const displayName = formatStaffNameWithRedCount(s, daysInMonth);
    const cells = [
      String(s.id),
      `"${displayName.replace(/"/g, '""')}"`,
      `"${s.group}"`,
      ...weekdays.map((w) => toCsvPlainText(s.shifts[w.day - 1] || '')),
    ];
    lines.push(cells.join(','));
  }

  const daySummaryRow = [
    '""',
    '"주간 인원"',
    '""',
    ...dailyTotals.map((t) => toCsvPlainText(String(t.working - t.night))),
  ];
  const nightSummaryRow = [
    '""',
    '"야간 인원"',
    '""',
    ...dailyTotals.map((t) => toCsvPlainText(String(t.night))),
  ];
  lines.push(daySummaryRow.join(','), nightSummaryRow.join(','));

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `근무표_${schedule.yearMonth}.csv`);
}

function setCell(XLSX: typeof XLSXTypes, ws: WorkSheet, r: number, c: number, cell: CellObject) {
  const addr = XLSX.utils.encode_cell({ r, c });
  ws[addr] = cell;
}

export interface ExportScheduleOptions {
  titleSuffix?: string;
  filenamePrefix?: string;
  sheetNameSuffix?: string;
  holidays?: number[];
  targetHours?: number;
}

export async function buildScheduleWorkbook(
  schedule: MonthlySchedule,
  options?: ExportScheduleOptions
) {
  const XLSX = await loadXlsx();
  const daysInMonth = getDaysInYearMonth(schedule.yearMonth);
  const weekdays = getMonthWeekdays(schedule.yearMonth);
  const dailyTotals = computeDailyTotals(schedule, daysInMonth);
  const holidays = options?.holidays ?? loadHolidaysForMonth(schedule.yearMonth);
  const targetInfo = computeMonthlyTargetInfo(schedule.yearMonth, holidays);
  const targetHours = options?.targetHours ?? targetInfo.targetWorkdays * 8;

  const totalCols = 3 + daysInMonth + 5; // 연번, 성명, 조 + days + 주간, 야간, 휴무, 연차, 근무시간
  const daySummaryRowIdx = 3 + schedule.staff.length;
  const nightSummaryRowIdx = daySummaryRowIdx + 1;
  const totalRows = nightSummaryRowIdx + 1;

  const ws: WorkSheet = {};
  const merges: XLSXTypes.Range[] = [];

  // Row 0: Title Banner
  const titleStyle: CellStyle = {
    fill: { patternType: 'solid', fgColor: { rgb: 'EEF2FF' } },
    font: { name: DEFAULT_FONT_NAME, sz: 16, bold: true, color: { rgb: '1E293B' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BORDER,
  };
  const [yearStr, monthStr] = schedule.yearMonth.split('-');
  const paddedMonth = String(Number(monthStr) || monthStr).padStart(2, '0');
  const titleSuffix = options?.titleSuffix || '근무표';
  const titleText = `${yearStr}년 ${paddedMonth}월 ${titleSuffix}(${targetHours}시간)`;
  for (let c = 0; c < totalCols; c++) {
    setCell(XLSX, ws, 0, c, {
      t: 's',
      v: c === 0 ? titleText : '',
      s: titleStyle,
    });
  }
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } });

  // Row 1 & Row 2: Headers
  const baseHeaderStyle: CellStyle = {
    fill: { patternType: 'solid', fgColor: { rgb: 'E2E8F0' } },
    font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '1E293B' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BORDER,
  };

  const fixedLeftHeaders = ['연번', '성명', '조'];
  fixedLeftHeaders.forEach((label, idx) => {
    setCell(XLSX, ws, 1, idx, { t: 's', v: label, s: baseHeaderStyle });
    setCell(XLSX, ws, 2, idx, { t: 's', v: '', s: baseHeaderStyle });
    merges.push({ s: { r: 1, c: idx }, e: { r: 2, c: idx } });
  });

  weekdays.forEach((w, idx) => {
    const col = 3 + idx;
    const dayColor = w.dow === 0 ? 'DC2626' : w.dow === 6 ? '2563EB' : '1E293B';
    const dayBg = w.dow === 0 ? 'FEF2F2' : w.dow === 6 ? 'EFF6FF' : 'F1F5F9';

    setCell(XLSX, ws, 1, col, {
      t: 's',
      v: String(w.day),
      z: '@',
      s: {
        fill: { patternType: 'solid', fgColor: { rgb: dayBg } },
        font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: dayColor } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: THIN_BORDER,
        numFmt: '@',
      },
    });

    setCell(XLSX, ws, 2, col, {
      t: 's',
      v: w.label,
      z: '@',
      s: {
        fill: { patternType: 'solid', fgColor: { rgb: dayBg } },
        font: { name: DEFAULT_FONT_NAME, sz: 9, bold: true, color: { rgb: dayColor } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: THIN_BORDER,
        numFmt: '@',
      },
    });
  });

  const rightHeaders: Array<{ label: string; color: string; bg?: string }> = [
    { label: '주간', color: '334155' },
    { label: '야간', color: '4338CA' },
    { label: '휴무', color: '64748B' },
    { label: '연차', color: '1A4388', bg: 'E8EEF7' },
    { label: '근무시간', color: '065F46', bg: 'CBD5E1' },
  ];
  rightHeaders.forEach((h, idx) => {
    const col = 3 + daysInMonth + idx;
    const style: CellStyle = {
      fill: { patternType: 'solid', fgColor: { rgb: h.bg || 'E2E8F0' } },
      font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: h.color } },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: THIN_BORDER,
    };
    setCell(XLSX, ws, 1, col, { t: 's', v: h.label, s: style });
    setCell(XLSX, ws, 2, col, { t: 's', v: '', s: style });
    merges.push({ s: { r: 1, c: col }, e: { r: 2, c: col } });
  });

  // Staff Rows
  schedule.staff.forEach((staff, sIdx) => {
    const r = 3 + sIdx;
    const groupTheme = getGroupHexTheme(staff.group);
    const displayName = formatStaffNameWithRedCount(staff, daysInMonth);

    setCell(XLSX, ws, r, 0, {
      t: 'n',
      v: staff.id,
      s: {
        fill: { patternType: 'solid', fgColor: { rgb: groupTheme.headerBg } },
        font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '1E293B' } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: THIN_BORDER,
      },
    });

    setCell(XLSX, ws, r, 1, {
      t: 's',
      v: displayName,
      z: '@',
      s: {
        fill: { patternType: 'solid', fgColor: { rgb: groupTheme.headerBg } },
        font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '0F172A' } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: THIN_BORDER,
        numFmt: '@',
      },
    });

    setCell(XLSX, ws, r, 2, {
      t: 's',
      v: staff.group,
      z: '@',
      s: {
        fill: { patternType: 'solid', fgColor: { rgb: groupTheme.headerBg } },
        font: { name: DEFAULT_FONT_NAME, sz: 9, bold: true, color: { rgb: '1E293B' } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: THIN_BORDER,
        numFmt: '@',
      },
    });

    let work = 0;
    let off = 0;
    let night = 0;
    let leave = 0;

    for (let d = 0; d < daysInMonth; d++) {
      const parsed = parseShift(staff.shifts[d]);
      if (parsed.isOff) {
        off++;
      } else if (isPersonalLeaveShift(parsed)) {
        leave++;
      } else {
        work++;
        if (parsed.label === '야') night++;
      }

      setCell(XLSX, ws, r, 3 + d, {
        t: 's',
        v: parsed.isOff ? '' : parsed.label,
        z: '@',
        s: getShiftExcelStyle(parsed, staff.group),
      });
    }

    const nonNightWorkDays = work - night;
    const redCount = countRedHighlightShifts(staff.shifts, daysInMonth);
    const workHours = nonNightWorkDays * 8 + night * 9 + leave * 8 + redCount;

    const metricStyle = (color: string, bold = true, bg = 'F8FAFC'): CellStyle => ({
      fill: { patternType: 'solid', fgColor: { rgb: bg } },
      font: { name: DEFAULT_FONT_NAME, sz: 10, bold, color: { rgb: color } },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: THIN_BORDER,
    });

    setCell(XLSX, ws, r, 3 + daysInMonth, { t: 'n', v: nonNightWorkDays, s: metricStyle('0F172A', true) });
    setCell(XLSX, ws, r, 3 + daysInMonth + 1, { t: 'n', v: night, s: metricStyle('4338CA', true) });
    setCell(XLSX, ws, r, 3 + daysInMonth + 2, { t: 'n', v: off, s: metricStyle('64748B', false) });
    setCell(XLSX, ws, r, 3 + daysInMonth + 3, { t: 'n', v: leave, s: metricStyle('1A4388', true, leave > 0 ? 'E8EEF7' : 'F8FAFC') });
    setCell(XLSX, ws, r, 3 + daysInMonth + 4, { t: 'n', v: workHours, s: metricStyle('065F46', true, 'F1F5F9') });
  });

  // Last 2 Rows: 주간 인원 / 야간 인원
  const daySummaryLabelStyle: CellStyle = {
    fill: { patternType: 'solid', fgColor: { rgb: 'E2E8F0' } },
    font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '1E293B' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: SUMMARY_BORDER,
    numFmt: '@',
  };
  const nightSummaryBorder: NonNullable<CellStyle['border']> = {
    top: { style: 'medium', color: { rgb: '334155' } },
    bottom: { style: 'medium', color: { rgb: '1E293B' } },
    left: { style: 'medium', color: { rgb: '334155' } },
    right: { style: 'medium', color: { rgb: '334155' } },
  };
  const nightSummaryLabelStyle: CellStyle = {
    fill: { patternType: 'solid', fgColor: { rgb: 'E0E7FF' } },
    font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '3730A3' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: nightSummaryBorder,
    numFmt: '@',
  };

  for (let c = 0; c < 3; c++) {
    setCell(XLSX, ws, daySummaryRowIdx, c, {
      t: 's',
      v: c === 0 ? '주간 인원' : '',
      z: '@',
      s: daySummaryLabelStyle,
    });
    setCell(XLSX, ws, nightSummaryRowIdx, c, {
      t: 's',
      v: c === 0 ? '야간 인원' : '',
      z: '@',
      s: nightSummaryLabelStyle,
    });
  }
  merges.push({ s: { r: daySummaryRowIdx, c: 0 }, e: { r: daySummaryRowIdx, c: 2 } });
  merges.push({ s: { r: nightSummaryRowIdx, c: 0 }, e: { r: nightSummaryRowIdx, c: 2 } });

  dailyTotals.forEach((t, idx) => {
    const col = 3 + idx;
    setCell(XLSX, ws, daySummaryRowIdx, col, {
      t: 'n',
      v: t.working - t.night,
      s: {
        fill: { patternType: 'solid', fgColor: { rgb: 'F1F5F9' } },
        font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '0F172A' } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: SUMMARY_BORDER,
      },
    });
    setCell(XLSX, ws, nightSummaryRowIdx, col, {
      t: 'n',
      v: t.night,
      s: {
        fill: { patternType: 'solid', fgColor: { rgb: 'EEF2FF' } },
        font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '4338CA' } },
        alignment: { horizontal: 'center', vertical: 'center' },
        border: nightSummaryBorder,
      },
    });
  });

  const summaryRightTopStyle: CellStyle = {
    fill: { patternType: 'solid', fgColor: { rgb: 'E2E8F0' } },
    font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '475569' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: SUMMARY_BORDER,
    numFmt: '@',
  };
  const summaryRightBottomStyle: CellStyle = {
    fill: { patternType: 'solid', fgColor: { rgb: 'E2E8F0' } },
    font: { name: DEFAULT_FONT_NAME, sz: 10, bold: true, color: { rgb: '475569' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: nightSummaryBorder,
    numFmt: '@',
  };
  for (let i = 0; i < 5; i++) {
    const col = 3 + daysInMonth + i;
    setCell(XLSX, ws, daySummaryRowIdx, col, {
      t: 's',
      v: i === 0 ? '주8·야9·연8·조기+1' : '',
      z: '@',
      s: summaryRightTopStyle,
    });
    setCell(XLSX, ws, nightSummaryRowIdx, col, {
      t: 's',
      v: '',
      z: '@',
      s: summaryRightBottomStyle,
    });
  }
  merges.push({
    s: { r: daySummaryRowIdx, c: 3 + daysInMonth },
    e: { r: nightSummaryRowIdx, c: 3 + daysInMonth + 4 },
  });

  ws['!ref'] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: totalRows - 1, c: totalCols - 1 },
  });
  ws['!merges'] = merges;

  const colWidths = [
    5, // 연번
    12, // 성명
    6.2, // 조
    ...weekdays.map(() => 5.8), // 일자별
    5.8, // 주간
    5.8, // 야간
    5.8, // 휴무
    5.8, // 연차
    8.8, // 근무시간
  ];
  ws['!cols'] = colWidths.map((wch) => ({ wch }));

  // 용지(A3/A4 가로)의 위/아래 여백을 0.6cm(≈0.2362in), 좌우 0.25in으로 좁게 설정
  // A3 가로 printable ≈ 16.04in x 11.22in (1.429), A4 가로 printable ≈ 11.19in x 7.80in (1.436)
  const CM_TO_IN = 1 / 2.54;
  const verticalMarginIn = Number((0.6 * CM_TO_IN).toFixed(4)); // 0.6cm = 0.2362in
  const horizontalMarginIn = 0.25;

  const totalWidthWch = colWidths.reduce((sum, w) => sum + w, 0);
  const estimatedTableWidthPt = totalWidthWch * 5.9 + colWidths.length * 3.75;
  const printableAspect = 1.43;
  const targetTableHeightPt = (estimatedTableWidthPt / printableAspect) * 0.99;

  const titleRowHpt = 44;
  const dayNumRowHpt = 24;
  const weekdayRowHpt = 22;
  const daySummaryRowHpt = 24;
  const nightSummaryRowHpt = 24;
  const fixedRowsHpt =
    titleRowHpt + dayNumRowHpt + weekdayRowHpt + daySummaryRowHpt + nightSummaryRowHpt;
  const staffCount = Math.max(schedule.staff.length, 1);
  const staffRowHpt = Math.min(
    48,
    Math.max(22, Math.round((targetTableHeightPt - fixedRowsHpt) / staffCount))
  );

  ws['!rows'] = [
    { hpt: titleRowHpt },
    { hpt: dayNumRowHpt },
    { hpt: weekdayRowHpt },
    ...schedule.staff.map(() => ({ hpt: staffRowHpt })),
    { hpt: daySummaryRowHpt },
    { hpt: nightSummaryRowHpt },
  ];

  ws['!margins'] = {
    left: horizontalMarginIn,
    right: horizontalMarginIn,
    top: verticalMarginIn,
    bottom: verticalMarginIn,
    header: 0.1,
    footer: 0.1,
  };

  const wb = XLSX.utils.book_new();
  const sheetSuffix = options?.sheetNameSuffix ? ` ${options.sheetNameSuffix}` : '';
  const sheetName = `${formatYearMonthLabel(schedule.yearMonth)}${sheetSuffix}`.slice(0, 31);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return { XLSX, wb };
}

function applyA3LandscapePrintSetup(XLSX: typeof XLSXTypes, rawBuffer: ArrayBuffer): Uint8Array {
  const inputBytes = new Uint8Array(rawBuffer);
  try {
    const cfb = XLSX.CFB.read(inputBytes, { type: 'array' });
    const entry = XLSX.CFB.find(cfb, '/xl/worksheets/sheet1.xml');
    if (!entry || !entry.content) return inputBytes;

    let xml = new TextDecoder().decode(Uint8Array.from(entry.content));

    if (!/<sheetPr\b/.test(xml)) {
      xml = xml.replace(/<dimension\b/, '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension');
    }
    if (!/<printOptions\b/.test(xml)) {
      xml = xml.replace(
        /<pageMargins\b/,
        '<printOptions horizontalCentered="1" verticalCentered="1"/><pageMargins'
      );
    }
    if (!/<pageSetup\b/.test(xml)) {
      xml = xml.replace(
        /(<pageMargins[^>]*\/>)/,
        '$1<pageSetup paperSize="8" orientation="landscape" fitToWidth="1" fitToHeight="1"/>'
      );
    }

    const encoded = new TextEncoder().encode(xml);
    entry.content = encoded;
    entry.size = encoded.length;

    const out = XLSX.CFB.write(cfb, { type: 'array', fileType: 'zip' }) as ArrayLike<number> | ArrayBuffer;
    return out instanceof ArrayBuffer ? new Uint8Array(out) : Uint8Array.from(out);
  } catch {
    return inputBytes;
  }
}

export async function buildStyledXlsxBytes(
  schedule: MonthlySchedule,
  options?: ExportScheduleOptions
): Promise<Uint8Array> {
  const { XLSX, wb } = await buildScheduleWorkbook(schedule, options);
  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return applyA3LandscapePrintSetup(XLSX, arrayBuffer);
}

export async function exportScheduleToXlsx(
  schedule: MonthlySchedule,
  options?: ExportScheduleOptions
): Promise<void> {
  const bytes = await buildStyledXlsxBytes(schedule, options);
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const filenamePrefix = options?.filenamePrefix || '근무표';
  triggerDownload(blob, `${filenamePrefix}_${schedule.yearMonth}.xlsx`);
}
