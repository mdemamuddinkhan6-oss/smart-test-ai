import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Film,
  Layers,
  ListChecks,
  Loader2,
  Play,
  SlidersHorizontal,
  Trash2,
  Upload,
  Video as VideoIcon,
  X,
  Zap,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppView, ClassTab, CustomTestSet, Question, Subject, TestMode, VideoItem } from '../types';
import { CLASS_GRADIENTS, doesItemMatchClass } from '../utils/classHelpers';
import { generateClassPdfDownload } from '../utils/classPdfGenerator';
import { createTestSession, OPTION_LETTERS, SUBJECT_COLOR_CLASSES } from '../utils/testHelpers';
import {
  deleteVideoFromDb,
  formatBytes,
  listVideosFromDb,
  saveVideoToDb,
  type StoredVideoRecord,
} from '../utils/videoDb';

interface ClassDetailViewProps {
  classId: string;
  activeTab?: ClassTab;
  onTabChange?: (tab: ClassTab) => void;
  onNavigate: (view: AppView) => void;
  onConfigureTest: (options: { classId?: string; subjectId?: string }) => void;
  onGenerateVideo: (classId: string) => void;
  embedded?: boolean;
}

interface UnifiedClassVideo {
  id: string;
  title: string;
  subjectLabel?: string;
  thumbnailUrl?: string;
  sourceLabel: 'Live Class Video' | 'Saved Locally';
  kind: 'youtube' | 'remote-video' | 'local-blob';
  embedUrl?: string;
  videoUrl?: string;
  createdAt: number;
  localRecord?: StoredVideoRecord;
}

interface ChapterBucket {
  key: string;
  subjectId: string;
  subjectName: string;
  subjectColor: string;
  chapterName: string;
  questions: Question[];
  latestAt: number;
}

function getSafeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractYouTubeEmbedUrl(raw?: string): string | null {
  const safe = getSafeHttpUrl(raw);
  if (!safe) return null;
  try {
    const url = new URL(safe);
    const host = url.hostname.toLowerCase();
    let videoId: string | null = null;
    if (host.includes('youtu.be')) {
      videoId = url.pathname.replace(/^\//, '').split('/')[0] || null;
    } else if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
      if (url.pathname.startsWith('/embed/')) {
        videoId = url.pathname.split('/')[2] || null;
      } else if (url.pathname.startsWith('/shorts/')) {
        videoId = url.pathname.split('/')[2] || null;
      } else {
        videoId = url.searchParams.get('v');
      }
    }
    if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) return null;
    return `https://www.youtube.com/embed/${videoId}?rel=0`;
  } catch {
    return null;
  }
}

const OPTION_STYLES = [
  'border-blue-400/40 bg-blue-500/8 text-slate-900 dark:text-slate-100',
  'border-purple-400/40 bg-purple-500/8 text-slate-900 dark:text-slate-100',
  'border-cyan-400/40 bg-cyan-500/8 text-slate-900 dark:text-slate-100',
  'border-amber-400/40 bg-amber-500/8 text-slate-900 dark:text-slate-100',
];

