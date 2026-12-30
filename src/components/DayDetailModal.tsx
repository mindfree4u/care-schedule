import React from 'react';
import { CalendarDays, X } from 'lucide-react';
import {
  formatStaffNameWithRedCount,
  formatUnitDescription,
  formatYearMonthLabel,
  getMonthWeekdays,
  parseShift,
} from '../utils/scheduleHelpers.ts';
import type { MonthlySchedule, StaffScheduleRow } from '../types/schedule.ts';
import { getShiftVisualStyle } from '../utils/shiftStyles.ts';

interface DayDetailModalProps {
  schedule: MonthlySchedule;
  staff: StaffScheduleRow;
  day: number;
  onClose: () => void;
  onGoToDaily: (day: number) => void;
}

export const DayDetailModal: React.FC<DayDetailModalProps> = ({
  schedule,
  staff,
  day,
  onClose,
  onGoToDaily,
}) => {
  const weekdays = getMonthWeekdays(schedule.yearMonth);
  const info = weekdays[day - 1] || { day, dow: 0, label: '일' };
  const parsed = parseShift(staff.shifts[day - 1]);
  const style = getShiftVisualStyle(parsed, staff.group);

  const sameShiftPeers = schedule.staff.filter((peer) => {
    if (peer.id === staff.id) return false;
    const peerParsed = parseShift(peer.shifts[day - 1]);
    return parsed.isOff ? peerParsed.isOff : peerParsed.label === parsed.label;
  });

  const peerTitleLabel = parsed.isOff
    ? '휴무'
    : /^\d+(-\d+)*$/.test(parsed.label)
      ? `${parsed.label} (${formatUnitDescription(parsed.label)})`
      : parsed.label;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-2xl p-5 shadow-xl border border-slate-200 max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-900 tabular-nums">
              {formatYearMonthLabel(schedule.yearMonth)} {day}일 ({info.label})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {staff.id}번 {formatStaffNameWithRedCount(staff, weekdays.length)} · {staff.group}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="상세 닫기"
            className="min-h-[44px] min-w-[44px] rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="py-4 overflow-y-auto space-y-4 text-sm text-slate-700">
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs text-slate-500 font-medium">배정 근무</p>
              <p className="text-sm font-bold text-slate-900 mt-0.5">{style.desc}</p>
            </div>
            <span className={`px-3.5 py-1.5 rounded-xl text-sm whitespace-nowrap shrink-0 ${style.badgeClass}`}>
              {parsed.isOff ? '휴무' : parsed.label}
            </span>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-600 mb-2 tabular-nums">
              같은 날 &lsquo;{peerTitleLabel}&rsquo; 인원 ({sameShiftPeers.length}명)
            </p>
            {sameShiftPeers.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {sameShiftPeers.map((peer) => (
                  <span
                    key={peer.id}
                    className="inline-block px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-xs font-semibold"
                  >
                    {formatStaffNameWithRedCount(peer, weekdays.length)}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400">동일 일정 인원이 없습니다.</p>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onGoToDaily(day);
            }}
            className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-bold hover:bg-indigo-100 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <CalendarDays className="w-4 h-4" />
            <span>이 날짜 전체 인원 보기</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
