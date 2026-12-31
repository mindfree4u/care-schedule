import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  BookmarkPlus,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  // Download,
  Eraser,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderOpen,
  Lock,
  LogIn,
  LogOut,
  Paintbrush,
  Pencil,
  Plus,
  // Repeat,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  annualLeaveEntriesToOffRecord,
  annualLeaveEntriesToRecord,
  BOOTSTRAP_ADMIN_EMAIL,
  deleteBaseTemplateFromFirestore,
  getAnnualLeavesFromFirestore,
  getBaseTemplateFromFirestore,
  getCustomShiftCodesFromFirestore,
  listBaseTemplatesFromFirestore,
  saveAnnualLeavesToFirestore,
  saveBaseTemplateToFirestore,
  saveCustomShiftCodesToFirestore,
  VALID_UID_RE,
  type AdminRequestDoc,
  type AdminUserDoc,
  type AnnualLeaveEntry,
  type BaseTemplateDoc,
} from '../services/firestoreSchedules.ts';
import {
  buildShiftRaw,
  countRedHighlightShifts,
  formatStaffNameWithRedCount,
  formatYearMonthLabel,
  getDaysInYearMonth,
  // getDefaultGroupByStaffId,
  getMonthWeekdays,
  getStaffBaseName,
  isPersonalLeaveShift,
  normalizeShiftsLength,
  parseShift,
  SHIFT_PRESETS,
  STAFF_GROUPS,
} from '../utils/scheduleHelpers.ts';
import {
  applyEarlyArrivalsForShortage,
  computeMonthlyTargetInfo,
  getDefaultHolidaysForMonth,
  getPreviousYearMonth,
  loadHolidaysForMonth,
  saveHolidaysForMonth,
} from '../utils/autoSchedule.ts';
import type {
  MonthlySchedule,
  MonthStatus,
  MonthSummary,
  ShiftHighlight,
  StaffGroup,
  StaffScheduleRow,
} from '../types/schedule.ts';
import { getGroupTheme, getShiftVisualStyle } from '../utils/shiftStyles.ts';
import { /* exportScheduleToCsv, */ exportScheduleToXlsx } from '../utils/exportSchedule.ts';

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

interface AdminScheduleViewProps {
  firebaseUser: User | null;
  authReady: boolean;
  isAdmin: boolean;
  isBootstrapAdmin: boolean;
  adminsList: AdminUserDoc[];
  adminRequests: AdminRequestDoc[];
  myAdminRequest: AdminRequestDoc | null;
  authError?: { code: string; message: string; hostname: string } | null;
  months: MonthSummary[];
  currentSchedule: MonthlySchedule;
  onGoogleLogin: () => Promise<void>;
  onGoogleRedirectLogin?: () => Promise<void>;
  onLogout: () => Promise<void>;
  onSaveSchedule: (schedule: MonthlySchedule, overrideStatus?: MonthStatus) => Promise<void>;
  onTogglePublish: (yearMonth: string, nextStatus: MonthStatus) => Promise<void>;
  onCreateMonth: (params: {
    yearMonth: string;
    mode: 'auto' | 'generate' | 'blank' | 'import';
    sourceYearMonth?: string;
    status: MonthStatus;
    title?: string;
    staff?: StaffScheduleRow[];
    overwrite?: boolean;
  }) => Promise<{ ok: boolean; error?: string; savedTemplate?: BaseTemplateDoc }>;
  onGrantAdmin: (uid: string, label: string, email?: string) => Promise<void>;
  onUpdateAdminLabel: (uid: string, label: string) => Promise<void>;
  onDeleteAdmin: (uid: string) => Promise<void>;
  onSubmitAdminRequest: (label: string) => Promise<void>;
  onCancelAdminRequest: () => Promise<void>;
  onApproveAdminRequest: (req: AdminRequestDoc) => Promise<void>;
  onRejectAdminRequest: (uid: string) => Promise<void>;
  onShowToast: (msg: string) => void;
}

