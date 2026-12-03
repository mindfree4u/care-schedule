import { formatUnitDescription } from '../data/seedDecember2026.ts';
import type { ParsedShift, StaffGroup } from '../types/schedule.ts';

export interface GroupTheme {
  bgCell: string;
  bgHeader: string;
  badge: string;
  dot: string;
}

export function getGroupTheme(group: StaffGroup): GroupTheme {
  switch (group) {
    case '노랑조':
      return {
        bgCell: 'bg-[#f4e842]/45',
        bgHeader: 'bg-[#f4e842]',
        badge: 'bg-yellow-200 text-yellow-950 border border-yellow-300',
        dot: 'bg-yellow-400',
      };
    case '연보라조':
      return {
        bgCell: 'bg-[#b8c0d8]/45',
        bgHeader: 'bg-[#b8c0d8]',
        badge: 'bg-indigo-100 text-indigo-950 border border-indigo-300',
        dot: 'bg-indigo-400',
      };
    case '회색조':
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
        ? '야간 근무 (붉은색 강조)'
        : parsed.label === '주'
          ? '주간 근무 (붉은색 강조)'
          : `${baseUnitDesc} (붉은색 강조)`;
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
      desc: '남색 강조 주간 근무',
    };
  }

  if (parsed.highlight === 'slash') {
    return {
      cellClass: 'cell-slash border border-red-400',
      badgeClass: 'cell-slash border border-red-400',
      desc: `${parsed.label} (빗금 강조)`,
    };
  }

  if (parsed.label === '야') {
    return {
      cellClass: 'bg-slate-800 text-amber-300 font-bold',
      badgeClass: 'bg-slate-800 text-amber-300 font-bold',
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

  const groupTheme = getGroupTheme(group);
  return {
    cellClass: `${groupTheme.bgCell} text-slate-900 font-bold`,
    badgeClass: 'bg-white text-slate-900 font-bold border border-slate-300',
    desc: baseUnitDesc,
  };
}
