import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, onSnapshot } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, testFirestoreConnection } from '../firebase';
import type {
  ActiveTestSession,
  AppNotification,
  AppSettings,
  BannerItem,
  ClassItem,
  ClassTab,
  CustomTestSet,
  Difficulty,
  FirestoreSyncStatus,
  Language,
  MistakeRecord,
  Question,
  RemoteChapter,
  StudentLocalData,
  StudentProfile,
  Subject,
  TestAttempt,
  TestMode,
  VideoItem,
} from '../types';
import { doesItemMatchClass, normalizeClassKey, pickDefaultClassId } from '../utils/classHelpers';
import { uid } from '../utils/crypto';
import { detectLanguage, normalizeDifficulty, normalizeQuestionKey } from '../utils/questionParser';
import { scoreSession } from '../utils/testHelpers';

export const APP_VERSION = 'v2027-01-02-2';

const SCHEMA_VERSION = '4';
const SCHEMA_VERSION_KEY = 'smart_test_ai_schema_version';
const STUDENT_STORE_KEY = 'smart_test_ai_student_v4';
const SESSION_KEY = 'smart_test_ai_active_session_v1';
const SELECTED_CLASS_KEY = 'smart_test_ai_selected_class_v1';
const NOTIF_STATE_KEY = 'smart_test_ai_notif_state_v2';

const STALE_KEYS_TO_CLEAR = [
  'smart_test_ai_store_v1',
  'smart_test_ai_student_v1',
  'smart_test_ai_student_v2',
  'smart_test_ai_student_v3',
  'smart_test_ai_seed_v1',
  'smart_test_ai_classes_v1',
  'smart_test_ai_questions_v1',
  'smart_test_ai_subjects_v1',
  'smart_test_ai_question_bank_v1',
  'smart_test_ai_notif_state_v1',
];

const LEGACY_DEMO_CLASS_SLUGS = new Set([
  'class-9',
  'class-10',
  'class-11',
  'class-12-arts',
  'class-12-science',
  'class-12-commerce',
]);

export type BrowserNotifPermission = NotificationPermission | 'unsupported';

export interface AiStatus {
  checked: boolean;
  configured: boolean;
  ttsConfigured?: boolean;
  ttsVoice?: string;
  model: string;
  message: string;
}

export interface ToastActionTarget {
  classId?: string;
  className?: string;
  targetTab?: ClassTab;
  kind?: AppNotification['kind'];
}

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
  subtitle?: string;
  actionTarget?: ToastActionTarget;
}

interface NotificationSeenState {
  lastSeenAt: number;
  seenIds: string[];
}

function createDefaultLocalData(): StudentLocalData {
  return {
    version: 4,
    customSubjects: [],
    customQuestions: [],
    attempts: [],
    mistakes: [],
    profile: {
      name: 'Student',
      targetExam: 'Board & Competitive Exam',
      preferredLanguage: 'Hindi',
    },
    settings: {
      theme: 'dark',
      soundEnabled: true,
      voiceEnabled: false,
      autoAdvanceSeconds: 1.5,
      defaultMode: 'practice',
      pdfIncludeAnswers: true,
      showVideosInClass: true,
      backgroundMusicEnabled: true,
    },
  };
}

function runSchemaMigrationIfNeeded(): void {
  try {
    if (localStorage.getItem(SCHEMA_VERSION_KEY) === SCHEMA_VERSION) return;

    const fallback = createDefaultLocalData();
    let migrated: StudentLocalData | null = null;

    // Preserve ONLY student profile, settings, attempts, and mistakes. Never carry questions/subjects/classes.
    for (const oldKey of [
      'smart_test_ai_student_v3',
      'smart_test_ai_student_v2',
      'smart_test_ai_student_v1',
      'smart_test_ai_store_v1',
    ]) {
      const raw = localStorage.getItem(oldKey);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        migrated = {
          ...fallback,
          attempts: Array.isArray(parsed.attempts) ? (parsed.attempts as TestAttempt[]) : [],
          mistakes: Array.isArray(parsed.mistakes) ? (parsed.mistakes as MistakeRecord[]) : [],
          profile: { ...fallback.profile, ...((parsed.profile as Partial<StudentProfile>) ?? {}) },
          settings: { ...fallback.settings, ...((parsed.settings as Partial<AppSettings>) ?? {}) },
        };
        break;
      } catch {
        // continue checking older keys
      }
    }

    STALE_KEYS_TO_CLEAR.forEach((key) => {
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore
      }
    });
    localStorage.removeItem(SESSION_KEY);

    const savedCls = localStorage.getItem(SELECTED_CLASS_KEY);
    if (savedCls && LEGACY_DEMO_CLASS_SLUGS.has(savedCls.trim().toLowerCase())) {
      localStorage.removeItem(SELECTED_CLASS_KEY);
    }

    if (migrated) {
      localStorage.setItem(STUDENT_STORE_KEY, JSON.stringify(migrated));
    }
    localStorage.setItem(SCHEMA_VERSION_KEY, SCHEMA_VERSION);
  } catch {
    // ignore storage errors
  }
}

function loadInitialLocalData(): StudentLocalData {
  runSchemaMigrationIfNeeded();
  const fallback = createDefaultLocalData();
  try {
    const raw = localStorage.getItem(STUDENT_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StudentLocalData>;
      return {
        version: 4,
        customSubjects: [],
        customQuestions: [],
        attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
        mistakes: Array.isArray(parsed.mistakes) ? parsed.mistakes : [],
        profile: { ...fallback.profile, ...(parsed.profile ?? {}) },
        settings: { ...fallback.settings, ...(parsed.settings ?? {}) },
      };
    }
  } catch {
    // ignore
  }
  return fallback;
}

function loadInitialSession(): ActiveTestSession | null {
  runSchemaMigrationIfNeeded();
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveTestSession;
    if (!parsed || !Array.isArray(parsed.questions) || parsed.questions.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function loadInitialSelectedClassId(): string {
  runSchemaMigrationIfNeeded();
  try {
    const val = localStorage.getItem(SELECTED_CLASS_KEY) || '';
    if (val && LEGACY_DEMO_CLASS_SLUGS.has(val.trim().toLowerCase())) {
      localStorage.removeItem(SELECTED_CLASS_KEY);
      return '';
    }
    return val;
  } catch {
    return '';
  }
}

function loadInitialNotifState(): NotificationSeenState {
  runSchemaMigrationIfNeeded();
  try {
    const raw = localStorage.getItem(NOTIF_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NotificationSeenState>;
      return {
        lastSeenAt: typeof parsed.lastSeenAt === 'number' ? parsed.lastSeenAt : 0,
        seenIds: Array.isArray(parsed.seenIds)
          ? parsed.seenIds.filter((x): x is string => typeof x === 'string')
          : [],
      };
    }
  } catch {
    // ignore
  }
  return {
    lastSeenAt: Date.now() - 14 * 24 * 60 * 60 * 1000,
    seenIds: [],
  };
}

function toTimestamp(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (val && typeof val === 'object') {
    if ('toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
      return (val as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in val && typeof (val as { seconds: number }).seconds === 'number') {
      return (val as { seconds: number }).seconds * 1000;
    }
  }
  return fallback;
}

function slugifySubject(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\u0900-\u097F]+/g, '-')
      .replace(/^-|-$/g, '') || 'general'
  );
}

const CLASS_COLORS_BY_INDEX = ['purple', 'blue', 'cyan', 'indigo', 'emerald', 'amber', 'rose'] as const;

