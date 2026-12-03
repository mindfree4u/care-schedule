import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  Download,
  ShieldCheck,
  Star,
  TableProperties,
  User,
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
  SEED_DECEMBER_2026,
} from './data/seedDecember2026.ts';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall.ts';
import type {
  AdminAuthStatus,
  MonthlySchedule,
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
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return { [SEED_DECEMBER_2026.yearMonth]: SEED_DECEMBER_2026 };
}

function writeCachedSchedule(schedule: MonthlySchedule): void {
  try {
    const existing = readCachedSchedules();
    existing[schedule.yearMonth] = schedule;
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(existing));
  } catch {
    // ignore storage errors
  }
}

export default function App() {
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const [activeTab, setActiveTab] = useState<AppTab>('personal');
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus>({
    configured: false,
    needsSetup: true,
    envManaged: false,
    authenticated: false,
  });

  const [months, setMonths] = useState<MonthSummary[]>([
    {
      yearMonth: SEED_DECEMBER_2026.yearMonth,
      title: SEED_DECEMBER_2026.title,
      status: SEED_DECEMBER_2026.status,
      staffCount: SEED_DECEMBER_2026.staff.length,
      daysInMonth: 31,
      updatedAt: SEED_DECEMBER_2026.updatedAt,
    },
  ]);

  const [selectedYearMonth, setSelectedYearMonth] = useState<string>(SEED_DECEMBER_2026.yearMonth);
  const [currentSchedule, setCurrentSchedule] = useState<MonthlySchedule>(() => {
    const cache = readCachedSchedules();
    return cache[SEED_DECEMBER_2026.yearMonth] || SEED_DECEMBER_2026;
  });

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

  const [selectedDailyDate, setSelectedDailyDate] = useState<number>(() => {
    const now = new Date();
    if (now.getFullYear() === 2026 && now.getMonth() === 11) {
      return now.getDate();
    }
    return 3;
  });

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

  const authHeaders = useMemo(() => {
    return adminToken ? { Authorization: `Bearer ${adminToken}` } : undefined;
  }, [adminToken]);

  const refreshAuthStatus = useCallback(async (tokenOverride?: string | null) => {
    try {
      const tok = tokenOverride !== undefined ? tokenOverride : adminToken;
      const res = await fetch('/api/admin/status', {
        headers: tok ? { Authorization: `Bearer ${tok}` } : undefined,
      });
      if (res.ok) {
        const data = (await res.json()) as AdminAuthStatus;
        setAuthStatus(data);
        if (!data.authenticated && tok) {
          setAdminToken(null);
        }
      }
    } catch {
      // keep offline state
    }
  }, [adminToken]);

  const fetchMonthSchedule = useCallback(
    async (ym: string, tokenOverride?: string | null) => {
      try {
        const tok = tokenOverride !== undefined ? tokenOverride : adminToken;
        const res = await fetch(`/api/months/${encodeURIComponent(ym)}`, {
          headers: tok ? { Authorization: `Bearer ${tok}` } : undefined,
        });
        if (res.ok) {
          const data = (await res.json()) as { schedule: MonthlySchedule };
          setCurrentSchedule(data.schedule);
          setSelectedYearMonth(data.schedule.yearMonth);
          writeCachedSchedule(data.schedule);
          const maxDays = getDaysInYearMonth(data.schedule.yearMonth);
          setSelectedDailyDate((prev) => Math.min(Math.max(1, prev), maxDays));
          return;
        }
      } catch {
        // fallback to cache
      }
      const cache = readCachedSchedules();
      if (cache[ym]) {
        setCurrentSchedule(cache[ym]);
        setSelectedYearMonth(ym);
      }
    },
    [adminToken]
  );

  const refreshMonths = useCallback(
    async (preferYm?: string, tokenOverride?: string | null) => {
      try {
        const tok = tokenOverride !== undefined ? tokenOverride : adminToken;
        const res = await fetch('/api/months', {
          headers: tok ? { Authorization: `Bearer ${tok}` } : undefined,
        });
        if (res.ok) {
          const data = (await res.json()) as { months: MonthSummary[] };
          if (Array.isArray(data.months) && data.months.length > 0) {
            setMonths(data.months);
            const targetYm =
              preferYm && data.months.some((m) => m.yearMonth === preferYm)
                ? preferYm
                : data.months.some((m) => m.yearMonth === selectedYearMonth)
                  ? selectedYearMonth
                  : data.months[0].yearMonth;
            await fetchMonthSchedule(targetYm, tok);
          }
        }
      } catch {
        const cache = readCachedSchedules();
        const cachedList: MonthSummary[] = Object.values(cache)
          .sort((a, b) => b.yearMonth.localeCompare(a.yearMonth))
          .map((m) => ({
            yearMonth: m.yearMonth,
            title: m.title,
            status: m.status,
            staffCount: m.staff.length,
            daysInMonth: getDaysInYearMonth(m.yearMonth),
            updatedAt: m.updatedAt,
          }));
        if (cachedList.length > 0) setMonths(cachedList);
      }
    },
    [adminToken, fetchMonthSchedule, selectedYearMonth]
  );

  useEffect(() => {
    refreshAuthStatus();
    refreshMonths();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAuthSuccess = async (token: string) => {
    setAdminToken(token);
    await refreshAuthStatus(token);
    await refreshMonths(selectedYearMonth, token);
  };

  const handleLogout = () => {
    setAdminToken(null);
    setAuthStatus((prev) => ({ ...prev, authenticated: false }));
    refreshMonths(undefined, null);
    showToast('관리자 모드에서 로그아웃했습니다.');
  };

  const handleSelectMonth = async (ym: string) => {
    setSelectedYearMonth(ym);
    await fetchMonthSchedule(ym);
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
        showToast(`'${staff.name}'님이 내 근무표로 고정되었습니다.`);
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

  // Highlight today's day only when viewing the matching year-month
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

  const navItems: Array<{ id: AppTab; label: string; icon: typeof User }> = [
    { id: 'personal', label: '개인별', icon: User },
    { id: 'daily', label: '날짜별', icon: CalendarDays },
    { id: 'matrix', label: '전체 표', icon: TableProperties },
    { id: 'admin', label: '관리자 편성', icon: ShieldCheck },
  ];

  // Ensure authHeaders reference isn't flagged unused
  void authHeaders;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Compact Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <CalendarCheck className="w-4 h-4" />
            </div>
            <span className="text-sm sm:text-base font-bold text-slate-900 whitespace-nowrap shrink-0">
              스마트 근무표
            </span>
          </div>

          {/* Month selector */}
          <div className="flex items-center gap-2 min-w-0">
            <select
              value={selectedYearMonth}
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
                <span>{favoriteStaff.name}</span>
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

        {/* Navigation tabs */}
        <div className="max-w-7xl mx-auto px-3 sm:px-6 pb-2">
          <nav className="grid grid-cols-4 gap-1 bg-slate-100 p-1 rounded-xl">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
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

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 pb-16">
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
            authStatus={authStatus}
            adminToken={adminToken}
            months={months}
            currentSchedule={currentSchedule}
            onAuthSuccess={handleAuthSuccess}
            onLogout={handleLogout}
            onSelectMonth={handleSelectMonth}
            onRefreshMonths={(targetYm) => refreshMonths(targetYm)}
            onShowToast={showToast}
          />
        )}
      </main>

      {/* Offline Indicator */}
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white shadow-lg">
          <WifiOff className="w-3.5 h-3.5" />
          <span>오프라인 모드 — 저장된 근무표를 표시 중입니다</span>
        </div>
      )}

      {/* Toast Message */}
      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs sm:text-sm font-medium px-4 py-2.5 rounded-full shadow-lg flex items-center gap-2 whitespace-nowrap">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Day Detail Modal */}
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

      {/* iOS / Browser Install Guide Modal */}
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
                  src="/pwa-192x192.png"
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
