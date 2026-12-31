import type { DayWeekdayInfo, MonthlySchedule, StaffGroup, StaffScheduleRow } from '../types/schedule.ts';
import {
  buildShiftRaw,
  getDaysInYearMonth,
  getMonthWeekdays,
  getStartDayOfWeek,
  isPersonalLeaveShift,
  normalizeStaffGroup,
  parseShift,
} from './scheduleHelpers.ts';

export type FiveDaySlotType = 'unit' | 'night' | 'off';

export interface GeneratedScheduleResult {
  staff: StaffScheduleRow[];
  sourceYearMonth: string;
  usedExactPreviousMonth: boolean;
  basePhase1: number; // 1조's slot on day 1 (0,1: 호실, 2: 야, 3,4: 휴무)
  groupStartSlots: Record<string, FiveDaySlotType>;
  targetWorkdays: number;
  summaryMessage: string;
}

export interface CrossConstraintIssue {
  day: number;
  type: 'duplicate_12_14' | 'room_8_count' | 'unconverted_8_9' | 'single_12_14_count';
  staffNames: string[];
  message: string;
}

export interface LeaveReplacementGuide {
  staffId: number;
  staffName: string;
  group: StaffGroup;
  day: number;
  shiftLabel: string;
  dailyDayAfterLeave: number;
  dailyNightAfterLeave: number;
  candidates: Array<{ id: number; name: string; group: StaffGroup }>;
  message: string;
}

export interface DailyValidationResult {
  day: number;
  working: number;
  dayTotal: number; // 주 + 호실 + 교육 (야간 제외, 연차 제외)
  dayOnly: number;
  night: number;
  unit: number;
  dayOutOfRange: boolean; // < 10 or > 12
  nightOutOfRange: boolean; // !== 4
  isDual91214Day: boolean;
  crossIssues: CrossConstraintIssue[];
}

export interface MonthlyTargetInfo {
  totalDays: number;
  saturdayCount: number;
  sundayCount: number;
  weekdayHolidayCount: number;
  allHolidayDays: number[];
  targetWorkdays: number;
}

const CORE_ROOMS = ['5-7', '3-4', '10-11', '1-2'] as const;
const HOLIDAY_STORAGE_PREFIX = 'eben_schedule_holidays_';

// Fixed solar Korean public holidays (month -> day[])
const FIXED_KOREAN_HOLIDAYS: Record<number, number[]> = {
  1: [1],   // 신정
  3: [1],   // 삼일절
  5: [5],   // 어린이날
  6: [6],   // 현충일
  8: [15],  // 광복절
  10: [3, 9], // 개천절, 한글날
  12: [25], // 성탄절
};

export function getPreviousYearMonth(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m || m < 1 || m > 12) return yearMonth;
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function getDefaultHolidaysForMonth(yearMonth: string): number[] {
  const [, mStr] = yearMonth.split('-');
  const m = Number(mStr);
  const maxDay = getDaysInYearMonth(yearMonth);
  const list = FIXED_KOREAN_HOLIDAYS[m] || [];
  return list.filter((d) => d >= 1 && d <= maxDay);
}

export function loadHolidaysForMonth(yearMonth: string): number[] {
  try {
    const raw = localStorage.getItem(`${HOLIDAY_STORAGE_PREFIX}${yearMonth}`);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const maxDay = getDaysInYearMonth(yearMonth);
        return Array.from(
          new Set(
            parsed
              .map((v) => Number(v))
              .filter((d) => Number.isInteger(d) && d >= 1 && d <= maxDay)
          )
        ).sort((a, b) => a - b);
      }
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultHolidaysForMonth(yearMonth);
}

