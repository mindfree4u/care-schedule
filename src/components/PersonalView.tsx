import React, { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Search, Star, X } from 'lucide-react';
import {
  formatStaffNameWithRedCount,
  formatUnitDescription,
  formatYearMonthLabel,
  getDaysInYearMonth,
  getMonthWeekdays,
  getStartDayOfWeek,
  parseShift,
} from '../utils/scheduleHelpers.ts';
import type { MonthlySchedule, StaffScheduleRow } from '../types/schedule.ts';
import { getGroupTheme, getShiftVisualStyle } from '../utils/shiftStyles.ts';

interface PersonalViewProps {
  schedule: MonthlySchedule;
  selectedStaffId: number;
  favoriteStaffId: number | null;
  highlightDay: number | null;
  onSelectStaff: (staffId: number) => void;
  onToggleFavorite: (staffId: number) => void;
  onOpenDayDetail: (staff: StaffScheduleRow, day: number) => void;
}

export const PersonalView: React.FC<PersonalViewProps> = ({
  schedule,
  selectedStaffId,
  favoriteStaffId,
  highlightDay,
  onSelectStaff,
  onToggleFavorite,
  onOpenDayDetail,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [subView, setSubView] = useState<'calendar' | 'list'>('calendar');

  const daysInMonth = getDaysInYearMonth(schedule.yearMonth);
  const startDow = getStartDayOfWeek(schedule.yearMonth);
  const weekdays = useMemo(() => getMonthWeekdays(schedule.yearMonth), [schedule.yearMonth]);

  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return schedule.staff;
    return schedule.staff.filter(
      (s) => s.name.toLowerCase().includes(q) || String(s.id) === q || s.group.includes(q)
    );
  }, [schedule.staff, searchQuery]);

  const selectedStaff = useMemo(() => {
    return (
      schedule.staff.find((s) => s.id === selectedStaffId) ||
      filteredStaff[0] ||
      schedule.staff[0]
    );
  }, [schedule.staff, filteredStaff, selectedStaffId]);

  const stats = useMemo(() => {
    if (!selectedStaff) return { workDays: 0, offDays: 0, dayCount: 0, nightCount: 0, unitCount: 0 };
    let workDays = 0;
    let offDays = 0;
    let dayCount = 0;
    let nightCount = 0;
    let unitCount = 0;

    for (let i = 0; i < daysInMonth; i++) {
      const p = parseShift(selectedStaff.shifts[i]);
      if (p.isOff) {
        offDays++;
      } else {
        workDays++;
        if (p.label === '주') dayCount++;
        else if (p.label === '야') nightCount++;
        else unitCount++;
      }
    }
    return { workDays, offDays, dayCount, nightCount, unitCount };
  }, [selectedStaff, daysInMonth]);

  if (!selectedStaff) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
        등록된 근무자가 없습니다. 관리자 편성 탭에서 근무자를 추가해주세요.
      </div>
    );
  }

  const groupTheme = getGroupTheme(selectedStaff.group);
  const isFavorite = favoriteStaffId === selectedStaff.id;
  const referenceDay = highlightDay ?? 1;
  const refParsed = parseShift(selectedStaff.shifts[referenceDay - 1]);
  const refDow = weekdays[referenceDay - 1]?.label ?? '';

  const navigateStaff = (delta: number) => {
    const idx = schedule.staff.findIndex((s) => s.id === selectedStaff.id);
    if (idx === -1) return;
    const nextIdx = (idx + delta + schedule.staff.length) % schedule.staff.length;
    onSelectStaff(schedule.staff[nextIdx].id);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left column: Staff Selector, Profile & Monthly Summary */}
      <div className="lg:col-span-4 space-y-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 tabular-nums">
              근무자 선택 · 총 {schedule.staff.length}명
            </span>
            <button
              type="button"
              onClick={() => onToggleFavorite(selectedStaff.id)}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                isFavorite
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-amber-500 text-amber-500' : 'text-slate-400'}`} />
              <span>{isFavorite ? '내 이름 고정됨' : '내 이름으로 고정'}</span>
            </button>
          </div>

          <div className="space-y-2">
            {/* <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  const q = val.trim().toLowerCase();
                  if (q) {
                    const firstMatch = schedule.staff.find(
                      (s) => s.name.toLowerCase().includes(q) || String(s.id) === q || s.group.includes(q)
                    );
                    if (firstMatch) onSelectStaff(firstMatch.id);
                  }
                }}
                placeholder="이름, 번호 또는 조 검색"
                className="w-full min-h-[44px] pl-9 pr-9 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="검색어 지우기"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div> */}

            <select
              value={selectedStaff.id}
              onChange={(e) => onSelectStaff(Number(e.target.value))}
              aria-label="직원 드롭다운 선택"
              className="w-full min-h-[44px] px-3.5 py-2 bg-indigo-50/70 border border-indigo-200 rounded-xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {filteredStaff.length === 0 ? (
                <option value="">검색 결과 없음</option>
              ) : (
                filteredStaff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id === favoriteStaffId ? '★ ' : ''}
                    {s.id}. {formatStaffNameWithRedCount(s, daysInMonth)} [{s.group}]
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-100 gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 tabular-nums">
                {selectedStaff.id}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-slate-900 truncate">
                    {formatStaffNameWithRedCount(selectedStaff, daysInMonth)}
                  </h2>
                  <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap shrink-0 ${groupTheme.badge}`}>
                    {selectedStaff.group}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {highlightDay ? `오늘(${referenceDay}일 ${refDow})` : `${referenceDay}일(${refDow})`} 일정:{' '}
                  <strong className={refParsed.isOff ? 'text-slate-500' : 'text-indigo-600'}>
                    {refParsed.isOff
                      ? '휴무'
                      : `${refParsed.label}${/^\d+(-\d+)*$/.test(refParsed.label) ? ` (${formatUnitDescription(refParsed.label)})` : ''}`}
                  </strong>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => navigateStaff(-1)}
                aria-label="이전 직원"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => navigateStaff(1)}
                aria-label="다음 직원"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Monthly Stats Grid */}
        <div className="grid grid-cols-4 lg:grid-cols-2 gap-2">
          <div className="bg-white rounded-xl p-3 border border-slate-200 text-center">
            <p className="text-[11px] font-semibold text-slate-500">총 근무</p>
            <p className="text-lg font-extrabold text-indigo-600 mt-0.5 tabular-nums">
              {stats.workDays}
              <span className="text-xs font-medium text-slate-500 ml-0.5">일</span>
            </p>
          </div>
          <div className="bg-white rounded-xl p-3 border border-slate-200 text-center">
            <p className="text-[11px] font-semibold text-slate-500">휴무일</p>
            <p className="text-lg font-extrabold text-slate-700 mt-0.5 tabular-nums">
              {stats.offDays}
              <span className="text-xs font-medium text-slate-500 ml-0.5">일</span>
            </p>
          </div>
          <div className="bg-white rounded-xl p-3 border border-slate-200 text-center">
            <p className="text-[11px] font-semibold text-slate-500">주간 / 야간</p>
            <p className="text-sm font-extrabold text-slate-900 mt-1 tabular-nums">
              <span className="text-blue-700">주{stats.dayCount}</span> · <span className="text-slate-800">야{stats.nightCount}</span>
            </p>
          </div>
          <div className="bg-white rounded-xl p-3 border border-slate-200 text-center">
            <p className="text-[11px] font-semibold text-slate-500">호실·기타</p>
            <p className="text-lg font-extrabold text-emerald-700 mt-0.5 tabular-nums">
              {stats.unitCount}
              <span className="text-xs font-medium text-slate-500 ml-0.5">회</span>
            </p>
          </div>
        </div>

        {/* Legend */}
        <div className="bg-white rounded-xl px-3.5 py-2.5 border border-slate-200 text-[11px] text-slate-600 space-y-1.5">
          <p className="font-bold text-slate-700">표시 범례 (숫자 = 담당 호수, 예: 9-12-14 → 9호·12호·14호)</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-[#b92b27] inline-block" /> 조기출근
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-[#1a4388] inline-block" /> 연차
            </span>
            {/* <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-white border border-slate-400 inline-block" /> 야간(야)
            </span> */}
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-slate-100 border border-slate-300 inline-block" /> 휴무
            </span>
          </div>
        </div>
      </div>

      {/* Right column: Calendar / List Schedule */}
      <div className="lg:col-span-8 bg-white rounded-2xl p-4 border border-slate-200">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-indigo-600" />
            <span>{formatYearMonthLabel(schedule.yearMonth)} 개인 일정표</span>
          </h3>
          <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs">
            <button
              type="button"
              onClick={() => setSubView('calendar')}
              className={`px-3 py-1.5 rounded-md font-bold transition-colors whitespace-nowrap ${
                subView === 'calendar' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              달력형
            </button>
            <button
              type="button"
              onClick={() => setSubView('list')}
              className={`px-3 py-1.5 rounded-md font-bold transition-colors whitespace-nowrap ${
                subView === 'list' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              리스트형
            </button>
          </div>
        </div>

        {subView === 'calendar' ? (
          <div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold mb-1.5 pb-1.5 border-b border-slate-100">
              <div className="text-red-500">일</div>
              <div className="text-slate-600">월</div>
              <div className="text-slate-600">화</div>
              <div className="text-slate-600">수</div>
              <div className="text-slate-600">목</div>
              <div className="text-slate-600">금</div>
              <div className="text-blue-600">토</div>
            </div>
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {Array.from({ length: startDow }).map((_, idx) => (
                <div key={`empty-${idx}`} className="h-16 sm:h-20 rounded-xl bg-slate-50/50" />
              ))}
              {weekdays.map((dayInfo) => {
                const parsed = parseShift(selectedStaff.shifts[dayInfo.day - 1]);
                const style = getShiftVisualStyle(parsed, selectedStaff.group);
                const isToday = highlightDay === dayInfo.day;
                const dateNumColor =
                  dayInfo.dow === 0 ? 'text-red-500' : dayInfo.dow === 6 ? 'text-blue-600' : 'text-slate-700';

                return (
                  <button
                    key={dayInfo.day}
                    type="button"
                    onClick={() => onOpenDayDetail(selectedStaff, dayInfo.day)}
                    className={`h-16 sm:h-20 rounded-xl p-1 sm:p-1.5 flex flex-col justify-between items-center border transition-colors ${
                      isToday
                        ? 'ring-2 ring-indigo-600 border-indigo-600 bg-indigo-50/30'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="w-full flex items-center justify-between px-0.5">
                      <span className={`text-[11px] sm:text-xs font-bold tabular-nums ${dateNumColor}`}>
                        {dayInfo.day}
                      </span>
                      {isToday && (
                        <span className="text-[9px] font-bold bg-indigo-600 text-white px-1 rounded">오늘</span>
                      )}
                    </div>
                    <div className="w-full flex-1 flex items-center justify-center my-0.5">
                      <span
                        className={`w-full py-1 px-0.5 min-h-[22px] rounded-lg text-[11px] sm:text-xs text-center truncate leading-tight ${style.badgeClass}`}
                      >
                        {parsed.isOff ? (parsed.label === '지정휴무' ? '\u00A0' : '휴무') : parsed.label}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {weekdays.map((dayInfo) => {
              const parsed = parseShift(selectedStaff.shifts[dayInfo.day - 1]);
              const style = getShiftVisualStyle(parsed, selectedStaff.group);
              const isToday = highlightDay === dayInfo.day;
              const dowColor =
                dayInfo.dow === 0 ? 'text-red-500' : dayInfo.dow === 6 ? 'text-blue-600' : 'text-slate-600';

              return (
                <button
                  key={dayInfo.day}
                  type="button"
                  onClick={() => onOpenDayDetail(selectedStaff, dayInfo.day)}
                  className={`w-full py-2.5 px-2.5 flex items-center justify-between text-left hover:bg-slate-50 transition-colors ${
                    isToday ? 'bg-indigo-50/60 rounded-xl my-1 border border-indigo-200' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-16 flex items-center gap-1.5 shrink-0 tabular-nums">
                      <span className={`text-sm font-bold ${dowColor}`}>{dayInfo.day}일</span>
                      <span className={`text-xs font-semibold ${dowColor}`}>({dayInfo.label})</span>
                    </div>
                    {isToday && (
                      <span className="text-[10px] font-bold bg-indigo-600 text-white px-1.5 py-0.5 rounded-md shrink-0">
                        오늘
                      </span>
                    )}
                    <span className="text-xs text-slate-500 truncate">{style.desc}</span>
                  </div>
                  <span className={`inline-block min-w-[68px] text-center px-2.5 py-1 rounded-lg text-xs shrink-0 ${style.badgeClass}`}>
                    {parsed.isOff ? '휴무' : parsed.label}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
