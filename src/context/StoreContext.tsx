import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, limit, onSnapshot, query } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, testFirestoreConnection } from '../firebase';
import type {
  ActiveTestSession,
  AppNotification,
  AppSettings,
  BannerItem,
  ClassItem,
  CustomTestSet,
  Difficulty,
  FirestoreSyncStatus,
  Language,
  MistakeRecord,
  Question,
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

const SCHEMA_VERSION = '3';
const SCHEMA_VERSION_KEY = 'smart_test_ai_schema_version';
const STUDENT_STORE_KEY = 'smart_test_ai_student_v3';
const PREVIOUS_STUDENT_KEY = 'smart_test_ai_student_v1';
const LEGACY_STORE_KEY = 'smart_test_ai_store_v1';
const SESSION_KEY = 'smart_test_ai_active_session_v1';
const SELECTED_CLASS_KEY = 'smart_test_ai_selected_class_v1';
const NOTIF_STATE_KEY = 'smart_test_ai_notif_state_v1';

const STALE_SEED_KEYS = [
  LEGACY_STORE_KEY,
  PREVIOUS_STUDENT_KEY,
  'smart_test_ai_student_v2',
  'smart_test_ai_seed_v1',
  'smart_test_ai_classes_v1',
  'smart_test_ai_questions_v1',
  'smart_test_ai_subjects_v1',
  'smart_test_ai_question_bank_v1',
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

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
}

interface RawChapterDoc {
  id: string;
  subjectId?: string;
  subject?: string;
  className?: string;
  classId?: string;
  name: string;
  createdAt: number;
}

interface NotificationSeenState {
  lastSeenAt: number;
  seenIds: string[];
}

function createDefaultLocalData(): StudentLocalData {
  return {
    version: 3,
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

    // Preserve ONLY student profile, settings, attempts, and mistakes from v1/legacy storage.
    // NEVER carry over old starter/seed questions, subjects, or classes.
    const fallback = createDefaultLocalData();
    let migrated: StudentLocalData | null = null;

    const prevRaw = localStorage.getItem(PREVIOUS_STUDENT_KEY);
    if (prevRaw) {
      try {
        const parsed = JSON.parse(prevRaw) as Partial<StudentLocalData>;
        migrated = {
          ...fallback,
          attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
          mistakes: Array.isArray(parsed.mistakes) ? parsed.mistakes : [],
          profile: { ...fallback.profile, ...(parsed.profile ?? {}) },
          settings: { ...fallback.settings, ...(parsed.settings ?? {}) },
        };
      } catch {
        migrated = null;
      }
    }

    if (!migrated) {
      const legacyRaw = localStorage.getItem(LEGACY_STORE_KEY);
      if (legacyRaw) {
        try {
          const legacy = JSON.parse(legacyRaw) as Record<string, unknown>;
          migrated = {
            ...fallback,
            attempts: Array.isArray(legacy.attempts) ? (legacy.attempts as TestAttempt[]) : [],
            mistakes: Array.isArray(legacy.mistakes) ? (legacy.mistakes as MistakeRecord[]) : [],
            profile: { ...fallback.profile, ...((legacy.profile as Partial<StudentProfile>) ?? {}) },
            settings: { ...fallback.settings, ...((legacy.settings as Partial<AppSettings>) ?? {}) },
          };
        } catch {
          migrated = null;
        }
      }
    }

    // Clear all legacy seed/bank storage keys and any stale interrupted session
    STALE_SEED_KEYS.forEach((key) => {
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
    // ignore storage errors in restricted environments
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
        version: 3,
        customSubjects: Array.isArray(parsed.customSubjects)
          ? parsed.customSubjects.filter((s) => !s.isStarter && !s.id?.startsWith('seed-'))
          : [],
        customQuestions: Array.isArray(parsed.customQuestions)
          ? parsed.customQuestions.filter((q) => !q.isStarter && !q.id?.startsWith('seed-'))
          : [],
        attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
        mistakes: Array.isArray(parsed.mistakes) ? parsed.mistakes : [],
        profile: { ...fallback.profile, ...(parsed.profile ?? {}) },
        settings: { ...fallback.settings, ...(parsed.settings ?? {}) },
      };
    }
  } catch {
    // ignore corrupted storage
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
  try {
    const raw = localStorage.getItem(NOTIF_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NotificationSeenState>;
      return {
        lastSeenAt: typeof parsed.lastSeenAt === 'number' ? parsed.lastSeenAt : 0,
        seenIds: Array.isArray(parsed.seenIds) ? parsed.seenIds.filter((x): x is string => typeof x === 'string') : [],
      };
    }
  } catch {
    // ignore
  }
  // On brand-new browser visit, treat recent 14 days of Firestore items as unread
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

function parseRemoteChapter(docId: string, data: Record<string, unknown>): RawChapterDoc | null {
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
  const rawSubjectName = typeof data.subject === 'string' ? data.subject.trim() : '';

  let resolvedSubjectId = 'general';
  if (rawSubjectId && subjectLookup.has(rawSubjectId.toLowerCase())) {
    resolvedSubjectId = subjectLookup.get(rawSubjectId.toLowerCase())!;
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
    chapter: typeof data.chapter === 'string' && data.chapter.trim() ? data.chapter.trim() : 'General',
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
        : 'all';
  const resolvedSub =
    rawSub === 'all' || !rawSub ? 'all' : subjectLookup.get(rawSub.toLowerCase()) ?? rawSub;

  const mode: TestMode = data.mode === 'practice' ? 'practice' : 'exam';
  const questionIds = Array.isArray(data.questionIds)
    ? data.questionIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];

  return {
    id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : docId,
    name,
    description: typeof data.description === 'string' ? data.description.trim() : '',
    subjectId: resolvedSub,
    className:
      typeof data.className === 'string' && data.className.trim()
        ? data.className.trim()
        : typeof data.class === 'string' && data.class.trim()
          ? data.class.trim()
          : undefined,
    classId: typeof data.classId === 'string' && data.classId.trim() ? data.classId.trim() : undefined,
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
  pushToast: (type: ToastItem['type'], message: string) => void;
  dismissToast: (id: string) => void;
  refreshAiStatus: () => Promise<void>;
  refreshQuestionBank: () => Promise<void>;

  updateProfile: (patch: Partial<StudentProfile>) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  toggleTheme: () => void;

  addSubject: (subject: Omit<Subject, 'id'>) => Subject;
  addQuestionsBulk: (qs: Array<Omit<Question, 'id' | 'createdAt' | 'updatedAt'>>) => number;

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

  // Remote Firestore read-only snapshots
  const [remoteClasses, setRemoteClasses] = useState<ClassItem[]>([]);
  const [remoteBanners, setRemoteBanners] = useState<BannerItem[]>([]);
  const [remoteVideos, setRemoteVideos] = useState<VideoItem[]>([]);
  const [remoteSubjects, setRemoteSubjects] = useState<Subject[]>([]);
  const [remoteChapters, setRemoteChapters] = useState<RawChapterDoc[]>([]);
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

  const initialSnapDoneRef = useRef(false);
  const prevNotifIdsRef = useRef<Set<string>>(new Set());

  // Persist student local data to localStorage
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

  // Cross-tab sync for student's own localStorage data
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

  const pushToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = uid('toast');
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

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
        getDocs(query(collection(db, 'classes'), limit(100))),
        getDocs(query(collection(db, 'banners'), limit(50))),
        getDocs(query(collection(db, 'videos'), limit(200))),
        getDocs(query(collection(db, 'subjects'), limit(150))),
        getDocs(query(collection(db, 'chapters'), limit(400))),
        getDocs(query(collection(db, 'questions'), limit(800))),
        getDocs(query(collection(db, 'testSets'), limit(150))),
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
          .filter((c): c is RawChapterDoc => c !== null)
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

  // Real-time public READ-ONLY Firestore listeners (no login required)
  useEffect(() => {
    let active = true;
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

    const unsubClasses = onSnapshot(
      query(collection(db, 'classes'), limit(100)),
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .map((d, i) => parseRemoteClass(d.id, d.data() as Record<string, unknown>, i))
          .filter((c): c is ClassItem => c !== null);
        setRemoteClasses(parsed);
        setSyncStatus((prev) => ({ ...prev, remoteClassCount: parsed.length }));
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'classes');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubBanners = onSnapshot(
      query(collection(db, 'banners'), limit(50)),
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .map((d, i) => parseRemoteBanner(d.id, d.data() as Record<string, unknown>, i))
          .filter((b): b is BannerItem => b !== null);
        setRemoteBanners(parsed);
        setSyncStatus((prev) => ({ ...prev, remoteBannerCount: parsed.length }));
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'banners');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubVideos = onSnapshot(
      query(collection(db, 'videos'), limit(200)),
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .map((d, i) => parseRemoteVideo(d.id, d.data() as Record<string, unknown>, i))
          .filter((v): v is VideoItem => v !== null);
        setRemoteVideos(parsed);
        setSyncStatus((prev) => ({ ...prev, remoteVideoCount: parsed.length }));
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'videos');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubSubjects = onSnapshot(
      query(collection(db, 'subjects'), limit(150)),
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
      query(collection(db, 'chapters'), limit(400)),
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .map((d) => parseRemoteChapter(d.id, d.data() as Record<string, unknown>))
          .filter((c): c is RawChapterDoc => c !== null);
        setRemoteChapters(parsed);
        markLive();
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.LIST, 'chapters');
        if (active) setSyncStatus((prev) => ({ ...prev, state: 'offline', errorMessage: info.error }));
      }
    );

    const unsubQuestions = onSnapshot(
      query(collection(db, 'questions'), limit(800)),
      (snap) => {
        if (!active) return;
        const raw = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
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
      query(collection(db, 'testSets'), limit(150)),
      (snap) => {
        if (!active) return;
        const raw = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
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
  }, [refreshQuestionBank]);

  // ONLY real Firestore owner data + student local additions (zero demo/starter seeds). Everything sorted createdAt DESC.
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
      const existingId = subjectMap.has(sub.id) ? sub.id : nameToId.get(normName);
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
        subjectMap.set(existingId, {
          ...prev,
          description: sub.description || prev.description,
          color: sub.color || prev.color,
          className: sub.className || prev.className,
          classId: sub.classId || prev.classId,
          createdAt: maxCreated,
          chapters: mergedChapters,
        });
        if (sub.className || sub.classId) {
          subjectClassMap.set(existingId, { className: sub.className, classId: sub.classId });
        }
        nameToId.set(normName, existingId);
        if (sub.id !== existingId) nameToId.set(sub.id.toLowerCase(), existingId);
      } else {
        subjectMap.set(sub.id, { ...sub, chapters: [...sub.chapters] });
        if (sub.className || sub.classId) {
          subjectClassMap.set(sub.id, { className: sub.className, classId: sub.classId });
        }
        nameToId.set(normName, sub.id);
        nameToId.set(sub.id.toLowerCase(), sub.id);
      }
    };

    // Firestore subjects + student local custom subjects
    remoteSubjects.forEach((s) => upsertSubject(s));
    localData.customSubjects.forEach((s) => upsertSubject(s));

    // Sort remote chapters newest first and merge into subjects
    const sortedChapters = [...remoteChapters].sort((a, b) => b.createdAt - a.createdAt);
    sortedChapters.forEach((ch) => {
      let targetId: string | undefined;
      if (ch.subjectId && nameToId.has(ch.subjectId.toLowerCase())) {
        targetId = nameToId.get(ch.subjectId.toLowerCase());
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

    // Parse Firestore questions and sort newest first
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

    // Merge & deduplicate questions sorted newest first (Firestore -> student local)
    const qByKey = new Map<string, Question>();
    const addIfUnique = (q: Question) => {
      const key = normalizeQuestionKey(q.text);
      if (!key) return;
      if (!qByKey.has(key)) {
        qByKey.set(key, q);
      }
    };

    remoteQuestions.forEach(addIfUnique);
    [...localData.customQuestions]
      .sort((a, b) => b.createdAt - a.createdAt)
      .forEach(addIfUnique);

    const sortedQuestions = Array.from(qByKey.values()).sort((a, b) => b.createdAt - a.createdAt);

    // Sort chapters inside every subject newest first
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

    // Parse & dedup Firestore testSets sorted newest first
    const testSetMap = new Map<string, CustomTestSet>();
    const seenTestNames = new Set<string>();
    remoteRawTestSets.forEach((item) => {
      const parsed = parseRemoteTestSet(item.id, item.data, nameToId);
      if (!parsed) return;
      const key = parsed.name.toLowerCase();
      if (!testSetMap.has(parsed.id) && !seenTestNames.has(key)) {
        testSetMap.set(parsed.id, parsed);
        seenTestNames.add(key);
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
      questions: sortedQuestions,
      remoteQuestions,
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
    localData.customSubjects,
    localData.customQuestions,
  ]);

  // Determine globally active classId: honor localStorage if valid in Firestore classes; else default to class with most questions / Class 12 Arts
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

  // Sync default auto-selected class to localStorage once classes load if nothing saved yet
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

  // Derive notifications strictly from Firestore items (questions/videos/banners/testSets), newest first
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

    mergedData.remoteQuestions.slice(0, 60).forEach((q) => {
      if (!q.createdAt) return;
      const id = `question:${q.id}`;
      const target = resolveTargetClass(q);
      const isUnread = !seenSet.has(id) && q.createdAt > notifSeenState.lastSeenAt;
      items.push({
        id,
        kind: 'question',
        title: `Question (${q.chapter}): ${q.text}`,
        classId: target.classId,
        className: target.className,
        targetTab: 'questions',
        createdAt: q.createdAt,
        isUnread,
      });
    });

    mergedData.videos.slice(0, 40).forEach((v) => {
      const ts = v.createdAt || 0;
      if (!ts) return;
      const id = `video:${v.id}`;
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
      const ts = b.createdAt || 0;
      if (!ts) return;
      const id = `banner:${b.id}`;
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

    mergedData.customTestSets.slice(0, 30).forEach((tsItem) => {
      const ts = tsItem.createdAt || 0;
      if (!ts) return;
      const id = `testSet:${tsItem.id}`;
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
    return items.slice(0, 40);
  }, [
    mergedData.remoteQuestions,
    mergedData.videos,
    mergedData.banners,
    mergedData.customTestSets,
    mergedData.classes,
    notifSeenState,
  ]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => n.isUnread).length,
    [notifications]
  );

  // Show optional browser notification when brand new Firestore item arrives live while app is open
  useEffect(() => {
    if (syncStatus.state !== 'live') return;
    if (!initialSnapDoneRef.current) {
      if (notifications.length > 0 || syncStatus.lastSyncedAt !== null) {
        prevNotifIdsRef.current = new Set(notifications.map((n) => n.id));
        initialSnapDoneRef.current = true;
      }
      return;
    }

    const newlyAdded = notifications.filter((n) => !prevNotifIdsRef.current.has(n.id) && n.isUnread);
    prevNotifIdsRef.current = new Set(notifications.map((n) => n.id));

    if (
      newlyAdded.length > 0 &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      const first = newlyAdded[0];
      try {
        new Notification('SMART TEST AI', {
          body: first.className ? `${first.className} — ${first.title}` : first.title,
        });
      } catch {
        // ignore browser notification runtime errors
      }
    }
  }, [notifications, syncStatus.state, syncStatus.lastSyncedAt]);

  const markNotificationsRead = useCallback(() => {
    const newestTs = notifications.reduce((max, n) => Math.max(max, n.createdAt), Date.now());
    const ids = notifications.map((n) => n.id);
    setNotifSeenState((prev) => ({
      lastSeenAt: Math.max(prev.lastSeenAt, newestTs),
      seenIds: Array.from(new Set([...ids, ...prev.seenIds])).slice(0, 300),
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

  const addSubject = useCallback((subject: Omit<Subject, 'id'>): Subject => {
    const newSub: Subject = {
      ...subject,
      id: `${slugifySubject(subject.name)}-${uid('s').slice(-4)}`,
      chapters: subject.chapters.length > 0 ? subject.chapters : ['General'],
      createdAt: Date.now(),
      isStarter: false,
    };
    setLocalData((prev) => ({ ...prev, customSubjects: [newSub, ...prev.customSubjects] }));
    return newSub;
  }, []);

  const addQuestionsBulk = useCallback((qs: Array<Omit<Question, 'id' | 'createdAt' | 'updatedAt'>>): number => {
    if (qs.length === 0) return 0;
    const now = Date.now();
    const created: Question[] = qs.map((q, idx) => ({
      ...q,
      id: uid('lq'),
      isStarter: false,
      createdAt: now + idx,
      updatedAt: now + idx,
    }));
    setLocalData((prev) => ({
      ...prev,
      customQuestions: [...created, ...prev.customQuestions],
    }));
    return created.length;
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
      addSubject,
      addQuestionsBulk,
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
      addSubject,
      addQuestionsBulk,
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
