import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Cloud,
  CloudOff,
  FileUp,
  Film,
  GraduationCap,
  Home,
  Menu,
  Moon,
  MoreVertical,
  Play,
  RefreshCw,
  Sparkles,
  Sun,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AiGeneratorView } from './components/AiGeneratorView';
import { ClassDetailView } from './components/ClassDetailView';
import { HomeDashboard } from './components/HomeDashboard';
import { Logo } from './components/Logo';
import { MistakesView } from './components/MistakesView';
import { NotificationBell } from './components/NotificationBell';
import { ProfileView } from './components/ProfileView';
import { ResultView } from './components/ResultView';
import { StartTestView } from './components/StartTestView';
import { TestEngine } from './components/TestEngine';
import { ToastContainer } from './components/Toast';
import { UploadPaperView } from './components/UploadPaperView';
import { VideoGeneratorView } from './components/VideoGeneratorView';
import { StoreProvider, useStore } from './context/StoreContext';
import type { AppNotification, AppView, ClassTab } from './types';
import { doesItemMatchClass } from './utils/classHelpers';

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: Home },
  { id: 'class-detail', label: 'My Class', icon: GraduationCap },
  { id: 'start-test', label: 'Start Test', icon: Play },
  { id: 'video-generator', label: 'Video Generator', icon: Film },
  { id: 'upload-paper', label: 'Upload Paper', icon: FileUp },
  { id: 'ai-generator', label: 'AI Generator', icon: Sparkles },
  { id: 'mistakes', label: 'My Mistakes', icon: AlertCircle },
  { id: 'profile', label: 'Profile & Settings', icon: User },
];

const VIEW_TITLES: Record<AppView, string> = {
  dashboard: 'Dashboard',
  'class-detail': 'Class Overview',
  'start-test': 'Start New Test',
  'test-engine': 'Live Test',
  result: 'Test Result',
  mistakes: 'My Mistakes',
  'upload-paper': 'Upload Question Paper',
  'ai-generator': 'AI Question Generator',
  'video-generator': 'Question Video Generator',
  profile: 'Profile & Settings',
};

const VALID_VIEWS = new Set<AppView>([
  'dashboard',
  'class-detail',
  'start-test',
  'test-engine',
  'result',
  'mistakes',
  'upload-paper',
  'ai-generator',
  'video-generator',
  'profile',
]);

const VALID_TABS = new Set<ClassTab>(['questions', 'test', 'videos', 'pdf']);

interface NavHistoryState {
  view: AppView;
  classId: string;
  classTab: ClassTab;
  quickSubjectId: string;
}

function parseNavStateFromUrl(hasActiveSession: boolean, fallbackClassId: string): NavHistoryState {
  const defaults: NavHistoryState = {
    view: 'dashboard',
    classId: fallbackClassId || '',
    classTab: 'questions',
    quickSubjectId: 'all',
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const params = new URLSearchParams(window.location.search);
    const v = params.get('v') as AppView | null;
    const c = params.get('c');
    const t = params.get('t') as ClassTab | null;
    if (v && VALID_VIEWS.has(v)) {
      if (v === 'test-engine' && !hasActiveSession) {
        defaults.view = 'dashboard';
      } else if (v === 'result') {
        defaults.view = 'dashboard';
      } else {
        defaults.view = v;
      }
    }
    if (c) defaults.classId = c;
    if (t && VALID_TABS.has(t)) defaults.classTab = t;
  } catch {
    // ignore malformed URL params
  }
  return defaults;
}

