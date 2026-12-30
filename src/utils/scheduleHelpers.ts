import type {
  DayWeekdayInfo,
  MonthlySchedule,
  ParsedShift,
  ShiftHighlight,
  ShiftPresetOption,
  StaffGroup,
  StaffScheduleRow,
} from '../types/schedule.ts';

export const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'] as const;

export const STAFF_GROUPS: StaffGroup[] = [
  '1조',
  '2조',
  '3조',
  '4조',
  '5조',
  '야간조',
  '팀장',
  '부팀장',
  '주간조',
  '기타',
];

export function getDefaultGroupByStaffId(id: number): StaffGroup {
  if (id >= 1 && id <= 3) return '1조';
  if (id >= 4 && id <= 6) return '2조';
  if (id >= 7 && id <= 9) return '3조';
  if (id >= 10 && id <= 12) return '4조';
  if (id >= 13 && id <= 15) return '5조';
  if (id >= 16 && id <= 17) return '야간조';
  if (id === 18) return '팀장';
  if (id === 19) return '부팀장';
  if (id >= 20 && id <= 23) return '주간조';
  return '기타';
}

export function normalizeStaffGroup(group: unknown, staffId: number): StaffGroup {
  if (group === '기타' && staffId >= 18 && staffId <= 23) {
    return getDefaultGroupByStaffId(staffId);
  }
  if (typeof group === 'string' && (STAFF_GROUPS as readonly string[]).includes(group)) {
    return group as StaffGroup;
  }
  return getDefaultGroupByStaffId(staffId);
}

export const SHIFT_PRESETS: ShiftPresetOption[] = [
  { code: '', label: '휴무', category: 'off' },
  { code: '연차', label: '연차', category: 'special' },
  { code: '주', label: '주간(주)', category: 'general' },
  { code: '야', label: '야간(야)', category: 'general' },
  { code: '교육', label: '교육', category: 'special' },
  { code: '1-2', label: '1-2호', category: 'unit' },
  { code: '3-4', label: '3-4호', category: 'unit' },
  { code: '5-7', label: '5-7호', category: 'unit' },
  { code: '8', label: '8호', category: 'unit' },
  { code: '8-9', label: '8-9호', category: 'unit' },
  { code: '10-11', label: '10-11호', category: 'unit' },
  { code: '12-14', label: '12-14호', category: 'unit' },
  { code: '9-12-14', label: '9-12-14호', category: 'unit' },
];

export function getDaysInYearMonth(yearMonth: string): number {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!year || !month || month < 1 || month > 12) return 31;
  return new Date(year, month, 0).getDate();
}

export function getStartDayOfWeek(yearMonth: string): number {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!year || !month || month < 1 || month > 12) return 0;
  return new Date(year, month - 1, 1).getDay();
}

export function getMonthWeekdays(yearMonth: string): DayWeekdayInfo[] {
  const days = getDaysInYearMonth(yearMonth);
  const startDow = getStartDayOfWeek(yearMonth);
  const list: DayWeekdayInfo[] = [];
  for (let d = 1; d <= days; d++) {
    const dow = (startDow + (d - 1)) % 7;
    list.push({ day: d, dow, label: WEEKDAY_NAMES[dow] });
  }
  return list;
}

export function formatYearMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return yearMonth;
  return `${y}년 ${m}월`;
}

export function parseShift(raw?: string): ParsedShift {
  if (!raw || raw.trim() === '') {
    return {
      raw: '',
      label: '휴무',
      shortLabel: '-',
      highlight: null,
      isOff: true,
    };
  }
  const parts = raw.split('|');
  const label = (parts[0] || '').trim();
  const hlRaw = parts[1] ? parts[1].trim() : null;
  const highlight: ShiftHighlight =
    hlRaw === 'red' || hlRaw === 'blue' || hlRaw === 'slash' ? hlRaw : null;

  if (!label || label === '휴무') {
    return {
      raw: '',
      label: '휴무',
      shortLabel: '-',
      highlight: null,
      isOff: true,
    };
  }

  if (label === '지정휴무') {
    return {
      raw: '지정휴무',
      label: '지정휴무',
      shortLabel: '',
      highlight: null,
      isOff: true,
    };
  }

  return {
    raw,
    label,
    shortLabel: label,
    highlight,
    isOff: false,
  };
}

export function buildShiftRaw(label: string, highlight: ShiftHighlight = null): string {
  const clean = label.trim();
  if (!clean || clean === '휴무') return '';
  if (highlight) return `${clean}|${highlight}`;
  return clean;
}

