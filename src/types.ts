export type Difficulty = 'Easy' | 'Medium' | 'Hard';
export type Language = 'English' | 'Hindi';
export type TestMode = 'practice' | 'exam';
export type ThemeMode = 'dark' | 'light';

export interface ClassItem {
  id: string;
  name: string;
  description?: string;
  thumbnailUrl?: string;
  order: number;
  visible: boolean;
  color?: string;
  iconKey?: string;
  createdAt?: number;
  isStarter?: boolean;
}

export interface BannerItem {
  id: string;
  title: string;
  subtitle?: string;
  imageUrl?: string;
  linkUrl?: string;
  className?: string;
  classId?: string;
  order: number;
  visible: boolean;
  createdAt?: number;
}

export interface VideoItem {
  id: string;
  title: string;
  className?: string;
  classId?: string;
  subject?: string;
  subjectId?: string;
  thumbnailUrl?: string;
  videoUrl?: string;
  youtubeUrl?: string;
  order: number;
  visible: boolean;
  createdAt?: number;
}

export interface Subject {
  id: string;
  name: string;
  chapters: string[];
  description?: string;
  color: string;
  className?: string;
  classId?: string;
  createdAt?: number;
  isStarter?: boolean;
}

export interface Question {
  id: string;
  subjectId: string;
  subject?: string;
  className?: string;
  classId?: string;
  chapter: string;
  text: string;
  options: [string, string, string, string];
  /** 0-3 for A-D, or -1 if unverified / missing answer */
  correctIndex: number;
  explanation: string;
  difficulty: Difficulty;
  language: Language;
  needsVerify?: boolean;
  isStarter?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CustomTestSet {
  id: string;
  name: string;
  description: string;
  subjectId: string; // 'all' or specific subject id
  subject?: string;
  className?: string;
  classId?: string;
  chapter?: string;
  thumbnailUrl?: string;
  questionIds: string[];
  questionCount: number;
  mode: TestMode;
  timerMinutes: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  createdAt: number;
}

export interface RemoteChapter {
  id: string;
  subjectId?: string;
  subject?: string;
  className?: string;
  classId?: string;
  name: string;
  createdAt: number;
}

export interface SessionQuestion {
  id: string;
  subjectId: string;
  chapter: string;
  text: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  difficulty: Difficulty;
  language: Language;
  needsVerify?: boolean;
}

export interface ActiveTestSession {
  id: string;
  title: string;
  mode: TestMode;
  subjectId: string;
  chapter?: string;
  customTestSetId?: string;
  questions: SessionQuestion[];
  answers: Record<string, number>;
  lockedIds: string[];
  markedIds: string[];
  currentIndex: number;
  timerSeconds: number;
  remainingSeconds: number;
  elapsedSeconds: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  startedAt: number;
}

export interface QuestionResultItem {
  questionId: string;
  subjectId: string;
  chapter: string;
  text: string;
  options: [string, string, string, string];
  selectedIndex: number | null;
  correctIndex: number;
  explanation: string;
  difficulty: Difficulty;
  language: Language;
  isCorrect: boolean;
  isUnanswered: boolean;
  needsVerify?: boolean;
}

export interface TestAttempt {
  id: string;
  title: string;
  mode: TestMode;
  subjectId: string;
  customTestSetId?: string;
  totalQuestions: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  verifyCount: number;
  marks: number;
  maxMarks: number;
  percentage: number;
  accuracy: number;
  grade: string;
  message: string;
  timeTakenSeconds: number;
  completedAt: number;
  studentName: string;
  items: QuestionResultItem[];
}

export interface MistakeRecord {
  questionId: string;
  subjectId: string;
  chapter: string;
  text: string;
  options: [string, string, string, string];
  selectedIndex: number;
  correctIndex: number;
  explanation: string;
  difficulty: Difficulty;
  language: Language;
  wrongCount: number;
  lastWrongAt: number;
}

export interface StudentProfile {
  name: string;
  targetExam: string;
  preferredLanguage: Language;
}

export interface AppSettings {
  theme: ThemeMode;
  soundEnabled: boolean;
  voiceEnabled: boolean;
  autoAdvanceSeconds: number;
  defaultMode: TestMode;
  pdfIncludeAnswers: boolean;
  showVideosInClass: boolean;
  backgroundMusicEnabled: boolean;
}

/** Local device storage for the student's own subjects, personal saved questions, history, mistakes, profile, and settings */
export interface StudentLocalData {
  version: number;
  customSubjects: Subject[];
  customQuestions: Question[];
  attempts: TestAttempt[];
  mistakes: MistakeRecord[];
  profile: StudentProfile;
  settings: AppSettings;
}

export type SyncState = 'connecting' | 'live' | 'offline';

export interface FirestoreSyncStatus {
  state: SyncState;
  remoteQuestionCount: number;
  remoteSubjectCount: number;
  remoteTestSetCount: number;
  remoteClassCount?: number;
  remoteBannerCount?: number;
  remoteVideoCount?: number;
  lastSyncedAt: number | null;
  errorMessage?: string;
}

export interface ParsedDraftQuestion {
  tempId: string;
  text: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  difficulty: Difficulty;
  language: Language;
  needsVerify?: boolean;
  issues: string[];
  rawSource?: string;
}

export type ClassTab = 'questions' | 'test' | 'videos' | 'pdf';

export interface AppNotification {
  id: string;
  kind: 'question' | 'video' | 'banner' | 'testSet' | 'class';
  title: string;
  className?: string;
  classId?: string;
  targetTab: ClassTab;
  createdAt: number;
  isUnread: boolean;
}

export type AppView =
  | 'dashboard'
  | 'class-detail'
  | 'start-test'
  | 'test-engine'
  | 'result'
  | 'mistakes'
  | 'upload-paper'
  | 'ai-generator'
  | 'video-generator'
  | 'profile';