function buildSearchUrl(state: NavHistoryState): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  if (state.view === 'dashboard') {
    url.searchParams.delete('v');
    url.searchParams.delete('t');
    if (state.classId) url.searchParams.set('c', state.classId);
    else url.searchParams.delete('c');
  } else {
    url.searchParams.set('v', state.view);
    if (state.classId) url.searchParams.set('c', state.classId);
    else url.searchParams.delete('c');
    if (state.view === 'class-detail') url.searchParams.set('t', state.classTab);
    else url.searchParams.delete('t');
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

const AppShell: React.FC = () => {
  const {
    store,
    selectedClassId,
    selectedClass,
    selectClass,
    syncStatus,
    refreshQuestionBank,
    activeSession,
    lastResult,
    setLastResult,
    toggleTheme,
    updateSettings,
    pushToast,
  } = useStore();

  const [navState, setNavState] = useState<NavHistoryState>(() =>
    parseNavStateFromUrl(Boolean(activeSession), selectedClassId)
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [classMenuOpen, setClassMenuOpen] = useState(false);
  const [syncingManual, setSyncingManual] = useState(false);
  const classMenuRef = useRef<HTMLDivElement | null>(null);

  const activeClassId = selectedClassId || navState.classId;

  // Keep localStorage selectedClass synced if URL ?c=... specified a valid class on cold load
  useEffect(() => {
    if (navState.classId && store.classes.some((c) => c.id === navState.classId) && navState.classId !== selectedClassId) {
      selectClass(navState.classId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.classes.length]);

  useEffect(() => {
    if (!classMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (classMenuRef.current && !classMenuRef.current.contains(e.target as Node)) {
        setClassMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setClassMenuOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, [classMenuOpen]);

  // Browser History API initialization + Android hardware Back support page-by-page
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.replaceState(navState, '', buildSearchUrl(navState));

    const handlePopState = (event: PopStateEvent) => {
      const incoming = event.state as Partial<NavHistoryState> | null;
      if (incoming && incoming.view && VALID_VIEWS.has(incoming.view)) {
        if (incoming.classId) selectClass(incoming.classId);
        setNavState({
          view: incoming.view,
          classId: incoming.classId || '',
          classTab: incoming.classTab && VALID_TABS.has(incoming.classTab) ? incoming.classTab : 'questions',
          quickSubjectId: incoming.quickSubjectId || 'all',
        });
      } else {
        setNavState(parseNavStateFromUrl(Boolean(activeSession), selectedClassId));
      }
      setMobileMenuOpen(false);
      setClassMenuOpen(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commitNavigation = useCallback((next: NavHistoryState) => {
    setNavState((prev) => {
      const sameTarget =
        prev.view === next.view &&
        prev.classId === next.classId &&
        prev.classTab === next.classTab &&
        prev.quickSubjectId === next.quickSubjectId;
      if (!sameTarget && typeof window !== 'undefined') {
        window.history.pushState(next, '', buildSearchUrl(next));
      }
      return next;
    });
    setMobileMenuOpen(false);
    setClassMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const navigate = useCallback(
    (nextView: AppView) => {
      commitNavigation({
        ...navState,
        classId: activeClassId,
        view: nextView,
      });
    },
    [commitNavigation, navState, activeClassId]
  );

  // Selecting class from ⋮ menu OR class thumbnail selects globally, saves to localStorage, and opens ONLY that class
  const handleSelectAndOpenClass = useCallback(
    (classId: string, tab: ClassTab = 'questions') => {
      selectClass(classId);
      commitNavigation({
        view: 'class-detail',
        classId,
        classTab: tab,
        quickSubjectId: 'all',
      });
    },
    [selectClass, commitNavigation]
  );

  const handleClassTabChange = useCallback(
    (tab: ClassTab) => {
      commitNavigation({
        ...navState,
        view: 'class-detail',
        classId: activeClassId,
        classTab: tab,
      });
    },
    [commitNavigation, navState, activeClassId]
  );

  const handleStartQuickSubject = useCallback(
    (subjectId: string) => {
      commitNavigation({
        ...navState,
        view: 'start-test',
        classId: activeClassId,
        quickSubjectId: subjectId,
      });
    },
    [commitNavigation, navState, activeClassId]
  );

  const handleConfigureClassTest = useCallback(
    (options: { classId?: string; subjectId?: string }) => {
      const cid = options.classId || activeClassId;
      if (options.classId) selectClass(options.classId);
      commitNavigation({
        ...navState,
        view: 'start-test',
        classId: cid,
        quickSubjectId: options.subjectId || 'all',
      });
    },
    [commitNavigation, navState, activeClassId, selectClass]
  );

  const handleOpenVideoGenerator = useCallback(
    (classId?: string) => {
      const cid = classId || activeClassId;
      if (classId) selectClass(classId);
      commitNavigation({
        ...navState,
        view: 'video-generator',
        classId: cid,
      });
    },
    [commitNavigation, navState, activeClassId, selectClass]
  );

  const handleViewAttempt = useCallback(
    (attemptId: string) => {
      const found = store.attempts.find((a) => a.id === attemptId);
      if (found) {
        setLastResult(found);
        commitNavigation({
          ...navState,
          view: 'result',
        });
      }
    },
    [store.attempts, setLastResult, commitNavigation, navState]
  );

  const handleSelectNotification = useCallback(
    (item: AppNotification) => {
      if (item.classId) {
        handleSelectAndOpenClass(item.classId, item.targetTab);
        return;
      }
      if (item.kind === 'video') {
        navigate('video-generator');
      } else if (item.kind === 'testSet') {
        navigate('start-test');
      } else {
        navigate('dashboard');
      }
    },
    [handleSelectAndOpenClass, navigate]
  );

  const handleManualSync = async () => {
    setSyncingManual(true);
    await refreshQuestionBank();
    setSyncingManual(false);
    pushToast('info', 'Question bank refreshed.');
  };

  const classQuestionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    store.classes.forEach((cls) => {
      counts.set(cls.id, store.questions.filter((q) => doesItemMatchClass(q, cls)).length);
    });
    return counts;
  }, [store.classes, store.questions]);

  const { view, classTab, quickSubjectId } = navState;
  const inTestEngine = view === 'test-engine';

  const syncLabel =
    syncStatus.state === 'live'
      ? 'Live Firestore connected'
      : syncStatus.state === 'connecting'
        ? 'Connecting Firestore…'
        : 'Offline';

  return (
    <div className="min-h-screen app-backdrop flex overflow-x-hidden">
      {/* Desktop Sidebar */}
      {!inTestEngine && (
        <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 lg:left-0 bg-white/85 dark:bg-[#080f22]/90 backdrop-blur-xl border-r border-slate-200/80 dark:border-slate-800/80 z-30">
          <div className="px-5 py-5 border-b border-slate-200/70 dark:border-slate-800/70">
            <button type="button" onClick={() => navigate('dashboard')} className="text-left">
              <Logo showTagline />
            </button>
          </div>

          <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'class-detail' && activeClassId) {
                      handleSelectAndOpenClass(activeClassId, classTab);
                    } else {
                      navigate(item.id);
                    }
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'brand-gradient-bg text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {item.id === 'class-detail' && selectedClass ? selectedClass.name : item.label}
                    </span>
                  </span>
                  {item.id === 'mistakes' && store.mistakes.length > 0 && (
                    <span
                      className={`text-xs font-mono-num font-semibold ${
                        active ? 'text-white/90' : 'text-rose-500 dark:text-rose-400'
                      }`}
                    >
                      {store.mistakes.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-3 border-t border-slate-200/70 dark:border-slate-800/70 space-y-2.5">
            <button
              type="button"
              onClick={handleManualSync}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px] text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors text-left"
              title="Refresh live question bank"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                {syncStatus.state === 'live' ? (
                  <Cloud className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : syncStatus.state === 'connecting' ? (
                  <RefreshCw className="w-3.5 h-3.5 text-blue-500 animate-spin shrink-0" />
                ) : (
                  <CloudOff className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                )}
                <span className="truncate">{syncLabel}</span>
              </span>
              <RefreshCw className={`w-3 h-3 shrink-0 opacity-60 ${syncingManual ? 'animate-spin' : ''}`} />
            </button>

            <div className="flex items-center justify-between px-1 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Toggle theme"
              >
                {store.settings.theme === 'dark' ? (
                  <>
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    Light
                  </>
                ) : (
                  <>
                    <Moon className="w-3.5 h-3.5 text-indigo-500" />
                    Dark
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ soundEnabled: !store.settings.soundEnabled })}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Toggle sound"
              >
                {store.settings.soundEnabled ? (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
                    Sound
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5" />
                    Muted
                  </>
                )}
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-slate-950/60 backdrop-blur-sm animate-fade-in"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-72 max-w-[82vw] h-full bg-white dark:bg-[#080f22] border-r border-slate-200 dark:border-slate-800 flex flex-col p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <Logo showTagline />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 py-4 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'class-detail' && activeClassId) {
                        handleSelectAndOpenClass(activeClassId, classTab);
                      } else {
                        navigate(item.id);
                      }
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl text-sm font-medium ${
                      active
                        ? 'brand-gradient-bg text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">
                        {item.id === 'class-detail' && selectedClass ? selectedClass.name : item.label}
                      </span>
                    </span>
                    {item.id === 'mistakes' && store.mistakes.length > 0 && (
                      <span className="text-xs font-mono-num">{store.mistakes.length}</span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <button
                type="button"
                onClick={handleManualSync}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs text-slate-600 dark:text-slate-300 bg-slate-100/80 dark:bg-slate-900/60"
              >
                <span className="flex items-center gap-2 truncate">
                  {syncStatus.state === 'live' ? (
                    <Cloud className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <CloudOff className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  )}
                  <span className="truncate">{syncLabel}</span>
                </span>
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncingManual ? 'animate-spin' : ''}`} />
              </button>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                >
                  {store.settings.theme === 'dark' ? (
                    <Sun className="w-4 h-4 text-amber-400" />
                  ) : (
                    <Moon className="w-4 h-4 text-indigo-500" />
                  )}
                  {store.settings.theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ soundEnabled: !store.settings.soundEnabled })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                >
                  {store.settings.soundEnabled ? (
                    <Volume2 className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <VolumeX className="w-4 h-4" />
                  )}
                  {store.settings.soundEnabled ? 'Sound On' : 'Muted'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className={`flex-1 flex flex-col min-w-0 ${!inTestEngine ? 'lg:pl-64' : ''}`}>
        {/* Top Header */}
        {!inTestEngine && (
          <header className="sticky top-0 z-30 h-14 px-2.5 sm:px-6 lg:px-8 flex items-center justify-between gap-2 bg-white/90 dark:bg-[#060b19]/90 backdrop-blur-lg border-b border-slate-200/75 dark:border-slate-800/75">
            <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 -ml-1 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => navigate('dashboard')}
                className="lg:hidden shrink-0"
                aria-label="SMART TEST AI Home"
              >
                <Logo hideTextOnMobile />
              </button>

              <span className="hidden lg:inline text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                {VIEW_TITLES[view]}
              </span>

              {/* Always-visible Active Class Indicator in Top Header */}
              {selectedClass && (
                <button
                  type="button"
                  onClick={() => handleSelectAndOpenClass(selectedClass.id, 'questions')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600/12 dark:bg-sky-500/15 border border-blue-500/30 text-blue-700 dark:text-sky-300 text-xs font-bold truncate max-w-[155px] sm:max-w-[240px] hover:bg-blue-600/20 transition-colors"
                  title={`Selected Class: ${selectedClass.name}`}
                >
                  <GraduationCap className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{selectedClass.name}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleManualSync}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                title="Refresh live question bank"
              >
                {syncStatus.state === 'live' ? (
                  <Cloud className="w-3.5 h-3.5 text-emerald-500" />
                ) : syncStatus.state === 'connecting' ? (
                  <RefreshCw className="w-3.5 h-3.5 text-blue-500 animate-spin" />
                ) : (
                  <CloudOff className="w-3.5 h-3.5 text-amber-500" />
                )}
              </button>

              {/* Notifications Bell with Red Badge */}
              <NotificationBell onSelectNotification={handleSelectNotification} />

              <button
                type="button"
                onClick={toggleTheme}
                className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                title={store.settings.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                aria-label="Switch theme"
              >
                {store.settings.theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-amber-400" />
                ) : (
                  <Moon className="w-4 h-4 text-indigo-500" />
                )}
              </button>

              {/* Top-Right Three-Dot (⋮) Class Select karo Menu */}
              <div ref={classMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setClassMenuOpen((v) => !v)}
                  className="p-2 rounded-xl text-slate-700 dark:text-slate-100 bg-slate-100/80 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-colors"
                  aria-label="Class Select karo"
                  aria-expanded={classMenuOpen}
                  title="Class Select karo"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>

                {classMenuOpen && (
                  <div
                    className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-11 w-[calc(100vw-1rem)] sm:w-72 max-w-[300px] rounded-2xl bg-white dark:bg-[#0d162d] border border-slate-200 dark:border-slate-700 shadow-2xl z-50 overflow-hidden animate-fade-in"
                    role="menu"
                    aria-label="Class Select karo"
                  >
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        Class Select karo
                      </span>
                      <button
                        type="button"
                        onClick={() => setClassMenuOpen(false)}
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                        aria-label="Close class menu"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="max-h-72 overflow-y-auto py-1.5">
                      {store.classes.length === 0 ? (
                        <div className="px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                          No Firestore classes available yet.
                        </div>
                      ) : (
                        store.classes.map((cls) => {
                          const isSelected = cls.id === activeClassId;
                          const qCount = classQuestionCounts.get(cls.id) ?? 0;
                          return (
                            <button
                              key={cls.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isSelected}
                              onClick={() => handleSelectAndOpenClass(cls.id, 'questions')}
                              className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-2 transition-colors ${
                                isSelected
                                  ? 'bg-blue-600/12 dark:bg-sky-500/15 text-blue-700 dark:text-sky-300 font-bold'
                                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <GraduationCap className="w-4 h-4 shrink-0" />
                                <span className="text-xs sm:text-sm truncate">{cls.name}</span>
                              </span>
                              <span className="flex items-center gap-1.5 shrink-0">
                                <span className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                                  {qCount} Qs
                                </span>
                                {isSelected && <Check className="w-4 h-4 text-blue-600 dark:text-sky-400" />}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>
        )}

        <main className="flex-1 px-3 sm:px-6 lg:px-8 py-5 sm:py-8 pb-20 lg:pb-10 w-full max-w-7xl mx-auto min-w-0">
          {view === 'dashboard' && (
            <HomeDashboard
              onNavigate={navigate}
              onOpenClass={(cid) => handleSelectAndOpenClass(cid, 'questions')}
              onStartQuickSubject={handleStartQuickSubject}
              onViewAttempt={handleViewAttempt}
            />
          )}
          {view === 'class-detail' && (
            <ClassDetailView
              classId={activeClassId}
              activeTab={classTab}
              onTabChange={handleClassTabChange}
              onNavigate={navigate}
              onConfigureTest={handleConfigureClassTest}
              onGenerateVideo={handleOpenVideoGenerator}
            />
          )}
          {view === 'start-test' && (
            <StartTestView
              key={`${activeClassId}:${quickSubjectId}`}
              initialClassId={activeClassId || 'all'}
              initialSubjectId={quickSubjectId}
              onNavigate={navigate}
            />
          )}
          {view === 'test-engine' && <TestEngine onNavigate={navigate} />}
          {view === 'result' && <ResultView attempt={lastResult} onNavigate={navigate} />}
          {view === 'mistakes' && <MistakesView onNavigate={navigate} />}
          {view === 'upload-paper' && <UploadPaperView onNavigate={navigate} />}
          {view === 'ai-generator' && <AiGeneratorView onNavigate={navigate} />}
          {view === 'video-generator' && (
            <VideoGeneratorView
              key={activeClassId}
              initialClassId={activeClassId || 'all'}
            />
          )}
          {view === 'profile' && <ProfileView onViewAttempt={handleViewAttempt} />}

          {!inTestEngine && (
            <footer className="mt-10 pt-5 border-t border-slate-200/70 dark:border-slate-800/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>SMART TEST AI · Learn • Practice • Test • Improve</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300">Developer: EZAAN</span>
            </footer>
          )}
        </main>
      </div>

      {/* Compact Mobile Bottom Navigation */}
      {!inTestEngine && (
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-20 h-14 bg-white/95 dark:bg-[#080f22]/95 backdrop-blur-lg border-t border-slate-200 dark:border-slate-800 grid grid-cols-6 items-center px-0.5">
          {([
            { id: 'dashboard', label: 'Home', icon: Home },
            { id: 'class-detail', label: 'Class', icon: GraduationCap },
            { id: 'start-test', label: 'Test', icon: Play },
            { id: 'video-generator', label: 'Video', icon: Film },
            { id: 'ai-generator', label: 'AI', icon: Sparkles },
            { id: 'profile', label: 'Settings', icon: User },
          ] as const).map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'class-detail' && activeClassId) {
                    handleSelectAndOpenClass(activeClassId, classTab);
                  } else {
                    navigate(item.id);
                  }
                }}
                className={`min-w-0 flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium transition-colors ${
                  active ? 'text-blue-600 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate max-w-full px-0.5">{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      <ToastContainer />
    </div>
  );
};

export default function App() {
  return (
    <StoreProvider>
      <AppShell />
    </StoreProvider>
  );
}
