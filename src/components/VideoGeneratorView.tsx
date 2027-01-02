import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Music,
  Play,
  RectangleHorizontal,
  RectangleVertical,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Question } from '../types';
import { stopSpeaking } from '../utils/audio';
import { doesItemMatchClass } from '../utils/classHelpers';
import { uid } from '../utils/crypto';
import { OPTION_LETTERS } from '../utils/testHelpers';
import {
  fetchGeminiCharonClipCached,
  playSoftCueChime,
  runTasksWithConcurrency,
  startBackgroundMusicPad,
  type DecodedClip,
} from '../utils/videoAudio';
import {
  deleteVideoFromDb,
  formatBytes,
  listVideosFromDb,
  saveVideoToDb,
  type StoredVideoRecord,
} from '../utils/videoDb';

interface VideoGeneratorViewProps {
  initialClassId?: string;
}

type AspectMode = '9:16' | '16:9';
type CountChoice = '3' | '10' | '20' | 'custom' | 'all';

const PART_SIZE = 20;
const FONT_STACK = "'Noto Sans Devanagari', 'Inter', system-ui, sans-serif";

function pickRecorderMimeType(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { mimeType: 'video/webm', ext: 'webm' };
  }
  const candidates: Array<{ mime: string; ext: 'mp4' | 'webm' }> = [
    { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mime)) {
      return { mimeType: c.mime, ext: c.ext };
    }
  }
  return { mimeType: '', ext: 'webm' };
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  font: string
): string[] {
  ctx.font = font;
  const words = (text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxW) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#04091a');
  bg.addColorStop(0.55, '#0b1636');
  bg.addColorStop(1, '#1e1042');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle ambient glow circles
  const g1 = ctx.createRadialGradient(w * 0.2, h * 0.12, 10, w * 0.2, h * 0.12, w * 0.6);
  g1.addColorStop(0, 'rgba(56, 189, 248, 0.2)');
  g1.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, w, h);

  const g2 = ctx.createRadialGradient(w * 0.85, h * 0.88, 10, w * 0.85, h * 0.88, w * 0.65);
  g2.addColorStop(0, 'rgba(139, 92, 246, 0.22)');
  g2.addColorStop(1, 'rgba(139, 92, 246, 0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, w, h);
}

function drawCaptionBar(ctx: CanvasRenderingContext2D, w: number, h: number, caption: string, vertical: boolean) {
  if (!caption) return;
  const padX = vertical ? 36 : 72;
  const font = vertical ? `600 22px ${FONT_STACK}` : `600 22px ${FONT_STACK}`;
  const lines = wrapCanvasLines(ctx, caption, w - padX * 2 - 36, font).slice(0, 2);
  const boxH = lines.length * 30 + 22;
  const y = h - boxH - (vertical ? 44 : 26);

  roundRect(ctx, padX, y, w - padX * 2, boxH, 14);
  ctx.fillStyle = 'rgba(2, 6, 23, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#f8fafc';
  ctx.font = font;
  lines.forEach((line, i) => {
    const tw = ctx.measureText(line).width;
    ctx.fillText(line, (w - tw) / 2, y + 11 + i * 30);
  });
}

function drawTitleScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  info: { className: string; subjectName: string; partLabel: string; count: number }
) {
  drawBackdrop(ctx, w, h);
  const vertical = h > w;
  ctx.textBaseline = 'top';

  const brand = 'SMART TEST AI';
  ctx.font = `800 ${vertical ? 44 : 52}px ${FONT_STACK}`;
  const bw = ctx.measureText(brand).width;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(brand, (w - bw) / 2, vertical ? h * 0.28 : h * 0.22);

  const sub = 'Learn  •  Practice  •  Test  •  Improve';
  ctx.font = `600 ${vertical ? 20 : 22}px ${FONT_STACK}`;
  ctx.fillStyle = '#cbd5e1';
  const sw = ctx.measureText(sub).width;
  ctx.fillText(sub, (w - sw) / 2, (vertical ? h * 0.28 : h * 0.22) + (vertical ? 64 : 72));

  const cardW = w - (vertical ? 72 : 240);
  const cardX = (w - cardW) / 2;
  const cardY = vertical ? h * 0.43 : h * 0.44;
  const cardH = vertical ? 240 : 200;

  roundRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(99, 102, 241, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = `800 ${vertical ? 32 : 34}px ${FONT_STACK}`;
  ctx.fillStyle = '#ffffff';
  const titleLines = wrapCanvasLines(ctx, `${info.className} • ${info.subjectName}`, cardW - 48, ctx.font).slice(0, 2);
  titleLines.forEach((l, i) => {
    const lw = ctx.measureText(l).width;
    ctx.fillText(l, (w - lw) / 2, cardY + 34 + i * 44);
  });

  ctx.font = `600 ${vertical ? 22 : 24}px ${FONT_STACK}`;
  ctx.fillStyle = '#a5b4fc';
  const meta = `${info.partLabel}  •  ${info.count} MCQs`;
  const mw = ctx.measureText(meta).width;
  ctx.fillText(meta, (w - mw) / 2, cardY + cardH - 58);

  drawCaptionBar(ctx, w, h, `${info.className} ${info.subjectName} — ${info.count} महत्वपूर्ण प्रश्न`, vertical);
}

function drawEndScene(ctx: CanvasRenderingContext2D, w: number, h: number) {
  drawBackdrop(ctx, w, h);
  const vertical = h > w;
  ctx.textBaseline = 'top';

  const heading = 'Practice Complete!';
  ctx.font = `800 ${vertical ? 42 : 48}px ${FONT_STACK}`;
  ctx.fillStyle = '#10b981';
  const hw = ctx.measureText(heading).width;
  ctx.fillText(heading, (w - hw) / 2, h * 0.3);

  const sub = 'SMART TEST AI — Learn • Practice • Test • Improve';
  ctx.font = `600 ${vertical ? 20 : 24}px ${FONT_STACK}`;
  ctx.fillStyle = '#e2e8f0';
  const sw = ctx.measureText(sub).width;
  ctx.fillText(sub, (w - sw) / 2, h * 0.42);

  const devText = 'Developer: EZAAN';
  ctx.font = `800 ${vertical ? 28 : 32}px ${FONT_STACK}`;
  const dw = ctx.measureText(devText).width;
  const pillW = dw + 64;
  const pillX = (w - pillW) / 2;
  const pillY = h * 0.54;
  roundRect(ctx, pillX, pillY, pillW, 66, 18);
  ctx.fillStyle = 'rgba(37, 99, 235, 0.25)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#38bdf8';
  ctx.fillText(devText, (w - dw) / 2, pillY + 17);
}

const CANVAS_OPT_THEMES = [
  { bg: 'rgba(37, 99, 235, 0.22)', border: '#3b82f6', badge: '#2563eb' }, // A Blue
  { bg: 'rgba(147, 51, 234, 0.22)', border: '#a855f7', badge: '#9333ea' }, // B Purple
  { bg: 'rgba(8, 145, 178, 0.22)', border: '#06b6d4', badge: '#0891b2' }, // C Cyan
  { bg: 'rgba(217, 119, 6, 0.22)', border: '#f59e0b', badge: '#d97706' }, // D Amber
];

function drawQuestionScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  params: {
    q: Question;
    index: number;
    total: number;
    phase: 'question' | 'options' | 'answer';
    visibleOptionsCount: number;
    caption: string;
  }
) {
  drawBackdrop(ctx, w, h);
  const vertical = h > w;
  const padX = vertical ? 36 : 64;
  const contentW = w - padX * 2;
  ctx.textBaseline = 'top';

  // Top progress header
  ctx.font = `700 20px ${FONT_STACK}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(`SMART TEST AI  •  Q${params.index + 1}/${params.total}`, padX, 28);

  const chap = params.q.chapter || 'General';
  ctx.font = `600 18px ${FONT_STACK}`;
  ctx.fillStyle = '#94a3b8';
  const chapW = ctx.measureText(chap).width;
  ctx.fillText(chap, w - padX - Math.min(chapW, contentW * 0.45), 30);

  // Progress bar
  const barY = 64;
  roundRect(ctx, padX, barY, contentW, 8, 4);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.fill();
  const fillW = Math.max(16, (contentW * (params.index + 1)) / params.total);
  roundRect(ctx, padX, barY, fillW, 8, 4);
  ctx.fillStyle = '#38bdf8';
  ctx.fill();

  // Distinct Question Box (High-contrast Indigo-Slate card, completely distinct from option palettes)
  const qFont = vertical ? `700 29px ${FONT_STACK}` : `700 28px ${FONT_STACK}`;
  const qLines = wrapCanvasLines(ctx, `Q${params.index + 1}. ${params.q.text}`, contentW - 44, qFont).slice(
    0,
    vertical ? 6 : 3
  );
  const lineH = vertical ? 40 : 38;
  const qBoxH = qLines.length * lineH + 36;
  const qBoxY = 88;

  roundRect(ctx, padX, qBoxY, contentW, qBoxH, 18);
  ctx.fillStyle = '#111d42';
  ctx.fill();
  ctx.strokeStyle = '#60a5fa';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = qFont;
  qLines.forEach((line, i) => {
    ctx.fillText(line, padX + 22, qBoxY + 18 + i * lineH);
  });

  // Options Area
  let curY = qBoxY + qBoxH + (vertical ? 26 : 20);
  const optFont = vertical ? `600 24px ${FONT_STACK}` : `600 21px ${FONT_STACK}`;

  const renderOption = (oi: number, x: number, y: number, boxW: number): number => {
    const optText = params.q.options[oi] || '—';
    const lines = wrapCanvasLines(ctx, optText, boxW - 86, optFont).slice(0, vertical ? 2 : 2);
    const boxH = Math.max(vertical ? 76 : 66, lines.length * (vertical ? 32 : 28) + 26);

    const isAnswerPhase = params.phase === 'answer';
    const isCorrect = params.q.correctIndex === oi && !params.q.needsVerify;
    const theme = CANVAS_OPT_THEMES[oi];

    roundRect(ctx, x, y, boxW, boxH, 16);
    if (isAnswerPhase && isCorrect) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.34)';
      ctx.fill();
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 3;
      ctx.stroke();
    } else if (isAnswerPhase) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else {
      ctx.fillStyle = theme.bg;
      ctx.fill();
      ctx.strokeStyle = theme.border;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Badge A/B/C/D
    roundRect(ctx, x + 14, y + (boxH - 42) / 2, 42, 42, 10);
    ctx.fillStyle = isAnswerPhase && isCorrect ? '#059669' : isAnswerPhase ? '#334155' : theme.badge;
    ctx.fill();

    ctx.font = `800 21px ${FONT_STACK}`;
    ctx.fillStyle = '#ffffff';
    const letter = OPTION_LETTERS[oi];
    const lw = ctx.measureText(letter).width;
    ctx.fillText(letter, x + 14 + (42 - lw) / 2, y + (boxH - 42) / 2 + 10);

    ctx.font = optFont;
    ctx.fillStyle = isAnswerPhase && !isCorrect ? '#94a3b8' : '#f8fafc';
    const textStartY = y + (boxH - lines.length * (vertical ? 32 : 28)) / 2;
    lines.forEach((l, li) => {
      ctx.fillText(l, x + 70, textStartY + li * (vertical ? 32 : 28));
    });

    return boxH;
  };

  if (vertical) {
    for (let oi = 0; oi < params.visibleOptionsCount; oi++) {
      const usedH = renderOption(oi, padX, curY, contentW);
      curY += usedH + 14;
    }
  } else {
    // 2x2 grid in 16:9 horizontal mode
    const gap = 18;
    const colW = (contentW - gap) / 2;
    let row0H = 0;
    for (let oi = 0; oi < Math.min(2, params.visibleOptionsCount); oi++) {
      const ox = padX + oi * (colW + gap);
      const hUsed = renderOption(oi, ox, curY, colW);
      if (hUsed > row0H) row0H = hUsed;
    }
    if (params.visibleOptionsCount > 2) {
      const row1Y = curY + row0H + 14;
      let row1H = 0;
      for (let oi = 2; oi < Math.min(4, params.visibleOptionsCount); oi++) {
        const ox = padX + (oi - 2) * (colW + gap);
        const hUsed = renderOption(oi, ox, row1Y, colW);
        if (hUsed > row1H) row1H = hUsed;
      }
      curY = row1Y + row1H + 14;
    } else {
      curY += row0H + 14;
    }
  }

  // Answer explanation box
  if (params.phase === 'answer' && params.q.explanation) {
    const expFont = `500 ${vertical ? 20 : 18}px ${FONT_STACK}`;
    const expLines = wrapCanvasLines(ctx, `व्याख्या / Explanation: ${params.q.explanation}`, contentW - 36, expFont).slice(
      0,
      vertical ? 3 : 2
    );
    const expH = expLines.length * 26 + 22;
    if (curY + expH < h - 120) {
      roundRect(ctx, padX, curY + 6, contentW, expH, 14);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = expFont;
      ctx.fillStyle = '#d1fae5';
      expLines.forEach((l, i) => {
        ctx.fillText(l, padX + 18, curY + 17 + i * 26);
      });
    }
  }

  drawCaptionBar(ctx, w, h, params.caption, vertical);
}

export const VideoGeneratorView: React.FC<VideoGeneratorViewProps> = ({ initialClassId }) => {
  const { store, selectedClassId, aiStatus, updateSettings, pushToast } = useStore();

  const [classId, setClassId] = useState<string>(initialClassId && initialClassId !== 'all' ? initialClassId : selectedClassId || 'all');
  const [subjectId, setSubjectId] = useState<string>('all');
  const [chapter, setChapter] = useState<string>('all');
  const [countChoice, setCountChoice] = useState<CountChoice>('3');
  const [customCount, setCustomCount] = useState<number>(15);
  const [partIndex, setPartIndex] = useState<number>(0);
  const [aspectRatio, setAspectRatio] = useState<AspectMode>('9:16');

  const [generating, setGenerating] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [activeVoiceLabel, setActiveVoiceLabel] = useState<string>(
    aiStatus.ttsConfigured ? 'Voice: Gemini Charon' : 'Voice: Browser Hindi (fallback)'
  );
  const [lastGenerated, setLastGenerated] = useState<StoredVideoRecord | null>(null);
  const [savedVideos, setSavedVideos] = useState<StoredVideoRecord[]>([]);
  const [playingVideoUrl, setPlayingVideoUrl] = useState<string | null>(null);
  const [playingTitle, setPlayingTitle] = useState<string>('');

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const userChangedClassRef = useRef(false);

  useEffect(() => {
    if (!userChangedClassRef.current && classId === 'all' && selectedClassId) {
      setClassId(selectedClassId);
    }
  }, [selectedClassId, classId]);

  const loadLibrary = useCallback(async () => {
    const items = await listVideosFromDb();
    setSavedVideos(items);
  }, []);

  useEffect(() => {
    loadLibrary();
    return () => {
      stopSpeaking();
    };
  }, [loadLibrary]);

  useEffect(() => {
    if (aiStatus.checked) {
      setActiveVoiceLabel(
        aiStatus.ttsConfigured ? 'Voice: Gemini Charon' : 'Voice: Browser Hindi (fallback)'
      );
    }
  }, [aiStatus.checked, aiStatus.ttsConfigured]);

  const selectedClass = useMemo(
    () => (classId === 'all' ? undefined : store.classes.find((c) => c.id === classId)),
    [store.classes, classId]
  );

  const classQuestions = useMemo(() => {
    if (!selectedClass) return store.questions;
    return store.questions.filter((q) => doesItemMatchClass(q, selectedClass));
  }, [store.questions, selectedClass]);

  const classSubjects = useMemo(() => {
    if (!selectedClass) return store.subjects;
    const ids = new Set(classQuestions.map((q) => q.subjectId));
    store.subjects.forEach((s) => {
      if (doesItemMatchClass(s, selectedClass)) ids.add(s.id);
    });
    return store.subjects.filter((s) => ids.has(s.id));
  }, [selectedClass, classQuestions, store.subjects]);

  const selectedSubject = useMemo(
    () => classSubjects.find((s) => s.id === subjectId),
    [classSubjects, subjectId]
  );

  const availableChapters = useMemo(() => {
    const pool = subjectId === 'all' ? classQuestions : classQuestions.filter((q) => q.subjectId === subjectId);
    const set = new Set<string>();
    pool.forEach((q) => {
      if (q.chapter) set.add(q.chapter);
    });
    return Array.from(set);
  }, [classQuestions, subjectId]);

  const matchingQuestions = useMemo(() => {
    return classQuestions
      .filter((q) => {
        if (subjectId !== 'all' && q.subjectId !== subjectId) return false;
        if (chapter !== 'all' && q.chapter !== chapter) return false;
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [classQuestions, subjectId, chapter]);

  const parts = useMemo(() => {
    if (countChoice !== 'all') {
      const targetN = countChoice === 'custom' ? Math.max(1, customCount) : Number(countChoice);
      const slice = matchingQuestions.slice(0, targetN);
      if (slice.length === 0) return [];
      const chunks: Question[][] = [];
      for (let i = 0; i < slice.length; i += PART_SIZE) {
        chunks.push(slice.slice(i, i + PART_SIZE));
      }
      return chunks;
    }
    const chunks: Question[][] = [];
    for (let i = 0; i < matchingQuestions.length; i += PART_SIZE) {
      chunks.push(matchingQuestions.slice(i, i + PART_SIZE));
    }
    return chunks;
  }, [matchingQuestions, countChoice, customCount]);

  const safePartIndex = partIndex >= parts.length ? 0 : partIndex;
  const activeQuestions = parts[safePartIndex] ?? [];

  const totalStorageBytes = useMemo(
    () => savedVideos.reduce((sum, v) => sum + (v.sizeBytes || 0), 0),
    [savedVideos]
  );

  // Clean up object URL when modal closes
  useEffect(() => {
    return () => {
      if (playingVideoUrl) URL.revokeObjectURL(playingVideoUrl);
    };
  }, [playingVideoUrl]);

  const sleepWithAbort = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException('Cancelled', 'AbortError'));
        return;
      }
      const id = window.setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        window.clearTimeout(id);
        reject(new DOMException('Cancelled', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });

  const handleGenerate = async () => {
    if (activeQuestions.length === 0) {
      pushToast('warning', 'No questions match these filters to build a video.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      pushToast('error', 'Video recording (MediaRecorder) is not supported in this browser.');
      return;
    }

    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const width = aspectRatio === '9:16' ? 720 : 1280;
    const height = aspectRatio === '9:16' ? 1280 : 720;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      await document.fonts.ready;
    } catch {
      // ignore
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setProgressPct(2);
    setProgressLabel('Preparing audio engine & canvas…');
    setLastGenerated(null);

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => undefined);
    }

    // Master WebAudio pipeline: DynamicsCompressor -> GainNode -> MediaStreamAudioDestinationNode
    const compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, audioCtx.currentTime);
    compressor.knee.setValueAtTime(18, audioCtx.currentTime);
    compressor.ratio.setValueAtTime(4, audioCtx.currentTime);
    compressor.attack.setValueAtTime(0.003, audioCtx.currentTime);
    compressor.release.setValueAtTime(0.15, audioCtx.currentTime);

    const masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(0.95, audioCtx.currentTime);
    compressor.connect(masterGain);

    const audioDest = audioCtx.createMediaStreamDestination();
    masterGain.connect(audioDest);

    const classLabel = selectedClass?.name ?? 'All Classes';
    const subjectLabel = selectedSubject?.name ?? 'Mixed Subjects';
    const partLabel = parts.length > 1 ? `Part ${safePartIndex + 1} of ${parts.length}` : 'Question Set';

    let serverTtsWorks = false;
    let musicController: { stop: () => void } | null = null;
    let recorder: MediaRecorder | null = null;
    let canvasStream: MediaStream | null = null;

    try {
      // Probe title clip first, then fetch all Q + Answer Charon audio clips in parallel (with cache)
      const qAudioClips: Array<{ qClip: DecodedClip | null; ansClip: DecodedClip | null }> = [];
      let detectedVoiceLabel = 'Voice: Browser Hindi (fallback)';

      setProgressLabel('Checking Gemini Charon voiceover…');
      const titleSpeechText = `${classLabel} ${subjectLabel}. ${activeQuestions.length} महत्वपूर्ण प्रश्न।`;
      const titleRes = await fetchGeminiCharonClipCached(
        audioCtx,
        titleSpeechText,
        activeQuestions[0]?.language || 'Hindi',
        controller.signal
      );

      serverTtsWorks = titleRes.serverAvailable;
      if (serverTtsWorks) {
        detectedVoiceLabel = 'Voice: Gemini Charon';
        setActiveVoiceLabel('Voice: Gemini Charon');

        const tasks = activeQuestions.map((q, i) => async () => {
          const qTextToSpeak = `प्रश्न ${i + 1}. ${q.text} विकल्प A, ${q.options[0]}. विकल्प B, ${q.options[1]}. विकल्प C, ${q.options[2]}. विकल्प D, ${q.options[3]}.`;
          const ansLetter = q.correctIndex >= 0 ? OPTION_LETTERS[q.correctIndex] : '';
          const ansText =
            q.correctIndex >= 0 && !q.needsVerify
              ? `सही उत्तर है विकल्प ${ansLetter}, ${q.options[q.correctIndex]}. ${q.explanation || ''}`
              : `कृपया उत्तर सत्यापित करें। ${q.explanation || ''}`;

          const [qClipRes, ansClipRes] = await Promise.all([
            fetchGeminiCharonClipCached(audioCtx, qTextToSpeak, q.language, controller.signal),
            fetchGeminiCharonClipCached(audioCtx, ansText, q.language, controller.signal),
          ]);
          return { qClip: qClipRes.clip, ansClip: ansClipRes.clip };
        });

        setProgressLabel(`Fetching Charon voiceovers (parallel cache)…`);
        const parallelResults = await runTasksWithConcurrency(tasks, 4, controller.signal, (done, total) => {
          setProgressLabel(`Preparing Charon voice ${done}/${total}…`);
          setProgressPct(Math.round(5 + (done / total) * 35));
        });
        qAudioClips.push(...parallelResults);
      } else {
        detectedVoiceLabel = 'No embedded voice on static hosting — captions included';
        setActiveVoiceLabel('Voice: Browser Hindi (fallback) · Captions only');
      }

      if (store.settings.backgroundMusicEnabled) {
        musicController = startBackgroundMusicPad(audioCtx, masterGain, 0.055);
      }

      // Start combined Canvas + Audio MediaRecorder
      canvasStream = canvas.captureStream(30);
      const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
      const audioTracks = audioDest.stream.getAudioTracks();
      if (audioTracks.length > 0 && (serverTtsWorks || store.settings.backgroundMusicEnabled || store.settings.soundEnabled)) {
        tracks.push(...audioTracks);
      }
      const combinedStream = new MediaStream(tracks);
      const { mimeType, ext } = pickRecorderMimeType();
      const recordedChunks: BlobPart[] = [];

      recorder = mimeType
        ? new MediaRecorder(combinedStream, { mimeType, videoBitsPerSecond: 2_600_000 })
        : new MediaRecorder(combinedStream);

      const stoppedPromise = new Promise<Blob>((resolve) => {
        recorder!.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
        };
        recorder!.onstop = () => {
          resolve(new Blob(recordedChunks, { type: mimeType || `video/${ext}` }));
        };
      });

      recorder.start(250);
      const startedMs = performance.now();

      const playDecodedBuffer = (clip: DecodedClip | null) => {
        if (!clip) return;
        const src = audioCtx.createBufferSource();
        src.buffer = clip.buffer;
        src.connect(compressor);
        src.start();
      };

      // 1. Title Scene
      setProgressLabel('Rendering Title Scene…');
      setProgressPct(42);
      drawTitleScene(ctx, width, height, {
        className: classLabel,
        subjectName: subjectLabel,
        partLabel,
        count: activeQuestions.length,
      });
      if (titleRes.clip) playDecodedBuffer(titleRes.clip);
      const titleDurMs = titleRes.clip ? Math.max(2200, Math.round(titleRes.clip.durationSec * 1000) + 350) : 2400;
      await sleepWithAbort(titleDurMs, controller.signal);

      // 2. Question Scenes
      for (let i = 0; i < activeQuestions.length; i++) {
        const q = activeQuestions[i];
        const clips = qAudioClips[i];
        const basePct = 45 + (i / activeQuestions.length) * 50;
        setProgressLabel(`Recording Question ${i + 1} of ${activeQuestions.length}…`);
        setProgressPct(Math.round(basePct));

        if (!serverTtsWorks && store.settings.soundEnabled) {
          playSoftCueChime(audioCtx, compressor, 'question');
        }
        if (clips?.qClip) playDecodedBuffer(clips.qClip);

        const qAudioMs = clips?.qClip ? Math.max(3600, Math.round(clips.qClip.durationSec * 1000) + 300) : 4400;
        const questionLeadMs = Math.min(1200, Math.round(qAudioMs * 0.25));
        const optionsWaitMs = Math.max(2000, qAudioMs - questionLeadMs);

        // Phase A: Question appears
        drawQuestionScene(ctx, width, height, {
          q,
          index: i,
          total: activeQuestions.length,
          phase: 'question',
          visibleOptionsCount: 0,
          caption: q.text,
        });
        await sleepWithAbort(questionLeadMs, controller.signal);

        // Phase B: Options A-D step in smoothly
        const perOptMs = Math.max(350, Math.floor(optionsWaitMs / 4));
        for (let optStep = 1; optStep <= 4; optStep++) {
          drawQuestionScene(ctx, width, height, {
            q,
            index: i,
            total: activeQuestions.length,
            phase: 'options',
            visibleOptionsCount: optStep,
            caption: `${OPTION_LETTERS[optStep - 1]}) ${q.options[optStep - 1] || ''}`,
          });
          await sleepWithAbort(perOptMs, controller.signal);
        }

        // Phase C: Correct Answer Highlight + Explanation
        if (!serverTtsWorks && store.settings.soundEnabled) {
          playSoftCueChime(audioCtx, compressor, 'answer');
        }
        if (clips?.ansClip) playDecodedBuffer(clips.ansClip);

        const ansCaption =
          q.correctIndex >= 0 && !q.needsVerify
            ? `सही उत्तर: ${OPTION_LETTERS[q.correctIndex]}) ${q.options[q.correctIndex]}`
            : 'Verify Answer Manually';

        drawQuestionScene(ctx, width, height, {
          q,
          index: i,
          total: activeQuestions.length,
          phase: 'answer',
          visibleOptionsCount: 4,
          caption: ansCaption,
        });
        const ansDurMs = clips?.ansClip ? Math.max(2600, Math.round(clips.ansClip.durationSec * 1000) + 450) : 2800;
        await sleepWithAbort(ansDurMs, controller.signal);
      }

      // 3. End Scene ("Developer: EZAAN")
      setProgressLabel('Rendering Closing Scene…');
      setProgressPct(97);
      drawEndScene(ctx, width, height);
      await sleepWithAbort(2200, controller.signal);

      musicController?.stop();
      recorder.stop();
      const blob = await stoppedPromise;
      const durationSec = Math.max(1, Math.round((performance.now() - startedMs) / 1000));

      const record: StoredVideoRecord = {
        id: uid('vid'),
        title: `${classLabel} — ${subjectLabel}${parts.length > 1 ? ` (${partLabel})` : ''}`,
        className: selectedClass?.name,
        classId: selectedClass?.id,
        subject: subjectLabel,
        chapter: chapter === 'all' ? undefined : chapter,
        partLabel,
        aspectRatio,
        mimeType: blob.type || `video/${ext}`,
        sizeBytes: blob.size,
        durationSec,
        voiceLabel: detectedVoiceLabel,
        sourceType: 'generated',
        blob,
        createdAt: Date.now(),
      };

      await saveVideoToDb(record);
      await loadLibrary();
      setLastGenerated(record);
      setProgressPct(100);
      setProgressLabel('Video ready!');
      pushToast('success', 'Video generated and saved to your local library.');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        pushToast('info', 'Video generation cancelled.');
      } else {
        pushToast('error', err instanceof Error ? err.message : 'Failed to generate video.');
      }
    } finally {
      musicController?.stop();
      try {
        if (recorder && recorder.state !== 'inactive') recorder.stop();
      } catch {
        // ignore
      }
      canvasStream?.getTracks().forEach((t) => t.stop());
      audioCtx.close().catch(() => undefined);
      abortRef.current = null;
      setGenerating(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleDownloadRecord = (rec: StoredVideoRecord) => {
    const ext = rec.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const url = URL.createObjectURL(rec.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rec.title.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]+/g, '-').slice(0, 50)}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handlePlayRecord = (rec: StoredVideoRecord) => {
    if (playingVideoUrl) URL.revokeObjectURL(playingVideoUrl);
    setPlayingVideoUrl(URL.createObjectURL(rec.blob));
    setPlayingTitle(rec.title);
  };

  const handleUploadLocalVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      pushToast('warning', 'Please select a valid MP4 or WebM video file.');
      return;
    }
    const rec: StoredVideoRecord = {
      id: uid('upv'),
      title: file.name.replace(/\.[^.]+$/, ''),
      className: selectedClass?.name,
      classId: selectedClass?.id,
      subject: selectedSubject?.name,
      aspectRatio: '16:9',
      mimeType: file.type,
      sizeBytes: file.size,
      durationSec: 0,
      voiceLabel: 'Uploaded Video File',
      sourceType: 'uploaded',
      blob: file,
      createdAt: Date.now(),
    };
    await saveVideoToDb(rec);
    await loadLibrary();
    pushToast('success', 'Video saved to local IndexedDB library.');
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Question Video Generator
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Create 720p Vertical (9:16) or Horizontal (16:9) MCQ videos in your browser.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 self-start">
          <Volume2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
          <span className="truncate">{activeVoiceLabel}</span>
        </div>
      </div>

      {!aiStatus.ttsConfigured && (
        <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/25 flex items-start gap-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>
            <strong>No embedded voice on static hosting — captions included.</strong> Server Gemini Charon TTS is active when running with a backend Gemini key; on static hosting, downloadable videos use timed scenes, synchronized Hindi/English captions, and optional background music.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Controls */}
        <div className="lg:col-span-7 glass-card rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Class
              </label>
              <select
                disabled={generating}
                value={classId}
                onChange={(e) => {
                  userChangedClassRef.current = true;
                  setClassId(e.target.value);
                  setSubjectId('all');
                  setChapter('all');
                  setPartIndex(0);
                }}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
              >
                <option value="all">All Classes</option>
                {store.classes.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Subject
              </label>
              <select
                disabled={generating}
                value={subjectId}
                onChange={(e) => {
                  setSubjectId(e.target.value);
                  setChapter('all');
                  setPartIndex(0);
                }}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
              >
                <option value="all">All Subjects</option>
                {classSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Chapter
              </label>
              <select
                disabled={generating}
                value={chapter}
                onChange={(e) => {
                  setChapter(e.target.value);
                  setPartIndex(0);
                }}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
              >
                <option value="all">All Chapters</option>
                {availableChapters.map((ch) => (
                  <option key={ch} value={ch}>
                    {ch}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Count + Auto-split parts */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Questions ({matchingQuestions.length} available)
              </label>
              <div className="grid grid-cols-5 gap-1.5">
                {([
                  { id: '3', label: '3 Test' },
                  { id: '10', label: '10' },
                  { id: '20', label: '20' },
                  { id: 'custom', label: 'Custom' },
                  { id: 'all', label: 'All' },
                ] as const).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={generating}
                    onClick={() => {
                      setCountChoice(item.id);
                      setPartIndex(0);
                    }}
                    className={`py-2 px-1 rounded-xl text-xs font-semibold border transition-colors ${
                      countChoice === item.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {countChoice === 'custom' && (
                <div className="mt-2 flex items-center gap-2">
                  <label className="text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    Custom count:
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(200, matchingQuestions.length)}
                    disabled={generating}
                    value={customCount}
                    onChange={(e) => {
                      setCustomCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)));
                      setPartIndex(0);
                    }}
                    className="w-24 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono-num text-slate-900 dark:text-white"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Aspect Ratio (720p)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => setAspectRatio('9:16')}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                    aspectRatio === '9:16'
                      ? 'bg-purple-600 text-white border-purple-600'
                      : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <RectangleVertical className="w-3.5 h-3.5" />
                  Vertical 9:16
                </button>
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => setAspectRatio('16:9')}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                    aspectRatio === '16:9'
                      ? 'bg-purple-600 text-white border-purple-600'
                      : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <RectangleHorizontal className="w-3.5 h-3.5" />
                  Horizontal 16:9
                </button>
              </div>
            </div>
          </div>

          {parts.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Auto-Split Parts (~{PART_SIZE} Qs per part)
              </label>
              <div className="flex flex-wrap gap-2">
                {parts.map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={generating}
                    onClick={() => setPartIndex(idx)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-mono-num font-semibold border ${
                      safePartIndex === idx
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Part {idx + 1} ({p.length} Qs)
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800">
            <button
              type="button"
              disabled={generating}
              onClick={() => updateSettings({ backgroundMusicEnabled: !store.settings.backgroundMusicEnabled })}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                store.settings.backgroundMusicEnabled
                  ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Music className="w-4 h-4" />
              Background Music: {store.settings.backgroundMusicEnabled ? 'ON' : 'OFF'}
            </button>

            <div className="flex items-center gap-2">
              {generating ? (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-rose-600 hover:bg-rose-500 transition-colors"
                >
                  <Square className="w-4 h-4" />
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  disabled={activeQuestions.length === 0}
                  onClick={handleGenerate}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white brand-gradient-bg disabled:opacity-45 shadow-md shadow-blue-600/20 transition-all"
                >
                  <Film className="w-4 h-4" />
                  Generate Video ({activeQuestions.length} Qs)
                </button>
              )}
            </div>
          </div>

          {generating && (
            <div className="space-y-2 pt-2">
              <div className="flex items-center justify-between text-xs font-mono-num text-slate-600 dark:text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                  {progressLabel}
                </span>
                <span>{progressPct}%</span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full brand-gradient-bg transition-all duration-300" style={{ width: `${progressPct}%` }} />
              </div>
            </div>
          )}

          {lastGenerated && !generating && (
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {lastGenerated.title}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                    {formatBytes(lastGenerated.sizeBytes)} · {lastGenerated.durationSec}s · {lastGenerated.voiceLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDownloadRecord(lastGenerated)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                Fast Download
              </button>
            </div>
          )}
        </div>

        {/* Live Canvas Preview Stage */}
        <div className="lg:col-span-5 glass-card rounded-2xl p-5 flex flex-col items-center justify-center gap-3">
          <div className="w-full flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold">Render Stage ({aspectRatio})</span>
            <span className="font-mono-num">{aspectRatio === '9:16' ? '720×1280' : '1280×720'}</span>
          </div>
          <div className="w-full flex items-center justify-center bg-slate-950 rounded-xl overflow-hidden border border-slate-800 p-2">
            <canvas
              ref={previewCanvasRef}
              width={aspectRatio === '9:16' ? 720 : 1280}
              height={aspectRatio === '9:16' ? 1280 : 720}
              className={`max-w-full rounded-lg bg-[#050914] ${
                aspectRatio === '9:16' ? 'max-h-[340px] w-auto' : 'w-full h-auto max-h-[260px]'
              }`}
            />
          </div>
        </div>
      </div>

      {/* Inline Video Player when watching a saved video */}
      {playingVideoUrl && (
        <div className="glass-card-glow rounded-2xl p-4 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
              Playing: {playingTitle}
            </h3>
            <button
              type="button"
              onClick={() => {
                URL.revokeObjectURL(playingVideoUrl);
                setPlayingVideoUrl(null);
              }}
              className="text-xs font-semibold text-rose-500 hover:underline"
            >
              Close Player
            </button>
          </div>
          <video src={playingVideoUrl} controls autoPlay playsInline className="w-full max-h-[420px] rounded-xl bg-black" />
        </div>
      )}

      {/* Local IndexedDB Video Library */}
      <section className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              Local Video Library ({savedVideos.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
              Saved locally in IndexedDB · Storage used: {formatBytes(totalStorageBytes)}
            </p>
          </div>

          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer transition-colors">
            <Upload className="w-3.5 h-3.5" />
            Upload Video
            <input type="file" accept="video/*" onChange={handleUploadLocalVideo} className="hidden" />
          </label>
        </div>

        {savedVideos.length === 0 ? (
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 text-center py-8">
            No saved videos yet. Generate a quiz video above or upload a local study video.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {savedVideos.map((rec) => (
              <div
                key={rec.id}
                className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">{rec.title}</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num mt-0.5 truncate">
                    {formatBytes(rec.sizeBytes)} · {rec.aspectRatio} ·{' '}
                    {rec.sourceType === 'generated' ? 'Generated Locally' : 'Uploaded Locally'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handlePlayRecord(rec)}
                    className="p-2 rounded-lg bg-blue-600 text-white hover:bg-blue-500"
                    title="Watch video"
                    aria-label="Watch video"
                  >
                    <Play className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadRecord(rec)}
                    className="p-2 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700"
                    title="Download video"
                    aria-label="Download video"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteVideoFromDb(rec.id);
                      await loadLibrary();
                      pushToast('info', 'Video deleted.');
                    }}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-500"
                    title="Delete video"
                    aria-label="Delete video"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