function parseRemoteClass(docId: string, data: Record<string, unknown>, idx: number): ClassItem | null {
  const name =
    typeof data.name === 'string'
      ? data.name.trim()
      : typeof data.title === 'string'
        ? data.title.trim()
        : '';
  if (!name) return null;

  const rawThumb =
    typeof data.thumbnailUrl === 'string'
      ? data.thumbnailUrl.trim()
      : typeof data.imageUrl === 'string'
        ? data.imageUrl.trim()
        : typeof data.image === 'string'
          ? data.image.trim()
          : typeof data.thumbnail === 'string'
            ? data.thumbnail.trim()
            : '';

  const order =
    typeof data.order === 'number' && Number.isFinite(data.order) ? data.order : 100 + idx;

  const createdAt = toTimestamp(data.createdAt, toTimestamp(data.updatedAt, 0));

  return {
    id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : docId,
    name,
    description: typeof data.description === 'string' ? data.description.trim() : undefined,
    thumbnailUrl: rawThumb || undefined,
    order,
    visible: data.visible !== false,
    color:
      typeof data.color === 'string' && data.color.trim()
        ? data.color.trim()
        : CLASS_COLORS_BY_INDEX[idx % CLASS_COLORS_BY_INDEX.length],
    iconKey: typeof data.iconKey === 'string' ? data.iconKey.trim() : undefined,
    createdAt,
    isStarter: false,
  };
}

function parseRemoteBanner(docId: string, data: Record<string, unknown>, idx: number): BannerItem | null {
  const title =
    typeof data.title === 'string'
      ? data.title.trim()
      : typeof data.name === 'string'
        ? data.name.trim()
        : '';
  const imageUrl =
    typeof data.imageUrl === 'string'
      ? data.imageUrl.trim()
      : typeof data.image === 'string'
        ? data.image.trim()
        : typeof data.thumbnailUrl === 'string'
          ? data.thumbnailUrl.trim()
          : '';
  if (!title && !imageUrl) return null;

  const order =
    typeof data.order === 'number' && Number.isFinite(data.order) ? data.order : 100 + idx;

  return {
    id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : docId,
    title: title || 'Announcement',
    subtitle: typeof data.subtitle === 'string' ? data.subtitle.trim() : undefined,
    imageUrl: imageUrl || undefined,
    linkUrl: typeof data.linkUrl === 'string' ? data.linkUrl.trim() : undefined,
    className:
      typeof data.className === 'string' && data.className.trim()
        ? data.className.trim()
        : typeof data.class === 'string' && data.class.trim()
          ? data.class.trim()
          : undefined,
    classId: typeof data.classId === 'string' ? data.classId.trim() : undefined,
    order,
    visible: data.visible !== false,
    createdAt: toTimestamp(data.createdAt, toTimestamp(data.updatedAt, 0)),
  };
}

function parseRemoteVideo(docId: string, data: Record<string, unknown>, idx: number): VideoItem | null {
  const title =
    typeof data.title === 'string'
      ? data.title.trim()
      : typeof data.name === 'string'
        ? data.name.trim()
        : '';
  const videoUrl =
    typeof data.videoUrl === 'string'
      ? data.videoUrl.trim()
      : typeof data.url === 'string'
        ? data.url.trim()
        : '';
  const youtubeUrl = typeof data.youtubeUrl === 'string' ? data.youtubeUrl.trim() : '';
  if (!title && !videoUrl && !youtubeUrl) return null;

  const rawThumb =
    typeof data.thumbnailUrl === 'string'
      ? data.thumbnailUrl.trim()
      : typeof data.thumbnail === 'string'
        ? data.thumbnail.trim()
        : typeof data.imageUrl === 'string'
          ? data.imageUrl.trim()
          : '';

  const order =
    typeof data.order === 'number' && Number.isFinite(data.order) ? data.order : 100 + idx;

  return {
    id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : docId,
    title: title || 'Class Video',
    className:
      typeof data.className === 'string' && data.className.trim()
        ? data.className.trim()
        : typeof data.class === 'string' && data.class.trim()
          ? data.class.trim()
          : undefined,
    classId: typeof data.classId === 'string' && data.classId.trim() ? data.classId.trim() : undefined,
    subject: typeof data.subject === 'string' && data.subject.trim() ? data.subject.trim() : undefined,
    subjectId: typeof data.subjectId === 'string' && data.subjectId.trim() ? data.subjectId.trim() : undefined,
    thumbnailUrl: rawThumb || undefined,
    videoUrl: videoUrl || undefined,
    youtubeUrl: youtubeUrl || undefined,
    order,
    visible: data.visible !== false,
    createdAt: toTimestamp(data.createdAt, toTimestamp(data.updatedAt, 0)),
  };
}

function parseRemoteSubject(docId: string, data: Record<string, unknown>): Subject | null {
  const name =
    typeof data.name === 'string'
      ? data.name.trim()
      : typeof data.title === 'string'
        ? data.title.trim()
        : '';
  if (!name) return null;
  const chapters = Array.isArray(data.chapters)
    ? data.chapters.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim())
    : [];
  return {
    id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : docId,
    name,
    chapters,
    description: typeof data.description === 'string' ? data.description.trim() : undefined,
    color: typeof data.color === 'string' && data.color.trim() ? data.color.trim() : 'blue',
    className:
      typeof data.className === 'string' && data.className.trim()
        ? data.className.trim()
        : typeof data.class === 'string' && data.class.trim()
          ? data.class.trim()
          : undefined,
    classId: typeof data.classId === 'string' && data.classId.trim() ? data.classId.trim() : undefined,
    createdAt: toTimestamp(data.createdAt, toTimestamp(data.updatedAt, 0)),
    isStarter: false,
  };
}

function parseRemoteChapter(docId: string, data: Record<string, unknown>): RemoteChapter | null {
  const name =
    typeof data.name === 'string'
      ? data.name.trim()
      : typeof data.title === 'string'
        ? data.title.trim()
        : '';
  if (!name) return null;
  return {
    id: docId,
    subjectId: typeof data.subjectId === 'string' ? data.subjectId.trim() : undefined,
    subject:
      typeof data.subject === 'string'
        ? data.subject.trim()
        : typeof data.subjectName === 'string'
          ? data.subjectName.trim()
          : undefined,
    className:
      typeof data.className === 'string' && data.className.trim()
        ? data.className.trim()
        : typeof data.class === 'string' && data.class.trim()
          ? data.class.trim()
          : undefined,
    classId: typeof data.classId === 'string' && data.classId.trim() ? data.classId.trim() : undefined,
    name,
    createdAt: toTimestamp(data.createdAt, toTimestamp(data.updatedAt, 0)),
  };
}

