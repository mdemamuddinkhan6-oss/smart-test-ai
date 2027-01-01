import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Home,
  RotateCcw,
  Share2,
  Sparkles,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useStore } from '../context/StoreContext';
import type { AppView, TestAttempt } from '../types';
import { exportAttemptToPdf, getGradeInfo, shareResultSummary } from '../utils/exportResult';
import { createTestSession, formatDuration, OPTION_LETTERS } from '../utils/testHelpers';

interface ResultViewProps {
  attempt: TestAttempt | null;
  onNavigate: (view: AppView) => void;
}

const CONFETTI_PIECES = [
  { left: '5%', color: '#38bdf8', w: 8, h: 12, delay: '0s', dur: '2.6s', dx: '-18px', rot: '480deg' },
  { left: '12%', color: '#a855f7', w: 7, h: 10, delay: '0.3s', dur: '2.9s', dx: '22px', rot: '620deg' },
  { left: '19%', color: '#10b981', w: 9, h: 8, delay: '0.1s', dur: '2.5s', dx: '-12px', rot: '510deg' },
  { left: '26%', color: '#f59e0b', w: 7, h: 13, delay: '0.5s', dur: '3.0s', dx: '28px', rot: '580deg' },
  { left: '34%', color: '#3b82f6', w: 8, h: 9, delay: '0.2s', dur: '2.7s', dx: '-20px', rot: '450deg' },
  { left: '43%', color: '#ec4899', w: 7, h: 11, delay: '0.6s', dur: '2.8s', dx: '16px', rot: '640deg' },
  { left: '52%', color: '#22d3ee', w: 9, h: 10, delay: '0.15s', dur: '2.6s', dx: '-24px', rot: '530deg' },
  { left: '61%', color: '#facc15', w: 8, h: 12, delay: '0.45s', dur: '3.1s', dx: '18px', rot: '600deg' },
  { left: '69%', color: '#8b5cf6', w: 7, h: 9, delay: '0.25s', dur: '2.7s', dx: '-14px', rot: '490deg' },
  { left: '77%', color: '#10b981', w: 8, h: 11, delay: '0.55s', dur: '2.9s', dx: '24px', rot: '570deg' },
  { left: '85%', color: '#38bdf8', w: 9, h: 9, delay: '0.1s', dur: '2.5s', dx: '-22px', rot: '520deg' },
  { left: '93%', color: '#f43f5e', w: 7, h: 12, delay: '0.4s', dur: '2.8s', dx: '14px', rot: '610deg' },
];

