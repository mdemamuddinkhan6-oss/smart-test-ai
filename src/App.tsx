import React, { useState } from 'react';
import {
  AlertCircle,
  Cloud,
  CloudOff,
  FileUp,
  Home,
  Menu,
  Moon,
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
import { ProfileView } from './components/ProfileView';
import { ResultView } from './components/ResultView';
import { StartTestView } from './components/StartTestView';
import { TestEngine } from './components/TestEngine';
import { ToastContainer } from './components/Toast';
import { UploadPaperView } from './components/UploadPaperView';
import { StoreProvider, useStore } from './context/StoreContext';
import type { AppView } from './types';

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: Home },
  { id: 'start-test', label: 'Start Test', icon: Play },
  { id: 'upload-paper', label: 'Upload Paper', icon: FileUp },
  { id: 'ai-generator', label: 'AI Generator', icon: Sparkles },
  { id: 'mistakes', label: 'My Mistakes', icon: AlertCircle },
  { id: 'profile', label: 'Profile & History', icon: User },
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
  profile: 'Profile & History',
};

const AppShell: React.FC = () => {
  const { store, syncStatus, refreshQuestionBank, lastResult, setLastResult, toggleTheme, updateSettings, pushToast } =
    useStore();
  const [view, setView] = useState<AppView>('dashboard');
  const [selectedClassId, setSelectedClassId] = useState<string>('class-9');
  const [quickClassId, setQuickClassId] = useState<string>('all');
  const [quickSubjectId, setQuickSubjectId] = useState<string>('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [syncingManual, setSyncingManual] = useState(false);

  const navigate = (nextView: AppView) => {
    setView(nextView);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenClass = (classId: string) => {
    setSelectedClassId(classId);
    navigate('class-detail');
  };

  const handleStartQuickSubject = (subjectId: string) => {
    setQuickClassId('all');
    setQuickSubjectId(subjectId);
    navigate('start-test');
  };

  const handleConfigureClassTest = (options: { classId?: string; subjectId?: string }) => {
    setQuickClassId(options.classId || 'all');
    setQuickSubjectId(options.subjectId || 'all');
    navigate('start-test');
  };

  const handleViewAttempt = (attemptId: string) => {
    const found = store.attempts.find((a) => a.id === attemptId);
    if (found) {
      setLastResult(found);
      navigate('result');
    }
  };

  const handleManualSync = async () => {
    setSyncingManual(true);
    await refreshQuestionBank();
    setSyncingManual(false);
    pushToast('info', 'Question bank refreshed.');
  };

  const inTestEngine = view === 'test-engine';

  const syncLabel =
    syncStatus.state === 'live'
      ? 'Live question bank connected'
      : syncStatus.state === 'connecting'
        ? 'Connecting question bank…'
        : 'Offline fallback active';

  return (
    <div className="min-h-screen app-backdrop flex">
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
            {/* Subtle Live Bank Sync Status */}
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
                    onClick={() => navigate(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl text-sm font-medium ${
                      active
                        ? 'brand-gradient-bg text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4" />
                      {item.label}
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
          <header className="sticky top-0 z-20 h-14 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 bg-white/80 dark:bg-[#060b19]/80 backdrop-blur-lg border-b border-slate-200/75 dark:border-slate-800/75">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 -ml-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <span className="lg:hidden">
                <Logo />
              </span>
              <span className="hidden lg:inline text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                {VIEW_TITLES[view]}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleManualSync}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                title="Refresh live question bank"
              >
                {syncStatus.state === 'live' ? (
                  <Cloud className="w-3.5 h-3.5 text-emerald-500" />
                ) : syncStatus.state === 'connecting' ? (
                  <RefreshCw className="w-3.5 h-3.5 text-blue-500 animate-spin" />
                ) : (
                  <CloudOff className="w-3.5 h-3.5 text-amber-500" />
                )}
                <span>{syncLabel}</span>
              </button>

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

              <button
                type="button"
                onClick={() => navigate('start-test')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white brand-gradient-bg transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Start Test</span>
              </button>
            </div>
          </header>
        )}

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-20 lg:pb-10 w-full max-w-7xl mx-auto">
          {view === 'dashboard' && (
            <HomeDashboard
              onNavigate={navigate}
              onOpenClass={handleOpenClass}
              onStartQuickSubject={handleStartQuickSubject}
              onViewAttempt={handleViewAttempt}
            />
          )}
          {view === 'class-detail' && (
            <ClassDetailView
              classId={selectedClassId}
              onNavigate={navigate}
              onConfigureTest={handleConfigureClassTest}
            />
          )}
          {view === 'start-test' && (
            <StartTestView
              key={`${quickClassId}:${quickSubjectId}`}
              initialClassId={quickClassId}
              initialSubjectId={quickSubjectId}
              onNavigate={navigate}
            />
          )}
          {view === 'test-engine' && <TestEngine onNavigate={navigate} />}
          {view === 'result' && <ResultView attempt={lastResult} onNavigate={navigate} />}
          {view === 'mistakes' && <MistakesView onNavigate={navigate} />}
          {view === 'upload-paper' && <UploadPaperView onNavigate={navigate} />}
          {view === 'ai-generator' && <AiGeneratorView onNavigate={navigate} />}
          {view === 'profile' && <ProfileView onViewAttempt={handleViewAttempt} />}
        </main>
      </div>

      {/* Compact Mobile Bottom Navigation */}
      {!inTestEngine && (
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-20 h-14 bg-white/95 dark:bg-[#080f22]/95 backdrop-blur-lg border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center px-1">
          {([
            { id: 'dashboard', label: 'Home', icon: Home },
            { id: 'start-test', label: 'Test', icon: Play },
            { id: 'upload-paper', label: 'Upload', icon: FileUp },
            { id: 'ai-generator', label: 'AI', icon: Sparkles },
            { id: 'mistakes', label: 'Mistakes', icon: AlertCircle },
          ] as const).map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium transition-colors ${
                  active ? 'text-blue-600 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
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