function parseRemoteQuestion(
  docId: string,
  data: Record<string, unknown>,
  subjectLookup: Map<string, string>,
  subjectClassMap: Map<string, { className?: string; classId?: string }>
): Question | null {
  const rawText =
    typeof data.text === 'string'
      ? data.text.trim()
      : typeof data.question === 'string'
        ? data.question.trim()
        : '';
  if (!rawText) return null;

  const rawOptions = Array.isArray(data.options)
    ? data.options.map((o) => (typeof o === 'string' ? o.trim() : String(o ?? '').trim()))
    : [
        String(data.optionA ?? data.A ?? '').trim(),
        String(data.optionB ?? data.B ?? '').trim(),
        String(data.optionC ?? data.C ?? '').trim(),
        String(data.optionD ?? data.D ?? '').trim(),
      ];
  const options: [string, string, string, string] = [
    rawOptions[0] || '',
    rawOptions[1] || '',
    rawOptions[2] || '',
    rawOptions[3] || '',
  ];

  let correctIndex =
    typeof data.correctIndex === 'number' && Number.isInteger(data.correctIndex) ? data.correctIndex : -1;
  if (correctIndex < 0 || correctIndex > 3) {
    if (typeof data.correctAnswer === 'string') {
      const idx = ['a', 'b', 'c', 'd'].indexOf(data.correctAnswer.trim().toLowerCase());
      if (idx >= 0) correctIndex = idx;
    } else if (typeof data.answer === 'string') {
      const idx = ['a', 'b', 'c', 'd'].indexOf(data.answer.trim().toLowerCase());
      if (idx >= 0) correctIndex = idx;
    }
  }
  if (correctIndex < 0 || correctIndex > 3) correctIndex = -1;

  const rawSubjectId = typeof data.subjectId === 'string' ? data.subjectId.trim() : '';
  const rawSubjectName =
    typeof data.subject === 'string'
      ? data.subject.trim()
      : typeof data.subjectName === 'string'
        ? data.subjectName.trim()
        : '';

  const qClassKey = normalizeClassKey(
    (typeof data.className === 'string' && data.className) ||
      (typeof data.class === 'string' && data.class) ||
      (typeof data.classId === 'string' && data.classId) ||
      ''
  );

  let resolvedSubjectId = 'general';
  if (rawSubjectId && subjectLookup.has(rawSubjectId.toLowerCase())) {
    resolvedSubjectId = subjectLookup.get(rawSubjectId.toLowerCase())!;
  } else if (
    rawSubjectName &&
    qClassKey &&
    subjectLookup.has(`${rawSubjectName.toLowerCase()}::${qClassKey}`)
  ) {
    resolvedSubjectId = subjectLookup.get(`${rawSubjectName.toLowerCase()}::${qClassKey}`)!;
  } else if (rawSubjectName && subjectLookup.has(rawSubjectName.toLowerCase())) {
    resolvedSubjectId = subjectLookup.get(rawSubjectName.toLowerCase())!;
  } else if (rawSubjectId) {
    resolvedSubjectId = rawSubjectId;
  } else if (rawSubjectName) {
    resolvedSubjectId = slugifySubject(rawSubjectName);
  }

  const fallbackClass = subjectClassMap.get(resolvedSubjectId);
  const className =
    typeof data.className === 'string' && data.className.trim()
      ? data.className.trim()
      : typeof data.class === 'string' && data.class.trim()
        ? data.class.trim()
        : fallbackClass?.className;
  const classId =
    typeof data.classId === 'string' && data.classId.trim()
      ? data.classId.trim()
      : fallbackClass?.classId;

  const language: Language =
    data.language === 'Hindi' || data.language === 'English'
      ? data.language
      : detectLanguage(`${rawText} ${options.join(' ')}`);
  const difficulty: Difficulty = normalizeDifficulty(
    typeof data.difficulty === 'string' ? data.difficulty : undefined,
    'Medium'
  );
  const createdAt = toTimestamp(data.createdAt, toTimestamp(data.updatedAt, 0));
  const updatedAt = toTimestamp(data.updatedAt, createdAt);

  return {
    id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : docId,
    subjectId: resolvedSubjectId,
    subject: rawSubjectName || undefined,
    className: className || undefined,
    classId: classId || undefined,
    chapter:
      typeof data.chapter === 'string' && data.chapter.trim()
        ? data.chapter.trim()
        : typeof data.chapterName === 'string' && data.chapterName.trim()
          ? data.chapterName.trim()
          : 'General',
    text: rawText,
    options,
    correctIndex,
    explanation: typeof data.explanation === 'string' ? data.explanation.trim() : '',
    difficulty,
    language,
    needsVerify: Boolean(data.needsVerify) || correctIndex < 0,
    isStarter: false,
    createdAt,
    updatedAt,
  };
}

function parseRemoteTestSet(
  docId: string,
  data: Record<string, unknown>,
  subjectLookup: Map<string, string>
): CustomTestSet | null {
  const name =
    typeof data.name === 'string'
      ? data.name.trim()
      : typeof data.title === 'string'
        ? data.title.trim()
        : '';
  if (!name) return null;

  const rawSub =
    typeof data.subjectId === 'string'
      ? data.subjectId.trim()
      : typeof data.subject === 'string'
        ? data.subject.trim()
        : typeof data.subjectName === 'string'
          ? data.subjectName.trim()
          : 'all';
  const resolvedSub =
    rawSub === 'all' || !rawSub ? 'all' : subjectLookup.get(rawSub.toLowerCase()) ?? rawSub;

  const rawThumb =
    typeof data.thumbnailUrl === 'string'
      ? data.thumbnailUrl.trim()
      : typeof data.imageUrl === 'string'
        ? data.imageUrl.trim()
        : typeof data.image === 'string'
          ? data.image.trim()
          : typeof data.thumbnail === 'string'
            ? data.thumbnail.trim()
            : '';

  const mode: TestMode = data.mode === 'practice' ? 'practice' : 'exam';
  const questionIds = Array.isArray(data.questionIds)
    ? data.questionIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];

  return {
    id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : docId,
    name,
    description: typeof data.description === 'string' ? data.description.trim() : '',
    subjectId: resolvedSub,
    subject:
      typeof data.subject === 'string' && data.subject.trim()
        ? data.subject.trim()
        : typeof data.subjectName === 'string' && data.subjectName.trim()
          ? data.subjectName.trim()
          : undefined,
    className:
      typeof data.className === 'string' && data.className.trim()
        ? data.className.trim()
        : typeof data.class === 'string' && data.class.trim()
          ? data.class.trim()
          : undefined,
    classId: typeof data.classId === 'string' && data.classId.trim() ? data.classId.trim() : undefined,
    chapter:
      typeof data.chapter === 'string' && data.chapter.trim()
        ? data.chapter.trim()
        : typeof data.chapterName === 'string' && data.chapterName.trim()
          ? data.chapterName.trim()
          : undefined,
    thumbnailUrl: rawThumb || undefined,
    questionIds,
    questionCount:
      typeof data.questionCount === 'number' && data.questionCount > 0
        ? Math.round(data.questionCount)
        : questionIds.length || 10,
    mode,
    timerMinutes:
      typeof data.timerMinutes === 'number' && data.timerMinutes > 0
        ? Math.round(data.timerMinutes)
        : 15,
    shuffleQuestions: data.shuffleQuestions !== false,
    shuffleOptions: data.shuffleOptions !== false,
    createdAt: toTimestamp(data.createdAt, toTimestamp(data.updatedAt, 0)),
  };
}

export interface StoreView {
  classes: ClassItem[];
  banners: BannerItem[];
  videos: VideoItem[];
  subjects: Subject[];
  questions: Question[];
  customTestSets: CustomTestSet[];
  attempts: TestAttempt[];
  mistakes: MistakeRecord[];
  profile: StudentProfile;
  settings: AppSettings;
}

interface StoreContextValue {
  store: StoreView;
  remoteChapters: RemoteChapter[];
  chapterTimestamps: Record<string, number>;
  selectedClassId: string;
  selectedClass: ClassItem | undefined;
  selectClass: (classId: string) => void;
  notifications: AppNotification[];
  unreadNotifCount: number;
  markNotificationsRead: () => void;
  browserNotifPermission: BrowserNotifPermission;
  requestBrowserNotifications: () => Promise<void>;
  activeSession: ActiveTestSession | null;
  aiStatus: AiStatus;
  syncStatus: FirestoreSyncStatus;
  toasts: ToastItem[];
  lastResult: TestAttempt | null;
  setLastResult: (attempt: TestAttempt | null) => void;
  pushToast: (
    type: ToastItem['type'],
    message: string,
    options?: { subtitle?: string; actionTarget?: ToastActionTarget; durationMs?: number }
  ) => void;
  dismissToast: (id: string) => void;
  refreshAiStatus: () => Promise<void>;
  refreshQuestionBank: () => Promise<void>;

  updateProfile: (patch: Partial<StudentProfile>) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  toggleTheme: () => void;

  startSession: (session: ActiveTestSession) => void;
  updateSession: (updater: (prev: ActiveTestSession) => ActiveTestSession) => void;
  discardSession: () => void;
  completeSession: (overrideSession?: ActiveTestSession) => TestAttempt | null;

