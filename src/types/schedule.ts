export type StaffGroup =
  | '1조'
  | '2조'
  | '3조'
  | '4조'
  | '5조'
  | '야간조'
  | '팀장'
  | '부팀장'
  | '주간조'
  | '기타';

export type ShiftHighlight = 'red' | 'blue' | 'slash' | null;

export interface ParsedShift {
  raw: string;
  label: string;
  shortLabel: string;
  highlight: ShiftHighlight;
  isOff: boolean;
}

export interface StaffScheduleRow {
  id: number;
  name: string;
  group: StaffGroup;
  shifts: string[];
}

export type MonthStatus = 'published' | 'draft';

export interface MonthlySchedule {
  yearMonth: string; // e.g. "2026-12"
  title: string;     // e.g. "2026년 12월 근무표"
  status: MonthStatus;
  updatedAt: string;
  notes?: string;
  staff: StaffScheduleRow[];
}

export interface MonthSummary {
  yearMonth: string;
  title: string;
  status: MonthStatus;
  staffCount: number;
  daysInMonth: number;
  updatedAt: string;
}

export interface DayWeekdayInfo {
  day: number;
  dow: number; // 0: 일 .. 6: 토
  label: string;
}

export interface AdminAuthStatus {
  configured: boolean;
  needsSetup: boolean;
  envManaged: boolean;
  authenticated: boolean;
}

export type ShiftPresetOption = {
  code: string;
  label: string;
  category: 'off' | 'general' | 'unit' | 'special';
};
