import React, { useMemo, useState } from 'react';
import { MousePointerClick } from 'lucide-react';
import {
  countRedHighlightShifts,
  formatStaffNameWithRedCount,
  getMonthWeekdays,
  isPersonalLeaveShift,
  parseShift,
  STAFF_GROUPS,
} from '../utils/scheduleHelpers.ts';
import type { MonthlySchedule, StaffGroup, StaffScheduleRow } from '../types/schedule.ts';
import { getGroupTheme, getShiftVisualStyle } from '../utils/shiftStyles.ts';

interface MatrixViewProps {
  schedule: MonthlySchedule;
  favoriteStaffId: number | null;
  highlightDay: number | null;
  onJumpToStaff: (staffId: number) => void;
  onOpenDayDetail: (staff: StaffScheduleRow, day: number) => void;
}

export const MatrixView: React.FC<MatrixViewProps> = ({
  schedule,
  favoriteStaffId,
  highlightDay,
  onJumpToStaff,
  onOpenDayDetail,
}) => {
  const [groupFilter, setGroupFilter] = useState<'ALL' | StaffGroup>('ALL');
  const weekdays = useMemo(() => getMonthWeekdays(schedule.yearMonth), [schedule.yearMonth]);

  const filteredStaff = useMemo(() => {
    if (groupFilter === 'ALL') return schedule.staff;
    return schedule.staff.filter((s) => s.group === groupFilter);
  }, [schedule.staff, groupFilter]);

  const { dailyTotals, staffMetrics } = useMemo(() => {
    const totals = weekdays.map(() => ({ working: 0, night: 0 }));
    const metrics = new Map<number, { work: number; off: number; leave: number; night: number }>();

    for (const s of schedule.staff) {
      let work = 0;
      let off = 0;
      let leave = 0;
      let night = 0;

      for (let i = 0; i < weekdays.length; i++) {
        const parsed = parseShift(s.shifts[i]);
        if (parsed.isOff) {
          off++;
        } else if (isPersonalLeaveShift(parsed)) {
          leave++;
        } else {
          work++;
          totals[i].working++;
          if (parsed.label === '야') {
            night++;
            totals[i].night++;
          }
        }
      }
      metrics.set(s.id, { work, off, leave, night });
    }
    return { dailyTotals: totals, staffMetrics: metrics };
  }, [schedule.staff, weekdays]);

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-2xl p-3 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setGroupFilter('ALL')}
            className={`px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              groupFilter === 'ALL'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            전체 ({schedule.staff.length})
          </button>
          {STAFF_GROUPS.map((grp) => {
            const count = schedule.staff.filter((s) => s.group === grp).length;
            const active = groupFilter === grp;
            const theme = getGroupTheme(grp);
            return (
              <button
                key={grp}
                type="button"
                onClick={() => setGroupFilter(grp)}
                className={`px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${theme.badge} ${
                  active ? 'ring-2 ring-indigo-600 font-bold' : 'opacity-85 hover:opacity-100'
                }`}
              >
                {grp} ({count})
              </button>
            );
          })}
        </div>
        <span className="text-xs text-slate-500 inline-flex items-center gap-1">
          <MousePointerClick className="w-3.5 h-3.5" />
          이름 클릭 시 개인표 이동 · 셀 클릭 시 상세
        </span>
      </div>

      <div className="bg-white rounded-2xl border border-slate-300 overflow-hidden">
        <div className="matrix-scroll overflow-auto max-h-[72vh] lg:max-h-[76vh] relative">
          <table className="border-collapse text-xs whitespace-nowrap w-full tabular-nums">
            <thead className="sticky top-0 z-20 bg-slate-100 sticky-row-shadow">
              <tr>
                <th
                  rowSpan={2}
                  className="sticky left-0 z-30 bg-slate-200 border border-slate-300 px-1 lg:px-0.5 py-2 text-center font-bold text-slate-800 lg:text-[11px] w-[32px] min-w-[32px] lg:w-[28px] lg:min-w-[28px]"
                >
                  연번
                </th>
                <th
                  rowSpan={2}
                  className="sticky left-[32px] lg:left-[28px] z-30 bg-slate-200 border border-slate-300 px-1 lg:px-1 py-2 text-center font-bold text-slate-800 lg:text-[11px] w-px whitespace-nowrap sticky-col-shadow"
                >
                  성명
                </th>
                {weekdays.map((w) => {
                  const isToday = highlightDay === w.day;
                  const color = w.dow === 0 ? 'text-red-600' : w.dow === 6 ? 'text-blue-600' : 'text-slate-800';
                  return (
                    <th
                      key={`d-${w.day}`}
                      className={`border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold min-w-[42px] lg:min-w-[32px] ${
                        isToday ? 'bg-indigo-600 text-white' : `bg-slate-100 ${color}`
                      }`}
                    >
                      {w.day}
                    </th>
                  );
                })}
                <th
                  rowSpan={2}
                  className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-indigo-700 bg-slate-200 min-w-[36px] lg:min-w-[28px] lg:text-[10.5px]"
                >
                  근무
                </th>
                <th
                  rowSpan={2}
                  className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-slate-700 bg-slate-200 min-w-[36px] lg:min-w-[28px] lg:text-[10.5px]"
                >
                  휴무
                </th>
                <th
                  rowSpan={2}
                  className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-[#1a4388] bg-[#1a4388]/10 min-w-[36px] lg:min-w-[28px] lg:text-[10.5px]"
                >
                  연차
                </th>
                <th
                  rowSpan={2}
                  className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-slate-800 bg-slate-200 min-w-[36px] lg:min-w-[28px] lg:text-[10.5px]"
                >
                  야간
                </th>
              </tr>
              <tr>
                {weekdays.map((w) => {
                  const isToday = highlightDay === w.day;
                  const color = w.dow === 0 ? 'text-red-600' : w.dow === 6 ? 'text-blue-600' : 'text-slate-600';
                  return (
                    <th
                      key={`w-${w.day}`}
                      className={`border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-semibold text-[11px] ${
                        isToday ? 'bg-indigo-500 text-white' : `bg-slate-100 ${color}`
                      }`}
                    >
                      {w.label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {filteredStaff.map((staff) => {
                const groupTheme = getGroupTheme(staff.group);
                const isFav = staff.id === favoriteStaffId;
                const redCount = countRedHighlightShifts(staff.shifts, weekdays.length);
                const displayName = formatStaffNameWithRedCount(staff, weekdays.length);
                const m = staffMetrics.get(staff.id) || { work: 0, off: 0, leave: 0, night: 0 };
                return (
                  <tr key={staff.id} className="hover:brightness-95 transition-all">
                    <td className={`sticky left-0 z-10 ${groupTheme.bgHeader} border border-slate-300 px-1 lg:px-0.5 py-2 lg:py-1.5 text-center font-bold text-slate-800 lg:text-[11px]`}>
                      {staff.id}
                    </td>
                    <td
                      onClick={() => onJumpToStaff(staff.id)}
                      title={`${displayName} · 조기출근 ${redCount}회`}
                      className={`sticky left-[32px] lg:left-[28px] z-10 ${groupTheme.bgHeader} border border-slate-300 px-1 lg:px-1 py-2 lg:py-1.5 text-left font-bold text-slate-900 lg:text-[11px] w-px whitespace-nowrap cursor-pointer sticky-col-shadow`}
                    >
                      {isFav ? '★' : ''}
                      {displayName}
                    </td>
                    {weekdays.map((w) => {
                      const parsed = parseShift(staff.shifts[w.day - 1]);
                      const style = getShiftVisualStyle(parsed, staff.group);
                      const isToday = highlightDay === w.day;
                      const cellBg = parsed.isOff
                        ? parsed.label === '지정휴무'
                          ? 'bg-[#d9f2b4]'
                          : `${groupTheme.bgCell} text-slate-400`
                        : style.cellClass;
                      return (
                        <td
                          key={`${staff.id}-${w.day}`}
                          onClick={() => onOpenDayDetail(staff, w.day)}
                          className={`border border-slate-300 px-1 lg:px-0.5 py-2 lg:py-1.5 text-center lg:text-[10.5px] lg:tracking-tighter cursor-pointer ${cellBg} ${
                            isToday ? 'ring-2 ring-inset ring-indigo-600' : ''
                          }`}
                        >
                          {parsed.isOff ? '' : parsed.label}
                        </td>
                      );
                    })}
                    <td
                      title={`실제 근무 ${m.work}일${m.leave > 0 ? ` (연차 ${m.leave}일 제외)` : ''}`}
                      className="border border-slate-300 px-1.5 lg:px-0.5 py-2 lg:py-1.5 text-center font-bold text-indigo-700 bg-slate-50 lg:text-[10.5px]"
                    >
                      {m.work}
                    </td>
                    <td className="border border-slate-300 px-1.5 lg:px-0.5 py-2 lg:py-1.5 text-center font-semibold text-slate-600 bg-slate-50 lg:text-[10.5px]">
                      {m.off}
                    </td>
                    <td
                      title={`연차 ${m.leave}일`}
                      className={`border border-slate-300 px-1.5 lg:px-0.5 py-2 lg:py-1.5 text-center font-bold lg:text-[10.5px] ${
                        m.leave > 0 ? 'bg-[#1a4388]/10 text-[#1a4388]' : 'bg-slate-50 text-slate-400'
                      }`}
                    >
                      {m.leave}
                    </td>
                    <td className="border border-slate-300 px-1.5 lg:px-0.5 py-2 lg:py-1.5 text-center font-bold text-slate-800 bg-slate-50 lg:text-[10.5px]">
                      {m.night}
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-slate-100 font-bold text-slate-700 sticky bottom-0 z-10">
                <td
                  colSpan={2}
                  title="주간·호실 등 야간 제외 근무 인원 (야간 인원) · 연차 제외"
                  className="sticky left-0 z-20 bg-slate-200 border border-slate-300 px-1 py-2 lg:py-1.5 text-center text-[10.5px] lg:text-[10px] leading-tight sticky-col-shadow"
                >
                  근무 인원(야간)
                </td>
                {dailyTotals.map((t, idx) => {
                  const dayNum = weekdays[idx]?.day;
                  const isToday = highlightDay === dayNum;
                  return (
                    <td
                      key={`matrix-tot-${idx}`}
                      title={`야간 제외 출근 ${t.working - t.night}명 / 야간 ${t.night}명 (총 출근 ${t.working}명, 주·남색 개인휴가 제외)`}
                      className={`border border-slate-300 px-1 lg:px-0.5 py-1.5 text-center text-[11px] lg:text-[10px] ${
                        isToday ? 'bg-indigo-50 ring-2 ring-inset ring-indigo-600' : 'bg-slate-100'
                      }`}
                    >
                      <div className="text-slate-900">{t.working - t.night}</div>
                      <div className="text-[10px] text-indigo-700">({t.night})</div>
                    </td>
                  );
                })}
                <td
                  colSpan={4}
                  className="border border-slate-300 bg-slate-200 px-1 py-1.5 text-center text-[10px] text-slate-600"
                >
                  개인별 집계
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