export function saveHolidaysForMonth(yearMonth: string, days: number[]): void {
  try {
    const maxDay = getDaysInYearMonth(yearMonth);
    const clean = Array.from(
      new Set(days.filter((d) => Number.isInteger(d) && d >= 1 && d <= maxDay))
    ).sort((a, b) => a - b);
    localStorage.setItem(`${HOLIDAY_STORAGE_PREFIX}${yearMonth}`, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
}

export function computeMonthlyTargetInfo(
  yearMonth: string,
  holidays: number[]
): MonthlyTargetInfo {
  const weekdays = getMonthWeekdays(yearMonth);
  const maxDay = weekdays.length;
  const uniqueHolidays = Array.from(
    new Set(holidays.filter((d) => Number.isInteger(d) && d >= 1 && d <= maxDay))
  ).sort((a, b) => a - b);
  const holidaySet = new Set(uniqueHolidays);

  let saturdayCount = 0;
  let sundayCount = 0;
  let weekdayHolidayCount = 0;

  for (const w of weekdays) {
    if (w.dow === 6) saturdayCount++;
    else if (w.dow === 0) sundayCount++;
    else if (holidaySet.has(w.day)) weekdayHolidayCount++;
  }

  return {
    totalDays: maxDay,
    saturdayCount,
    sundayCount,
    weekdayHolidayCount,
    allHolidayDays: uniqueHolidays,
    targetWorkdays: Math.max(0, maxDay - saturdayCount - sundayCount - weekdayHolidayCount),
  };
}

export function slotToType(slot: number): FiveDaySlotType {
  const s = ((slot % 5) + 5) % 5;
  if (s === 0 || s === 1) return 'unit';
  if (s === 2) return 'night';
  return 'off';
}

export function slotTypeLabel(t: FiveDaySlotType): string {
  if (t === 'unit') return '호실';
  if (t === 'night') return '야';
  return '휴무';
}

function getGroupIndexFromId(id: number): number | null {
  if (id >= 1 && id <= 3) return 1;
  if (id >= 4 && id <= 6) return 2;
  if (id >= 7 && id <= 9) return 3;
  if (id >= 10 && id <= 12) return 4;
  if (id >= 13 && id <= 15) return 5;
  return null;
}

function isShiftTypeWork(raw: string | undefined): boolean {
  const parsed = parseShift(raw);
  return !parsed.isOff && !isPersonalLeaveShift(parsed);
}

/**
 * Infers 1조's slot (0..4) on day 1 of the NEW month so that
 * [호실, 호실, 야, 휴무, 휴무] continues seamlessly from the previous month's tail,
 * honoring the stagger rule (group g is g-1 days behind group 1).
 */
export function inferGroup1Day1Phase(prevSchedule: MonthlySchedule): number {
  const prevDays = getDaysInYearMonth(prevSchedule.yearMonth);
  const windowSize = Math.min(10, prevDays);
  const groupRows = prevSchedule.staff.filter((s) => getGroupIndexFromId(s.id) !== null);

  if (groupRows.length === 0) return 0;

  let bestPhase = 0;
  let bestScore = -Infinity;

  for (let phase1 = 0; phase1 < 5; phase1++) {
    let score = 0;
    for (const s of groupRows) {
      const g = getGroupIndexFromId(s.id)!;
      for (let d = 1; d <= windowSize; d++) {
        const idx = prevDays - d;
        const parsed = parseShift(s.shifts[idx]);
        if (isPersonalLeaveShift(parsed)) continue;

        const actualType: FiveDaySlotType = parsed.isOff
          ? 'off'
          : parsed.label === '야'
            ? 'night'
            : 'unit';
        const predictedSlot = ((phase1 - (g - 1) - d) % 5 + 5) % 5;
        const predictedType = slotToType(predictedSlot);

        // Give stronger weight to recent days and to '야' anchors
        const recencyWeight = d <= 5 ? 2.5 : 1.0;
        const nightBonus = actualType === 'night' || predictedType === 'night' ? 1.5 : 1.0;
        if (actualType === predictedType) {
          score += recencyWeight * nightBonus;
        } else {
          score -= recencyWeight * (nightBonus * 0.5);
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestPhase = phase1;
    }
  }

  return bestPhase;
}

function getTrailingWorkStreak(shifts: string[], maxDays: number): number {
  const len = Math.min(shifts.length, maxDays);
  let streak = 0;
  for (let i = len - 1; i >= 0; i--) {
    if (isShiftTypeWork(shifts[i])) streak++;
    else break;
  }
  return streak;
}

function getPreferredRoomForStaff(staff: StaffScheduleRow, prevDays: number): string {
  const counts = new Map<string, number>();
  const len = Math.min(staff.shifts.length, prevDays);
  for (let i = 0; i < len; i++) {
    const p = parseShift(staff.shifts[i]);
    if (p.isOff || isPersonalLeaveShift(p)) continue;
    if (p.label === '야' || p.label === '주' || p.label === '교육' || p.label === '9-12-14') continue;
    counts.set(p.label, (counts.get(p.label) || 0) + 1);
  }
  let best = '';
  let bestCount = 0;
  for (const [room, count] of counts.entries()) {
    if (count > bestCount) {
      best = room;
      bestCount = count;
    }
  }
  return best;
}

function generate2To3On1OffPattern(
  daysInMonth: number,
  initialStreak: number,
  phaseOffset: number
): boolean[] {
  // Repeating pattern of 2-on/1-off and 3-on/1-off (7-day cycle: W, W, O, W, W, W, O)
  // Average duty ratio = 5/7 (~71.4% ≈ 22 days in 31-day month)
  const cycle = [true, true, false, true, true, true, false];
  const result = new Array<boolean>(daysInMonth).fill(false);

  // Align start index with previous month's trailing streak when valid
  let startIdx = ((phaseOffset % 7) + 7) % 7;
  if (initialStreak >= 3) {
    startIdx = 6; // Force rest day 1 after 3+ consecutive workdays
  } else if (initialStreak === 2) {
    startIdx = phaseOffset % 2 === 0 ? 2 : 5; // Rest on day 1 or do 3rd workday then rest
  } else if (initialStreak === 1) {
    startIdx = phaseOffset % 2 === 0 ? 1 : 4;
  }

  for (let d = 0; d < daysInMonth; d++) {
    result[d] = cycle[(startIdx + d) % 7];
  }
  return result;
}

/**
 * Assigns distinct start offsets within the 7-day [W, W, O, W, W, W, O] cycle
 * (2~3일 근무 후 1일 휴무) to the flex dedicated staff (18..23).
 * Because there are exactly 2 rest days per 7-day cycle, assigning distinct
 * offsets guarantees at most 2 flex staff are off on ANY day (4~5 working/day),
 * which combines with the 6 group workers to keep daily daytime headcount strictly
 * in [10, 11] with max consecutive work streak === 3.
 */
function assignDistinctFlexPatterns(
  daysInMonth: number,
  items: Array<{
    id: number;
    trailingStreak: number;
    lastWorked: boolean;
    preferredOffset: number;
    mustWorkDays?: number[];
  }>
): Map<number, boolean[]> {
  const cycle = [true, true, false, true, true, true, false];
  const result = new Map<number, boolean[]>();
  const usedOffsets = new Set<number>();

  // Assign workers with required workdays (e.g., 22 & 23 Friday pair) first,
  // then the most constrained workers (longest trailing streak).
  const ordered = [...items].sort(
    (a, b) =>
      (b.mustWorkDays?.length ? 1 : 0) - (a.mustWorkDays?.length ? 1 : 0) ||
      b.trailingStreak - a.trailingStreak ||
      a.id - b.id
  );

  for (const item of ordered) {
    let bestOffset = item.preferredOffset % 7;
    let bestScore = -Infinity;

    for (let offset = 0; offset < 7; offset++) {
      // Strongly prefer unused offsets so at most 2 of 6 flex workers rest on any day
      const duplicatePenalty = usedOffsets.has(offset) ? -1000 : 0;
      let mustWorkOffPenalty = 0;
      if (item.mustWorkDays && item.mustWorkDays.length > 0) {
        let missed = 0;
        for (const d of item.mustWorkDays) {
          if (!cycle[(offset + d) % 7]) missed++;
        }
        if (missed > 0) {
          mustWorkOffPenalty = -800 - missed * 50;
        }
      }
      const day1Works = cycle[offset];
      const day2Works = cycle[(offset + 1) % 7];
      const day3Works = cycle[(offset + 2) % 7];

      // Compute hypothetical streak crossing the month boundary
      let boundaryStreak = item.trailingStreak;
      if (day1Works) {
        boundaryStreak++;
        if (day2Works) {
          boundaryStreak++;
          if (day3Works) boundaryStreak++;
        }
      }

      let score = duplicatePenalty + mustWorkOffPenalty;
      if (item.trailingStreak >= 3) {
        // Must rest on day 1 if already worked 3+ days
        score += day1Works ? -200 : 50;
      } else if (item.trailingStreak === 2) {
        // Prefer resting day 1 or working 1 more day (offset 1 -> streak 3, then rest)
        score += !day1Works ? 40 : !day2Works ? 35 : -80;
      } else if (item.trailingStreak === 1) {
        // Prefer working day 1 (continuing a 2- or 3-day block)
        score += day1Works && boundaryStreak <= 3 ? 35 : !day1Works ? -30 : -60;
      } else {
        // Rested yesterday -> prefer starting a fresh work block on day 1
        score += day1Works ? 30 : -15;
      }

      // Mild tie-breaker toward preferred offset and keeping boundary streak <= 3
      if (boundaryStreak > 3) score -= (boundaryStreak - 3) * 40;
      if (offset === item.preferredOffset % 7) score += 2;
      // Slightly prefer offsets with 21 or 22 workdays in 31-day months
      score -= Math.abs(offset - item.preferredOffset) * 0.01;

      if (score > bestScore) {
        bestScore = score;
        bestOffset = offset;
      }
    }

    usedOffsets.add(bestOffset);
    const pattern = new Array<boolean>(daysInMonth).fill(false);
    for (let d = 0; d < daysInMonth; d++) {
      pattern[d] = cycle[(bestOffset + d) % 7];
    }
    result.set(item.id, pattern);
  }

  return result;
}

function getWorkStreakEndingBefore(workMap: boolean[], dayIdx: number): number {
  let s = 0;
  for (let i = dayIdx - 1; i >= 0; i--) {
    if (workMap[i]) s++;
    else break;
  }
  return s;
}

function getWorkStreakStartingAfter(workMap: boolean[], dayIdx: number): number {
  let s = 0;
  for (let i = dayIdx + 1; i < workMap.length; i++) {
    if (workMap[i]) s++;
    else break;
  }
  return s;
}

function countTrue(arr: boolean[]): number {
  let c = 0;
  for (const v of arr) if (v) c++;
  return c;
}

function pickBestRoomAssignment(
  dayWorkers: Array<{ id: number; preferredRoom: string; usedRooms: Map<string, number> }>,
  isDual91214: boolean,
  hasSingle1214: boolean
): Map<number, string> {
  const result = new Map<number, string>();
  const workerCount = dayWorkers.length;
  if (workerCount === 0) return result;

  // Build ordered required room slots according to day constraint
  const requiredPool: string[] = [];
  if (isDual91214) {
    // 22·23 both assigned '9-12-14' -> '8' MUST appear EXACTLY ONCE; NO '12-14'; NO '8-9'
    requiredPool.push('8');
    const fillOrder = ['5-7', '3-4', '10-11', '1-2'];
    for (let i = 0; requiredPool.length < workerCount; i++) {
      requiredPool.push(fillOrder[i % fillOrder.length]);
    }
  } else if (hasSingle1214) {
    // 22 or 23 is '12-14' alone -> ALSO assign '12-14' to EXACTLY 1 other worker that day
    requiredPool.push('12-14');
    const fillOrder = ['8-9', '5-7', '3-4', '10-11', '1-2'];
    for (let i = 0; requiredPool.length < workerCount; i++) {
      requiredPool.push(fillOrder[i % fillOrder.length]);
    }
  } else {
    // Neither 22 nor 23 working -> cover all 6 rooms including '12-14'
    const fillOrder = ['12-14', '8-9', '5-7', '3-4', '10-11', '1-2'];
    for (let i = 0; requiredPool.length < workerCount; i++) {
      requiredPool.push(fillOrder[i % fillOrder.length]);
    }
  }

  // Assign each required room greedily to best-matching unassigned worker
  const remainingWorkers = [...dayWorkers];
  const roomsToAssign = [...requiredPool];

  // Assign unique priority rooms first ('8' on dual days, '12-14' on none days, '8-9' on non-dual days)
  const assignRoom = (room: string) => {
    let bestIdx = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < remainingWorkers.length; i++) {
      const w = remainingWorkers[i];
      let pref = w.preferredRoom;
      if (isDual91214 && pref === '8-9') pref = '8';
      if (isDual91214 && pref === '12-14') pref = '5-7';

      let score = 0;
      if (pref === room) score += 100;
      else if (room === '8' && w.preferredRoom === '8-9') score += 90;
      else if (room === '8-9' && w.preferredRoom === '8') score += 90;

      // Mildly balance repeated assignments if not matching preferred room
      const prevUsed = w.usedRooms.get(room) || 0;
      score -= prevUsed * 0.5;
      // Tie-break slightly by lower worker id order for deterministic output
      score -= w.id * 0.001;

      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    const chosen = remainingWorkers.splice(bestIdx, 1)[0];
    result.set(chosen.id, room);
    chosen.usedRooms.set(room, (chosen.usedRooms.get(room) || 0) + 1);
  };

  for (const room of roomsToAssign) {
    if (remainingWorkers.length === 0) break;
    assignRoom(room);
  }

  return result;
}

export function generateNextMonthSchedule(params: {
  targetYearMonth: string;
  prevSchedule: MonthlySchedule;
  usedExactPreviousMonth: boolean;
  holidays: number[];
  annualLeaves?: Record<number, number[]>;
  designatedOffDays?: Record<number, number[]>;
  fridayPairExcludeAnnualLeaves?: Record<number, number[]>;
}): GeneratedScheduleResult {
  const {
    targetYearMonth,
    prevSchedule,
    usedExactPreviousMonth,
    holidays,
    annualLeaves,
    designatedOffDays,
    fridayPairExcludeAnnualLeaves,
  } = params;
  const daysInMonth = getDaysInYearMonth(targetYearMonth);
  const prevDays = getDaysInYearMonth(prevSchedule.yearMonth);
  const targetInfo = computeMonthlyTargetInfo(targetYearMonth, holidays);

  // Preserve roster order sorted by id and enforce canonical group names for 1..23
  const roster = [...prevSchedule.staff].sort((a, b) => a.id - b.id);
  const basePhase1 = inferGroup1Day1Phase(prevSchedule);

  // Pre-index saved annual leaves ('연차|blue') and designated off days ('지정휴무')
  const LEAVE_RAW = buildShiftRaw('연차', 'blue');
  const DESIGNATED_OFF_RAW = '지정휴무';
  const leaveDaysById = new Map<number, Set<number>>();
  const offDaysById = new Map<number, Set<number>>();
  let totalLeaveCount = 0;
  let totalDesignatedOffCount = 0;

  if (annualLeaves) {
    for (const s of roster) {
      const days = annualLeaves[s.id];
      if (!Array.isArray(days) || days.length === 0) continue;
      const set = new Set<number>();
      for (const day of days) {
        if (Number.isInteger(day) && day >= 1 && day <= daysInMonth) {
          set.add(day - 1);
        }
      }
      if (set.size > 0) {
        leaveDaysById.set(s.id, set);
        totalLeaveCount += set.size;
      }
    }
  }
  if (designatedOffDays) {
    for (const s of roster) {
      const days = designatedOffDays[s.id];
      if (!Array.isArray(days) || days.length === 0) continue;
      const leaveSet = leaveDaysById.get(s.id);
      const set = new Set<number>();
      for (const day of days) {
        if (
          Number.isInteger(day) &&
          day >= 1 &&
          day <= daysInMonth &&
          !leaveSet?.has(day - 1)
        ) {
          set.add(day - 1);
        }
      }
      if (set.size > 0) {
        offDaysById.set(s.id, set);
        totalDesignatedOffCount += set.size;
      }
    }
  }

  const isLeaveDay = (id: number, d: number): boolean => leaveDaysById.get(id)?.has(d) === true;
  const isDesignatedOffDay = (id: number, d: number): boolean => offDaysById.get(id)?.has(d) === true;
  const isLockedOffDay = (id: number, d: number): boolean =>
    isLeaveDay(id, d) || isDesignatedOffDay(id, d);

  const shiftsById = new Map<number, string[]>();
  const preferredRoomById = new Map<number, string>();
  const usedRoomsById = new Map<number, Map<string, number>>();
  const workBoolById = new Map<number, boolean[]>();

  for (const s of roster) {
    const initial = new Array<string>(daysInMonth).fill('');
    const offSet = offDaysById.get(s.id);
    if (offSet) {
      for (const d of offSet) {
        initial[d] = DESIGNATED_OFF_RAW;
      }
    }
    const leaveSet = leaveDaysById.get(s.id);
    if (leaveSet) {
      for (const d of leaveSet) {
        initial[d] = LEAVE_RAW;
      }
    }
    shiftsById.set(s.id, initial);
    preferredRoomById.set(s.id, getPreferredRoomForStaff(s, prevDays));
    usedRoomsById.set(s.id, new Map<string, number>());
    workBoolById.set(s.id, new Array<boolean>(daysInMonth).fill(false));
  }

  // 1) Groups 1~5 (IDs 1..15): strict 5-day cycle [호실, 호실, 야, 휴무, 휴무], staggered +1 day per group
  const groupStartSlots: Record<string, FiveDaySlotType> = {};
  for (let g = 1; g <= 5; g++) {
    const gStartSlot = ((basePhase1 - (g - 1)) % 5 + 5) % 5;
    groupStartSlots[`${g}조`] = slotToType(gStartSlot);
  }

  for (const s of roster) {
    const g = getGroupIndexFromId(s.id);
    if (g === null) continue;
    const gStartSlot = ((basePhase1 - (g - 1)) % 5 + 5) % 5;
    const shifts = shiftsById.get(s.id)!;
    const wb = workBoolById.get(s.id)!;
    for (let d = 0; d < daysInMonth; d++) {
      if (isLeaveDay(s.id, d)) {
        shifts[d] = LEAVE_RAW;
        wb[d] = false;
        continue;
      }
      if (isDesignatedOffDay(s.id, d)) {
        shifts[d] = DESIGNATED_OFF_RAW;
        wb[d] = false;
        continue;
      }
      const t = slotToType((gStartSlot + d) % 5);
      if (t === 'night') {
        shifts[d] = '야';
        wb[d] = true;
      } else if (t === 'unit') {
        shifts[d] = '__UNIT__';
        wb[d] = true;
      } else {
        shifts[d] = '';
        wb[d] = false;
      }
    }
  }

  // 2) Night-only dedicated staff (IDs 16, 17): strictly 1 '야' per day so total night === 4
  const nightDedicated = roster.filter((s) => s.id === 16 || s.id === 17);
  if (nightDedicated.length === 2) {
    const [n1, n2] = nightDedicated;
    const last1Worked = isShiftTypeWork(n1.shifts[prevDays - 1]);
    const last2Worked = isShiftTypeWork(n2.shifts[prevDays - 1]);
    const streak1 = getTrailingWorkStreak(n1.shifts, prevDays);
    const streak2 = getTrailingWorkStreak(n2.shifts, prevDays);
    // Start with the one who rested yesterday or has the shorter trailing streak
    let firstWorksDay1 = true;
    if (last1Worked && !last2Worked) firstWorksDay1 = false;
    else if (!last1Worked && last2Worked) firstWorksDay1 = true;
    else firstWorksDay1 = streak1 > streak2 ? false : true;

    const s1 = shiftsById.get(n1.id)!;
    const s2 = shiftsById.get(n2.id)!;
    const wb1 = workBoolById.get(n1.id)!;
    const wb2 = workBoolById.get(n2.id)!;

    for (let d = 0; d < daysInMonth; d++) {
      const lock1 = isLeaveDay(n1.id, d)
        ? LEAVE_RAW
        : isDesignatedOffDay(n1.id, d)
          ? DESIGNATED_OFF_RAW
          : null;
      const lock2 = isLeaveDay(n2.id, d)
        ? LEAVE_RAW
        : isDesignatedOffDay(n2.id, d)
          ? DESIGNATED_OFF_RAW
          : null;
      const assignFirst = d % 2 === 0 ? firstWorksDay1 : !firstWorksDay1;
      if (lock1 && lock2) {
        s1[d] = lock1;
        wb1[d] = false;
        s2[d] = lock2;
        wb2[d] = false;
      } else if (lock1) {
        s1[d] = lock1;
        wb1[d] = false;
        s2[d] = '야';
        wb2[d] = true;
      } else if (lock2) {
        s1[d] = '야';
        wb1[d] = true;
        s2[d] = lock2;
        wb2[d] = false;
      } else if (assignFirst) {
        s1[d] = '야';
        wb1[d] = true;
        s2[d] = '';
        wb2[d] = false;
      } else {
        s1[d] = '';
        wb1[d] = false;
        s2[d] = '야';
        wb2[d] = true;
      }
    }
  } else if (nightDedicated.length === 1) {
    const n1 = nightDedicated[0];
    const s1 = shiftsById.get(n1.id)!;
    const wb1 = workBoolById.get(n1.id)!;
    for (let d = 0; d < daysInMonth; d++) {
      if (isLeaveDay(n1.id, d)) {
        s1[d] = LEAVE_RAW;
        wb1[d] = false;
      } else if (isDesignatedOffDay(n1.id, d)) {
        s1[d] = DESIGNATED_OFF_RAW;
        wb1[d] = false;
      } else {
        s1[d] = '야';
        wb1[d] = true;
      }
    }
  }

  // 3) Day-only dedicated (18, 19) & Room-only dedicated (20, 21, 22, 23):
  //    '2~3일 근무 후 1일 휴무' staggered patterns
  const flexConfigs: Array<{ id: number; phaseOffset: number }> = [
    { id: 18, phaseOffset: 0 },
    { id: 19, phaseOffset: 3 },
    { id: 20, phaseOffset: 1 },
    { id: 21, phaseOffset: 4 },
    { id: 22, phaseOffset: 2 },
    { id: 23, phaseOffset: 5 },
  ];

  // Friday pair rule for IDs 22 & 23:
  // On every Friday where NEITHER 22 nor 23 has annual leave or designated off in 휴가 관리,
  // schedule BOTH 22 and 23 to work together (enabling '9-12-14' pair duty).
  // Any Friday where either has annual leave (including fridayPairExcludeAnnualLeaves during
  // base-template generation) or designated off is excluded so 휴가 관리 takes priority.
  const lockedWorkDaysById = new Map<number, Set<number>>();
  const forcedFridayDays: number[] = [];
  const hasStaff22 = roster.some((s) => s.id === 22);
  const hasStaff23 = roster.some((s) => s.id === 23);

  const isExcludedForFridayPair = (id: number, d: number): boolean => {
    if (isLockedOffDay(id, d)) return true;
    const extraLeaves = fridayPairExcludeAnnualLeaves?.[id];
    if (Array.isArray(extraLeaves) && extraLeaves.includes(d + 1)) return true;
    return false;
  };

  if (hasStaff22 && hasStaff23) {
    const startDow = getStartDayOfWeek(targetYearMonth);
    const friSet22 = new Set<number>();
    const friSet23 = new Set<number>();
    for (let d = 0; d < daysInMonth; d++) {
      const dow = (startDow + d) % 7;
      if (dow !== 5) continue; // 5 = Friday
      if (!isExcludedForFridayPair(22, d) && !isExcludedForFridayPair(23, d)) {
        forcedFridayDays.push(d);
        friSet22.add(d);
        friSet23.add(d);
      }
    }
    if (forcedFridayDays.length > 0) {
      lockedWorkDaysById.set(22, friSet22);
      lockedWorkDaysById.set(23, friSet23);
    }
  }

  const isLockedWorkDay = (id: number, d: number): boolean =>
    lockedWorkDaysById.get(id)?.has(d) === true;

  const flexItems: Array<{
    id: number;
    trailingStreak: number;
    lastWorked: boolean;
    preferredOffset: number;
    mustWorkDays?: number[];
  }> = [];
  const flexIdsPresent: number[] = [];
  for (const cfg of flexConfigs) {
    const s = roster.find((r) => r.id === cfg.id);
    if (!s) continue;
    flexIdsPresent.push(s.id);
    const lockedSet = lockedWorkDaysById.get(s.id);
    flexItems.push({
      id: s.id,
      trailingStreak: getTrailingWorkStreak(s.shifts, prevDays),
      lastWorked: isShiftTypeWork(s.shifts[prevDays - 1]),
      preferredOffset: cfg.phaseOffset,
      mustWorkDays: lockedSet ? Array.from(lockedSet) : undefined,
    });
  }
  const distinctPatterns = assignDistinctFlexPatterns(daysInMonth, flexItems);
  for (const [id, pattern] of distinctPatterns.entries()) {
    workBoolById.set(id, pattern);
  }

  // Any extra custom staff (>23) keep a gentle 2~3 on / 1 off pattern
  for (const s of roster) {
    if (s.id <= 23) continue;
    const streak = getTrailingWorkStreak(s.shifts, prevDays);
    const pattern = generate2To3On1OffPattern(daysInMonth, streak, s.id % 7);
    workBoolById.set(s.id, pattern);
  }

  // Enforce forced Friday pair workdays for IDs 22 & 23
  for (const [id, daySet] of lockedWorkDaysById.entries()) {
    const wb = workBoolById.get(id);
    if (!wb) continue;
    for (const d of daySet) {
      if (!isLockedOffDay(id, d)) {
        wb[d] = true;
      }
    }
  }

  // Clear any work flags on pre-registered annual leave and designated off days BEFORE balancing
  for (const s of roster) {
    const wb = workBoolById.get(s.id)!;
    const leaveSet = leaveDaysById.get(s.id);
    if (leaveSet) {
      for (const d of leaveSet) {
        wb[d] = false;
      }
    }
    const offSet = offDaysById.get(s.id);
    if (offSet) {
      for (const d of offSet) {
        wb[d] = false;
      }
    }
  }

  // 4) Enforce monthly max workdays (= totalDays - sat - sun - weekdayHolidays - personalAnnualLeaves)
  //    Designated off days ('지정휴무') count as normal off days and are NOT subtracted from maxWorkdays.
  const maxWorkdays = Math.min(daysInMonth, targetInfo.targetWorkdays);
  const getWorkerTargetWorkdays = (id: number): number => {
    const leaveCount = leaveDaysById.get(id)?.size || 0;
    const offCount = offDaysById.get(id)?.size || 0;
    const availableDays = Math.max(0, daysInMonth - leaveCount - offCount);
    return Math.min(availableDays, Math.max(0, maxWorkdays - leaveCount));
  };
  const cappedIds = [...flexIdsPresent, ...roster.filter((s) => s.id > 23).map((s) => s.id)];
  const trailingStreakById = new Map<number, number>();
  for (const s of roster) {
    trailingStreakById.set(s.id, getTrailingWorkStreak(s.shifts, prevDays));
  }

  const getDayHeadcount = (d: number): number => {
    let count = 0;
    for (const s of roster) {
      if (s.id === 16 || s.id === 17) continue;
      const g = getGroupIndexFromId(s.id);
      if (g !== null) {
        if (shiftsById.get(s.id)![d] === '__UNIT__') count++;
      } else {
        if (workBoolById.get(s.id)![d]) count++;
      }
    }
    return count;
  };

  const getBoundaryStreakAt = (id: number, wb: boolean[], d: number): number => {
    const before = getWorkStreakEndingBefore(wb, d);
    const prevCarry = d - before === 0 ? trailingStreakById.get(id) || 0 : 0;
    const after = getWorkStreakStartingAfter(wb, d);
    return prevCarry + before + 1 + after;
  };

  const getMaxLocalStreak = (id: number, wb: boolean[]): number => {
    let maxS = 0;
    let cur = trailingStreakById.get(id) || 0;
    for (let i = 0; i < wb.length; i++) {
      if (wb[i]) {
        cur++;
        if (cur > maxS) maxS = cur;
      } else {
        cur = 0;
      }
    }
    return maxS;
  };

  // Phase 4a: Trim any capped worker exceeding personal target (maxWorkdays - personalLeave)
  let trimMade = true;
  while (trimMade) {
    trimMade = false;
    const overWorkers = cappedIds
      .filter((id) => countTrue(workBoolById.get(id)!) > getWorkerTargetWorkdays(id))
      .sort(
        (a, b) =>
          countTrue(workBoolById.get(b)!) -
          getWorkerTargetWorkdays(b) -
          (countTrue(workBoolById.get(a)!) - getWorkerTargetWorkdays(a)) || a - b
      );

    if (overWorkers.length === 0) break;
    trimMade = true;
    const id = overWorkers[0];
    const wb = workBoolById.get(id)!;

    let bestDay = -1;
    let bestScore = -Infinity;
    for (let d = 0; d < daysInMonth; d++) {
      if (!wb[d] || isLockedWorkDay(id, d)) continue;
      const curCount = getDayHeadcount(d);
      const prevOff = d > 0 && !wb[d - 1];
      const nextOff = d < daysInMonth - 1 && !wb[d + 1];
      const adjOffCount = (prevOff ? 1 : 0) + (nextOff ? 1 : 0);
      const streakAtD = getBoundaryStreakAt(id, wb, d);
      const neighborUnder10 =
        (d > 0 && getDayHeadcount(d - 1) < 10 ? 1 : 0) +
        (d < daysInMonth - 1 && getDayHeadcount(d + 1) < 10 ? 1 : 0);

      let score = 0;
      // Strongly prefer trimming from days with highest daytime headcount
      if (curCount >= 12) score += 1000;
      else if (curCount === 11) score += 600;
      else if (curCount === 10) score += 200;
      else score -= (10 - curCount) * 500;

      // Prefer breaking up longer streaks (>= 3) first
      if (streakAtD >= 4) score += 180;
      else if (streakAtD === 3) score += 70;
      else if (streakAtD === 2) score += 15;

      // Prefer single rest days over creating 2+ consecutive off days
      score -= adjOffCount * 110;
      // Spread any < 10 days apart so they don't cluster consecutively
      score -= neighborUnder10 * 40;
      // Slight penalty to avoid turning off an isolated single workday inside 2 offs
      if (prevOff && nextOff) score -= 60;

      if (score > bestScore) {
        bestScore = score;
        bestDay = d;
      }
    }

    if (bestDay !== -1) {
      wb[bestDay] = false;
    } else {
      break;
    }
  }

  // Phase 4b: Top up any capped worker below personal target (maxWorkdays - personalLeave)
  let addMade = true;
  while (addMade) {
    addMade = false;
    const underWorkers = cappedIds
      .filter((id) => countTrue(workBoolById.get(id)!) < getWorkerTargetWorkdays(id))
      .sort(
        (a, b) =>
          getWorkerTargetWorkdays(b) -
          countTrue(workBoolById.get(b)!) -
          (getWorkerTargetWorkdays(a) - countTrue(workBoolById.get(a)!)) || a - b
      );

    if (underWorkers.length === 0) break;
    addMade = true;
    const id = underWorkers[0];
    const wb = workBoolById.get(id)!;

    let bestDay = -1;
    let bestScore = -Infinity;
    for (let d = 0; d < daysInMonth; d++) {
      if (wb[d] || isLockedOffDay(id, d)) continue;
      const curCount = getDayHeadcount(d);
      const streakAtD = getBoundaryStreakAt(id, wb, d);

      let score = 0;
      // Strongly prefer raising lowest daytime headcount days first
      if (curCount < 10) score += 1000 + (10 - curCount) * 200;
      else if (curCount === 10) score += 400;
      else if (curCount === 11) score += 100;
      else score -= (curCount - 11) * 500;

      // Strongly keep streaks <= 3
      if (streakAtD >= 6) score -= 800;
      else if (streakAtD === 5) score -= 350;
      else if (streakAtD === 4) score -= 180;
      else score += 60;

      // Mild bonus if this day is currently inside a 2+ day rest gap
      const prevOff = d > 0 && !wb[d - 1];
      const nextOff = d < daysInMonth - 1 && !wb[d + 1];
      if (prevOff && nextOff) score += 35;

      if (score > bestScore) {
        bestScore = score;
        bestDay = d;
      }
    }

    if (bestDay !== -1) {
      wb[bestDay] = true;
    } else {
      break;
    }
  }

  // Phase 4c: Swap-balance within capped workers (keeps every worker's total EXACTLY maxWorkdays)
  // Moves shifts from high-headcount days (> 10 or > low+1) to low-headcount days (< 10 or < high-1)
  for (let pass = 0; pass < 60; pass++) {
    const counts = Array.from({ length: daysInMonth }, (_, d) => getDayHeadcount(d));
    const minCount = Math.min(...counts);
    const maxCount = Math.max(...counts);
    if (maxCount - minCount <= 1) break;

    let lowDay = -1;
    let highDay = -1;
    for (let d = 0; d < daysInMonth; d++) {
      if (counts[d] === minCount && lowDay === -1) lowDay = d;
      if (counts[d] === maxCount && highDay === -1) highDay = d;
    }
    if (lowDay === -1 || highDay === -1) break;

    let bestSwapId: number | null = null;
    let bestSwapScore = -Infinity;
    for (const id of cappedIds) {
      const wb = workBoolById.get(id)!;
      if (
        !wb[highDay] ||
        wb[lowDay] ||
        isLockedOffDay(id, lowDay) ||
        isLockedOffDay(id, highDay) ||
        isLockedWorkDay(id, highDay)
      ) continue;
      const beforeMax = getMaxLocalStreak(id, wb);
      wb[highDay] = false;
      wb[lowDay] = true;
      const afterMax = getMaxLocalStreak(id, wb);
      wb[lowDay] = false;
      wb[highDay] = true;

      if (afterMax > 3 && afterMax > beforeMax) continue;
      let score = 0;
      if (afterMax <= 3) score += 100;
      score -= Math.max(0, afterMax - beforeMax) * 50;
      // Tie-break slightly by favoring single off-days
      const prevOffHigh = highDay > 0 && !wb[highDay - 1];
      const nextOffHigh = highDay < daysInMonth - 1 && !wb[highDay + 1];
      score -= ((prevOffHigh ? 1 : 0) + (nextOffHigh ? 1 : 0)) * 10;

      if (score > bestSwapScore) {
        bestSwapScore = score;
        bestSwapId = id;
      }
    }

    if (bestSwapId === null) break;
    const wb = workBoolById.get(bestSwapId)!;
    wb[highDay] = false;
    wb[lowDay] = true;
  }

  // 5) Write day shifts for 18, 19 ('주') and 22, 23 ('9-12-14' or '12-14' branching rule)
  for (const d of Array.from({ length: daysInMonth }, (_, i) => i)) {
    const row18 = roster.find((r) => r.id === 18);
    const row19 = roster.find((r) => r.id === 19);
    if (row18) {
      shiftsById.get(18)![d] = isLeaveDay(18, d)
        ? LEAVE_RAW
        : isDesignatedOffDay(18, d)
          ? DESIGNATED_OFF_RAW
          : workBoolById.get(18)![d]
            ? '주'
            : '';
    }
    if (row19) {
      shiftsById.get(19)![d] = isLeaveDay(19, d)
        ? LEAVE_RAW
        : isDesignatedOffDay(19, d)
          ? DESIGNATED_OFF_RAW
          : workBoolById.get(19)![d]
            ? '주'
            : '';
    }

    const has22 = roster.some((r) => r.id === 22);
    const has23 = roster.some((r) => r.id === 23);
    const lv22 = has22 && isLeaveDay(22, d);
    const lv23 = has23 && isLeaveDay(23, d);
    const off22 = has22 && isDesignatedOffDay(22, d);
    const off23 = has23 && isDesignatedOffDay(23, d);
    const w22 = has22 && !lv22 && !off22 ? workBoolById.get(22)![d] : false;
    const w23 = has23 && !lv23 && !off23 ? workBoolById.get(23)![d] : false;

    const isDual91214 = w22 && w23;
    const hasSingle1214 = (w22 && !w23) || (!w22 && w23);

    if (has22) {
      shiftsById.get(22)![d] = lv22
        ? LEAVE_RAW
        : off22
          ? DESIGNATED_OFF_RAW
          : w22
            ? isDual91214
              ? '9-12-14'
              : '12-14'
            : '';
    }
    if (has23) {
      shiftsById.get(23)![d] = lv23
        ? LEAVE_RAW
        : off23
          ? DESIGNATED_OFF_RAW
          : w23
            ? isDual91214
              ? '9-12-14'
              : '12-14'
            : '';
    }

    // Collect room workers for this day (1~15 on '__UNIT__', 20~21 working, any >23 working)
    const dayRoomWorkers: Array<{ id: number; preferredRoom: string; usedRooms: Map<string, number> }> = [];
    for (const s of roster) {
      const g = getGroupIndexFromId(s.id);
      if (g !== null) {
        if (shiftsById.get(s.id)![d] === '__UNIT__') {
          dayRoomWorkers.push({
            id: s.id,
            preferredRoom: preferredRoomById.get(s.id) || CORE_ROOMS[s.id % CORE_ROOMS.length],
            usedRooms: usedRoomsById.get(s.id)!,
          });
        }
      } else if (s.id === 20 || s.id === 21) {
        if (workBoolById.get(s.id)![d]) {
          dayRoomWorkers.push({
            id: s.id,
            preferredRoom: preferredRoomById.get(s.id) || CORE_ROOMS[s.id % CORE_ROOMS.length],
            usedRooms: usedRoomsById.get(s.id)!,
          });
        }
      } else if (s.id > 23) {
        if (workBoolById.get(s.id)![d]) {
          dayRoomWorkers.push({
            id: s.id,
            preferredRoom: preferredRoomById.get(s.id) || '주',
            usedRooms: usedRoomsById.get(s.id)!,
          });
        }
      }
    }

    const assigned = pickBestRoomAssignment(dayRoomWorkers, isDual91214, hasSingle1214);
    for (const [id, room] of assigned.entries()) {
      if (!isLockedOffDay(id, d)) {
        shiftsById.get(id)![d] = room;
      }
    }
  }

  // Final safeguard: ensure every pre-registered leave stays '연차|blue' and designated off stays '지정휴무'
  for (const s of roster) {
    const shifts = shiftsById.get(s.id)!;
    const offSet = offDaysById.get(s.id);
    if (offSet) {
      for (const d of offSet) {
        shifts[d] = DESIGNATED_OFF_RAW;
      }
    }
    const leaveSet = leaveDaysById.get(s.id);
    if (leaveSet) {
      for (const d of leaveSet) {
        shifts[d] = LEAVE_RAW;
      }
    }
  }

  const finalStaff: StaffScheduleRow[] = roster.map((s) => ({
    id: s.id,
    name: s.name,
    group: normalizeStaffGroup(s.group, s.id),
    shifts: shiftsById.get(s.id)!,
  }));

  const slotSummary = [1, 2, 3, 4, 5]
    .map((g) => `${g}조 ${slotTypeLabel(groupStartSlots[`${g}조`])}`)
    .join(' · ');
  const vacationSummaryParts: string[] = [];
  if (totalLeaveCount > 0) vacationSummaryParts.push(`연차 ${totalLeaveCount}일`);
  if (totalDesignatedOffCount > 0) vacationSummaryParts.push(`지정휴무 ${totalDesignatedOffCount}일`);
  const vacationSummary =
    vacationSummaryParts.length > 0 ? ` · ${vacationSummaryParts.join('·')} 반영` : '';

  const fridayPairPart =
    forcedFridayDays.length > 0 ? ` · 금 22·23 동반 ${forcedFridayDays.length}일` : '';

  return {
    staff: finalStaff,
    sourceYearMonth: prevSchedule.yearMonth,
    usedExactPreviousMonth,
    basePhase1,
    groupStartSlots,
    targetWorkdays: targetInfo.targetWorkdays,
    summaryMessage: `${prevSchedule.yearMonth} 말일 연계 · 최대 ${maxWorkdays}일${vacationSummary}${fridayPairPart} (${slotSummary})`,
  };
}

function getBaseName(name: string): string {
  return name.replace(/\s*\(\d+\)\s*$/, '').trim() || name.trim();
}

export function validateScheduleConstraints(
  staff: StaffScheduleRow[],
  yearMonth: string
): {
  daily: DailyValidationResult[];
  leaveGuides: LeaveReplacementGuide[];
  dayOutOfRangeDays: number[];
  nightOutOfRangeDays: number[];
  crossIssueDays: number[];
} {
  const daysInMonth = getDaysInYearMonth(yearMonth);
  const daily: DailyValidationResult[] = [];
  const leaveGuides: LeaveReplacementGuide[] = [];
  const dayOutOfRangeDays: number[] = [];
  const nightOutOfRangeDays: number[] = [];
  const crossIssueDays: number[] = [];

  for (let i = 0; i < daysInMonth; i++) {
    const day = i + 1;
    let working = 0;
    let dayOnly = 0;
    let night = 0;
    let unit = 0;

    const leaveRowsToday: Array<{ s: StaffScheduleRow; label: string }> = [];
    const staff22Parsed = staff.find((s) => s.id === 22) ? parseShift(staff.find((s) => s.id === 22)!.shifts[i]) : null;
    const staff23Parsed = staff.find((s) => s.id === 23) ? parseShift(staff.find((s) => s.id === 23)!.shifts[i]) : null;
    const isDual91214Day =
      !!staff22Parsed &&
      !!staff23Parsed &&
      !isPersonalLeaveShift(staff22Parsed) &&
      !isPersonalLeaveShift(staff23Parsed) &&
      staff22Parsed.label === '9-12-14' &&
      staff23Parsed.label === '9-12-14';

    const is22_1214 =
      !!staff22Parsed && !isPersonalLeaveShift(staff22Parsed) && staff22Parsed.label === '12-14';
    const is23_1214 =
      !!staff23Parsed && !isPersonalLeaveShift(staff23Parsed) && staff23Parsed.label === '12-14';
    const isSingle1214Day = !isDual91214Day && (is22_1214 || is23_1214);

    const dup1214Names: string[] = [];
    const other1214Names: string[] = [];
    const room8Names: string[] = [];
    const room89Names: string[] = [];

    for (const s of staff) {
      const parsed = parseShift(s.shifts[i]);
      if (parsed.isOff) continue;
      if (isPersonalLeaveShift(parsed)) {
        leaveRowsToday.push({ s, label: parsed.label });
        continue;
      }

      working++;
      if (parsed.label === '야') {
        night++;
      } else if (parsed.label === '주') {
        dayOnly++;
      } else {
        unit++;
      }

      if (isDual91214Day) {
        if (s.id <= 21 && parsed.label === '12-14') {
          dup1214Names.push(getBaseName(s.name));
        }
        if (parsed.label === '8') {
          room8Names.push(getBaseName(s.name));
        }
        if (parsed.label === '8-9') {
          room89Names.push(getBaseName(s.name));
        }
      } else if (isSingle1214Day) {
        if (s.id !== 22 && s.id !== 23 && parsed.label === '12-14') {
          other1214Names.push(getBaseName(s.name));
        }
      }
    }

    const dayTotal = working - night;
    const dayOutOfRange = dayTotal < 10 || dayTotal > 12;
    const nightOutOfRange = night !== 4;
    if (dayOutOfRange) dayOutOfRangeDays.push(day);
    if (nightOutOfRange) nightOutOfRangeDays.push(day);

    const crossIssues: CrossConstraintIssue[] = [];
    if (isDual91214Day) {
      if (dup1214Names.length > 0) {
        crossIssues.push({
          day,
          type: 'duplicate_12_14',
          staffNames: dup1214Names,
          message: `${day}일 22·23번 '9-12-14' 동시 배정일 — 타인 '12-14' 중복(${dup1214Names.join(', ')})`,
        });
      }
      if (room89Names.length > 0) {
        crossIssues.push({
          day,
          type: 'unconverted_8_9',
          staffNames: room89Names,
          message: `${day}일 '8-9' → '8' 변환 필요(${room89Names.join(', ')})`,
        });
      }
      if (room8Names.length !== 1) {
        crossIssues.push({
          day,
          type: 'room_8_count',
          staffNames: room8Names,
          message: `${day}일 '8'호 배정 ${room8Names.length}명 (목표 1명${
            room8Names.length > 0 ? `: ${room8Names.join(', ')}` : ''
          })`,
        });
      }
    } else if (isSingle1214Day && other1214Names.length !== 1) {
      crossIssues.push({
        day,
        type: 'single_12_14_count',
        staffNames: other1214Names,
        message: `${day}일 22·23번 단독 '12-14' 배정일 — 타 근무자 '12-14' 배정 ${other1214Names.length}명 (목표 1명${
          other1214Names.length > 0 ? `: ${other1214Names.join(', ')}` : ''
        })`,
      });
    }
    if (crossIssues.length > 0) crossIssueDays.push(day);

    // Build replacement guides for any 연차 / 주(남색) on this day
    if (leaveRowsToday.length > 0) {
      for (const lv of leaveRowsToday) {
        const isNightRole = lv.s.id === 16 || lv.s.id === 17;
        const candidates = staff
          .filter((cand) => {
            if (cand.id === lv.s.id) return false;
            const cParsed = parseShift(cand.shifts[i]);
            if (!cParsed.isOff) return false;
            // Avoid suggesting someone who worked night yesterday for a day slot
            const prevParsed = i > 0 ? parseShift(cand.shifts[i - 1]) : null;
            if (!isNightRole && prevParsed && !prevParsed.isOff && prevParsed.label === '야') {
              return false;
            }
            if (isNightRole) {
              return cand.id === 16 || cand.id === 17 || getGroupIndexFromId(cand.id) !== null;
            }
            return cand.id !== 16 && cand.id !== 17;
          })
          .sort((a, b) => {
            // Prioritize same group/role first
            const sameGrpA = a.group === lv.s.group ? 0 : 1;
            const sameGrpB = b.group === lv.s.group ? 0 : 1;
            if (sameGrpA !== sameGrpB) return sameGrpA - sameGrpB;
            return a.id - b.id;
          })
          .slice(0, 3)
          .map((c) => ({ id: c.id, name: getBaseName(c.name), group: c.group }));

        const statusNote =
          dayTotal < 10
            ? `주간 ${dayTotal}명(목표 10명 미달)`
            : night < 4
              ? `야간 ${night}명(목표 4명 미달)`
              : `주간 ${dayTotal}명 · 야간 ${night}명`;
        const candText =
          candidates.length > 0
            ? `대체 후보: ${candidates.map((c) => `${c.name}(${c.group})`).join(', ')}`
            : '대체 가능한 휴무 인원이 없습니다.';

        leaveGuides.push({
          staffId: lv.s.id,
          staffName: getBaseName(lv.s.name),
          group: lv.s.group,
          day,
          shiftLabel: lv.label === '주' ? '연차(주)' : lv.label,
          dailyDayAfterLeave: dayTotal,
          dailyNightAfterLeave: night,
          candidates,
          message: `${day}일 ${getBaseName(lv.s.name)}(${lv.s.group}) ${lv.label === '주' ? '연차(주)' : lv.label} — ${statusNote} · ${candText}`,
        });
      }
    }

    daily.push({
      day,
      working,
      dayTotal,
      dayOnly,
      night,
      unit,
      dayOutOfRange,
      nightOutOfRange,
      isDual91214Day,
      crossIssues,
    });
  }

  return {
    daily,
    leaveGuides,
    dayOutOfRangeDays,
    nightOutOfRangeDays,
    crossIssueDays,
  };
}

export function getWeekdayLabel(yearMonth: string, day: number): DayWeekdayInfo | null {
  const days = getDaysInYearMonth(yearMonth);
  if (day < 1 || day > days) return null;
  const startDow = getStartDayOfWeek(yearMonth);
  const dow = (startDow + day - 1) % 7;
  const labels = ['일', '월', '화', '수', '목', '금', '토'];
  return { day, dow, label: labels[dow] };
}

export interface EarlyArrivalResult {
  staff: StaffScheduleRow[];
  totalAdded: number;
  unfilledStaffCount: number;
  totalEarlyDayShifts: number;
  overlapDays: number;
}

/**
 * Mark eligible daytime working shifts (non-off, non-leave, non-'야', non-red) as red ('|red', +1h early arrival)
 * for staff IDs 1..15 whose monthly hours fall below targetHours.
 * Hours formula: nonNightWorkDays * 8 + nightCount * 9 + leaveCount * 8 + redCount.
 */
export function applyEarlyArrivalsForShortage(params: {
  staff: StaffScheduleRow[];
  daysInMonth: number;
  targetHours: number;
  allowMoveExisting?: boolean;
  allowFallbackOver1PerDay?: boolean;
}): EarlyArrivalResult {
  const {
    daysInMonth,
    targetHours,
    allowMoveExisting = false,
    allowFallbackOver1PerDay = true,
  } = params;

  const nextStaff: StaffScheduleRow[] = params.staff.map((s) => ({
    ...s,
    shifts: [...s.shifts],
  }));

  const earlyPerDay = new Array<number>(daysInMonth).fill(0);
  // Count existing red highlights across ALL staff so we avoid doubling up on occupied days
  for (const s of nextStaff) {
    const len = Math.min(daysInMonth, s.shifts.length);
    for (let d = 0; d < len; d++) {
      const parsed = parseShift(s.shifts[d] ?? '');
      if (!parsed.isOff && parsed.highlight === 'red') {
        earlyPerDay[d]++;
      }
    }
  }

  interface EarlyPlan {
    staffIndex: number;
    staffId: number;
    remaining: number;
    candidates: number[];
    chosen: number[];
    existingSet: Set<number>;
    addedCount: number;
  }

  const earlyPlans: EarlyPlan[] = [];
  for (let i = 0; i < nextStaff.length; i++) {
    const s = nextStaff[i];
    if (s.id < 1 || s.id > 15) continue;

    let nonNightWorkDays = 0;
    let nightCount = 0;
    let leaveCount = 0;
    let redCount = 0;
    const candidates: number[] = [];
    const existingRed: number[] = [];

    for (let d = 0; d < daysInMonth; d++) {
      const parsed = parseShift(s.shifts[d] ?? '');
      if (!parsed.isOff && parsed.highlight === 'red') {
        redCount++;
        existingRed.push(d);
      }
      if (parsed.isOff) continue;
      if (isPersonalLeaveShift(parsed)) {
        leaveCount++;
        continue;
      }
      if (parsed.label === '야') {
        nightCount++;
      } else {
        nonNightWorkDays++;
        if (parsed.highlight !== 'red') {
          candidates.push(d);
        }
      }
    }

    const currentHours = nonNightWorkDays * 8 + nightCount * 9 + leaveCount * 8 + redCount;
    const shortage = targetHours - currentHours;
    if (shortage > 0) {
      earlyPlans.push({
        staffIndex: i,
        staffId: s.id,
        remaining: shortage,
        candidates,
        chosen: [...existingRed],
        existingSet: new Set(existingRed),
        addedCount: 0,
      });
    }
  }

  if (earlyPlans.length === 0) {
    let totalEarlyDayShifts = 0;
    let overlapDays = 0;
    for (let d = 0; d < daysInMonth; d++) {
      totalEarlyDayShifts += earlyPerDay[d];
      if (earlyPerDay[d] > 1) overlapDays++;
    }
    return {
      staff: nextStaff,
      totalAdded: 0,
      unfilledStaffCount: 0,
      totalEarlyDayShifts,
      overlapDays,
    };
  }

  const dayOwner = new Array<EarlyPlan | null>(daysInMonth).fill(null);
  if (allowMoveExisting) {
    for (const plan of earlyPlans) {
      for (const d of plan.existingSet) {
        if (!dayOwner[d]) dayOwner[d] = plan;
      }
    }
  }

  const isNonAdjacent = (chosen: number[], day: number, ignoreDay = -1): boolean => {
    for (const cd of chosen) {
      if (cd === ignoreDay) continue;
      if (Math.abs(day - cd) <= 1) return false;
    }
    return true;
  };

  const getMinDist = (chosen: number[], day: number, ignoreDay = -1): number => {
    let minD = daysInMonth;
    let hasOther = false;
    for (const cd of chosen) {
      if (cd === ignoreDay) continue;
      hasOther = true;
      const dist = Math.abs(day - cd);
      if (dist < minD) minD = dist;
    }
    return hasOther ? minD : daysInMonth;
  };

  const getValidDays = (plan: EarlyPlan): number[] =>
    plan.candidates.filter(
      (d) => !plan.chosen.includes(d) && earlyPerDay[d] === 0 && isNonAdjacent(plan.chosen, d)
    );

  const computeDayDemand = (): number[] => {
    const demand = new Array<number>(daysInMonth).fill(0);
    for (const plan of earlyPlans) {
      if (plan.remaining <= 0) continue;
      for (const d of plan.candidates) {
        if (!plan.chosen.includes(d) && earlyPerDay[d] === 0 && isNonAdjacent(plan.chosen, d)) {
          demand[d]++;
        }
      }
    }
    return demand;
  };

  const assignEarlyDay = (plan: EarlyPlan, day: number, isRescueMove = false) => {
    const curParsed = parseShift(nextStaff[plan.staffIndex].shifts[day] ?? '');
    nextStaff[plan.staffIndex].shifts[day] = buildShiftRaw(curParsed.label, 'red');
    earlyPerDay[day]++;
    if (!dayOwner[day] || !isRescueMove) {
      dayOwner[day] = plan;
    }
    plan.chosen.push(day);
    plan.remaining--;
    if (!isRescueMove) plan.addedCount++;
  };

  const unassignEarlyDay = (plan: EarlyPlan, day: number, isRescueMove = false) => {
    const curParsed = parseShift(nextStaff[plan.staffIndex].shifts[day] ?? '');
    nextStaff[plan.staffIndex].shifts[day] = buildShiftRaw(curParsed.label, null);
    earlyPerDay[day] = Math.max(0, earlyPerDay[day] - 1);
    if (dayOwner[day] === plan) dayOwner[day] = null;
    plan.chosen = plan.chosen.filter((cd) => cd !== day);
    plan.remaining++;
    if (!isRescueMove) plan.addedCount--;
  };

  // Phase A: Strict max 1/day, non-adjacent, maximize spacing
  while (true) {
    let chosenPlan: EarlyPlan | null = null;
    let chosenValid: number[] = [];

    for (const plan of earlyPlans) {
      if (plan.remaining <= 0) continue;
      const valid = getValidDays(plan);
      if (valid.length === 0) continue;

      if (
        !chosenPlan ||
        valid.length < chosenValid.length ||
        (valid.length === chosenValid.length && plan.remaining > chosenPlan.remaining) ||
        (valid.length === chosenValid.length &&
          plan.remaining === chosenPlan.remaining &&
          plan.staffId < chosenPlan.staffId)
      ) {
        chosenPlan = plan;
        chosenValid = valid;
      }
    }

    if (!chosenPlan || chosenValid.length === 0) break;

    const demand = computeDayDemand();
    const hasExisting = chosenPlan.chosen.length > 0;

    let bestDay = chosenValid[0];
    let bestDist = hasExisting ? getMinDist(chosenPlan.chosen, bestDay) : 0;
    let bestDemand = demand[bestDay];
    let bestEdgeScore = Math.min(bestDay, daysInMonth - 1 - bestDay);

    for (let idx = 1; idx < chosenValid.length; idx++) {
      const d = chosenValid[idx];
      const dist = hasExisting ? getMinDist(chosenPlan.chosen, d) : 0;
      const dem = demand[d];
      const edgeScore = Math.min(d, daysInMonth - 1 - d);

      const isBetter = hasExisting
        ? dist > bestDist || (dist === bestDist && dem < bestDemand)
        : dem < bestDemand ||
          (dem === bestDemand &&
            (chosenPlan.remaining >= 2 ? edgeScore < bestEdgeScore : edgeScore > bestEdgeScore));

      if (isBetter) {
        bestDay = d;
        bestDist = dist;
        bestDemand = dem;
        bestEdgeScore = edgeScore;
      }
    }

    assignEarlyDay(chosenPlan, bestDay);
  }

  // Phase B: Augmenting 1-hop swap rescue if any plan still has remaining shortfall
  for (const plan of earlyPlans) {
    while (plan.remaining > 0) {
      let rescued = false;
      for (const d of plan.candidates) {
        if (plan.chosen.includes(d) || !isNonAdjacent(plan.chosen, d)) continue;
        const owner = dayOwner[d];
        if (!owner || owner === plan) continue;
        if (!allowMoveExisting && owner.existingSet.has(d)) continue;

        const alt = owner.candidates.find(
          (d2) =>
            d2 !== d &&
            !owner.chosen.includes(d2) &&
            earlyPerDay[d2] === 0 &&
            isNonAdjacent(owner.chosen, d2, d)
        );
        if (alt !== undefined) {
          unassignEarlyDay(owner, d, true);
          assignEarlyDay(owner, alt, true);
          assignEarlyDay(plan, d);
          rescued = true;
          break;
        }
      }
      if (!rescued) break;
    }
  }

  // Phase C: Optional fallback when all 0-count days are occupied (e.g., full month template + leave on '야')
  if (allowFallbackOver1PerDay) {
    for (const plan of earlyPlans) {
      while (plan.remaining > 0) {
        const unused = plan.candidates.filter((d) => !plan.chosen.includes(d));
        if (unused.length === 0) break;

        const nonAdj = unused.filter((d) => isNonAdjacent(plan.chosen, d));
        const pool = nonAdj.length > 0 ? nonAdj : unused;

        let bestDay = pool[0];
        let bestCount = earlyPerDay[bestDay];
        let bestDist = getMinDist(plan.chosen, bestDay);
        let bestEdge = Math.min(bestDay, daysInMonth - 1 - bestDay);

        for (let idx = 1; idx < pool.length; idx++) {
          const d = pool[idx];
          const cnt = earlyPerDay[d];
          const dist = getMinDist(plan.chosen, d);
          const edge = Math.min(d, daysInMonth - 1 - d);

          if (
            cnt < bestCount ||
            (cnt === bestCount && dist > bestDist) ||
            (cnt === bestCount &&
              dist === bestDist &&
              (plan.remaining >= 2 ? edge < bestEdge : edge > bestEdge))
          ) {
            bestDay = d;
            bestCount = cnt;
            bestDist = dist;
            bestEdge = edge;
          }
        }

        assignEarlyDay(plan, bestDay);
      }
    }
  }

  // Phase D: Local spacing optimization when moving existing red days is allowed
  if (allowMoveExisting) {
    for (let iter = 0; iter < 300; iter++) {
      let improved = false;
      for (const plan of earlyPlans) {
        if (plan.chosen.length < 2) continue;
        for (let idx = 0; idx < plan.chosen.length; idx++) {
          const curDay = plan.chosen[idx];
          const curMinDist = getMinDist(plan.chosen, curDay, curDay);
          let bestAlt = -1;
          let bestAltDist = curMinDist;

          for (const alt of plan.candidates) {
            if (plan.chosen.includes(alt)) continue;
            if (earlyPerDay[alt] !== 0) continue;
            if (!isNonAdjacent(plan.chosen, alt, curDay)) continue;
            const altDist = getMinDist(plan.chosen, alt, curDay);
            if (altDist > bestAltDist) {
              bestAltDist = altDist;
              bestAlt = alt;
            }
          }

          if (bestAlt !== -1) {
            unassignEarlyDay(plan, curDay, true);
            assignEarlyDay(plan, bestAlt, true);
            improved = true;
            break;
          }
        }
      }
      if (!improved) break;
    }
  }

  let totalAdded = 0;
  let unfilledStaffCount = 0;
  for (const plan of earlyPlans) {
    totalAdded += plan.addedCount;
    if (plan.remaining > 0) unfilledStaffCount++;
  }

  let totalEarlyDayShifts = 0;
  let overlapDays = 0;
  for (let d = 0; d < daysInMonth; d++) {
    totalEarlyDayShifts += earlyPerDay[d];
    if (earlyPerDay[d] > 1) overlapDays++;
  }

  return {
    staff: nextStaff,
    totalAdded,
    unfilledStaffCount,
    totalEarlyDayShifts,
    overlapDays,
  };
}

export interface TemplateScheduleResult {
  staff: StaffScheduleRow[];
  targetHours: number;
  totalAddedDayShifts: number;
  totalEarlyDayShifts: number;
  summaryMessage: string;
}

export function generateTemplateSchedule(params: {
  targetYearMonth: string;
  prevSchedule: MonthlySchedule;
  usedExactPreviousMonth: boolean;
  holidays: number[];
  annualLeaves?: Record<number, number[]>;
  designatedOffDays?: Record<number, number[]>;
}): TemplateScheduleResult {
  const {
    targetYearMonth,
    prevSchedule,
    usedExactPreviousMonth,
    holidays,
    annualLeaves,
    designatedOffDays,
  } = params;

  const daysInMonth = getDaysInYearMonth(targetYearMonth);
  const prevDays = getDaysInYearMonth(prevSchedule.yearMonth);
  const targetInfo = computeMonthlyTargetInfo(targetYearMonth, holidays);
  const targetHours = targetInfo.targetWorkdays * 8;

  // Generate base pattern ignoring annual leaves while keeping designated off days.
  // Pass annualLeaves via fridayPairExcludeAnnualLeaves so Fridays where 22 or 23 has
  // registered annual leave are NOT forced into dual-work mode.
  const generated = generateNextMonthSchedule({
    targetYearMonth,
    prevSchedule,
    usedExactPreviousMonth,
    holidays,
    annualLeaves: {},
    designatedOffDays,
    fridayPairExcludeAnnualLeaves: annualLeaves,
  });

  const isRoomCode = (label: string): boolean => /^\d+(?:-\d+)*$/.test(label.trim());

  // Convert room-number cells to plain '주'
  const staff: StaffScheduleRow[] = generated.staff.map((s) => ({
    ...s,
    shifts: s.shifts.map((raw) => {
      const parsed = parseShift(raw);
      if (parsed.isOff || isPersonalLeaveShift(parsed)) return raw;
      if (parsed.label === '야' || parsed.label === '주' || parsed.label === '교육') return raw;
      if (isRoomCode(parsed.label)) {
        return buildShiftRaw('주', parsed.highlight);
      }
      return raw;
    }),
  }));

  // Track whether each staff member ended the previous month on '야'
  const prevLastIsNight = new Map<number, boolean>();
  for (const prevS of prevSchedule.staff) {
    const lastIdx = prevDays - 1;
    const lastRaw = lastIdx >= 0 ? (prevS.shifts[lastIdx] ?? '') : '';
    const lastParsed = parseShift(lastRaw);
    const isNight =
      !lastParsed.isOff && !isPersonalLeaveShift(lastParsed) && lastParsed.label === '야';
    prevLastIsNight.set(prevS.id, isNight);
  }

  // Count daytime working headcount across ALL staff (matches bottom row '근무 인원(야간)')
  const dayWorkCounts = new Array<number>(daysInMonth).fill(0);
  for (const s of staff) {
    for (let d = 0; d < daysInMonth; d++) {
      const parsed = parseShift(s.shifts[d] ?? '');
      if (!parsed.isOff && !isPersonalLeaveShift(parsed) && parsed.label !== '야') {
        dayWorkCounts[d]++;
      }
    }
  }

  // Collect deficits and candidate off days (computed against initial template) for staff 1..15
  interface StaffPlan {
    staffIndex: number;
    staffId: number;
    needed: number;
    remaining: number;
    tier1: number[];
    tier2: number[];
    added: Array<{ day: number; tier: 1 | 2 }>;
  }

  const plans: StaffPlan[] = [];
  for (let i = 0; i < staff.length; i++) {
    const s = staff[i];
    if (s.id < 1 || s.id > 15) continue;

    let dayCount = 0;
    let nightCount = 0;
    for (let d = 0; d < daysInMonth; d++) {
      const parsed = parseShift(s.shifts[d] ?? '');
      if (parsed.isOff || isPersonalLeaveShift(parsed)) continue;
      if (parsed.label === '주') dayCount++;
      else if (parsed.label === '야') nightCount++;
    }

    const baseHours = dayCount * 8 + nightCount * 9;
    let needed = 0;
    while (targetHours - (baseHours + needed * 8) > 4) {
      needed++;
    }
    if (needed === 0) continue;

    const getLabel = (d: number): string => {
      const parsed = parseShift(s.shifts[d] ?? '');
      if (parsed.isOff || isPersonalLeaveShift(parsed)) return '';
      return parsed.label;
    };

    const tier1: number[] = [];
    const tier2: number[] = [];
    const prevNightAtEnd = usedExactPreviousMonth ? Boolean(prevLastIsNight.get(s.id)) : false;

    for (let d = 0; d < daysInMonth; d++) {
      // Strictly regular blank off days (never overwrite '지정휴무')
      if ((s.shifts[d] ?? '').trim() !== '') continue;

      // Never place '주' on the off day immediately after '야'
      const afterNight = d > 0 ? getLabel(d - 1) === '야' : prevNightAtEnd;
      if (afterNight) continue;

      const next1 = d + 1 < daysInMonth ? getLabel(d + 1) : '';
      const next2 = d + 2 < daysInMonth ? getLabel(d + 2) : '';
      const next3 = d + 3 < daysInMonth ? getLabel(d + 3) : '';

      // Tier 1: off day immediately before the first '주' of a '주주야' (or month-end truncated '주주') block
      if (next1 === '주' && next2 === '주' && (d + 3 >= daysInMonth || next3 === '야')) {
        tier1.push(d);
      } else if (next1 === '주') {
        // Tier 2 fallback: only if Tier 1 runs out (e.g., heavily blocked by designated off days)
        tier2.push(d);
      }
    }

    plans.push({
      staffIndex: i,
      staffId: s.id,
      needed,
      remaining: needed,
      tier1,
      tier2,
      added: [],
    });
  }

  const addedPerDay = new Array<number>(daysInMonth).fill(0);

  const assignForTier = (tier: 1 | 2) => {
    while (true) {
      let chosenPlan: StaffPlan | null = null;
      let chosenUnused: number[] = [];

      for (const plan of plans) {
        if (plan.remaining <= 0) continue;
        const usedSet = new Set(plan.added.map((a) => a.day));
        const pool = tier === 1 ? plan.tier1 : plan.tier2;
        const unused = pool.filter((d) => !usedSet.has(d));
        if (unused.length === 0) continue;

        if (
          !chosenPlan ||
          unused.length < chosenUnused.length ||
          (unused.length === chosenUnused.length && plan.remaining > chosenPlan.remaining) ||
          (unused.length === chosenUnused.length &&
            plan.remaining === chosenPlan.remaining &&
            plan.staffId < chosenPlan.staffId)
        ) {
          chosenPlan = plan;
          chosenUnused = unused;
        }
      }

      if (!chosenPlan || chosenUnused.length === 0) break;

      // Choose the eligible day with minimum current daytime working headcount;
      // tie-break by fewest already-added '주' shifts to spread assignments evenly across the month.
      let bestDay = chosenUnused[0];
      let bestCount = dayWorkCounts[bestDay];
      let bestAdded = addedPerDay[bestDay];
      for (let idx = 1; idx < chosenUnused.length; idx++) {
        const d = chosenUnused[idx];
        const count = dayWorkCounts[d];
        const added = addedPerDay[d];
        if (count < bestCount || (count === bestCount && added < bestAdded)) {
          bestCount = count;
          bestAdded = added;
          bestDay = d;
        }
      }

      staff[chosenPlan.staffIndex].shifts[bestDay] = buildShiftRaw('주');
      dayWorkCounts[bestDay]++;
      addedPerDay[bestDay]++;
      chosenPlan.added.push({ day: bestDay, tier });
      chosenPlan.remaining--;
    }
  };

  assignForTier(1);
  assignForTier(2);

  // Local swap optimization to minimize variance in daily daytime working headcount
  for (let iter = 0; iter < 500; iter++) {
    let bestGain = 1; // Require gap >= 2 (strictly reduces variance)
    let bestSwap: { plan: StaffPlan; addedIdx: number; toDay: number } | null = null;

    for (const plan of plans) {
      if (plan.added.length === 0) continue;
      const usedSet = new Set(plan.added.map((a) => a.day));

      for (let aIdx = 0; aIdx < plan.added.length; aIdx++) {
        const entry = plan.added[aIdx];
        const fromDay = entry.day;
        const fromCount = dayWorkCounts[fromDay];
        const pool = entry.tier === 1 ? plan.tier1 : plan.tier2;

        for (const toDay of pool) {
          if (usedSet.has(toDay)) continue;
          const gap = fromCount - dayWorkCounts[toDay];
          if (gap > bestGain) {
            bestGain = gap;
            bestSwap = { plan, addedIdx: aIdx, toDay };
          }
        }
      }
    }

    if (!bestSwap) break;

    const targetEntry = bestSwap.plan.added[bestSwap.addedIdx];
    const fromDay = targetEntry.day;
    const toDay = bestSwap.toDay;
    const targetShifts = staff[bestSwap.plan.staffIndex].shifts;

    targetShifts[fromDay] = '';
    targetShifts[toDay] = buildShiftRaw('주');
    dayWorkCounts[fromDay]--;
    dayWorkCounts[toDay]++;
    targetEntry.day = toDay;
  }

  // Mark '주' shifts as red ('주|red', 1h early arrival) for remaining shortfalls (IDs 1..15)
  const earlyResult = applyEarlyArrivalsForShortage({
    staff,
    daysInMonth,
    targetHours,
    allowMoveExisting: true,
    allowFallbackOver1PerDay: false,
  });
  const finalTemplateStaff = earlyResult.staff;
  const totalEarlyDayShifts = earlyResult.totalEarlyDayShifts;
  const unfilledEarlyStaffCount = earlyResult.unfilledStaffCount;

  let totalAddedDayShifts = 0;
  let unfilledStaffCount = 0;
  for (const plan of plans) {
    totalAddedDayShifts += plan.added.length;
    if (plan.remaining > 0) unfilledStaffCount++;
  }

  const minDayWork = Math.min(...dayWorkCounts);
  const maxDayWork = Math.max(...dayWorkCounts);
  const unfilledNote = unfilledStaffCount > 0 ? `, 주 후보 부족 ${unfilledStaffCount}명` : '';
  const unfilledEarlyNote =
    unfilledEarlyStaffCount > 0 ? `, 조기출근 후보 부족 ${unfilledEarlyStaffCount}명` : '';
  const summaryMessage = `${generated.summaryMessage} · 기준 ${targetHours}h (1~15번 주 추가 ${totalAddedDayShifts}건, 조기출근 주 ${totalEarlyDayShifts}건, 일별 근무 인원 ${minDayWork}~${maxDayWork}명${unfilledNote}${unfilledEarlyNote})`;

  return {
    staff: finalTemplateStaff,
    targetHours,
    totalAddedDayShifts,
    totalEarlyDayShifts,
    summaryMessage,
  };
}

const MAIN_ROOM_ROTATION = ['1-2', '3-4', '5-7', '8-9', '10-11', '12-14'] as const;

// Balanced base room indices (0..5) per rotatable staff ID (1..15, 20..21).
// Adjacent 5-day shift groups cover nearly all 6 distinct rooms simultaneously.
// Staff 22 and 23 are intentionally excluded (reserved for 9-12-14 / 12-14).
const BASE_ROTATION_OFFSET: Record<number, number> = {
  1: 0, 2: 1, 3: 2,     // 1조
  4: 3, 5: 4, 6: 5,     // 2조
  7: 0, 8: 1, 9: 2,     // 3조
  10: 3, 11: 4, 12: 5,  // 4조
  13: 2, 14: 4, 15: 5,  // 5조
  20: 1, 21: 4,         // 호실 전담
};

export interface ScheduleFromTemplateResult {
  staff: StaffScheduleRow[];
  mainRoomById: Record<number, string>;
  earlyAddedCount: number;
  summaryMessage: string;
}

export function generateScheduleFromTemplate(params: {
  targetYearMonth: string;
  baseTemplate: StaffScheduleRow[];
  holidays?: number[];
  annualLeaves?: Record<number, number[]>;
  designatedOffDays?: Record<number, number[]>;
}): ScheduleFromTemplateResult {
  const { targetYearMonth, baseTemplate, holidays = [], annualLeaves, designatedOffDays } = params;
  const daysInMonth = getDaysInYearMonth(targetYearMonth);
  const [yearNum, monthNum] = targetYearMonth.split('-').map(Number);
  const monthIndex = Number.isFinite(yearNum) && Number.isFinite(monthNum)
    ? yearNum * 12 + (monthNum - 1)
    : 0;

  const LEAVE_RAW = buildShiftRaw('연차', 'blue');
  const DESIGNATED_OFF_RAW = '지정휴무';

  const roster: StaffScheduleRow[] = [...baseTemplate]
    .sort((a, b) => a.id - b.id)
    .map((s) => ({
      ...s,
      group: normalizeStaffGroup(s.group, s.id),
      shifts: Array.from({ length: daysInMonth }, (_, i) => (s.shifts[i] ?? '').trim()),
    }));

  // Apply saved annual leaves & designated off days onto the working copy before room assignment
  const leaveDaysById = new Map<number, Set<number>>();
  const offDaysById = new Map<number, Set<number>>();
  let totalLeaveCount = 0;
  let totalOffCount = 0;

  if (annualLeaves) {
    for (const s of roster) {
      const days = annualLeaves[s.id];
      if (!Array.isArray(days) || days.length === 0) continue;
      const set = new Set<number>();
      for (const day of days) {
        if (Number.isInteger(day) && day >= 1 && day <= daysInMonth) set.add(day - 1);
      }
      if (set.size > 0) {
        leaveDaysById.set(s.id, set);
        totalLeaveCount += set.size;
      }
    }
  }
  if (designatedOffDays) {
    for (const s of roster) {
      const days = designatedOffDays[s.id];
      if (!Array.isArray(days) || days.length === 0) continue;
      const leaveSet = leaveDaysById.get(s.id);
      const set = new Set<number>();
      for (const day of days) {
        if (Number.isInteger(day) && day >= 1 && day <= daysInMonth && !leaveSet?.has(day - 1)) {
          set.add(day - 1);
        }
      }
      if (set.size > 0) {
        offDaysById.set(s.id, set);
        totalOffCount += set.size;
      }
    }
  }

  for (const s of roster) {
    const offSet = offDaysById.get(s.id);
    const leaveSet = leaveDaysById.get(s.id);
    for (let d = 0; d < daysInMonth; d++) {
      if (leaveSet?.has(d)) {
        s.shifts[d] = LEAVE_RAW;
      } else if (offSet?.has(d)) {
        s.shifts[d] = DESIGNATED_OFF_RAW;
      } else {
        const parsed = parseShift(s.shifts[d]);
        if (s.shifts[d] === DESIGNATED_OFF_RAW || isPersonalLeaveShift(parsed)) {
          s.shifts[d] = '';
        }
      }
    }
  }

  // Monthly-rotated main room per rotatable worker (IDs 1..15, 20..21; excludes 22, 23 and '9-12-14')
  const mainRoomById = new Map<number, string>();
  const mainRoomRecord: Record<number, string> = {};
  const usedRoomsById = new Map<number, Map<string, number>>();
  const staffById = new Map<number, StaffScheduleRow>();

  for (const s of roster) {
    staffById.set(s.id, s);
    usedRoomsById.set(s.id, new Map<string, number>());
    if ((s.id >= 1 && s.id <= 15) || s.id === 20 || s.id === 21) {
      const baseOffset = BASE_ROTATION_OFFSET[s.id] ?? (s.id % MAIN_ROOM_ROTATION.length);
      const room = MAIN_ROOM_ROTATION[(baseOffset + monthIndex) % MAIN_ROOM_ROTATION.length];
      mainRoomById.set(s.id, room);
      mainRoomRecord[s.id] = room;
    }
  }

  const isDayShiftCell = (raw: string): boolean => {
    const parsed = parseShift(raw);
    return !parsed.isOff && !isPersonalLeaveShift(parsed) && parsed.label === '주';
  };

  // Enforce Friday pair rule for IDs 22 & 23:
  // If neither 22 nor 23 has annual leave or designated off on a Friday,
  // ensure both work together (swapping out a non-Friday plain '주' day to preserve monthly totals).
  const forcedFridaySet = new Set<number>();
  const s22Pair = staffById.get(22);
  const s23Pair = staffById.get(23);
  if (s22Pair && s23Pair) {
    const startDow = getStartDayOfWeek(targetYearMonth);
    for (let d = 0; d < daysInMonth; d++) {
      if ((startDow + d) % 7 !== 5) continue; // 5 = Friday
      const excluded22 = leaveDaysById.get(22)?.has(d) || offDaysById.get(22)?.has(d);
      const excluded23 = leaveDaysById.get(23)?.has(d) || offDaysById.get(23)?.has(d);
      if (!excluded22 && !excluded23) {
        forcedFridaySet.add(d);
      }
    }

    for (const s of [s22Pair, s23Pair]) {
      for (const fri of forcedFridaySet) {
        if (isDayShiftCell(s.shifts[fri])) continue;
        if (s.shifts[fri].trim() !== '') continue; // Never overwrite leave, off, night, or special shifts

        s.shifts[fri] = '주';

        // Balance monthly workday count by turning one non-Friday plain '주' into off ''
        let bestSwapDay = -1;
        let bestScore = -Infinity;
        for (let d = 0; d < daysInMonth; d++) {
          if (forcedFridaySet.has(d)) continue;
          if (leaveDaysById.get(s.id)?.has(d) || offDaysById.get(s.id)?.has(d)) continue;
          const p = parseShift(s.shifts[d]);
          if (p.isOff || isPersonalLeaveShift(p) || p.label !== '주' || p.highlight === 'red') {
            continue;
          }

          let dayCount = 0;
          for (const r of roster) {
            const rp = parseShift(r.shifts[d]);
            if (!rp.isOff && !isPersonalLeaveShift(rp) && rp.label !== '야') dayCount++;
          }

          let streak = 1;
          for (let k = d - 1; k >= 0; k--) {
            const kp = parseShift(s.shifts[k]);
            if (!kp.isOff && !isPersonalLeaveShift(kp)) streak++;
            else break;
          }
          for (let k = d + 1; k < daysInMonth; k++) {
            const kp = parseShift(s.shifts[k]);
            if (!kp.isOff && !isPersonalLeaveShift(kp)) streak++;
            else break;
          }

          const prevWork =
            d > 0 &&
            !parseShift(s.shifts[d - 1]).isOff &&
            !isPersonalLeaveShift(parseShift(s.shifts[d - 1]));
          const nextWork =
            d < daysInMonth - 1 &&
            !parseShift(s.shifts[d + 1]).isOff &&
            !isPersonalLeaveShift(parseShift(s.shifts[d + 1]));
          const adjOffs = (prevWork ? 0 : 1) + (nextWork ? 0 : 1);

          let score = dayCount * 50;
          if (streak >= 4) score += 400;
          else if (streak === 3) score += 120;
          if ((forcedFridaySet.has(d - 1) || forcedFridaySet.has(d + 1)) && streak >= 4) {
            score += 200;
          }
          score -= adjOffs * 30;
          score -= Math.abs(d - fri) * 0.1;

          if (score > bestScore) {
            bestScore = score;
            bestSwapDay = d;
          }
        }
        if (bestSwapDay !== -1) {
          s.shifts[bestSwapDay] = '';
        }
      }
    }
  }

  let dualDays = 0;
  let singleDays = 0;
  let mainMatches = 0;
  let totalAssigned = 0;
  const dupCountByRoom = new Map<string, number>();

  for (let d = 0; d < daysInMonth; d++) {
    const s22 = staffById.get(22);
    const s23 = staffById.get(23);
    const w22 = Boolean(s22 && isDayShiftCell(s22.shifts[d]));
    const w23 = Boolean(s23 && isDayShiftCell(s23.shifts[d]));
    const isDual91214 = w22 && w23;
    const hasSingle1214 = (w22 && !w23) || (!w22 && w23);

    // Assign 22 & 23 preserving any highlight (e.g., red)
    if (w22 && s22) {
      const p22 = parseShift(s22.shifts[d]);
      s22.shifts[d] = buildShiftRaw(isDual91214 ? '9-12-14' : '12-14', p22.highlight);
    }
    if (w23 && s23) {
      const p23 = parseShift(s23.shifts[d]);
      s23.shifts[d] = buildShiftRaw(isDual91214 ? '9-12-14' : '12-14', p23.highlight);
    }

    if (isDual91214) dualDays++;
    else if (hasSingle1214) singleDays++;

    // Collect day workers from IDs 1..15 and 20..21 whose cell is '주' (plain or red)
    const dayWorkers: Array<{
      staff: StaffScheduleRow;
      mainRoom: string;
      highlight: ReturnType<typeof parseShift>['highlight'];
      used: Map<string, number>;
    }> = [];

    for (const s of roster) {
      if (!((s.id >= 1 && s.id <= 15) || s.id === 20 || s.id === 21)) continue;
      if (!isDayShiftCell(s.shifts[d])) continue;
      const p = parseShift(s.shifts[d]);
      dayWorkers.push({
        staff: s,
        mainRoom: mainRoomById.get(s.id) || MAIN_ROOM_ROTATION[0],
        highlight: p.highlight,
        used: usedRoomsById.get(s.id)!,
      });
    }

    if (dayWorkers.length === 0) continue;

    // Required base room set for the day (never includes '9-12-14')
    // - Dual 22 & 23 ('9-12-14' x2): '8' x1 (no '8-9', no '12-14')
    // - Single 22 or 23 ('12-14' x1): '12-14' x1 (total 2), '8-9' x1 (no '8')
    // - Neither 22 nor 23: '12-14' x2 (total 2), '8-9' x1 (no '8')
    const requiredRooms: string[] = isDual91214
      ? ['8', '5-7', '3-4', '10-11', '1-2']
      : hasSingle1214
        ? ['12-14', '8-9', '5-7', '3-4', '10-11', '1-2']
        : ['12-14', '12-14', '8-9', '5-7', '3-4', '10-11', '1-2'];

    // Optional rooms eligible to be duplicated up to max 2 workers/day
    const allowedDupRooms: string[] = isDual91214
      ? ['1-2', '3-4', '5-7', '10-11']
      : ['1-2', '3-4', '5-7', '8-9', '10-11'];

    const dayRoomCounts = new Map<string, number>();
    const assignedSet = new Set<number>();

    const assignWorkerRoom = (w: (typeof dayWorkers)[number], room: string) => {
      w.staff.shifts[d] = buildShiftRaw(room, w.highlight);
      w.used.set(room, (w.used.get(room) || 0) + 1);
      dayRoomCounts.set(room, (dayRoomCounts.get(room) || 0) + 1);
      assignedSet.add(w.staff.id);
      totalAssigned++;
      if (room === w.mainRoom || (isDual91214 && w.mainRoom === '8-9' && room === '8')) {
        mainMatches++;
      }
    };

    // Pass 1: Cover each required slot once (or twice for '12-14' on neither days),
    // strongly preferring exact main-room holders.
    for (const room of requiredRooms) {
      const candidates = dayWorkers.filter((w) => !assignedSet.has(w.staff.id));
      if (candidates.length === 0) break;

      let best = candidates[0];
      let bestScore = -Infinity;
      for (const w of candidates) {
        let score = 0;
        if (w.mainRoom === room) score += 1000;
        else if (isDual91214 && room === '8' && w.mainRoom === '8-9') score += 950;
        else if (isDual91214 && w.mainRoom === '12-14') score += 5;

        score -= (w.used.get(room) || 0) * 1.5;
        score -= w.staff.id * 0.001;

        if (score > bestScore) {
          bestScore = score;
          best = w;
        }
      }
      assignWorkerRoom(best, room);
    }

    // Pass 2: Assign extra workers while enforcing:
    // - Max 2 workers per room per day
    // - Even monthly distribution of duplicate rooms (lowest dupCountByRoom first)
    // - Prefer matching the worker's main room among tied duplicate rooms
    while (true) {
      const remaining = dayWorkers.filter((w) => !assignedSet.has(w.staff.id));
      if (remaining.length === 0) break;

      let roomPool = allowedDupRooms.filter((r) => (dayRoomCounts.get(r) || 0) < 2);
      if (roomPool.length === 0) {
        const minCount = Math.min(...allowedDupRooms.map((r) => dayRoomCounts.get(r) || 0));
        roomPool = allowedDupRooms.filter((r) => (dayRoomCounts.get(r) || 0) === minCount);
      }

      let bestWorker = remaining[0];
      let bestRoom = roomPool[0];
      let bestScore = -Infinity;

      for (const room of roomPool) {
        const dupCount = dupCountByRoom.get(room) || 0;
        for (const w of remaining) {
          let score = -dupCount * 100;
          if (w.mainRoom === room) score += 40;
          score -= (w.used.get(room) || 0) * 2;
          score -= w.staff.id * 0.001;

          if (score > bestScore) {
            bestScore = score;
            bestWorker = w;
            bestRoom = room;
          }
        }
      }

      assignWorkerRoom(bestWorker, bestRoom);
      dupCountByRoom.set(bestRoom, (dupCountByRoom.get(bestRoom) || 0) + 1);
    }
  }

  // Compensate any target-hour shortage (e.g., '야' converted to '연차': 9h -> 8h) with early arrivals
  const targetHours = computeMonthlyTargetInfo(targetYearMonth, holidays).targetWorkdays * 8;
  const earlyResult = applyEarlyArrivalsForShortage({
    staff: roster,
    daysInMonth,
    targetHours,
    allowMoveExisting: false,
    allowFallbackOver1PerDay: true,
  });

  const matchRate = totalAssigned > 0 ? Math.round((mainMatches / totalAssigned) * 100) : 0;
  const dupSummary = Array.from(dupCountByRoom.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([r, c]) => `${r}:${c}`)
    .join(', ');
  const leavePart = totalLeaveCount > 0 ? ` · 연차 ${totalLeaveCount}일` : '';
  const offPart = totalOffCount > 0 ? ` · 지정휴무 ${totalOffCount}일` : '';
  const dupPart = dupSummary ? ` · 중복(${dupSummary})` : '';
  const earlyPart =
    earlyResult.totalAdded > 0 ? ` · 미달 보완 조기출근 ${earlyResult.totalAdded}건` : '';
  const fridayPairPart =
    forcedFridaySet.size > 0 ? ` · 금 22·23 동반 ${forcedFridaySet.size}일` : '';
  const summaryMessage = `기본 템플릿 기반 호실 배정 · 메인 호실 일치율 ${matchRate}% (동시9-12-14 ${dualDays}일 · 단독12-14 ${singleDays}일${fridayPairPart}${dupPart}${leavePart}${offPart}${earlyPart})`;

  return {
    staff: earlyResult.staff,
    mainRoomById: mainRoomRecord,
    earlyAddedCount: earlyResult.totalAdded,
    summaryMessage,
  };
}


