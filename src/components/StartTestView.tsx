import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Loader2,
  Play,
  Plus,
  Shuffle,
  Sparkles,
  Zap,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppView, Difficulty, Language, Question, TestMode } from '../types';
import { doesItemMatchClass } from '../utils/classHelpers';
import { uid } from '../utils/crypto';
import { createTestSession } from '../utils/testHelpers';

interface StartTestViewProps {
  initialClassId?: string;
  initialSubjectId?: string;
  onNavigate: (view: AppView) => void;
}

const QUESTION_COUNTS = [10, 20, 30, 50, 100];

export const StartTestView: React.FC<StartTestViewProps> = ({
  initialClassId = 'all',
  initialSubjectId = 'all',
  onNavigate,
}) => {
  const { store, selectedClassId, aiStatus, startSession, addSubject, addQuestionsBulk, pushToast } = useStore();

  const [classId, setClassId] = useState<string>(initialClassId && initialClassId !== 'all' ? initialClassId : selectedClassId || 'all');
  const [subjectId, setSubjectId] = useState<string>(initialSubjectId || 'all');
  const [chapter, setChapter] = useState<string>('all');
  const [difficulty, setDifficulty] = useState<'All' | Difficulty>('All');
  const [mode, setMode] = useState<TestMode>(store.settings.defaultMode);
  const [count, setCount] = useState<number>(10);
  const [timerMinutes, setTimerMinutes] = useState<number>(15);
  const [shuffleQuestions, setShuffleQuestions] = useState<boolean>(true);
  const [shuffleOptions, setShuffleOptions] = useState<boolean>(true);

  const [newSubName, setNewSubName] = useState('');
  const [showAddSub, setShowAddSub] = useState(false);

  // Shortfall modal state
  const [shortfallOpen, setShortfallOpen] = useState(false);
  const [generatingMissing, setGeneratingMissing] = useState(false);
  const userChangedClassRef = useRef(false);

  useEffect(() => {
    if (!userChangedClassRef.current && classId === 'all' && selectedClassId) {
      setClassId(selectedClassId);
    }
  }, [selectedClassId, classId]);

  const selectedClass = useMemo(
    () => (classId === 'all' ? undefined : store.classes.find((c) => c.id === classId)),
    [store.classes, classId]
  );

  const classScopedQuestions = useMemo(() => {
    if (!selectedClass) return store.questions;
    return store.questions.filter((q) => doesItemMatchClass(q, selectedClass));
  }, [store.questions, selectedClass]);

  const scopedSubjects = useMemo(() => {
    if (!selectedClass) return store.subjects;
    const ids = new Set(classScopedQuestions.map((q) => q.subjectId));
    return store.subjects.filter((s) => doesItemMatchClass(s, selectedClass) || ids.has(s.id));
  }, [store.subjects, classScopedQuestions, selectedClass]);

  const selectedSubject = useMemo(
    () => scopedSubjects.find((s) => s.id === subjectId) ?? store.subjects.find((s) => s.id === subjectId),
    [scopedSubjects, store.subjects, subjectId]
  );

  const matchingQuestions = useMemo(() => {
    return classScopedQuestions.filter((q) => {
      if (subjectId !== 'all' && q.subjectId !== subjectId) return false;
      if (chapter !== 'all' && q.chapter !== chapter) return false;
      if (difficulty !== 'All' && q.difficulty !== difficulty) return false;
      return true;
    });
  }, [classScopedQuestions, subjectId, chapter, difficulty]);

  const launchWithPool = (pool: Question[], titleSuffix = '') => {
    const classPrefix = selectedClass ? `${selectedClass.name} · ` : '';
    const label = selectedSubject ? selectedSubject.name : 'Mixed Subjects';
    const chapterSuffix = chapter !== 'all' ? ` — ${chapter}` : '';
    const session = createTestSession({
      title: `${classPrefix}${label}${chapterSuffix}${titleSuffix}`,
      mode,
      subjectId,
      chapter: chapter !== 'all' ? chapter : undefined,
      questions: pool,
      timerMinutes,
      shuffleQuestions,
      shuffleOptions,
    });
    startSession(session);
    onNavigate('test-engine');
  };

  const handleStartClick = () => {
    if (matchingQuestions.length === 0) {
      pushToast('warning', 'No questions match these filters. Try another subject or generate questions with AI.');
      return;
    }
    if (matchingQuestions.length < count) {
      setShortfallOpen(true);
      return;
    }
    const pool = [...matchingQuestions].sort(() => Math.random() - 0.5).slice(0, count);
    launchWithPool(pool);
  };

  const handleStartAvailableOnly = () => {
    setShortfallOpen(false);
    launchWithPool(matchingQuestions);
  };

  const handleAiFillMissing = async () => {
    const missing = Math.min(30, count - matchingQuestions.length);
    if (missing <= 0) {
      handleStartAvailableOnly();
      return;
    }
    setGeneratingMissing(true);
    try {
      const targetSubject = selectedSubject?.name ?? 'General Knowledge';
      const targetLanguage: Language =
        targetSubject.toLowerCase().includes('hindi') ? 'Hindi' : store.profile.preferredLanguage;

      const res = await fetch('/api/ai/generate-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: targetSubject,
          chapter: chapter !== 'all' ? chapter : '',
          difficulty: difficulty === 'All' ? 'Mixed' : difficulty,
          language: targetLanguage,
          count: missing,
          existingQuestions: matchingQuestions.slice(0, 30).map((q) => q.text),
          strictSource: false,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        pushToast('error', 'AI server endpoint is unavailable on static hosting.');
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        pushToast('error', data.error || 'Could not generate additional questions.');
        return;
      }

      const fallbackSubjectId = selectedSubject?.id ?? scopedSubjects[0]?.id ?? 'general';
      const newItems = (data.questions as Array<{
        text: string;
        options: [string, string, string, string];
        correctIndex: number;
        explanation: string;
        difficulty: Difficulty;
        needsVerify: boolean;
      }>).map((q) => ({
        subjectId: fallbackSubjectId,
        className: selectedClass?.name,
        classId: selectedClass?.id,
        chapter: chapter !== 'all' ? chapter : 'AI Generated',
        text: q.text,
        options: q.options,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        difficulty: q.difficulty,
        language: targetLanguage,
        needsVerify: q.needsVerify,
      }));

      addQuestionsBulk(newItems);

      const now = Date.now();
      const ephemeralQuestions: Question[] = newItems.map((q) => ({
        ...q,
        id: uid('aiq'),
        createdAt: now,
        updatedAt: now,
      }));

      setShortfallOpen(false);
      pushToast('success', `Generated ${newItems.length} new questions and added them to your bank!`);
      launchWithPool([...matchingQuestions, ...ephemeralQuestions]);
    } catch {
      pushToast('error', 'Failed to reach AI generator. You can still start with available questions.');
    } finally {
      setGeneratingMissing(false);
    }
  };

  const handleAddCustomSubject = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSubName.trim();
    if (!trimmed) return;
    const created = addSubject({
      name: trimmed,
      chapters: ['General'],
      description: 'Custom subject created by student.',
      color: 'purple',
    });
    setSubjectId(created.id);
    setChapter('all');
    setNewSubName('');
    setShowAddSub(false);
    pushToast('success', `Subject "${created.name}" created.`);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          Start New Test
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Pick your class, subject, mode, and question count.
        </p>
      </div>

      <div className="glass-card rounded-2xl p-5 sm:p-7 space-y-6">
        {/* Class, Subject & Chapter */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Class
            </label>
            <select
              value={classId}
              onChange={(e) => {
                userChangedClassRef.current = true;
                setClassId(e.target.value);
                setSubjectId('all');
                setChapter('all');
              }}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            >
              <option value="all">All Classes ({store.questions.length} Qs)</option>
              {store.classes.map((cls) => {
                const n = store.questions.filter((q) => doesItemMatchClass(q, cls)).length;
                return (
                  <option key={cls.id} value={cls.id}>
                    {cls.name} ({n} Qs)
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Subject
              </label>
              <button
                type="button"
                onClick={() => setShowAddSub((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-sky-400 hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                Custom
              </button>
            </div>
            <select
              value={subjectId}
              onChange={(e) => {
                setSubjectId(e.target.value);
                setChapter('all');
              }}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            >
              <option value="all">All Subjects ({classScopedQuestions.length} Qs)</option>
              {scopedSubjects.map((s) => {
                const n = classScopedQuestions.filter((q) => q.subjectId === s.id).length;
                return (
                  <option key={s.id} value={s.id}>
                    {s.name} ({n} Qs)
                  </option>
                );
              })}
            </select>

            {showAddSub && (
              <form onSubmit={handleAddCustomSubject} className="mt-2.5 flex items-center gap-2">
                <input
                  type="text"
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  placeholder="Enter new subject name"
                  className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 whitespace-nowrap"
                >
                  Add
                </button>
              </form>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Chapter
            </label>
            <select
              value={chapter}
              onChange={(e) => setChapter(e.target.value)}
              disabled={!selectedSubject}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:opacity-50"
            >
              <option value="all">All Chapters</option>
              {selectedSubject?.chapters.map((ch) => (
                <option key={ch} value={ch}>
                  {ch}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Mode Selection */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Test Mode
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <button
              type="button"
              onClick={() => setMode('practice')}
              className={`text-left p-4 rounded-2xl border transition-all ${
                mode === 'practice'
                  ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-500/12'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-white">
                <Zap className={`w-4 h-4 ${mode === 'practice' ? 'text-blue-600 dark:text-sky-400' : 'text-slate-400'}`} />
                Practice Mode
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Instant green/red feedback, explanations, voice feedback, auto-advance, and no forced timer.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setMode('exam')}
              className={`text-left p-4 rounded-2xl border transition-all ${
                mode === 'exam'
                  ? 'border-purple-500 bg-purple-50/70 dark:bg-purple-500/12'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-white">
                <Clock className={`w-4 h-4 ${mode === 'exam' ? 'text-purple-600 dark:text-purple-400' : 'text-slate-400'}`} />
                Exam Mode
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Countdown timer, change answers freely, mark for review, auto-submit when time ends.
              </p>
            </button>
          </div>
        </div>

        {/* Question Count + Difficulty */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Number of Questions
            </label>
            <div className="grid grid-cols-5 gap-2">
              {QUESTION_COUNTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  className={`py-2.5 rounded-xl text-sm font-semibold font-mono-num border transition-colors ${
                    count === n
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
              {matchingQuestions.length} matching question{matchingQuestions.length === 1 ? '' : 's'} available in bank.
              {matchingQuestions.length < count && matchingQuestions.length > 0 && (
                <span className="text-amber-600 dark:text-amber-400 ml-1">
                  (We’ll offer AI-fill or available-only when you start.)
                </span>
              )}
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Difficulty
            </label>
            <div className="grid grid-cols-4 gap-2">
              {(['All', 'Easy', 'Medium', 'Hard'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDifficulty(d)}
                  className={`py-2.5 rounded-xl text-xs sm:text-sm font-medium border transition-colors ${
                    difficulty === d
                      ? 'bg-purple-600 text-white border-purple-600'
                      : 'bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-purple-400'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Exam timer & shuffle options */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-200/70 dark:border-slate-800">
          <label className="flex items-center gap-3 cursor-pointer p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
            <input
              type="checkbox"
              checked={shuffleQuestions}
              onChange={(e) => setShuffleQuestions(e.target.checked)}
              className="w-4 h-4 accent-blue-600"
            />
            <span className="text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Shuffle className="w-3.5 h-3.5 text-blue-500" />
              Shuffle Questions
            </span>
          </label>

          <label className="flex items-center gap-3 cursor-pointer p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
            <input
              type="checkbox"
              checked={shuffleOptions}
              onChange={(e) => setShuffleOptions(e.target.checked)}
              className="w-4 h-4 accent-blue-600"
            />
            <span className="text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Shuffle className="w-3.5 h-3.5 text-purple-500" />
              Shuffle Options (A–D)
            </span>
          </label>

          {mode === 'exam' ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                Timer (min)
              </span>
              <input
                type="number"
                min={1}
                max={180}
                value={timerMinutes}
                onChange={(e) => setTimerMinutes(Math.max(1, Math.min(180, Number(e.target.value) || 1)))}
                className="w-20 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-mono-num text-right text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
          ) : (
            <div className="flex items-center px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900/40 border border-slate-200/70 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              Untimed Practice Mode
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Progress auto-saves during your test so refreshing the page won’t lose your answers.
          </p>
          <button
            type="button"
            onClick={handleStartClick}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold text-white brand-gradient-bg shadow-md shadow-blue-600/20 transition-all whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4" />
            Begin {mode === 'exam' ? 'Exam' : 'Practice'}
          </button>
        </div>
      </div>

      {/* Fewer questions available dialog */}
      {shortfallOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-sm animate-fade-in"
          role="dialog"
          aria-modal="true"
          onClick={() => !generatingMissing && setShortfallOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0e1730] border border-slate-200 dark:border-slate-700 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Fewer Questions Available
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  You selected <strong className="font-mono-num">{count}</strong> questions, but the bank currently has{' '}
                  <strong className="font-mono-num">{matchingQuestions.length}</strong> matching questions. We never duplicate questions silently. How would you like to continue?
                </p>
              </div>
            </div>

            {!aiStatus.configured && (
              <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3.5 py-2.5">
                AI generation is currently unavailable. You can start immediately with the {matchingQuestions.length} available questions, or upload a question paper.
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                disabled={generatingMissing}
                onClick={handleStartAvailableOnly}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                Start with {matchingQuestions.length} Available
              </button>
              <button
                type="button"
                disabled={generatingMissing || !aiStatus.configured}
                onClick={handleAiFillMissing}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white brand-gradient-bg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {generatingMissing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Generating…
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    AI-Generate Remaining {Math.min(30, count - matchingQuestions.length)}
                  </>
                )}
              </button>
            </div>
            <button
              type="button"
              disabled={generatingMissing}
              onClick={() => setShortfallOpen(false)}
              className="w-full text-center text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 pt-1"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
