import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bed, ChevronLeft, ChevronRight, DoorOpen, Moon, Search, Sun } from 'lucide-react';
import {
  formatStaffNameWithRedCount,
  formatYearMonthLabel,
  getDaysInYearMonth,
  getMonthWeekdays,
  isPersonalLeaveShift,
  parseShift,
} from '../utils/scheduleHelpers.ts';
import type { MonthlySchedule, ParsedShift, StaffScheduleRow } from '../types/schedule.ts';
import { getGroupTheme, getShiftVisualStyle } from '../utils/shiftStyles.ts';

interface DailyViewProps {
  schedule: MonthlySchedule;
  selectedDay: number;
  highlightDay?: number | null;
  favoriteStaffId: number | null;
  onSelectDay: (day: number) => void;
  onJumpToStaff: (staffId: number) => void;
}

export const DailyView: React.FC<DailyViewProps> = ({
  schedule,
  selectedDay,
  highlightDay = null,
  favoriteStaffId,
  onSelectDay,
  onJumpToStaff,
}) => {
  const [filterText, setFilterText] = useState('');
  const stripRef = useRef<HTMLDivElement>(null);
  const dayButtonRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const hasCenteredOnceRef = useRef(false);
  const daysInMonth = getDaysInYearMonth(schedule.yearMonth);
  const weekdays = useMemo(() => getMonthWeekdays(schedule.yearMonth), [schedule.yearMonth]);
  const safeDay = Math.min(Math.max(1, selectedDay), daysInMonth);

  useEffect(() => {
    const centerSelectedDay = (behavior: ScrollBehavior) => {
      const container = stripRef.current;
      const target = dayButtonRefs.current.get(safeDay);
      if (!container || !target) return;

      const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
      const targetCenter = target.offsetLeft + target.offsetWidth / 2;
      const desiredLeft = Math.min(maxScroll, Math.max(0, targetCenter - container.clientWidth / 2));
      container.scrollTo({ left: desiredLeft, behavior });
    };

    const isInitial = !hasCenteredOnceRef.current;
    hasCenteredOnceRef.current = true;

    const rafId = window.requestAnimationFrame(() => {
      centerSelectedDay(isInitial ? 'auto' : 'smooth');
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [safeDay, schedule.yearMonth]);

  const categorized = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const dayShift: Array<{ staff: StaffScheduleRow; parsed: ParsedShift }> = [];
    const nightShift: Array<{ staff: StaffScheduleRow; parsed: ParsedShift }> = [];
    const unitShift: Array<{ staff: StaffScheduleRow; parsed: ParsedShift }> = [];
    const offShift: Array<{ staff: StaffScheduleRow; parsed: ParsedShift }> = [];
    let totalWorking = 0;
    let totalOff = 0;

    schedule.staff.forEach((staff) => {
      const parsed = parseShift(staff.shifts[safeDay - 1]);
      const isLeave = isPersonalLeaveShift(parsed);
      if (parsed.isOff || isLeave) totalOff++;
      else totalWorking++;

      if (q && !staff.name.toLowerCase().includes(q) && !String(staff.id).includes(q) && !staff.group.includes(q)) {
        return;
      }

      const item = { staff, parsed };
      if (parsed.isOff || isLeave) offShift.push(item);
      else if (parsed.label === '주') dayShift.push(item);
      else if (parsed.label === '야') nightShift.push(item);
      else unitShift.push(item);
    });

    return { dayShift, nightShift, unitShift, offShift, totalWorking, totalOff };
  }, [schedule.staff, safeDay, filterText]);

  const changeDate = (delta: number) => {
    let next = safeDay + delta;
    if (next < 1) next = daysInMonth;
    if (next > daysInMonth) next = 1;
    onSelectDay(next);
  };

  const groups = [
    {
      key: 'dayShift',
      title: '팀장·부팀장(주)',
      icon: <Sun className="w-4 h-4 text-amber-500" />,
      headerClass: 'bg-sky-50 border-sky-200 text-sky-950',
      items: categorized.dayShift,
    },
    {
      key: 'unitShift',
      title: '주간 근무(담당호실)',
      icon: <DoorOpen className="w-4 h-4 text-emerald-600" />,
      headerClass: 'bg-emerald-50 border-emerald-200 text-emerald-950',
      items: categorized.unitShift,
    },
    {
      key: 'nightShift',
      title: '야간 근무 (야)',
      icon: <Moon className="w-4 h-4 text-indigo-500" />,
      headerClass: 'bg-slate-100 border-slate-200 text-slate-900',
      items: categorized.nightShift,
    },
    {
      key: 'offShift',
      title: '휴무 · 개인휴가',
      icon: <Bed className="w-4 h-4 text-slate-400" />,
      headerClass: 'bg-slate-100 border-slate-200 text-slate-700',
      items: categorized.offShift,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => changeDate(-1)}
            aria-label="이전 날짜"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="text-center">
            <select
              value={safeDay}
              onChange={(e) => onSelectDay(Number(e.target.value))}
              aria-label="날짜 선택"
              className="text-base sm:text-lg font-bold text-slate-900 bg-transparent border-b-2 border-indigo-500 pb-0.5 focus:outline-none cursor-pointer tabular-nums"
            >
              {weekdays.map((w) => (
                <option key={w.day} value={w.day}>
                  {formatYearMonthLabel(schedule.yearMonth)} {w.day}일 ({w.label})
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              총 출근 {categorized.totalWorking}명 (주간: {categorized.dayShift.length + categorized.unitShift.length}, 야간 {categorized.nightShift.length}) · 휴무 {categorized.totalOff}명
            </p>
          </div>

          <button
            type="button"
            onClick={() => changeDate(1)}
            aria-label="다음 날짜"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Quick horizontal day selector */}
        <div
          ref={stripRef}
          className="relative flex gap-1.5 overflow-x-auto pb-1 pt-0.5 no-scrollbar"
        >
          {weekdays.map((w) => {
            const active = w.day === safeDay;
            const isToday = highlightDay === w.day;
            const dowColor = active
              ? 'text-indigo-100'
              : w.dow === 0
                ? 'text-red-500'
                : w.dow === 6
                  ? 'text-blue-600'
                  : 'text-slate-500';
            return (
              <button
                key={w.day}
                ref={(el) => {
                  if (el) {
                    dayButtonRefs.current.set(w.day, el);
                  } else {
                    dayButtonRefs.current.delete(w.day);
                  }
                }}
                type="button"
                onClick={() => onSelectDay(w.day)}
                className={`shrink-0 w-11 min-h-[44px] py-1.5 rounded-xl border text-center transition-colors flex flex-col items-center justify-center tabular-nums ${
                  active
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : isToday
                      ? 'border-indigo-400 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-300'
                      : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800'
                }`}
              >
                <span className={`text-[10px] font-semibold ${dowColor}`}>{w.label}</span>
                <span className="text-xs font-bold mt-0.5">{w.day}</span>
              </button>
            );
          })}
        </div>

        {/* <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="해당 날짜 근무자 이름, 번호 또는 조 검색..."
            className="w-full min-h-[44px] pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-colors"
          />
        </div> */}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {groups.map((grp) => (
          <div key={grp.key} className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className={`px-4 py-2.5 border-b flex items-center justify-between ${grp.headerClass}`}>
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
                {grp.icon}
                <span>{grp.title}</span>
              </div>
              <span className="text-xs font-bold tabular-nums">{grp.items.length}명</span>
            </div>

            {grp.items.length === 0 ? (
              <p className="p-5 text-xs text-slate-400 text-center">해당 근무자가 없습니다.</p>
            ) : (
              <div className="p-2.5 grid grid-cols-2 sm:grid-cols-3 gap-2">
                {grp.items.map(({ staff, parsed }) => {
                  const groupTheme = getGroupTheme(staff.group);
                  const shiftStyle = getShiftVisualStyle(parsed, staff.group);
                  const isFav = staff.id === favoriteStaffId;
                  return (
                    <button
                      key={staff.id}
                      type="button"
                      onClick={() => onJumpToStaff(staff.id)}
                      className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 hover:border-indigo-400 bg-white text-left transition-colors min-h-[52px]"
                    >
                      <div className="min-w-0 pr-1.5">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {isFav ? '★ ' : ''}
                          {formatStaffNameWithRedCount(staff, daysInMonth)}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate tabular-nums">
                          {staff.id}번 · <span className={`inline-block px-1 rounded ${groupTheme.badge}`}>{staff.group}</span>
                        </div>
                      </div>
                      <span className={`shrink-0 px-2 py-0.5 rounded-md text-[11px] whitespace-nowrap ${shiftStyle.badgeClass}`}>
                        {parsed.isOff ? '휴무' : parsed.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
