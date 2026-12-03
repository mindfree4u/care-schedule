import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Eraser,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Paintbrush,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  buildShiftRaw,
  formatYearMonthLabel,
  getDaysInYearMonth,
  getMonthWeekdays,
  normalizeShiftsLength,
  parseShift,
  SHIFT_PRESETS,
  STAFF_GROUPS,
} from '../data/seedDecember2026.ts';
import type {
  AdminAuthStatus,
  MonthlySchedule,
  MonthStatus,
  MonthSummary,
  ShiftHighlight,
  StaffGroup,
  StaffScheduleRow,
} from '../types/schedule.ts';
import { getGroupTheme, getShiftVisualStyle } from '../utils/shiftStyles.ts';

interface AdminScheduleViewProps {
  isStaticHost: boolean;
  authStatus: AdminAuthStatus;
  adminToken: string | null;
  months: MonthSummary[];
  currentSchedule: MonthlySchedule;
  onAuthSuccess: (token: string) => Promise<void>;
  onEnterLocalAdmin: () => void;
  onLocalSaveSchedule: (schedule: MonthlySchedule) => MonthlySchedule;
  onLocalCreateMonth: (params: {
    yearMonth: string;
    mode: 'auto' | 'copy' | 'blank' | 'import';
    sourceYearMonth?: string;
    status: MonthStatus;
    title?: string;
    staff?: StaffScheduleRow[];
    overwrite?: boolean;
  }) => { ok: boolean; error?: string; schedule?: MonthlySchedule };
  onLocalDeleteMonth: (ym: string) => { ok: boolean; error?: string };
  onLogout: () => void;
  onSelectMonth: (yearMonth: string) => Promise<void>;
  onRefreshMonths: (targetYm?: string) => Promise<void>;
  onShowToast: (msg: string) => void;
}

interface ConflictWarning {
  staffId: number;
  staffName: string;
  day: number;
  reason: string;
}