export const ClassDetailView: React.FC<ClassDetailViewProps> = ({
  classId,
  activeTab: controlledTab,
  onTabChange,
  onNavigate,
  onConfigureTest,
  onGenerateVideo,
  embedded = false,
}) => {
  const { store, remoteChapters, chapterTimestamps, startSession, updateSettings, pushToast } = useStore();

  const [internalTab, setInternalTab] = useState<ClassTab>('questions');
  const activeTab = controlledTab ?? internalTab;
  const setTab = (tab: ClassTab) => {
    setInternalTab(tab);
    onTabChange?.(tab);
  };

  const [openChapterKey, setOpenChapterKey] = useState<string | null>(null);
  const [revealListAnswers, setRevealListAnswers] = useState<boolean>(true);
  const [selectedMode, setSelectedMode] = useState<TestMode>(store.settings.defaultMode);
  const [testSubjectId, setTestSubjectId] = useState<string>('all');
  const [testChapter, setTestChapter] = useState<string>('all');
  const [testCount, setTestCount] = useState<number>(20);
  const [testTimerMins, setTestTimerMins] = useState<number>(15);

  const [thumbFailed, setThumbFailed] = useState(false);
  const [downloadingPdfKey, setDownloadingPdfKey] = useState<string | null>(null);
  const [localVideos, setLocalVideos] = useState<StoredVideoRecord[]>([]);
  const [activeVideo, setActiveVideo] = useState<UnifiedClassVideo | null>(null);
  const [activeBlobUrl, setActiveBlobUrl] = useState<string | null>(null);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const selectedClass = useMemo(
    () => store.classes.find((c) => c.id === classId) ?? store.classes[0],
    [store.classes, classId]
  );

  // Reset sub-filters cleanly when class changes
  useEffect(() => {
    setOpenChapterKey(null);
    setTestSubjectId('all');
    setTestChapter('all');
    setThumbFailed(false);
  }, [selectedClass?.id]);

  const refreshLocalVideos = useCallback(async () => {
    const records = await listVideosFromDb();
    setLocalVideos(records);
  }, []);

  useEffect(() => {
    void refreshLocalVideos();
  }, [refreshLocalVideos]);

  useEffect(() => {
    return () => {
      if (activeBlobUrl) {
        URL.revokeObjectURL(activeBlobUrl);
      }
    };
  }, [activeBlobUrl]);

  const classBanners = useMemo(() => {
    if (!selectedClass) return [];
    return store.banners
      .filter((b) => b.visible !== false && doesItemMatchClass(b, selectedClass))
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  }, [store.banners, selectedClass]);

  const classQuestions = useMemo(() => {
    if (!selectedClass) return [];
    return store.questions
      .filter((q) => doesItemMatchClass(q, selectedClass))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [store.questions, selectedClass]);

  const classTestSets = useMemo(() => {
    if (!selectedClass) return [];
    return store.customTestSets
      .filter((ts) => doesItemMatchClass(ts, selectedClass))
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  }, [store.customTestSets, selectedClass]);

  const classVideos = useMemo<UnifiedClassVideo[]>(() => {
    if (!selectedClass) return [];
    const items: UnifiedClassVideo[] = [];

    const remoteMatches: VideoItem[] = store.videos.filter(
      (v) => v.visible !== false && doesItemMatchClass(v, selectedClass)
    );
    remoteMatches.forEach((v) => {
      const ytEmbed = extractYouTubeEmbedUrl(v.youtubeUrl || v.videoUrl);
      const safeDirect = !ytEmbed ? getSafeHttpUrl(v.videoUrl) : null;
      if (!ytEmbed && !safeDirect) return;
      items.push({
        id: `remote-${v.id}`,
        title: v.title,
        subjectLabel: v.subject,
        thumbnailUrl: getSafeHttpUrl(v.thumbnailUrl) || undefined,
        sourceLabel: 'Live Class Video',
        kind: ytEmbed ? 'youtube' : 'remote-video',
        embedUrl: ytEmbed || undefined,
        videoUrl: safeDirect || undefined,
        createdAt: v.createdAt ?? 0,
      });
    });

    const localMatches = localVideos.filter((r) =>
      doesItemMatchClass({ classId: r.classId, className: r.className }, selectedClass)
    );
    localMatches.forEach((r) => {
      items.push({
        id: `local-${r.id}`,
        title: r.title,
        subjectLabel: [r.subject, r.partLabel, formatBytes(r.sizeBytes)].filter(Boolean).join(' · '),
        sourceLabel: 'Saved Locally',
        kind: 'local-blob',
        createdAt: r.createdAt ?? 0,
        localRecord: r,
      });
    });

    return items.sort((a, b) => b.createdAt - a.createdAt);
  }, [store.videos, localVideos, selectedClass]);

  // Subject & Chapter buckets sorted NEWEST FIRST
  const { subjectGroups, chapterBuckets } = useMemo(() => {
    const groups = new Map<
      string,
      { subject: Subject; questions: Question[]; chapters: Map<string, Question[]>; latestAt: number }
    >();

    if (selectedClass) {
      store.subjects.forEach((sub) => {
        if (doesItemMatchClass(sub, selectedClass)) {
          groups.set(sub.id, {
            subject: sub,
            questions: [],
            chapters: new Map(),
            latestAt: sub.createdAt ?? 0,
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
        createdAt: q.createdAt,
      };
      if (!groups.has(existingSub.id)) {
        groups.set(existingSub.id, {
          subject: existingSub,
          questions: [],
          chapters: new Map(),
          latestAt: existingSub.createdAt ?? q.createdAt,
        });
      }
      const entry = groups.get(existingSub.id)!;
      entry.questions.push(q);
      if (q.createdAt > entry.latestAt) entry.latestAt = q.createdAt;
      const chapName = q.chapter || 'General';
      if (!entry.chapters.has(chapName)) {
        entry.chapters.set(chapName, []);
      }
      entry.chapters.get(chapName)!.push(q);
    });

    const sortedSubjects = Array.from(groups.values()).sort((a, b) => {
      const tDiff = b.latestAt - a.latestAt;
      if (tDiff !== 0) return tDiff;
      return b.questions.length - a.questions.length;
    });

    const bucketsMap = new Map<string, ChapterBucket>();

    // 1. Seed chapter buckets directly from Firestore chapters scoped to selectedClass
    if (selectedClass) {
      remoteChapters
        .filter((ch) => doesItemMatchClass(ch, selectedClass))
        .forEach((ch) => {
          const matchedSub =
            store.subjects.find(
              (s) =>
                (ch.subjectId && s.id.toLowerCase() === ch.subjectId.toLowerCase()) ||
                (ch.subject && s.name.toLowerCase() === ch.subject.toLowerCase())
            ) ?? null;
          const subId = matchedSub?.id ?? ch.subjectId ?? 'general';
          const subName = matchedSub?.name ?? ch.subject ?? 'General';
          const subColor = matchedSub?.color ?? 'indigo';
          const key = `${subId}::${ch.name}`;
          if (!bucketsMap.has(key)) {
            bucketsMap.set(key, {
              key,
              subjectId: subId,
              subjectName: subName,
              subjectColor: subColor,
              chapterName: ch.name,
              questions: [],
              latestAt: ch.createdAt ?? 0,
            });
          }
        });
    }

    // 2. Populate chapter buckets from sorted subjects & class questions
    sortedSubjects.forEach(({ subject, chapters }) => {
      subject.chapters.forEach((chName) => {
        if (!chapters.has(chName)) {
          chapters.set(chName, []);
        }
      });

      Array.from(chapters.entries()).forEach(([chapterName, qs]) => {
        const sortedQs = [...qs].sort((a, b) => b.createdAt - a.createdAt);
        const maxQTime = sortedQs.reduce((m, q) => Math.max(m, q.createdAt), 0);
        const chapTime = chapterTimestamps[`${subject.id}::${chapterName.toLowerCase()}`] ?? 0;
        const key = `${subject.id}::${chapterName}`;
        const existing = bucketsMap.get(key);
        const latestAt = Math.max(maxQTime, chapTime, existing?.latestAt ?? 0);
        bucketsMap.set(key, {
          key,
          subjectId: subject.id,
          subjectName: subject.name,
          subjectColor: subject.color,
          chapterName,
          questions: sortedQs,
          latestAt,
        });
      });
    });

    const buckets = Array.from(bucketsMap.values()).sort((a, b) => b.latestAt - a.latestAt);

    return { subjectGroups: sortedSubjects, chapterBuckets: buckets };
  }, [store.subjects, remoteChapters, classQuestions, selectedClass, chapterTimestamps]);

  const activeChapterBucket = useMemo(
    () => (openChapterKey ? chapterBuckets.find((b) => b.key === openChapterKey) ?? null : null),
    [chapterBuckets, openChapterKey]
  );

  // Scoped Test tab filtering
  const testSubjectChapters = useMemo(() => {
    const pool =
      testSubjectId === 'all'
        ? classQuestions
        : classQuestions.filter((q) => q.subjectId === testSubjectId);
    const seen = new Set<string>();
    pool.forEach((q) => {
      if (q.chapter) seen.add(q.chapter);
    });
    return Array.from(seen);
  }, [classQuestions, testSubjectId]);

  const testPool = useMemo(() => {
    return classQuestions.filter((q) => {
      if (testSubjectId !== 'all' && q.subjectId !== testSubjectId) return false;
      if (testChapter !== 'all' && (q.chapter || 'General') !== testChapter) return false;
      return true;
    });
  }, [classQuestions, testSubjectId, testChapter]);

  if (!selectedClass) {
    return (
      <div className="max-w-lg mx-auto text-center py-20 space-y-4 glass-card rounded-2xl p-8">
        <Layers className="w-10 h-10 text-slate-400 mx-auto" />
        <p className="text-base font-semibold text-slate-800 dark:text-slate-200">
          No classes found in question bank yet.
        </p>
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

  const launchQuestions = (
    title: string,
    subId: string,
    pool: Question[],
    chapterName?: string,
    limitCount?: number
  ) => {
    if (pool.length === 0) {
      pushToast('warning', 'No questions in this selection yet.');
      return;
    }
    const picked = limitCount && limitCount > 0 ? pool.slice(0, Math.min(limitCount, pool.length)) : pool;
    const session = createTestSession({
      title,
      mode: selectedMode,
      subjectId: subId,
      chapter: chapterName,
      questions: picked,
      timerMinutes: selectedMode === 'exam' ? testTimerMins : Math.max(5, Math.ceil(picked.length * 1.2)),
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

  const handleDownloadPdf = async (
    key: string,
    questionsPool: Question[],
    subjectName?: string
  ) => {
    if (questionsPool.length === 0) {
      pushToast('warning', 'No questions available to export.');
      return;
    }
    setDownloadingPdfKey(key);
    try {
      const filename = await generateClassPdfDownload({
        className: selectedClass.name,
        subjectName,
        questions: questionsPool,
        subjects: store.subjects,
        includeAnswers: store.settings.pdfIncludeAnswers,
      });
      pushToast('success', `PDF downloaded: ${filename}`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not create PDF.');
    } finally {
      setDownloadingPdfKey(null);
    }
  };

  const handlePlayVideo = (video: UnifiedClassVideo) => {
    if (activeBlobUrl) {
      URL.revokeObjectURL(activeBlobUrl);
      setActiveBlobUrl(null);
    }
    if (video.kind === 'local-blob' && video.localRecord) {
      const url = URL.createObjectURL(video.localRecord.blob);
      setActiveBlobUrl(url);
    }
    setActiveVideo(video);
  };

  const handleClosePlayer = () => {
    if (activeBlobUrl) {
      URL.revokeObjectURL(activeBlobUrl);
      setActiveBlobUrl(null);
    }
    setActiveVideo(null);
  };

  const handleUploadClassVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      pushToast('warning', 'Please choose a valid video file.');
      return;
    }
    setUploadingVideo(true);
    try {
      await saveVideoToDb({
        id: `vid-up-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: file.name.replace(/\.[^/.]+$/, ''),
        classId: selectedClass.id,
        className: selectedClass.name,
        aspectRatio: '16:9',
        mimeType: file.type || 'video/mp4',
        sizeBytes: file.size,
        durationSec: 0,
        voiceLabel: 'Uploaded Video',
        sourceType: 'uploaded',
        blob: file,
        createdAt: Date.now(),
      });
      await refreshLocalVideos();
      pushToast('success', `Video saved to ${selectedClass.name}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not save video.');
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleDeleteLocalVideo = async (recordId: string) => {
    if (activeVideo?.localRecord?.id === recordId) {
      handleClosePlayer();
    }
    await deleteVideoFromDb(recordId);
    await refreshLocalVideos();
    pushToast('info', 'Saved video deleted.');
  };

  const grad = CLASS_GRADIENTS[selectedClass.color ?? 'blue'] ?? CLASS_GRADIENTS.blue;
  const showThumb = Boolean(selectedClass.thumbnailUrl) && !thumbFailed;

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Top Back link (only in standalone view, hidden when embedded in Home) */}
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-400 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Home
          </button>

          <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
            {classQuestions.length} Qs · {chapterBuckets.length} Chapters · {classVideos.length} Videos
          </span>
        </div>
      )}

      {/* Class-Scoped Banners ONLY (HomeDashboard renders BannerCarousel directly when embedded) */}
      {!embedded && classBanners.length > 0 && (
        <section className="grid grid-cols-1 gap-3">
          {classBanners.map((banner) => {
            const safeLink = getSafeHttpUrl(banner.linkUrl);
            const hasImg = Boolean(banner.imageUrl);
            const cardBody = (
              <div className="relative rounded-2xl overflow-hidden border border-blue-500/25 shadow-md min-h-[112px] flex items-end">
                <div className={`absolute inset-0 bg-gradient-to-br ${grad}`} />
                {hasImg && (
                  <img
                    src={banner.imageUrl}
                    alt={banner.title}
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-r from-[#04091a]/92 via-[#071029]/72 to-[#071029]/30" />
                <div className="relative z-10 w-full p-4 sm:p-5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                      {selectedClass.name}
                    </p>
                    <h2 className="text-base sm:text-lg font-bold text-white truncate">{banner.title}</h2>
                    {banner.subtitle && (
                      <p className="text-xs text-slate-200/90 line-clamp-2 mt-0.5">{banner.subtitle}</p>
                    )}
                  </div>
                  {safeLink && <ExternalLink className="w-4 h-4 text-sky-300 shrink-0" />}
                </div>
              </div>
            );
            return safeLink ? (
              <a
                key={banner.id}
                href={safeLink}
                target="_blank"
                rel="noopener noreferrer"
                className="block focus:outline-none"
              >
                {cardBody}
              </a>
            ) : (
              <div key={banner.id}>{cardBody}</div>
            );
          })}
        </section>
      )}

      {/* Compact Class Hero */}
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
        <div className="absolute inset-0 bg-gradient-to-r from-[#04091a]/92 via-[#071029]/78 to-[#071029]/50" />

        <div className="relative z-10 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight truncate">
              {selectedClass.name}
            </h1>
            <p className="text-xs sm:text-sm font-mono-num text-slate-200/90">
              {classQuestions.length} Questions · {subjectGroups.length} Subjects · {chapterBuckets.length} Chapters
            </p>
          </div>

          {classQuestions.length > 0 && (
            <button
              type="button"
              onClick={() =>
                launchQuestions(`${selectedClass.name} — Practice`, 'all', classQuestions)
              }
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg shadow-lg shadow-blue-600/25 whitespace-nowrap shrink-0"
            >
              <Play className="w-4 h-4" />
              Quick Start ({classQuestions.length})
            </button>
          )}
        </div>
      </section>

      {/* 4 SEPARATE SECTIONS TABS: Questions | Test | Videos | PDF */}
      <div
        role="tablist"
        aria-label="Class sections"
        className="grid grid-cols-4 gap-1.5 p-1.5 rounded-2xl bg-slate-200/75 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800"
      >
        {([
          { id: 'questions', label: 'Questions', icon: ListChecks },
          { id: 'test', label: 'Test', icon: Play },
          { id: 'videos', label: 'Videos', icon: VideoIcon },
          { id: 'pdf', label: 'PDF', icon: FileText },
        ] as const).map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setTab(t.id);
                if (t.id !== 'questions') setOpenChapterKey(null);
              }}
              className={`min-w-0 flex items-center justify-center gap-1.5 py-2.5 px-1 sm:px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all ${
                active
                  ? 'brand-gradient-bg text-white shadow-sm'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800/70'
              }`}
            >
              <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: QUESTIONS (Chapter-wise; open chapter shows ONLY its questions) */}
      {activeTab === 'questions' && (
        <section className="space-y-4">
          {openChapterKey && activeChapterBucket ? (
            <div className="space-y-4">
              <div className="glass-card rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setOpenChapterKey(null)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Chapters
                  </button>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-blue-600 dark:text-sky-400 truncate">
                      {activeChapterBucket.subjectName}
                    </p>
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                      {activeChapterBucket.chapterName} ({activeChapterBucket.questions.length})
                    </h2>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRevealListAnswers((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    {revealListAnswers ? <Eye className="w-3.5 h-3.5 text-emerald-500" /> : <EyeOff className="w-3.5 h-3.5" />}
                    {revealListAnswers ? 'Answers ON' : 'Answers OFF'}
                  </button>
                  <button
                    type="button"
                    disabled={activeChapterBucket.questions.length === 0 || downloadingPdfKey !== null}
                    onClick={() =>
                      handleDownloadPdf(
                        `chap-${activeChapterBucket.key}`,
                        activeChapterBucket.questions,
                        `${activeChapterBucket.subjectName} — ${activeChapterBucket.chapterName}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 disabled:opacity-45"
                  >
                    <Download className="w-3.5 h-3.5" />
                    PDF
                  </button>
                  <button
                    type="button"
                    disabled={activeChapterBucket.questions.length === 0}
                    onClick={() =>
                      launchQuestions(
                        `${selectedClass.name} · ${activeChapterBucket.chapterName}`,
                        activeChapterBucket.subjectId,
                        activeChapterBucket.questions,
                        activeChapterBucket.chapterName
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white brand-gradient-bg disabled:opacity-45"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Practice
                  </button>
                </div>
              </div>

              {activeChapterBucket.questions.length === 0 ? (
                <div className="glass-card rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No questions added in this chapter yet.
                </div>
              ) : (
                <div className="space-y-3.5">
                  {activeChapterBucket.questions.map((q, idx) => (
                    <div key={q.id} className="glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
                      <div className="rounded-xl p-4 bg-gradient-to-br from-[#0b132b] via-[#131d42] to-[#1f1646] border border-indigo-400/30 text-white">
                        <h3 className="text-base sm:text-lg font-bold leading-snug">
                          <span className="font-mono-num text-sky-300 mr-2">Q{idx + 1}.</span>
                          {q.text}
                        </h3>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {q.options.map((opt, oi) => {
                          const isRight = revealListAnswers && q.correctIndex === oi && !q.needsVerify;
                          return (
                            <div
                              key={oi}
                              className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-sm ${
                                isRight
                                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-950 dark:text-emerald-100 font-semibold'
                                  : OPTION_STYLES[oi]
                              }`}
                            >
                              <span
                                className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold font-mono-num shrink-0 ${
                                  isRight ? 'bg-emerald-600 text-white' : 'bg-slate-800/80 text-white'
                                }`}
                              >
                                {OPTION_LETTERS[oi]}
                              </span>
                              <span className="flex-1 leading-snug">{opt || '—'}</span>
                              {isRight && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />}
                            </div>
                          );
                        })}
                      </div>

                      {revealListAnswers && q.explanation && (
                        <div className="rounded-xl px-3.5 py-2.5 bg-indigo-500/10 border border-indigo-500/25 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                          <strong className="text-indigo-600 dark:text-indigo-300">Explanation: </strong>
                          {q.explanation}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : chapterBuckets.length === 0 ? (
            <div className="glass-card rounded-2xl p-10 text-center space-y-2">
              <Layers className="w-8 h-8 text-slate-400 mx-auto" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                No questions for {selectedClass.name} yet
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Questions added by the admin will appear here newest first.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {chapterBuckets.map((bucket) => {
                const palette = SUBJECT_COLOR_CLASSES[bucket.subjectColor] ?? SUBJECT_COLOR_CLASSES.blue;
                return (
                  <button
                    key={bucket.key}
                    type="button"
                    onClick={() => setOpenChapterKey(bucket.key)}
                    className="glass-card rounded-2xl p-4 sm:p-5 text-left hover:border-blue-400 dark:hover:border-blue-500/50 transition-all group flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${palette.bg} ${palette.text}`}>
                        <BookOpen className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold text-blue-600 dark:text-sky-400 truncate">
                          {bucket.subjectName}
                        </p>
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                          {bucket.chapterName}
                        </h3>
                      </div>
                    </div>

                    <span className="inline-flex items-center gap-1.5 text-xs font-mono-num font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                      {bucket.questions.length} Qs
                      <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-500 group-hover:translate-x-0.5 transition-all" />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: TEST (Practice/Exam by chapter or subject + Test Sets) */}
      {activeTab === 'test' && (
        <section className="space-y-6">
          <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                Configure {selectedClass.name} Test
              </h2>

              <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSelectedMode('practice')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    selectedMode === 'practice'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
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
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  Exam
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Subject
                </label>
                <select
                  value={testSubjectId}
                  onChange={(e) => {
                    setTestSubjectId(e.target.value);
                    setTestChapter('all');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                >
                  <option value="all">All Subjects ({classQuestions.length})</option>
                  {subjectGroups.map(({ subject, questions }) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.name} ({questions.length})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Chapter
                </label>
                <select
                  value={testChapter}
                  onChange={(e) => setTestChapter(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                >
                  <option value="all">All Chapters</option>
                  {testSubjectChapters.map((ch) => (
                    <option key={ch} value={ch}>
                      {ch}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Questions ({testPool.length} ready)
                </label>
                <select
                  value={testCount}
                  onChange={(e) => setTestCount(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white font-mono-num"
                >
                  <option value={10}>10 Questions</option>
                  <option value={20}>20 Questions</option>
                  <option value={30}>30 Questions</option>
                  <option value={50}>50 Questions</option>
                  <option value={0}>All ({testPool.length})</option>
                </select>
              </div>

              {selectedMode === 'exam' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                    Exam Timer (min)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={testTimerMins}
                    onChange={(e) => setTestTimerMins(Math.max(1, Math.min(180, Number(e.target.value) || 1)))}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white font-mono-num"
                  />
                </div>
              ) : (
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => onConfigureTest({ classId: selectedClass.id, subjectId: testSubjectId })}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Advanced Setup
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {selectedMode === 'practice'
                  ? 'Practice: instant green/red reveal & explanation.'
                  : `Exam: ${testTimerMins} min timer, answers revealed on submit.`}
              </span>
              <button
                type="button"
                disabled={testPool.length === 0}
                onClick={() => {
                  const subLabel =
                    testSubjectId === 'all'
                      ? 'All Subjects'
                      : subjectGroups.find((g) => g.subject.id === testSubjectId)?.subject.name ?? 'Test';
                  const chapSuffix = testChapter !== 'all' ? ` — ${testChapter}` : '';
                  launchQuestions(
                    `${selectedClass.name} · ${subLabel}${chapSuffix}`,
                    testSubjectId,
                    testPool,
                    testChapter === 'all' ? undefined : testChapter,
                    testCount
                  );
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg disabled:opacity-45 shadow-md shadow-blue-600/20 whitespace-nowrap"
              >
                <Play className="w-4 h-4" />
                Begin {selectedMode === 'exam' ? 'Exam' : 'Practice'}
              </button>
            </div>
          </div>

          {classTestSets.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Test Sets ({classTestSets.length})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {classTestSets.map((set) => {
                  const qCount = set.questionIds.length > 0 ? set.questionIds.length : set.questionCount;
                  const safeThumb = getSafeHttpUrl(set.thumbnailUrl);
                  const subName =
                    set.subject ||
                    (set.subjectId && set.subjectId !== 'all'
                      ? store.subjects.find((s) => s.id === set.subjectId)?.name
                      : undefined);
                  const metaLine = [set.className || selectedClass.name, subName, set.chapter]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <div key={set.id} className="glass-card rounded-2xl overflow-hidden flex flex-col justify-between">
                      <div className="relative h-32 w-full bg-gradient-to-br from-[#0b132b] via-[#132257] to-[#3b1578] overflow-hidden">
                        {safeThumb && (
                          <img
                            src={safeThumb}
                            alt={set.name}
                            referrerPolicy="no-referrer"
                            className="absolute inset-0 w-full h-full object-cover"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent" />
                        <div className="relative z-10 h-full p-4 flex flex-col justify-between">
                          <span className="self-start text-[11px] font-semibold text-sky-300 bg-slate-950/65 px-2.5 py-1 rounded-lg border border-white/10">
                            {set.mode === 'exam' ? `Exam · ${set.timerMinutes}m` : 'Practice'}
                          </span>
                          <p className="text-[11px] font-medium text-slate-200/95 truncate">{metaLine}</p>
                        </div>
                      </div>

                      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                        <div>
                          <h4 className="text-base font-bold text-slate-900 dark:text-white leading-snug line-clamp-2">
                            {set.name}
                          </h4>
                          {set.description && (
                            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                              {set.description}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center justify-between pt-3 border-t border-slate-200/70 dark:border-slate-800">
                          <span className="text-xs font-mono-num font-semibold text-slate-600 dark:text-slate-300">
                            {qCount} Qs
                          </span>
                          <button
                            type="button"
                            onClick={() => launchTestSet(set)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg shadow-sm whitespace-nowrap"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Start
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: VIDEOS (Class Firestore videos + local IndexedDB + Generate Video) */}
      {activeTab === 'videos' && (
        <section className="space-y-4">
          <div className="glass-card rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <VideoIcon className="w-5 h-5 text-purple-500" />
                {selectedClass.name} Videos
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Watch class videos, upload local clips, or generate MCQ videos
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={uploadInputRef}
                type="file"
                accept="video/*"
                onChange={handleUploadClassVideo}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingVideo}
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 hover:border-blue-400 transition-colors whitespace-nowrap"
              >
                {uploadingVideo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                Upload
              </button>
              <button
                type="button"
                onClick={() => onGenerateVideo(selectedClass.id)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg transition-colors whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                Generate Video
              </button>
            </div>
          </div>

          {!store.settings.showVideosInClass && (
            <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 border-amber-500/30">
              <span className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                Class videos are currently hidden in Settings.
              </span>
              <button
                type="button"
                onClick={() => updateSettings({ showVideosInClass: true })}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white bg-purple-600 hover:bg-purple-500"
              >
                Show Class Videos
              </button>
            </div>
          )}

          {activeVideo && (
            <div className="glass-card-glow rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-500 dark:text-sky-400">
                    {activeVideo.sourceLabel}
                    {activeVideo.subjectLabel ? ` · ${activeVideo.subjectLabel}` : ''}
                  </p>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                    {activeVideo.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={handleClosePlayer}
                  className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0"
                  aria-label="Close video player"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="w-full rounded-xl overflow-hidden bg-slate-950 aspect-video">
                {activeVideo.kind === 'youtube' && activeVideo.embedUrl ? (
                  <iframe
                    src={activeVideo.embedUrl}
                    title={activeVideo.title}
                    className="w-full h-full border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : (
                  <video
                    key={activeVideo.id}
                    src={activeVideo.kind === 'local-blob' ? activeBlobUrl || undefined : activeVideo.videoUrl}
                    controls
                    autoPlay
                    playsInline
                    className="w-full h-full object-contain"
                  />
                )}
              </div>
            </div>
          )}

          {store.settings.showVideosInClass &&
            (classVideos.length === 0 ? (
              <div className="glass-card rounded-2xl p-8 text-center space-y-3">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No videos available for {selectedClass.name} yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Generate an MCQ video from your class questions or upload a local video.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {classVideos.map((vid) => {
                  const isPlaying = activeVideo?.id === vid.id;
                  return (
                    <div
                      key={vid.id}
                      className={`glass-card rounded-2xl overflow-hidden flex flex-col justify-between transition-all ${
                        isPlaying ? 'ring-2 ring-blue-500/60' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handlePlayVideo(vid)}
                        className="group relative h-36 w-full bg-gradient-to-br from-slate-900 via-[#152459] to-[#41177d] text-left overflow-hidden focus:outline-none"
                      >
                        {vid.thumbnailUrl && (
                          <img
                            src={vid.thumbnailUrl}
                            alt={vid.title}
                            referrerPolicy="no-referrer"
                            className="absolute inset-0 w-full h-full object-cover opacity-85 group-hover:scale-105 transition-transform duration-300"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent" />
                        <div className="relative z-10 h-full p-4 flex flex-col justify-between">
                          <span className="self-start text-[11px] font-semibold text-sky-300 bg-slate-950/60 px-2.5 py-1 rounded-lg border border-white/10">
                            {vid.sourceLabel}
                          </span>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-bold text-white line-clamp-2">{vid.title}</span>
                            <span className="w-9 h-9 rounded-xl bg-blue-600/90 group-hover:bg-blue-500 text-white flex items-center justify-center shrink-0 shadow-md">
                              <Play className="w-4 h-4" />
                            </span>
                          </div>
                        </div>
                      </button>

                      <div className="p-3.5 flex items-center justify-between gap-2 border-t border-slate-200/70 dark:border-slate-800/80">
                        <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {vid.subjectLabel || selectedClass.name}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handlePlayVideo(vid)}
                            className="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline"
                          >
                            {isPlaying ? 'Playing' : 'Watch'}
                          </button>
                          {vid.localRecord && (
                            <button
                              type="button"
                              onClick={() => handleDeleteLocalVideo(vid.localRecord!.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                              aria-label="Delete saved video"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
        </section>
      )}

      {/* TAB 4: PDF (Full Class / Subject / Chapter PDF with/without Answers) */}
      {activeTab === 'pdf' && (
        <section className="space-y-5">
          <div className="glass-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                {selectedClass.name} PDF Export
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Hindi + English Devanagari PDF · Footer: Developer: EZAAN
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => updateSettings({ pdfIncludeAnswers: !store.settings.pdfIncludeAnswers })}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap ${
                  store.settings.pdfIncludeAnswers
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                }`}
              >
                {store.settings.pdfIncludeAnswers ? 'With Answers: ON' : 'Questions Only'}
              </button>

              <button
                type="button"
                disabled={classQuestions.length === 0 || downloadingPdfKey !== null}
                onClick={() => handleDownloadPdf('tab-class-all', classQuestions)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg disabled:opacity-45 whitespace-nowrap"
              >
                {downloadingPdfKey === 'tab-class-all' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                Download Full Class PDF ({classQuestions.length})
              </button>
            </div>
          </div>

          {classQuestions.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No questions added for {selectedClass.name} yet.
            </div>
          ) : (
            <>
              {subjectGroups.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                    By Subject
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {subjectGroups.map(({ subject, questions }) => (
                      <div key={subject.id} className="glass-card rounded-2xl p-4 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {subject.name}
                          </h4>
                          <p className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                            {questions.length} Qs
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={questions.length === 0 || downloadingPdfKey !== null}
                          onClick={() => handleDownloadPdf(`pdf-sub-${subject.id}`, questions, subject.name)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/25 disabled:opacity-45 whitespace-nowrap shrink-0"
                        >
                          {downloadingPdfKey === `pdf-sub-${subject.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          Download
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {chapterBuckets.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                    By Chapter
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {chapterBuckets.map((bucket) => (
                      <div key={bucket.key} className="glass-card rounded-2xl p-4 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold text-blue-600 dark:text-sky-400 truncate">
                            {bucket.subjectName}
                          </p>
                          <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {bucket.chapterName}
                          </h4>
                          <p className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                            {bucket.questions.length} Qs
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={bucket.questions.length === 0 || downloadingPdfKey !== null}
                          onClick={() =>
                            handleDownloadPdf(
                              `pdf-ch-${bucket.key}`,
                              bucket.questions,
                              `${bucket.subjectName} — ${bucket.chapterName}`
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-45 whitespace-nowrap shrink-0"
                        >
                          {downloadingPdfKey === `pdf-ch-${bucket.key}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          Chapter PDF
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
};
