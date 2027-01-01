import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Play,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppView, MistakeRecord } from '../types';
import { playCorrectSound, playWrongSound } from '../utils/audio';
import { createTestSession, formatShortDate, OPTION_LETTERS } from '../utils/testHelpers';
import { ConfirmDialog } from './ConfirmDialog';

interface MistakesViewProps {
  onNavigate: (view: AppView) => void;
}

export const MistakesView: React.FC<MistakesViewProps> = ({ onNavigate }) => {
  const { store, startSession, removeMistake, clearAllMistakes, pushToast } = useStore();
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryChoices, setRetryChoices] = useState<Record<string, number>>({});
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  const visibleMistakes = store.mistakes.filter(
    (m) => subjectFilter === 'all' || m.subjectId === subjectFilter
  );

  const handlePracticeMistakes = () => {
    const pool = visibleMistakes;
    if (pool.length === 0) return;

    const session = createTestSession({
      title: 'My Mistakes Practice',
      mode: 'practice',
      subjectId: 'mistakes',
      questions: pool.map((m) => ({
        id: m.questionId,
        subjectId: m.subjectId,
        chapter: m.chapter,
        text: m.text,
        options: m.options,
        correctIndex: m.correctIndex,
        explanation: m.explanation,
        difficulty: m.difficulty,
        language: m.language,
        createdAt: m.lastWrongAt,
        updatedAt: m.lastWrongAt,
      })),
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    startSession(session);
    onNavigate('test-engine');
  };

  const handleRetryAnswer = (m: MistakeRecord, idx: number) => {
    setRetryChoices((prev) => ({ ...prev, [m.questionId]: idx }));
    const correct = idx === m.correctIndex;
    if (correct) {
      playCorrectSound(store.settings.soundEnabled);
      pushToast('success', 'Correct! You can remove this mistake from your list now.');
    } else {
      playWrongSound(store.settings.soundEnabled);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            My Mistakes
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Review every question you answered incorrectly, retry inline, or launch a focused mistake-only practice test.
          </p>
        </div>

        {store.mistakes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handlePracticeMistakes}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white brand-gradient-bg transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              Practice Wrong Questions ({visibleMistakes.length})
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-500/10 hover:bg-rose-500/15 transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear All
            </button>
          </div>
        )}
      </div>

      {store.mistakes.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#0c1428] border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="all">All Subjects ({store.mistakes.length})</option>
            {store.subjects.map((s) => {
              const cnt = store.mistakes.filter((m) => m.subjectId === s.id).length;
              if (cnt === 0) return null;
              return (
                <option key={s.id} value={s.id}>
                  {s.name} ({cnt})
                </option>
              );
            })}
          </select>
        </div>
      )}

      {store.mistakes.length === 0 ? (
        <div className="glass-card rounded-2xl p-12 text-center space-y-3">
          <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">No mistakes recorded</h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            Questions answered incorrectly during Practice or Exam tests will automatically appear here for targeted revision.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('start-test')}
            className="mt-2 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white brand-gradient-bg"
          >
            <Play className="w-4 h-4" />
            Start a Test
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleMistakes.map((m) => {
            const subName = store.subjects.find((s) => s.id === m.subjectId)?.name ?? 'General';
            const isRetrying = retryingId === m.questionId;
            const picked = retryChoices[m.questionId];

            return (
              <div key={m.questionId} className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {subName} · {m.chapter} · {m.difficulty} · Missed {m.wrongCount}× · {formatShortDate(m.lastWrongAt)}
                    </p>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white leading-relaxed">
                      {m.text}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (isRetrying) {
                          setRetryingId(null);
                        } else {
                          setRetryingId(m.questionId);
                          setRetryChoices((prev) => {
                            const next = { ...prev };
                            delete next[m.questionId];
                            return next;
                          });
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-500/12 text-blue-600 dark:text-sky-400 hover:bg-blue-500/20 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {isRetrying ? 'Hide Retry' : 'Retry'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        removeMistake(m.questionId);
                        pushToast('info', 'Removed from My Mistakes.');
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                      title="Remove mistake"
                      aria-label="Remove mistake"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {isRetrying ? (
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-blue-600 dark:text-sky-400">
                      Select the correct answer:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {m.options.map((opt, idx) => {
                        const answered = picked !== undefined;
                        const isCor = idx === m.correctIndex;
                        const isSel = idx === picked;
                        let cls =
                          'border-slate-200 dark:border-slate-700 hover:border-blue-400 text-slate-800 dark:text-slate-100';
                        if (answered) {
                          if (isCor) {
                            cls = 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-950 dark:text-emerald-100';
                          } else if (isSel) {
                            cls = 'border-rose-500 bg-rose-50 dark:bg-rose-500/15 text-rose-950 dark:text-rose-100';
                          } else {
                            cls = 'border-slate-200/70 dark:border-slate-800 text-slate-500';
                          }
                        }
                        return (
                          <button
                            key={idx}
                            type="button"
                            disabled={answered}
                            onClick={() => handleRetryAnswer(m, idx)}
                            className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-left text-sm transition-colors ${cls}`}
                          >
                            <span className="font-mono-num font-bold text-xs">{OPTION_LETTERS[idx]})</span>
                            <span className="flex-1">{opt}</span>
                            {answered && isCor && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
                            {answered && isSel && !isCor && <XCircle className="w-4 h-4 text-rose-500 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
                    <div className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 bg-rose-500/8 border border-rose-500/20 text-rose-800 dark:text-rose-200">
                      <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
                      <div>
                        <span className="font-semibold">Your Answer:</span>{' '}
                        {OPTION_LETTERS[m.selectedIndex]}) {m.options[m.selectedIndex]}
                      </div>
                    </div>
                    <div className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 bg-emerald-500/8 border border-emerald-500/20 text-emerald-800 dark:text-emerald-200">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
                      <div>
                        <span className="font-semibold">Correct Answer:</span>{' '}
                        {OPTION_LETTERS[m.correctIndex]}) {m.options[m.correctIndex]}
                      </div>
                    </div>
                  </div>
                )}

                {m.explanation && (
                  <div className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400 pt-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-blue-500" />
                    <p className="leading-relaxed">
                      <strong className="text-slate-700 dark:text-slate-300">Explanation:</strong> {m.explanation}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={confirmClear}
        title="Clear All Mistakes?"
        description="This will remove every question from your My Mistakes list. Your test history and scores will stay intact."
        confirmLabel="Clear All"
        danger
        onConfirm={() => {
          clearAllMistakes();
          setConfirmClear(false);
          pushToast('info', 'My Mistakes list cleared.');
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
};