  deleteAttempt: (id: string) => void;
  clearHistory: () => void;
  removeMistake: (questionId: string) => void;
  clearAllMistakes: () => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [localData, setLocalData] = useState<StudentLocalData>(loadInitialLocalData);
  const [activeSession, setActiveSession] = useState<ActiveTestSession | null>(loadInitialSession);
  const [lastResult, setLastResult] = useState<TestAttempt | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [savedClassId, setSavedClassId] = useState<string>(loadInitialSelectedClassId);
  const [notifSeenState, setNotifSeenState] = useState<NotificationSeenState>(loadInitialNotifState);
  const [browserNotifPermission, setBrowserNotifPermission] = useState<BrowserNotifPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  // Firestore is the SINGLE source of truth for classes, banners, videos, subjects, chapters, questions, testSets
  const [remoteClasses, setRemoteClasses] = useState<ClassItem[]>([]);
  const [remoteBanners, setRemoteBanners] = useState<BannerItem[]>([]);
  const [remoteVideos, setRemoteVideos] = useState<VideoItem[]>([]);
  const [remoteSubjects, setRemoteSubjects] = useState<Subject[]>([]);
  const [remoteChapters, setRemoteChapters] = useState<RemoteChapter[]>([]);
  const [remoteRawQuestions, setRemoteRawQuestions] = useState<Array<{ id: string; data: Record<string, unknown> }>>([]);
  const [remoteRawTestSets, setRemoteRawTestSets] = useState<Array<{ id: string; data: Record<string, unknown> }>>([]);

  const [syncStatus, setSyncStatus] = useState<FirestoreSyncStatus>({
    state: 'connecting',
    remoteQuestionCount: 0,
    remoteSubjectCount: 0,
    remoteTestSetCount: 0,
    remoteClassCount: 0,
    remoteBannerCount: 0,
    remoteVideoCount: 0,
    lastSyncedAt: null,
  });

  const [aiStatus, setAiStatus] = useState<AiStatus>({
    checked: false,
    configured: false,
    ttsConfigured: false,
    ttsVoice: 'Charon',
    model: 'gemini-helium',
    message: 'Checking AI availability...',
  });

  const liveDiscoveredAtRef = useRef<Record<string, number>>({});
  const latestClassesRef = useRef<ClassItem[]>([]);
  const latestSubjectsRef = useRef<Subject[]>([]);
  const knownSnapIdsRef = useRef<{
    classes: Set<string>;
    banners: Set<string>;
    videos: Set<string>;
    questions: Set<string>;
    testSets: Set<string>;
  }>({
    classes: new Set(),
    banners: new Set(),
    videos: new Set(),
    questions: new Set(),
    testSets: new Set(),
  });
  const snapInitializedRef = useRef<{
    classes: boolean;
    banners: boolean;
    videos: boolean;
    questions: boolean;
    testSets: boolean;
  }>({
    classes: false,
    banners: false,
    videos: false,
    questions: false,
    testSets: false,
  });

  // Persist student local history/settings/profile ONLY
  useEffect(() => {
    try {
      localStorage.setItem(STUDENT_STORE_KEY, JSON.stringify(localData));
    } catch {
      // ignore storage quota errors
    }
  }, [localData]);

