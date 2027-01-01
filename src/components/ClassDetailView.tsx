import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Clock,
  Download,
  ExternalLink,
  Film,
  Layers,
  Loader2,
  Play,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Video as VideoIcon,
  X,
  Zap,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { CLASS_GRADIENTS, doesItemMatchClass } from '../data/seedClasses';
import type { AppView, CustomTestSet, Question, Subject, TestMode, VideoItem } from '../types';
import { generateClassPdfDownload } from '../utils/classPdfGenerator';
import { createTestSession, SUBJECT_COLOR_CLASSES } from '../utils/testHelpers';
import {
  deleteVideoFromDb,
  formatBytes,
  listVideosFromDb,
  saveVideoToDb,
  type StoredVideoRecord,
} from '../utils/videoDb';

interface ClassDetailViewProps {
  classId: string;
  onNavigate: (view: AppView) => void;
  onConfigureTest: (options: { classId?: string; subjectId?: string }) => void;
  onGenerateVideo: (classId: string) => void;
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
  localRecord?: StoredVideoRecord;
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

export const ClassDetailView: React.FC<ClassDetailViewProps> = ({
  classId,
  onNavigate,
  onConfigureTest,
  onGenerateVideo,
}) => {
  const { store, startSession, updateSettings, pushToast } = useStore();
  const [selectedMode, setSelectedMode] = useState<TestMode>(store.settings.defaultMode);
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
    return store.banners.filter((b) => b.visible !== false && doesItemMatchClass(b, selectedClass));
  }, [store.banners, selectedClass]);

  const classQuestions = useMemo(() => {
    if (!selectedClass) return [];
    return store.questions.filter((q) => doesItemMatchClass(q, selectedClass));
  }, [store.questions, selectedClass]);

  const classTestSets = useMemo(() => {
    if (!selectedClass) return [];
    return store.customTestSets.filter((ts) => doesItemMatchClass(ts, selectedClass));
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
        localRecord: r,
      });
    });

    return items;
  }, [store.videos, localVideos, selectedClass]);

  const subjectGroups = useMemo(() => {
    const groups = new Map<
      string,
      { subject: Subject; questions: Question[]; chapters: Map<string, Question[]> }
    >();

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

  const handleDownloadPdf = async (
    key: string,
    questionsPool: Question[],
    subjectName?: string,
    isStarterFallback = false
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
        isStarterFallback,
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
  const pdfPool = classQuestions.length > 0 ? classQuestions : store.questions.slice(0, 25);
  const pdfIsStarter = classQuestions.length === 0;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Top Navigation & Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-400 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          All Classes
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => updateSettings({ pdfIncludeAnswers: !store.settings.pdfIncludeAnswers })}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap ${
              store.settings.pdfIncludeAnswers
                ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                : 'bg-white dark:bg-slate-900/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
            title="Toggle answers inside downloaded PDFs"
          >
            PDF: {store.settings.pdfIncludeAnswers ? 'With Answers' : 'Questions Only'}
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
      </div>

      {/* Class-Specific Banners (only banners matching this class) */}
      {classBanners.length > 0 && (
        <section className="grid grid-cols-1 gap-3">
          {classBanners.map((banner) => {
            const safeLink = getSafeHttpUrl(banner.linkUrl);
            const hasImg = Boolean(banner.imageUrl);
            const cardBody = (
              <div className="relative rounded-2xl overflow-hidden border border-blue-500/25 shadow-md min-h-[120px] flex items-end">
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
                      {selectedClass.name} Notice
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
        <div className="absolute inset-0 bg-gradient-to-r from-[#04091a]/92 via-[#071029]/78 to-[#071029]/50" />

        <div className="relative z-10 p-5 sm:p-8 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
              {selectedClass.description || 'Class Question Bank'}
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              {selectedClass.name}
            </h1>
            <p className="text-xs sm:text-sm font-mono-num text-slate-200/90">
              {classQuestions.length} question{classQuestions.length === 1 ? '' : 's'} ·{' '}
              {subjectGroups.length} subject{subjectGroups.length === 1 ? '' : 's'}
              {store.settings.showVideosInClass && classVideos.length > 0
                ? ` · ${classVideos.length} video${classVideos.length === 1 ? '' : 's'}`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {classQuestions.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  launchQuestions(`${selectedClass.name} — Full Bank`, 'all', classQuestions)
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg shadow-lg shadow-blue-600/25 transition-all whitespace-nowrap"
              >
                <Play className="w-4 h-4" />
                Start {selectedMode === 'exam' ? 'Exam' : 'Practice'} ({classQuestions.length})
              </button>
            )}

            <button
              type="button"
              disabled={downloadingPdfKey !== null}
              onClick={() => handleDownloadPdf('class-all', pdfPool, undefined, pdfIsStarter)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-60 border border-emerald-400/30 transition-colors whitespace-nowrap"
            >
              {downloadingPdfKey === 'class-all' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              {pdfIsStarter ? 'Starter PDF' : 'Download PDF'}
            </button>

            <button
              type="button"
              onClick={() => onGenerateVideo(selectedClass.id)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-purple-600/85 hover:bg-purple-500 border border-purple-400/30 transition-colors whitespace-nowrap"
            >
              <Film className="w-4 h-4" />
              Generate Video
            </button>

            <button
              type="button"
              onClick={() => onConfigureTest({ classId: selectedClass.id })}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium text-white bg-white/12 hover:bg-white/20 backdrop-blur-sm border border-white/20 transition-colors whitespace-nowrap"
            >
              <SlidersHorizontal className="w-4 h-4" />
              Custom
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
        <section className="glass-card rounded-2xl p-6 sm:p-10 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-500/12 text-blue-600 dark:text-sky-400 flex items-center justify-center">
            <Layers className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              No questions added for {selectedClass.name} yet
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Practice or download the mixed starter bank, or create new questions with AI.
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
              disabled={downloadingPdfKey !== null}
              onClick={() => handleDownloadPdf('starter-fallback', store.questions.slice(0, 25), 'Mixed Starter', true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60 transition-colors"
            >
              {downloadingPdfKey === 'starter-fallback' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              Starter PDF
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
              const pdfKey = `sub-${subject.id}`;
              return (
                <div key={subject.id} className="glass-card rounded-2xl p-5 space-y-4 flex flex-col justify-between">
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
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

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={questions.length === 0 || downloadingPdfKey !== null}
                          onClick={() => handleDownloadPdf(pdfKey, questions, subject.name)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-600/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/20 disabled:opacity-45 transition-colors whitespace-nowrap"
                          title={`Download ${subject.name} PDF`}
                        >
                          {downloadingPdfKey === pdfKey ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          PDF
                        </button>
                        <button
                          type="button"
                          disabled={questions.length === 0}
                          onClick={() =>
                            launchQuestions(`${selectedClass.name} — ${subject.name}`, subject.id, questions)
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg disabled:opacity-45 transition-colors whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Start All
                        </button>
                      </div>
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

      {/* Class Videos Section (controlled by Settings -> showVideosInClass) */}
      {store.settings.showVideosInClass && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <VideoIcon className="w-5 h-5 text-purple-500" />
                Videos for {selectedClass.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Live class library & videos saved on this device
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
                Upload Video
              </button>
              <button
                type="button"
                onClick={() => onGenerateVideo(selectedClass.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg transition-colors whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                Create MCQ Video
              </button>
            </div>
          </div>

          {/* Inline Active Video Player */}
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

          {classVideos.length === 0 ? (
            <div className="glass-card rounded-2xl p-6 text-center space-y-3">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No videos added for {selectedClass.name} yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload a video from your device or generate an MCQ study video right now.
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
                            title="Delete saved video"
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
          )}
        </section>
      )}
    </div>
  );
};