export function isPersonalLeaveShift(parsed: ParsedShift): boolean {
  return (
    !parsed.isOff &&
    ((parsed.label === '주' && parsed.highlight === 'blue') || parsed.label === '연차')
  );
}

export function getStaffBaseName(name: string): string {
  const stripped = name.replace(/\s*\(\d+\)\s*$/, '').trim();
  return stripped || name.trim();
}

export function countRedHighlightShifts(shifts: string[], daysInMonth?: number): number {
  const len = typeof daysInMonth === 'number' ? Math.min(daysInMonth, shifts.length) : shifts.length;
  let count = 0;
  for (let i = 0; i < len; i++) {
    const parsed = parseShift(shifts[i]);
    if (!parsed.isOff && parsed.highlight === 'red') {
      count++;
    }
  }
  return count;
}

export function formatStaffNameWithRedCount(
  staff: Pick<StaffScheduleRow, 'name' | 'shifts'>,
  daysInMonth?: number
): string {
  const baseName = getStaffBaseName(staff.name);
  const redCount = countRedHighlightShifts(staff.shifts, daysInMonth);
  return `${baseName}(${redCount})`;
}

export function formatUnitDescription(label: string): string {
  if (/^\d+(-\d+)*$/.test(label)) {
    const units = label
      .split('-')
      .map((num) => `${num}호`)
      .join(' · ');
    return `${units} 담당`;
  }
  if (label === '야') return '야간 근무';
  if (label === '주') return '주간 근무';
  if (label === '교육') return '교육 일정';
  if (label === '연차') return '연차 휴가';
  return `${label} 근무`;
}

export function normalizeShiftsLength(shifts: string[], daysInMonth: number): string[] {
  const out = new Array<string>(daysInMonth).fill('');
  for (let i = 0; i < daysInMonth; i++) {
    out[i] = typeof shifts[i] === 'string' ? shifts[i] : '';
  }
  return out;
}

export function generateAutoRotationStaff(
  staffList: Array<Pick<StaffScheduleRow, 'id' | 'name' | 'group'>>,
  yearMonth: string
): StaffScheduleRow[] {
  const days = getDaysInYearMonth(yearMonth);
  const startDow = getStartDayOfWeek(yearMonth);
  const yellowUnits = ['8-9', '5-7', '3-4', '1-2', '10-11'];
  const purpleUnits = ['10-11', '1-2', '5-7', '12-14', '8-9'];
  const grayUnits = ['주', '주', '3-4', '1-2', '9-12-14', '9-12-14'];

  return staffList.map((staff, idx) => {
    const shifts = new Array<string>(days).fill('');
    if (staff.group === '야간조') {
      const phase = idx % 3;
      for (let d = 0; d < days; d++) {
        shifts[d] = (d + phase) % 3 === 2 ? '' : '야';
      }
    } else if (staff.group === '팀장' || staff.group === '부팀장') {
      for (let d = 0; d < days; d++) {
        const dow = (startDow + d) % 7;
        shifts[d] = dow === 0 || dow === 6 ? '' : '주';
      }
    } else if (staff.group === '주간조' || staff.group === '기타') {
      const unitCode = grayUnits[idx % grayUnits.length];
      for (let d = 0; d < days; d++) {
        const dow = (startDow + d) % 7;
        const cycle = (d + idx) % 6;
        if (dow === 0 || cycle === 4 || cycle === 5) {
          shifts[d] = '';
        } else {
          shifts[d] = unitCode;
        }
      }
    } else {
      const isOddGroup = staff.group === '1조' || staff.group === '3조' || staff.group === '5조';
      const pool = isOddGroup ? yellowUnits : purpleUnits;
      const unitCode = pool[idx % pool.length];
      const phase = idx % 5;
      for (let d = 0; d < days; d++) {
        const slot = (d + phase) % 5;
        if (slot === 0 || slot === 1) {
          shifts[d] = unitCode;
        } else if (slot === 2) {
          shifts[d] = '야';
        } else {
          shifts[d] = '';
        }
      }
    }
    return {
      id: staff.id,
      name: staff.name,
      group: staff.group,
      shifts,
    };
  });
}