  // Persist active session
  useEffect(() => {
    try {
      if (activeSession) {
        localStorage.setItem(SESSION_KEY, JSON.stringify(activeSession));
      } else {
        localStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // ignore
    }
  }, [activeSession]);

  // Persist notification seen state
  useEffect(() => {
    try {
      localStorage.setItem(NOTIF_STATE_KEY, JSON.stringify(notifSeenState));
    } catch {
      // ignore
    }
  }, [notifSeenState]);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (localData.settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [localData.settings.theme]);

  // Cross-tab sync for student local data
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STUDENT_STORE_KEY && e.newValue) {
        try {
          setLocalData(JSON.parse(e.newValue) as StudentLocalData);
        } catch {
          // ignore
        }
      }
      if (e.key === SELECTED_CLASS_KEY && typeof e.newValue === 'string') {
        setSavedClassId(e.newValue);
      }
      if (e.key === NOTIF_STATE_KEY && e.newValue) {
        try {
          setNotifSeenState(JSON.parse(e.newValue) as NotificationSeenState);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (
      type: ToastItem['type'],
      message: string,
      options?: { subtitle?: string; actionTarget?: ToastActionTarget; durationMs?: number }
    ) => {
      const id = uid('toast');
      setToasts((prev) => [
        ...prev.slice(-3),
        {
          id,
          type,
          message,
          subtitle: options?.subtitle,
          actionTarget: options?.actionTarget,
        },
      ]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, options?.durationMs ?? (options?.actionTarget ? 8500 : 3600));
    },
    []
  );

  const refreshAiStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/status');
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        throw new Error('STATIC_OR_NO_BACKEND');
      }
      const data = await res.json();
      setAiStatus({
        checked: true,
        configured: Boolean(data.configured),
        ttsConfigured: Boolean(data.ttsConfigured ?? data.configured),
        ttsVoice: data.ttsVoice || 'Charon',
        model: data.model || 'gemini-helium',
        message: data.message || '',
      });
    } catch {
      setAiStatus({
        checked: true,
        configured: false,
        ttsConfigured: false,
        ttsVoice: 'Browser Hindi (fallback)',
        model: 'gemini-helium',
        message:
          'AI Question Generator and Gemini Charon TTS require the backend server (unavailable on static hosting). Tests, PDF download, Video Generator (caption mode), OCR upload, and live question bank sync work normally.',
      });
    }
  }, []);

  useEffect(() => {
    refreshAiStatus();
  }, [refreshAiStatus]);

  const refreshQuestionBank = useCallback(async () => {
    try {
      const [clsSnap, banSnap, vidSnap, subSnap, chapSnap, qSnap, tsSnap] = await Promise.all([
        getDocs(collection(db, 'classes')),
        getDocs(collection(db, 'banners')),
        getDocs(collection(db, 'videos')),
        getDocs(collection(db, 'subjects')),
        getDocs(collection(db, 'chapters')),
        getDocs(collection(db, 'questions')),
        getDocs(collection(db, 'testSets')),
      ]);

      setRemoteClasses(
        clsSnap.docs
          .map((d, i) => parseRemoteClass(d.id, d.data() as Record<string, unknown>, i))
          .filter((c): c is ClassItem => c !== null)
      );
      setRemoteBanners(
        banSnap.docs
          .map((d, i) => parseRemoteBanner(d.id, d.data() as Record<string, unknown>, i))
          .filter((b): b is BannerItem => b !== null)
      );
      setRemoteVideos(
        vidSnap.docs
          .map((d, i) => parseRemoteVideo(d.id, d.data() as Record<string, unknown>, i))
          .filter((v): v is VideoItem => v !== null)
      );
      setRemoteSubjects(
        subSnap.docs
          .map((d) => parseRemoteSubject(d.id, d.data() as Record<string, unknown>))
          .filter((s): s is Subject => s !== null)
      );
      setRemoteChapters(
        chapSnap.docs
          .map((d) => parseRemoteChapter(d.id, d.data() as Record<string, unknown>))
          .filter((c): c is RemoteChapter => c !== null)
      );
      setRemoteRawQuestions(
        qSnap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
      );
      setRemoteRawTestSets(
        tsSnap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
      );

      setSyncStatus({
        state: 'live',
        remoteQuestionCount: qSnap.size,
        remoteSubjectCount: subSnap.size,
        remoteTestSetCount: tsSnap.size,
        remoteClassCount: clsSnap.size,
        remoteBannerCount: banSnap.size,
        remoteVideoCount: vidSnap.size,
        lastSyncedAt: Date.now(),
      });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.LIST, 'questions');
      setSyncStatus((prev) => ({
        ...prev,
        state: 'offline',
        errorMessage: info.error,
      }));
    }
  }, []);

  // Real-time public READ-ONLY Firestore onSnapshot listeners (no login, no limit cutoff, no localStorage merge)
  useEffect(() => {
    let active = true;
    snapInitializedRef.current = {
      classes: false,
      banners: false,
      videos: false,
      questions: false,
      testSets: false,
    };
    knownSnapIdsRef.current = {
      classes: new Set(),
      banners: new Set(),
      videos: new Set(),
      questions: new Set(),
      testSets: new Set(),
    };

    testFirestoreConnection().then((ok) => {
      if (!active) return;
      if (!ok) {
        refreshQuestionBank().catch(() => undefined);
      }
    });

    const markLive = () => {
      if (!active) return;
      setSyncStatus((prev) => ({
        ...prev,
        state: 'live',
        lastSyncedAt: Date.now(),
        errorMessage: undefined,
      }));
    };

    const resolveClassInfo = (rawClassName?: string, rawClassId?: string, rawSubIdOrName?: string) => {
      const classes = latestClassesRef.current;
      let resolvedClass = classes.find((c) =>
        doesItemMatchClass({ classId: rawClassId, className: rawClassName }, c)
      );
      if (!resolvedClass && rawSubIdOrName) {
        const sub = latestSubjectsRef.current.find(
          (s) =>
            s.id.toLowerCase() === rawSubIdOrName.toLowerCase() ||
            s.name.toLowerCase() === rawSubIdOrName.toLowerCase()
        );
        if (sub) {
          resolvedClass = classes.find((c) => doesItemMatchClass(sub, c));
        }
      }
      return {
        classId: resolvedClass?.id || rawClassId,
        className: resolvedClass?.name || rawClassName || '',
      };
    };

    const notifyLiveAddition = (params: {
      what: string;
      className?: string;
      classId?: string;
      targetTab: ClassTab;
      kind: AppNotification['kind'];
      subtitle?: string;
    }) => {
      const classLabel = params.className?.trim() || 'All Classes';
      const message = `New update: ${params.what} - ${classLabel}`;
      pushToast('info', message, {
        subtitle: params.subtitle,
        durationMs: 8500,
        actionTarget: {
          classId: params.classId,
          className: params.className,
          targetTab: params.targetTab,
          kind: params.kind,
        },
      });

      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification('SMART TEST AI', {
            body: params.subtitle ? `${message} (${params.subtitle})` : message,
          });
        } catch {
          // ignore
        }
      }
    };

    const unsubClasses = onSnapshot(
      collection(db, 'classes'),
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .map((d, i) => ({ docId: d.id, item: parseRemoteClass(d.id, d.data() as Record<string, unknown>, i) }))
          .filter((x): x is { docId: string; item: ClassItem } => x.item !== null);

        if (!snapInitializedRef.current.classes) {
          if (!(snap.metadata.fromCache && snap.docs.length === 0)) {
            snapInitializedRef.current.classes = true;
            knownSnapIdsRef.current.classes = new Set(parsed.map((x) => x.docId));
          }
        } else {
          const prev = knownSnapIdsRef.current.classes;
          const added = parsed.filter((x) => !prev.has(x.docId));
          knownSnapIdsRef.current.classes = new Set(parsed.map((x) => x.docId));
          const now = Date.now();
          added.forEach(({ docId, item }) => {
            liveDiscoveredAtRef.current[`class:${docId}`] = now;
            liveDiscoveredAtRef.current[`class:${item.id}`] = now;
          });
          const firstAdded = added.find((x) => x.item.visible !== false)?.item;
          if (firstAdded) {
            notifyLiveAddition({
              what: 'Class',
              className: firstAdded.name,
              classId: firstAdded.id,
              targetTab: 'questions',
              kind: 'class',
              subtitle: added.length > 1 ? `${added.length} classes added` : undefined,
            });
          }
        }

        const items = parsed.map((x) => x.item);
        setRemoteClasses(items);
        setSyncStatus((prev) => ({ ...prev, remoteClassCount: items.length }));
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'classes');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubBanners = onSnapshot(
      collection(db, 'banners'),
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .map((d, i) => ({ docId: d.id, item: parseRemoteBanner(d.id, d.data() as Record<string, unknown>, i) }))
          .filter((x): x is { docId: string; item: BannerItem } => x.item !== null);

        if (!snapInitializedRef.current.banners) {
          if (!(snap.metadata.fromCache && snap.docs.length === 0)) {
            snapInitializedRef.current.banners = true;
            knownSnapIdsRef.current.banners = new Set(parsed.map((x) => x.docId));
          }
        } else {
          const prev = knownSnapIdsRef.current.banners;
          const added = parsed.filter((x) => !prev.has(x.docId));
          knownSnapIdsRef.current.banners = new Set(parsed.map((x) => x.docId));
          const now = Date.now();
          added.forEach(({ docId, item }) => {
            liveDiscoveredAtRef.current[`banner:${docId}`] = now;
            liveDiscoveredAtRef.current[`banner:${item.id}`] = now;
          });
          const firstAdded = added.find((x) => x.item.visible !== false)?.item;
          if (firstAdded) {
            const cls = resolveClassInfo(firstAdded.className, firstAdded.classId);
            notifyLiveAddition({
              what: 'Banner',
              className: cls.className,
              classId: cls.classId,
              targetTab: 'questions',
              kind: 'banner',
              subtitle: firstAdded.title,
            });
          }
        }

        const items = parsed.map((x) => x.item);
        setRemoteBanners(items);
        setSyncStatus((prev) => ({ ...prev, remoteBannerCount: items.length }));
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'banners');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubVideos = onSnapshot(
      collection(db, 'videos'),
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .map((d, i) => ({ docId: d.id, item: parseRemoteVideo(d.id, d.data() as Record<string, unknown>, i) }))
          .filter((x): x is { docId: string; item: VideoItem } => x.item !== null);

        if (!snapInitializedRef.current.videos) {
          if (!(snap.metadata.fromCache && snap.docs.length === 0)) {
            snapInitializedRef.current.videos = true;
            knownSnapIdsRef.current.videos = new Set(parsed.map((x) => x.docId));
          }
        } else {
          const prev = knownSnapIdsRef.current.videos;
          const added = parsed.filter((x) => !prev.has(x.docId));
          knownSnapIdsRef.current.videos = new Set(parsed.map((x) => x.docId));
          const now = Date.now();
          added.forEach(({ docId, item }) => {
            liveDiscoveredAtRef.current[`video:${docId}`] = now;
            liveDiscoveredAtRef.current[`video:${item.id}`] = now;
          });
          const firstAdded = added.find((x) => x.item.visible !== false)?.item;
          if (firstAdded) {
            const cls = resolveClassInfo(firstAdded.className, firstAdded.classId, firstAdded.subjectId || firstAdded.subject);
            notifyLiveAddition({
              what: added.length > 1 ? `${added.length} Videos` : 'Video',
              className: cls.className,
              classId: cls.classId,
              targetTab: 'videos',
              kind: 'video',
              subtitle: firstAdded.title,
            });
          }
        }

        const items = parsed.map((x) => x.item);
        setRemoteVideos(items);
        setSyncStatus((prev) => ({ ...prev, remoteVideoCount: items.length }));
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'videos');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubSubjects = onSnapshot(
      collection(db, 'subjects'),
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .map((d) => parseRemoteSubject(d.id, d.data() as Record<string, unknown>))
          .filter((s): s is Subject => s !== null);
        setRemoteSubjects(parsed);
        setSyncStatus((prev) => ({ ...prev, remoteSubjectCount: parsed.length }));
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'subjects');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubChapters = onSnapshot(
      collection(db, 'chapters'),
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .map((d) => parseRemoteChapter(d.id, d.data() as Record<string, unknown>))
          .filter((c): c is RemoteChapter => c !== null);
        setRemoteChapters(parsed);
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'chapters');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubQuestions = onSnapshot(
      collection(db, 'questions'),
      (snap) => {
        if (!active) return;
        const raw = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));

        if (!snapInitializedRef.current.questions) {
          if (!(snap.metadata.fromCache && snap.docs.length === 0)) {
            snapInitializedRef.current.questions = true;
            knownSnapIdsRef.current.questions = new Set(raw.map((r) => r.id));
          }
        } else {
          const prev = knownSnapIdsRef.current.questions;
          const addedRaw = raw.filter((r) => !prev.has(r.id));
          knownSnapIdsRef.current.questions = new Set(raw.map((r) => r.id));
          if (addedRaw.length > 0) {
            const now = Date.now();
            addedRaw.forEach((r) => {
              liveDiscoveredAtRef.current[`question:${r.id}`] = now;
              if (typeof r.data.id === 'string' && r.data.id.trim()) {
                liveDiscoveredAtRef.current[`question:${r.data.id.trim()}`] = now;
              }
            });
            const sample = addedRaw[0].data;
            const rawClsName =
              typeof sample.className === 'string'
                ? sample.className.trim()
                : typeof sample.class === 'string'
                  ? sample.class.trim()
                  : undefined;
            const rawClsId = typeof sample.classId === 'string' ? sample.classId.trim() : undefined;
            const rawSub =
              typeof sample.subjectId === 'string'
                ? sample.subjectId.trim()
                : typeof sample.subject === 'string'
                  ? sample.subject.trim()
                  : undefined;
            const qText =
              typeof sample.text === 'string'
                ? sample.text.trim()
                : typeof sample.question === 'string'
                  ? sample.question.trim()
                  : '';
            const cls = resolveClassInfo(rawClsName, rawClsId, rawSub);
            notifyLiveAddition({
              what: addedRaw.length > 1 ? `${addedRaw.length} Questions` : 'Question',
              className: cls.className,
              classId: cls.classId,
              targetTab: 'questions',
              kind: 'question',
              subtitle: qText || undefined,
            });
          }
        }

        setRemoteRawQuestions(raw);
        setSyncStatus((prev) => ({ ...prev, remoteQuestionCount: raw.length }));
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'questions');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubTestSets = onSnapshot(
      collection(db, 'testSets'),
      (snap) => {
        if (!active) return;
        const raw = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));

        if (!snapInitializedRef.current.testSets) {
          if (!(snap.metadata.fromCache && snap.docs.length === 0)) {
            snapInitializedRef.current.testSets = true;
            knownSnapIdsRef.current.testSets = new Set(raw.map((r) => r.id));
          }
        } else {
          const prev = knownSnapIdsRef.current.testSets;
          const addedRaw = raw.filter((r) => !prev.has(r.id));
          knownSnapIdsRef.current.testSets = new Set(raw.map((r) => r.id));
          if (addedRaw.length > 0) {
            const now = Date.now();
            addedRaw.forEach((r) => {
              liveDiscoveredAtRef.current[`testSet:${r.id}`] = now;
              if (typeof r.data.id === 'string' && r.data.id.trim()) {
                liveDiscoveredAtRef.current[`testSet:${r.data.id.trim()}`] = now;
              }
            });
            const sample = addedRaw[0].data;
            const rawClsName =
              typeof sample.className === 'string'
                ? sample.className.trim()
                : typeof sample.class === 'string'
                  ? sample.class.trim()
                  : undefined;
            const rawClsId = typeof sample.classId === 'string' ? sample.classId.trim() : undefined;
            const rawSub =
              typeof sample.subjectId === 'string'
                ? sample.subjectId.trim()
                : typeof sample.subject === 'string'
                  ? sample.subject.trim()
                  : undefined;
            const title =
              typeof sample.name === 'string'
                ? sample.name.trim()
                : typeof sample.title === 'string'
                  ? sample.title.trim()
                  : '';
            const cls = resolveClassInfo(rawClsName, rawClsId, rawSub);
            notifyLiveAddition({
              what: addedRaw.length > 1 ? `${addedRaw.length} Tests` : 'Test',
              className: cls.className,
              classId: cls.classId,
              targetTab: 'test',
              kind: 'testSet',
              subtitle: title || undefined,
            });
          }
        }

        setRemoteRawTestSets(raw);
        setSyncStatus((prev) => ({ ...prev, remoteTestSetCount: raw.length }));
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'testSets');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    return () => {
      active = false;
      unsubClasses();
      unsubBanners();
      unsubVideos();
      unsubSubjects();
      unsubChapters();
      unsubQuestions();
      unsubTestSets();
    };
  }, [refreshQuestionBank, pushToast]);

  // Firestore-ONLY derived data (adds/edits/deletes update immediately via onSnapshot).
  // Items without createdAt still show cleanly (createdAt defaults to 0, placed after dated items).
  const mergedData = useMemo(() => {
    const classMap = new Map<string, ClassItem>();
    remoteClasses.forEach((cls) => {
      const key = normalizeClassKey(cls.name);
      if (!key) return;
      const existing = classMap.get(key);
      if (!existing || (cls.createdAt ?? 0) >= (existing.createdAt ?? 0)) {
        classMap.set(key, cls);
      }
    });
    const visibleClasses = Array.from(classMap.values())
      .filter((c) => c.visible !== false)
      .sort((a, b) => {
        const tDiff = (b.createdAt ?? 0) - (a.createdAt ?? 0);
        if (tDiff !== 0) return tDiff;
        return a.order - b.order;
      });

    const visibleBanners = [...remoteBanners]
      .filter((b) => b.visible !== false)
      .sort((a, b) => {
        const tDiff = (b.createdAt ?? 0) - (a.createdAt ?? 0);
        if (tDiff !== 0) return tDiff;
        return a.order - b.order;
      });

    const visibleVideos = [...remoteVideos]
      .filter((v) => v.visible !== false)
      .sort((a, b) => {
        const tDiff = (b.createdAt ?? 0) - (a.createdAt ?? 0);
        if (tDiff !== 0) return tDiff;
        return a.order - b.order;
      });

    const subjectMap = new Map<string, Subject>();
    const nameToId = new Map<string, string>();
    const subjectClassMap = new Map<string, { className?: string; classId?: string }>();
    const chapterTimestamps: Record<string, number> = {};

    const recordChapterTime = (subId: string, chName: string, ts: number) => {
      if (!chName) return;
      const key = `${subId}::${chName.toLowerCase()}`;
      if (!chapterTimestamps[key] || ts > chapterTimestamps[key]) {
        chapterTimestamps[key] = ts;
      }
    };

    const upsertSubject = (sub: Subject) => {
      const normName = sub.name.trim().toLowerCase();
      const classKey = normalizeClassKey(sub.className || sub.classId);
      const scopedLookupKey = classKey ? `${normName}::${classKey}` : '';

      let existingId: string | undefined;
      if (subjectMap.has(sub.id)) {
        existingId = sub.id;
      } else if (scopedLookupKey && nameToId.has(scopedLookupKey)) {
        existingId = nameToId.get(scopedLookupKey);
      } else if (!classKey && nameToId.has(normName)) {
        existingId = nameToId.get(normName);
      }

      if (existingId && subjectMap.has(existingId)) {
        const prev = subjectMap.get(existingId)!;
        const mergedChapters = [...prev.chapters];
        const lowerSet = new Set(mergedChapters.map((c) => c.toLowerCase()));
        sub.chapters.forEach((c) => {
          if (!lowerSet.has(c.toLowerCase())) {
            lowerSet.add(c.toLowerCase());
            mergedChapters.push(c);
          }
        });
        const maxCreated = Math.max(prev.createdAt ?? 0, sub.createdAt ?? 0);
        const resolvedClassName = sub.className || prev.className;
        const resolvedClassId = sub.classId || prev.classId;
        subjectMap.set(existingId, {
          ...prev,
          description: sub.description || prev.description,
          color: sub.color || prev.color,
          className: resolvedClassName,
          classId: resolvedClassId,
          createdAt: maxCreated,
          chapters: mergedChapters,
        });
        if (resolvedClassName || resolvedClassId) {
          subjectClassMap.set(existingId, { className: resolvedClassName, classId: resolvedClassId });
        }
        nameToId.set(normName, existingId);
        if (scopedLookupKey) nameToId.set(scopedLookupKey, existingId);
        if (sub.id !== existingId) nameToId.set(sub.id.toLowerCase(), existingId);
      } else {
        subjectMap.set(sub.id, { ...sub, chapters: [...sub.chapters] });
        if (sub.className || sub.classId) {
          subjectClassMap.set(sub.id, { className: sub.className, classId: sub.classId });
        }
        nameToId.set(normName, sub.id);
        if (scopedLookupKey) nameToId.set(scopedLookupKey, sub.id);
        nameToId.set(sub.id.toLowerCase(), sub.id);
      }
    };

    remoteSubjects.forEach((s) => upsertSubject(s));

    const sortedChapters = [...remoteChapters].sort((a, b) => b.createdAt - a.createdAt);
    sortedChapters.forEach((ch) => {
      const chClassKey = normalizeClassKey(ch.className || ch.classId);
      let targetId: string | undefined;
      if (ch.subjectId && nameToId.has(ch.subjectId.toLowerCase())) {
        targetId = nameToId.get(ch.subjectId.toLowerCase());
      } else if (ch.subject && chClassKey && nameToId.has(`${ch.subject.toLowerCase()}::${chClassKey}`)) {
        targetId = nameToId.get(`${ch.subject.toLowerCase()}::${chClassKey}`);
      } else if (ch.subject && nameToId.has(ch.subject.toLowerCase())) {
        targetId = nameToId.get(ch.subject.toLowerCase());
      } else if (ch.subject) {
        const createdId = slugifySubject(ch.subject);
        upsertSubject({
          id: createdId,
          name: ch.subject,
          chapters: [ch.name],
          className: ch.className,
          classId: ch.classId,
          createdAt: ch.createdAt,
          color: 'indigo',
        });
        recordChapterTime(createdId, ch.name, ch.createdAt);
        return;
      }
      if (targetId && subjectMap.has(targetId)) {
        const sub = subjectMap.get(targetId)!;
        if (!sub.chapters.some((c) => c.toLowerCase() === ch.name.toLowerCase())) {
          sub.chapters.push(ch.name);
        }
        if ((ch.createdAt ?? 0) > (sub.createdAt ?? 0)) {
          sub.createdAt = ch.createdAt;
        }
        recordChapterTime(targetId, ch.name, ch.createdAt);
      }
    });

    const remoteQuestions = remoteRawQuestions
      .map((item) => parseRemoteQuestion(item.id, item.data, nameToId, subjectClassMap))
      .filter((q): q is Question => q !== null)
      .sort((a, b) => b.createdAt - a.createdAt);

    remoteQuestions.forEach((q) => {
      if (!subjectMap.has(q.subjectId)) {
        upsertSubject({
          id: q.subjectId,
          name: q.subject || q.subjectId.replace(/-/g, ' '),
          chapters: q.chapter ? [q.chapter] : ['General'],
          className: q.className,
          classId: q.classId,
          createdAt: q.createdAt,
          color: 'cyan',
        });
      } else {
        const sub = subjectMap.get(q.subjectId)!;
        if (q.chapter && !sub.chapters.some((c) => c.toLowerCase() === q.chapter.toLowerCase())) {
          sub.chapters.push(q.chapter);
        }
        if (q.createdAt > (sub.createdAt ?? 0)) {
          sub.createdAt = q.createdAt;
        }
      }
      recordChapterTime(q.subjectId, q.chapter || 'General', q.createdAt);
    });

    const qByKey = new Map<string, Question>();
    remoteQuestions.forEach((q) => {
      const key = normalizeQuestionKey(q.text);
      if (!key) return;
      if (!qByKey.has(key)) {
        qByKey.set(key, q);
      }
    });

    const sortedQuestions = Array.from(qByKey.values()).sort((a, b) => b.createdAt - a.createdAt);

    const sortedSubjects = Array.from(subjectMap.values())
      .map((sub) => ({
        ...sub,
        chapters: [...sub.chapters].sort((ca, cb) => {
          const ta = chapterTimestamps[`${sub.id}::${ca.toLowerCase()}`] ?? 0;
          const tb = chapterTimestamps[`${sub.id}::${cb.toLowerCase()}`] ?? 0;
          return tb - ta;
        }),
      }))
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

    const testSetMap = new Map<string, CustomTestSet>();
    remoteRawTestSets.forEach((item) => {
      const parsed = parseRemoteTestSet(item.id, item.data, nameToId);
      if (!parsed) return;
      if (!testSetMap.has(parsed.id)) {
        testSetMap.set(parsed.id, parsed);
      }
    });
    const sortedTestSets = Array.from(testSetMap.values()).sort(
      (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)
    );

    return {
      classes: visibleClasses,
      banners: visibleBanners,
      videos: visibleVideos,
      subjects: sortedSubjects,
      chapters: sortedChapters,
      questions: sortedQuestions,
      customTestSets: sortedTestSets,
      chapterTimestamps,
    };
  }, [
    remoteClasses,
    remoteBanners,
    remoteVideos,
    remoteSubjects,
    remoteChapters,
    remoteRawQuestions,
    remoteRawTestSets,
  ]);

  // First visit / invalid selection auto-selects Class 12 Arts (or only / most-question Firestore class)
  const selectedClassId = useMemo(() => {
    if (mergedData.classes.length === 0) return '';
    if (savedClassId) {
      const match = mergedData.classes.find(
        (c) => c.id === savedClassId || normalizeClassKey(c.name) === normalizeClassKey(savedClassId)
      );
      if (match) return match.id;
    }
    return pickDefaultClassId(mergedData.classes, mergedData.questions);
  }, [mergedData.classes, mergedData.questions, savedClassId]);

  const selectedClass = useMemo(
    () => mergedData.classes.find((c) => c.id === selectedClassId),
    [mergedData.classes, selectedClassId]
  );

  useEffect(() => {
    if (selectedClassId && !savedClassId) {
      try {
        localStorage.setItem(SELECTED_CLASS_KEY, selectedClassId);
      } catch {
        // ignore
      }
    }
  }, [selectedClassId, savedClassId]);

  const selectClass = useCallback((classId: string) => {
    setSavedClassId(classId);
    try {
      localStorage.setItem(SELECTED_CLASS_KEY, classId);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    latestClassesRef.current = mergedData.classes;
    latestSubjectsRef.current = mergedData.subjects;
  }, [mergedData.classes, mergedData.subjects]);

  // Derive live notifications from Firestore items (newest first; also handles newly added docs lacking createdAt)
  const notifications = useMemo<AppNotification[]>(() => {
    const items: AppNotification[] = [];
    const seenSet = new Set(notifSeenState.seenIds);

    const resolveTargetClass = (obj: { classId?: string; className?: string }) => {
      const matched = mergedData.classes.find((c) => doesItemMatchClass(obj, c));
      return {
        classId: matched?.id,
        className: matched?.name || obj.className,
      };
    };

    const getEffectiveTime = (id: string, rawTs: number) => {
      const liveTs = liveDiscoveredAtRef.current[id] ?? 0;
      return Math.max(rawTs, liveTs);
    };

    mergedData.classes.slice(0, 20).forEach((c) => {
      const id = `class:${c.id}`;
      const ts = getEffectiveTime(id, c.createdAt || 0);
      if (!ts) return;
      const isUnread = !seenSet.has(id) && ts > notifSeenState.lastSeenAt;
      items.push({
        id,
        kind: 'class',
        title: `New Class: ${c.name}`,
        classId: c.id,
        className: c.name,
        targetTab: 'questions',
        createdAt: ts,
        isUnread,
      });
    });

    mergedData.questions.slice(0, 80).forEach((q) => {
      const id = `question:${q.id}`;
      const ts = getEffectiveTime(id, q.createdAt);
      if (!ts) return;
      const target = resolveTargetClass(q);
      const isUnread = !seenSet.has(id) && ts > notifSeenState.lastSeenAt;
      items.push({
        id,
        kind: 'question',
        title: `Question (${q.chapter}): ${q.text}`,
        classId: target.classId,
        className: target.className,
        targetTab: 'questions',
        createdAt: ts,
        isUnread,
      });
    });

    mergedData.videos.slice(0, 40).forEach((v) => {
      const id = `video:${v.id}`;
      const ts = getEffectiveTime(id, v.createdAt || 0);
      if (!ts) return;
      const target = resolveTargetClass(v);
      const isUnread = !seenSet.has(id) && ts > notifSeenState.lastSeenAt;
      items.push({
        id,
        kind: 'video',
        title: `Video: ${v.title}`,
        classId: target.classId,
        className: target.className,
        targetTab: 'videos',
        createdAt: ts,
        isUnread,
      });
    });

    mergedData.banners.slice(0, 20).forEach((b) => {
      const id = `banner:${b.id}`;
      const ts = getEffectiveTime(id, b.createdAt || 0);
      if (!ts) return;
      const target = resolveTargetClass(b);
      const isUnread = !seenSet.has(id) && ts > notifSeenState.lastSeenAt;
      items.push({
        id,
        kind: 'banner',
        title: `Update: ${b.title}`,
        classId: target.classId,
        className: target.className,
        targetTab: 'questions',
        createdAt: ts,
        isUnread,
      });
    });

    mergedData.customTestSets.slice(0, 40).forEach((tsItem) => {
      const id = `testSet:${tsItem.id}`;
      const ts = getEffectiveTime(id, tsItem.createdAt || 0);
      if (!ts) return;
      const target = resolveTargetClass(tsItem);
      const isUnread = !seenSet.has(id) && ts > notifSeenState.lastSeenAt;
      items.push({
        id,
        kind: 'testSet',
        title: `Test Set: ${tsItem.name}`,
        classId: target.classId,
        className: target.className,
        targetTab: 'test',
        createdAt: ts,
        isUnread,
      });
    });

    items.sort((a, b) => b.createdAt - a.createdAt);
    return items.slice(0, 50);
  }, [
    mergedData.classes,
    mergedData.questions,
    mergedData.videos,
    mergedData.banners,
    mergedData.customTestSets,
    notifSeenState,
  ]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => n.isUnread).length,
    [notifications]
  );

  const markNotificationsRead = useCallback(() => {
    const newestTs = notifications.reduce((max, n) => Math.max(max, n.createdAt), Date.now());
    const ids = notifications.map((n) => n.id);
    setNotifSeenState((prev) => ({
      lastSeenAt: Math.max(prev.lastSeenAt, newestTs),
      seenIds: Array.from(new Set([...ids, ...prev.seenIds])).slice(0, 400),
    }));
  }, [notifications]);

  const requestBrowserNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setBrowserNotifPermission('unsupported');
      pushToast('info', 'Browser notifications are unavailable here. The in-app bell badge stays active.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setBrowserNotifPermission(perm);
      if (perm === 'granted') {
        pushToast('success', 'Browser notifications enabled.');
      } else {
        pushToast('info', 'Permission not granted. In-app bell alerts still work.');
      }
    } catch {
      pushToast('info', 'Could not request permission. In-app bell alerts still work.');
    }
  }, [pushToast]);

  const store = useMemo<StoreView>(
    () => ({
      classes: mergedData.classes,
      banners: mergedData.banners,
      videos: mergedData.videos,
      subjects: mergedData.subjects,
      questions: mergedData.questions,
      customTestSets: mergedData.customTestSets,
      attempts: localData.attempts,
      mistakes: localData.mistakes,
      profile: localData.profile,
      settings: localData.settings,
    }),
    [mergedData, localData]
  );

  const updateProfile = useCallback((patch: Partial<StudentProfile>) => {
    setLocalData((prev) => ({ ...prev, profile: { ...prev.profile, ...patch } }));
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setLocalData((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }));
  }, []);

  const toggleTheme = useCallback(() => {
    setLocalData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        theme: prev.settings.theme === 'dark' ? 'light' : 'dark',
      },
    }));
  }, []);

  const startSession = useCallback((session: ActiveTestSession) => {
    setActiveSession(session);
    setLastResult(null);
  }, []);

  const updateSession = useCallback((updater: (prev: ActiveTestSession) => ActiveTestSession) => {
    setActiveSession((prev) => (prev ? updater(prev) : prev));
  }, []);

  const discardSession = useCallback(() => {
    setActiveSession(null);
  }, []);

  const completeSession = useCallback(
    (overrideSession?: ActiveTestSession): TestAttempt | null => {
      const target = overrideSession ?? activeSession;
      if (!target) return null;
      const attempt = scoreSession(target, localData.profile.name);

      setLocalData((prev) => {
        const mistakeMap = new Map<string, MistakeRecord>(
          prev.mistakes.map((m) => [m.questionId, m])
        );

        attempt.items.forEach((item) => {
          if (item.needsVerify || item.correctIndex < 0) return;
          if (!item.isUnanswered && !item.isCorrect && item.selectedIndex !== null) {
            const existing = mistakeMap.get(item.questionId);
            mistakeMap.set(item.questionId, {
              questionId: item.questionId,
              subjectId: item.subjectId,
              chapter: item.chapter,
              text: item.text,
              options: item.options,
              selectedIndex: item.selectedIndex,
              correctIndex: item.correctIndex,
              explanation: item.explanation,
              difficulty: item.difficulty,
              language: item.language,
              wrongCount: (existing?.wrongCount ?? 0) + 1,
              lastWrongAt: attempt.completedAt,
            });
          } else if (item.isCorrect && target.subjectId === 'mistakes') {
            mistakeMap.delete(item.questionId);
          }
        });

        return {
          ...prev,
          attempts: [attempt, ...prev.attempts],
          mistakes: Array.from(mistakeMap.values()).sort((a, b) => b.lastWrongAt - a.lastWrongAt),
        };
      });

      setActiveSession(null);
      setLastResult(attempt);
      return attempt;
    },
    [activeSession, localData.profile.name]
  );

  const deleteAttempt = useCallback((id: string) => {
    setLocalData((prev) => ({
      ...prev,
      attempts: prev.attempts.filter((a) => a.id !== id),
    }));
  }, []);

  const clearHistory = useCallback(() => {
    setLocalData((prev) => ({ ...prev, attempts: [] }));
  }, []);

  const removeMistake = useCallback((questionId: string) => {
    setLocalData((prev) => ({
      ...prev,
      mistakes: prev.mistakes.filter((m) => m.questionId !== questionId),
    }));
  }, []);

  const clearAllMistakes = useCallback(() => {
    setLocalData((prev) => ({ ...prev, mistakes: [] }));
  }, []);

  const value = useMemo<StoreContextValue>(
    () => ({
      store,
      remoteChapters: mergedData.chapters,
      chapterTimestamps: mergedData.chapterTimestamps,
      selectedClassId,
      selectedClass,
      selectClass,
      notifications,
      unreadNotifCount,
      markNotificationsRead,
      browserNotifPermission,
      requestBrowserNotifications,
      activeSession,
      aiStatus,
      syncStatus,
      toasts,
      lastResult,
      setLastResult,
      pushToast,
      dismissToast,
      refreshAiStatus,
      refreshQuestionBank,
      updateProfile,
      updateSettings,
      toggleTheme,
      startSession,
      updateSession,
      discardSession,
      completeSession,
      deleteAttempt,
      clearHistory,
      removeMistake,
      clearAllMistakes,
    }),
    [
      store,
      mergedData.chapters,
      mergedData.chapterTimestamps,
      selectedClassId,
      selectedClass,
      selectClass,
      notifications,
      unreadNotifCount,
      markNotificationsRead,
      browserNotifPermission,
      requestBrowserNotifications,
      activeSession,
      aiStatus,
      syncStatus,
      toasts,
      lastResult,
      pushToast,
      dismissToast,
      refreshAiStatus,
      refreshQuestionBank,
      updateProfile,
      updateSettings,
      toggleTheme,
      startSession,
      updateSession,
      discardSession,
      completeSession,
      deleteAttempt,
      clearHistory,
      removeMistake,
      clearAllMistakes,
    ]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
};

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}