export const ResultView: React.FC<ResultViewProps> = ({ attempt, onNavigate }) => {
  const { store, startSession, pushToast } = useStore();
  const [reviewFilter, setReviewFilter] = useState<'all' | 'wrong' | 'correct' | 'unanswered'>('all');
  const [showReview, setShowReview] = useState(true);

  const gradeInfo = useMemo(() => getGradeInfo(attempt?.percentage ?? 0), [attempt?.percentage]);

  const pieData = useMemo(() => {
    if (!attempt) return [];
    return [
      { name: 'Correct', value: attempt.correctCount, color: '#10b981' },
      { name: 'Wrong', value: attempt.wrongCount, color: '#f43f5e' },
      { name: 'Unanswered', value: attempt.unansweredCount, color: '#64748b' },
    ].filter((d) => d.value > 0);
  }, [attempt]);

  const difficultyData = useMemo(() => {
    if (!attempt) return [];
    const map = new Map<string, { difficulty: string; correct: number; total: number }>();
    (['Easy', 'Medium', 'Hard'] as const).forEach((d) => map.set(d, { difficulty: d, correct: 0, total: 0 }));
    attempt.items.forEach((item) => {
      if (item.needsVerify) return;
      const entry = map.get(item.difficulty);
      if (entry) {
        entry.total++;
        if (item.isCorrect) entry.correct++;
      }
    });
    return Array.from(map.values())
      .filter((e) => e.total > 0)
      .map((e) => ({
        difficulty: e.difficulty,
        score: Math.round((e.correct / e.total) * 100),
      }));
  }, [attempt]);

  const filteredItems = useMemo(() => {
    if (!attempt) return [];
    return attempt.items.filter((item) => {
      if (reviewFilter === 'wrong') return !item.isCorrect && !item.isUnanswered && !item.needsVerify;
      if (reviewFilter === 'correct') return item.isCorrect;
      if (reviewFilter === 'unanswered') return item.isUnanswered;
      return true;
    });
  }, [attempt, reviewFilter]);

  if (!attempt) {
    return (
      <div className="max-w-lg mx-auto text-center py-20 space-y-4">
        <p className="text-slate-600 dark:text-slate-300">No result selected yet.</p>
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white brand-gradient-bg"
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const clampedPct = Math.max(0, Math.min(100, attempt.percentage));
  const strokeDashoffset = circumference - (clampedPct / 100) * circumference;

  const handleRetake = () => {
    const questions = attempt.items.map((item) => ({
      id: item.questionId,
      subjectId: item.subjectId,
      chapter: item.chapter,
      text: item.text,
      options: item.options,
      correctIndex: item.correctIndex,
      explanation: item.explanation,
      difficulty: item.difficulty,
      language: item.language,
      needsVerify: item.needsVerify,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    const session = createTestSession({
      title: attempt.title,
      mode: attempt.mode,
      subjectId: attempt.subjectId,
      customTestSetId: attempt.customTestSetId,
      questions,
      timerMinutes: Math.max(5, Math.ceil(attempt.totalQuestions * 1.2)),
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    startSession(session);
    onNavigate('test-engine');
  };

  const handleShare = async () => {
    const status = await shareResultSummary(attempt);
    if (status === 'shared') pushToast('success', 'Result shared successfully.');
    else if (status === 'copied') pushToast('success', 'Result summary copied to clipboard.');
    else pushToast('warning', 'Could not share or copy result.');
  };

  const handleDownloadPdf = () => {
    try {
      exportAttemptToPdf(attempt, store.subjects);
      pushToast('success', 'Result PDF downloaded.');
    } catch {
      pushToast('error', 'Failed to generate PDF report.');
    }
  };

  const isOutstanding = attempt.percentage >= 90;

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-fade-in">
      {/* Main Score Card */}
      <section className="relative overflow-hidden glass-card-glow rounded-2xl p-6 sm:p-8 flex flex-col lg:flex-row items-center justify-between gap-8">
        {isOutstanding && (
          <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
            {CONFETTI_PIECES.map((p, idx) => (
              <span
                key={idx}
                className="confetti-piece"
                style={
                  {
                    left: p.left,
                    width: `${p.w}px`,
                    height: `${p.h}px`,
                    backgroundColor: p.color,
                    '--confetti-delay': p.delay,
                    '--confetti-dur': p.dur,
                    '--confetti-dx': p.dx,
                    '--confetti-rot': p.rot,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
        )}

        <div className="relative z-10 flex flex-col sm:flex-row items-center gap-6 text-center sm:text-left">
          {/* Animated circular SVG score ring */}
          <div className={`relative w-40 h-40 shrink-0 ${isOutstanding ? 'celebration-pop' : ''}`}>
            <svg className="w-full h-full -rotate-90" viewBox="0 0 156 156" aria-hidden="true">
              <defs>
                <linearGradient id="scoreRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={isOutstanding ? '#10b981' : '#3b82f6'} />
                  <stop offset="100%" stopColor={isOutstanding ? '#38bdf8' : '#a855f7'} />
                </linearGradient>
              </defs>
              <circle
                cx="78"
                cy="78"
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth="12"
                className="text-slate-200 dark:text-slate-800"
              />
              <circle
                cx="78"
                cy="78"
                r={radius}
                fill="none"
                stroke="url(#scoreRingGrad)"
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                className="transition-all duration-700 ease-out"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
                {attempt.percentage.toFixed(0)}%
              </span>
              <span className={`text-xs font-semibold ${gradeInfo.colorClass}`}>
                Grade {attempt.grade}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {attempt.mode === 'exam' ? 'Exam Mode' : 'Practice Mode'} · {attempt.studentName}
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white flex items-center justify-center sm:justify-start gap-2.5">
              {isOutstanding && (
                <Trophy className="w-7 h-7 text-amber-400 shrink-0" />
              )}
              <span>{gradeInfo.message}!</span>
              {isOutstanding && (
                <Sparkles className="w-5 h-5 text-emerald-400 shrink-0" />
              )}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">{attempt.title}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
              Marks: {attempt.marks}/{attempt.maxMarks} · Time Taken: {formatDuration(attempt.timeTakenSeconds)}
              {attempt.verifyCount > 0 ? ` · ${attempt.verifyCount} ungraded (Verify)` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap justify-center lg:justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleRetake}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-4 h-4" />
            Retake Test
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Download PDF
          </button>
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
          >
            <Share2 className="w-4 h-4" />
            Share
          </button>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Home className="w-4 h-4" />
            Home
          </button>
        </div>
      </section>

      {/* Metrics Grid */}
      <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3.5">
        {[
          { label: 'Total Questions', value: String(attempt.totalQuestions), cls: 'text-slate-900 dark:text-white' },
          { label: 'Correct', value: String(attempt.correctCount), cls: 'text-emerald-600 dark:text-emerald-400' },
          { label: 'Wrong', value: String(attempt.wrongCount), cls: 'text-rose-600 dark:text-rose-400' },
          { label: 'Unanswered', value: String(attempt.unansweredCount), cls: 'text-slate-500 dark:text-slate-400' },
          { label: 'Accuracy', value: `${attempt.accuracy.toFixed(1)}%`, cls: 'text-blue-600 dark:text-sky-400' },
          { label: 'Time Taken', value: formatDuration(attempt.timeTakenSeconds), cls: 'text-purple-600 dark:text-purple-400' },
        ].map((m) => (
          <div key={m.label} className="glass-card rounded-2xl p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">{m.label}</div>
            <div className={`mt-1.5 text-2xl font-bold font-mono-num ${m.cls}`}>{m.value}</div>
          </div>
        ))}
      </section>

      {/* Charts */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-4">Correct / Wrong Breakdown</h2>
          <div className="h-56 w-full flex items-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={52} outerRadius={80} paddingAngle={3}>
                  {pieData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid #1e293b',
                    borderRadius: '10px',
                    color: '#f8fafc',
                    fontSize: '12px',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap justify-center gap-4 text-xs text-slate-600 dark:text-slate-300 mt-1">
            <span>Correct: <strong className="text-emerald-600 dark:text-emerald-400 font-mono-num">{attempt.correctCount}</strong></span>
            <span>Wrong: <strong className="text-rose-600 dark:text-rose-400 font-mono-num">{attempt.wrongCount}</strong></span>
            <span>Unanswered: <strong className="font-mono-num">{attempt.unansweredCount}</strong></span>
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-4">Performance by Difficulty</h2>
          {difficultyData.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-500">
              No graded difficulty data available.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={difficultyData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <XAxis dataKey="difficulty" tick={{ fontSize: 12, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val) => [`${val ?? 0}%`, 'Score']}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #1e293b',
                      borderRadius: '10px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="score" radius={[8, 8, 0, 0]} maxBarSize={48}>
                    {difficultyData.map((_, idx) => (
                      <Cell key={idx} fill={idx === 0 ? '#10b981' : idx === 1 ? '#3b82f6' : '#a855f7'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Review Answers */}
      <section className="glass-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Review Answers ({filteredItems.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'wrong', 'correct', 'unanswered'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setReviewFilter(tab);
                  setShowReview(true);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${
                  reviewFilter === tab
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {showReview && (
          <div className="space-y-4">
            {filteredItems.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-8">
                No questions in this filter.
              </p>
            ) : (
              filteredItems.map((item, idx) => (
                <div
                  key={`${item.questionId}-${idx}`}
                  className="rounded-xl p-4 bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white leading-relaxed">
                      <span className="font-mono-num text-blue-600 dark:text-sky-400 mr-1.5">
                        Q{idx + 1}.
                      </span>
                      {item.text}
                    </p>
                    <span className="shrink-0 flex items-center gap-1 text-xs font-semibold">
                      {item.needsVerify ? (
                        <span className="text-amber-600 dark:text-amber-400 inline-flex items-center gap-1">
                          <AlertCircle className="w-4 h-4" /> Verify
                        </span>
                      ) : item.isUnanswered ? (
                        <span className="text-slate-500">Skipped</span>
                      ) : item.isCorrect ? (
                        <span className="text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4" /> Correct
                        </span>
                      ) : (
                        <span className="text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
                          <XCircle className="w-4 h-4" /> Wrong
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {item.options.map((opt, oi) => {
                      const isSel = item.selectedIndex === oi;
                      const isCor = item.correctIndex === oi && !item.needsVerify;
                      let cls = 'border-slate-200 dark:border-slate-700/70 text-slate-600 dark:text-slate-300';
                      if (isCor) {
                        cls = 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-200 font-medium';
                      } else if (isSel && !isCor) {
                        cls = 'border-rose-500 bg-rose-50 dark:bg-rose-500/15 text-rose-900 dark:text-rose-200 font-medium';
                      }
                      return (
                        <div key={oi} className={`px-3 py-2 rounded-lg border ${cls}`}>
                          <span className="font-mono-num font-bold mr-1.5">{OPTION_LETTERS[oi]})</span>
                          {opt}
                        </div>
                      );
                    })}
                  </div>

                  {item.explanation && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                      <strong className="text-slate-700 dark:text-slate-300">Explanation:</strong> {item.explanation}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </section>
    </div>
  );
};
