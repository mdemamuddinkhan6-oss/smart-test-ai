import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Flag,
  Grid3X3,
  Pause,
  Send,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppView } from '../types';
import {
  getVoiceAnswerFeedback,
  getVoiceCompletionFeedback,
  playCorrectSound,
  playVictorySound,
  playWrongSound,
  speakFeedback,
  stopSpeaking,
} from '../utils/audio';
import { formatDuration, OPTION_LETTERS } from '../utils/testHelpers';
import { ConfirmDialog } from './ConfirmDialog';

interface TestEngineProps {
  onNavigate: (view: AppView) => void;
}

export const TestEngine: React.FC<TestEngineProps> = ({ onNavigate }) => {
  const { store, activeSession, updateSession, completeSession, discardSession, updateSettings } = useStore();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [autoAdvancePaused, setAutoAdvancePaused] = useState(false);
  const autoNextTimer = useRef<number | null>(null);
  const autoSubmittedRef = useRef(false);

  const session = activeSession;
  const isPractice = session?.mode === 'practice';
  const currentQ = session?.questions[session.currentIndex];

  const clearAutoTimer = useCallback(() => {
    if (autoNextTimer.current !== null) {
      window.clearTimeout(autoNextTimer.current);
      autoNextTimer.current = null;
    }
  }, []);

  const handleFinishTest = useCallback(() => {
    if (!session) return;
    clearAutoTimer();
    const attempt = completeSession(session);
    if (attempt) {
      playVictorySound(store.settings.soundEnabled);
      speakFeedback(
        getVoiceCompletionFeedback(attempt.percentage, store.profile.preferredLanguage),
        store.profile.preferredLanguage,
        store.settings.voiceEnabled
      );
      onNavigate('result');
    }
  }, [
    session,
    clearAutoTimer,
    completeSession,
    store.settings.soundEnabled,
    store.settings.voiceEnabled,
    store.profile.preferredLanguage,
    onNavigate,
  ]);

  // Timer tick (tracks elapsed time in both modes; counts down in Exam Mode)
  useEffect(() => {
    if (!session) return;
    const interval = window.setInterval(() => {
      updateSession((prev) => {
        const nextElapsed = prev.elapsedSeconds + 1;
        if (prev.mode === 'exam' && prev.timerSeconds > 0) {
          const nextRemaining = Math.max(0, prev.remainingSeconds - 1);
          return { ...prev, elapsedSeconds: nextElapsed, remainingSeconds: nextRemaining };
        }
        return { ...prev, elapsedSeconds: nextElapsed };
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [session?.id, updateSession]);

  // Auto-submit when Exam Mode timer hits zero
  useEffect(() => {
    if (
      session &&
      session.mode === 'exam' &&
      session.timerSeconds > 0 &&
      session.remainingSeconds === 0 &&
      !autoSubmittedRef.current
    ) {
      autoSubmittedRef.current = true;
      handleFinishTest();
    }
  }, [session?.remainingSeconds, session?.mode, session?.timerSeconds, handleFinishTest]);

  useEffect(() => {
    return () => {
      clearAutoTimer();
      stopSpeaking();
    };
  }, [clearAutoTimer]);

  const practiceStats = useMemo(() => {
    if (!session) return { correct: 0, wrong: 0, answered: 0 };
    let correct = 0;
    let wrong = 0;
    session.questions.forEach((q) => {
      const sel = session.answers[q.id];
      if (sel === undefined || q.needsVerify || q.correctIndex < 0) return;
      if (sel === q.correctIndex) correct++;
      else wrong++;
    });
    return { correct, wrong, answered: Object.keys(session.answers).length };
  }, [session]);

  const handleSelectOption = useCallback(
    (optIdx: number) => {
      if (!session || !currentQ) return;
      const isLocked = isPractice && session.lockedIds.includes(currentQ.id);
      if (isLocked) return;

      if (isPractice) {
        updateSession((prev) => ({
          ...prev,
          answers: { ...prev.answers, [currentQ.id]: optIdx },
          lockedIds: prev.lockedIds.includes(currentQ.id) ? prev.lockedIds : [...prev.lockedIds, currentQ.id],
        }));

        if (!currentQ.needsVerify && currentQ.correctIndex >= 0) {
          const isCorrect = optIdx === currentQ.correctIndex;
          if (isCorrect) playCorrectSound(store.settings.soundEnabled);
          else playWrongSound(store.settings.soundEnabled);

          speakFeedback(
            getVoiceAnswerFeedback(isCorrect, currentQ.language, OPTION_LETTERS[currentQ.correctIndex]),
            currentQ.language,
            store.settings.voiceEnabled
          );
        }

        // Schedule auto-advance to next question in practice mode
        const delayMs = store.settings.autoAdvanceSeconds * 1000;
        if (delayMs > 0 && !autoAdvancePaused && session.currentIndex < session.questions.length - 1) {
          clearAutoTimer();
          autoNextTimer.current = window.setTimeout(() => {
            updateSession((prev) => ({
              ...prev,
              currentIndex: Math.min(prev.questions.length - 1, prev.currentIndex + 1),
            }));
          }, delayMs);
        }
      } else {
        // Exam mode: free selection & change before submit
        updateSession((prev) => ({
          ...prev,
          answers: { ...prev.answers, [currentQ.id]: optIdx },
        }));
      }
    },
    [
      session,
      currentQ,
      isPractice,
      autoAdvancePaused,
      store.settings.soundEnabled,
      store.settings.voiceEnabled,
      store.settings.autoAdvanceSeconds,
      updateSession,
      clearAutoTimer,
    ]
  );

  const goToIndex = useCallback(
    (idx: number) => {
      if (!session) return;
      clearAutoTimer();
      setAutoAdvancePaused(false);
      const clamped = Math.max(0, Math.min(session.questions.length - 1, idx));
      updateSession((prev) => ({ ...prev, currentIndex: clamped }));
      setPaletteOpen(false);
    },
    [session, clearAutoTimer, updateSession]
  );

  const toggleMarkReview = () => {
    if (!session || !currentQ) return;
    updateSession((prev) => {
      const exists = prev.markedIds.includes(currentQ.id);
      return {
        ...prev,
        markedIds: exists
          ? prev.markedIds.filter((id) => id !== currentQ.id)
          : [...prev.markedIds, currentQ.id],
      };
    });
  };

  // Keyboard shortcuts (A-D / 1-4 / Left / Right)
  useEffect(() => {
    if (!session || !currentQ || confirmSubmit || confirmExit) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const lower = e.key.toLowerCase();
      if (lower === 'a' || e.key === '1') handleSelectOption(0);
      else if (lower === 'b' || e.key === '2') handleSelectOption(1);
      else if (lower === 'c' || e.key === '3') handleSelectOption(2);
      else if (lower === 'd' || e.key === '4') handleSelectOption(3);
      else if (e.key === 'ArrowRight') goToIndex(session.currentIndex + 1);
      else if (e.key === 'ArrowLeft') goToIndex(session.currentIndex - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [session, currentQ, confirmSubmit, confirmExit, handleSelectOption, goToIndex]);

  if (!session || !currentQ) {
    return (
      <div className="max-w-lg mx-auto text-center py-20 space-y-4">
        <p className="text-base font-medium text-slate-700 dark:text-slate-300">No active test session found.</p>
        <button
          type="button"
          onClick={() => onNavigate('start-test')}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white brand-gradient-bg"
        >
          Start New Test
        </button>
      </div>
    );
  }

  const selectedIdx = session.answers[currentQ.id];
  const isAnswered = selectedIdx !== undefined;
  const isLocked = isPractice && session.lockedIds.includes(currentQ.id);
  const isMarked = session.markedIds.includes(currentQ.id);
  const progressPct = ((session.currentIndex + 1) / session.questions.length) * 100;
  const timeWarning = session.mode === 'exam' && session.remainingSeconds <= 60;
  const subjectName = store.subjects.find((s) => s.id === currentQ.subjectId)?.name ?? 'General';
  const unansweredTotal = session.questions.length - Object.keys(session.answers).length;

  return (
    <div className="max-w-4xl mx-auto space-y-5 animate-fade-in pb-10">
      {/* Top Test Bar */}
      <div className="glass-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setConfirmExit(true)}
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800 transition-colors shrink-0"
              aria-label="Exit test"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                {session.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isPractice ? 'Practice Mode' : 'Exam Mode'} · {subjectName} · {currentQ.difficulty}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isPractice ? (
              <div className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-mono-num font-semibold text-slate-800 dark:text-slate-100">
                Score: <span className="text-emerald-600 dark:text-emerald-400">{practiceStats.correct}</span>
                {' / '}
                <span className="text-rose-600 dark:text-rose-400">{practiceStats.wrong}</span>
              </div>
            ) : (
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-mono-num font-semibold ${
                  timeWarning
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                }`}
              >
                <Clock className="w-4 h-4" />
                {formatDuration(session.remainingSeconds)}
              </div>
            )}

            <button
              type="button"
              onClick={() => updateSettings({ soundEnabled: !store.settings.soundEnabled })}
              className={`p-2 rounded-xl border transition-colors ${
                store.settings.soundEnabled
                  ? 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-sky-400'
                  : 'border-slate-200 dark:border-slate-700 text-slate-400'
              }`}
              title={store.settings.soundEnabled ? 'Mute sounds' : 'Unmute sounds'}
              aria-label="Toggle sound effects"
            >
              {store.settings.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
              aria-label="Open question palette"
            >
              <Grid3X3 className="w-4 h-4" />
              <span className="hidden sm:inline font-mono-num">
                {session.currentIndex + 1}/{session.questions.length}
              </span>
            </button>
          </div>
        </div>

        {/* Progress bar */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono-num">
            <span>
              Question {session.currentIndex + 1} of {session.questions.length}
            </span>
            <span>{Math.round(progressPct)}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full brand-gradient-bg transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Question Card */}
      <div className="glass-card rounded-2xl p-4 sm:p-8 space-y-6">
        <div className="rounded-2xl p-5 sm:p-6 bg-gradient-to-br from-[#0b132b] via-[#131d42] to-[#1f1646] border border-indigo-400/35 shadow-lg text-white">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 min-w-0">
              <p className="text-xs font-semibold text-sky-300/90">
                {currentQ.chapter} · {currentQ.language}
                {currentQ.needsVerify ? ' · Verify answer' : ''}
              </p>
              <h1 className="text-lg sm:text-2xl font-bold text-white leading-snug tracking-tight">
                <span className="font-mono-num text-sky-300 mr-2">
                  Q{session.currentIndex + 1}.
                </span>
                {currentQ.text}
              </h1>
            </div>

            {!isPractice && (
              <button
                type="button"
                onClick={toggleMarkReview}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors shrink-0 ${
                  isMarked
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-white/20 text-slate-200 hover:border-amber-400'
                }`}
              >
                <Flag className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{isMarked ? 'Marked' : 'Review'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Options A-D — distinct colored card styles in idle state; green correct / red wrong when revealed */}
        <div className="grid grid-cols-1 gap-3.5">
          {currentQ.options.map((opt, idx) => {
            const isSelected = selectedIdx === idx;
            const isCorrectOpt = idx === currentQ.correctIndex;
            const revealPractice = isPractice && isLocked && !currentQ.needsVerify && currentQ.correctIndex >= 0;

            const IDLE_OPTION_THEMES = [
              {
                card: 'border-blue-300/80 dark:border-blue-500/35 bg-blue-50/75 dark:bg-blue-950/35 hover:border-blue-500 dark:hover:border-blue-400 text-slate-900 dark:text-slate-100',
                badge: 'bg-blue-600 text-white shadow-sm shadow-blue-600/30',
              },
              {
                card: 'border-purple-300/80 dark:border-purple-500/35 bg-purple-50/75 dark:bg-purple-950/35 hover:border-purple-500 dark:hover:border-purple-400 text-slate-900 dark:text-slate-100',
                badge: 'bg-purple-600 text-white shadow-sm shadow-purple-600/30',
              },
              {
                card: 'border-cyan-300/80 dark:border-cyan-500/35 bg-cyan-50/75 dark:bg-cyan-950/35 hover:border-cyan-500 dark:hover:border-cyan-400 text-slate-900 dark:text-slate-100',
                badge: 'bg-cyan-600 text-white shadow-sm shadow-cyan-600/30',
              },
              {
                card: 'border-amber-300/80 dark:border-amber-500/35 bg-amber-50/75 dark:bg-amber-950/30 hover:border-amber-500 dark:hover:border-amber-400 text-slate-900 dark:text-slate-100',
                badge: 'bg-amber-600 text-white shadow-sm shadow-amber-600/30',
              },
            ];

            const theme = IDLE_OPTION_THEMES[idx] ?? IDLE_OPTION_THEMES[0];
            let optionClasses = theme.card;
            let badgeClasses = theme.badge;
            let trailingIcon: React.ReactNode = null;

            if (revealPractice) {
              if (isCorrectOpt) {
                optionClasses =
                  'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/20 text-emerald-950 dark:text-emerald-100 ring-2 ring-emerald-500/30';
                badgeClasses = 'bg-emerald-600 text-white';
                trailingIcon = <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
              } else if (isSelected && !isCorrectOpt) {
                optionClasses =
                  'border-rose-500 bg-rose-50 dark:bg-rose-500/20 text-rose-950 dark:text-rose-100 ring-2 ring-rose-500/30';
                badgeClasses = 'bg-rose-600 text-white';
                trailingIcon = <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />;
              } else {
                optionClasses =
                  'border-slate-200/70 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/25 text-slate-500 dark:text-slate-400 opacity-75';
                badgeClasses = 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400';
              }
            } else if (isSelected) {
              optionClasses =
                'border-blue-500 bg-blue-100/80 dark:bg-blue-500/25 text-slate-950 dark:text-white ring-2 ring-blue-500/40 shadow-md';
              badgeClasses = 'bg-blue-600 text-white';
            }

            return (
              <button
                key={idx}
                type="button"
                disabled={isLocked}
                onClick={() => handleSelectOption(idx)}
                className={`w-full min-h-[62px] flex items-center gap-4 px-4 sm:px-5 py-3.5 rounded-2xl border-2 text-left transition-all ${optionClasses} ${
                  isLocked ? 'cursor-default' : 'cursor-pointer active:scale-[0.99]'
                }`}
              >
                <span
                  className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm sm:text-base font-extrabold font-mono-num shrink-0 ${badgeClasses}`}
                >
                  {OPTION_LETTERS[idx]}
                </span>
                <span className="flex-1 text-base sm:text-lg font-medium leading-snug">
                  {opt || '(Empty option)'}
                </span>
                {trailingIcon}
              </button>
            );
          })}
        </div>

        {/* Practice Mode instant explanation */}
        {isPractice && isLocked && (
          <div
            className={`rounded-xl p-4 border animate-fade-in ${
              currentQ.needsVerify || currentQ.correctIndex < 0
                ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
                : selectedIdx === currentQ.correctIndex
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-300 dark:border-emerald-500/30 text-emerald-950 dark:text-emerald-100'
                  : 'bg-rose-50 dark:bg-rose-500/10 border-rose-300 dark:border-rose-500/30 text-rose-950 dark:text-rose-100'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {currentQ.needsVerify || currentQ.correctIndex < 0 ? (
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                ) : selectedIdx === currentQ.correctIndex ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <XCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                )}
                <div>
                  <p className="text-sm font-semibold">
                    {currentQ.needsVerify || currentQ.correctIndex < 0
                      ? 'Verify Manually — answer not established in source'
                      : selectedIdx === currentQ.correctIndex
                        ? 'Correct Answer!'
                        : `Incorrect — Correct option is ${OPTION_LETTERS[currentQ.correctIndex]}`}
                  </p>
                  {currentQ.explanation && (
                    <p className="mt-1 text-xs sm:text-sm opacity-90 leading-relaxed">{currentQ.explanation}</p>
                  )}
                </div>
              </div>
              {store.settings.autoAdvanceSeconds > 0 &&
                !autoAdvancePaused &&
                session.currentIndex < session.questions.length - 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      clearAutoTimer();
                      setAutoAdvancePaused(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/70 dark:bg-slate-900/60 hover:bg-white dark:hover:bg-slate-900 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Pause className="w-3 h-3" />
                    Stay
                  </button>
                )}
            </div>
          </div>
        )}

        {/* Navigation Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200/70 dark:border-slate-800">
          <button
            type="button"
            disabled={session.currentIndex === 0}
            onClick={() => goToIndex(session.currentIndex - 1)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Previous
          </button>

          <div className="flex items-center gap-2.5">
            {session.currentIndex < session.questions.length - 1 ? (
              <button
                type="button"
                onClick={() => goToIndex(session.currentIndex + 1)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 transition-colors"
              >
                {isAnswered ? 'Next' : 'Skip'}
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmSubmit(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white brand-gradient-bg transition-colors"
              >
                <Send className="w-4 h-4" />
                Submit Test
              </button>
            )}

            {session.currentIndex < session.questions.length - 1 && (
              <button
                type="button"
                onClick={() => setConfirmSubmit(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                Submit
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Question Palette Modal */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0e1730] border border-slate-200 dark:border-slate-700 shadow-2xl p-6 space-y-4 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Question Navigator</h3>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-3 text-xs text-slate-500 dark:text-slate-400">
              <span>Answered: {Object.keys(session.answers).length}</span>
              <span>·</span>
              <span>Unanswered: {unansweredTotal}</span>
              {!isPractice && (
                <>
                  <span>·</span>
                  <span>Marked: {session.markedIds.length}</span>
                </>
              )}
            </div>

            <div className="grid grid-cols-5 sm:grid-cols-8 gap-2">
              {session.questions.map((q, idx) => {
                const answered = session.answers[q.id] !== undefined;
                const marked = session.markedIds.includes(q.id);
                const active = idx === session.currentIndex;
                let cls = 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300';
                if (isPractice && answered && !q.needsVerify && q.correctIndex >= 0) {
                  cls =
                    session.answers[q.id] === q.correctIndex
                      ? 'bg-emerald-600 text-white'
                      : 'bg-rose-600 text-white';
                } else if (marked) {
                  cls = 'bg-amber-500 text-white';
                } else if (answered) {
                  cls = 'bg-blue-600 text-white';
                }
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => goToIndex(idx)}
                    className={`h-10 rounded-xl text-xs font-mono-num font-semibold transition-all ${cls} ${
                      active ? 'ring-2 ring-sky-400 ring-offset-2 ring-offset-white dark:ring-offset-[#0e1730]' : ''
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmSubmit}
        title="Submit Test?"
        description={
          unansweredTotal > 0
            ? `You have ${unansweredTotal} unanswered question${unansweredTotal === 1 ? '' : 's'}. Submit now to view your full score and review?`
            : 'All questions are answered. Ready to submit and view your score report?'
        }
        confirmLabel="Submit Test"
        onConfirm={() => {
          setConfirmSubmit(false);
          handleFinishTest();
        }}
        onCancel={() => setConfirmSubmit(false)}
      />

      <ConfirmDialog
        open={confirmExit}
        title="Exit Test?"
        description="Your progress is saved automatically. You can return and resume from the Home Dashboard anytime, or discard this test."
        confirmLabel="Leave & Save"
        cancelLabel="Stay in Test"
        onConfirm={() => {
          setConfirmExit(false);
          onNavigate('dashboard');
        }}
        onCancel={() => setConfirmExit(false)}
      />

      {/* Quick discard link inside exit dialog context */}
      {confirmExit && (
        <div className="sr-only">
          <button type="button" onClick={() => discardSession()}>
            Discard
          </button>
        </div>
      )}
    </div>
  );
};
