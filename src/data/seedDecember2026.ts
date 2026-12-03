import type { DayWeekdayInfo, MonthlySchedule, ParsedShift, ShiftHighlight, ShiftPresetOption, StaffGroup, StaffScheduleRow } from '../types/schedule.ts';

export const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'] as const;

export const STAFF_GROUPS: StaffGroup[] = ['노랑조', '연보라조', '회색조'];

export const SHIFT_PRESETS: ShiftPresetOption[] = [
  { code: '', label: '휴무', category: 'off' },
  { code: '주', label: '주간(주)', category: 'general' },
  { code: '야', label: '야간(야)', category: 'general' },
  { code: '1-2', label: '1-2호', category: 'unit' },
  { code: '3-4', label: '3-4호', category: 'unit' },
  { code: '5-7', label: '5-7호', category: 'unit' },
  { code: '8', label: '8호', category: 'unit' },
  { code: '8-9', label: '8-9호', category: 'unit' },
  { code: '10-11', label: '10-11호', category: 'unit' },
  { code: '12-14', label: '12-14호', category: 'unit' },
  { code: '9-12-14', label: '9-12-14호', category: 'unit' },
  { code: '교육', label: '교육', category: 'special' },
];

export function getDaysInYearMonth(yearMonth: string): number {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 31;
  }
  return new Date(year, month, 0).getDate();
}

export function getStartDayOfWeek(yearMonth: string): number {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 0;
  }
  return new Date(year, month - 1, 1).getDay();
}

export function getMonthWeekdays(yearMonth: string): DayWeekdayInfo[] {
  const daysInMonth = getDaysInYearMonth(yearMonth);
  const startDow = getStartDayOfWeek(yearMonth);
  const list: DayWeekdayInfo[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dow = (startDow + (d - 1)) % 7;
    list.push({ day: d, dow, label: WEEKDAY_NAMES[dow] });
  }
  return list;
}

export function formatYearMonthLabel(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  return `${Number(yStr)}년 ${Number(mStr)}월`;
}

export function parseShift(raw: string | undefined): ParsedShift {
  if (!raw || raw.trim() === '') {
    return { raw: '', label: '휴무', shortLabel: '-', highlight: null, isOff: true };
  }
  const parts = raw.split('|');
  const label = parts[0].trim();
  const hlRaw = parts[1]?.trim();
  const highlight: ShiftHighlight =
    hlRaw === 'red' || hlRaw === 'blue' || hlRaw === 'slash' ? hlRaw : null;
  if (!label) {
    return { raw: '', label: '휴무', shortLabel: '-', highlight: null, isOff: true };
  }
  return {
    raw: highlight ? `${label}|${highlight}` : label,
    label,
    shortLabel: label,
    highlight,
    isOff: false,
  };
}

export function buildShiftRaw(label: string, highlight: ShiftHighlight): string {
  const trimmed = label.trim();
  if (!trimmed || trimmed === '휴무') return '';
  return highlight ? `${trimmed}|${highlight}` : trimmed;
}

export function formatUnitDescription(label: string): string {
  if (/^\d+(-\d+)*$/.test(label)) {
    const units = label.split('-').map((num) => `${num}호`).join(' · ');
    return `${units} 담당`;
  }
  return `${label} 근무`;
}