export const SEED_DECEMBER_2026: MonthlySchedule = {
  yearMonth: '2026-12',
  title: '2026년 12월 근무표',
  status: 'published',
  updatedAt: '2026-12-01T09:00:00.000Z',
  notes: '초기 2026년 12월 기준 23명 근무표',
  staff: [
    {
      id: 1,
      name: '김정순',
      group: '1조',
      shifts: ['', '8', '8-9|red', '야', '', '주|blue', '8', '8-9', '야', '', '', '8-9', '10-11', '8-9', '', '5-7', '1-2', '8|red', '야', '', '', '8-9', '8-9', '야', '', '8-9|red', '8', '10-11', '야', '', ''],
    },
    {
      id: 2,
      name: '유승희',
      group: '1조',
      shifts: ['', '5-7', '5-7', '야', '', '', '5-7', '5-7', '야', '', '5-7', '5-7|red', '5-7', '야', '', '', '5-7', '5-7', '야', '', '3-4', '5-7', '주|blue', '야', '', '', '5-7|red', '5-7', '야', '', '5-7'],
    },
    {
      id: 3,
      name: '권완순',
      group: '1조',
      shifts: ['', '3-4', '3-4', '주|blue', '', '3-4', '3-4', '3-4', '야', '', '', '3-4', '3-4|red', '야', '', '3-4', '3-4', '야', '야', '', '', '3-4', '3-4', '야', '', '3-4', '3-4', '야', '야', '', ''],
    },
    {
      id: 4,
      name: '이복남',
      group: '2조',
      shifts: ['', '10-11', '10-11', '야', '야', '', '', '주|blue', '주|blue', '야', '', '10-11', '10-11', '10-11', '야', '', '', '10-11', '10-11', '야', '', '', '10-11', '10-11', '야', '', '10-11', '10-11', '10-11', '야', ''],
    },
    {
      id: 5,
      name: '신금숙',
      group: '2조',
      shifts: ['', '1-2', '1-2', '10-11|red', '야', '', '', '1-2', '5-7', '야', '', '1-2', '주|blue', '5-7', '야', '', '', '1-2', '5-7', '야', '', '3-4', '5-7|red', '5-7', '야', '', '', '1-2', '3-4', '야', ''],
    },
    {
      id: 6,
      name: '정화순',
      group: '2조',
      shifts: ['', '10-11', '5-7', '10-11', '야', '', '', '3-4|red', '', '야', '', '3-4', '10-11', '12-14', '야', '', '', '10-11', '12-14|red', '야', '', '5-7', '12-14', '3-4', '야', '', '3-4', '3-4', '12-14', '야', ''],
    },
    {
      id: 7,
      name: '이영자',
      group: '3조',
      shifts: ['야', '', '', '3-4', '3-4', '야', '', '', '3-4|red', '3-4', '야', '', '3-4', '3-4', '3-4', '야', '', '', '3-4', '주|blue', '야', '', '3-4', '3-4', '3-4', '야', '', '', '3-4', '3-4', '야'],
    },
    {
      id: 8,
      name: '하은희',
      group: '3조',
      shifts: ['야', '', '주|blue', '1-2', '1-2', '야', '', '', '1-2', '1-2|red', '야', '', '', '1-2', '1-2', '야', '', '', '1-2', '1-2', '야', '', '1-2', '1-2', '주|blue', '야', '', '', '1-2', '1-2', '야'],
    },
    {
      id: 9,
      name: '진미숙',
      group: '3조',
      shifts: ['8', '', '', '8', '8-9', '', '', '10-11', '8', '', '8', '10-11', '8', '', '8-9', '8-9', '8', '주|blue', '8-9', '8-9', '', '주|blue', '8-9', '10-11', '', '8-9', '5-7', '8', '', '8-9', '8'],
    },
    {
      id: 10,
      name: '박영순',
      group: '4조',
      shifts: ['5-7', '주|blue', '', '5-7', '5-7', '8-9', '야', '', '', '5-7', '야', '야', '', '', '5-7', '야', '야', '', '', '5-7', '5-7|red', '야', '', '5-7', '5-7', '5-7', '야', '', '', '5-7', '5-7'],
    },
    {
      id: 11,
      name: '옥귀남',
      group: '4조',
      shifts: ['10-11', '야', '', '', '10-11', '10-11', '야', '', '', '10-11', '10-11', '야', '', '', '10-11', '10-11', '야', '', '주|blue', '10-11', '10-11', '야', '', '', '10-11|red', '10-11', '야', '', '5-7', '10-11', '주|blue'],
    },
    {
      id: 12,
      name: '박지은',
      group: '4조',
      shifts: ['야', '야', '', '5-7', '12-14|red', '12-14', '야', '', '', '주|blue', '5-7', '야', '', '', '12-14', '12-14', '야', '', '', '12-14', '8', '야', '', '8', '8', '주', '야', '', '', '8-9', '3-4'],
    },
    {
      id: 13,
      name: '김인자',
      group: '5조',
      shifts: ['1-2|red', '야', '야', '', '', '1-2', '1-2', '야', '', '8-9', '1-2|red', '5-7', '야', '', '', '1-2', '1-2', '야', '', '', '1-2', '1-2', '야', '', '1-2', '1-2', '1-2', '주|blue', '', '', '1-2'],
    },
    {
      id: 14,
      name: '김정연',
      group: '5조',
      shifts: ['10-11', '3-4', '야', '', '주|blue', '12-14|red', '10-11', '야', '', '', '3-4', '12-14', '야', '', '', '10-11|red', '10-11', '야', '', '', '10-11', '12-14', '야', '', '', '12-14', '10-11', '야', '', '주|blue', '10-11'],
    },
    {
      id: 15,
      name: '김경애',
      group: '5조',
      shifts: ['3-4', '1-2', '야', '', '교육', '', '3-4', '야', '', '12-14', '10-11', '8-9', '야', '', '', '5-7', '3-4|red', '', '', '3-4|red', '3-4', '1-2', '야', '', '', '3-4', '1-2', '야', '', '5-7', '교육|slash'],
    },
    {
      id: 16,
      name: '손영수',
      group: '야간조',
      shifts: ['야', '', '야', '', '야', '야', '', '야', '', '', '야', '야', '', '야', '야', '', '', '주|blue', '야', '', '야', '야', '', '주|blue', '야', '야', '', '야', '', '야', '야'],
    },
    {
      id: 17,
      name: '서지영',
      group: '야간조',
      shifts: ['', '야|red', '', '야', '', '야|red', '야', '', '야|red', '야', '', '주|blue', '야', '야', '', '야|red', '야', '', '야', '야', '', '야|red', '야', '', '야', '야', '', '', '야|red', '', '야'],
    },
    {
      id: 18,
      name: '형규순',
      group: '팀장',
      shifts: ['주', '주', '', '주', '', '주', '주', '', '주', '주', '', '주', '주', '', '', '', '', '주', '주|blue', '주', '주', '주', '', '', '주', '주', '', '주', '주', '주', '주'],
    },
    {
      id: 19,
      name: '조준의',
      group: '부팀장',
      shifts: ['주', '', '주', '', '주', '주', '', '주', '', '주', '주', '주', '주', '', '', '', '', '', '주', '주', '주', '', '', '', '', '', '', '', '주', '주', '주'],
    },
    {
      id: 20,
      name: '김연정',
      group: '주간조',
      shifts: ['3-4', '', '12-14', '1-2', '', '주|blue', '10-11', '12-14', '10-11', '', '3-4', '', '1-2', '10-11', '3-4', '', '5-7', '3-4', '3-4', '', '5-7', '10-11', '5-7', '', '10-11', '5-7', '', '', '8-9', '12-14', '10-11'],
    },
    {
      id: 21,
      name: '홍예주',
      group: '주간조',
      shifts: ['1-2', '5-7', '', '3-4', '8-9', '5-7', '', '10-11', '10-11', '3-4', '', '', '1-2', '5-7', '8-9', '', '10-11', '5-7', '8-9', '', '1-2', '8-9', '12-14', '', '3-4', '12-14', '', '', '8-9', '12-14', '1-2'],
    },
    {
      id: 22,
      name: '정훈기',
      group: '주간조',
      shifts: ['9-12-14', '9-12-14', '9-12-14', '9-12-14', '', '', '9-12-14', '', '9-12-14', '12-14', '9-12-14', '', '9-12-14', '12-14', '12-14', '', '9-12-14', '9-12-14', '12-14', '', '9-12-14', '12-14', '', '9-12-14', '9-12-14', '', '9-12-14', '9-12-14', '', '12-14', '9-12-14'],
    },
    {
      id: 23,
      name: '정상현',
      group: '주간조',
      shifts: ['9-12-14', '9-12-14', '', '9-12-14', '9-12-14', '', '9-12-14', '12-14', '9-12-14', '', '9-12-14', '12-14', '9-12-14', '', '', '12-14', '9-12-14', '9-12-14', '', '12-14', '12-14', '', '12-14', '9-12-14', '9-12-14', '', '9-12-14', '12-14', '12-14', '', '9-12-14'],
    },
  ],
};
