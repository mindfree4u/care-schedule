import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  Download,
  ShieldCheck,
  Star,
  TableProperties,
  User as UserIcon,
  WifiOff,
  X,
} from 'lucide-react';
import { AdminScheduleView } from './components/AdminScheduleView.tsx';
import { DailyView } from './components/DailyView.tsx';
import { DayDetailModal } from './components/DayDetailModal.tsx';
import { MatrixView } from './components/MatrixView.tsx';
import { PersonalView } from './components/PersonalView.tsx';
import {
  formatYearMonthLabel,
  getDaysInYearMonth,
  getStaffBaseName,
  normalizeShiftsLength,
  normalizeStaffGroup,
  SEED_DECEMBER_2026,
} from './utils/scheduleHelpers.ts';
import {
  generateNextMonthSchedule,
  generateScheduleFromTemplate,
  generateTemplateSchedule,
  getPreviousYearMonth,
  loadHolidaysForMonth,
} from './utils/autoSchedule.ts';
import { auth, googleProvider } from './firebase.ts';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall.ts';
import {
  type AdminRequestDoc,
  type AdminUserDoc,
  annualLeaveEntriesToOffRecord,
  annualLeaveEntriesToRecord,
  approveAdminRequest,
  type BaseTemplateDoc,
  BOOTSTRAP_ADMIN_EMAIL,
  cancelAdminRequest,
  checkIsAdminUser,
  createMonthInFirestore,
  deleteAdminInFirestore,
  ensureSeedDecemberInFirestore,
  type FirestoreMonthDoc,
  getAnnualLeavesFromFirestore,
  getBaseTemplateFromFirestore,
  grantAdminByUid,
  recreateMonthInFirestore,
  rejectAdminRequest,
  saveBaseTemplateToFirestore,
  submitAdminRequest,
  subscribeAdminRequests,
  subscribeAdmins,
  subscribeMonths,
  subscribeMyAdminRequest,
  subscribeMyAdminStatus,
  toggleMonthStatusInFirestore,
  updateAdminLabelInFirestore,
  updateMonthInFirestore,
} from './services/firestoreSchedules.ts';
import type {
  MonthlySchedule,
  MonthStatus,
  MonthSummary,
  StaffScheduleRow,
} from './types/schedule.ts';

type AppTab = 'personal' | 'daily' | 'matrix' | 'admin';

const FAV_STORAGE_KEY = 'schedule_2026_12_fav_staff_id';
const CACHE_STORAGE_KEY = 'schedule_pwa_months_cache_v1';

function readCachedSchedules(): Record<string, MonthlySchedule> {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, MonthlySchedule>;
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        const normalized: Record<string, MonthlySchedule> = {};
        Object.entries(parsed).forEach(([ym, m]) => {
          normalized[ym] = {
            ...m,
            staff: Array.isArray(m.staff)
              ? m.staff.map((row, idx) => {
                  const safeId = Number.isInteger(row.id) && row.id >= 1 ? row.id : idx + 1;
                  return {
                    ...row,
                    id: safeId,
                    group: normalizeStaffGroup(row.group, safeId),
                  };
                })
              : [],
          };
        });
        return normalized;
      }
    }
  } catch {
    // ignore storage errors
  }
  return { [SEED_DECEMBER_2026.yearMonth]: SEED_DECEMBER_2026 };
}