export const DECEMBER_2026_STAFF: StaffScheduleRow[] = [
  {
    id: 1, name: '김정순(3)', group: '노랑조',
    shifts: ['', '8', '8-9|red', '야', '', '주|blue', '8', '8-9', '야', '', '', '8-9', '10-11', '8-9', '', '5-7', '1-2', '8|red', '야', '', '', '8-9', '8-9', '야', '', '8-9|red', '8', '10-11', '야', '', ''],
  },
  {
    id: 2, name: '유승희(2)', group: '노랑조',
    shifts: ['', '5-7', '5-7', '야', '', '', '5-7', '5-7', '야', '', '5-7', '5-7|red', '5-7', '야', '', '', '5-7', '5-7', '야', '', '3-4', '5-7', '주|blue', '야', '', '', '5-7|red', '5-7', '야', '', '5-7'],
  },
  {
    id: 3, name: '권완순(1)', group: '노랑조',
    shifts: ['', '3-4', '3-4', '주|blue', '', '3-4', '3-4', '3-4', '야', '', '', '3-4', '3-4|red', '야', '', '3-4', '3-4', '야', '야', '', '', '3-4', '3-4', '야', '', '3-4', '3-4', '야', '야', '', ''],
  },
  {
    id: 4, name: '이복남(1)', group: '연보라조',
    shifts: ['', '10-11', '10-11', '야', '야', '', '', '주|blue', '주|blue', '야', '', '10-11', '10-11', '10-11', '야', '', '', '10-11', '10-11', '야', '', '', '10-11', '10-11', '야', '', '10-11', '10-11', '10-11', '야', ''],
  },
  {
    id: 5, name: '신금숙(2)', group: '연보라조',
    shifts: ['', '1-2', '1-2', '10-11|red', '야', '', '', '1-2', '5-7', '야', '', '1-2', '주|blue', '5-7', '야', '', '', '1-2', '5-7', '야', '', '3-4', '5-7|red', '5-7', '야', '', '', '1-2', '3-4', '야', ''],
  },
  {
    id: 6, name: '정화순(2)', group: '연보라조',
    shifts: ['', '10-11', '5-7', '10-11', '야', '', '', '3-4|red', '', '야', '', '3-4', '10-11', '12-14', '야', '', '', '10-11', '12-14|red', '야', '', '5-7', '12-14', '3-4', '야', '', '3-4', '3-4', '12-14', '야', ''],
  },
  {
    id: 7, name: '이영자(1)', group: '노랑조',
    shifts: ['야', '', '', '3-4', '3-4', '야', '', '', '3-4|red', '3-4', '야', '', '3-4', '3-4', '3-4', '야', '', '', '3-4', '주|blue', '야', '', '3-4', '3-4', '3-4', '야', '', '', '3-4', '3-4', '야'],
  },
  {
    id: 8, name: '하은희(1)', group: '노랑조',
    shifts: ['야', '', '주|blue', '1-2', '1-2', '야', '', '', '1-2', '1-2|red', '야', '', '', '1-2', '1-2', '야', '', '', '1-2', '1-2', '야', '', '1-2', '1-2', '주|blue', '야', '', '', '1-2', '1-2', '야'],
  },
  {
    id: 9, name: '진미숙(0)', group: '노랑조',
    shifts: ['8', '', '', '8', '8-9', '', '', '10-11', '8', '', '8', '10-11', '8', '', '8-9', '8-9', '8', '주|blue', '8-9', '8-9', '', '주|blue', '8-9', '10-11', '', '8-9', '5-7', '8', '', '8-9', '8'],
  },
  {
    id: 10, name: '박영순(1)', group: '연보라조',
    shifts: ['5-7', '주|blue', '', '5-7', '5-7', '8-9', '야', '', '', '5-7', '야', '야', '', '', '5-7', '야', '야', '', '', '5-7', '5-7|red', '야', '', '5-7', '5-7', '5-7', '야', '', '', '5-7', '5-7'],
  },
  {
    id: 11, name: '옥귀남(2)', group: '연보라조',
    shifts: ['10-11', '야', '', '', '10-11', '10-11', '야', '', '', '10-11', '10-11', '야', '', '', '10-11', '10-11', '야', '', '주|blue', '10-11', '10-11', '야', '', '', '10-11|red', '10-11', '야', '', '5-7', '10-11', '주|blue'],
  },
  {
    id: 12, name: '박지은(1)', group: '연보라조',
    shifts: ['야', '야', '', '5-7', '12-14|red', '12-14', '야', '', '', '주|blue', '5-7', '야', '', '', '12-14', '12-14', '야', '', '', '12-14', '8', '야', '', '8', '8', '주', '야', '', '', '8-9', '3-4'],
  },
  {
    id: 13, name: '김인자(2)', group: '노랑조',
    shifts: ['1-2|red', '야', '야', '', '', '1-2', '1-2', '야', '', '8-9', '1-2|red', '5-7', '야', '', '', '1-2', '1-2', '야', '', '', '1-2', '1-2', '야', '', '1-2', '1-2', '1-2', '주|blue', '', '', '1-2'],
  },
  {
    id: 14, name: '김정연(2)', group: '노랑조',
    shifts: ['10-11', '3-4', '야', '', '주|blue', '12-14|red', '10-11', '야', '', '', '3-4', '12-14', '야', '', '', '10-11|red', '10-11', '야', '', '', '10-11', '12-14', '야', '', '', '12-14', '10-11', '야', '', '주|blue', '10-11'],
  },
  {
    id: 15, name: '김경애(3)', group: '노랑조',
    shifts: ['3-4', '1-2', '야', '', '교육', '', '3-4', '야', '', '12-14', '10-11', '8-9', '야', '', '', '5-7', '3-4|red', '', '', '3-4|red', '3-4', '1-2', '야', '', '', '3-4', '1-2', '야', '', '5-7', '교육|slash'],
  },
  {
    id: 16, name: '손영수(0)', group: '연보라조',
    shifts: ['야', '', '야', '', '야', '야', '', '야', '', '', '야', '야', '', '야', '야', '', '', '주|blue', '야', '', '야', '야', '', '주|blue', '야', '야', '', '야', '', '야', '야'],
  },
  {
    id: 17, name: '서지영(6)', group: '연보라조',
    shifts: ['', '야|red', '', '야', '', '야|red', '야', '', '야|red', '야', '', '주|blue', '야', '야', '', '야|red', '야', '', '야', '야', '', '야|red', '야', '', '야', '야', '', '', '야|red', '', '야'],
  },
  {
    id: 18, name: '형규순(0)', group: '회색조',
    shifts: ['주', '주', '', '주', '', '주', '주', '', '주', '주', '', '주', '주', '', '', '', '', '주', '주|blue', '주', '주', '주', '', '', '주', '주', '', '주', '주', '주', '주'],
  },
  {
    id: 19, name: '조준의(0)', group: '회색조',
    shifts: ['주', '', '주', '', '주', '주', '', '주', '', '주', '주', '주', '주', '', '', '', '', '', '주', '주', '주', '', '', '', '', '', '', '', '주', '주', '주'],
  },
  {
    id: 20, name: '김연정(0)', group: '회색조',
    shifts: ['3-4', '', '12-14', '1-2', '', '주|blue', '10-11', '12-14', '10-11', '', '3-4', '', '1-2', '10-11', '3-4', '', '5-7', '3-4', '3-4', '', '5-7', '10-11', '5-7', '', '10-11', '5-7', '', '', '8-9', '12-14', '10-11'],
  },
  {
    id: 21, name: '홍예주(0)', group: '회색조',
    shifts: ['1-2', '5-7', '', '3-4', '8-9', '5-7', '', '10-11', '10-11', '3-4', '', '', '1-2', '5-7', '8-9', '', '10-11', '5-7', '8-9', '', '1-2', '8-9', '12-14', '', '3-4', '12-14', '', '', '8-9', '12-14', '1-2'],
  },
  {
    id: 22, name: '정훈기(0)', group: '회색조',
    shifts: ['9-12-14', '9-12-14', '9-12-14', '9-12-14', '', '', '9-12-14', '', '9-12-14', '12-14', '9-12-14', '', '9-12-14', '12-14', '12-14', '', '9-12-14', '9-12-14', '12-14', '', '9-12-14', '12-14', '', '9-12-14', '9-12-14', '', '9-12-14', '9-12-14', '', '12-14', '9-12-14'],
  },
  {
    id: 23, name: '정상현(0)', group: '회색조',
    shifts: ['9-12-14', '9-12-14', '', '9-12-14', '9-12-14', '', '9-12-14', '12-14', '9-12-14', '', '9-12-14', '12-14', '9-12-14', '', '', '12-14', '9-12-14', '9-12-14', '', '12-14', '12-14', '', '12-14', '9-12-14', '9-12-14', '', '9-12-14', '12-14', '12-14', '', '9-12-14'],
  },
];