export const AdminScheduleView: React.FC<AdminScheduleViewProps> = ({
  firebaseUser,
  authReady,
  isAdmin,
  isBootstrapAdmin,
  adminsList,
  adminRequests,
  myAdminRequest,
  authError,
  months,
  currentSchedule,
  onGoogleLogin,
  onGoogleRedirectLogin,
  onLogout,
  onSaveSchedule,
  onTogglePublish,
  onCreateMonth,
  onGrantAdmin,
  onUpdateAdminLabel,
  onDeleteAdmin,
  onSubmitAdminRequest,
  onCancelAdminRequest,
  onApproveAdminRequest,
  onRejectAdminRequest,
  onShowToast,
}) => {
  const [draft, setDraft] = useState<MonthlySchedule>(currentSchedule);
  const [undoStack, setUndoStack] = useState<StaffScheduleRow[][]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editMode, setEditMode] = useState<'brush' | 'inspect'>('inspect');
  const [brushCode, setBrushCode] = useState<string>('야');
  const [customBrushCode, setCustomBrushCode] = useState<string>('');
  const [brushHighlight, setBrushHighlight] = useState<ShiftHighlight>(null);
  const [groupFilter, setGroupFilter] = useState<'ALL' | StaffGroup>('ALL');
  const isPaintingRef = useRef(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAnnualLeaveModal, setShowAnnualLeaveModal] = useState(false);
  const [annualLeaveMap, setAnnualLeaveMap] = useState<Record<number, number[]>>({});
  const [annualLeaveDraft, setAnnualLeaveDraft] = useState<Record<number, number[]>>({});
  const [designatedOffMap, setDesignatedOffMap] = useState<Record<number, number[]>>({});
  const [designatedOffDraft, setDesignatedOffDraft] = useState<Record<number, number[]>>({});
  const [vacationPickerCell, setVacationPickerCell] = useState<{
    staffId: number;
    day: number;
    rect: { top: number; bottom: number; left: number; width: number };
  } | null>(null);
  const pendingVacationClearsRef = useRef<Set<string>>(new Set());
  const [loadingAnnualLeaves, setLoadingAnnualLeaves] = useState(false);
  const [savingAnnualLeaves, setSavingAnnualLeaves] = useState(false);
  const [annualLeaveError, setAnnualLeaveError] = useState<string | null>(null);
  const [savedBaseTemplate, setSavedBaseTemplate] = useState<BaseTemplateDoc | null>(null);
  const [loadingBaseTemplate, setLoadingBaseTemplate] = useState(false);
  const [showBaseTemplateModal, setShowBaseTemplateModal] = useState(false);
  const [templateTargetYm, setTemplateTargetYm] = useState<string>(currentSchedule.yearMonth);
  const [templateDraftStaff, setTemplateDraftStaff] = useState<StaffScheduleRow[]>([]);
  const [markedCells, setMarkedCells] = useState<Set<string>>(() => new Set());
  const [templateMarkedCells, setTemplateMarkedCells] = useState<Set<string>>(() => new Set());
  const [templateUndoStack, setTemplateUndoStack] = useState<StaffScheduleRow[][]>([]);
  const [templateDirty, setTemplateDirty] = useState(false);
  const [savingBaseTemplate, setSavingBaseTemplate] = useState(false);
  const [baseTemplateError, setBaseTemplateError] = useState<string | null>(null);
  const [templateEditMode, setTemplateEditMode] = useState<'brush' | 'inspect'>('inspect');
  const [templateGroupFilter, setTemplateGroupFilter] = useState<'ALL' | StaffGroup>('ALL');
  const [savedTemplatesList, setSavedTemplatesList] = useState<BaseTemplateDoc[]>([]);
  const [loadingTemplatesList, setLoadingTemplatesList] = useState(false);
  const [templatesListError, setTemplatesListError] = useState<string | null>(null);
  const [showSaveTemplateModal, setShowSaveTemplateModal] = useState(false);
  const [saveTemplateYear, setSaveTemplateYear] = useState(() => Number(currentSchedule.yearMonth.split('-')[0]));
  const [saveTemplateMonth, setSaveTemplateMonth] = useState(() => Number(currentSchedule.yearMonth.split('-')[1]));
  const [saveTemplateConvertRooms, setSaveTemplateConvertRooms] = useState(false);
  const [savingMonthlyTemplate, setSavingMonthlyTemplate] = useState(false);
  const [showLoadTemplateModal, setShowLoadTemplateModal] = useState(false);
  const [loadTemplateTarget, setLoadTemplateTarget] = useState<'main' | 'templateEditor'>('main');
  const [confirmDeleteTemplateYm, setConfirmDeleteTemplateYm] = useState<string | null>(null);
  const [deletingTemplateYm, setDeletingTemplateYm] = useState<string | null>(null);
  const [showRosterModal, setShowRosterModal] = useState(false);
  // const [showPatternModal, setShowPatternModal] = useState(false);
  const [showAdminAccessModal, setShowAdminAccessModal] = useState(false);
  const [inspectCell, setInspectCell] = useState<{ staffId: number; day: number } | null>(null);
  const [inspectTarget, setInspectTarget] = useState<'main' | 'template'>('main');
  const [inspectDraftCode, setInspectDraftCode] = useState<string>('');
  const [inspectCustomCode, setInspectCustomCode] = useState<string>('');
  const [inspectDraftHighlight, setInspectDraftHighlight] = useState<ShiftHighlight>(null);
  const [customShiftCodes, setCustomShiftCodes] = useState<string[]>([]);

  const [newYear, setNewYear] = useState(() => {
    const [y, m] = currentSchedule.yearMonth.split('-').map(Number);
    return m === 12 ? y + 1 : y;
  });
  const [newMonth, setNewMonth] = useState(() => {
    const [, m] = currentSchedule.yearMonth.split('-').map(Number);
    return m === 12 ? 1 : m + 1;
  });
  const [createMode, setCreateMode] = useState<'auto' | 'generate' | 'blank'>('blank');
  const [copySourceYm, setCopySourceYm] = useState(currentSchedule.yearMonth);
  const [createStatus, setCreateStatus] = useState<MonthStatus>('draft');
  const [creatingMonth, setCreatingMonth] = useState(false);

  const [holidays, setHolidays] = useState<number[]>(() => loadHolidaysForMonth(currentSchedule.yearMonth));
  const [showHolidayEditor, setShowHolidayEditor] = useState(false);

  // const [patternStaffId, setPatternStaffId] = useState<number>(currentSchedule.staff[0]?.id ?? 1);
  // const [patternText, setPatternText] = useState('8-9, 야, 휴무, 휴무');
  // const [patternStartDay, setPatternStartDay] = useState(1);
  // const [patternEndDay, setPatternEndDay] = useState(getDaysInYearMonth(currentSchedule.yearMonth));

  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffGroup, setNewStaffGroup] = useState<StaffGroup>('기타');

  const [grantUid, setGrantUid] = useState('');
  const [grantLabel, setGrantLabel] = useState('');
  const [grantEmail, setGrantEmail] = useState('');
  const [granting, setGranting] = useState(false);

  const [requestLabel, setRequestLabel] = useState('');
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [processingReqUid, setProcessingReqUid] = useState<string | null>(null);
  const [editingAdminUid, setEditingAdminUid] = useState<string | null>(null);
  const [editingAdminLabel, setEditingAdminLabel] = useState('');
  const [savingAdminUid, setSavingAdminUid] = useState<string | null>(null);
  const [confirmDeleteAdminUid, setConfirmDeleteAdminUid] = useState<string | null>(null);
  const [deletingAdminUid, setDeletingAdminUid] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (firebaseUser?.displayName) {
      setRequestLabel((prev) => prev || firebaseUser.displayName || '');
    } else if (firebaseUser?.email) {
      setRequestLabel((prev) => prev || firebaseUser.email?.split('@')[0] || '');
    } else {
      setRequestLabel('');
    }
  }, [firebaseUser?.uid, firebaseUser?.displayName, firebaseUser?.email]);

  useEffect(() => {
    setDraft(currentSchedule);
    setUndoStack([]);
    setDirty(false);
    setMarkedCells(new Set());
    pendingVacationClearsRef.current.clear();
    // setPatternStaffId(currentSchedule.staff[0]?.id ?? 1);
    // setPatternStartDay(1);
    // setPatternEndDay(getDaysInYearMonth(currentSchedule.yearMonth));
    setCopySourceYm(currentSchedule.yearMonth);
    setHolidays(loadHolidaysForMonth(currentSchedule.yearMonth));
  }, [currentSchedule]);

  useEffect(() => {
    const handleMouseUp = () => {
      isPaintingRef.current = false;
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  useEffect(() => {
    if (!vacationPickerCell) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setVacationPickerCell(null);
    };
    const handleResize = () => setVacationPickerCell(null);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [vacationPickerCell]);

  useEffect(() => {
    if (!firebaseUser || !isAdmin) {
      setCustomShiftCodes([]);
      return;
    }
    let cancelled = false;
    getCustomShiftCodesFromFirestore()
      .then((codes) => {
        if (cancelled) return;
        const builtin = new Set(SHIFT_PRESETS.filter((p) => p.code !== '').map((p) => p.code));
        setCustomShiftCodes(codes.filter((c) => !builtin.has(c)));
      })
      .catch(() => {
        // Keep current state silently on transient read errors
      });
    return () => {
      cancelled = true;
    };
  }, [firebaseUser, isAdmin]);

  const handleDeleteCustomShiftCode = async (code: string) => {
    const next = customShiftCodes.filter((c) => c !== code);
    setCustomShiftCodes(next);
    if (inspectDraftCode === code) {
      setInspectDraftCode('');
      setInspectDraftHighlight(null);
    }
    if (!firebaseUser || !isAdmin) return;
    try {
      await saveCustomShiftCodesToFirestore(next, firebaseUser.uid);
    } catch (err) {
      onShowToast(
        err instanceof Error ? `사용자 지정 근무 삭제 실패: ${err.message}` : '삭제하지 못했습니다.'
      );
    }
  };

  const persistCustomShiftCodeIfNew = async (rawCode: string) => {
    const cleaned = rawCode.replace(/\|/g, '').trim().slice(0, 16);
    if (!cleaned) return;
    const isBuiltin = SHIFT_PRESETS.some((p) => p.code !== '' && p.code === cleaned);
    if (isBuiltin || customShiftCodes.includes(cleaned)) return;
    const next = [...customShiftCodes, cleaned].slice(-50);
    setCustomShiftCodes(next);
    if (!firebaseUser || !isAdmin) return;
    try {
      const saved = await saveCustomShiftCodesToFirestore(next, firebaseUser.uid);
      setCustomShiftCodes(saved);
    } catch (err) {
      onShowToast(
        err instanceof Error
          ? `직접 입력 근무 저장 실패: ${err.message}`
          : '직접 입력 근무를 저장하지 못했습니다.'
      );
    }
  };

  const targetCreateYm = useMemo(
    () => `${newYear}-${String(newMonth).padStart(2, '0')}`,
    [newYear, newMonth]
  );

  useEffect(() => {
    if (!showCreateModal || !firebaseUser || !isAdmin) return;
    if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(targetCreateYm)) return;
    let cancelled = false;
    setLoadingAnnualLeaves(true);
    setAnnualLeaveError(null);
    getAnnualLeavesFromFirestore(targetCreateYm)
      .then((entries) => {
        if (cancelled) return;
        setAnnualLeaveMap(annualLeaveEntriesToRecord(entries));
        setDesignatedOffMap(annualLeaveEntriesToOffRecord(entries));
      })
      .catch((err) => {
        if (cancelled) return;
        setAnnualLeaveError(err instanceof Error ? err.message : '휴가 현황을 불러오지 못했습니다.');
        setAnnualLeaveMap({});
        setDesignatedOffMap({});
      })
      .finally(() => {
        if (!cancelled) setLoadingAnnualLeaves(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showCreateModal, targetCreateYm, firebaseUser, isAdmin]);

  useEffect(() => {
    if (!showCreateModal || !firebaseUser || !isAdmin) return;
    if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(targetCreateYm)) return;
    let cancelled = false;
    setLoadingBaseTemplate(true);
    setBaseTemplateError(null);
    getBaseTemplateFromFirestore(targetCreateYm)
      .then((docData) => {
        if (cancelled) return;
        setSavedBaseTemplate(docData);
      })
      .catch(() => {
        if (cancelled) return;
        setSavedBaseTemplate(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingBaseTemplate(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showCreateModal, targetCreateYm, firebaseUser, isAdmin]);

  const TEMPLATE_INDEX_KEY = 'eben_saved_template_months_v1';

  const readTemplateIndex = (): string[] => {
    try {
      const raw = localStorage.getItem(TEMPLATE_INDEX_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  };

  const recordTemplateMonthInIndex = (ym: string, remove = false) => {
    try {
      const current = new Set(readTemplateIndex());
      if (remove) current.delete(ym);
      else current.add(ym);
      localStorage.setItem(TEMPLATE_INDEX_KEY, JSON.stringify(Array.from(current).sort()));
    } catch {
      // ignore storage errors
    }
  };

  const refreshSavedTemplatesList = async () => {
    if (!firebaseUser || !isAdmin) return;
    setLoadingTemplatesList(true);
    setTemplatesListError(null);
    try {
      const fallbackYms = Array.from(
        new Set([
          ...months.map((m) => m.yearMonth),
          draft.yearMonth,
          targetCreateYm,
          templateTargetYm,
          ...readTemplateIndex(),
        ])
      );
      const list = await listBaseTemplatesFromFirestore(fallbackYms);
      setSavedTemplatesList(list);
      list.forEach((t) => recordTemplateMonthInIndex(t.yearMonth));
    } catch (err) {
      setTemplatesListError(
        err instanceof Error ? err.message : '저장된 월별 템플릿 목록을 불러오지 못했습니다.'
      );
      setSavedTemplatesList([]);
    } finally {
      setLoadingTemplatesList(false);
    }
  };

  const handleOpenSaveTemplateModal = () => {
    const [y, m] = draft.yearMonth.split('-').map(Number);
    setSaveTemplateYear(y);
    setSaveTemplateMonth(m);
    setSaveTemplateConvertRooms(false);
    setShowSaveTemplateModal(true);
  };

  const handleSaveCurrentAsMonthlyTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isAdmin) return;
    const ym = `${saveTemplateYear}-${String(saveTemplateMonth).padStart(2, '0')}`;
    const targetDays = getDaysInYearMonth(ym);
    const isRoomCode = (label: string): boolean => /^\d+(?:-\d+)*$/.test(label.trim());
    const staffToSave: StaffScheduleRow[] = draft.staff.map((s) => {
      const normalized = normalizeShiftsLength(s.shifts, targetDays);
      if (!saveTemplateConvertRooms) {
        return { ...s, shifts: normalized };
      }
      return {
        ...s,
        shifts: normalized.map((raw) => {
          const parsed = parseShift(raw);
          if (parsed.isOff || isPersonalLeaveShift(parsed)) return raw;
          if (parsed.label === '야' || parsed.label === '주' || parsed.label === '교육') return raw;
          if (isRoomCode(parsed.label)) return buildShiftRaw('주', parsed.highlight);
          return raw;
        }),
      };
    });

    setSavingMonthlyTemplate(true);
    try {
      const saved = await saveBaseTemplateToFirestore(
        ym,
        staffToSave,
        firebaseUser.uid,
        saveTemplateConvertRooms
          ? `${draft.yearMonth} 일정 기반 템플릿 (방 번호→'주' 변환)`
          : `${draft.yearMonth} 일정 기반 템플릿`
      );
      recordTemplateMonthInIndex(ym);
      if (ym === targetCreateYm) {
        setSavedBaseTemplate(saved);
      }
      setSavedTemplatesList((prev) => {
        const next = [saved, ...prev.filter((t) => t.yearMonth !== ym)];
        return next.sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
      });
      setShowSaveTemplateModal(false);
      onShowToast(`${formatYearMonthLabel(ym)} 기본 템플릿으로 저장되었습니다.`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '템플릿 저장에 실패했습니다.');
    } finally {
      setSavingMonthlyTemplate(false);
    }
  };

  const handleOpenLoadTemplateModal = (target: 'main' | 'templateEditor' = 'main') => {
    setLoadTemplateTarget(target);
    setConfirmDeleteTemplateYm(null);
    setShowLoadTemplateModal(true);
    void refreshSavedTemplatesList();
  };

  const handleApplySavedTemplate = (tpl: BaseTemplateDoc) => {
    if (loadTemplateTarget === 'templateEditor') {
      const targetDays = getDaysInYearMonth(templateTargetYm);
      const nextRows = tpl.staff.map((r) => ({
        ...r,
        shifts: normalizeShiftsLength(r.shifts, targetDays),
      }));
      setTemplateUndoStack((s) => [
        ...s.slice(-29),
        templateDraftStaff.map((r) => ({ ...r, shifts: [...r.shifts] })),
      ]);
      setTemplateDraftStaff(nextRows);
      setTemplateDirty(true);
      setTemplateMarkedCells(new Set());
      setShowLoadTemplateModal(false);
      onShowToast(`${formatYearMonthLabel(tpl.yearMonth)} 템플릿을 불러왔습니다. ‘저장’을 눌러 확정하세요.`);
      return;
    }

    const nextRows = tpl.staff.map((r) => ({
      ...r,
      shifts: normalizeShiftsLength(r.shifts, daysInMonth),
    }));
    pushUndoAndMutate(() => nextRows);
    setMarkedCells(new Set());
    setShowLoadTemplateModal(false);
    onShowToast(
      `${formatYearMonthLabel(tpl.yearMonth)} 템플릿을 현재 표(${formatYearMonthLabel(draft.yearMonth)})에 불러왔습니다. ‘변경사항 저장’을 눌러 확정하세요.`
    );
  };

  const handleDeleteSavedTemplate = async (ym: string) => {
    setDeletingTemplateYm(ym);
    try {
      await deleteBaseTemplateFromFirestore(ym);
      recordTemplateMonthInIndex(ym, true);
      setSavedTemplatesList((prev) => prev.filter((t) => t.yearMonth !== ym));
      if (ym === targetCreateYm) {
        setSavedBaseTemplate(null);
      }
      setConfirmDeleteTemplateYm(null);
      onShowToast(`${formatYearMonthLabel(ym)} 저장된 템플릿을 삭제했습니다.`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '템플릿 삭제에 실패했습니다.');
    } finally {
      setDeletingTemplateYm(null);
    }
  };

  const handleOpenBaseTemplateModal = (docOverride?: BaseTemplateDoc) => {
    const targetDoc = docOverride || savedBaseTemplate;
    if (!targetDoc) return;
    const cloned = targetDoc.staff.map((r) => ({ ...r, shifts: [...r.shifts] }));
    setTemplateTargetYm(targetDoc.yearMonth);
    setTemplateDraftStaff(cloned);
    setTemplateMarkedCells(new Set());
    setTemplateUndoStack([]);
    setTemplateDirty(false);
    setBaseTemplateError(null);
    setTemplateEditMode('inspect');
    setTemplateGroupFilter('ALL');
    setShowBaseTemplateModal(true);
  };

  const markEditedCell = (staffId: number, day: number) => {
    const key = `${staffId}:${day}`;
    setMarkedCells((prev) => (prev.size === 1 && prev.has(key) ? prev : new Set([key])));
  };

  const markTemplateEditedCell = (staffId: number, day: number) => {
    const key = `${staffId}:${day}`;
    setTemplateMarkedCells((prev) => (prev.size === 1 && prev.has(key) ? prev : new Set([key])));
  };

  const applyTemplateCellShift = (staffId: number, day: number, rawValue: string) => {
    const targetStaff = templateDraftStaff.find((s) => s.id === staffId);
    if (!targetStaff) return;
    markTemplateEditedCell(staffId, day);
    if ((targetStaff.shifts[day - 1] ?? '') === rawValue) return;
    setTemplateUndoStack((s) => [
      ...s.slice(-29),
      templateDraftStaff.map((r) => ({ ...r, shifts: [...r.shifts] })),
    ]);
    setTemplateDraftStaff((rows) =>
      rows.map((r) => {
        if (r.id !== staffId) return r;
        const nextShifts = [...r.shifts];
        nextShifts[day - 1] = rawValue;
        return { ...r, shifts: nextShifts };
      })
    );
    setTemplateDirty(true);
  };

  const handleTemplateUndo = () => {
    if (templateUndoStack.length === 0) return;
    const prevStaff = templateUndoStack[templateUndoStack.length - 1];
    setTemplateUndoStack((s) => s.slice(0, -1));
    setTemplateDraftStaff(prevStaff);
    setTemplateDirty(true);
    onShowToast('템플릿의 직전 변경사항을 되돌렸습니다.');
  };

  const handleSaveBaseTemplate = async () => {
    if (!firebaseUser || !isAdmin) return;
    setSavingBaseTemplate(true);
    setBaseTemplateError(null);
    try {
      const saved = await saveBaseTemplateToFirestore(
        templateTargetYm,
        templateDraftStaff,
        firebaseUser.uid,
        savedBaseTemplate?.yearMonth === templateTargetYm ? savedBaseTemplate.notes : undefined
      );
      recordTemplateMonthInIndex(templateTargetYm);
      if (templateTargetYm === targetCreateYm) {
        setSavedBaseTemplate(saved);
      }
      setSavedTemplatesList((prev) => {
        const next = [saved, ...prev.filter((t) => t.yearMonth !== templateTargetYm)];
        return next.sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
      });
      setCreateMode('generate');
      setTemplateMarkedCells(new Set());
      setTemplateDirty(false);
      setShowBaseTemplateModal(false);
      onShowToast(`${formatYearMonthLabel(templateTargetYm)} 기본 템플릿 수정사항이 저장되었습니다.`);
    } catch (err) {
      setBaseTemplateError(
        err instanceof Error ? err.message : '기본 템플릿 저장 중 오류가 발생했습니다.'
      );
    } finally {
      setSavingBaseTemplate(false);
    }
  };

  const handleOpenAnnualLeaveModal = () => {
    const leaveCopy: Record<number, number[]> = {};
    for (const [k, v] of Object.entries(annualLeaveMap)) {
      if (Array.isArray(v) && v.length > 0) {
        leaveCopy[Number(k)] = [...v].sort((a, b) => a - b);
      }
    }
    const offCopy: Record<number, number[]> = {};
    for (const [k, v] of Object.entries(designatedOffMap)) {
      if (Array.isArray(v) && v.length > 0) {
        offCopy[Number(k)] = [...v].sort((a, b) => a - b);
      }
    }
    setAnnualLeaveDraft(leaveCopy);
    setDesignatedOffDraft(offCopy);
    setVacationPickerCell(null);
    setAnnualLeaveError(null);
    setShowAnnualLeaveModal(true);
  };

  const handleApplyVacationCellChoice = (
    staffId: number,
    day: number,
    choice: 'leave' | 'off' | 'clear'
  ) => {
    setAnnualLeaveDraft((prev) => {
      const next = { ...prev };
      const existing = next[staffId] ? [...next[staffId]] : [];
      const filtered = existing.filter((d) => d !== day);
      if (choice === 'leave') {
        filtered.push(day);
        filtered.sort((a, b) => a - b);
      }
      if (filtered.length > 0) next[staffId] = filtered;
      else delete next[staffId];
      return next;
    });
    setDesignatedOffDraft((prev) => {
      const next = { ...prev };
      const existing = next[staffId] ? [...next[staffId]] : [];
      const filtered = existing.filter((d) => d !== day);
      if (choice === 'off') {
        filtered.push(day);
        filtered.sort((a, b) => a - b);
      }
      if (filtered.length > 0) next[staffId] = filtered;
      else delete next[staffId];
      return next;
    });
    setVacationPickerCell(null);
  };

  const handleSaveAnnualLeaves = async () => {
    if (!firebaseUser || !isAdmin) return;
    setSavingAnnualLeaves(true);
    setAnnualLeaveError(null);
    try {
      const entries: AnnualLeaveEntry[] = [];
      for (const s of draft.staff) {
        const days = [...(annualLeaveDraft[s.id] || [])].sort((a, b) => a - b);
        const offDays = [...(designatedOffDraft[s.id] || [])]
          .filter((d) => !days.includes(d))
          .sort((a, b) => a - b);
        if (days.length > 0 || offDays.length > 0) {
          const entry: AnnualLeaveEntry = {
            staffId: s.id,
            name: getStaffBaseName(s.name),
            days,
          };
          if (offDays.length > 0) entry.offDays = offDays;
          entries.push(entry);
        }
      }
      const saved = await saveAnnualLeavesToFirestore(targetCreateYm, entries, firebaseUser.uid);
      setAnnualLeaveMap(annualLeaveEntriesToRecord(saved));
      setDesignatedOffMap(annualLeaveEntriesToOffRecord(saved));
      const totalLeaveDays = saved.reduce((sum, e) => sum + e.days.length, 0);
      const totalOffDays = saved.reduce((sum, e) => sum + (e.offDays?.length || 0), 0);
      onShowToast(
        `${newYear}년 ${newMonth}월 휴가 현황(연차 ${totalLeaveDays}일 · 지정휴무 ${totalOffDays}일)이 Firebase에 저장되었습니다.`
      );
      setVacationPickerCell(null);
      setShowAnnualLeaveModal(false);
    } catch (err) {
      setAnnualLeaveError(err instanceof Error ? err.message : '휴가 저장 중 오류가 발생했습니다.');
    } finally {
      setSavingAnnualLeaves(false);
    }
  };

  const syncVacationDaysInFirestore = async (
    yearMonth: string,
    addTargets: Array<{ staffId: number; name: string; day: number }>,
    clearTargets: Array<{ staffId: number; day: number }>
  ) => {
    if (!firebaseUser || !isAdmin || (addTargets.length === 0 && clearTargets.length === 0)) {
      return;
    }
    try {
      const clearMap = new Map<number, Set<number>>();
      for (const t of clearTargets) {
        let set = clearMap.get(t.staffId);
        if (!set) {
          set = new Set<number>();
          clearMap.set(t.staffId, set);
        }
        set.add(t.day);
      }

      const existingEntries = await getAnnualLeavesFromFirestore(yearMonth);
      const entryById = new Map<number, { name: string; days: Set<number>; offDays: Set<number> }>();
      for (const entry of existingEntries) {
        entryById.set(entry.staffId, {
          name: entry.name,
          days: new Set(entry.days),
          offDays: new Set(entry.offDays || []),
        });
      }

      let removedCount = 0;
      for (const [staffId, daySet] of clearMap.entries()) {
        const cur = entryById.get(staffId);
        if (!cur) continue;
        for (const d of daySet) {
          if (cur.days.delete(d)) removedCount++;
          else if (cur.offDays.delete(d)) removedCount++;
        }
      }

      let addedCount = 0;
      for (const t of addTargets) {
        let cur = entryById.get(t.staffId);
        if (!cur) {
          cur = { name: t.name, days: new Set<number>(), offDays: new Set<number>() };
          entryById.set(t.staffId, cur);
        } else {
          cur.name = t.name;
        }
        // Adding annual leave overrides designated off on that same date
        cur.offDays.delete(t.day);
        if (!cur.days.has(t.day)) {
          cur.days.add(t.day);
          addedCount++;
        }
      }

      if (addedCount === 0 && removedCount === 0) return;

      const nextEntries: AnnualLeaveEntry[] = [];
      for (const [staffId, cur] of entryById.entries()) {
        if (cur.days.size === 0 && cur.offDays.size === 0) continue;
        const sortedDays = Array.from(cur.days).sort((a, b) => a - b);
        const sortedOffDays = Array.from(cur.offDays)
          .filter((d) => !cur.days.has(d))
          .sort((a, b) => a - b);
        const entry: AnnualLeaveEntry = {
          staffId,
          name: cur.name,
          days: sortedDays,
        };
        if (sortedOffDays.length > 0) entry.offDays = sortedOffDays;
        nextEntries.push(entry);
      }

      const saved = await saveAnnualLeavesToFirestore(yearMonth, nextEntries, firebaseUser.uid);
      if (yearMonth === targetCreateYm) {
        const nextLeaveRec = annualLeaveEntriesToRecord(saved);
        const nextOffRec = annualLeaveEntriesToOffRecord(saved);
        setAnnualLeaveMap(nextLeaveRec);
        setDesignatedOffMap(nextOffRec);
        setAnnualLeaveDraft(nextLeaveRec);
        setDesignatedOffDraft(nextOffRec);
      }
      const parts: string[] = [];
      if (addedCount > 0) parts.push(`연차 추가 ${addedCount}일`);
      if (removedCount > 0) parts.push(`초기화 ${removedCount}일`);
      onShowToast(`Firebase ‘휴가 관리’에도 반영되었습니다 (${parts.join(' · ')}).`);
    } catch (err) {
      onShowToast(
        err instanceof Error
          ? `휴가 관리 동기화 실패: ${err.message}`
          : 'Firebase 휴가 관리 동기화 중 오류가 발생했습니다.'
      );
    }
  };

  const savedAnnualLeaveTotalDays = useMemo(
    () => Object.values(annualLeaveMap).reduce((sum, arr) => sum + arr.length, 0),
    [annualLeaveMap]
  );
  const savedDesignatedOffTotalDays = useMemo(
    () => Object.values(designatedOffMap).reduce((sum, arr) => sum + arr.length, 0),
    [designatedOffMap]
  );
  const savedVacationStaffCount = useMemo(() => {
    const ids = new Set<number>();
    for (const [k, v] of Object.entries(annualLeaveMap)) {
      if (v.length > 0) ids.add(Number(k));
    }
    for (const [k, v] of Object.entries(designatedOffMap)) {
      if (v.length > 0) ids.add(Number(k));
    }
    return ids.size;
  }, [annualLeaveMap, designatedOffMap]);

  const daysInMonth = getDaysInYearMonth(draft.yearMonth);
  const weekdays = useMemo(() => getMonthWeekdays(draft.yearMonth), [draft.yearMonth]);
  const templateWeekdays = useMemo(() => getMonthWeekdays(templateTargetYm), [templateTargetYm]);

  const filteredStaff = useMemo(() => {
    if (groupFilter === 'ALL') return draft.staff;
    return draft.staff.filter((s) => s.group === groupFilter);
  }, [draft.staff, groupFilter]);

  const targetInfo = useMemo(
    () => computeMonthlyTargetInfo(draft.yearMonth, holidays),
    [draft.yearMonth, holidays]
  );

  const { dailyTotals, staffMetrics } = useMemo(() => {
    const totals = weekdays.map(() => ({ working: 0, day: 0, night: 0, unit: 0 }));
    const metrics = new Map<
      number,
      { work: number; day: number; earlyDay: number; off: number; night: number; leave: number }
    >();

    draft.staff.forEach((s) => {
      let work = 0;
      let day = 0;
      let earlyDay = 0;
      let off = 0;
      let night = 0;
      let leave = 0;

      for (let i = 0; i < daysInMonth; i++) {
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
          } else if (parsed.label === '주') {
            day++;
            if (parsed.highlight === 'red') earlyDay++;
            totals[i].day++;
          } else {
            totals[i].unit++;
          }
        }
      }
      metrics.set(s.id, { work, day, earlyDay, off, night, leave });
    });

    return { dailyTotals: totals, staffMetrics: metrics };
  }, [draft.staff, daysInMonth, weekdays]);

  const targetHours = targetInfo.targetWorkdays * 8;
  const shortageSummary = useMemo(() => {
    let staffCount = 0;
    let totalMissing = 0;
    for (const s of draft.staff) {
      if (s.id < 1 || s.id > 15) continue;
      const m = staffMetrics.get(s.id);
      if (!m) continue;
      const nonNightWorkDays = m.work - m.night;
      const redCount = countRedHighlightShifts(s.shifts, daysInMonth);
      const hours = nonNightWorkDays * 8 + m.night * 9 + m.leave * 8 + redCount;
      if (hours < targetHours) {
        staffCount++;
        totalMissing += targetHours - hours;
      }
    }
    return { staffCount, totalMissing };
  }, [draft.staff, staffMetrics, daysInMonth, targetHours]);

  const handleAutoFillEarlyArrivals = () => {
    const res = applyEarlyArrivalsForShortage({
      staff: draft.staff,
      daysInMonth,
      targetHours,
      allowMoveExisting: false,
      allowFallbackOver1PerDay: true,
    });
    if (res.totalAdded === 0) {
      onShowToast('보완할 조기출근 대상(미달 시간 또는 배정 가능 주간 셀)이 없습니다.');
      return;
    }
    pushUndoAndMutate(() => res.staff);
    const unfilledNote =
      res.unfilledStaffCount > 0 ? ` (배정 가능 셀 부족 ${res.unfilledStaffCount}명)` : '';
    onShowToast(
      `기준 근무시간(${targetHours}h) 미달 보완을 위해 조기출근 ${res.totalAdded}건을 반영했습니다. ‘변경사항 저장’을 눌러 확정하세요.${unfilledNote}`
    );
  };

  const handleToggleHoliday = (day: number) => {
    setHolidays((prev) => {
      const next = prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b);
      saveHolidaysForMonth(draft.yearMonth, next);
      return next;
    });
  };

  const handleResetHolidays = () => {
    const defaults = getDefaultHolidaysForMonth(draft.yearMonth);
    setHolidays(defaults);
    saveHolidaysForMonth(draft.yearMonth, defaults);
    onShowToast('기본 공휴일로 초기화했습니다.');
  };

  const handleClearHolidays = () => {
    setHolidays([]);
    saveHolidaysForMonth(draft.yearMonth, []);
    onShowToast('공휴일 설정을 모두 해제했습니다.');
  };

  if (!authReady) {
    return (
      <div className="max-w-md mx-auto my-8 bg-white rounded-2xl border border-slate-200 p-6 text-center text-sm text-slate-500">
        Firebase 인증 상태를 확인하는 중입니다...
      </div>
    );
  }

  if (!firebaseUser || !isAdmin) {
    return (
      <div className="max-w-md mx-auto my-6 bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Firebase 관리자 로그인</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              관리자 Google 계정으로 로그인하면 월별 근무표를 생성·편집하고 모든 기기와 실시간 동기화됩니다.
            </p>
          </div>
        </div>

        {!firebaseUser ? (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={onGoogleLogin}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <LogIn className="w-4 h-4" />
              <span>Google 계정으로 관리자 로그인</span>
            </button>

            {typeof window !== 'undefined' && window.self === window.top ? (
              onGoogleRedirectLogin && (
                <button
                  type="button"
                  onClick={onGoogleRedirectLogin}
                  className="w-full min-h-[40px] py-2 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors"
                >
                  팝업이 안 열릴 때: 현재 창으로 로그인
                </button>
              )
            ) : (
              typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[40px] py-2 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center justify-center transition-colors"
                >
                  새 탭에서 열어 로그인하기 (팝업 오류 시)
                </a>
              )
            )}

            {authError && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-950 space-y-1.5">
                <p className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>로그인 오류 ({authError.code})</span>
                </p>
                {authError.code === 'auth/unauthorized-domain' ? (
                  <>
                    <p className="text-rose-900 leading-relaxed">
                      현재 접속 도메인(<strong>{authError.hostname}</strong>)이 Firebase 승인 도메인에 등록되지 않아 팝업이 즉시 닫혔습니다.
                    </p>
                    <p className="text-[11px] text-rose-800 leading-relaxed">
                      Firebase 콘솔 → Authentication → Settings → 승인된 도메인에 위 주소를 추가해 주세요.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(authError.hostname);
                        onShowToast(`${authError.hostname} 복사됨`);
                      }}
                      className="mt-1 px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-800 font-bold text-[11px] hover:bg-rose-100"
                    >
                      도메인 복사 ({authError.hostname})
                    </button>
                  </>
                ) : authError.code === 'auth/popup-closed-by-user' || authError.code === 'auth/popup-blocked' ? (
                  <div className="space-y-1.5 text-rose-900 leading-relaxed">
                    <p>
                      미리보기 프레임(iframe)이나 브라우저의 팝업·서드파티 쿠키 제한으로 로그인 창 연결이 끊겼습니다.
                    </p>
                    <p className="text-[11px] text-rose-800">
                      {typeof window !== 'undefined' && window.self !== window.top
                        ? '위의 "새 탭에서 열어 로그인하기"를 눌러 단독 창에서 여신 뒤 로그인해 주세요.'
                        : '위의 "팝업이 안 열릴 때: 현재 창으로 로그인" 버튼을 사용해 주세요.'}
                    </p>
                  </div>
                ) : authError.code === 'auth/operation-not-allowed' ? (
                  <p className="text-rose-900 leading-relaxed">
                    Firebase 콘솔 → Authentication → Sign-in method에서 Google 로그인이 활성화되어 있는지 확인해 주세요.
                  </p>
                ) : (
                  <p className="text-rose-900 leading-relaxed break-all">{authError.message}</p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
              <p className="font-bold">현재 로그인된 계정에 관리자 권한이 없습니다</p>
              <p className="text-amber-900">이메일: {firebaseUser.email || '알 수 없음'}</p>
              <div className="flex items-center justify-between gap-2 bg-white/80 border border-amber-200 rounded-lg px-2.5 py-1.5">
                <span className="text-[11px] text-amber-900 font-mono-num break-all">
                  UID: {firebaseUser.uid}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(firebaseUser.uid);
                    onShowToast('내 UID가 복사되었습니다.');
                  }}
                  className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-950 text-[11px] font-bold transition-colors"
                >
                  <Copy className="w-3 h-3" />
                  <span>UID 복사</span>
                </button>
              </div>
            </div>

            {!firebaseUser.emailVerified ? (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
                이메일 인증이 완료된 Google 계정만 공동 관리자 권한을 신청할 수 있습니다.
              </div>
            ) : myAdminRequest ? (
              <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold inline-flex items-center gap-1.5 text-indigo-800">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>공동 관리자 권한 승인 대기 중</span>
                  </span>
                  <span className="text-[11px] text-indigo-700 tabular-nums">
                    {formatShortDate(myAdminRequest.createdAt)}
                  </span>
                </div>
                <p className="text-indigo-900">
                  요청 이름: <strong>{myAdminRequest.label}</strong>
                </p>
                <p className="text-[11px] text-indigo-800 leading-relaxed">
                  주 관리자가 &lsquo;공동 관리자&rsquo; 화면에서 승인하면 별도 입력 없이 자동으로 관리자 화면이 열립니다.
                </p>
                <button
                  type="button"
                  disabled={submittingRequest}
                  onClick={async () => {
                    setSubmittingRequest(true);
                    try {
                      await onCancelAdminRequest();
                    } catch (err) {
                      onShowToast(err instanceof Error ? err.message : '요청 취소에 실패했습니다.');
                    } finally {
                      setSubmittingRequest(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white border border-indigo-200 hover:bg-indigo-100 text-indigo-800 text-[11px] font-bold disabled:opacity-50"
                >
                  {submittingRequest ? '처리 중...' : '권한 요청 취소'}
                </button>
              </div>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSubmittingRequest(true);
                  try {
                    await onSubmitAdminRequest(
                      requestLabel.trim() || firebaseUser.displayName || firebaseUser.email?.split('@')[0] || '공동 관리자'
                    );
                  } catch (err) {
                    onShowToast(err instanceof Error ? err.message : '권한 요청에 실패했습니다.');
                  } finally {
                    setSubmittingRequest(false);
                  }
                }}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
              >
                <div>
                  <p className="text-xs font-bold text-slate-900">주 관리자에게 공동 관리자 권한 요청</p>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    UID를 따로 전달하지 않아도 아래 버튼으로 권한 승인을 바로 요청할 수 있습니다.
                  </p>
                </div>
                <input
                  type="text"
                  maxLength={60}
                  value={requestLabel}
                  onChange={(e) => setRequestLabel(e.target.value)}
                  placeholder="이름 또는 직책 (예: 홍길동 부팀장)"
                  className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs"
                />
                <button
                  type="submit"
                  disabled={submittingRequest}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{submittingRequest ? '요청 전송 중...' : '공동 관리자 권한 요청 보내기'}</span>
                </button>
              </form>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onLogout}
                className="min-h-[42px] px-3 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                로그아웃
              </button>
              <button
                type="button"
                onClick={onGoogleLogin}
                className="min-h-[42px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                다른 계정 선택
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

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

  const resolvedBrushCode = brushCode === '__CUSTOM__' ? customBrushCode : brushCode;
  const resolvedBrushHighlight: ShiftHighlight =
    resolvedBrushCode.trim() === '연차' ? 'blue' : brushHighlight;
  const activeBrushRaw = buildShiftRaw(resolvedBrushCode, resolvedBrushHighlight);

  const applyCellShift = (staffId: number, day: number, rawValue: string) => {
    const targetStaff = draft.staff.find((s) => s.id === staffId);
    if (!targetStaff) return;
    markEditedCell(staffId, day);
    if ((targetStaff.shifts[day - 1] ?? '') === rawValue) return;
    pushUndoAndMutate((rows) =>
      rows.map((r) => {
        if (r.id !== staffId) return r;
        const nextShifts = [...r.shifts];
        nextShifts[day - 1] = rawValue;
        return { ...r, shifts: nextShifts };
      })
    );
  };

  const handleSaveSchedule = async (overrideStatus?: MonthStatus): Promise<boolean> => {
    setSaving(true);
    const saveYearMonth = draft.yearMonth;
    const prevById = new Map(currentSchedule.staff.map((s) => [s.id, s]));

    const targetsToAdd: Array<{ staffId: number; name: string; day: number }> = [];
    for (const row of draft.staff) {
      const prevRow = prevById.get(row.id);
      const baseName = getStaffBaseName(row.name);
      for (let i = 0; i < row.shifts.length; i++) {
        const nextParsed = parseShift(row.shifts[i]);
        if (!isPersonalLeaveShift(nextParsed)) continue;
        const prevParsed = prevRow ? parseShift(prevRow.shifts[i]) : null;
        if (!prevParsed || !isPersonalLeaveShift(prevParsed)) {
          targetsToAdd.push({ staffId: row.id, name: baseName, day: i + 1 });
        }
      }
    }

    const targetsToClear: Array<{ staffId: number; day: number }> = [];
    for (const key of pendingVacationClearsRef.current) {
      const [idStr, dayStr] = key.split(':');
      const staffId = Number(idStr);
      const day = Number(dayStr);
      const row = draft.staff.find((s) => s.id === staffId);
      if (!row || day < 1 || day > row.shifts.length) continue;
      const parsed = parseShift(row.shifts[day - 1]);
      // Only clear if the cell is still regular off at save time (respects undo / re-edits)
      if (parsed.isOff && parsed.label !== '지정휴무') {
        targetsToClear.push({ staffId, day });
      }
    }

    try {
      await onSaveSchedule(draft, overrideStatus);
      pendingVacationClearsRef.current.clear();
      setDirty(false);
      setMarkedCells(new Set());
      setUndoStack([]);
      if (targetsToAdd.length > 0 || targetsToClear.length > 0) {
        await syncVacationDaysInFirestore(saveYearMonth, targetsToAdd, targetsToClear);
      }
      return true;
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '저장에 실패했습니다.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublishClick = async () => {
    const nextStatus: MonthStatus = draft.status === 'published' ? 'draft' : 'published';
    if (dirty) {
      await handleSaveSchedule(nextStatus);
      return;
    }
    try {
      await onTogglePublish(draft.yearMonth, nextStatus);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '상태를 변경하지 못했습니다.');
    }
  };

  const handleCreateMonthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ym = `${newYear}-${String(newMonth).padStart(2, '0')}`;
    setCreatingMonth(true);
    try {
      const result = await onCreateMonth({
        yearMonth: ym,
        mode: createMode,
        sourceYearMonth: copySourceYm,
        status: createStatus,
        overwrite: true,
      });
      if (!result.ok) {
        onShowToast(result.error || '새 월 생성 실패');
        return;
      }
      if (result.savedTemplate) {
        const saved = result.savedTemplate;
        recordTemplateMonthInIndex(saved.yearMonth);
        if (saved.yearMonth === targetCreateYm) {
          setSavedBaseTemplate(saved);
        }
        setSavedTemplatesList((prev) => {
          const next = [saved, ...prev.filter((t) => t.yearMonth !== saved.yearMonth)];
          return next.sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
        });
        setCreateMode('generate');
        handleOpenBaseTemplateModal(saved);
      } else {
        setShowCreateModal(false);
      }
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '새 월을 생성하지 못했습니다.');
    } finally {
      setCreatingMonth(false);
    }
  };

  // const handleApplyPatternFill = (e: React.FormEvent) => {
  //   e.preventDefault();
  //   const tokens = patternText
  //     .split(',')
  //     .map((t) => t.trim())
  //     .filter((_, idx, arr) => arr.length > 0 && idx >= 0);
  //
  //   if (tokens.length === 0) {
  //     onShowToast('반복할 근무 패턴을 입력해주세요.');
  //     return;
  //   }
  //
  //   const sDay = Math.max(1, Math.min(daysInMonth, patternStartDay));
  //   const eDay = Math.max(sDay, Math.min(daysInMonth, patternEndDay));
  //
  //   pushUndoAndMutate((rows) =>
  //     rows.map((r) => {
  //       if (r.id !== patternStaffId) return r;
  //       const nextShifts = [...r.shifts];
  //       for (let d = sDay; d <= eDay; d++) {
  //         const token = tokens[(d - sDay) % tokens.length];
  //         nextShifts[d - 1] = token === '휴무' || token === '-' ? '' : token;
  //       }
  //       return { ...r, shifts: nextShifts };
  //     })
  //   );
  //
  //   setShowPatternModal(false);
  //   onShowToast('패턴이 적용되었습니다. 저장을 눌러 확정하세요.');
  // };

  const handleClearRow = (staffId: number, staffName: string) => {
    pushUndoAndMutate((rows) =>
      rows.map((r) => (r.id === staffId ? { ...r, shifts: new Array<string>(daysInMonth).fill('') } : r))
    );
    onShowToast(`${staffName} 행을 모두 휴무로 비웠습니다.`);
  };

  const handleAddStaff = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newStaffName.trim().slice(0, 40);
    if (!trimmed) return;
    if (draft.staff.length >= 100) {
      onShowToast('월별 최대 100명까지 등록할 수 있습니다.');
      return;
    }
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
      rows.map((r) => (r.id === staffId ? { ...r, name: name.slice(0, 40), group } : r))
    );
  };

  const handleRemoveStaff = (staffId: number) => {
    if (draft.staff.length <= 1) {
      onShowToast('최소 1명 이상의 근무자가 필요합니다.');
      return;
    }
    pushUndoAndMutate((rows) => rows.filter((r) => r.id !== staffId));
  };

  // const handleAssignDefaultGroupsById = () => {
  //   pushUndoAndMutate((rows) =>
  //     rows.map((r) => ({
  //       ...r,
  //       group: getDefaultGroupByStaffId(r.id),
  //     }))
  //   );
  //   onShowToast('연번 기준(1~5조·야간조·팀장·부팀장·주간조·기타)으로 조가 일괄 배정되었습니다. 저장을 눌러 확정하세요.');
  // };

  // const handleExportCsv = () => {
  //   exportScheduleToCsv(draft);
  //   onShowToast(`${draft.yearMonth} CSV 파일을 다운로드했습니다.`);
  // };

  const handleExportXlsx = async () => {
    try {
      const isBaseTemplate = Boolean(draft.notes?.startsWith('기본 템플릿 생성'));
      await exportScheduleToXlsx(draft, {
        holidays,
        targetHours,
        ...(isBaseTemplate
          ? {
              filenamePrefix: '기본템플릿',
              sheetNameSuffix: '기본템플릿',
            }
          : {}),
      });
      onShowToast(
        `${draft.yearMonth} ${isBaseTemplate ? '기본 템플릿 ' : ''}Excel(XLSX) 파일을 다운로드했습니다.`
      );
    } catch {
      onShowToast('Excel(XLSX) 파일 생성 중 오류가 발생했습니다.');
    }
  };

  const handleExportBaseTemplateXlsx = async (target?: { yearMonth: string; staff: StaffScheduleRow[] }) => {
    const ym = target?.yearMonth || templateTargetYm;
    const staffRows = target?.staff || templateDraftStaff;
    if (staffRows.length === 0) {
      onShowToast('다운로드할 기본 템플릿 데이터가 없습니다.');
      return;
    }
    try {
      const tplExportHolidays = loadHolidaysForMonth(ym);
      await exportScheduleToXlsx(
        {
          yearMonth: ym,
          title: `${formatYearMonthLabel(ym)} 근무표`,
          status: 'draft',
          updatedAt: new Date().toISOString(),
          staff: staffRows,
        },
        {
          holidays: tplExportHolidays,
          filenamePrefix: '기본템플릿',
          sheetNameSuffix: '기본템플릿',
        }
      );
      onShowToast(`${ym} 기본 템플릿 Excel(XLSX) 파일을 다운로드했습니다.`);
    } catch {
      onShowToast('기본 템플릿 Excel(XLSX) 파일 생성 중 오류가 발생했습니다.');
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `근무표_${draft.yearMonth}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onShowToast(`${draft.yearMonth} 일정표 백업 파일을 다운로드했습니다.`);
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
      const result = await onCreateMonth({
        yearMonth: parsed.yearMonth,
        title: parsed.title,
        status: parsed.status || 'draft',
        mode: 'import',
        overwrite: true,
        staff: parsed.staff,
      });
      if (!result.ok) {
        onShowToast(result.error || '가져오기에 실패했습니다.');
      }
    } catch {
      onShowToast('JSON 파일을 읽는 중 오류가 발생했습니다.');
    }
  };

  const handleGrantAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUid = grantUid.trim();
    if (!trimmedUid) return;
    if (!VALID_UID_RE.test(trimmedUid)) {
      onShowToast('올바르지 않은 UID 형식입니다. 영문·숫자·하이픈(-)·밑줄(_)만 입력해 주세요.');
      return;
    }
    setGranting(true);
    try {
      await onGrantAdmin(
        trimmedUid,
        grantLabel.trim() || '공동 관리자',
        grantEmail.trim() || undefined
      );
      setGrantUid('');
      setGrantLabel('');
      setGrantEmail('');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '관리자 등록에 실패했습니다.');
    } finally {
      setGranting(false);
    }
  };

  const handleSaveAdminLabel = async (uid: string) => {
    const clean = editingAdminLabel.trim();
    if (!clean) {
      onShowToast('관리자 이름(메모)을 입력해 주세요.');
      return;
    }
    setSavingAdminUid(uid);
    try {
      await onUpdateAdminLabel(uid, clean);
      setEditingAdminUid(null);
      setEditingAdminLabel('');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '이름 수정에 실패했습니다.');
    } finally {
      setSavingAdminUid(null);
    }
  };

  const handleConfirmDeleteAdmin = async (uid: string) => {
    setDeletingAdminUid(uid);
    try {
      await onDeleteAdmin(uid);
      setConfirmDeleteAdminUid(null);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '공동 관리자 삭제에 실패했습니다.');
    } finally {
      setDeletingAdminUid(null);
    }
  };

  const templateDaysInMonth = templateWeekdays.length;
  const inspectedDaysInMonth = inspectTarget === 'template' ? templateDaysInMonth : daysInMonth;
  const inspectedWeekdays = inspectTarget === 'template' ? templateWeekdays : weekdays;
  const inspectedStaff = inspectCell
    ? (inspectTarget === 'template' ? templateDraftStaff : draft.staff).find(
        (s) => s.id === inspectCell.staffId
      )
    : null;
  const applyInspectedCellShift = (staffId: number, day: number, rawValue: string) => {
    if (inspectTarget === 'template') {
      applyTemplateCellShift(staffId, day, rawValue);
    } else {
      applyCellShift(staffId, day, rawValue);
    }
  };
  const activeInspectCode =
    inspectDraftCode === '__CUSTOM__' ? inspectCustomCode.trim() : inspectDraftCode;

  return (
    <div className="space-y-4">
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
                {firebaseUser.email} · 인원 {draft.staff.length}명 · {daysInMonth}일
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
              onClick={handleTogglePublishClick}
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
            {/* <button
              type="button"
              onClick={() => setShowPatternModal(true)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>패턴 자동 채우기</span>
            </button> */}
            {/* <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button> */}
            <button
              type="button"
              onClick={handleExportXlsx}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>엑셀로 다운로드</span>
            </button>
            {/* <button
              type="button"
              onClick={handleOpenSaveTemplateModal}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>템플릿 저장</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenLoadTemplateModal('main')}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>템플릿 불러오기</span>
            </button> */}
            <button
              type="button"
              onClick={handleExportJson}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>일정표 백업</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>일정표 불러오기</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={handleImportJsonFile}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteAdminUid(null);
                setEditingAdminUid(null);
                setShowAdminAccessModal(true);
              }}
              className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>공동 관리자 ({adminsList.length})</span>
              {isBootstrapAdmin && adminRequests.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold leading-none tabular-nums">
                  +{adminRequests.length}
                </span>
              )}
            </button>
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

      {/* Shift Brush Palette */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs">
              <button
                type="button"
                onClick={() => setEditMode('inspect')}
                className={`px-3 py-1.5 rounded-md font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  editMode === 'inspect' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600'
                }`}
              >
                <span>셀 개별 편집</span>
              </button>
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
            </div>
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>실행 취소 ({undoStack.length})</span>
            </button>
            {markedCells.size > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 text-orange-800 text-[11px] font-bold whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className="w-3 h-3 rounded-[2px] border-2 border-orange-600 bg-white/80 shrink-0"
                />
                <span>마지막 수정 셀</span>
              </span>
            )}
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
                    onClick={() => {
                      if (preset.code === '연차') {
                        setBrushHighlight('blue');
                      } else if (brushCode === '연차') {
                        setBrushHighlight(null);
                      }
                      setBrushCode(preset.code);
                    }}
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

              <input
                type="text"
                value={customBrushCode}
                onFocus={() => {
                  if (brushCode === '연차') {
                    setBrushHighlight(null);
                  }
                  setBrushCode('__CUSTOM__');
                }}
                onChange={(e) => {
                  if (brushCode === '연차') {
                    setBrushHighlight(null);
                  }
                  setBrushCode('__CUSTOM__');
                  setCustomBrushCode(e.target.value.slice(0, 16));
                }}
                placeholder="직접 입력 (예: 6-7)"
                className={`min-h-[36px] w-32 px-2.5 py-1 rounded-lg text-xs border focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  brushCode === '__CUSTOM__' ? 'border-indigo-600 bg-indigo-50/40' : 'border-slate-200 bg-white'
                }`}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-500 font-semibold mr-1">강조 색상:</span>
                {(
                  [
                    { key: null, label: '기본' },
                    { key: 'red', label: '빨강' },
                    { key: 'blue', label: '파랑' },
                    { key: 'slash', label: '빗금' },
                  ] as Array<{ key: ShiftHighlight; label: string }>
                ).map((hl) => (
                  <button
                    key={String(hl.key)}
                    type="button"
                    disabled={brushCode === '' || resolvedBrushCode.trim() === '연차'}
                    onClick={() => setBrushHighlight(hl.key)}
                    className={`px-2.5 py-1 rounded-md font-semibold border transition-colors whitespace-nowrap disabled:opacity-40 ${
                      resolvedBrushHighlight === hl.key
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
                    getShiftVisualStyle(parseShift(activeBrushRaw), '1조').badgeClass
                  }`}
                >
                  {activeBrushRaw ? parseShift(activeBrushRaw).label : '휴무'}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Target Workdays, Holiday Editor & Validation Summary */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-slate-700 tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
              <CalendarDays className="w-4 h-4 text-indigo-600 shrink-0" />
              월 목표 근무일수 {targetInfo.targetWorkdays}일 (기준 {targetHours}시간)
            </span>
            <span className="text-[11px] text-slate-500">
              (총 {targetInfo.totalDays}일 − 토 {targetInfo.saturdayCount} − 일 {targetInfo.sundayCount} − 평일 공휴일{' '}
              {targetInfo.weekdayHolidayCount})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {shortageSummary.staffCount > 0 && (
              <button
                type="button"
                onClick={handleAutoFillEarlyArrivals}
                title="연번 1~15번 중 기준 근무시간 미달 인원의 배정된 주간/방 셀에 빨간색 조기출근을 자동 반영합니다."
                className="min-h-[30px] px-2.5 py-1 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap"
              >
                <span>
                  조기출근 자동 보완 ({shortageSummary.staffCount}명 · {shortageSummary.totalMissing}시간 미달)
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowHolidayEditor((v) => !v)}
              className="min-h-[30px] px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>공휴일 편집 ({targetInfo.allHolidayDays.length}일)</span>
              {showHolidayEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {showHolidayEditor && (
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-600">
                평일 중 공휴일 날짜를 클릭해 켜거나 끌 수 있습니다. (주말은 자동 제외되어 중복 차감되지 않습니다.)
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetHolidays}
                  className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700"
                >
                  기본값 복원
                </button>
                <button
                  type="button"
                  onClick={handleClearHolidays}
                  className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-600"
                >
                  전체 해제
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1 tabular-nums">
              {weekdays.map((w) => {
                const isWeekend = w.dow === 0 || w.dow === 6;
                const isHol = holidays.includes(w.day);
                return (
                  <button
                    key={`hol-${w.day}`}
                    type="button"
                    disabled={isWeekend}
                    onClick={() => handleToggleHoliday(w.day)}
                    title={isWeekend ? `${w.day}일(${w.label}) - 주말 자동 제외` : `${w.day}일(${w.label}) 공휴일 토글`}
                    className={`min-w-[34px] px-1.5 py-1 rounded-md border text-[11px] font-semibold transition-colors ${
                      isWeekend
                        ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                        : isHol
                          ? 'border-rose-500 bg-rose-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-400'
                    }`}
                  >
                    {w.day}
                    <span className="text-[9px] ml-0.5 opacity-80">{w.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Editable Matrix Table */}
      <div className="bg-white rounded-2xl border border-slate-300 overflow-hidden select-none">
        <div className="matrix-scroll overflow-auto max-h-[68vh] lg:max-h-[74vh] relative">
          <table className="border-collapse text-xs whitespace-nowrap w-full tabular-nums">
            <thead className="sticky top-0 z-20 bg-slate-100 sticky-row-shadow">
              <tr>
                <th
                  rowSpan={2}
                  className="sticky left-0 z-30 bg-slate-200 border border-slate-300 px-1.5 lg:px-0.5 py-2 text-center font-bold text-slate-800 lg:text-[11px] w-[36px] min-w-[36px] lg:w-[28px] lg:min-w-[28px]"
                >
                  연번
                </th>
                <th
                  rowSpan={2}
                  className="sticky left-[36px] lg:left-[28px] z-30 bg-slate-200 border border-slate-300 px-1 lg:px-0.5 py-2 text-center font-bold text-slate-800 lg:text-[10.5px] w-[82px] min-w-[82px] max-w-[82px] lg:w-[72px] lg:min-w-[72px] lg:max-w-[72px] whitespace-nowrap sticky-col-shadow"
                >
                  성명/행도구
                </th>
                {weekdays.map((w) => {
                  const isHol = holidays.includes(w.day) && w.dow !== 0 && w.dow !== 6;
                  const color =
                    w.dow === 0 || isHol ? 'text-red-600' : w.dow === 6 ? 'text-blue-600' : 'text-slate-800';
                  return (
                    <th
                      key={`ed-d-${w.day}`}
                      title={isHol ? `${w.day}일 (공휴일)` : undefined}
                      className={`border border-slate-300 px-1 lg:px-0.5 py-1 text-center font-bold min-w-[46px] lg:min-w-[29px] lg:text-[10.5px] ${
                        isHol ? 'bg-rose-50' : 'bg-slate-100'
                      } ${color}`}
                    >
                      {w.day}
                    </th>
                  );
                })}
                <th
                  rowSpan={2}
                  title="‘야’ 제외 근무일수 (연차·휴무 제외)"
                  className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-indigo-700 bg-slate-200 min-w-[38px] lg:min-w-[28px] lg:text-[10.5px]"
                >
                  주간
                </th>
                <th
                  rowSpan={2}
                  title="‘야’ 배정 일수"
                  className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-slate-800 bg-slate-200 min-w-[38px] lg:min-w-[28px] lg:text-[10.5px]"
                >
                  야간
                </th>
                <th
                  rowSpan={2}
                  className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-slate-700 bg-slate-200 min-w-[38px] lg:min-w-[28px] lg:text-[10.5px]"
                >
                  휴무
                </th>
                <th
                  rowSpan={2}
                  className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-[#1a4388] bg-[#1a4388]/10 min-w-[38px] lg:min-w-[28px] lg:text-[10.5px]"
                >
                  연차
                </th>
                <th
                  rowSpan={2}
                  title="근무시간 = 주간 × 8 + 야간 × 9 + 연차 × 8 + 조기출근(빨간색) × 1"
                  className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-emerald-800 bg-slate-200 min-w-[46px] lg:min-w-[38px] lg:text-[10px]"
                >
                  근무시간
                </th>
              </tr>
              <tr>
                {weekdays.map((w) => {
                  const isHol = holidays.includes(w.day) && w.dow !== 0 && w.dow !== 6;
                  const color =
                    w.dow === 0 || isHol ? 'text-red-600' : w.dow === 6 ? 'text-blue-600' : 'text-slate-600';
                  return (
                    <th
                      key={`ed-w-${w.day}`}
                      className={`border border-slate-300 px-1 lg:px-0.5 py-1 text-center font-semibold text-[11px] lg:text-[10px] ${
                        isHol ? 'bg-rose-50' : 'bg-slate-100'
                      } ${color}`}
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
                const m = staffMetrics.get(staff.id) || { work: 0, day: 0, earlyDay: 0, off: 0, night: 0, leave: 0 };
                const nonNightWorkDays = m.work - m.night;
                const redCount = countRedHighlightShifts(staff.shifts, daysInMonth);
                const workHours = nonNightWorkDays * 8 + m.night * 9 + m.leave * 8 + redCount;
                const displayName = formatStaffNameWithRedCount(staff, daysInMonth);

                return (
                  <tr key={staff.id}>
                    <td className={`sticky left-0 z-10 ${groupTheme.bgHeader} border border-slate-300 px-1.5 lg:px-0.5 py-2 lg:py-1.5 text-center font-bold text-slate-800 lg:text-[11px]`}>
                      {staff.id}
                    </td>
                    <td className={`sticky left-[36px] lg:left-[28px] z-10 ${groupTheme.bgHeader} border border-slate-300 px-1 lg:px-0.5 py-1.5 text-left font-bold text-slate-900 lg:text-[11px] w-[82px] min-w-[82px] max-w-[82px] lg:w-[72px] lg:min-w-[72px] lg:max-w-[72px] sticky-col-shadow`}>
                      <div className="flex items-center justify-between gap-0.5">
                        <span
                          className="truncate max-w-[58px] lg:max-w-[52px]"
                          title={`${displayName} · 조기출근 ${redCount}회`}
                        >
                          {displayName}
                        </span>
                        <div className="flex items-center shrink-0">
                          {/* <button
                            type="button"
                            title="이 직원 패턴 채우기"
                            onClick={() => {
                              setPatternStaffId(staff.id);
                              setShowPatternModal(true);
                            }}
                            className="p-1 rounded hover:bg-black/10 text-slate-700"
                          >
                            <Repeat className="w-3 h-3" />
                          </button> */}
                          <button
                            type="button"
                            title="이 행 모두 휴무로 비우기"
                            onClick={() => handleClearRow(staff.id, getStaffBaseName(staff.name))}
                            className="p-0.5 rounded hover:bg-black/10 text-slate-700"
                          >
                            <Eraser className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </td>

                    {weekdays.map((w) => {
                      const rawShift = (staff.shifts[w.day - 1] ?? '').trim();
                      const isMarked = markedCells.has(`${staff.id}:${w.day}`);
                      const parsed = parseShift(rawShift);
                      const style = getShiftVisualStyle(parsed, staff.group);
                      const isDarkCell = !parsed.isOff && (parsed.highlight === 'red' || parsed.highlight === 'blue');
                      const cellBg = parsed.isOff
                        ? parsed.label === '지정휴무'
                          ? 'bg-[#d9f2b4]'
                          : `${groupTheme.bgCell} text-slate-400`
                        : style.cellClass;

                      return (
                        <td
                          key={`ed-${staff.id}-${w.day}`}
                          title={isMarked ? '수정한 셀' : undefined}
                          onMouseDown={() => {
                            if (editMode === 'brush') {
                              isPaintingRef.current = true;
                              applyCellShift(staff.id, w.day, activeBrushRaw);
                            } else {
                              if (parsed.isOff) {
                                setInspectDraftCode('');
                                setInspectCustomCode('');
                                setInspectDraftHighlight(null);
                              } else if (
                                SHIFT_PRESETS.some((p) => p.code !== '' && p.code === parsed.label) ||
                                customShiftCodes.includes(parsed.label)
                              ) {
                                setInspectDraftCode(parsed.label);
                                setInspectCustomCode('');
                                setInspectDraftHighlight(parsed.highlight);
                              } else {
                                setInspectDraftCode('__CUSTOM__');
                                setInspectCustomCode(parsed.label);
                                setInspectDraftHighlight(parsed.highlight);
                              }
                              setInspectTarget('main');
                              setInspectCell({ staffId: staff.id, day: w.day });
                            }
                          }}
                          onMouseEnter={() => {
                            if (editMode === 'brush' && isPaintingRef.current) {
                              applyCellShift(staff.id, w.day, activeBrushRaw);
                            }
                          }}
                          className={`border border-slate-300 p-[1px] text-center lg:text-[9.5px] xl:text-[10.5px] lg:tracking-tighter cursor-pointer transition-opacity hover:opacity-80 ${cellBg}`}
                        >
                          <div
                            className={`flex items-center justify-center w-full min-h-[1.75rem] lg:min-h-[1.4rem] px-0.5 rounded-[2px] border-2 ${
                              isMarked
                                ? isDarkCell
                                  ? 'border-amber-300'
                                  : 'border-orange-600'
                                : 'border-transparent'
                            }`}
                          >
                            {parsed.isOff ? '' : parsed.label}
                          </div>
                        </td>
                      );
                    })}

                    <td
                      title={`주간(‘야’ 제외 근무) ${nonNightWorkDays}일`}
                      className="border border-slate-300 px-1.5 lg:px-0.5 py-2 lg:py-1.5 text-center font-bold text-indigo-700 bg-slate-50 lg:text-[10.5px]"
                    >
                      {nonNightWorkDays}
                    </td>
                    <td
                      title={`야간(‘야’) ${m.night}일`}
                      className="border border-slate-300 px-1.5 lg:px-0.5 py-2 lg:py-1.5 text-center font-bold text-slate-800 bg-slate-50 lg:text-[10.5px]"
                    >
                      {m.night}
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
                    <td
                      title={`주간 ${nonNightWorkDays} × 8 + 야간 ${m.night} × 9 + 연차 ${m.leave} × 8 + 조기출근 ${redCount} = ${workHours}시간${
                        staff.id >= 1 && staff.id <= 15 && workHours < targetHours
                          ? ` (기준 ${targetHours}시간 대비 ${targetHours - workHours}시간 미달)`
                          : ''
                      }`}
                      className={`border border-slate-300 px-1.5 lg:px-0.5 py-2 lg:py-1.5 text-center font-bold lg:text-[10.5px] ${
                        staff.id >= 1 && staff.id <= 15 && workHours < targetHours
                          ? 'text-rose-700 bg-rose-50'
                          : 'text-emerald-800 bg-emerald-50/70'
                      }`}
                    >
                      {workHours}
                    </td>
                  </tr>
                );
              })}

            </tbody>
            <tfoot className="sticky bottom-0 z-10 font-bold text-slate-700">
              <tr className="bg-slate-100">
                <td
                  colSpan={2}
                  title="야간 제외 근무 인원 (연차 제외)"
                  className="sticky left-0 z-20 bg-slate-200 border border-slate-300 px-2 lg:px-1 py-1 text-center lg:text-[10.5px] sticky-col-shadow"
                >
                  주간 인원
                </td>
                {dailyTotals.map((t, idx) => {
                  const dayCount = t.working - t.night;
                  return (
                    <td
                      key={`tot-day-${idx}`}
                      title={`${idx + 1}일 주간 인원 ${dayCount}명 (연차 제외)`}
                      className="border border-slate-300 px-0.5 py-1 text-center text-[10.5px] lg:text-[9.5px] bg-slate-100 text-slate-900 font-bold"
                    >
                      {dayCount}
                    </td>
                  );
                })}
                <td
                  colSpan={5}
                  rowSpan={2}
                  title="근무시간 = 주간 × 8 + 야간 × 9 + 연차 × 8 + 조기출근(빨간색) × 1"
                  className="border border-slate-300 bg-slate-200 px-1 py-1.5 text-center text-[10px] lg:text-[9px] text-slate-600 align-middle"
                >
                  주8·야9·연8·조기+1
                </td>
              </tr>
              <tr className="bg-indigo-50/70">
                <td
                  colSpan={2}
                  title="야간 근무 인원 (연차 제외)"
                  className="sticky left-0 z-20 bg-indigo-100 border border-slate-300 px-2 lg:px-1 py-1 text-center lg:text-[10.5px] text-indigo-900 sticky-col-shadow"
                >
                  야간 인원
                </td>
                {dailyTotals.map((t, idx) => (
                  <td
                    key={`tot-night-${idx}`}
                    title={`${idx + 1}일 야간 인원 ${t.night}명 (연차 제외)`}
                    className="border border-slate-300 px-0.5 py-1 text-center text-[10.5px] lg:text-[9.5px] bg-indigo-50/70 text-indigo-700 font-bold"
                  >
                    {t.night}
                  </td>
                ))}
              </tr>
            </tfoot>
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
            onSubmit={handleCreateMonthSubmit}
            className="bg-white w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xl"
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

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">휴가 관리</span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    loadingAnnualLeaves
                      ? 'bg-slate-100 text-slate-500'
                      : savedAnnualLeaveTotalDays > 0 || savedDesignatedOffTotalDays > 0
                        ? 'bg-[#1a4388] text-white'
                        : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {loadingAnnualLeaves
                    ? '불러오는 중...'
                    : savedAnnualLeaveTotalDays > 0 || savedDesignatedOffTotalDays > 0
                      ? `${savedVacationStaffCount}명 · 연차 ${savedAnnualLeaveTotalDays}일 · 지정휴무 ${savedDesignatedOffTotalDays}일`
                      : '등록된 휴가 없음'}
                </span>
              </div>
              <button
                type="button"
                disabled={loadingAnnualLeaves}
                onClick={handleOpenAnnualLeaveModal}
                className="w-full min-h-[42px] px-3.5 py-2.5 rounded-xl border border-[#1a4388]/30 bg-[#1a4388]/5 hover:bg-[#1a4388]/10 text-[#1a4388] text-xs font-bold flex items-center justify-between gap-2 transition-colors disabled:opacity-60"
              >
                <span className="inline-flex items-center gap-2">
                  <CalendarDays className="w-4 h-4 shrink-0" />
                  <span>
                    {newYear}년 {newMonth}월 휴가 관리
                  </span>
                </span>
                <span className="text-[11px] font-semibold underline underline-offset-2 shrink-0">
                  {savedAnnualLeaveTotalDays > 0 || savedDesignatedOffTotalDays > 0 ? '수정하기' : '입력하기'}
                </span>
              </button>
              <p className="text-[10.5px] text-slate-500">
                저장한 <span className="font-semibold text-[#1a4388]">연차</span>는 남색으로 표시되어 총 근무일에서 차감되고,{' '}
                <span className="font-semibold text-emerald-800">지정휴무</span>는 연두색 배경(글자 없음)으로 표시되며 일반 휴무와 동일하게 계산됩니다.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">초기 편성 방식</label>
              <div className="grid grid-cols-1 gap-2">
                {(
                  [
                    {
                      value: 'blank',
                      title: '기본 템플릿 생성',
                      desc: '자동 생성과 같은 형태로 만들되 연차는 미반영(규칙대로 ‘주’·‘야’ 배정)하고, 방 번호(1-2, 10-11 등)는 모두 ‘주’로 바꿔 생성합니다.',
                    },
                    {
                      value: 'generate',
                      title: '근무표 생성',
                      desc: '저장된 기본 템플릿의 ‘주’(빨강 포함)에 월별 로테이션 메인 호실·22·23번 규칙으로 방을 배정합니다. (‘야’·휴무 유지, 연차·지정휴무 반영)',
                    },
                    {
                      value: 'auto',
                      title: '자동 생성',
                      desc: '저장된 연차(파랑·근무일 차감)와 지정휴무(연두색 배경·일반 휴무 동일)를 먼저 반영한 뒤 직전 월 순환 패턴·호실 분기 규칙으로 자동 생성합니다.',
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
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="createMode"
                          checked={createMode === opt.value}
                          onChange={() => setCreateMode(opt.value)}
                        />
                        <span className="text-xs font-bold text-slate-900">{opt.title}</span>
                      </div>
                      {opt.value === 'blank' && !loadingBaseTemplate && savedBaseTemplate && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleOpenBaseTemplateModal();
                          }}
                          className="text-[11px] font-semibold text-[#1a4388] hover:text-indigo-700 underline underline-offset-2 shrink-0"
                        >
                          수정하기
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 pl-5">{opt.desc}</p>
                  </label>
                ))}
              </div>
            </div>

            {createMode === 'generate' && (
              <div
                className={`p-3 rounded-xl border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                  loadingBaseTemplate
                    ? 'bg-slate-50 border-slate-200 text-slate-600'
                    : savedBaseTemplate
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <span className="font-semibold">
                  {loadingBaseTemplate
                    ? '저장된 기본 템플릿 확인 중...'
                    : savedBaseTemplate
                      ? `${newYear}년 ${newMonth}월 기본 템플릿(${savedBaseTemplate.staff.length}명) 기준으로 메인 호실을 월별 로테이션 배정합니다.`
                      : `${newYear}년 ${newMonth}월 기본 템플릿이 아직 없습니다. 먼저 '기본 템플릿 생성'을 실행해 주세요.`}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {!loadingBaseTemplate && savedBaseTemplate && (
                    <button
                      type="button"
                      onClick={() => handleExportBaseTemplateXlsx(savedBaseTemplate)}
                      className="text-[11px] font-bold text-emerald-800 hover:text-emerald-900 underline underline-offset-2 whitespace-nowrap"
                    >
                      엑셀 다운로드
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      handleOpenLoadTemplateModal('main');
                    }}
                    className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 underline underline-offset-2 whitespace-nowrap"
                  >
                    월별 템플릿 관리
                  </button>
                </div>
              </div>
            )}

            {(createMode === 'auto' || createMode === 'blank') && (() => {
              const targetYm = `${newYear}-${String(newMonth).padStart(2, '0')}`;
              const prevYm = getPreviousYearMonth(targetYm);
              const hasExactPrev = months.some((m) => m.yearMonth === prevYm);
              const targetHolidays = loadHolidaysForMonth(targetYm);
              const targetCalc = computeMonthlyTargetInfo(targetYm, targetHolidays);
              const flexNeeded = targetCalc.totalDays * 4;
              const isAutoLike = createMode === 'auto';
              const flexLeaveDays = isAutoLike
                ? [18, 19, 20, 21, 22, 23].reduce(
                    (sum, id) => sum + (annualLeaveMap[id]?.length || 0),
                    0
                  )
                : 0;
              const flexCapacity = Math.max(0, 6 * targetCalc.targetWorkdays - flexLeaveDays);
              const shortDays = Math.max(0, flexNeeded - flexCapacity);
              return (
                <div className="space-y-2 p-3 rounded-xl bg-indigo-50/60 border border-indigo-200 text-[11px] text-indigo-950">
                  <div className="font-bold flex items-center justify-between gap-2">
                    <span>
                      전월 연계 기준: {formatYearMonthLabel(prevYm)}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                        hasExactPrev ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {hasExactPrev ? '직전 월 감지됨' : '직전 월 없음(대체 월 선택)'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 px-2 py-1.5 rounded-lg bg-white/80 border border-indigo-100 text-[10.5px]">
                    <span className="font-bold text-indigo-900">
                      최대 근무일수: <strong className="text-indigo-700">{targetCalc.targetWorkdays}일</strong>
                      {isAutoLike && savedAnnualLeaveTotalDays > 0
                        ? ' (개인 연차 차감)'
                        : createMode === 'blank'
                          ? ' (연차 미반영)'
                          : ''}
                    </span>
                    <span className="text-slate-600">
                      ({targetCalc.totalDays}일 − 토{targetCalc.saturdayCount}·일{targetCalc.sundayCount}·공휴일{targetCalc.weekdayHolidayCount}
                      {targetCalc.allHolidayDays.length > 0 ? `: ${targetCalc.allHolidayDays.join(', ')}일` : ''})
                    </span>
                  </div>
                  {/* <p className="text-indigo-900/80 leading-relaxed">
                    1~5조 [호실·호실·야·휴무·휴무] 1일씩 순차 지연 · 야간전담 16·17 · 18~23번은 최대 {targetCalc.targetWorkdays}일(연차 차감) 기준(2~3근 1휴) ·
                    22·23 동시근무 시 &lsquo;9-12-14&rsquo;(타인 &lsquo;8-9&rsquo;→&lsquo;8&rsquo;), 단독 &lsquo;12-14&rsquo;(타 근무자 1명 &lsquo;12-14&rsquo; 추가)
                  </p> */}
                  {shortDays > 0 && (
                    <div className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[10.5px]">
                      18~23번 상한(연차 차감 후 총 {flexCapacity}일) 우선 적용 시 주간 최소 10명(필요 {flexNeeded}일) 대비 {shortDays}일은 주간 9명 이하로 편성될 수 있습니다.
                    </div>
                  )}
                  {!hasExactPrev && (
                    <select
                      value={copySourceYm}
                      onChange={(e) => setCopySourceYm(e.target.value)}
                      className="w-full min-h-[38px] px-2.5 py-1.5 border border-indigo-200 bg-white rounded-lg text-xs"
                    >
                      {months.map((m) => (
                        <option key={m.yearMonth} value={m.yearMonth}>
                          대체 기준: {formatYearMonthLabel(m.yearMonth)} ({m.staffCount}명)
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })()}

            {createMode !== 'blank' ? (
              <>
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

                {months.some((m) => m.yearMonth === `${newYear}-${String(newMonth).padStart(2, '0')}`) && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-900">
                    이미 {newYear}년 {newMonth}월 근무표가 있습니다. 생성하기를 누르면 기존 데이터를 삭제하고 새로 생성합니다.
                  </div>
                )}
              </>
            ) : (
              <div className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200 text-[11px] font-semibold text-indigo-900">
                {savedBaseTemplate
                  ? `이미 ${newYear}년 ${newMonth}월 기본 템플릿이 있습니다. 생성하면 기존 기본 템플릿만 덮어쓰고 별도 창으로 열리며, 현재 근무표는 그대로 유지됩니다.`
                  : `기본 템플릿은 근무표와 별도로 저장되며, 생성 즉시 별도 창에서 확인·수정·엑셀 다운로드할 수 있습니다.`}
              </div>
            )}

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

      {/* Vacation Manager Modal (휴가 관리) */}
      {showAnnualLeaveModal && (() => {
        const leaveWeekdays = getMonthWeekdays(targetCreateYm);
        const leaveHolidays = loadHolidaysForMonth(targetCreateYm);
        const leaveTargetCalc = computeMonthlyTargetInfo(targetCreateYm, leaveHolidays);
        const sortedRoster = [...draft.staff].sort((a, b) => a.id - b.id);
        const draftLeaveTotalDays = Object.values(annualLeaveDraft).reduce((s, arr) => s + arr.length, 0);
        const draftLeaveStaffCount = Object.values(annualLeaveDraft).filter((arr) => arr.length > 0).length;
        const draftOffTotalDays = Object.values(designatedOffDraft).reduce((s, arr) => s + arr.length, 0);
        const draftOffStaffCount = Object.values(designatedOffDraft).filter((arr) => arr.length > 0).length;
        const pickerCurrentState: 'leave' | 'off' | 'clear' = vacationPickerCell
          ? (annualLeaveDraft[vacationPickerCell.staffId] || []).includes(vacationPickerCell.day)
            ? 'leave'
            : (designatedOffDraft[vacationPickerCell.staffId] || []).includes(vacationPickerCell.day)
              ? 'off'
              : 'clear'
          : 'clear';
        const dropdownWidth = 140;
        const dropdownEstHeight = 128;
        const dropdownStyle = vacationPickerCell
          ? (() => {
              const r = vacationPickerCell.rect;
              const openUp = window.innerHeight - r.bottom < dropdownEstHeight + 12 && r.top > dropdownEstHeight + 12;
              const top = openUp
                ? Math.max(8, r.top - dropdownEstHeight - 2)
                : Math.min(window.innerHeight - dropdownEstHeight - 8, r.bottom + 2);
              const left = Math.max(
                8,
                Math.min(r.left + r.width / 2 - dropdownWidth / 2, window.innerWidth - dropdownWidth - 8)
              );
              return { top, left, width: dropdownWidth };
            })()
          : null;

        return (
          <div
            className="fixed inset-0 z-[60] bg-slate-950/60 flex items-center justify-center p-2 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !savingAnnualLeaves && !vacationPickerCell) {
                setShowAnnualLeaveModal(false);
              }
            }}
          >
            <div className="bg-white w-full max-w-[1440px] max-h-[92vh] rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                    <CalendarDays className="w-4 h-4 text-[#1a4388] shrink-0" />
                    <span>
                      {newYear}년 {newMonth}월 휴가 관리
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    셀을 클릭하여 <strong className="text-[#1a4388]">연차 지정</strong>,{' '}
                    <strong className="text-emerald-800">휴무일 지정</strong>, <strong>초기화</strong> 중 선택하세요. (월 기준 근무일수 {leaveTargetCalc.targetWorkdays}일 · 연차만 근무일에서 차감)
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingAnnualLeaves}
                  onClick={() => {
                    setVacationPickerCell(null);
                    setShowAnnualLeaveModal(false);
                  }}
                  className="p-2 rounded-full hover:bg-slate-200 text-slate-500 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {annualLeaveError && (
                <div className="mx-4 mt-2.5 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                  {annualLeaveError}
                </div>
              )}

              <div
                className="flex-1 overflow-auto p-2 sm:p-3"
                onScroll={() => {
                  if (vacationPickerCell) setVacationPickerCell(null);
                }}
              >
                <table className="w-full border-collapse text-[11px] select-none">
                  <thead className="sticky top-0 z-20">
                    <tr>
                      <th
                        rowSpan={2}
                        className="sticky left-0 z-30 border border-slate-300 bg-slate-200 px-1.5 py-1 text-center font-bold text-slate-800 min-w-[32px]"
                      >
                        연번
                      </th>
                      <th
                        rowSpan={2}
                        className="sticky left-[32px] z-30 border border-slate-300 bg-slate-200 px-1.5 py-1 text-center font-bold text-slate-800 min-w-[68px]"
                      >
                        성명
                      </th>
                      {leaveWeekdays.map((w) => {
                        const isHol = leaveHolidays.includes(w.day) && w.dow !== 0 && w.dow !== 6;
                        const headerColor =
                          w.dow === 0 || isHol
                            ? 'text-red-600 bg-red-50'
                            : w.dow === 6
                              ? 'text-blue-600 bg-blue-50'
                              : 'text-slate-800 bg-slate-100';
                        return (
                          <th
                            key={`lh-d-${w.day}`}
                            className={`border border-slate-300 px-0.5 py-1 text-center font-bold min-w-[36px] ${headerColor}`}
                          >
                            {w.day}
                          </th>
                        );
                      })}
                      <th
                        rowSpan={2}
                        className="border border-slate-300 bg-[#1a4388]/10 px-1.5 py-1 text-center font-bold text-[#1a4388] min-w-[38px]"
                      >
                        연차
                      </th>
                      <th
                        rowSpan={2}
                        title="일반 휴무와 동일하게 집계되며 총 근무일에서는 차감되지 않습니다."
                        className="border border-slate-300 bg-[#d9f2b4]/70 px-1.5 py-1 text-center font-bold text-emerald-950 min-w-[46px]"
                      >
                        지정휴무
                      </th>
                      <th
                        rowSpan={2}
                        title="기준 근무일수에서 연차만 뺀 목표 근무일수"
                        className="border border-slate-300 bg-emerald-50 px-1.5 py-1 text-center font-bold text-emerald-800 min-w-[42px]"
                      >
                        근무일
                      </th>
                    </tr>
                    <tr>
                      {leaveWeekdays.map((w) => {
                        const isHol = leaveHolidays.includes(w.day) && w.dow !== 0 && w.dow !== 6;
                        const subColor =
                          w.dow === 0 || isHol
                            ? 'text-red-600 bg-red-50'
                            : w.dow === 6
                              ? 'text-blue-600 bg-blue-50'
                              : 'text-slate-600 bg-slate-100';
                        return (
                          <th
                            key={`lh-w-${w.day}`}
                            className={`border border-slate-300 px-0.5 py-0.5 text-center text-[10px] font-medium ${subColor}`}
                          >
                            {w.label}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedRoster.map((staff) => {
                      const groupTheme = getGroupTheme(staff.group);
                      const leaveDaysForStaff = annualLeaveDraft[staff.id] || [];
                      const offDaysForStaff = designatedOffDraft[staff.id] || [];
                      const leaveSet = new Set(leaveDaysForStaff);
                      const offSet = new Set(offDaysForStaff);
                      const leaveCount = leaveDaysForStaff.length;
                      const offCount = offDaysForStaff.length;
                      const personalWorkTarget = Math.max(0, leaveTargetCalc.targetWorkdays - leaveCount);

                      return (
                        <tr key={`lr-${staff.id}`}>
                          <td
                            className={`sticky left-0 z-10 border border-slate-300 ${groupTheme.bgHeader} px-1 py-1.5 text-center font-bold text-slate-800`}
                          >
                            {staff.id}
                          </td>
                          <td
                            className={`sticky left-[32px] z-10 border border-slate-300 ${groupTheme.bgHeader} px-1.5 py-1.5 font-bold text-slate-900 whitespace-nowrap`}
                          >
                            {getStaffBaseName(staff.name)}
                          </td>
                          {leaveWeekdays.map((w) => {
                            const isLeave = leaveSet.has(w.day);
                            const isOff = !isLeave && offSet.has(w.day);
                            const isHol = leaveHolidays.includes(w.day) && w.dow !== 0 && w.dow !== 6;
                            const idleBg =
                              w.dow === 0 || isHol
                                ? 'bg-red-50/40 hover:bg-red-100/60'
                                : w.dow === 6
                                  ? 'bg-blue-50/40 hover:bg-blue-100/60'
                                  : 'bg-white hover:bg-indigo-50';

                            const isPickerOpen =
                              vacationPickerCell?.staffId === staff.id &&
                              vacationPickerCell?.day === w.day;

                            return (
                              <td
                                key={`lc-${staff.id}-${w.day}`}
                                className="border border-slate-300 p-0 text-center"
                              >
                                <button
                                  type="button"
                                  aria-haspopup="listbox"
                                  aria-expanded={isPickerOpen}
                                  onClick={(e) => {
                                    const r = e.currentTarget.getBoundingClientRect();
                                    setVacationPickerCell((prev) =>
                                      prev && prev.staffId === staff.id && prev.day === w.day
                                        ? null
                                        : {
                                            staffId: staff.id,
                                            day: w.day,
                                            rect: {
                                              top: r.top,
                                              bottom: r.bottom,
                                              left: r.left,
                                              width: r.width,
                                            },
                                          }
                                    );
                                  }}
                                  title={`${getStaffBaseName(staff.name)} · ${w.day}일 (${w.label}) 클릭하여 지정`}
                                  className={`w-full min-w-[36px] h-[30px] text-[9.5px] leading-none tracking-tight transition-colors flex items-center justify-center whitespace-nowrap ${
                                    isLeave
                                      ? 'bg-[#1a4388] text-white font-bold hover:bg-[#15366e]'
                                      : isOff
                                        ? 'bg-[#d9f2b4] text-emerald-950 font-bold hover:bg-[#cbe99e]'
                                        : idleBg
                                  } ${isPickerOpen ? 'ring-2 ring-inset ring-indigo-500 relative z-10' : ''}`}
                                >
                                  {isLeave ? '연차' : isOff ? '지정휴무' : ''}
                                </button>
                              </td>
                            );
                          })}
                          <td
                            className={`border border-slate-300 px-1 py-1.5 text-center font-bold tabular-nums ${
                              leaveCount > 0 ? 'bg-[#1a4388]/10 text-[#1a4388]' : 'bg-slate-50 text-slate-400'
                            }`}
                          >
                            {leaveCount}
                          </td>
                          <td
                            className={`border border-slate-300 px-1 py-1.5 text-center font-bold tabular-nums ${
                              offCount > 0 ? 'bg-[#d9f2b4]/60 text-emerald-950' : 'bg-slate-50 text-slate-400'
                            }`}
                          >
                            {offCount}
                          </td>
                          <td className="border border-slate-300 bg-emerald-50/60 px-1 py-1.5 text-center font-bold text-emerald-800 tabular-nums">
                            {personalWorkTarget}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    연차:{' '}
                    <span className="font-bold text-[#1a4388] tabular-nums">
                      {draftLeaveStaffCount}명 · {draftLeaveTotalDays}일
                    </span>
                  </span>
                  <span>
                    지정휴무:{' '}
                    <span className="font-bold text-emerald-900 bg-[#d9f2b4] px-1.5 py-0.5 rounded tabular-nums">
                      {draftOffStaffCount}명 · {draftOffTotalDays}일
                    </span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingAnnualLeaves || (draftLeaveTotalDays === 0 && draftOffTotalDays === 0)}
                    onClick={() => {
                      setAnnualLeaveDraft({});
                      setDesignatedOffDraft({});
                    }}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 disabled:opacity-40"
                  >
                    전체 비우기
                  </button>
                  <button
                    type="button"
                    disabled={savingAnnualLeaves}
                    onClick={() => {
                      setVacationPickerCell(null);
                      setShowAnnualLeaveModal(false);
                    }}
                    className="min-h-[38px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    disabled={savingAnnualLeaves}
                    onClick={handleSaveAnnualLeaves}
                    className="min-h-[38px] px-5 rounded-xl bg-[#1a4388] hover:bg-[#15366e] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingAnnualLeaves ? '저장 중...' : '저장'}</span>
                  </button>
                </div>
              </div>
            </div>

            {vacationPickerCell && dropdownStyle && (
              <>
                <div
                  className="fixed inset-0 z-[65]"
                  onClick={() => setVacationPickerCell(null)}
                />
                <div
                  role="listbox"
                  aria-label="휴가 지정 선택"
                  style={dropdownStyle}
                  className="fixed z-[70] bg-white rounded-xl border border-slate-200 shadow-xl py-1 overflow-hidden"
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={pickerCurrentState === 'leave'}
                    onClick={() =>
                      handleApplyVacationCellChoice(
                        vacationPickerCell.staffId,
                        vacationPickerCell.day,
                        'leave'
                      )
                    }
                    className={`w-full px-3 py-2 text-left text-xs font-bold flex items-center justify-between gap-2 transition-colors ${
                      pickerCurrentState === 'leave'
                        ? 'bg-[#1a4388]/10 text-[#1a4388]'
                        : 'text-slate-800 hover:bg-[#1a4388]/5'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <span className="w-3 h-3 rounded-sm bg-[#1a4388] shrink-0" />
                      <span>연차 지정</span>
                    </span>
                    {pickerCurrentState === 'leave' && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                  <button
                    type="button"
                    role="option"
                    aria-selected={pickerCurrentState === 'off'}
                    onClick={() =>
                      handleApplyVacationCellChoice(
                        vacationPickerCell.staffId,
                        vacationPickerCell.day,
                        'off'
                      )
                    }
                    className={`w-full px-3 py-2 text-left text-xs font-bold flex items-center justify-between gap-2 transition-colors ${
                      pickerCurrentState === 'off'
                        ? 'bg-[#d9f2b4]/70 text-emerald-950'
                        : 'text-slate-800 hover:bg-[#d9f2b4]/40'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <span className="w-3 h-3 rounded-sm bg-[#d9f2b4] border border-lime-500 shrink-0" />
                      <span>휴무일 지정</span>
                    </span>
                    {pickerCurrentState === 'off' && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    role="option"
                    aria-selected={pickerCurrentState === 'clear'}
                    onClick={() =>
                      handleApplyVacationCellChoice(
                        vacationPickerCell.staffId,
                        vacationPickerCell.day,
                        'clear'
                      )
                    }
                    className={`w-full px-3 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                      pickerCurrentState === 'clear'
                        ? 'bg-slate-100 text-slate-900'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <span className="w-3 h-3 rounded-sm bg-white border border-slate-300 shrink-0" />
                      <span>초기화</span>
                    </span>
                    {pickerCurrentState === 'clear' && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* Base Template Editor Modal (기본 템플릿 수정) */}
      {showBaseTemplateModal && (() => {
        const tplHolidays = loadHolidaysForMonth(templateTargetYm);
        const tplFilteredStaff =
          templateGroupFilter === 'ALL'
            ? templateDraftStaff
            : templateDraftStaff.filter((s) => s.group === templateGroupFilter);

        const tplTotals = templateWeekdays.map(() => ({ working: 0, day: 0, night: 0, unit: 0 }));
        const tplMetrics = new Map<
          number,
          { work: number; day: number; earlyDay: number; off: number; night: number; leave: number }
        >();
        templateDraftStaff.forEach((s) => {
          let work = 0;
          let day = 0;
          let earlyDay = 0;
          let off = 0;
          let night = 0;
          let leave = 0;
          for (let i = 0; i < templateDaysInMonth; i++) {
            const p = parseShift(s.shifts[i]);
            if (p.isOff) {
              off++;
            } else if (isPersonalLeaveShift(p)) {
              leave++;
            } else {
              work++;
              tplTotals[i].working++;
              if (p.label === '야') {
                night++;
                tplTotals[i].night++;
              } else if (p.label === '주') {
                day++;
                if (p.highlight === 'red') earlyDay++;
                tplTotals[i].day++;
              } else {
                tplTotals[i].unit++;
              }
            }
          }
          tplMetrics.set(s.id, { work, day, earlyDay, off, night, leave });
        });

        const closeTemplateModal = () => {
          if (savingBaseTemplate) return;
          if (inspectTarget === 'template') {
            setInspectCell(null);
            setInspectTarget('main');
          }
          setShowBaseTemplateModal(false);
        };

        return (
          <div
            className="fixed inset-0 z-[60] bg-slate-950/60 flex items-center justify-center p-2 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !inspectCell) {
                closeTemplateModal();
              }
            }}
          >
            <div className="bg-white w-full max-w-[1440px] max-h-[92vh] rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50 shrink-0">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                    <FileSpreadsheet className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span>
                      {formatYearMonthLabel(templateTargetYm)} 기본 템플릿 수정
                    </span>
                    {templateDirty && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200">
                        미저장 변경
                      </span>
                    )}
                  </h3>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    근무표 편집과 동일한 방식으로 <strong>셀 개별 편집</strong> 또는 <strong>빠른 찍기(드래그)</strong>로 기본 템플릿을 수정한 뒤 저장하세요.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingBaseTemplate}
                  onClick={closeTemplateModal}
                  className="p-2 rounded-full hover:bg-slate-200 text-slate-500 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {baseTemplateError && (
                <div className="mx-4 mt-2.5 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold shrink-0">
                  {baseTemplateError}
                </div>
              )}

              {/* Same mode toggle / undo / group filter / brush palette as main editor */}
              <div className="px-3.5 py-2.5 border-b border-slate-200 bg-white space-y-2.5 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs">
                      <button
                        type="button"
                        onClick={() => setTemplateEditMode('inspect')}
                        className={`px-3 py-1.5 rounded-md font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                          templateEditMode === 'inspect'
                            ? 'bg-white text-indigo-600 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        <span>셀 개별 편집</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTemplateEditMode('brush')}
                        className={`px-3 py-1.5 rounded-md font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                          templateEditMode === 'brush'
                            ? 'bg-white text-indigo-600 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        <Paintbrush className="w-3.5 h-3.5" />
                        <span>빠른 찍기(드래그)</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleTemplateUndo}
                      disabled={templateUndoStack.length === 0}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>실행 취소 ({templateUndoStack.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportBaseTemplateXlsx()}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>엑셀로 다운로드</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenLoadTemplateModal('templateEditor')}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>다른 월 템플릿 불러오기</span>
                    </button>
                    {templateMarkedCells.size > 0 && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 text-orange-800 text-[11px] font-bold whitespace-nowrap">
                        <span
                          aria-hidden="true"
                          className="w-3 h-3 rounded-[2px] border-2 border-orange-600 bg-white/80 shrink-0"
                        />
                        <span>마지막 수정 셀</span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setTemplateGroupFilter('ALL')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap ${
                        templateGroupFilter === 'ALL'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      전체
                    </button>
                    {STAFF_GROUPS.map((grp) => (
                      <button
                        key={`tpl-grp-${grp}`}
                        type="button"
                        onClick={() => setTemplateGroupFilter(grp)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap ${
                          templateGroupFilter === grp
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {grp}
                      </button>
                    ))}
                  </div>
                </div>

                {templateEditMode === 'brush' && (
                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {SHIFT_PRESETS.map((preset) => {
                        const active = brushCode === preset.code;
                        return (
                          <button
                            key={`tpl-preset-${preset.label}`}
                            type="button"
                            onClick={() => {
                              if (preset.code === '연차') {
                                setBrushHighlight('blue');
                              } else if (brushCode === '연차') {
                                setBrushHighlight(null);
                              }
                              setBrushCode(preset.code);
                            }}
                            className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap ${
                              active
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                      <input
                        type="text"
                        value={customBrushCode}
                        onFocus={() => {
                          if (brushCode === '연차') setBrushHighlight(null);
                          setBrushCode('__CUSTOM__');
                        }}
                        onChange={(e) => {
                          if (brushCode === '연차') setBrushHighlight(null);
                          setBrushCode('__CUSTOM__');
                          setCustomBrushCode(e.target.value.slice(0, 16));
                        }}
                        placeholder="직접 입력 (예: 6-7)"
                        className={`min-h-[34px] w-32 px-2.5 py-1 rounded-lg text-xs border focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                          brushCode === '__CUSTOM__'
                            ? 'border-indigo-600 bg-indigo-50/40'
                            : 'border-slate-200 bg-white'
                        }`}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-slate-500 font-semibold mr-1">강조 색상:</span>
                        {(
                          [
                            { key: null, label: '기본' },
                            { key: 'red', label: '빨강' },
                            { key: 'blue', label: '파랑' },
                            { key: 'slash', label: '빗금' },
                          ] as Array<{ key: ShiftHighlight; label: string }>
                        ).map((hl) => (
                          <button
                            key={`tpl-hl-${String(hl.key)}`}
                            type="button"
                            disabled={brushCode === '' || resolvedBrushCode.trim() === '연차'}
                            onClick={() => setBrushHighlight(hl.key)}
                            className={`px-2.5 py-1 rounded-md font-semibold border transition-colors whitespace-nowrap disabled:opacity-40 ${
                              resolvedBrushHighlight === hl.key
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
                            getShiftVisualStyle(parseShift(activeBrushRaw), '1조').badgeClass
                          }`}
                        >
                          {activeBrushRaw ? parseShift(activeBrushRaw).label : '휴무'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Scrollable template grid */}
              <div className="flex-1 overflow-auto">
                <table className="w-full border-collapse text-xs lg:text-[11px] select-none min-w-max lg:min-w-0 lg:table-fixed">
                  <thead>
                    <tr>
                      <th
                        rowSpan={2}
                        className="sticky left-0 z-20 bg-slate-100 border border-slate-300 px-1.5 lg:px-0.5 py-2 text-center font-bold text-slate-700 min-w-[36px] lg:min-w-[28px] lg:w-[28px]"
                      >
                        연번
                      </th>
                      <th
                        rowSpan={2}
                        className="sticky left-[36px] lg:left-[28px] z-20 bg-slate-100 border border-slate-300 px-2 lg:px-1 py-2 text-left font-bold text-slate-700 min-w-[84px] lg:min-w-[66px] lg:w-[66px] sticky-col-shadow"
                      >
                        성명
                      </th>
                      {templateWeekdays.map((w) => {
                        const isHol = tplHolidays.includes(w.day) && w.dow !== 0 && w.dow !== 6;
                        const color =
                          w.dow === 0 || isHol
                            ? 'text-red-600'
                            : w.dow === 6
                              ? 'text-blue-600'
                              : 'text-slate-800';
                        return (
                          <th
                            key={`tpl-d-${w.day}`}
                            className={`border border-slate-300 px-1 lg:px-0.5 py-1.5 text-center font-bold min-w-[40px] lg:min-w-0 lg:text-[11px] ${
                              isHol ? 'bg-rose-50' : 'bg-slate-50'
                            } ${color}`}
                          >
                            {w.day}
                          </th>
                        );
                      })}
                      <th
                        rowSpan={2}
                        title="‘야’ 제외 근무일수 (연차·휴무 제외)"
                        className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-slate-700 bg-slate-100 min-w-[38px] lg:min-w-[28px] lg:text-[10.5px]"
                      >
                        주간
                      </th>
                      <th
                        rowSpan={2}
                        className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-indigo-700 bg-slate-100 min-w-[38px] lg:min-w-[28px] lg:text-[10.5px]"
                      >
                        야간
                      </th>
                      <th
                        rowSpan={2}
                        className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-slate-500 bg-slate-100 min-w-[38px] lg:min-w-[28px] lg:text-[10.5px]"
                      >
                        휴무
                      </th>
                      <th
                        rowSpan={2}
                        className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-[#1a4388] bg-[#1a4388]/10 min-w-[38px] lg:min-w-[28px] lg:text-[10.5px]"
                      >
                        연차
                      </th>
                      <th
                        rowSpan={2}
                        title="근무시간 = 주간 × 8 + 야간 × 9 + 연차 × 8 + 조기출근(빨간색) × 1"
                        className="border border-slate-300 px-1.5 lg:px-0.5 py-1 text-center font-bold text-emerald-800 bg-slate-200 min-w-[46px] lg:min-w-[38px] lg:text-[10px]"
                      >
                        근무시간
                      </th>
                    </tr>
                    <tr>
                      {templateWeekdays.map((w) => {
                        const isHol = tplHolidays.includes(w.day) && w.dow !== 0 && w.dow !== 6;
                        const color =
                          w.dow === 0 || isHol
                            ? 'text-red-600'
                            : w.dow === 6
                              ? 'text-blue-600'
                              : 'text-slate-600';
                        return (
                          <th
                            key={`tpl-w-${w.day}`}
                            className={`border border-slate-300 px-1 lg:px-0.5 py-1 text-center font-semibold text-[11px] lg:text-[10px] ${
                              isHol ? 'bg-rose-50' : 'bg-slate-100'
                            } ${color}`}
                          >
                            {w.label}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {tplFilteredStaff.map((staff) => {
                      const groupTheme = getGroupTheme(staff.group);
                      const m = tplMetrics.get(staff.id) || {
                        work: 0,
                        day: 0,
                        earlyDay: 0,
                        off: 0,
                        night: 0,
                        leave: 0,
                      };
                      const nonNightWorkDays = m.work - m.night;
                      const redCount = countRedHighlightShifts(staff.shifts, templateDaysInMonth);
                      const workHours = nonNightWorkDays * 8 + m.night * 9 + m.leave * 8 + redCount;
                      const displayName = formatStaffNameWithRedCount(staff, templateDaysInMonth);

                      return (
                        <tr key={`tpl-row-${staff.id}`}>
                          <td
                            className={`sticky left-0 z-10 ${groupTheme.bgHeader} border border-slate-300 px-1.5 lg:px-0.5 py-2 lg:py-1.5 text-center font-bold text-slate-800 lg:text-[11px]`}
                          >
                            {staff.id}
                          </td>
                          <td
                            className={`sticky left-[36px] lg:left-[28px] z-10 ${groupTheme.bgHeader} border border-slate-300 px-1.5 lg:px-1 py-1.5 text-left font-bold text-slate-900 lg:text-[11px] sticky-col-shadow`}
                          >
                            <span
                              className="truncate max-w-[68px] lg:max-w-[56px] block"
                              title={`${displayName} · 조기출근 ${redCount}회`}
                            >
                              {displayName}
                            </span>
                          </td>
                          {templateWeekdays.map((w) => {
                            const raw = (staff.shifts[w.day - 1] ?? '').trim();
                            const isMarked = templateMarkedCells.has(`${staff.id}:${w.day}`);
                            const parsed = parseShift(raw);
                            const visual = getShiftVisualStyle(parsed, staff.group);
                            const isDarkCell = !parsed.isOff && (parsed.highlight === 'red' || parsed.highlight === 'blue');
                            const isPlainNight = !parsed.isOff && !parsed.highlight && parsed.label === '야';
                            const cellBg = isPlainNight
                              ? `${groupTheme.bgHeader}/75 font-bold text-slate-900`
                              : parsed.isOff && parsed.label === '지정휴무'
                                ? 'bg-[#d9f2b4]'
                                : parsed.isOff
                                  ? 'bg-white'
                                  : visual.cellClass;

                            return (
                              <td
                                key={`tpl-c-${staff.id}-${w.day}`}
                                title={isMarked ? '수정한 셀' : undefined}
                                onMouseDown={() => {
                                  if (templateEditMode === 'brush') {
                                    isPaintingRef.current = true;
                                    applyTemplateCellShift(staff.id, w.day, activeBrushRaw);
                                  } else {
                                    if (parsed.isOff) {
                                      setInspectDraftCode('');
                                      setInspectCustomCode('');
                                      setInspectDraftHighlight(null);
                                    } else if (parsed.label === '주' || parsed.label === '야') {
                                      setInspectDraftCode(parsed.label);
                                      setInspectCustomCode('');
                                      setInspectDraftHighlight(
                                        parsed.highlight === 'red' ? 'red' : null
                                      );
                                    } else {
                                      setInspectDraftCode('');
                                      setInspectCustomCode('');
                                      setInspectDraftHighlight(null);
                                    }
                                    setInspectTarget('template');
                                    setInspectCell({ staffId: staff.id, day: w.day });
                                  }
                                }}
                                onMouseEnter={() => {
                                  if (templateEditMode === 'brush' && isPaintingRef.current) {
                                    applyTemplateCellShift(staff.id, w.day, activeBrushRaw);
                                  }
                                }}
                                className={`border border-slate-300 p-[1px] text-center lg:text-[9.5px] xl:text-[10.5px] lg:tracking-tighter cursor-pointer transition-opacity hover:opacity-80 ${cellBg}`}
                              >
                                <div
                                  className={`flex items-center justify-center w-full min-h-[1.75rem] lg:min-h-[1.4rem] px-0.5 rounded-[2px] border-2 ${
                                    isMarked
                                      ? isDarkCell
                                        ? 'border-amber-300'
                                        : 'border-orange-600'
                                      : 'border-transparent'
                                  }`}
                                >
                                  {parsed.isOff ? '' : parsed.label}
                                </div>
                              </td>
                            );
                          })}
                          <td
                            title={`주간(‘야’ 제외 근무) ${nonNightWorkDays}일`}
                            className="border border-slate-300 bg-slate-50 px-1 lg:px-0.5 py-1.5 text-center font-bold text-slate-900"
                          >
                            {nonNightWorkDays}
                          </td>
                          <td className="border border-slate-300 bg-slate-50 px-1 lg:px-0.5 py-1.5 text-center font-bold text-indigo-700">
                            {m.night}
                          </td>
                          <td className="border border-slate-300 bg-slate-50 px-1 lg:px-0.5 py-1.5 text-center text-slate-500">
                            {m.off}
                          </td>
                          <td className="border border-slate-300 bg-[#1a4388]/5 px-1 lg:px-0.5 py-1.5 text-center font-bold text-[#1a4388]">
                            {m.leave}
                          </td>
                          <td
                            title={`주간 ${nonNightWorkDays} × 8 + 야간 ${m.night} × 9 + 연차 ${m.leave} × 8 + 조기출근 ${redCount} = ${workHours}시간`}
                            className="border border-slate-300 bg-slate-100 px-1 lg:px-0.5 py-1.5 text-center font-bold text-emerald-800"
                          >
                            {workHours}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="sticky bottom-0 z-20 font-bold">
                    <tr className="bg-slate-100">
                      <td
                        colSpan={2}
                        title="야간 제외 근무 인원 (연차 제외)"
                        className="sticky left-0 z-30 bg-slate-200 border border-slate-300 px-2 lg:px-1 py-1 text-center text-[11px] lg:text-[10px] text-slate-800 sticky-col-shadow"
                      >
                        주간 인원
                      </td>
                      {tplTotals.map((t, idx) => {
                        const dayCount = t.working - t.night;
                        return (
                          <td
                            key={`tpl-tot-day-${idx}`}
                            title={`${idx + 1}일 주간 인원 ${dayCount}명 (연차 제외)`}
                            className="border border-slate-300 px-0.5 py-1 text-center text-[10.5px] lg:text-[9.5px] bg-slate-100 text-slate-900 font-bold"
                          >
                            {dayCount}
                          </td>
                        );
                      })}
                      <td
                        colSpan={5}
                        rowSpan={2}
                        title="근무시간 = 주간 × 8 + 야간 × 9 + 연차 × 8 + 조기출근(빨간색) × 1"
                        className="border border-slate-300 bg-slate-200 px-1 py-1.5 text-center text-[10px] lg:text-[9px] text-slate-600 align-middle"
                      >
                        주8·야9·연8·조기+1
                      </td>
                    </tr>
                    <tr className="bg-indigo-50/70">
                      <td
                        colSpan={2}
                        title="야간 근무 인원 (연차 제외)"
                        className="sticky left-0 z-30 bg-indigo-100 border border-slate-300 px-2 lg:px-1 py-1 text-center text-[11px] lg:text-[10px] text-indigo-900 sticky-col-shadow"
                      >
                        야간 인원
                      </td>
                      {tplTotals.map((t, idx) => (
                        <td
                          key={`tpl-tot-night-${idx}`}
                          title={`${idx + 1}일 야간 인원 ${t.night}명 (연차 제외)`}
                          className="border border-slate-300 px-0.5 py-1 text-center text-[10.5px] lg:text-[9.5px] bg-indigo-50/70 text-indigo-700 font-bold"
                        >
                          {t.night}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="text-[11px] text-slate-600">
                  {templateDirty ? (
                    <span className="font-semibold text-rose-700">
                      변경된 내용이 있습니다. 저장 버튼을 눌러 반영하세요.
                    </span>
                  ) : (
                    <span>저장된 기본 템플릿 ({templateDraftStaff.length}명)</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingBaseTemplate}
                    onClick={closeTemplateModal}
                    className="min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    disabled={savingBaseTemplate}
                    onClick={handleSaveBaseTemplate}
                    className="min-h-[38px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingBaseTemplate ? '저장 중...' : '저장'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Pattern Auto-Fill Modal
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
                    {s.id}. {formatStaffNameWithRedCount(s, daysInMonth)} [{s.group}]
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
      )} */}

      {/* Staff Roster Management Modal */}
      {showRosterModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-3 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRosterModal(false);
          }}
        >
          <div className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xl max-h-[85vh] flex flex-col">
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
                maxLength={40}
                value={newStaffName}
                onChange={(e) => setNewStaffName(e.target.value)}
                placeholder="새 근무자 이름 (예: 홍길동)"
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

            <div className="py-3 overflow-y-auto overflow-x-hidden divide-y divide-slate-100 space-y-1">
              {draft.staff.map((s) => {
                const baseName = getStaffBaseName(s.name);
                const redCount = countRedHighlightShifts(s.shifts, daysInMonth);
                return (
                  <div key={s.id} className="pt-2 flex items-center gap-1.5 sm:gap-2">
                    <span className="w-5 sm:w-7 text-center text-xs font-bold text-slate-500 tabular-nums shrink-0">
                      {s.id}
                    </span>
                    <input
                      type="text"
                      maxLength={40}
                      value={baseName}
                      onChange={(e) => handleUpdateStaffMeta(s.id, e.target.value, s.group)}
                      className="flex-1 min-w-0 min-h-[36px] px-2 sm:px-2.5 py-1 border border-slate-200 rounded-lg text-xs font-semibold"
                    />
                    <span
                      title="조기출근 셀 개수 (자동 계산)"
                      className="px-1.5 sm:px-2 py-1 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold tabular-nums shrink-0"
                    >
                      ({redCount})
                    </span>
                    <select
                      value={s.group}
                      onChange={(e) => handleUpdateStaffMeta(s.id, baseName, e.target.value as StaffGroup)}
                      className="min-h-[36px] px-1.5 sm:px-2 py-1 border border-slate-200 rounded-lg text-xs font-semibold shrink-0"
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
                      aria-label={`${baseName} 삭제`}
                      className="p-1.5 sm:p-2 rounded-lg text-red-600 hover:bg-red-50 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-center gap-2">
              {/* <button
                type="button"
                onClick={handleAssignDefaultGroupsById}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold"
              >
                연번 기준 조 일괄 적용
              </button> */}
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (dirty) {
                    const ok = await handleSaveSchedule();
                    if (!ok) return;
                  }
                  setShowRosterModal(false);
                }}
                className="min-h-[42px] px-8 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold"
              >
                {saving ? '저장 중...' : '저장'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inspect Cell Modal */}
      {inspectCell && inspectedStaff && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectCell(null);
          }}
        >
          <div className="bg-white w-full max-w-sm rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {formatStaffNameWithRedCount(inspectedStaff, inspectedDaysInMonth)} · {inspectCell.day}일 ({inspectedWeekdays[inspectCell.day - 1]?.label})
                  {inspectTarget === 'template' && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-700">
                      기본 템플릿
                    </span>
                  )}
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

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">
                근무 선택{' '}
                <span className="font-normal">
                  {inspectTarget === 'template'
                    ? '(휴무 선택 시 즉시 반영)'
                    : '(휴무·연차·교육 선택 시 즉시 반영)'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(inspectTarget === 'template'
                  ? [
                      { code: '', label: '휴무' },
                      { code: '주', label: '주간' },
                      { code: '야', label: '야간' },
                    ]
                  : SHIFT_PRESETS
                ).map((p) => {
                  const isImmediateOff = p.code === '';
                  const isImmediateLeave = inspectTarget !== 'template' && p.code === '연차';
                  const isImmediateTraining = inspectTarget !== 'template' && p.code === '교육';
                  const isSelected =
                    !isImmediateOff && !isImmediateLeave && !isImmediateTraining && inspectDraftCode === p.code;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        if (isImmediateOff) {
                          const prevParsed = parseShift(inspectedStaff.shifts[inspectCell.day - 1]);
                          const wasLeave = isPersonalLeaveShift(prevParsed);
                          const targetStaffId = inspectedStaff.id;
                          const targetDay = inspectCell.day;
                          applyInspectedCellShift(targetStaffId, targetDay, '');
                          setInspectCell(null);
                          if (wasLeave && inspectTarget === 'main') {
                            pendingVacationClearsRef.current.add(`${targetStaffId}:${targetDay}`);
                          }
                          return;
                        }
                        if (isImmediateLeave) {
                          applyInspectedCellShift(inspectedStaff.id, inspectCell.day, buildShiftRaw('연차', 'blue'));
                          setInspectCell(null);
                          return;
                        }
                        if (isImmediateTraining) {
                          applyInspectedCellShift(inspectedStaff.id, inspectCell.day, buildShiftRaw('교육', 'slash'));
                          setInspectCell(null);
                          return;
                        }
                        if (inspectDraftCode !== p.code) {
                          setInspectDraftHighlight(null);
                        }
                        setInspectDraftCode(p.code);
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 hover:border-indigo-500 hover:bg-indigo-50 text-slate-800'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
                {inspectTarget !== 'template' && (
                  <>
                    {customShiftCodes.map((code) => {
                      const isSelected = inspectDraftCode === code;
                      return (
                        <div
                          key={`custom-${code}`}
                          className={`inline-flex items-center rounded-lg border transition-colors overflow-hidden ${
                            isSelected
                              ? 'border-indigo-600 bg-indigo-600 text-white'
                              : 'border-indigo-200 bg-indigo-50/40 text-indigo-950 hover:border-indigo-500 hover:bg-indigo-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (inspectDraftCode !== code) {
                                setInspectDraftHighlight(null);
                              }
                              setInspectDraftCode(code);
                              setInspectCustomCode('');
                            }}
                            className="pl-2.5 pr-1.5 py-1.5 text-xs font-bold"
                          >
                            {code}
                          </button>
                          <button
                            type="button"
                            aria-label={`${code} 삭제`}
                            title={`${code} 목록에서 삭제`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteCustomShiftCode(code);
                            }}
                            className={`pr-1.5 pl-0.5 py-1.5 text-xs opacity-70 hover:opacity-100 ${
                              isSelected ? 'text-white' : 'text-indigo-700 hover:text-rose-600'
                            }`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                    <input
                      type="text"
                      value={inspectCustomCode}
                      onFocus={() => {
                        if (inspectDraftCode !== '__CUSTOM__') {
                          setInspectDraftHighlight(null);
                          setInspectDraftCode('__CUSTOM__');
                        }
                      }}
                      onChange={(e) => {
                        if (inspectDraftCode !== '__CUSTOM__') {
                          setInspectDraftHighlight(null);
                        }
                        setInspectDraftCode('__CUSTOM__');
                        setInspectCustomCode(e.target.value.slice(0, 16));
                      }}
                      placeholder="직접 입력 (예: 6-7)"
                      className={`min-h-[34px] w-32 px-2.5 py-1 rounded-lg text-xs border focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                        inspectDraftCode === '__CUSTOM__' ? 'border-indigo-600 bg-indigo-50/40' : 'border-slate-200 bg-white'
                      }`}
                    />
                  </>
                )}
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              <div className="text-[11px] font-semibold text-slate-500">
                강조 색상 <span className="font-normal">(선택 사항)</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(inspectTarget === 'template'
                  ? ([
                      { hl: 'red', label: '빨강' },
                      { hl: null, label: '색상해제' },
                    ] as Array<{ hl: ShiftHighlight; label: string }>)
                  : ([
                      { hl: 'red', label: '빨강' },
                      { hl: 'blue', label: '파랑' },
                      { hl: 'slash', label: '빗금' },
                      { hl: null, label: '색상 해제' },
                    ] as Array<{ hl: ShiftHighlight; label: string }>)
                ).map((item) => {
                  const isAllowed =
                    inspectTarget === 'template'
                      ? activeInspectCode === '주' || activeInspectCode === '야'
                      : (() => {
                          const isDayShift = activeInspectCode === '주';
                          const isNightOrUnitShift =
                            activeInspectCode === '야' ||
                            SHIFT_PRESETS.some(
                              (preset) => preset.category === 'unit' && preset.code === activeInspectCode
                            );
                          return (
                            activeInspectCode !== '' &&
                            (isDayShift
                              ? item.hl === 'red' || item.hl === 'blue' || item.hl === null
                              : isNightOrUnitShift
                                ? item.hl === 'red' || item.hl === null
                                : true)
                          );
                        })();
                  const active = isAllowed && inspectDraftHighlight === item.hl;
                  return (
                    <button
                      key={String(item.hl)}
                      type="button"
                      disabled={!isAllowed}
                      onClick={() => setInspectDraftHighlight(item.hl)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 min-w-0">
                {activeInspectCode !== '' ? (
                  <>
                    <span className="shrink-0">선택:</span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-xs truncate ${
                        getShiftVisualStyle(
                          parseShift(buildShiftRaw(activeInspectCode, inspectDraftHighlight)),
                          inspectedStaff.group
                        ).badgeClass
                      }`}
                    >
                      {activeInspectCode}
                    </span>
                  </>
                ) : (
                  <span>근무를 선택하거나 입력해 주세요</span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectCell(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  취소
                </button>
                <button
                  type="button"
                  disabled={activeInspectCode === ''}
                  onClick={() => {
                    if (activeInspectCode === '') return;
                    if (inspectDraftCode === '__CUSTOM__') {
                      void persistCustomShiftCodeIfNew(activeInspectCode);
                    }
                    applyInspectedCellShift(
                      inspectedStaff.id,
                      inspectCell.day,
                      buildShiftRaw(activeInspectCode, inspectDraftHighlight)
                    );
                    setInspectCell(null);
                  }}
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold transition-colors"
                >
                  확인
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Co-Admin Access Management Modal */}
      {showAdminAccessModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAdminAccessModal(false);
          }}
        >
          <div className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 p-5 shadow-xl max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">공동 관리자 관리</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  등록된 공동 관리자 목록을 확인·수정·삭제하고 권한 요청을 승인합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAdminAccessModal(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="py-4 space-y-5 overflow-y-auto pr-0.5">
              {/* 1. Pending Requests Section (Bootstrap Admin Only) */}
              {isBootstrapAdmin && adminRequests.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-rose-700 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      <span>승인 대기 중인 권한 요청 ({adminRequests.length}건)</span>
                    </h4>
                  </div>
                  <div className="space-y-2">
                    {adminRequests.map((req) => {
                      const busy = processingReqUid === req.uid;
                      return (
                        <div
                          key={req.uid}
                          className="p-3 rounded-xl border border-rose-200 bg-rose-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-900 truncate">
                                {req.label}
                              </span>
                              <span className="text-[11px] text-slate-500 tabular-nums">
                                {formatShortDate(req.createdAt)}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-700 truncate">{req.email}</p>
                            <p className="text-[10px] text-slate-500 font-mono-num truncate">
                              UID: {req.uid}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setProcessingReqUid(req.uid);
                                try {
                                  await onApproveAdminRequest(req);
                                } catch (err) {
                                  onShowToast(err instanceof Error ? err.message : '승인에 실패했습니다.');
                                } finally {
                                  setProcessingReqUid(null);
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>승인 및 등록</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setProcessingReqUid(req.uid);
                                try {
                                  await onRejectAdminRequest(req.uid);
                                } catch (err) {
                                  onShowToast(err instanceof Error ? err.message : '거절에 실패했습니다.');
                                } finally {
                                  setProcessingReqUid(null);
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold disabled:opacity-50"
                            >
                              거절
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* 2. Saved Co-Admins List */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-800">
                    등록된 관리자 목록 ({adminsList.length + 1}명)
                  </h4>
                  {!isBootstrapAdmin && (
                    <span className="text-[11px] text-slate-500">내가 등록한 공동 관리자만 표시됩니다</span>
                  )}
                </div>

                {/* Primary Bootstrap Admin (locked) */}
                <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/50 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-900">주 관리자 (기본)</span>
                      <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold">
                        최고 권한
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 truncate">{BOOTSTRAP_ADMIN_EMAIL}</p>
                  </div>
                  <span className="text-[11px] text-indigo-700 font-semibold inline-flex items-center gap-1 shrink-0">
                    <Lock className="w-3 h-3" />
                    <span>삭제 불가</span>
                  </span>
                </div>

                {adminsList.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-500">
                    {isBootstrapAdmin
                      ? '아직 등록된 공동 관리자가 없습니다. 아래에서 UID로 직접 등록하거나 요청을 승인해 주세요.'
                      : '내가 직접 등록한 공동 관리자가 없습니다.'}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {adminsList.map((admin) => {
                      const isSelf = admin.uid === firebaseUser.uid;
                      const isEditing = editingAdminUid === admin.uid;
                      const isConfirmingDelete = confirmDeleteAdminUid === admin.uid;
                      const busySave = savingAdminUid === admin.uid;
                      const busyDelete = deletingAdminUid === admin.uid;

                      return (
                        <div
                          key={admin.uid}
                          className="p-3 rounded-xl border border-slate-200 bg-white space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              {isEditing ? (
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    maxLength={60}
                                    value={editingAdminLabel}
                                    onChange={(e) => setEditingAdminLabel(e.target.value)}
                                    className="flex-1 min-h-[32px] px-2.5 py-1 border border-indigo-400 rounded-lg text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                    placeholder="관리자 이름/메모"
                                  />
                                  <button
                                    type="button"
                                    disabled={busySave}
                                    onClick={() => handleSaveAdminLabel(admin.uid)}
                                    className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold disabled:opacity-50"
                                  >
                                    {busySave ? '저장' : '저장'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingAdminUid(null);
                                      setEditingAdminLabel('');
                                    }}
                                    className="px-2 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-[11px] font-semibold"
                                  >
                                    취소
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs font-bold text-slate-900">
                                    {admin.label}
                                  </span>
                                  {isSelf && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                                      내 계정
                                    </span>
                                  )}
                                  <span className="text-[11px] text-slate-400 tabular-nums">
                                    · {formatShortDate(admin.createdAt)} 등록
                                  </span>
                                </div>
                              )}

                              {admin.email && (
                                <p className="text-[11px] text-slate-600 truncate">{admin.email}</p>
                              )}

                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] text-slate-500 font-mono-num truncate">
                                  UID: {admin.uid}
                                </span>
                                <button
                                  type="button"
                                  title="UID 복사"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(admin.uid);
                                    onShowToast('UID가 복사되었습니다.');
                                  }}
                                  className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 shrink-0"
                                >
                                  <Copy className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {!isEditing && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  title="이름 수정"
                                  onClick={() => {
                                    setConfirmDeleteAdminUid(null);
                                    setEditingAdminUid(admin.uid);
                                    setEditingAdminLabel(admin.label);
                                  }}
                                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                {!isSelf && !isConfirmingDelete && (
                                  <button
                                    type="button"
                                    title="공동 관리자 권한 삭제"
                                    onClick={() => setConfirmDeleteAdminUid(admin.uid)}
                                    className="p-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-600"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {isConfirmingDelete && (
                            <div className="pt-2 border-t border-red-100 flex items-center justify-between gap-2 bg-red-50/70 -mx-3 -mb-3 px-3 py-2 rounded-b-xl">
                              <span className="text-[11px] font-semibold text-red-800">
                                &lsquo;{admin.label}&rsquo; 권한을 삭제하시겠습니까?
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteAdminUid(null)}
                                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700"
                                >
                                  취소
                                </button>
                                <button
                                  type="button"
                                  disabled={busyDelete}
                                  onClick={() => handleConfirmDeleteAdmin(admin.uid)}
                                  className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold disabled:opacity-50"
                                >
                                  {busyDelete ? '삭제 중...' : '삭제 확인'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 3. Manual Grant by UID Form */}
              <section className="pt-3 border-t border-slate-100">
                <form onSubmit={handleGrantAdminSubmit} className="space-y-2.5">
                  <div>
                    <h4 className="text-xs font-bold text-slate-800">UID 직접 입력으로 추가</h4>
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                      공동 관리자가 Google 로그인 후 표시되는 UID를 입력하면 즉시 권한이 부여됩니다.
                    </p>
                  </div>
                  <input
                    type="text"
                    maxLength={128}
                    value={grantUid}
                    onChange={(e) => setGrantUid(e.target.value)}
                    placeholder="대상 사용자 UID (필수)"
                    className="w-full min-h-[38px] px-3 py-1.5 border border-slate-200 rounded-xl text-xs font-mono-num"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      maxLength={60}
                      value={grantLabel}
                      onChange={(e) => setGrantLabel(e.target.value)}
                      placeholder="관리자 이름/메모 (예: 부팀장)"
                      className="w-full min-h-[38px] px-3 py-1.5 border border-slate-200 rounded-xl text-xs"
                    />
                    <input
                      type="email"
                      maxLength={120}
                      value={grantEmail}
                      onChange={(e) => setGrantEmail(e.target.value)}
                      placeholder="이메일 메모 (선택)"
                      className="w-full min-h-[38px] px-3 py-1.5 border border-slate-200 rounded-xl text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={granting || !grantUid.trim()}
                      className="min-h-[38px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{granting ? '등록 중...' : '새 공동 관리자 등록'}</span>
                    </button>
                  </div>
                </form>
              </section>
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setShowAdminAccessModal(false)}
                className="min-h-[40px] px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Save Monthly Template Modal */}
      {showSaveTemplateModal && (
        <div
          className="fixed inset-0 z-[75] bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingMonthlyTemplate) {
              setShowSaveTemplateModal(false);
            }
          }}
        >
          <form
            onSubmit={handleSaveCurrentAsMonthlyTemplate}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <BookmarkPlus className="w-4 h-4 text-indigo-600 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">월별 템플릿 저장</h3>
              </div>
              <button
                type="button"
                disabled={savingMonthlyTemplate}
                onClick={() => setShowSaveTemplateModal(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              현재 화면의 근무표({formatYearMonthLabel(draft.yearMonth)} · {draft.staff.length}명)를 선택한 월의 템플릿으로 Firebase에 저장합니다. 같은 월 템플릿이 이미 있으면 덮어씁니다.
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">저장할 연도</label>
                <input
                  type="number"
                  min={2024}
                  max={2035}
                  value={saveTemplateYear}
                  onChange={(e) => setSaveTemplateYear(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-200 rounded-xl text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">저장할 월</label>
                <select
                  value={saveTemplateMonth}
                  onChange={(e) => setSaveTemplateMonth(Number(e.target.value))}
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

            <label className="flex items-start gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={saveTemplateConvertRooms}
                onChange={(e) => setSaveTemplateConvertRooms(e.target.checked)}
                className="mt-0.5"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                <strong>방 번호를 &lsquo;주&rsquo;로 변환하여 저장</strong>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  체크 시 1-2, 10-11 같은 방 번호를 &lsquo;주&rsquo;로 바꿔 기본 템플릿 형태로 저장합니다. (&lsquo;야&rsquo;·연차·강조 색상 유지)
                </span>
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={savingMonthlyTemplate}
                onClick={() => setShowSaveTemplateModal(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={savingMonthlyTemplate}
                className="min-h-[40px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {savingMonthlyTemplate
                    ? '저장 중...'
                    : `${saveTemplateYear}년 ${saveTemplateMonth}월로 저장`}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Load Monthly Template Modal */}
      {showLoadTemplateModal && (
        <div
          className="fixed inset-0 z-[75] bg-slate-950/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingTemplateYm) {
              setShowLoadTemplateModal(false);
            }
          }}
        >
          <div className="bg-white w-full max-w-lg max-h-[85vh] rounded-2xl border border-slate-200 p-5 shadow-xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-indigo-600 shrink-0" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">월별 저장 템플릿 불러오기</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {loadTemplateTarget === 'templateEditor'
                      ? `${formatYearMonthLabel(templateTargetYm)} 템플릿 편집 창에 불러올 월을 선택하세요.`
                      : `${formatYearMonthLabel(draft.yearMonth)} 근무표에 불러올 템플릿을 선택하세요.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(deletingTemplateYm)}
                onClick={() => setShowLoadTemplateModal(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-3 space-y-2.5">
              {loadingTemplatesList ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  저장된 월별 템플릿을 불러오는 중입니다...
                </div>
              ) : templatesListError ? (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-2">
                  <p className="font-semibold">{templatesListError}</p>
                  <button
                    type="button"
                    onClick={() => void refreshSavedTemplatesList()}
                    className="px-3 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-800 text-[11px] font-bold hover:bg-rose-100"
                  >
                    다시 시도
                  </button>
                </div>
              ) : savedTemplatesList.length === 0 ? (
                <div className="py-10 text-center space-y-1.5">
                  <p className="text-xs font-semibold text-slate-700">저장된 월별 템플릿이 없습니다.</p>
                  <p className="text-[11px] text-slate-500">
                    상단의 &lsquo;템플릿 저장&rsquo; 버튼 또는 &lsquo;새 월 편성 → 기본 템플릿 생성&rsquo;으로 저장하세요.
                  </p>
                </div>
              ) : (
                savedTemplatesList.map((tpl) => {
                  const isConfirmingDelete = confirmDeleteTemplateYm === tpl.yearMonth;
                  return (
                    <div
                      key={tpl.yearMonth}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-slate-900 tabular-nums">
                              {formatYearMonthLabel(tpl.yearMonth)}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold tabular-nums">
                              {tpl.staff.length}명 · {getDaysInYearMonth(tpl.yearMonth)}일
                            </span>
                          </div>
                          {tpl.notes && (
                            <p className="text-[11px] text-slate-600 mt-1 line-clamp-2">{tpl.notes}</p>
                          )}
                          <p className="text-[10.5px] text-slate-400 mt-0.5 tabular-nums">
                            최종 수정: {formatShortDate(tpl.updatedAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleApplySavedTemplate(tpl)}
                          className="min-h-[32px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <FolderOpen className="w-3 h-3" />
                          <span>불러오기</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowLoadTemplateModal(false);
                            handleOpenBaseTemplateModal(tpl);
                          }}
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>수정</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportBaseTemplateXlsx(tpl)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <FileSpreadsheet className="w-3 h-3" />
                          <span>엑셀</span>
                        </button>
                        {isConfirmingDelete ? (
                          <div className="ml-auto flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingTemplateYm === tpl.yearMonth}
                              onClick={() => void handleDeleteSavedTemplate(tpl.yearMonth)}
                              className="min-h-[32px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold disabled:opacity-50"
                            >
                              {deletingTemplateYm === tpl.yearMonth ? '삭제 중...' : '삭제 확인'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingTemplateYm === tpl.yearMonth}
                              onClick={() => setConfirmDeleteTemplateYm(null)}
                              className="min-h-[32px] px-2 rounded-lg border border-slate-200 bg-white text-slate-600 text-[11px] font-semibold"
                            >
                              취소
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTemplateYm(tpl.yearMonth)}
                            className="ml-auto min-h-[32px] px-2 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-slate-500 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>삭제</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                disabled={loadingTemplatesList}
                onClick={() => void refreshSavedTemplatesList()}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold disabled:opacity-50"
              >
                목록 새로고침
              </button>
              <button
                type="button"
                onClick={() => setShowLoadTemplateModal(false)}
                className="min-h-[38px] px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