function writeCachedSchedulesMap(map: Record<string, MonthlySchedule>): void {
  try {
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export default function App() {
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const [activeTab, setActiveTab] = useState<AppTab>('personal');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminsList, setAdminsList] = useState<AdminUserDoc[]>([]);
  const [adminRequests, setAdminRequests] = useState<AdminRequestDoc[]>([]);
  const [myAdminRequest, setMyAdminRequest] = useState<AdminRequestDoc | null>(null);
  const [authError, setAuthError] = useState<{ code: string; message: string; hostname: string } | null>(null);

  const [monthsMap, setMonthsMap] = useState<Record<string, FirestoreMonthDoc>>(() => {
    const cached = readCachedSchedules();
    const result: Record<string, FirestoreMonthDoc> = {};
    Object.entries(cached).forEach(([ym, m]) => {
      result[ym] = { ...m, ownerUid: '', editorUids: [] };
    });
    return result;
  });

  const [selectedYearMonth, setSelectedYearMonth] = useState<string>(() => getCurrentYearMonth());
  const hasUserSelectedMonthRef = useRef(false);

  const [favoriteStaffId, setFavoriteStaffId] = useState<number | null>(() => {
    try {
      const saved = localStorage.getItem(FAV_STORAGE_KEY);
      return saved ? Number(saved) : null;
    } catch {
      return null;
    }
  });
  const [selectedStaffId, setSelectedStaffId] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(FAV_STORAGE_KEY);
      return saved ? Number(saved) : 23;
    } catch {
      return 23;
    }
  });

  const [selectedDailyDate, setSelectedDailyDate] = useState<number>(() => new Date().getDate());

  const [detailModal, setDetailModal] = useState<{ staff: StaffScheduleRow; day: number } | null>(null);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 2600);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  // Handle redirect auth result when returning to top-level window
  useEffect(() => {
    void getRedirectResult(auth).catch((err: unknown) => {
      const code = (err as { code?: string })?.code || 'auth/redirect-failed';
      const message = err instanceof Error ? err.message : '로그인 처리에 실패했습니다.';
      setAuthError({ code, message, hostname: window.location.hostname });
    });
  }, []);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        setAuthError(null);
        try {
          const adminFlag = await checkIsAdminUser(user);
          setIsAdmin(adminFlag);
          if (adminFlag) {
            try {
              await ensureSeedDecemberInFirestore(user.uid);
            } catch {
              // Keep admin state even if initial seed encounters offline or transient state
            }
          }
        } catch {
          setIsAdmin(false);
        }
      } else {
        setIsAdmin(false);
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  const isBootstrapAdmin = Boolean(
    firebaseUser?.emailVerified && firebaseUser.email === BOOTSTRAP_ADMIN_EMAIL
  );

  // Real-time own admin status listener (reflects instant approval or removal)
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) return;
    if (firebaseUser.email === BOOTSTRAP_ADMIN_EMAIL) return;
    const unsubscribe = subscribeMyAdminStatus(
      firebaseUser,
      (adminFlag) => {
        setIsAdmin(adminFlag);
      },
      () => {
        // Error surfaced via handleFirestoreError
      }
    );
    return () => unsubscribe();
  }, [authReady, firebaseUser]);

  // Real-time co-admin list listener for authorized admins
  useEffect(() => {
    if (!authReady || !firebaseUser || !isAdmin) {
      setAdminsList([]);
      return;
    }
    const unsubscribe = subscribeAdmins(
      firebaseUser,
      isAdmin,
      (list) => setAdminsList(list),
      () => {
        // Error surfaced via handleFirestoreError
      }
    );
    return () => unsubscribe();
  }, [authReady, firebaseUser, isAdmin]);

  // Real-time pending co-admin requests listener for bootstrap admin
  useEffect(() => {
    if (!authReady || !isBootstrapAdmin) {
      setAdminRequests([]);
      return;
    }
    const unsubscribe = subscribeAdminRequests(
      isBootstrapAdmin,
      (list) => setAdminRequests(list),
      () => {
        // Error surfaced via handleFirestoreError
      }
    );
    return () => unsubscribe();
  }, [authReady, isBootstrapAdmin]);

  // Real-time pending request status for signed-in non-admin users
  useEffect(() => {
    if (!authReady || !firebaseUser || isAdmin || !firebaseUser.emailVerified) {
      setMyAdminRequest(null);
      return;
    }
    const unsubscribe = subscribeMyAdminRequest(
      firebaseUser,
      (req) => setMyAdminRequest(req),
      () => {
        // Error surfaced via handleFirestoreError
      }
    );
    return () => unsubscribe();
  }, [authReady, firebaseUser, isAdmin]);

  // Real-time Firestore listener (only after auth state is ready)
  useEffect(() => {
    if (!authReady) return;
    const unsubscribe = subscribeMonths(
      firebaseUser,
      isAdmin,
      (docs) => {
        if (docs.length === 0) return;
        const nextMap: Record<string, FirestoreMonthDoc> = {};
        const cacheMap: Record<string, MonthlySchedule> = {};
        docs.forEach((d) => {
          nextMap[d.yearMonth] = d;
          cacheMap[d.yearMonth] = {
            yearMonth: d.yearMonth,
            title: d.title,
            status: d.status,
            notes: d.notes,
            staff: d.staff,
            updatedAt: d.updatedAt,
          };
        });
        setMonthsMap(nextMap);
        writeCachedSchedulesMap(cacheMap);
        const currentYm = getCurrentYearMonth();
        setSelectedYearMonth((prev) => {
          if (hasUserSelectedMonthRef.current && nextMap[prev]) {
            return prev;
          }
          if (nextMap[currentYm]) {
            return currentYm;
          }
          if (nextMap[prev]) {
            return prev;
          }
          return docs[0].yearMonth;
        });
      },
      () => {
        // Error already logged and surfaced via ErrorBoundary / handleFirestoreError
      }
    );
    return () => unsubscribe();
  }, [authReady, firebaseUser, isAdmin]);

  const months: MonthSummary[] = useMemo(() => {
    return Object.values(monthsMap)
      .sort((a, b) => b.yearMonth.localeCompare(a.yearMonth))
      .map((m) => ({
        yearMonth: m.yearMonth,
        title: m.title,
        status: m.status,
        staffCount: m.staff.length,
        daysInMonth: getDaysInYearMonth(m.yearMonth),
        updatedAt: m.updatedAt,
      }));
  }, [monthsMap]);

  const currentSchedule: FirestoreMonthDoc = useMemo(() => {
    const latestDoc = Object.values(monthsMap).sort((a, b) =>
      b.yearMonth.localeCompare(a.yearMonth)
    )[0];
    return (
      monthsMap[selectedYearMonth] ||
      latestDoc || { ...SEED_DECEMBER_2026, ownerUid: '', editorUids: [] }
    );
  }, [monthsMap, selectedYearMonth]);

  const handleSelectMonth = (ym: string) => {
    hasUserSelectedMonthRef.current = true;
    setSelectedYearMonth(ym);
    const maxDays = getDaysInYearMonth(ym);
    setSelectedDailyDate((prev) => Math.min(Math.max(1, prev), maxDays));
  };

  const handleGoogleLogin = async (useRedirect = false) => {
    setAuthError(null);
    const inIframe = typeof window !== 'undefined' && window.self !== window.top;
    try {
      if (useRedirect && !inIframe) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      await signInWithPopup(auth, googleProvider);
      showToast('Google 계정으로 로그인했습니다.');
    } catch (err) {
      const code = (err as { code?: string })?.code || 'auth/unknown';
      const message = err instanceof Error ? err.message : '로그인에 실패했습니다.';
      if ((code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') && !inIframe) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          const rCode = (redirectErr as { code?: string })?.code || code;
          const rMsg = redirectErr instanceof Error ? redirectErr.message : message;
          setAuthError({ code: rCode, message: rMsg, hostname: window.location.hostname });
          showToast('Google 로그인에 실패했습니다.');
          return;
        }
      }
      setAuthError({ code, message, hostname: window.location.hostname });
      if (code === 'auth/unauthorized-domain') {
        showToast(`승인되지 않은 도메인(${window.location.hostname})입니다.`);
      } else if (code === 'auth/popup-closed-by-user') {
        showToast('로그인 팝업이 닫혔습니다.');
      } else {
        showToast(`Google 로그인 실패 (${code})`);
      }
    }
  };

  const handleGoogleLogout = async () => {
    await signOut(auth);
    showToast('관리자 계정에서 로그아웃했습니다.');
  };

  const handleSaveScheduleToFirestore = async (schedule: MonthlySchedule, overrideStatus?: MonthStatus) => {
    if (!firebaseUser || !isAdmin) return;
    const existing = monthsMap[schedule.yearMonth];
    const nextSchedule: MonthlySchedule = {
      ...schedule,
      status: overrideStatus ?? schedule.status,
    };
    if (!existing || !existing.ownerUid) {
      await createMonthInFirestore(nextSchedule, firebaseUser.uid);
    } else {
      await updateMonthInFirestore(nextSchedule, firebaseUser.uid, existing.editorUids);
    }
    showToast(`${formatYearMonthLabel(schedule.yearMonth)} 근무표가 Firebase에 저장되었습니다.`);
  };

  const handleTogglePublishInFirestore = async (yearMonth: string, nextStatus: MonthStatus) => {
    if (!firebaseUser || !isAdmin) return;
    const existing = monthsMap[yearMonth];
    if (!existing || !existing.ownerUid) {
      await createMonthInFirestore({ ...currentSchedule, status: nextStatus }, firebaseUser.uid);
    } else {
      await toggleMonthStatusInFirestore(yearMonth, nextStatus);
    }
    showToast(nextStatus === 'published' ? '직원들에게 게시되었습니다.' : '작성 중(비공개)으로 전환되었습니다.');
  };

  const handleCreateMonthInFirestore = async (params: {
    yearMonth: string;
    mode: 'auto' | 'generate' | 'blank' | 'import';
    sourceYearMonth?: string;
    status: MonthStatus;
    title?: string;
    staff?: StaffScheduleRow[];
    overwrite?: boolean;
  }): Promise<{ ok: boolean; error?: string; savedTemplate?: BaseTemplateDoc }> => {
    if (!firebaseUser || !isAdmin) {
      return { ok: false, error: '관리자 로그인이 필요합니다.' };
    }
    if (monthsMap[params.yearMonth] && !params.overwrite) {
      return { ok: false, error: `${formatYearMonthLabel(params.yearMonth)} 근무표가 이미 존재합니다.` };
    }
    const daysInMonth = getDaysInYearMonth(params.yearMonth);
    const source =
      (params.sourceYearMonth && monthsMap[params.sourceYearMonth]) || currentSchedule || SEED_DECEMBER_2026;

    let staffRows: StaffScheduleRow[];
    let createdNotes: string | undefined;
    if (params.mode === 'import' && params.staff) {
      staffRows = params.staff.map((s, idx) => {
        const safeId = Number.isInteger(s.id) && s.id >= 1 ? s.id : idx + 1;
        return {
          ...s,
          id: safeId,
          group: normalizeStaffGroup(s.group, safeId),
          shifts: normalizeShiftsLength(s.shifts, daysInMonth),
        };
      });
    } else if (params.mode === 'auto') {
      const exactPrevYm = getPreviousYearMonth(params.yearMonth);
      const exactPrev = monthsMap[exactPrevYm];
      const baseSchedule = exactPrev || source;
      const holidays = loadHolidaysForMonth(params.yearMonth);
      const savedLeaves = await getAnnualLeavesFromFirestore(params.yearMonth);
      const leaveRecord = annualLeaveEntriesToRecord(savedLeaves);
      const offRecord = annualLeaveEntriesToOffRecord(savedLeaves);
      const generated = generateNextMonthSchedule({
        targetYearMonth: params.yearMonth,
        prevSchedule: baseSchedule,
        usedExactPreviousMonth: Boolean(exactPrev),
        holidays,
        annualLeaves: leaveRecord,
        designatedOffDays: offRecord,
      });
      staffRows = generated.staff;
      createdNotes = `자동 생성 · ${generated.summaryMessage}`;
    } else if (params.mode === 'generate') {
      const savedTemplate = await getBaseTemplateFromFirestore(params.yearMonth);
      if (!savedTemplate) {
        return {
          ok: false,
          error: `${formatYearMonthLabel(params.yearMonth)}의 저장된 기본 템플릿이 없습니다. 먼저 '기본 템플릿 생성'을 실행해 주세요.`,
        };
      }
      const holidays = loadHolidaysForMonth(params.yearMonth);
      const savedLeaves = await getAnnualLeavesFromFirestore(params.yearMonth);
      const leaveRecord = annualLeaveEntriesToRecord(savedLeaves);
      const offRecord = annualLeaveEntriesToOffRecord(savedLeaves);
      const generated = generateScheduleFromTemplate({
        targetYearMonth: params.yearMonth,
        baseTemplate: savedTemplate.staff,
        holidays,
        annualLeaves: leaveRecord,
        designatedOffDays: offRecord,
      });
      staffRows = generated.staff;
      createdNotes = `근무표 생성 · ${generated.summaryMessage}`;
    } else {
      const exactPrevYm = getPreviousYearMonth(params.yearMonth);
      const exactPrev = monthsMap[exactPrevYm];
      const baseSchedule = exactPrev || source;
      const holidays = loadHolidaysForMonth(params.yearMonth);
      const savedLeaves = await getAnnualLeavesFromFirestore(params.yearMonth);
      const leaveRecord = annualLeaveEntriesToRecord(savedLeaves);
      const offRecord = annualLeaveEntriesToOffRecord(savedLeaves);
      const generated = generateTemplateSchedule({
        targetYearMonth: params.yearMonth,
        prevSchedule: baseSchedule,
        usedExactPreviousMonth: Boolean(exactPrev),
        holidays,
        annualLeaves: leaveRecord,
        designatedOffDays: offRecord,
      });
      staffRows = generated.staff;
      createdNotes = `기본 템플릿 생성 · ${generated.summaryMessage}`;
      const savedTemplate = await saveBaseTemplateToFirestore(
        params.yearMonth,
        staffRows,
        firebaseUser.uid,
        createdNotes
      );
      showToast(
        `${formatYearMonthLabel(params.yearMonth)} 기본 템플릿이 생성되었습니다. 별도 창에서 확인·수정하세요.`
      );
      return { ok: true, savedTemplate };
    }

    const created: MonthlySchedule = {
      yearMonth: params.yearMonth,
      title: params.title || `${formatYearMonthLabel(params.yearMonth)} 근무표`,
      status: params.status,
      updatedAt: new Date().toISOString(),
      ...(createdNotes ? { notes: createdNotes } : {}),
      staff: staffRows,
    };

    const existed = await recreateMonthInFirestore(created, firebaseUser.uid);
    hasUserSelectedMonthRef.current = true;
    setSelectedYearMonth(params.yearMonth);
    showToast(
      `${formatYearMonthLabel(params.yearMonth)} 근무표가 ${
        existed ? '기존 데이터를 삭제하고 새로 생성' : '생성'
      }되었습니다.${createdNotes ? ` (${createdNotes})` : ''}`
    );
    return { ok: true };
  };

  const handleGrantAdmin = async (uid: string, label: string, email?: string) => {
    if (!firebaseUser || !isAdmin) return;
    await grantAdminByUid(uid, label, firebaseUser.uid, email);
    showToast('공동 관리자 권한이 등록되었습니다.');
  };

  const handleUpdateAdminLabel = async (uid: string, label: string) => {
    if (!firebaseUser || !isAdmin) return;
    await updateAdminLabelInFirestore(uid, label);
    showToast('공동 관리자 이름이 수정되었습니다.');
  };

  const handleDeleteAdmin = async (uid: string) => {
    if (!firebaseUser || !isAdmin) return;
    await deleteAdminInFirestore(uid);
    showToast('공동 관리자 권한이 삭제되었습니다.');
  };

  const handleSubmitAdminRequest = async (label: string) => {
    if (!firebaseUser || !firebaseUser.emailVerified || !firebaseUser.email) return;
    await submitAdminRequest(firebaseUser.uid, firebaseUser.email, label);
    showToast('공동 관리자 권한 요청을 전송했습니다.');
  };

  const handleCancelAdminRequest = async () => {
    if (!firebaseUser) return;
    await cancelAdminRequest(firebaseUser.uid);
    showToast('공동 관리자 권한 요청을 취소했습니다.');
  };

  const handleApproveAdminRequest = async (req: AdminRequestDoc) => {
    if (!firebaseUser || !isBootstrapAdmin) return;
    await approveAdminRequest(req, firebaseUser.uid);
    showToast(`${req.label}님에게 공동 관리자 권한을 부여했습니다.`);
  };

  const handleRejectAdminRequest = async (uid: string) => {
    if (!firebaseUser || !isBootstrapAdmin) return;
    await rejectAdminRequest(uid);
    showToast('권한 요청을 거절(삭제)했습니다.');
  };

  const handleToggleFavorite = (staffId: number) => {
    if (favoriteStaffId === staffId) {
      setFavoriteStaffId(null);
      try {
        localStorage.removeItem(FAV_STORAGE_KEY);
      } catch {
        // ignore
      }
      showToast('내 이름 고정이 해제되었습니다.');
    } else {
      setFavoriteStaffId(staffId);
      try {
        localStorage.setItem(FAV_STORAGE_KEY, String(staffId));
      } catch {
        // ignore
      }
      const staff = currentSchedule.staff.find((s) => s.id === staffId);
      if (staff) {
        showToast(`'${getStaffBaseName(staff.name)}'님이 내 근무표로 고정되었습니다.`);
      }
    }
  };

  const handleJumpToFavorite = () => {
    if (!favoriteStaffId) return;
    setSelectedStaffId(favoriteStaffId);
    setActiveTab('personal');
    showToast('고정된 내 근무표로 이동했습니다.');
  };

  const handleInstallAction = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted') {
        showToast('스마트 근무표 앱이 홈 화면에 설치되었습니다.');
      }
      return;
    }
    setShowIOSGuide(true);
  };

  const highlightDay = useMemo(() => {
    const now = new Date();
    const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    if (selectedYearMonth === currentYm) return now.getDate();
    if (selectedYearMonth === '2026-12') return 3;
    return null;
  }, [selectedYearMonth]);

  const favoriteStaff = useMemo(
    () => currentSchedule.staff.find((s) => s.id === favoriteStaffId) || null,
    [currentSchedule.staff, favoriteStaffId]
  );

  const navItems: Array<{ id: AppTab; label: string; icon: typeof UserIcon }> = [
    { id: 'personal', label: '개인별', icon: UserIcon },
    { id: 'daily', label: '날짜별', icon: CalendarDays },
    { id: 'matrix', label: '전체 표', icon: TableProperties },
    { id: 'admin', label: '관리자 편성', icon: ShieldCheck },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Compact Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div
          className={`mx-auto py-2.5 flex items-center justify-between gap-3 ${
            activeTab === 'matrix' || activeTab === 'admin' ? 'max-w-full px-2 sm:px-3' : 'max-w-7xl px-3 sm:px-6'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <CalendarCheck className="w-4 h-4" />
            </div>
            <span className="text-sm sm:text-base font-bold text-slate-900 whitespace-nowrap shrink-0">
              스마트 근무표
            </span>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <select
              value={currentSchedule.yearMonth}
              onChange={(e) => handleSelectMonth(e.target.value)}
              aria-label="월별 근무표 선택"
              className="min-h-[38px] px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-xl text-xs sm:text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 tabular-nums"
            >
              {months.map((m) => (
                <option key={m.yearMonth} value={m.yearMonth}>
                  {formatYearMonthLabel(m.yearMonth)}
                  {m.status === 'draft' ? ' (작성 중)' : ''}
                </option>
              ))}
            </select>

            {favoriteStaff && (
              <button
                type="button"
                onClick={handleJumpToFavorite}
                className="hidden sm:inline-flex min-h-[38px] items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold hover:bg-amber-100 whitespace-nowrap shrink-0 transition-colors"
              >
                <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                <span>{getStaffBaseName(favoriteStaff.name)}</span>
              </button>
            )}

            {!isInstalled && (isInstallable || isIOS) && (
              <button
                type="button"
                onClick={handleInstallAction}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isIOS ? '홈 추가' : '앱 설치'}</span>
              </button>
            )}
          </div>
        </div>

        <div
          className={`mx-auto pb-2 ${
            activeTab === 'matrix' || activeTab === 'admin' ? 'max-w-full px-2 sm:px-3' : 'max-w-7xl px-3 sm:px-6'
          }`}
        >
          <nav className="grid grid-cols-4 gap-1 bg-slate-100 p-1 rounded-xl">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'daily' && activeTab !== 'daily') {
                      const now = new Date();
                      const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
                      if (selectedYearMonth === currentYm) {
                        setSelectedDailyDate(now.getDate());
                      }
                    }
                    setActiveTab(item.id);
                  }}
                  className={`min-h-[38px] py-1.5 px-2 rounded-lg text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-white text-indigo-600 font-bold shadow-xs'
                      : 'text-slate-600 font-semibold hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main
        className={`flex-1 w-full mx-auto py-4 pb-16 ${
          activeTab === 'matrix' || activeTab === 'admin' ? 'max-w-full px-2 sm:px-3' : 'max-w-7xl px-3 sm:px-6'
        }`}
      >
        {activeTab === 'personal' && (
          <PersonalView
            schedule={currentSchedule}
            selectedStaffId={selectedStaffId}
            favoriteStaffId={favoriteStaffId}
            highlightDay={highlightDay}
            onSelectStaff={setSelectedStaffId}
            onToggleFavorite={handleToggleFavorite}
            onOpenDayDetail={(staff, day) => setDetailModal({ staff, day })}
          />
        )}

        {activeTab === 'daily' && (
          <DailyView
            schedule={currentSchedule}
            selectedDay={selectedDailyDate}
            highlightDay={highlightDay}
            favoriteStaffId={favoriteStaffId}
            onSelectDay={setSelectedDailyDate}
            onJumpToStaff={(id) => {
              setSelectedStaffId(id);
              setActiveTab('personal');
            }}
          />
        )}

        {activeTab === 'matrix' && (
          <MatrixView
            schedule={currentSchedule}
            favoriteStaffId={favoriteStaffId}
            highlightDay={highlightDay}
            onJumpToStaff={(id) => {
              setSelectedStaffId(id);
              setActiveTab('personal');
            }}
            onOpenDayDetail={(staff, day) => setDetailModal({ staff, day })}
          />
        )}

        {activeTab === 'admin' && (
          <AdminScheduleView
            firebaseUser={firebaseUser}
            authReady={authReady}
            isAdmin={isAdmin}
            isBootstrapAdmin={isBootstrapAdmin}
            adminsList={adminsList}
            adminRequests={adminRequests}
            myAdminRequest={myAdminRequest}
            authError={authError}
            months={months}
            currentSchedule={currentSchedule}
            onGoogleLogin={() => handleGoogleLogin(false)}
            onGoogleRedirectLogin={() => handleGoogleLogin(true)}
            onLogout={handleGoogleLogout}
            onSaveSchedule={handleSaveScheduleToFirestore}
            onTogglePublish={handleTogglePublishInFirestore}
            onCreateMonth={handleCreateMonthInFirestore}
            onGrantAdmin={handleGrantAdmin}
            onUpdateAdminLabel={handleUpdateAdminLabel}
            onDeleteAdmin={handleDeleteAdmin}
            onSubmitAdminRequest={handleSubmitAdminRequest}
            onCancelAdminRequest={handleCancelAdminRequest}
            onApproveAdminRequest={handleApproveAdminRequest}
            onRejectAdminRequest={handleRejectAdminRequest}
            onShowToast={showToast}
          />
        )}
      </main>

      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white shadow-lg">
          <WifiOff className="w-3.5 h-3.5" />
          <span>오프라인 모드 — 저장된 근무표를 표시 중입니다</span>
        </div>
      )}

      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs sm:text-sm font-medium px-4 py-2.5 rounded-full shadow-lg flex items-center gap-2 whitespace-nowrap">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {detailModal && (
        <DayDetailModal
          schedule={currentSchedule}
          staff={detailModal.staff}
          day={detailModal.day}
          onClose={() => setDetailModal(null)}
          onGoToDaily={(day) => {
            setSelectedDailyDate(day);
            setActiveTab('daily');
          }}
        />
      )}

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowIOSGuide(false);
          }}
        >
          <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-2xl p-5 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <img
                  src={`${import.meta.env.BASE_URL}pwa-192x192.png`}
                  alt="근무표 앱 아이콘"
                  className="w-10 h-10 rounded-xl border border-slate-200"
                />
                <div>
                  <h3 className="text-base font-bold text-slate-900">폰 홈 화면에 앱 설치</h3>
                  <p className="text-xs text-slate-500">오프라인에서도 빠르게 열어볼 수 있습니다</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 space-y-2">
              <p className="font-bold">Safari / 모바일 브라우저 설치 안내</p>
              <ol className="list-decimal list-inside space-y-1.5 text-indigo-900">
                <li>브라우저 하단(또는 상단)의 <strong>공유</strong> 또는 <strong>메뉴(⋮)</strong> 버튼을 누르세요.</li>
                <li><strong>&lsquo;홈 화면에 추가&rsquo;</strong> 또는 <strong>&lsquo;앱 설치&rsquo;</strong>를 선택하세요.</li>
                <li>오른쪽 위 <strong>추가</strong>를 누르면 홈 화면에 아이콘이 생성됩니다.</li>
              </ol>
            </div>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full min-h-[44px] rounded-xl bg-indigo-600 text-white text-xs font-bold"
            >
              확인
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
