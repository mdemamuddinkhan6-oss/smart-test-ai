import React, { useMemo } from 'react';
import {
  ArrowRight,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  FileUp,
  Film,
  Layers,
  Loader2,
  Play,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../context/StoreContext';
import type { AppView, ClassTab } from '../types';
import { doesItemMatchClass } from '../utils/classHelpers';
import { formatDuration, formatShortDate, SUBJECT_COLOR_CLASSES } from '../utils/testHelpers';
import { BannerCarousel } from './BannerCarousel';
import { ClassDetailView } from './ClassDetailView';

interface HomeDashboardProps {
  classTab: ClassTab;
  onTabChange: (tab: ClassTab) => void;
  onNavigate: (view: AppView) => void;
  onConfigureTest: (options: { classId?: string; subjectId?: string }) => void;
  onGenerateVideo: (classId: string) => void;
  onStartQuickSubject: (subjectId: string) => void;
  onViewAttempt: (attemptId: string) => void;
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  classTab,
  onTabChange,
  onNavigate,
  onConfigureTest,
  onGenerateVideo,
  onStartQuickSubject,
  onViewAttempt,
}) => {
  const {
    store,
    selectedClass,
    selectedClassId,
    selectClass,
    syncStatus,
    activeSession,
    discardSession,
  } = useStore();

  // Scope questions & subjects strictly to the active selectedClass
  const scopedQuestions = useMemo(() => {
    if (!selectedClass) return [];
    return store.questions.filter((q) => doesItemMatchClass(q, selectedClass));
  }, [store.questions, selectedClass]);

  const scopedSubjects = useMemo(() => {
    if (!selectedClass) return [];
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

      {/* Selected Class Banner Carousel */}
      <BannerCarousel
        onOpenClass={(cid) => selectClass(cid)}
        onStartTest={() => onNavigate('start-test')}
      />

      {/* Full Selected Class Content (Questions | Test | Videos | PDF) — NO Class List on Home */}
      {selectedClass ? (
        <ClassDetailView
          embedded
          classId={selectedClassId || selectedClass.id}
          activeTab={classTab}
          onTabChange={onTabChange}
          onNavigate={onNavigate}
          onConfigureTest={onConfigureTest}
          onGenerateVideo={onGenerateVideo}
        />
      ) : syncStatus.state === 'connecting' ? (
        <section className="glass-card rounded-2xl p-10 text-center space-y-3">
          <Loader2 className="w-8 h-8 text-blue-500 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Syncing live classes…
          </p>
        </section>
      ) : (
        <section className="glass-card rounded-2xl p-10 text-center space-y-2">
          <Layers className="w-9 h-9 text-slate-400 mx-auto" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            No classes added yet
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Classes added by your teacher will appear here automatically.
          </p>
        </section>
      )}

      {/* Subjects strictly for the Selected Class */}
      {selectedClass && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Subjects — {selectedClass.name}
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
                No subjects added for {selectedClass.name} yet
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
      )}

      {/* Primary Tool Shortcuts */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate('start-test')}
          className="text-left glass-card rounded-2xl p-4 hover:border-blue-400 dark:hover:border-blue-500/50 transition-all group flex items-center gap-3"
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
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-500 shrink-0 hidden sm:block" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('video-generator')}
          className="text-left glass-card rounded-2xl p-4 hover:border-indigo-400 dark:hover:border-indigo-500/50 transition-all group flex items-center gap-3"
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
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-500 shrink-0 hidden sm:block" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('upload-paper')}
          className="text-left glass-card rounded-2xl p-4 hover:border-cyan-400 dark:hover:border-cyan-500/50 transition-all group flex items-center gap-3"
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
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-cyan-500 shrink-0 hidden sm:block" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ai-generator')}
          className="text-left glass-card rounded-2xl p-4 hover:border-purple-400 dark:hover:border-purple-500/50 transition-all group flex items-center gap-3"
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
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-purple-500 shrink-0 hidden sm:block" />
        </button>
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
