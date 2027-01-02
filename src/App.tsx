import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  Settings,
  Sparkles,
  Sun,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AiGeneratorView } from './components/AiGeneratorView';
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
import { APP_VERSION, StoreProvider, type ToastActionTarget, useStore } from './context/StoreContext';
import type { AppNotification, AppView, ClassTab } from './types';
import { CLASS_GRADIENTS, doesItemMatchClass } from './utils/classHelpers';

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Home', icon: Home },
  { id: 'start-test', label: 'Start Test', icon: Play },
  { id: 'video-generator', label: 'Video Generator', icon: Film },
  { id: 'upload-paper', label: 'Upload Paper', icon: FileUp },
  { id: 'ai-generator', label: 'AI Generator', icon: Sparkles },
  { id: 'mistakes', label: 'My Mistakes', icon: AlertCircle },
  { id: 'profile', label: 'Profile & Settings', icon: User },
];

const VIEW_TITLES: Record<AppView, string> = {
  dashboard: 'Home',
  'class-detail': 'Home',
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
    if (v === 'class-detail') {
      defaults.view = 'dashboard';
    } else if (v && VALID_VIEWS.has(v)) {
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
  if (state.view === 'dashboard' || state.view === 'class-detail') {
    url.searchParams.delete('v');
    if (state.classId) url.searchParams.set('c', state.classId);
    else url.searchParams.delete('c');
    if (state.classTab !== 'questions') url.searchParams.set('t', state.classTab);
    else url.searchParams.delete('t');
  } else {
    url.searchParams.set('v', state.view);
    if (state.classId) url.searchParams.set('c', state.classId);
    else url.searchParams.delete('c');
    url.searchParams.delete('t');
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
  const [classDrawerOpen, setClassDrawerOpen] = useState(false);
  const [syncingManual, setSyncingManual] = useState(false);
  const [drawerThumbFailed, setDrawerThumbFailed] = useState<Record<string, boolean>>({});

  const activeClassId = selectedClassId || navState.classId;

  // Keep document title reflective of active class
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = selectedClass
      ? `${selectedClass.name} | SMART TEST AI`
      : 'SMART TEST AI — Learn • Practice • Test • Improve';
  }, [selectedClass]);

  // Keep localStorage selectedClass synced if URL ?c=... specified a valid class on cold load
  useEffect(() => {
    if (navState.classId && store.classes.some((c) => c.id === navState.classId) && navState.classId !== selectedClassId) {
      selectClass(navState.classId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.classes.length]);

  useEffect(() => {
    if (!classDrawerOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setClassDrawerOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [classDrawerOpen]);

  // Browser History API initialization + Android hardware Back support page-by-page
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.replaceState(navState, '', buildSearchUrl(navState));

    const handlePopState = (event: PopStateEvent) => {
      const incoming = event.state as Partial<NavHistoryState> | null;
      if (incoming && incoming.view) {
        const mappedView = incoming.view === 'class-detail' ? 'dashboard' : incoming.view;
        if (VALID_VIEWS.has(mappedView)) {
          if (incoming.classId) selectClass(incoming.classId);
          setNavState({
            view: mappedView,
            classId: incoming.classId || '',
            classTab: incoming.classTab && VALID_TABS.has(incoming.classTab) ? incoming.classTab : 'questions',
            quickSubjectId: incoming.quickSubjectId || 'all',
          });
        }
      } else {
        setNavState(parseNavStateFromUrl(Boolean(activeSession), selectedClassId));
      }
      setMobileMenuOpen(false);
      setClassDrawerOpen(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commitNavigation = useCallback((next: NavHistoryState) => {
    const normalized: NavHistoryState = {
      ...next,
      view: next.view === 'class-detail' ? 'dashboard' : next.view,
    };
    setNavState((prev) => {
      const sameTarget =
        prev.view === normalized.view &&
        prev.classId === normalized.classId &&
        prev.classTab === normalized.classTab &&
        prev.quickSubjectId === normalized.quickSubjectId;
      if (!sameTarget && typeof window !== 'undefined') {
        window.history.pushState(normalized, '', buildSearchUrl(normalized));
      }
      return normalized;
    });
    setMobileMenuOpen(false);
    setClassDrawerOpen(false);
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

  // Selecting class from top-right ⋮ drawer closes drawer, saves to localStorage, and renders ONLY that class on Home
  const handleSelectClassFromDrawer = useCallback(
    (classId: string, tab: ClassTab = 'questions') => {
      selectClass(classId);
      commitNavigation({
        view: 'dashboard',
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
        view: 'dashboard',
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
        handleSelectClassFromDrawer(item.classId, item.targetTab);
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
    [handleSelectClassFromDrawer, navigate]
  );

  const handleToastAction = useCallback(
    (target: ToastActionTarget) => {
      const matched =
        (target.classId && store.classes.find((c) => c.id === target.classId)) ||
        ((target.classId || target.className) &&
          store.classes.find((c) =>
            doesItemMatchClass({ classId: target.classId, className: target.className }, c)
          ));

      const destTab: ClassTab = target.targetTab || 'questions';
      if (matched) {
        handleSelectClassFromDrawer(matched.id, destTab);
        return;
      }
      if (target.kind === 'video') {
        navigate('video-generator');
      } else if (target.kind === 'testSet') {
        navigate('start-test');
      } else {
        commitNavigation({
          view: 'dashboard',
          classId: activeClassId,
          classTab: destTab,
          quickSubjectId: 'all',
        });
      }
    },
    [store.classes, handleSelectClassFromDrawer, navigate, commitNavigation, activeClassId]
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
      ? 'Live Firestore synced'
      : syncStatus.state === 'connecting'
        ? 'Connecting Firestore…'
        : 'Offline';

  return (
    <div className="min-h-screen app-backdrop flex overflow-x-hidden">
      {/* Desktop Sidebar (NO class list here — classes live in top-right ⋮ drawer) */}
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
                  onClick={() => navigate(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'brand-gradient-bg text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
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

      {/* Left Mobile Navigation Drawer (NO class list here either) */}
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
                    onClick={() => navigate(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl text-sm font-medium ${
                      active
                        ? 'brand-gradient-bg text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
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

      {/* Right-Side ⋮ Drawer: "Class Select karo" + Firestore Classes + Settings/Profile/Developer */}
      {classDrawerOpen && !inTestEngine && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex justify-end animate-fade-in"
          onClick={() => setClassDrawerOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Class Select karo"
        >
          <aside
            className="w-80 max-w-[88vw] h-full bg-white dark:bg-[#080f22] border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                  Class Select karo
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Switch active class ({store.classes.length})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setClassDrawerOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close class selector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {store.classes.length === 0 ? (
                <div className="rounded-2xl p-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700">
                  {syncStatus.state === 'connecting'
                    ? 'Loading classes from Firestore…'
                    : 'No classes available yet.'}
                </div>
              ) : (
                store.classes.map((cls) => {
                  const isSelected = cls.id === activeClassId;
                  const qCount = classQuestionCounts.get(cls.id) ?? 0;
                  const grad = CLASS_GRADIENTS[cls.color ?? 'blue'] ?? CLASS_GRADIENTS.blue;
                  const showThumb = Boolean(cls.thumbnailUrl) && !drawerThumbFailed[cls.id];

                  return (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() => handleSelectClassFromDrawer(cls.id, 'questions')}
                      className={`w-full p-2.5 rounded-2xl border text-left flex items-center justify-between gap-3 transition-all ${
                        isSelected
                          ? 'bg-blue-600/12 dark:bg-sky-500/15 border-blue-500/50 text-blue-700 dark:text-sky-300 shadow-sm'
                          : 'bg-slate-50/70 dark:bg-slate-900/60 border-slate-200/80 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-blue-400/60'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`relative w-11 h-11 rounded-xl overflow-hidden shrink-0 bg-gradient-to-br ${grad} flex items-center justify-center text-white`}>
                          {showThumb ? (
                            <img
                              src={cls.thumbnailUrl}
                              alt={cls.name}
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setDrawerThumbFailed((prev) => ({ ...prev, [cls.id]: true }))
                              }
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <GraduationCap className="w-5 h-5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold truncate">{cls.name}</div>
                          <div className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                            {qCount} Qs
                          </div>
                        </div>
                      </div>

                      {isSelected && (
                        <span className="w-6 h-6 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/80 dark:bg-[#060b19]/70">
              <button
                type="button"
                onClick={() => navigate('profile')}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:border-blue-400 transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Settings className="w-4 h-4 text-blue-500" />
                  Profile & Settings
                </span>
                <span className="text-[11px] text-slate-400 truncate max-w-[90px]">
                  {store.profile.name}
                </span>
              </button>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
                >
                  {store.settings.theme === 'dark' ? (
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <Moon className="w-3.5 h-3.5 text-indigo-500" />
                  )}
                  {store.settings.theme === 'dark' ? 'Light' : 'Dark'}
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ soundEnabled: !store.settings.soundEnabled })}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
                >
                  {store.settings.soundEnabled ? (
                    <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  {store.settings.soundEnabled ? 'Sound' : 'Muted'}
                </button>
              </div>

              <div className="pt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1">
                  {syncStatus.state === 'live' ? (
                    <Cloud className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <CloudOff className="w-3 h-3 text-amber-500" />
                  )}
                  {syncStatus.state === 'live' ? 'Live' : 'Sync'}
                </span>
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Developer: EZAAN • {APP_VERSION}
                </span>
              </div>
            </div>
          </aside>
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
                {view === 'dashboard' && selectedClass ? selectedClass.name : VIEW_TITLES[view]}
              </span>

              {/* Always-visible Active Class Title Pill in Top Header */}
              {selectedClass && (
                <button
                  type="button"
                  onClick={() => setClassDrawerOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600/12 dark:bg-sky-500/15 border border-blue-500/30 text-blue-700 dark:text-sky-300 text-xs font-bold truncate max-w-[165px] sm:max-w-[260px] hover:bg-blue-600/20 transition-colors"
                  title={`Active Class: ${selectedClass.name} (tap to change)`}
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

              {/* Live Notifications Bell with Red Badge */}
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

              {/* Top-Right Three-Dot (⋮) Side Drawer Trigger */}
              <button
                type="button"
                onClick={() => setClassDrawerOpen(true)}
                className="p-2 rounded-xl text-slate-700 dark:text-slate-100 bg-slate-100/80 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-colors"
                aria-label="Class Select karo"
                aria-expanded={classDrawerOpen}
                title="Class Select karo"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
            </div>
          </header>
        )}

        <main className="flex-1 px-3 sm:px-6 lg:px-8 py-5 sm:py-8 pb-20 lg:pb-10 w-full max-w-7xl mx-auto min-w-0">
          {(view === 'dashboard' || view === 'class-detail') && (
            <HomeDashboard
              classTab={classTab}
              onTabChange={handleClassTabChange}
              onNavigate={navigate}
              onConfigureTest={handleConfigureClassTest}
              onGenerateVideo={handleOpenVideoGenerator}
              onStartQuickSubject={handleStartQuickSubject}
              onViewAttempt={handleViewAttempt}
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
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Developer: EZAAN • {APP_VERSION}
              </span>
            </footer>
          )}
        </main>
      </div>

      {/* Compact Mobile Bottom Navigation (5 items, zero class list) */}
      {!inTestEngine && (
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-20 h-14 bg-white/95 dark:bg-[#080f22]/95 backdrop-blur-lg border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center px-1">
          {([
            { id: 'dashboard', label: 'Home', icon: Home },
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
                onClick={() => navigate(item.id)}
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

      <ToastContainer onToastAction={handleToastAction} />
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
