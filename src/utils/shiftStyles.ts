import { formatUnitDescription } from './scheduleHelpers.ts';
import type { ParsedShift, StaffGroup } from '../types/schedule.ts';

export interface GroupTheme {
  bgCell: string;
  bgHeader: string;
  badge: string;
  dot: string;
}

export function getGroupTheme(group: StaffGroup): GroupTheme {
  switch (group) {
    case '1조':
      return {
        bgCell: 'bg-[#f4e842]/45',
        bgHeader: 'bg-[#f4e842]',
        badge: 'bg-yellow-200 text-yellow-950 border border-yellow-300',
        dot: 'bg-yellow-400',
      };
    case '2조':
      return {
        bgCell: 'bg-[#b8c0d8]/45',
        bgHeader: 'bg-[#b8c0d8]',
        badge: 'bg-indigo-100 text-indigo-950 border border-indigo-300',
        dot: 'bg-indigo-400',
      };
    case '3조':
      return {
        bgCell: 'bg-emerald-200/45',
        bgHeader: 'bg-emerald-200',
        badge: 'bg-emerald-100 text-emerald-950 border border-emerald-300',
        dot: 'bg-emerald-500',
      };
    case '4조':
      return {
        bgCell: 'bg-sky-200/50',
        bgHeader: 'bg-sky-200',
        badge: 'bg-sky-100 text-sky-950 border border-sky-300',
        dot: 'bg-sky-500',
      };
    case '5조':
      return {
        bgCell: 'bg-orange-200/45',
        bgHeader: 'bg-orange-200',
        badge: 'bg-orange-100 text-orange-950 border border-orange-300',
        dot: 'bg-orange-400',
      };
    case '야간조':
      return {
        bgCell: 'bg-purple-200/45',
        bgHeader: 'bg-purple-200',
        badge: 'bg-purple-100 text-purple-950 border border-purple-300',
        dot: 'bg-purple-400',
      };
    case '팀장':
      return {
        bgCell: 'bg-amber-200/50',
        bgHeader: 'bg-amber-200',
        badge: 'bg-amber-100 text-amber-950 border border-amber-300',
        dot: 'bg-amber-500',
      };
    case '부팀장':
      return {
        bgCell: 'bg-teal-200/45',
        bgHeader: 'bg-teal-200',
        badge: 'bg-teal-100 text-teal-950 border border-teal-300',
        dot: 'bg-teal-500',
      };
    case '주간조':
      return {
        bgCell: 'bg-cyan-200/45',
        bgHeader: 'bg-cyan-200',
        badge: 'bg-cyan-100 text-cyan-950 border border-cyan-300',
        dot: 'bg-cyan-500',
      };
    case '기타':
    default:
      return {
        bgCell: 'bg-slate-200/60',
        bgHeader: 'bg-slate-200',
        badge: 'bg-slate-200 text-slate-800 border border-slate-300',
        dot: 'bg-slate-500',
      };
  }
}

export interface ShiftVisualStyle {
  cellClass: string;
  badgeClass: string;
  desc: string;
}

export function getShiftVisualStyle(parsed: ParsedShift, group: StaffGroup): ShiftVisualStyle {
  if (parsed.isOff) {
    if (parsed.label === '지정휴무') {
      return {
        cellClass: 'bg-[#d9f2b4] text-emerald-950',
        badgeClass: 'bg-[#d9f2b4] text-emerald-950 border border-lime-400 font-semibold',
        desc: '지정휴무 (휴무일 지정)',
      };
    }
    return {
      cellClass: 'bg-slate-50/70 text-slate-400',
      badgeClass: 'bg-slate-100 text-slate-400 border border-slate-200',
      desc: '휴무일',
    };
  }

  const baseUnitDesc = formatUnitDescription(parsed.label);

  if (parsed.highlight === 'red') {
    const redDesc =
      parsed.label === '야'
        ? '야간 근무 (조기출근)'
        : parsed.label === '주'
          ? '주간 근무 (조기출근)'
          : `${baseUnitDesc} (조기출근)`;
    return {
      cellClass: 'bg-[#b92b27] text-white font-bold',
      badgeClass: 'bg-[#b92b27] text-white font-bold',
      desc: redDesc,
    };
  }

  if (parsed.highlight === 'blue') {
    return {
      cellClass: 'bg-[#1a4388] text-white font-bold',
      badgeClass: 'bg-[#1a4388] text-white font-bold',
      desc:
        parsed.label === '주'
          ? '개인휴가 (주·남색)'
          : parsed.label === '연차'
            ? '연차 휴가'
            : `${baseUnitDesc} (연차)`,
    };
  }

  if (parsed.highlight === 'slash') {
    return {
      cellClass: 'cell-slash border border-red-400',
      badgeClass: 'cell-slash border border-red-400',
      desc: `${parsed.label} (교육)`,
    };
  }

  if (parsed.label === '야') {
    const groupTheme = getGroupTheme(group);
    return {
      cellClass: `${groupTheme.bgCell} text-slate-900 font-bold`,
      badgeClass: 'bg-white text-slate-900 font-bold border border-slate-300',
      desc: '야간 근무',
    };
  }

  if (parsed.label === '주') {
    return {
      cellClass: 'bg-sky-100 text-sky-900 font-bold border border-sky-200',
      badgeClass: 'bg-sky-100 text-sky-900 font-bold border border-sky-300',
      desc: '주간 근무',
    };
  }

  if (parsed.label === '교육') {
    return {
      cellClass: 'bg-emerald-100 text-emerald-900 font-bold border border-emerald-300',
      badgeClass: 'bg-emerald-100 text-emerald-900 font-bold border border-emerald-300',
      desc: '교육 일정',
    };
  }

  if (parsed.label === '연차') {
    return {
      cellClass: 'bg-blue-100 text-blue-900 font-bold border border-blue-200',
      badgeClass: 'bg-blue-100 text-blue-900 font-bold border border-blue-300',
      desc: '연차 휴가',
    };
  }

  const groupTheme = getGroupTheme(group);
  return {
    cellClass: `${groupTheme.bgCell} text-slate-900 font-bold`,
    badgeClass: 'bg-white text-slate-900 font-bold border border-slate-300',
    desc: baseUnitDesc,
  };
}