export const SEED_DECEMBER_2026: MonthlySchedule = {
  yearMonth: '2026-12',
  title: '2026년 12월 근무표',
  status: 'published',
  updatedAt: '2026-12-01T09:00:00.000Z',
  notes: '기본 편성표 (23명 · 노랑조/연보라조/회색조)',
  staff: DECEMBER_2026_STAFF,
};

/**
 * Resize or normalize shift array length to match target month's daysInMonth
 */
export function normalizeShiftsLength(shifts: string[], daysInMonth: number): string[] {
  const result = new Array<string>(daysInMonth).fill('');
  for (let i = 0; i < daysInMonth; i++) {
    result[i] = typeof shifts[i] === 'string' ? shifts[i] : '';
  }
  return result;
}

/**
 * Generate a balanced rotation draft for a target month based on existing staff roster
 */
export function generateAutoRotationStaff(
  baseRoster: Array<{ id: number; name: string; group: StaffGroup }>,
  yearMonth: string
): StaffScheduleRow[] {
  const daysInMonth = getDaysInYearMonth(yearMonth);
  const startDow = getStartDayOfWeek(yearMonth);

  // 5-day cycle for 노랑조 / 연보라조: [unitA, unitB, 야, 휴무, 휴무]
  const yellowUnits = ['8-9', '5-7', '3-4', '1-2', '10-11', '8'];
  const purpleUnits = ['10-11', '1-2', '5-7', '12-14', '3-4'];

  return baseRoster.map((member, idx) => {
    const shifts = new Array<string>(daysInMonth).fill('');

    if (member.group === '회색조') {
      // Weekday-oriented pattern (Mon-Fri work, Sun/Sat staggered rest)
      const isSeniorDayOnly = member.name.includes('형규순') || member.name.includes('조준의');
      const isNightFloor = member.name.includes('정훈기') || member.name.includes('정상현');
      for (let d = 0; d < daysInMonth; d++) {
        const dow = (startDow + d) % 7;
        const isRest = dow === 0 || (dow === 6 && (idx + Math.floor(d / 7)) % 2 === 0);
        if (isRest) {
          shifts[d] = '';
        } else if (isSeniorDayOnly) {
          shifts[d] = '주';
        } else if (isNightFloor) {
          shifts[d] = (d + idx) % 3 === 0 ? '12-14' : '9-12-14';
        } else {
          const pool = ['3-4', '1-2', '5-7', '8-9', '10-11', '12-14'];
          shifts[d] = pool[(d + idx) % pool.length];
        }
      }
    } else if (member.name.includes('손영수') || member.name.includes('서지영')) {
      // Dedicated night-cycle team (2 nights, 1 off, 2 nights, 2 off)
      const pattern = ['야', '야', '', '야', '', '주|blue', ''];
      for (let d = 0; d < daysInMonth; d++) {
        shifts[d] = pattern[(d + idx * 2) % pattern.length];
      }
    } else {
      const units = member.group === '노랑조' ? yellowUnits : purpleUnits;
      const offset = idx % 5;
      for (let d = 0; d < daysInMonth; d++) {
        const step = (d + offset) % 5;
        if (step === 0 || step === 1) {
          const unitCode = units[(idx + Math.floor((d + offset) / 5)) % units.length];
          shifts[d] = unitCode;
        } else if (step === 2) {
          shifts[d] = '야';
        } else {
          shifts[d] = '';
        }
      }
    }

    return {
      id: member.id,
      name: member.name,
      group: member.group,
      shifts,
    };
  });
}
