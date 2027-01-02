import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Atom,
  Award,
  BarChart3,
  BookOpen,
  Briefcase,
  Check,
  CheckCircle2,
  Clock,
  FileUp,
  Film,
  GraduationCap,
  Landmark,
  Layers,
  Pencil,
  Play,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../context/StoreContext';
import type { AppView, ClassItem, CustomTestSet } from '../types';
import { CLASS_GRADIENTS, doesItemMatchClass } from '../utils/classHelpers';
import { createTestSession, formatDuration, formatShortDate, SUBJECT_COLOR_CLASSES } from '../utils/testHelpers';
import { BannerCarousel } from './BannerCarousel';

interface HomeDashboardProps {
  onNavigate: (view: AppView) => void;
  onOpenClass: (classId: string) => void;
  onStartQuickSubject: (subjectId: string) => void;
  onViewAttempt: (attemptId: string) => void;
}

const CLASS_ICONS: Record<string, React.FC<{ className?: string }>> = {
  book: BookOpen,
  graduation: GraduationCap,
  layers: Layers,
  landmark: Landmark,
  atom: Atom,
  briefcase: Briefcase,
};

function renderClassIcon(cls: ClassItem): React.FC<{ className?: string }> {
  if (cls.iconKey && CLASS_ICONS[cls.iconKey]) return CLASS_ICONS[cls.iconKey];
  const lower = cls.name.toLowerCase();
  if (lower.includes('arts') || lower.includes('humanities')) return Landmark;
  if (lower.includes('science')) return Atom;
  if (lower.includes('commerce')) return Briefcase;
  if (lower.includes('10')) return GraduationCap;
  if (lower.includes('11')) return Layers;
  return BookOpen;
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  onNavigate,
  onOpenClass,
  onStartQuickSubject,
  onViewAttempt,
}) => {
  const {
    store,
    selectedClass,
    selectedClassId,
    activeSession,
    updateProfile,
    startSession,
    discardSession,
    pushToast,
  } = useStore();
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(store.profile.name);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});

  // Scope visible subjects, questions, and test sets strictly to selectedClass when one is active
  const scopedQuestions = useMemo(() => {
    if (!selectedClass) return store.questions;
    return store.questions.filter((q) => doesItemMatchClass(q, selectedClass));
  }, [store.questions, selectedClass]);

  const scopedTestSets = useMemo(() => {
    if (!selectedClass) return store.customTestSets;
    return store.customTestSets.filter((ts) => doesItemMatchClass(ts, selectedClass));
  }, [store.customTestSets, selectedClass]);

  const scopedSubjects = useMemo(() => {
    if (!selectedClass) return store.subjects;
    const ids = new Set(scopedQuestions.map((q) => q.subjectId));
    return store.subjects.filter((s) => doesItemMatchClass(s, selectedClass) || ids.has(s.id));
  }, [store.subjects, scopedQuestions, selectedClass]);

  const stats = useMemo(() => {
    const attempts = store.attempts;
    const total = attempts.length;
    if (total === 0) {
      return { totalTests: 0, completed: 0, avgPct: 0, bestPct: 0 };
    }
    const sum = attempts.reduce((acc, a) => acc + a.percentage, 0);
    const best = Math.max(...attempts.map((a) => a.percentage));
    return {
      totalTests: total,
      completed: total,
      avgPct: sum / total,
      bestPct: best,
    };
  }, [store.attempts]);

  const subjectPerf = useMemo(() => {
    const buckets = new Map<string, { name: string; correct: number; total: number }>();
    store.subjects.forEach((s) => buckets.set(s.id, { name: s.name, correct: 0, total: 0 }));
    store.attempts.forEach((att) => {
      att.items.forEach((item) => {
        if (item.needsVerify || item.isUnanswered) return;
        const b = buckets.get(item.subjectId);
        if (b) {
          b.total++;
          if (item.isCorrect) b.correct++;
        }
      });
    });
    return Array.from(buckets.values())
      .filter((b) => b.total > 0)
      .map((b) => ({
        name: b.name.length > 13 ? `${b.name.slice(0, 12)}…` : b.name,
        fullName: b.name,
        accuracy: Math.round((b.correct / b.total) * 100),
        attempted: b.total,
      }));
  }, [store.attempts, store.subjects]);

  const questionCountsBySubject = useMemo(() => {
    const counts = new Map<string, number>();
    scopedQuestions.forEach((q) => {
      counts.set(q.subjectId, (counts.get(q.subjectId) ?? 0) + 1);
    });
    return counts;
  }, [scopedQuestions]);

  const questionCountsByClass = useMemo(() => {
    const counts = new Map<string, number>();
    store.classes.forEach((cls) => {
      const n = store.questions.filter((q) => doesItemMatchClass(q, cls)).length;
      counts.set(cls.id, n);
    });
    return counts;
  }, [store.classes, store.questions]);

  const saveName = () => {
    const cleaned = nameDraft.trim();
    if (!cleaned) {
      pushToast('warning', 'Please enter a valid student name.');
      return;
    }
    updateProfile({ name: cleaned });
    setEditingName(false);
    pushToast('success', 'Student name updated.');
  };

  const launchCustomSet = (set: CustomTestSet) => {
    const pool =
      set.questionIds.length > 0
        ? store.questions.filter((q) => set.questionIds.includes(q.id))
        : set.subjectId === 'all'
          ? scopedQuestions
          : scopedQuestions.filter((q) => q.subjectId === set.subjectId);

    if (pool.length === 0) {
      pushToast('warning', 'No matching questions found for this test set.');
      return;
    }

    const picked = set.questionIds.length > 0 ? pool : pool.slice(0, Math.min(set.questionCount, pool.length));
    const session = createTestSession({
      title: set.name,
      mode: set.mode,
      subjectId: set.subjectId,
      customTestSetId: set.id,
      questions: picked,
      timerMinutes: set.timerMinutes,
      shuffleQuestions: set.shuffleQuestions,
      shuffleOptions: set.shuffleOptions,
    });
    startSession(session);
    onNavigate('test-engine');
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Resume interrupted test bar */}
      {activeSession && (
        <div className="glass-card-glow rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/15 text-blue-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-slate-900 dark:text-white text-sm sm:text-base truncate">
                Resume: {activeSession.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5 font-mono-num">
                Q{activeSession.currentIndex + 1}/{activeSession.questions.length} ·{' '}
                {Object.keys(activeSession.answers).length} answered ·{' '}
                {activeSession.mode === 'exam'
                  ? `${formatDuration(activeSession.remainingSeconds)} left`
                  : 'Practice'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => discardSession()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Discard
            </button>
            <button
              type="button"
              onClick={() => onNavigate('test-engine')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              Resume
            </button>
          </div>
        </div>
      )}

      {/* Real Firestore Banner Carousel (hidden automatically when empty) */}
      <BannerCarousel onOpenClass={onOpenClass} onStartTest={() => onNavigate('start-test')} />

      {/* Welcome & Selected Class Summary Bar */}
      <section className="glass-card rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-blue-600 dark:text-sky-400">
            {selectedClass ? `${selectedClass.name} · ${scopedQuestions.length} Questions` : 'SMART TEST AI'}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            {editingName ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveName();
                    if (e.key === 'Escape') {
                      setNameDraft(store.profile.name);
                      setEditingName(false);
                    }
                  }}
                  autoFocus
                  maxLength={40}
                  className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-blue-500 text-lg font-display font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
                <button
                  type="button"
                  onClick={saveName}
                  className="p-2 rounded-xl bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
                  aria-label="Save name"
                >
                  <Check className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(store.profile.name);
                    setEditingName(false);
                  }}
                  className="p-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700 transition-colors"
                  aria-label="Cancel editing name"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <>
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
                  Welcome, <span className="brand-gradient-text">{store.profile.name}</span>
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(store.profile.name);
                    setEditingName(true);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-sky-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  title="Edit student name"
                  aria-label="Edit student name"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {selectedClass && (
            <button
              type="button"
              onClick={() => onOpenClass(selectedClass.id)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg shadow-md shadow-blue-600/20 transition-all whitespace-nowrap shrink-0"
            >
              Open {selectedClass.name}
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('start-test')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700/80 border border-slate-200 dark:border-slate-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4 text-blue-500" />
            Start Test
          </button>
        </div>
      </section>

      {/* Firestore Classes (ONLY real owner classes) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
            Classes
          </h2>
          <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
            {store.classes.length}
          </span>
        </div>

        {store.classes.length === 0 ? (
          <div className="glass-card rounded-2xl p-8 text-center space-y-2">
            <Layers className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No classes available yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Classes added by your teacher will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5 sm:gap-4">
            {store.classes.map((cls) => {
              const count = questionCountsByClass.get(cls.id) ?? 0;
              const grad = CLASS_GRADIENTS[cls.color ?? 'blue'] ?? CLASS_GRADIENTS.blue;
              const ClassIcon = renderClassIcon(cls);
              const hasThumb = Boolean(cls.thumbnailUrl) && !failedThumbs[cls.id];
              const isSelected = cls.id === selectedClassId;

              return (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => onOpenClass(cls.id)}
                  className={`group relative h-36 sm:h-40 rounded-2xl overflow-hidden text-left border-2 transition-all duration-200 hover:-translate-y-0.5 focus:outline-none ${
                    isSelected
                      ? 'border-sky-400 shadow-lg shadow-blue-600/25'
                      : 'border-slate-200/80 dark:border-slate-700/70 hover:border-sky-400/70 shadow-sm'
                  }`}
                >
                  <div className={`absolute inset-0 bg-gradient-to-br ${grad}`} />
                  {hasThumb ? (
                    <img
                      src={cls.thumbnailUrl}
                      alt={cls.name}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedThumbs((prev) => ({ ...prev, [cls.id]: true }))}
                      className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="absolute -right-3 -top-3 w-24 h-24 rounded-full bg-white/10 flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
                      <ClassIcon className="w-11 h-11 text-white/25" />
                    </div>
                  )}

                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/92 via-slate-950/45 to-slate-950/15" />

                  <div className="relative z-10 h-full p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <div className="w-9 h-9 rounded-xl bg-white/15 backdrop-blur-sm border border-white/15 flex items-center justify-center text-white">
                        <ClassIcon className="w-4 h-4" />
                      </div>
                      {isSelected ? (
                        <CheckCircle2 className="w-4 h-4 text-sky-300 shrink-0" />
                      ) : (
                        <ArrowRight className="w-4 h-4 text-white/70 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                      )}
                    </div>

                    <div>
                      <h3 className="text-sm sm:text-base font-bold text-white leading-tight truncate">
                        {cls.name}
                      </h3>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-200/90">
                        <span className="font-mono-num font-semibold text-sky-300">
                          {count} Qs
                        </span>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 4 KPI Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
        <div className="glass-card rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-medium">
            <span>Total Tests</span>
            <Layers className="w-4 h-4 text-blue-500" />
          </div>
          <div className="mt-2.5 text-2xl sm:text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
            {stats.totalTests}
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-medium">
            <span>Completed</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2.5 text-2xl sm:text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
            {stats.completed}
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-medium">
            <span>Avg Score</span>
            <TrendingUp className="w-4 h-4 text-purple-500" />
          </div>
          <div className="mt-2.5 text-2xl sm:text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
            {stats.totalTests === 0 ? '0%' : `${stats.avgPct.toFixed(1)}%`}
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-medium">
            <span>Best Score</span>
            <Award className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2.5 text-2xl sm:text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
            {stats.totalTests === 0 ? '0%' : `${stats.bestPct.toFixed(1)}%`}
          </div>
        </div>
      </section>

      {/* Primary Action Tiles */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate('start-test')}
          className="text-left glass-card rounded-2xl p-4 hover:border-blue-400 dark:hover:border-blue-500/50 transition-all group flex items-center gap-3.5"
        >
          <div className="w-10 h-10 rounded-xl bg-blue-500/12 text-blue-600 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Target className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              Start Test
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Practice & Exam
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-500 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('video-generator')}
          className="text-left glass-card rounded-2xl p-4 hover:border-indigo-400 dark:hover:border-indigo-500/50 transition-all group flex items-center gap-3.5"
        >
          <div className="w-10 h-10 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Film className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              Video Generator
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              720p MCQ Video
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-500 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('upload-paper')}
          className="text-left glass-card rounded-2xl p-4 hover:border-cyan-400 dark:hover:border-cyan-500/50 transition-all group flex items-center gap-3.5"
        >
          <div className="w-10 h-10 rounded-xl bg-cyan-500/12 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
            <FileUp className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              Upload Paper
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              PDF & OCR
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-cyan-500 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ai-generator')}
          className="text-left glass-card rounded-2xl p-4 hover:border-purple-400 dark:hover:border-purple-500/50 transition-all group flex items-center gap-3.5"
        >
          <div className="w-10 h-10 rounded-xl bg-purple-500/12 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              AI Generator
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Hindi & English
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-purple-500 shrink-0" />
        </button>
      </section>

      {/* Assigned Test Sets (scoped to selected class, newest first) */}
      {scopedTestSets.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Test Sets{selectedClass ? ` — ${selectedClass.name}` : ''}
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
              {scopedTestSets.length}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {scopedTestSets.map((set) => {
              const subName =
                set.subjectId === 'all'
                  ? 'Mixed Subjects'
                  : store.subjects.find((s) => s.id === set.subjectId)?.name ?? 'General';
              const qCount = set.questionIds.length > 0 ? set.questionIds.length : set.questionCount;
              return (
                <div key={set.id} className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {subName} · {set.mode === 'exam' ? `Exam (${set.timerMinutes}m)` : 'Practice'}
                    </p>
                    <h3 className="mt-1.5 text-base font-semibold text-slate-900 dark:text-white">
                      {set.name}
                    </h3>
                  </div>
                  <div className="flex items-center justify-between pt-3 border-t border-slate-200/70 dark:border-slate-800">
                    <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                      {qCount} Qs
                    </span>
                    <button
                      type="button"
                      onClick={() => launchCustomSet(set)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Launch
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Subjects for Selected Class (newest first) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Subjects{selectedClass ? ` — ${selectedClass.name}` : ''}
          </h2>
          {scopedSubjects.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('start-test')}
              className="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline whitespace-nowrap"
            >
              Custom Test
            </button>
          )}
        </div>

        {scopedSubjects.length === 0 ? (
          <div className="glass-card rounded-2xl p-6 text-center space-y-2">
            <BookOpen className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No subjects added{selectedClass ? ` for ${selectedClass.name}` : ''} yet
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {scopedSubjects.map((sub) => {
              const count = questionCountsBySubject.get(sub.id) ?? 0;
              const palette = SUBJECT_COLOR_CLASSES[sub.color] ?? SUBJECT_COLOR_CLASSES.blue;
              return (
                <button
                  key={sub.id}
                  type="button"
                  disabled={count === 0}
                  onClick={() => onStartQuickSubject(sub.id)}
                  className="text-left glass-card rounded-2xl p-4 hover:border-blue-400/70 dark:hover:border-blue-500/40 transition-all disabled:opacity-50 disabled:cursor-not-allowed group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${palette.bg} ${palette.text}`}>
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                      {count} Qs
                    </span>
                  </div>
                  <h3 className="mt-3 font-semibold text-sm text-slate-900 dark:text-white truncate">
                    {sub.name}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                    {sub.chapters.length} chapter{sub.chapters.length === 1 ? '' : 's'}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom 2-col: Subject Performance + Recent Test History */}
      <section className="grid grid-cols-1 xl:grid-cols-5 gap-6">
        <div className="xl:col-span-2 glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Subject Performance</h2>
            <BarChart3 className="w-4 h-4 text-slate-400" />
          </div>

          {subjectPerf.length === 0 ? (
            <div className="h-52 flex flex-col items-center justify-center text-center px-4">
              <BarChart3 className="w-8 h-8 text-slate-300 dark:text-slate-600 mb-2" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No data yet</p>
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={subjectPerf} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val) => [`${val ?? 0}%`, 'Accuracy']}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #1e293b',
                      borderRadius: '10px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="accuracy" radius={[8, 8, 0, 0]} maxBarSize={38}>
                    {subjectPerf.map((_, i) => (
                      <Cell key={i} fill={i % 2 === 0 ? '#3b82f6' : '#8b5cf6'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="xl:col-span-3 glass-card rounded-2xl p-5 sm:p-6 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Recent Tests</h2>
            {store.attempts.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline whitespace-nowrap"
              >
                View All
              </button>
            )}
          </div>

          {store.attempts.length === 0 ? (
            <div className="flex-1 min-h-52 flex flex-col items-center justify-center text-center px-4 py-6">
              <Clock className="w-8 h-8 text-slate-300 dark:text-slate-600 mb-2" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No tests completed yet</p>
              <button
                type="button"
                onClick={() => onNavigate('start-test')}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg transition-colors"
              >
                Start First Test
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto -mx-2 px-2">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 text-left font-medium">Test</th>
                    <th className="py-2.5 text-left font-medium hidden sm:table-cell">Date</th>
                    <th className="py-2.5 text-right font-medium">Score</th>
                    <th className="py-2.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                  {store.attempts.slice(0, 6).map((att) => (
                    <tr key={att.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/35 transition-colors">
                      <td className="py-3 pr-3">
                        <div className="font-medium text-slate-900 dark:text-white truncate max-w-[160px] sm:max-w-[240px]">
                          {att.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {att.mode === 'exam' ? 'Exam' : 'Practice'} · {att.totalQuestions} Qs
                        </div>
                      </td>
                      <td className="py-3 pr-3 text-xs text-slate-500 dark:text-slate-400 hidden sm:table-cell whitespace-nowrap">
                        {formatShortDate(att.completedAt)}
                      </td>
                      <td className="py-3 text-right font-mono-num font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {att.percentage.toFixed(0)}%
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onViewAttempt(att.id)}
                          className="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline"
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
