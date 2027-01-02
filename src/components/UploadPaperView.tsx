import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  FileUp,
  Loader2,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppView, Difficulty, Language, ParsedDraftQuestion, TestMode } from '../types';
import { uid } from '../utils/crypto';
import { extractTextFromAnyPaperFiles, type ExtractionProgress } from '../utils/paperExtractor';
import { detectLanguage, parseBulkText, recomputeDraftIssues } from '../utils/questionParser';
import { createTestSession, OPTION_LETTERS } from '../utils/testHelpers';

interface UploadPaperViewProps {
  onNavigate: (view: AppView) => void;
}

export const UploadPaperView: React.FC<UploadPaperViewProps> = ({ onNavigate }) => {
  const { store, aiStatus, startSession, addQuestionsBulk, pushToast } = useStore();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [ocrLang, setOcrLang] = useState<'eng+hin' | 'eng' | 'hin'>('eng+hin');
  const [extracting, setExtracting] = useState(false);
  const [aiParsing, setAiParsing] = useState(false);
  const [progress, setProgress] = useState<ExtractionProgress | null>(null);
  const [uploadedNames, setUploadedNames] = useState<string[]>([]);
  const [rawText, setRawText] = useState('');
  const [drafts, setDrafts] = useState<ParsedDraftQuestion[]>([]);
  const [subjectId, setSubjectId] = useState<string>(store.subjects[0]?.id ?? 'general');
  const [chapter, setChapter] = useState('Uploaded Paper');
  const [testMode, setTestMode] = useState<TestMode>('practice');
  const [timerMinutes, setTimerMinutes] = useState(20);
  const [paperTitle, setPaperTitle] = useState('Uploaded Question Paper');

  useEffect(() => {
    if (store.subjects.length > 0 && !store.subjects.some((s) => s.id === subjectId)) {
      setSubjectId(store.subjects[0].id);
    }
  }, [store.subjects, subjectId]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setUploadedNames(files.map((f) => f.name));
    setExtracting(true);
    setProgress({ stage: 'Preparing files', progress: 4, fileName: files[0].name });
    try {
      const text = await extractTextFromAnyPaperFiles(files, (p) => setProgress(p), ocrLang);
      if (!text.trim()) {
        pushToast('warning', 'No readable text could be extracted. Try clearer images or paste text manually.');
        return;
      }
      setRawText((prev) => (prev.trim() ? `${prev.trim()}\n\n${text}` : text));
      const parsed = parseBulkText(text, 'Medium', store.questions);
      setDrafts(parsed);
      pushToast('success', `Extracted text and detected ${parsed.length} question${parsed.length === 1 ? '' : 's'}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to extract paper text.');
    } finally {
      setExtracting(false);
      setProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAutoDetect = () => {
    if (!rawText.trim()) {
      pushToast('warning', 'Upload a paper or paste extracted text first.');
      return;
    }
    const parsed = parseBulkText(rawText, 'Medium', store.questions);
    setDrafts(parsed);
    if (parsed.length === 0) {
      pushToast('info', 'No numbered MCQ patterns detected. Check formatting or try AI Smart Parse.');
    } else {
      pushToast('success', `Detected ${parsed.length} question${parsed.length === 1 ? '' : 's'}.`);
    }
  };

  const handleAiParse = async () => {
    if (!rawText.trim()) {
      pushToast('warning', 'Extract or paste paper text first.');
      return;
    }
    setAiParsing(true);
    try {
      const lang: Language = detectLanguage(rawText);
      const res = await fetch('/api/ai/parse-paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: rawText, language: lang }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        pushToast('error', 'AI Smart Parse requires the backend server. Use "Detect Questions" instead.');
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        pushToast('error', data.error || 'AI paper parsing failed.');
        return;
      }
      const next: ParsedDraftQuestion[] = (data.questions as Array<{
        text: string;
        options: [string, string, string, string];
        correctIndex: number;
        explanation: string;
        difficulty: Difficulty;
        needsVerify: boolean;
      }>).map((q) => ({
        tempId: uid('draft'),
        text: q.text,
        options: q.options,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        difficulty: q.difficulty,
        language: detectLanguage(`${q.text} ${q.options.join(' ')}`),
        needsVerify: q.needsVerify,
        issues: [],
      }));
      setDrafts(recomputeDraftIssues(next, store.questions));
      pushToast('success', `AI extracted ${next.length} question${next.length === 1 ? '' : 's'}. Review answers marked Verify.`);
    } catch {
      pushToast('error', 'Could not reach AI parser endpoint.');
    } finally {
      setAiParsing(false);
    }
  };

  const updateDraft = (tempId: string, patch: Partial<ParsedDraftQuestion>) => {
    setDrafts((prev) =>
      recomputeDraftIssues(
        prev.map((d) => {
          if (d.tempId !== tempId) return d;
          const updated = { ...d, ...patch };
          if (patch.correctIndex !== undefined) {
            updated.needsVerify = patch.correctIndex < 0;
          }
          return updated;
        }),
        store.questions
      )
    );
  };

  const deleteDraft = (tempId: string) => {
    setDrafts((prev) => recomputeDraftIssues(prev.filter((d) => d.tempId !== tempId), store.questions));
  };

  const addBlankDraft = () => {
    const item: ParsedDraftQuestion = {
      tempId: uid('draft'),
      text: '',
      options: ['', '', '', ''],
      correctIndex: 0,
      explanation: '',
      difficulty: 'Medium',
      language: 'English',
      needsVerify: false,
      issues: [],
    };
    setDrafts((prev) => recomputeDraftIssues([item, ...prev], store.questions));
  };

  const handleStartTest = () => {
    const valid = drafts.filter((d) => d.text.trim().length > 0 && d.options.some((o) => o.trim()));
    if (valid.length === 0) {
      pushToast('warning', 'Add at least one valid question before starting the test.');
      return;
    }
    const now = Date.now();
    const session = createTestSession({
      title: paperTitle.trim() || 'Uploaded Question Paper',
      mode: testMode,
      subjectId: 'uploaded',
      questions: valid.map((d) => ({
        id: uid('upq'),
        subjectId,
        chapter: chapter.trim() || 'Uploaded Paper',
        text: d.text.trim(),
        options: d.options.map((o) => o.trim() || '—') as [string, string, string, string],
        correctIndex: d.correctIndex,
        explanation: d.explanation.trim(),
        difficulty: d.difficulty,
        language: d.language,
        needsVerify: d.needsVerify || d.correctIndex < 0,
        createdAt: now,
        updatedAt: now,
      })),
      timerMinutes,
      shuffleQuestions: false,
      shuffleOptions: false,
    });
    startSession(session);
    onNavigate('test-engine');
  };

  const handleSaveToBank = () => {
    const valid = drafts.filter((d) => d.text.trim().length > 0 && d.options.every((o) => o.trim().length > 0));
    if (valid.length === 0) {
      pushToast('warning', 'No complete questions (with all 4 options) to save.');
      return;
    }
    const saved = addQuestionsBulk(
      valid.map((d) => ({
        subjectId,
        chapter: chapter.trim() || 'Uploaded Paper',
        text: d.text.trim(),
        options: d.options.map((o) => o.trim()) as [string, string, string, string],
        correctIndex: d.correctIndex,
        explanation: d.explanation.trim(),
        difficulty: d.difficulty,
        language: d.language,
        needsVerify: d.needsVerify || d.correctIndex < 0,
      }))
    );
    pushToast('success', `Saved ${saved} question${saved === 1 ? '' : 's'} to the shared question bank!`);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          Upload Question Paper
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Upload PDFs, scanned JPG/PNG images (multiple pages supported), or text files. Extracts text with PDF.js & Tesseract Hindi + English OCR.
        </p>
      </div>

      {/* Upload dropzone */}
      <div className="glass-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            OCR Language
          </label>
          <div className="flex items-center gap-1.5">
            {([
              { id: 'eng+hin', label: 'English + Hindi' },
              { id: 'eng', label: 'English Only' },
              { id: 'hin', label: 'Hindi Only' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOcrLang(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  ocrLang === opt.id
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div
          onClick={() => !extracting && fileInputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!extracting) handleFiles(e.dataTransfer.files);
          }}
          className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-sky-400 bg-slate-50/70 dark:bg-slate-900/40 p-8 text-center transition-colors"
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.png,.jpg,.jpeg,.webp,.bmp,.txt"
            onChange={(e) => handleFiles(e.target.files)}
            className="hidden"
          />
          {extracting && progress ? (
            <div className="space-y-3 max-w-md mx-auto">
              <Loader2 className="w-8 h-8 text-blue-500 animate-spin mx-auto" />
              <div className="text-sm font-semibold text-slate-900 dark:text-white">{progress.stage}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{progress.fileName}</div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full brand-gradient-bg transition-all duration-200"
                  style={{ width: `${progress.progress}%` }}
                />
              </div>
              <div className="text-xs font-mono-num text-slate-500">{progress.progress}%</div>
            </div>
          ) : (
            <div className="space-y-2">
              <FileUp className="w-9 h-9 text-blue-500 mx-auto" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Click or drag & drop PDF, JPG, PNG, or TXT files here
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Supports multi-page question papers and scanned photos in Hindi & English.
              </p>
              {uploadedNames.length > 0 && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400 pt-1">
                  Last uploaded: {uploadedNames.join(', ')}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Extracted text editor */}
      <div className="glass-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Extracted Text</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Review or edit the extracted OCR/PDF text, then detect questions automatically.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleAutoDetect}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 transition-colors whitespace-nowrap"
            >
              <Wand2 className="w-3.5 h-3.5" />
              Detect Questions
            </button>
            <button
              type="button"
              disabled={aiParsing || !aiStatus.configured}
              onClick={handleAiParse}
              title={aiStatus.configured ? 'Use Gemini AI to structure OCR text' : 'Gemini API key not configured on server'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {aiParsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              AI Smart Parse
            </button>
          </div>
        </div>

        <textarea
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          rows={7}
          placeholder={`Paste or extract paper text here...\n\nExample:\nQ1. What is the capital of India?\nA) Mumbai\nB) New Delhi\nC) Kolkata\nD) Chennai\nAnswer: B`}
          className="w-full rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 p-4 text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        />
      </div>

      {/* Parsed Questions Editor & Launch Bar */}
      {drafts.length > 0 && (
        <div className="glass-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 flex-1">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Test Title</label>
                <input
                  type="text"
                  value={paperTitle}
                  onChange={(e) => setPaperTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Subject</label>
                <select
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                >
                  {store.subjects.length === 0 ? (
                    <option value="general">General</option>
                  ) : (
                    store.subjects.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Chapter</label>
                <input
                  type="text"
                  value={chapter}
                  onChange={(e) => setChapter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Mode & Timer</label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={testMode}
                    onChange={(e) => setTestMode(e.target.value as TestMode)}
                    className="flex-1 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="practice">Practice</option>
                    <option value="exam">Exam</option>
                  </select>
                  {testMode === 'exam' && (
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={timerMinutes}
                      onChange={(e) => setTimerMinutes(Number(e.target.value) || 10)}
                      className="w-16 px-2 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono-num text-slate-900 dark:text-white"
                    />
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={addBlankDraft}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <Plus className="w-3.5 h-3.5" /> Add Q
              </button>
              <button
                type="button"
                onClick={handleSaveToBank}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <Save className="w-3.5 h-3.5" /> Save to Bank
              </button>
              <button
                type="button"
                onClick={handleStartTest}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg"
              >
                <Play className="w-3.5 h-3.5" /> Start Test ({drafts.length})
              </button>
            </div>
          </div>

          <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1">
            {drafts.map((d, idx) => (
              <div
                key={d.tempId}
                className={`rounded-xl p-4 border space-y-3 ${
                  d.issues.length > 0
                    ? 'border-amber-400/50 bg-amber-50/40 dark:bg-amber-500/8'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-mono-num font-bold text-blue-600 dark:text-sky-400 pt-2">
                    Q{idx + 1}
                  </span>
                  <textarea
                    value={d.text}
                    onChange={(e) => updateDraft(d.tempId, { text: e.target.value })}
                    rows={2}
                    placeholder="Question text"
                    className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => deleteDraft(d.tempId)}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-500"
                    aria-label="Delete question"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {d.issues.length > 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {d.issues.join(' · ')}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {d.options.map((opt, oi) => (
                    <div key={oi} className="flex items-center gap-2">
                      <span className="text-xs font-mono-num font-bold text-slate-500 w-5">{OPTION_LETTERS[oi]})</span>
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) => {
                          const nextOpts = [...d.options] as [string, string, string, string];
                          nextOpts[oi] = e.target.value;
                          updateDraft(d.tempId, { options: nextOpts });
                        }}
                        placeholder={`Option ${OPTION_LETTERS[oi]}`}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={d.correctIndex}
                    onChange={(e) => updateDraft(d.tempId, { correctIndex: Number(e.target.value) })}
                    className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  >
                    <option value={-1}>Answer: Verify (Unknown)</option>
                    <option value={0}>Answer: A</option>
                    <option value={1}>Answer: B</option>
                    <option value={2}>Answer: C</option>
                    <option value={3}>Answer: D</option>
                  </select>
                  <input
                    type="text"
                    value={d.explanation}
                    onChange={(e) => updateDraft(d.tempId, { explanation: e.target.value })}
                    placeholder="Short explanation (optional)"
                    className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
