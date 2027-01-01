import type { ActiveTestSession, Question, QuestionResultItem, SessionQuestion, TestAttempt, TestMode } from '../types';
import { uid } from './crypto';
import { getGradeInfo } from './exportResult';

export function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function prepareSessionQuestions(
  questions: Question[],
  shuffleQuestions: boolean,
  shuffleOptions: boolean
): SessionQuestion[] {
  const ordered = shuffleQuestions ? shuffleArray(questions) : [...questions];

  return ordered.map((q) => {
    if (!shuffleOptions) {
      return {
        id: q.id,
        subjectId: q.subjectId,
        chapter: q.chapter,
        text: q.text,
        options: [...q.options] as [string, string, string, string],
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        difficulty: q.difficulty,
        language: q.language,
        needsVerify: q.needsVerify || q.correctIndex < 0,
      };
    }

    const indexed = q.options.map((text, origIdx) => ({ text, origIdx }));
    const shuffled = shuffleArray(indexed);
    const newCorrectIndex =
      q.correctIndex >= 0 ? shuffled.findIndex((item) => item.origIdx === q.correctIndex) : -1;

    return {
      id: q.id,
      subjectId: q.subjectId,
      chapter: q.chapter,
      text: q.text,
      options: shuffled.map((item) => item.text) as [string, string, string, string],
      correctIndex: newCorrectIndex,
      explanation: q.explanation,
      difficulty: q.difficulty,
      language: q.language,
      needsVerify: q.needsVerify || newCorrectIndex < 0,
    };
  });
}

export function createTestSession(params: {
  title: string;
  mode: TestMode;
  subjectId: string;
  chapter?: string;
  customTestSetId?: string;
  questions: Question[];
  timerMinutes?: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
}): ActiveTestSession {
  const prepared = prepareSessionQuestions(params.questions, params.shuffleQuestions, params.shuffleOptions);
  const timerSeconds = params.mode === 'exam' ? Math.max(60, Math.round((params.timerMinutes ?? 15) * 60)) : 0;

  return {
    id: uid('sess'),
    title: params.title,
    mode: params.mode,
    subjectId: params.subjectId,
    chapter: params.chapter,
    customTestSetId: params.customTestSetId,
    questions: prepared,
    answers: {},
    lockedIds: [],
    markedIds: [],
    currentIndex: 0,
    timerSeconds,
    remainingSeconds: timerSeconds,
    elapsedSeconds: 0,
    shuffleQuestions: params.shuffleQuestions,
    shuffleOptions: params.shuffleOptions,
    startedAt: Date.now(),
  };
}

export function scoreSession(session: ActiveTestSession, studentName: string): TestAttempt {
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  let verifyCount = 0;

  const items: QuestionResultItem[] = session.questions.map((q) => {
    const selected = session.answers[q.id] !== undefined ? session.answers[q.id] : null;
    const needsVerify = Boolean(q.needsVerify || q.correctIndex < 0);

    if (needsVerify) {
      verifyCount++;
      if (selected === null) unansweredCount++;
      return {
        questionId: q.id,
        subjectId: q.subjectId,
        chapter: q.chapter,
        text: q.text,
        options: q.options,
        selectedIndex: selected,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        difficulty: q.difficulty,
        language: q.language,
        isCorrect: false,
        isUnanswered: selected === null,
        needsVerify: true,
      };
    }

    if (selected === null) {
      unansweredCount++;
      return {
        questionId: q.id,
        subjectId: q.subjectId,
        chapter: q.chapter,
        text: q.text,
        options: q.options,
        selectedIndex: null,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        difficulty: q.difficulty,
        language: q.language,
        isCorrect: false,
        isUnanswered: true,
      };
    }

    const isCorrect = selected === q.correctIndex;
    if (isCorrect) correctCount++;
    else wrongCount++;

    return {
      questionId: q.id,
      subjectId: q.subjectId,
      chapter: q.chapter,
      text: q.text,
      options: q.options,
      selectedIndex: selected,
      correctIndex: q.correctIndex,
      explanation: q.explanation,
      difficulty: q.difficulty,
      language: q.language,
      isCorrect,
      isUnanswered: false,
    };
  });

  const gradableTotal = Math.max(0, session.questions.length - verifyCount);
  const attemptedGradable = correctCount + wrongCount;
  const percentage = gradableTotal > 0 ? (correctCount / gradableTotal) * 100 : 0;
  const accuracy = attemptedGradable > 0 ? (correctCount / attemptedGradable) * 100 : 0;
  const { grade, message } = getGradeInfo(percentage);

  return {
    id: uid('att'),
    title: session.title,
    mode: session.mode,
    subjectId: session.subjectId,
    customTestSetId: session.customTestSetId,
    totalQuestions: session.questions.length,
    correctCount,
    wrongCount,
    unansweredCount,
    verifyCount,
    marks: correctCount,
    maxMarks: gradableTotal,
    percentage,
    accuracy,
    grade,
    message,
    timeTakenSeconds: Math.max(1, session.elapsedSeconds),
    completedAt: Date.now(),
    studentName: studentName || 'Student',
    items,
  };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatShortDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

export const SUBJECT_COLOR_CLASSES: Record<
  string,
  { bg: string; text: string; bar: string; border: string }
> = {
  blue: {
    bg: 'bg-blue-500/12 dark:bg-blue-500/18',
    text: 'text-blue-600 dark:text-sky-400',
    bar: 'bg-blue-500',
    border: 'border-blue-500/25',
  },
  purple: {
    bg: 'bg-purple-500/12 dark:bg-purple-500/18',
    text: 'text-purple-600 dark:text-purple-400',
    bar: 'bg-purple-500',
    border: 'border-purple-500/25',
  },
  emerald: {
    bg: 'bg-emerald-500/12 dark:bg-emerald-500/18',
    text: 'text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500',
    border: 'border-emerald-500/25',
  },
  amber: {
    bg: 'bg-amber-500/12 dark:bg-amber-500/18',
    text: 'text-amber-600 dark:text-amber-400',
    bar: 'bg-amber-500',
    border: 'border-amber-500/25',
  },
  rose: {
    bg: 'bg-rose-500/12 dark:bg-rose-500/18',
    text: 'text-rose-600 dark:text-rose-400',
    bar: 'bg-rose-500',
    border: 'border-rose-500/25',
  },
  cyan: {
    bg: 'bg-cyan-500/12 dark:bg-cyan-500/18',
    text: 'text-cyan-600 dark:text-cyan-400',
    bar: 'bg-cyan-500',
    border: 'border-cyan-500/25',
  },
  indigo: {
    bg: 'bg-indigo-500/12 dark:bg-indigo-500/18',
    text: 'text-indigo-600 dark:text-indigo-400',
    bar: 'bg-indigo-500',
    border: 'border-indigo-500/25',
  },
  slate: {
    bg: 'bg-slate-500/12 dark:bg-slate-500/18',
    text: 'text-slate-600 dark:text-slate-300',
    bar: 'bg-slate-500',
    border: 'border-slate-500/25',
  },
};