export const AdminScheduleView: React.FC<AdminScheduleViewProps> = ({
  isStaticHost,
  authStatus,
  adminToken,
  months,
  currentSchedule,
  onAuthSuccess,
  onEnterLocalAdmin,
  onLocalSaveSchedule,
  onLocalCreateMonth,
  onLocalDeleteMonth,
  onLogout,
  onSelectMonth,
  onRefreshMonths,
  onShowToast,
}) => {
  // Auth form states
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Draft editing state (working copy of currentSchedule)
  const [draft, setDraft] = useState<MonthlySchedule>(currentSchedule);
  const [undoStack, setUndoStack] = useState<StaffScheduleRow[][]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Brush / Inspector tool state
  const [editMode, setEditMode] = useState<'brush' | 'inspect'>('brush');
  const [brushCode, setBrushCode] = useState<string>('야');
  const [customBrushCode, setCustomBrushCode] = useState<string>('');
  const [brushHighlight, setBrushHighlight] = useState<ShiftHighlight>(null);
  const [groupFilter, setGroupFilter] = useState<'ALL' | StaffGroup>('ALL');
  const isPaintingRef = useRef(false);

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showRosterModal, setShowRosterModal] = useState(false);
  const [showPatternModal, setShowPatternModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showPasscodeModal, setShowPasscodeModal] = useState(false);
  const [inspectCell, setInspectCell] = useState<{ staffId: number; day: number } | null>(null);

  // Create month form state
  const [newYear, setNewYear] = useState(() => {
    const [y, m] = currentSchedule.yearMonth.split('-').map(Number);
    return m === 12 ? y + 1 : y;
  });
  const [newMonth, setNewMonth] = useState(() => {
    const [, m] = currentSchedule.yearMonth.split('-').map(Number);
    return m === 12 ? 1 : m + 1;
  });
  const [createMode, setCreateMode] = useState<'auto' | 'copy' | 'blank'>('auto');
  const [copySourceYm, setCopySourceYm] = useState(currentSchedule.yearMonth);
  const [createStatus, setCreateStatus] = useState<MonthStatus>('draft');
  const [creatingMonth, setCreatingMonth] = useState(false);

  // Pattern fill state
  const [patternStaffId, setPatternStaffId] = useState<number>(currentSchedule.staff[0]?.id ?? 1);
  const [patternText, setPatternText] = useState('8-9, 야, 휴무, 휴무');
  const [patternStartDay, setPatternStartDay] = useState(1);
  const [patternEndDay, setPatternEndDay] = useState(getDaysInYearMonth(currentSchedule.yearMonth));

  // Staff roster add form
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffGroup, setNewStaffGroup] = useState<StaffGroup>('노랑조');

  // Change passcode form
  const [currPass, setCurrPass] = useState('');
  const [nextPass, setNextPass] = useState('');
  const [passMsg, setPassMsg] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(currentSchedule);
    setUndoStack([]);
    setDirty(false);
    setPatternStaffId(currentSchedule.staff[0]?.id ?? 1);
    setPatternStartDay(1);
    setPatternEndDay(getDaysInYearMonth(currentSchedule.yearMonth));
    setCopySourceYm(currentSchedule.yearMonth);
  }, [currentSchedule]);

  useEffect(() => {
    const handleMouseUp = () => {
      isPaintingRef.current = false;
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  const daysInMonth = getDaysInYearMonth(draft.yearMonth);
  const weekdays = useMemo(() => getMonthWeekdays(draft.yearMonth), [draft.yearMonth]);

  const filteredStaff = useMemo(() => {
    if (groupFilter === 'ALL') return draft.staff;
    return draft.staff.filter((s) => s.group === groupFilter);
  }, [draft.staff, groupFilter]);

  // Daily headcount summary and conflict checks
  const { dailyTotals, staffMetrics, warnings } = useMemo(() => {
    const totals = weekdays.map(() => ({ working: 0, day: 0, night: 0, unit: 0 }));
    const metrics = new Map<number, { work: number; off: number; night: number }>();
    const foundWarnings: ConflictWarning[] = [];

    draft.staff.forEach((s) => {
      let work = 0;
      let off = 0;
      let night = 0;
      let consecutiveWork = 0;

      for (let i = 0; i < daysInMonth; i++) {
        const parsed = parseShift(s.shifts[i]);
        const prev = i > 0 ? parseShift(s.shifts[i - 1]) : null;

        if (parsed.isOff) {
          off++;
          consecutiveWork = 0;
        } else {
          work++;
          consecutiveWork++;
          totals[i].working++;
          if (parsed.label === '야') {
            night++;
            totals[i].night++;
          } else if (parsed.label === '주') {
            totals[i].day++;
          } else {
            totals[i].unit++;
          }

          if (prev && prev.label === '야' && parsed.label !== '야') {
            foundWarnings.push({
              staffId: s.id,
              staffName: s.name,
              day: i + 1,
              reason: `${i}일 야간 후 ${i + 1}일(${parsed.label}) 연속 배정`,
            });
          }
          if (consecutiveWork === 6) {
            foundWarnings.push({
              staffId: s.id,
              staffName: s.name,
              day: i + 1,
              reason: `${i + 1}일 기준 6일 연속 근무`,
            });
          }
        }
      }
      metrics.set(s.id, { work, off, night });
    });

    return { dailyTotals: totals, staffMetrics: metrics, warnings: foundWarnings };
  }, [draft.staff, daysInMonth, weekdays]);

  // Auth handlers
  const handleClaimOrLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const trimmed = passcode.trim();
    if (trimmed.length < 4) {
      setAuthError('비밀번호는 4자 이상 입력해주세요.');
      return;
    }
    if (authStatus.needsSetup && trimmed !== confirmPasscode.trim()) {
      setAuthError('비밀번호 확인이 일치하지 않습니다.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const endpoint = authStatus.needsSetup ? '/api/admin/claim' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: trimmed }),
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        setAuthError(data.error || '인증에 실패했습니다.');
        return;
      }
      setPasscode('');
      setConfirmPasscode('');
      await onAuthSuccess(data.token);
      onShowToast(authStatus.needsSetup ? '관리자 비밀번호가 설정되었습니다.' : '관리자 모드로 로그인했습니다.');
    } catch {
      setAuthError('서버와 통신할 수 없습니다.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleDownloadProjectZip = async () => {
    try {
      const res = await fetch('/download/caregiver-schedule.zip');
      if (!res.ok) {
        onShowToast('ZIP 파일을 불러올 수 없습니다. AI Studio 상단의 다운로드 아이콘을 이용해 주세요.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'caregiver-schedule.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onShowToast('caregiver-schedule.zip 다운로드를 시작했습니다.');
    } catch {
      onShowToast('다운로드 중 오류가 발생했습니다.');
    }
  };

  if (!authStatus.authenticated || !adminToken) {
    if (isStaticHost) {
      return (
        <div className="max-w-md mx-auto my-6 bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">정적 웹 로컬 편성 모드</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                GitHub Pages 등 정적 호스팅 환경에서는 편성 내용이 현재 브라우저에 저장됩니다.
              </p>
            </div>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-3">
            작성한 월별 근무표는 기기 브라우저에 자동 저장되며, 상단의 <strong>JSON 백업 / 불러오기</strong> 또는 <strong>CSV 다운로드</strong>로 다른 기기와 공유할 수 있습니다.
          </p>
          <button
            type="button"
            onClick={onEnterLocalAdmin}
            className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold transition-colors"
          >
            로컬 관리자 편성 열기
          </button>
        </div>
      );
    }

    return (
      <div className="max-w-md mx-auto my-6 bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {authStatus.needsSetup ? '최초 관리자 비밀번호 설정' : '관리자 편성 모드 로그인'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {authStatus.needsSetup
                ? '월별 근무표 생성과 편집을 보호할 비밀번호를 설정하세요.'
                : '월별 근무표 편성, 인원 관리, 게시 전환을 위해 인증하세요.'}
            </p>
          </div>
        </div>

        <form onSubmit={handleClaimOrLogin} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {authStatus.needsSetup ? '새 관리자 비밀번호 (4자 이상)' : '관리자 비밀번호'}
            </label>
            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="비밀번호 입력"
              autoComplete="current-password"
              className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
            />
          </div>

          {authStatus.needsSetup && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">비밀번호 확인</label>
              <input
                type="password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                placeholder="비밀번호 다시 입력"
                autoComplete="new-password"
                className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
              />
            </div>
          )}

          {authError && (
            <p className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              {authError}
            </p>
          )}

          <button
            type="submit"
            disabled={authSubmitting}
            className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-bold transition-colors"
          >
            {authSubmitting
              ? '처리 중...'
              : authStatus.needsSetup
                ? '비밀번호 설정 및 시작'
                : '관리자 로그인'}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">GitHub 업로드용 전체 소스</span>
          <button
            type="button"
            onClick={handleDownloadProjectZip}
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>소스 ZIP 받기</span>
          </button>
        </div>
      </div>
    );
  }

  // Push undo snapshot before mutating draft.staff
  const pushUndoAndMutate = (updater: (prev: StaffScheduleRow[]) => StaffScheduleRow[]) => {
    setUndoStack((stack) => [...stack.slice(-19), draft.staff.map((s) => ({ ...s, shifts: [...s.shifts] }))]);
    setDraft((prev) => ({
      ...prev,
      staff: updater(prev.staff),
    }));
    setDirty(true);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prevStaff = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setDraft((prev) => ({ ...prev, staff: prevStaff }));
    setDirty(true);
    onShowToast('직전 변경사항을 되돌렸습니다.');
  };

  const activeBrushRaw = buildShiftRaw(
    brushCode === '__CUSTOM__' ? customBrushCode : brushCode,
    brushHighlight
  );

  const applyCellShift = (staffId: number, day: number, rawValue: string) => {
    const targetStaff = draft.staff.find((s) => s.id === staffId);
    if (!targetStaff || targetStaff.shifts[day - 1] === rawValue) return;
    pushUndoAndMutate((rows) =>
      rows.map((r) => {
        if (r.id !== staffId) return r;
        const nextShifts = [...r.shifts];
        nextShifts[day - 1] = rawValue;
        return { ...r, shifts: nextShifts };
      })
    );
  };

  const handleSaveSchedule = async (overrideStatus?: MonthStatus) => {
    if (isStaticHost) {
      const saved = onLocalSaveSchedule({
        ...draft,
        status: overrideStatus ?? draft.status,
      });
      setDraft(saved);
      setDirty(false);
      setUndoStack([]);
      onShowToast(`${formatYearMonthLabel(saved.yearMonth)} 근무표가 브라우저에 저장되었습니다.`);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: draft.title,
        status: overrideStatus ?? draft.status,
        notes: draft.notes || '',
        staff: draft.staff,
      };
      const res = await fetch(`/api/months/${encodeURIComponent(draft.yearMonth)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast(data.error || '저장에 실패했습니다.');
        return;
      }
      setDraft(data.schedule);
      setDirty(false);
      setUndoStack([]);
      await onRefreshMonths(draft.yearMonth);
      onShowToast(`${formatYearMonthLabel(draft.yearMonth)} 근무표가 저장되었습니다.`);
    } catch {
      onShowToast('네트워크 오류로 저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async () => {
    const nextStatus: MonthStatus = draft.status === 'published' ? 'draft' : 'published';
    if (dirty || isStaticHost) {
      await handleSaveSchedule(nextStatus);
      return;
    }
    try {
      const res = await fetch(`/api/months/${encodeURIComponent(draft.yearMonth)}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast(data.error || '상태 변경 실패');
        return;
      }
      setDraft(data.schedule);
      await onRefreshMonths(draft.yearMonth);
      onShowToast(nextStatus === 'published' ? '직원들에게 게시되었습니다.' : '작성 중(비공개)으로 전환되었습니다.');
    } catch {
      onShowToast('상태를 변경하지 못했습니다.');
    }
  };

  const handleCreateMonth = async (e: React.FormEvent) => {
    e.preventDefault();
    const ym = `${newYear}-${String(newMonth).padStart(2, '0')}`;
    if (isStaticHost) {
      const result = onLocalCreateMonth({
        yearMonth: ym,
        mode: createMode,
        sourceYearMonth: copySourceYm,
        status: createStatus,
      });
      if (!result.ok) {
        onShowToast(result.error || '새 월 생성 실패');
        return;
      }
      setShowCreateModal(false);
      onShowToast(`${formatYearMonthLabel(ym)} 근무표가 생성되었습니다.`);
      return;
    }
    setCreatingMonth(true);
    try {
      const res = await fetch('/api/months', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          yearMonth: ym,
          mode: createMode,
          sourceYearMonth: copySourceYm,
          status: createStatus,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast(data.error || '새 월 생성 실패');
        return;
      }
      setShowCreateModal(false);
      await onRefreshMonths(ym);
      await onSelectMonth(ym);
      onShowToast(`${formatYearMonthLabel(ym)} 근무표가 생성되었습니다.`);
    } catch {
      onShowToast('새 월을 생성하지 못했습니다.');
    } finally {
      setCreatingMonth(false);
    }
  };

  const handleDeleteMonth = async () => {
    if (isStaticHost) {
      const result = onLocalDeleteMonth(draft.yearMonth);
      if (!result.ok) {
        onShowToast(result.error || '삭제하지 못했습니다.');
        return;
      }
      setShowDeleteConfirm(false);
      onShowToast(`${formatYearMonthLabel(draft.yearMonth)} 근무표가 삭제되었습니다.`);
      return;
    }
    try {
      const res = await fetch(`/api/months/${encodeURIComponent(draft.yearMonth)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast(data.error || '삭제하지 못했습니다.');
        return;
      }
      setShowDeleteConfirm(false);
      const fallbackYm = months.find((m) => m.yearMonth !== draft.yearMonth)?.yearMonth;
      await onRefreshMonths(fallbackYm);
      if (fallbackYm) await onSelectMonth(fallbackYm);
      onShowToast(`${formatYearMonthLabel(draft.yearMonth)} 근무표가 삭제되었습니다.`);
    } catch {
      onShowToast('삭제 요청 중 오류가 발생했습니다.');
    }
  };

  const handleApplyPatternFill = (e: React.FormEvent) => {
    e.preventDefault();
    const tokens = patternText
      .split(',')
      .map((t) => t.trim())
      .filter((_, idx, arr) => arr.length > 0 && idx >= 0);

    if (tokens.length === 0) {
      onShowToast('반복할 근무 패턴을 입력해주세요.');
      return;
    }

    const sDay = Math.max(1, Math.min(daysInMonth, patternStartDay));
    const eDay = Math.max(sDay, Math.min(daysInMonth, patternEndDay));

    pushUndoAndMutate((rows) =>
      rows.map((r) => {
        if (r.id !== patternStaffId) return r;
        const nextShifts = [...r.shifts];
        for (let d = sDay; d <= eDay; d++) {
          const token = tokens[(d - sDay) % tokens.length];
          nextShifts[d - 1] = token === '휴무' || token === '-' ? '' : token;
        }
        return { ...r, shifts: nextShifts };
      })
    );

    setShowPatternModal(false);
    onShowToast('패턴이 적용되었습니다. 저장을 눌러 확정하세요.');
  };

  const handleClearRow = (staffId: number, staffName: string) => {
    pushUndoAndMutate((rows) =>
      rows.map((r) => (r.id === staffId ? { ...r, shifts: new Array<string>(daysInMonth).fill('') } : r))
    );
    onShowToast(`${staffName} 행을 모두 휴무로 비웠습니다.`);
  };

  const handleAddStaff = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newStaffName.trim();
    if (!trimmed) return;
    const maxId = draft.staff.reduce((max, s) => Math.max(max, s.id), 0);
    const nextId = maxId + 1;
    pushUndoAndMutate((rows) => [
      ...rows,
      {
        id: nextId,
        name: trimmed,
        group: newStaffGroup,
        shifts: new Array<string>(daysInMonth).fill(''),
      },
    ]);
    setNewStaffName('');
    onShowToast(`${trimmed}님이 명단에 추가되었습니다.`);
  };

  const handleUpdateStaffMeta = (staffId: number, name: string, group: StaffGroup) => {
    pushUndoAndMutate((rows) =>
      rows.map((r) => (r.id === staffId ? { ...r, name, group } : r))
    );
  };

  const handleRemoveStaff = (staffId: number) => {
    if (draft.staff.length <= 1) {
      onShowToast('최소 1명 이상의 근무자가 필요합니다.');
      return;
    }
    pushUndoAndMutate((rows) => rows.filter((r) => r.id !== staffId));
  };

  const handleExportCsv = () => {
    const header = ['연번', '성명', '조', ...weekdays.map((w) => `${w.day}일(${w.label})`)];
    const lines = [header.join(',')];
    draft.staff.forEach((s) => {
      const cells = [
        String(s.id),
        `"${s.name.replace(/"/g, '""')}"`,
        `"${s.group}"`,
        ...weekdays.map((w) => {
          const val = s.shifts[w.day - 1] || '';
          return `"${val.replace(/"/g, '""')}"`;
        }),
      ];
      lines.push(cells.join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `근무표_${draft.yearMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onShowToast(`${draft.yearMonth} CSV 파일을 다운로드했습니다.`);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `근무표_${draft.yearMonth}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onShowToast(`${draft.yearMonth} JSON 백업을 다운로드했습니다.`);
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<MonthlySchedule>;
      if (!parsed.yearMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(parsed.yearMonth) || !Array.isArray(parsed.staff)) {
        onShowToast('올바른 근무표 JSON 파일이 아닙니다.');
        return;
      }
      if (isStaticHost) {
        const result = onLocalCreateMonth({
          yearMonth: parsed.yearMonth,
          title: parsed.title,
          status: parsed.status || 'draft',
          mode: 'import',
          overwrite: true,
          staff: parsed.staff,
        });
        if (!result.ok) {
          onShowToast(result.error || '가져오기에 실패했습니다.');
          return;
        }
        onShowToast(`${formatYearMonthLabel(parsed.yearMonth)} 근무표를 가져왔습니다.`);
        return;
      }
      const res = await fetch('/api/months', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          yearMonth: parsed.yearMonth,
          title: parsed.title,
          status: parsed.status || 'draft',
          mode: 'import',
          overwrite: true,
          staff: parsed.staff,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast(data.error || '가져오기에 실패했습니다.');
        return;
      }
      await onRefreshMonths(parsed.yearMonth);
      await onSelectMonth(parsed.yearMonth);
      onShowToast(`${formatYearMonthLabel(parsed.yearMonth)} 근무표를 가져왔습니다.`);
    } catch {
      onShowToast('JSON 파일을 읽는 중 오류가 발생했습니다.');
    }
  };

  const handleChangePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMsg('');
    if (nextPass.trim().length < 4) {
      setPassMsg('새 비밀번호는 4자 이상이어야 합니다.');
      return;
    }
    try {
      const res = await fetch('/api/admin/change-passcode', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ currentPasscode: currPass, newPasscode: nextPass }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPassMsg(data.error || '변경 실패');
        return;
      }
      setCurrPass('');
      setNextPass('');
      setShowPasscodeModal(false);
      onShowToast('관리자 비밀번호가 변경되었습니다.');
    } catch {
      setPassMsg('네트워크 오류가 발생했습니다.');
    }
  };

  const inspectedStaff = inspectCell ? draft.staff.find((s) => s.id === inspectCell.staffId) : null;

  return (
    <div className="space-y-4">
      {/* Admin Header & Month Actions */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-slate-900">
                  {formatYearMonthLabel(draft.yearMonth)} 관리자 편성표
                </h2>
                <span
                  className={`text-xs font-bold px-2 py-0.5 rounded-md ${
                    draft.status === 'published'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  {draft.status === 'published' ? '게시됨 (전체 공개)' : '작성 중 (관리자 전용)'}
                </span>
                {dirty && (
                  <span className="text-xs font-bold text-rose-600">· 저장되지 않은 변경사항 있음</span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                인원 {draft.staff.length}명 · {daysInMonth}일 · 주의 알림 {warnings.length}건
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>새 월 편성</span>
            </button>
            <button
              type="button"
              onClick={handleTogglePublish}
              className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                draft.status === 'published'
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              }`}
            >
              {draft.status === 'published' ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{draft.status === 'published' ? '비공개 전환' : '근무표 게시'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSaveSchedule()}
              disabled={saving || !dirty}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? '저장 중...' : '변경사항 저장'}</span>
            </button>
          </div>
        </div>

        {/* Secondary admin actions row */}
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowRosterModal(true)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5" />
              <span>근무자·조 관리</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPatternModal(true)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>패턴 자동 채우기</span>
            </button>
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>실행 취소 ({undoStack.length})</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>JSON 백업</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>JSON 불러오기</span>
            </button>
            {!isStaticHost && (
              <button
                type="button"
                onClick={handleDownloadProjectZip}
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>소스 ZIP 받기</span>
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={handleImportJsonFile}
            />
          </div>

          <div className="flex items-center gap-1.5">
            {months.length > 1 && (
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>월 삭제</span>
              </button>
            )}
            {!authStatus.envManaged && (
              <button
                type="button"
                onClick={() => setShowPasscodeModal(true)}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>비밀번호</span>
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>로그아웃</span>
            </button>
          </div>
        </div>
      </div>

      {/* Shift Brush Palette & Edit Mode Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs">
              <button
                type="button"
                onClick={() => setEditMode('brush')}
                className={`px-3 py-1.5 rounded-md font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  editMode === 'brush' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Paintbrush className="w-3.5 h-3.5" />
                <span>빠른 찍기(드래그)</span>
              </button>
              <button
                type="button"
                onClick={() => setEditMode('inspect')}
                className={`px-3 py-1.5 rounded-md font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  editMode === 'inspect' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600'
                }`}
              >
                <span>셀 개별 편집</span>
              </button>
            </div>
            <span className="text-xs text-slate-500 hidden sm:inline">
              {editMode === 'brush'
                ? '아래 근무 코드를 선택한 뒤 표 셀을 클릭하거나 드래그하여 바로 배정하세요.'
                : '표의 셀을 클릭하면 상세 편집 창이 열립니다.'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setGroupFilter('ALL')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap ${
                groupFilter === 'ALL' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              전체
            </button>
            {STAFF_GROUPS.map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setGroupFilter(grp)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  groupFilter === grp ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {grp}
              </button>
            ))}
          </div>
        </div>

        {editMode === 'brush' && (
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              {SHIFT_PRESETS.map((preset) => {
                const active = brushCode === preset.code;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setBrushCode(preset.code)}
                    className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap ${
                      active
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}

              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={customBrushCode}
                  onFocus={() => setBrushCode('__CUSTOM__')}
                  onChange={(e) => {
                    setBrushCode('__CUSTOM__');
                    setCustomBrushCode(e.target.value);
                  }}
                  placeholder="직접 입력 (예: 6-7)"
                  className={`min-h-[36px] w-32 px-2.5 py-1 rounded-lg text-xs border focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                    brushCode === '__CUSTOM__' ? 'border-indigo-600 bg-indigo-50/40' : 'border-slate-200 bg-white'
                  }`}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-500 font-semibold mr-1">강조 색상:</span>
                {(
                  [
                    { key: null, label: '기본' },
                    { key: 'red', label: '붉은색 강조' },
                    { key: 'blue', label: '남색 강조' },
                    { key: 'slash', label: '빗금 강조' },
                  ] as Array<{ key: ShiftHighlight; label: string }>
                ).map((hl) => (
                  <button
                    key={String(hl.key)}
                    type="button"
                    disabled={brushCode === ''}
                    onClick={() => setBrushHighlight(hl.key)}
                    className={`px-2.5 py-1 rounded-md font-semibold border transition-colors whitespace-nowrap disabled:opacity-40 ${
                      brushHighlight === hl.key
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {hl.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-slate-500">적용 미리보기:</span>
                <span
                  className={`px-2.5 py-1 rounded-md text-xs ${
                    getShiftVisualStyle(parseShift(activeBrushRaw), '노랑조').badgeClass
                  }`}
                >
                  {activeBrushRaw || '휴무'}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Warnings Bar (non-blocking helpful balance hints) */}
      {warnings.length > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              근무 연속성 점검 알림 {warnings.length}건:{' '}
              {warnings
                .slice(0, 3)
                .map((w) => `${w.staffName}(${w.reason})`)
                .join(' · ')}
              {warnings.length > 3 ? ` 외 ${warnings.length - 3}건` : ''}
            </span>
          </div>
        </div>
      )}

      {/* Editable Monthly Matrix Table */}
      <div className="bg-white rounded-2xl border border-slate-300 overflow-hidden select-none">
        <div className="matrix-scroll overflow-auto max-h-[68vh] relative">
          <table className="border-collapse text-xs whitespace-nowrap w-full tabular-nums">
            <thead className="sticky top-0 z-20 bg-slate-100 sticky-row-shadow">
              <tr>
                <th
                  rowSpan={2}
                  className="sticky left-0 z-30 bg-slate-200 border border-slate-300 px-1.5 py-2 text-center font-bold text-slate-800 w-9 min-w-[36px]"
                >
                  연번
                </th>
                <th
                  rowSpan={2}
                  className="sticky left-[36px] z-30 bg-slate-200 border border-slate-300 px-2 py-2 text-center font-bold text-slate-800 min-w-[116px] sticky-col-shadow"
                >
                  성명 / 행 도구
                </th>
                {weekdays.map((w) => {
                  const color = w.dow === 0 ? 'text-red-600' : w.dow === 6 ? 'text-blue-600' : 'text-slate-800';
                  return (
                    <th
                      key={`ed-d-${w.day}`}
                      className={`border border-slate-300 px-1 py-1 text-center font-bold min-w-[46px] bg-slate-100 ${color}`}
                    >
                      {w.day}
                    </th>
                  );
                })}
                <th
                  rowSpan={2}
                  className="border border-slate-300 px-2 py-1 text-center font-bold text-indigo-700 bg-slate-200 min-w-[42px]"
                >
                  근무
                </th>
                <th
                  rowSpan={2}
                  className="border border-slate-300 px-2 py-1 text-center font-bold text-slate-700 bg-slate-200 min-w-[42px]"
                >
                  휴무
                </th>
                <th
                  rowSpan={2}
                  className="border border-slate-300 px-2 py-1 text-center font-bold text-slate-800 bg-slate-200 min-w-[42px]"
                >
                  야간
                </th>
              </tr>
              <tr>
                {weekdays.map((w) => {
                  const color = w.dow === 0 ? 'text-red-600' : w.dow === 6 ? 'text-blue-600' : 'text-slate-600';
                  return (
                    <th
                      key={`ed-w-${w.day}`}
                      className={`border border-slate-300 px-1 py-1 text-center font-semibold text-[11px] bg-slate-100 ${color}`}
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
                const m = staffMetrics.get(staff.id) || { work: 0, off: 0, night: 0 };
                const rowWarnDays = new Set(warnings.filter((w) => w.staffId === staff.id).map((w) => w.day));

                return (
                  <tr key={staff.id}>
                    <td className={`sticky left-0 z-10 ${groupTheme.bgHeader} border border-slate-300 px-1.5 py-2 text-center font-bold text-slate-800`}>
                      {staff.id}
                    </td>
                    <td className={`sticky left-[36px] z-10 ${groupTheme.bgHeader} border border-slate-300 px-2 py-1.5 text-left font-bold text-slate-900 sticky-col-shadow`}>
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate max-w-[72px]">{staff.name}</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            title="이 직원 패턴 채우기"
                            onClick={() => {
                              setPatternStaffId(staff.id);
                              setShowPatternModal(true);
                            }}
                            className="p-1 rounded hover:bg-black/10 text-slate-700"
                          >
                            <Repeat className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title="이 행 모두 휴무로 비우기"
                            onClick={() => handleClearRow(staff.id, staff.name)}
                            className="p-1 rounded hover:bg-black/10 text-slate-700"
                          >
                            <Eraser className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </td>

                    {weekdays.map((w) => {
                      const parsed = parseShift(staff.shifts[w.day - 1]);
                      const style = getShiftVisualStyle(parsed, staff.group);
                      const cellBg = parsed.isOff ? `${groupTheme.bgCell} text-slate-400` : style.cellClass;
                      const hasWarn = rowWarnDays.has(w.day);

                      return (
                        <td
                          key={`ed-${staff.id}-${w.day}`}
                          onMouseDown={() => {
                            if (editMode === 'brush') {
                              isPaintingRef.current = true;
                              applyCellShift(staff.id, w.day, activeBrushRaw);
                            } else {
                              setInspectCell({ staffId: staff.id, day: w.day });
                            }
                          }}
                          onMouseEnter={() => {
                            if (editMode === 'brush' && isPaintingRef.current) {
                              applyCellShift(staff.id, w.day, activeBrushRaw);
                            }
                          }}
                          className={`border border-slate-300 px-1 py-2 text-center cursor-pointer transition-opacity hover:opacity-80 ${cellBg} ${
                            hasWarn ? 'ring-2 ring-inset ring-amber-500' : ''
                          }`}
                        >
                          {parsed.isOff ? '' : parsed.label}
                        </td>
                      );
                    })}

                    <td className="border border-slate-300 px-2 py-2 text-center font-bold text-indigo-700 bg-slate-50">
                      {m.work}
                    </td>
                    <td className="border border-slate-300 px-2 py-2 text-center font-semibold text-slate-600 bg-slate-50">
                      {m.off}
                    </td>
                    <td className="border border-slate-300 px-2 py-2 text-center font-bold text-slate-800 bg-slate-50">
                      {m.night}
                    </td>
                  </tr>
                );
              })}

              {/* Daily coverage footer row */}
              <tr className="bg-slate-100 font-bold text-slate-700 sticky bottom-0 z-10">
                <td colSpan={2} className="sticky left-0 z-20 bg-slate-200 border border-slate-300 px-2 py-2 text-center sticky-col-shadow">
                  일별 출근(야간)
                </td>
                {dailyTotals.map((t, idx) => (
                  <td key={`tot-${idx}`} className="border border-slate-300 px-1 py-1.5 text-center text-[11px]">
                    <div className="text-slate-900">{t.working}</div>
                    <div className="text-[10px] text-indigo-700">({t.night})</div>
                  </td>
                ))}
                <td colSpan={3} className="border border-slate-300 bg-slate-200 text-center text-[11px] text-slate-600">
                  합계
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Create New Month Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCreateModal(false);
          }}
        >
          <form
            onSubmit={handleCreateMonth}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">새 월별 근무표 편성</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">연도</label>
                <input
                  type="number"
                  min={2024}
                  max={2035}
                  value={newYear}
                  onChange={(e) => setNewYear(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 rounded-xl text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">월</label>
                <select
                  value={newMonth}
                  onChange={(e) => setNewMonth(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 rounded-xl text-sm tabular-nums"
                >
                  {Array.from({ length: 12 }).map((_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {i + 1}월
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">초기 편성 방식</label>
              <div className="grid grid-cols-1 gap-2">
                {(
                  [
                    {
                      value: 'auto',
                      title: '자동 순환 편성 초안 생성 (추천)',
                      desc: '조별 근무 패턴과 야간 후 휴무를 고려해 자동으로 초안을 채웁니다.',
                    },
                    {
                      value: 'copy',
                      title: '기존 월 근무표 복사',
                      desc: '선택한 월의 배정을 그대로 복사한 뒤 필요한 날짜만 수정합니다.',
                    },
                    {
                      value: 'blank',
                      title: '빈 근무표로 시작 (모두 휴무)',
                      desc: '근무자 명단만 유지하고 모든 날짜를 휴무로 비운 채 시작합니다.',
                    },
                  ] as const
                ).map((opt) => (
                  <label
                    key={opt.value}
                    className={`p-3 rounded-xl border cursor-pointer transition-colors ${
                      createMode === opt.value
                        ? 'border-indigo-600 bg-indigo-50/50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="createMode"
                        checked={createMode === opt.value}
                        onChange={() => setCreateMode(opt.value)}
                      />
                      <span className="text-xs font-bold text-slate-900">{opt.title}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 pl-5">{opt.desc}</p>
                  </label>
                ))}
              </div>
            </div>

            {createMode === 'copy' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">복사할 기준 월</label>
                <select
                  value={copySourceYm}
                  onChange={(e) => setCopySourceYm(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
                >
                  {months.map((m) => (
                    <option key={m.yearMonth} value={m.yearMonth}>
                      {formatYearMonthLabel(m.yearMonth)} ({m.staffCount}명)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">생성 시 공개 상태</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCreateStatus('draft')}
                  className={`min-h-[40px] rounded-xl border text-xs font-bold ${
                    createStatus === 'draft'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  작성 중 (관리자만 보기)
                </button>
                <button
                  type="button"
                  onClick={() => setCreateStatus('published')}
                  className={`min-h-[40px] rounded-xl border text-xs font-bold ${
                    createStatus === 'published'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  즉시 게시 (직원 공개)
                </button>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={creatingMonth}
                className="min-h-[42px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
              >
                {creatingMonth ? '생성 중...' : '생성하기'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Pattern Auto-Fill Modal */}
      {showPatternModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPatternModal(false);
          }}
        >
          <form
            onSubmit={handleApplyPatternFill}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">근무자 패턴 자동 채우기</h3>
              <button
                type="button"
                onClick={() => setShowPatternModal(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">대상 근무자</label>
              <select
                value={patternStaffId}
                onChange={(e) => setPatternStaffId(Number(e.target.value))}
                className="w-full min-h-[42px] px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold"
              >
                {draft.staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id}. {s.name} [{s.group}]
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                반복 패턴 (쉼표로 구분 · 휴무는 &lsquo;휴무&rsquo; 입력)
              </label>
              <input
                type="text"
                value={patternText}
                onChange={(e) => setPatternText(e.target.value)}
                placeholder="예: 8-9, 8-9, 야, 휴무, 휴무"
                className="w-full min-h-[42px] px-3 py-2 border border-slate-200 rounded-xl text-sm"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[
                  '8-9, 8-9, 야, 휴무, 휴무',
                  '5-7, 5-7, 야, 휴무, 휴무',
                  '10-11, 10-11, 야, 휴무, 휴무',
                  '주, 주, 주, 주, 주, 휴무, 휴무',
                  '야, 휴무, 야, 휴무',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setPatternText(sample)}
                    className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">시작일</label>
                <input
                  type="number"
                  min={1}
                  max={daysInMonth}
                  value={patternStartDay}
                  onChange={(e) => setPatternStartDay(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 rounded-xl text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">종료일</label>
                <input
                  type="number"
                  min={1}
                  max={daysInMonth}
                  value={patternEndDay}
                  onChange={(e) => setPatternEndDay(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 rounded-xl text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPatternModal(false)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                취소
              </button>
              <button
                type="submit"
                className="min-h-[42px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
              >
                패턴 적용
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Staff Roster Management Modal */}
      {showRosterModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRosterModal(false);
          }}
        >
          <div className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 p-5 shadow-xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">근무자 및 조 관리</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  현재 월({formatYearMonthLabel(draft.yearMonth)})의 명단을 추가·수정·삭제합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRosterModal(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddStaff} className="py-3 border-b border-slate-100 flex flex-wrap gap-2">
              <input
                type="text"
                value={newStaffName}
                onChange={(e) => setNewStaffName(e.target.value)}
                placeholder="새 근무자 이름 (예: 홍길동(0))"
                className="flex-1 min-w-[160px] min-h-[40px] px-3 py-1.5 border border-slate-200 rounded-xl text-xs"
              />
              <select
                value={newStaffGroup}
                onChange={(e) => setNewStaffGroup(e.target.value as StaffGroup)}
                className="min-h-[40px] px-3 py-1.5 border border-slate-200 rounded-xl text-xs font-semibold"
              >
                {STAFF_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold whitespace-nowrap"
              >
                추가
              </button>
            </form>

            <div className="py-3 overflow-y-auto divide-y divide-slate-100 space-y-1">
              {draft.staff.map((s) => (
                <div key={s.id} className="pt-2 flex items-center gap-2">
                  <span className="w-7 text-center text-xs font-bold text-slate-500 tabular-nums shrink-0">
                    {s.id}
                  </span>
                  <input
                    type="text"
                    value={s.name}
                    onChange={(e) => handleUpdateStaffMeta(s.id, e.target.value, s.group)}
                    className="flex-1 min-h-[36px] px-2.5 py-1 border border-slate-200 rounded-lg text-xs font-semibold"
                  />
                  <select
                    value={s.group}
                    onChange={(e) => handleUpdateStaffMeta(s.id, s.name, e.target.value as StaffGroup)}
                    className="min-h-[36px] px-2 py-1 border border-slate-200 rounded-lg text-xs font-semibold"
                  >
                    {STAFF_GROUPS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleRemoveStaff(s.id)}
                    aria-label={`${s.name} 삭제`}
                    className="p-2 rounded-lg text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setShowRosterModal(false)}
                className="min-h-[42px] px-5 rounded-xl bg-slate-900 text-white text-xs font-bold"
              >
                완료 (저장 버튼으로 확정)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inspect Cell Modal */}
      {inspectCell && inspectedStaff && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectCell(null);
          }}
        >
          <div className="bg-white w-full max-w-sm rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {inspectedStaff.name} · {inspectCell.day}일 ({weekdays[inspectCell.day - 1]?.label})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  현재: {parseShift(inspectedStaff.shifts[inspectCell.day - 1]).label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectCell(null)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SHIFT_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    applyCellShift(inspectedStaff.id, inspectCell.day, p.code);
                    setInspectCell(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:border-indigo-500 hover:bg-indigo-50 text-xs font-bold text-slate-800"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
              {(
                [
                  { hl: 'red', label: '붉은색 강조' },
                  { hl: 'blue', label: '남색 강조' },
                  { hl: 'slash', label: '빗금 강조' },
                  { hl: null, label: '강조 해제' },
                ] as Array<{ hl: ShiftHighlight; label: string }>
              ).map((item) => {
                const curr = parseShift(inspectedStaff.shifts[inspectCell.day - 1]);
                return (
                  <button
                    key={String(item.hl)}
                    type="button"
                    disabled={curr.isOff}
                    onClick={() => {
                      applyCellShift(inspectedStaff.id, inspectCell.day, buildShiftRaw(curr.label, item.hl));
                      setInspectCell(null);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Delete Month Confirmation Modal */}
      {showDeleteConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowDeleteConfirm(false);
          }}
        >
          <div className="bg-white w-full max-w-sm rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              {formatYearMonthLabel(draft.yearMonth)} 근무표 삭제
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              이 월의 모든 편성 데이터가 삭제되며 되돌릴 수 없습니다. 계속하시겠습니까?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleDeleteMonth}
                className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
              >
                삭제 확인
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change Admin Passcode Modal */}
      {showPasscodeModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPasscodeModal(false);
          }}
        >
          <form
            onSubmit={handleChangePasscode}
            className="bg-white w-full max-w-sm rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">관리자 비밀번호 변경</h3>
              <button
                type="button"
                onClick={() => setShowPasscodeModal(false)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="password"
              value={currPass}
              onChange={(e) => setCurrPass(e.target.value)}
              placeholder="현재 비밀번호"
              className="w-full min-h-[40px] px-3 py-2 border border-slate-200 rounded-xl text-xs"
            />
            <input
              type="password"
              value={nextPass}
              onChange={(e) => setNextPass(e.target.value)}
              placeholder="새 비밀번호 (4자 이상)"
              className="w-full min-h-[40px] px-3 py-2 border border-slate-200 rounded-xl text-xs"
            />
            {passMsg && <p className="text-xs text-red-600 font-semibold">{passMsg}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowPasscodeModal(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                취소
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-xl bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>변경하기</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
