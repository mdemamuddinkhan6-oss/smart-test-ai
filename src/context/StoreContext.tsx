import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, onSnapshot, query } from 'firebase/firestore';
import { normalizeClassKey, STARTER_CLASSES } from '../data/seedClasses';
import { buildStarterQuestions, STARTER_SUBJECTS } from '../data/seedQuestions';
import { db, handleFirestoreError, OperationType, testFirestoreConnection } from '../firebase';
import type {
  ActiveTestSession,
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
import { uid } from '../utils/crypto';
import { detectLanguage, normalizeDifficulty, normalizeQuestionKey } from '../utils/questionParser';
import { scoreSession } from '../utils/testHelpers';

const STUDENT_STORE_KEY = 'smart_test_ai_student_v1';
const LEGACY_STORE_KEY = 'smart_test_ai_store_v1';
const SESSION_KEY = 'smart_test_ai_active_session_v1';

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
}

function createDefaultLocalData(): StudentLocalData {
  return {
    version: 1,
    customSubjects: [],
    customQuestions: [],
    attempts: [],
    mistakes: [],
    profile: {
      name: 'Student',
      targetExam: 'General Competitive Exam',
      preferredLanguage: 'English',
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

function loadInitialLocalData(): StudentLocalData {
  const fallback = createDefaultLocalData();
  try {
    const raw = localStorage.getItem(STUDENT_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StudentLocalData>;
      return {
        version: 1,
        customSubjects: Array.isArray(parsed.customSubjects) ? parsed.customSubjects : [],
        customQuestions: Array.isArray(parsed.customQuestions) ? parsed.customQuestions : [],
        attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
        mistakes: Array.isArray(parsed.mistakes) ? parsed.mistakes : [],
        profile: { ...fallback.profile, ...(parsed.profile ?? {}) },
        settings: { ...fallback.settings, ...(parsed.settings ?? {}) },
      };
    }

    // One-time migration of student data if legacy store exists
    const legacyRaw = localStorage.getItem(LEGACY_STORE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Record<string, unknown>;
      return {
        version: 1,
        customSubjects: Array.isArray(legacy.subjects)
          ? (legacy.subjects as Subject[]).filter((s) => !s.isStarter)
          : [],
        customQuestions: Array.isArray(legacy.questions)
          ? (legacy.questions as Question[]).filter((q) => !q.isStarter)
          : [],
        attempts: Array.isArray(legacy.attempts) ? (legacy.attempts as TestAttempt[]) : [],
        mistakes: Array.isArray(legacy.mistakes) ? (legacy.mistakes as MistakeRecord[]) : [],
        profile: { ...fallback.profile, ...((legacy.profile as Partial<StudentProfile>) ?? {}) },
        settings: { ...fallback.settings, ...((legacy.settings as Partial<AppSettings>) ?? {}) },
      };
    }
  } catch {
    // ignore corrupted storage
  }
  return fallback;
}

function loadInitialSession(): ActiveTestSession | null {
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

function toTimestamp(val: unknown, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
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

const CLASS_COLORS_BY_INDEX = ['blue', 'cyan', 'indigo', 'purple', 'emerald', 'amber', 'rose'] as const;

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
    title: title || 'SMART TEST AI',
    subtitle: typeof data.subtitle === 'string' ? data.subtitle.trim() : undefined,
    imageUrl: imageUrl || undefined,
    linkUrl: typeof data.linkUrl === 'string' ? data.linkUrl.trim() : undefined,
    className: typeof data.className === 'string' ? data.className.trim() : undefined,
    classId: typeof data.classId === 'string' ? data.classId.trim() : undefined,
    order,
    visible: data.visible !== false,
  };
}

function parseRemoteVideo(docId: string, data: Record<string, unknown>, idx: number): VideoItem | null {
  const title =
    typeof data.title === 'string'
      ? data.title.trim()
      : typeof data.name === 'string'
        ? data.name.trim()
        : '';
  const videoUrl = typeof data.videoUrl === 'string' ? data.videoUrl.trim() : typeof data.url === 'string' ? data.url.trim() : '';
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
  };
}

function parseRemoteSubject(docId: string, data: Record<string, unknown>): Subject | null {
  const name = typeof data.name === 'string' ? data.name.trim() : typeof data.title === 'string' ? data.title.trim() : '';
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
    className: typeof data.className === 'string' && data.className.trim() ? data.className.trim() : undefined,
    classId: typeof data.classId === 'string' && data.classId.trim() ? data.classId.trim() : undefined,
    isStarter: false,
  };
}

function parseRemoteChapter(docId: string, data: Record<string, unknown>): RawChapterDoc | null {
  const name = typeof data.name === 'string' ? data.name.trim() : typeof data.title === 'string' ? data.title.trim() : '';
  if (!name) return null;
  return {
    id: docId,
    subjectId: typeof data.subjectId === 'string' ? data.subjectId.trim() : undefined,
    subject: typeof data.subject === 'string' ? data.subject.trim() : typeof data.subjectName === 'string' ? data.subjectName.trim() : undefined,
    className: typeof data.className === 'string' && data.className.trim() ? data.className.trim() : undefined,
    classId: typeof data.classId === 'string' && data.classId.trim() ? data.classId.trim() : undefined,
    name,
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

  let resolvedSubjectId = 'general-knowledge';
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

  const now = Date.now();
  const language: Language =
    data.language === 'Hindi' || data.language === 'English'
      ? data.language
      : detectLanguage(`${rawText} ${options.join(' ')}`);
  const difficulty: Difficulty = normalizeDifficulty(
    typeof data.difficulty === 'string' ? data.difficulty : undefined,
    'Medium'
  );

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
    createdAt: toTimestamp(data.createdAt, now),
    updatedAt: toTimestamp(data.updatedAt, now),
  };
}

function parseRemoteTestSet(
  docId: string,
  data: Record<string, unknown>,
  subjectLookup: Map<string, string>
): CustomTestSet | null {
  const name = typeof data.name === 'string' ? data.name.trim() : typeof data.title === 'string' ? data.title.trim() : '';
  if (!name) return null;

  const rawSub = typeof data.subjectId === 'string' ? data.subjectId.trim() : typeof data.subject === 'string' ? data.subject.trim() : 'all';
  const resolvedSub =
    rawSub === 'all' || !rawSub
      ? 'all'
      : subjectLookup.get(rawSub.toLowerCase()) ?? rawSub;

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
    timerMinutes: typeof data.timerMinutes === 'number' && data.timerMinutes > 0 ? Math.round(data.timerMinutes) : 15,
    shuffleQuestions: data.shuffleQuestions !== false,
    shuffleOptions: data.shuffleOptions !== false,
    createdAt: toTimestamp(data.createdAt, Date.now()),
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

  // Student Profile & Settings (localStorage only)
  updateProfile: (patch: Partial<StudentProfile>) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  toggleTheme: () => void;

  // Student-local Custom Subjects & Questions (localStorage only; never writes to Firestore)
  addSubject: (subject: Omit<Subject, 'id'>) => Subject;
  addQuestionsBulk: (qs: Array<Omit<Question, 'id' | 'createdAt' | 'updatedAt'>>) => number;

  // Active Test Session (localStorage only)
  startSession: (session: ActiveTestSession) => void;
  updateSession: (updater: (prev: ActiveTestSession) => ActiveTestSession) => void;
  discardSession: () => void;
  completeSession: (overrideSession?: ActiveTestSession) => TestAttempt | null;

  // Attempts & Mistakes (localStorage only)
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

  const starterQuestions = useMemo(() => buildStarterQuestions(), []);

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

  // One-time getDocs refresh (also acts as explicit fallback/sync button)
  const refreshQuestionBank = useCallback(async () => {
    try {
      const [clsSnap, banSnap, vidSnap, subSnap, chapSnap, qSnap, tsSnap] = await Promise.all([
        getDocs(query(collection(db, 'classes'), limit(50))),
        getDocs(query(collection(db, 'banners'), limit(30))),
        getDocs(query(collection(db, 'videos'), limit(150))),
        getDocs(query(collection(db, 'subjects'), limit(100))),
        getDocs(query(collection(db, 'chapters'), limit(300))),
        getDocs(query(collection(db, 'questions'), limit(500))),
        getDocs(query(collection(db, 'testSets'), limit(100))),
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
      query(collection(db, 'classes'), limit(50)),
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
      query(collection(db, 'banners'), limit(30)),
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
      query(collection(db, 'videos'), limit(150)),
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
      query(collection(db, 'subjects'), limit(100)),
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
      query(collection(db, 'chapters'), limit(300)),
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
      query(collection(db, 'questions'), limit(500)),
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
      query(collection(db, 'testSets'), limit(100)),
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

  // Merge Built-in + Local + Firestore Classes, Banners, Subjects, Chapters, Questions, and Test Sets (deduplicated)
  const mergedData = useMemo(() => {
    // 0. Merge Classes: seed classes + Firestore classes deduped by normalized name (Firestore overrides seed metadata)
    const classMap = new Map<string, ClassItem>();
    STARTER_CLASSES.forEach((cls) => {
      classMap.set(normalizeClassKey(cls.name), { ...cls });
    });
    remoteClasses.forEach((cls) => {
      const key = normalizeClassKey(cls.name);
      if (!key) return;
      const existing = classMap.get(key);
      if (existing) {
        classMap.set(key, {
          ...existing,
          ...cls,
          id: existing.id,
          description: cls.description || existing.description,
          thumbnailUrl: cls.thumbnailUrl || existing.thumbnailUrl,
          color: cls.color || existing.color,
          iconKey: cls.iconKey || existing.iconKey,
          order: Number.isFinite(cls.order) ? cls.order : existing.order,
          visible: cls.visible,
        });
      } else {
        classMap.set(key, cls);
      }
    });
    const visibleClasses = Array.from(classMap.values())
      .filter((c) => c.visible !== false)
      .sort((a, b) => a.order - b.order);

    const visibleBanners = [...remoteBanners]
      .filter((b) => b.visible !== false)
      .sort((a, b) => a.order - b.order);

    const visibleVideos = [...remoteVideos]
      .filter((v) => v.visible !== false)
      .sort((a, b) => a.order - b.order);

    const subjectMap = new Map<string, Subject>();
    const nameToId = new Map<string, string>();
    const subjectClassMap = new Map<string, { className?: string; classId?: string }>();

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
        subjectMap.set(existingId, {
          ...prev,
          description: sub.description || prev.description,
          color: sub.color || prev.color,
          className: sub.className || prev.className,
          classId: sub.classId || prev.classId,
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

    // 1. Built-in subjects
    STARTER_SUBJECTS.forEach((s) => upsertSubject({ ...s, chapters: [...s.chapters] }));
    // 2. Firestore subjects
    remoteSubjects.forEach((s) => upsertSubject(s));
    // 3. Student's local custom subjects
    localData.customSubjects.forEach((s) => upsertSubject(s));

    // Merge Firestore chapters into matching subjects
    remoteChapters.forEach((ch) => {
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
          color: 'indigo',
        });
        return;
      }
      if (targetId && subjectMap.has(targetId)) {
        const sub = subjectMap.get(targetId)!;
        if (!sub.chapters.some((c) => c.toLowerCase() === ch.name.toLowerCase())) {
          sub.chapters.push(ch.name);
        }
      }
    });

    // Parse Firestore questions and resolve their subject IDs
    const remoteQuestions = remoteRawQuestions
      .map((item) => parseRemoteQuestion(item.id, item.data, nameToId, subjectClassMap))
      .filter((q): q is Question => q !== null);

    // Ensure any newly referenced subjects/chapters from remote questions appear in subjects
    remoteQuestions.forEach((q) => {
      if (!subjectMap.has(q.subjectId)) {
        upsertSubject({
          id: q.subjectId,
          name: q.subject || q.subjectId.replace(/-/g, ' '),
          chapters: q.chapter ? [q.chapter] : ['General'],
          className: q.className,
          classId: q.classId,
          color: 'cyan',
        });
      } else if (q.chapter) {
        const sub = subjectMap.get(q.subjectId)!;
        if (!sub.chapters.some((c) => c.toLowerCase() === q.chapter.toLowerCase())) {
          sub.chapters.push(q.chapter);
        }
      }
    });

    // Merge & deduplicate questions by normalized question text:
    // Priority: Firestore remote questions -> Student local custom questions -> 80 starter fallback questions
    const qByKey = new Map<string, Question>();
    const addIfUnique = (q: Question) => {
      const key = normalizeQuestionKey(q.text);
      if (!key) return;
      if (!qByKey.has(key)) {
        qByKey.set(key, q);
      }
    };

    remoteQuestions.forEach(addIfUnique);
    localData.customQuestions.forEach(addIfUnique);
    starterQuestions.forEach(addIfUnique);

    // Parse & dedup Firestore testSets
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

    return {
      classes: visibleClasses,
      banners: visibleBanners,
      videos: visibleVideos,
      subjects: Array.from(subjectMap.values()),
      questions: Array.from(qByKey.values()),
      customTestSets: Array.from(testSetMap.values()),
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
    starterQuestions,
  ]);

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

  // Local-only custom subject creation for student
  const addSubject = useCallback((subject: Omit<Subject, 'id'>): Subject => {
    const newSub: Subject = {
      ...subject,
      id: `${slugifySubject(subject.name)}-${uid('s').slice(-4)}`,
      chapters: subject.chapters.length > 0 ? subject.chapters : ['General'],
      isStarter: false,
    };
    setLocalData((prev) => ({ ...prev, customSubjects: [...prev.customSubjects, newSub] }));
    return newSub;
  }, []);

  // Local-only custom question saving for student (Upload Paper / AI Generator)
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
