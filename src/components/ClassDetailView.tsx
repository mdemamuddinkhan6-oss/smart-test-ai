import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Clock,
  Layers,
  Play,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { CLASS_GRADIENTS, doesItemMatchClass } from '../data/seedClasses';
import type { AppView, CustomTestSet, Question, Subject, TestMode } from '../types';
import { createTestSession, SUBJECT_COLOR_CLASSES } from '../utils/testHelpers';

interface ClassDetailViewProps {
  classId: string;
  onNavigate: (view: AppView) => void;
  onConfigureTest: (options: { classId?: string; subjectId?: string }) => void;
}

export const ClassDetailView: React.FC<ClassDetailViewProps> = ({
  classId,
  onNavigate,
  onConfigureTest,
}) => {
  const { store, startSession, pushToast } = useStore();
  const [selectedMode, setSelectedMode] = useState<TestMode>(store.settings.defaultMode);
  const [thumbFailed, setThumbFailed] = useState(false);

  const selectedClass = useMemo(
    () => store.classes.find((c) => c.id === classId) ?? store.classes[0],
    [store.classes, classId]
  );

  const classQuestions = useMemo(() => {
    if (!selectedClass) return [];
    return store.questions.filter((q) => doesItemMatchClass(q, selectedClass));
  }, [store.questions, selectedClass]);

  const classTestSets = useMemo(() => {
    if (!selectedClass) return [];
    return store.customTestSets.filter((ts) => doesItemMatchClass(ts, selectedClass));
  }, [store.customTestSets, selectedClass]);

  // Group class questions by subject -> chapter
  const subjectGroups = useMemo(() => {
    const groups = new Map<
      string,
      { subject: Subject; questions: Question[]; chapters: Map<string, Question[]> }
    >();

    // Include subjects tagged directly to this class even if 0 questions yet
    if (selectedClass) {
      store.subjects.forEach((sub) => {
        if (doesItemMatchClass(sub, selectedClass)) {
          groups.set(sub.id, {
            subject: sub,
            questions: [],
            chapters: new Map(),
          });
        }
      });
    }

    classQuestions.forEach((q) => {
      const existingSub = store.subjects.find((s) => s.id === q.subjectId) ?? {
        id: q.subjectId,
        name: q.subject || q.subjectId.replace(/-/g, ' '),
        chapters: [q.chapter || 'General'],
        color: 'blue',
      };
      if (!groups.has(existingSub.id)) {
        groups.set(existingSub.id, {
          subject: existingSub,
          questions: [],
          chapters: new Map(),
        });
      }
      const entry = groups.get(existingSub.id)!;
      entry.questions.push(q);
      const chapName = q.chapter || 'General';
      if (!entry.chapters.has(chapName)) {
        entry.chapters.set(chapName, []);
      }
      entry.chapters.get(chapName)!.push(q);
    });

    return Array.from(groups.values()).sort((a, b) => b.questions.length - a.questions.length);
  }, [store.subjects, classQuestions, selectedClass]);

  if (!selectedClass) {
    return (
      <div className="max-w-lg mx-auto text-center py-20 space-y-4">
        <p className="text-slate-600 dark:text-slate-300">Class not found.</p>
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white brand-gradient-bg"
        >
          Back to Home
        </button>
      </div>
    );
  }

  const launchQuestions = (title: string, subId: string, pool: Question[], chapterName?: string) => {
    if (pool.length === 0) {
      pushToast('warning', 'No questions in this selection yet.');
      return;
    }
    const session = createTestSession({
      title,
      mode: selectedMode,
      subjectId: subId,
      chapter: chapterName,
      questions: pool,
      timerMinutes: Math.max(5, Math.ceil(pool.length * 1.2)),
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    startSession(session);
    onNavigate('test-engine');
  };

  const launchTestSet = (set: CustomTestSet) => {
    const pool =
      set.questionIds.length > 0
        ? store.questions.filter((q) => set.questionIds.includes(q.id))
        : classQuestions.filter((q) => set.subjectId === 'all' || q.subjectId === set.subjectId);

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

  const launchMixedStarter = () => {
    const pool = [...store.questions].sort(() => Math.random() - 0.5).slice(0, 15);
    launchQuestions(`Mixed Practice — ${selectedClass.name}`, 'all', pool);
  };

  const grad = CLASS_GRADIENTS[selectedClass.color ?? 'blue'] ?? CLASS_GRADIENTS.blue;
  const showThumb = Boolean(selectedClass.thumbnailUrl) && !thumbFailed;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Top Navigation & Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-400 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          All Classes
        </button>

        <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setSelectedMode('practice')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              selectedMode === 'practice'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            Practice
          </button>
          <button
            type="button"
            onClick={() => setSelectedMode('exam')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              selectedMode === 'exam'
                ? 'bg-purple-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            Exam
          </button>
        </div>
      </div>

      {/* Class Header Banner */}
      <section className="relative rounded-2xl overflow-hidden border border-slate-200/80 dark:border-blue-500/25 shadow-md">
        <div className={`absolute inset-0 bg-gradient-to-br ${grad}`} />
        {showThumb && (
          <img
            src={selectedClass.thumbnailUrl}
            alt={selectedClass.name}
            referrerPolicy="no-referrer"
            onError={() => setThumbFailed(true)}
            className="absolute inset-0 w-full h-full object-cover"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-[#04091a]/92 via-[#071029]/75 to-[#071029]/45" />

        <div className="relative z-10 p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
              {selectedClass.description || 'Class Question Bank'}
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              {selectedClass.name}
            </h1>
            <p className="text-xs sm:text-sm font-mono-num text-slate-200/90">
              {classQuestions.length} question{classQuestions.length === 1 ? '' : 's'} ·{' '}
              {subjectGroups.length} subject{subjectGroups.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {classQuestions.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  launchQuestions(`${selectedClass.name} — Full Bank`, 'all', classQuestions)
                }
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg shadow-lg shadow-blue-600/25 transition-all whitespace-nowrap"
              >
                <Play className="w-4 h-4" />
                Start {selectedMode === 'exam' ? 'Exam' : 'Practice'} ({classQuestions.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => onConfigureTest({ classId: selectedClass.id })}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium text-white bg-white/12 hover:bg-white/20 backdrop-blur-sm border border-white/20 transition-colors whitespace-nowrap"
            >
              <SlidersHorizontal className="w-4 h-4" />
              Custom Setup
            </button>
          </div>
        </div>
      </section>

      {/* Class Test Sets */}
      {classTestSets.length > 0 && (
        <section className="space-y-3.5">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Test Sets for {selectedClass.name}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {classTestSets.map((set) => {
              const qCount = set.questionIds.length > 0 ? set.questionIds.length : set.questionCount;
              return (
                <div key={set.id} className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {set.mode === 'exam' ? `Exam · ${set.timerMinutes} min` : 'Practice Mode'}
                    </p>
                    <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
                      {set.name}
                    </h3>
                    {set.description && (
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                        {set.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-3 border-t border-slate-200/70 dark:border-slate-800">
                    <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                      {qCount} Qs
                    </span>
                    <button
                      type="button"
                      onClick={() => launchTestSet(set)}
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

      {/* Subjects & Chapters in this Class */}
      {subjectGroups.length === 0 ? (
        <section className="glass-card rounded-2xl p-8 sm:p-12 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-500/12 text-blue-600 dark:text-sky-400 flex items-center justify-center">
            <Layers className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              No questions added for {selectedClass.name} yet
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Practice from the mixed starter bank or generate fresh questions anytime.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={launchMixedStarter}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg shadow-md shadow-blue-600/20 transition-all"
            >
              <Play className="w-4 h-4" />
              Practice Mixed Starter Bank
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ai-generator')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
            >
              <Sparkles className="w-4 h-4 text-purple-500" />
              Create with AI
            </button>
          </div>
        </section>
      ) : (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Subjects & Chapters
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
              {subjectGroups.length} subject{subjectGroups.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {subjectGroups.map(({ subject, questions, chapters }) => {
              const palette = SUBJECT_COLOR_CLASSES[subject.color] ?? SUBJECT_COLOR_CLASSES.blue;
              const chapterList = Array.from(chapters.entries());
              return (
                <div key={subject.id} className="glass-card rounded-2xl p-5 space-y-4 flex flex-col justify-between">
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${palette.bg} ${palette.text}`}>
                          <BookOpen className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                            {subject.name}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                            {questions.length} Qs · {chapterList.length || subject.chapters.length} chapter
                            {(chapterList.length || subject.chapters.length) === 1 ? '' : 's'}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={questions.length === 0}
                        onClick={() =>
                          launchQuestions(`${selectedClass.name} — ${subject.name}`, subject.id, questions)
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Start All
                      </button>
                    </div>

                    {chapterList.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                        {chapterList.map(([chapName, chapQs]) => (
                          <button
                            key={chapName}
                            type="button"
                            onClick={() =>
                              launchQuestions(
                                `${selectedClass.name} · ${subject.name} — ${chapName}`,
                                subject.id,
                                chapQs,
                                chapName
                              )
                            }
                            className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50/90 dark:bg-slate-900/60 hover:bg-blue-50/80 dark:hover:bg-blue-500/12 border border-slate-200/70 dark:border-slate-800 hover:border-blue-400/60 transition-all text-left group"
                          >
                            <span className="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 truncate">
                              {chapName}
                            </span>
                            <span className="inline-flex items-center gap-2 text-xs font-mono-num text-blue-600 dark:text-sky-400 shrink-0">
                              {chapQs.length} Qs
                              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
