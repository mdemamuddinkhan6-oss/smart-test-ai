import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  FileUp,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppView, Difficulty, Language, ParsedDraftQuestion } from '../types';
import { uid } from '../utils/crypto';
import { extractTextFromAnyPaperFiles } from '../utils/paperExtractor';
import { recomputeDraftIssues } from '../utils/questionParser';
import { createTestSession, OPTION_LETTERS } from '../utils/testHelpers';

interface AiGeneratorViewProps {
  onNavigate: (view: AppView) => void;
}

export const AiGeneratorView: React.FC<AiGeneratorViewProps> = ({ onNavigate }) => {
  const { store, aiStatus, refreshAiStatus, startSession, addQuestionsBulk, pushToast } = useStore();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [subjectId, setSubjectId] = useState<string>(store.subjects[0]?.id ?? 'general');
  const [chapter, setChapter] = useState<string>('');
  const [difficulty, setDifficulty] = useState<'Mixed' | Difficulty>('Medium');
  const [language, setLanguage] = useState<Language>(store.profile.preferredLanguage);
  const [count, setCount] = useState<number>(10);
  const [sourceText, setSourceText] = useState<string>('');
  const [generating, setGenerating] = useState<boolean>(false);
  const [uploading, setUploading] = useState<boolean>(false);
  const [generated, setGenerated] = useState<ParsedDraftQuestion[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (store.subjects.length > 0 && !store.subjects.some((s) => s.id === subjectId)) {
      setSubjectId(store.subjects[0].id);
    }
  }, [store.subjects, subjectId]);

  const selectedSubject = store.subjects.find((s) => s.id === subjectId);

  const handleUploadSource = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const text = await extractTextFromAnyPaperFiles(Array.from(files), undefined, 'eng+hin');
      if (text) {
        setSourceText((prev) => (prev.trim() ? `${prev.trim()}\n\n${text}` : text));
        pushToast('success', 'Source text extracted from uploaded file.');
      } else {
        pushToast('warning', 'Could not extract readable text from file.');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Extraction failed.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleGenerate = async () => {
    setErrorMsg(null);
    setGenerating(true);
    try {
      const res = await fetch('/api/ai/generate-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: selectedSubject?.name ?? 'General Knowledge',
          chapter: chapter.trim(),
          difficulty,
          language,
          count,
          sourceText: sourceText.trim(),
          strictSource: sourceText.trim().length >= 40,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const msg = 'AI Question Generator requires the backend server (not available on static hosting). Manual tests and PDF/OCR paper upload work normally.';
        setErrorMsg(msg);
        pushToast('error', msg);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to generate questions.');
        pushToast('error', data.error || 'AI generation failed.');
        return;
      }

      const items: ParsedDraftQuestion[] = (data.questions as Array<{
        text: string;
        options: [string, string, string, string];
        correctIndex: number;
        explanation: string;
        difficulty: Difficulty;
        needsVerify: boolean;
      }>).map((q) => ({
        tempId: uid('aiq'),
        text: q.text,
        options: q.options,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        difficulty: q.difficulty,
        language,
        needsVerify: q.needsVerify,
        issues: [],
      }));

      setGenerated(recomputeDraftIssues(items, store.questions));
      pushToast('success', `Generated ${items.length} MCQs with Gemini AI!`);
    } catch {
      const msg = 'Unable to connect to the backend AI endpoint.';
      setErrorMsg(msg);
      pushToast('error', msg);
    } finally {
      setGenerating(false);
    }
  };

  const updateItem = (tempId: string, patch: Partial<ParsedDraftQuestion>) => {
    setGenerated((prev) =>
      recomputeDraftIssues(
        prev.map((q) => {
          if (q.tempId !== tempId) return q;
          const next = { ...q, ...patch };
          if (patch.correctIndex !== undefined) next.needsVerify = patch.correctIndex < 0;
          return next;
        }),
        store.questions
      )
    );
  };

  const handleSaveAll = () => {
    const valid = generated.filter((q) => q.text.trim() && q.options.every((o) => o.trim()));
    if (valid.length === 0) {
      pushToast('warning', 'No complete questions to save.');
      return;
    }
    const saved = addQuestionsBulk(
      valid.map((q) => ({
        subjectId,
        chapter: chapter.trim() || 'AI Generated',
        text: q.text.trim(),
        options: q.options.map((o) => o.trim()) as [string, string, string, string],
        correctIndex: q.correctIndex,
        explanation: q.explanation.trim(),
        difficulty: q.difficulty,
        language: q.language,
        needsVerify: q.needsVerify || q.correctIndex < 0,
      }))
    );
    pushToast('success', `Saved ${saved} AI question${saved === 1 ? '' : 's'} to the question bank.`);
  };

  const handleStartTest = () => {
    const valid = generated.filter((q) => q.text.trim() && q.options.some((o) => o.trim()));
    if (valid.length === 0) return;
    const now = Date.now();
    const session = createTestSession({
      title: `AI Test — ${selectedSubject?.name ?? 'Mixed'}${chapter ? ` (${chapter})` : ''}`,
      mode: 'practice',
      subjectId,
      chapter: chapter || 'AI Generated',
      questions: valid.map((q) => ({
        id: uid('aiq'),
        subjectId,
        chapter: chapter.trim() || 'AI Generated',
        text: q.text.trim(),
        options: q.options.map((o) => o.trim() || '—') as [string, string, string, string],
        correctIndex: q.correctIndex,
        explanation: q.explanation.trim(),
        difficulty: q.difficulty,
        language: q.language,
        needsVerify: q.needsVerify || q.correctIndex < 0,
        createdAt: now,
        updatedAt: now,
      })),
      shuffleQuestions: false,
      shuffleOptions: true,
    });
    startSession(session);
    onNavigate('test-engine');
  };

  const verifyCount = generated.filter((q) => q.needsVerify || q.correctIndex < 0).length;

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          AI Question Generator
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Generate accurate Hindi or English MCQs from study notes, uploaded papers, or any subject & chapter. Edit any question before starting.
        </p>
      </div>

      {/* Server configuration status notice when Gemini isn't configured */}
      {aiStatus.checked && !aiStatus.configured && (
        <div className="glass-card rounded-2xl p-5 border-amber-400/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Gemini API Setup Required on Server
              </h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {aiStatus.message} To enable AI generation, configure <code className="font-mono">GEMINI_API_KEY</code> in the platform’s <strong>Settings &gt; Secrets</strong> panel (or local <code className="font-mono">.env</code> file) and refresh.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => refreshAiStatus()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Recheck
          </button>
        </div>
      )}

      {/* Generator Form */}
      <div className="glass-card rounded-2xl p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Subject</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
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
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Chapter / Topic</label>
            <input
              type="text"
              list="ai-chapters-list"
              value={chapter}
              onChange={(e) => setChapter(e.target.value)}
              placeholder="Optional topic"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            />
            <datalist id="ai-chapters-list">
              {selectedSubject?.chapters.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Difficulty</label>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as 'Mixed' | Difficulty)}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            >
              <option value="Mixed">Mixed</option>
              <option value="Easy">Easy</option>
              <option value="Medium">Medium</option>
              <option value="Hard">Hard</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi (हिंदी)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Questions</label>
            <select
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-mono-num text-slate-900 dark:text-white"
            >
              {[5, 10, 15, 20, 25, 30].map((n) => (
                <option key={n} value={n}>{n} MCQs</option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Source Notes / Question Paper Text (optional)
            </label>
            <div>
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.txt"
                multiple
                onChange={(e) => handleUploadSource(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
              >
                {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                Upload Paper/PDF
              </button>
            </div>
          </div>
          <textarea
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            rows={5}
            placeholder="Paste study material, textbook paragraphs, or OCR paper text here. When source text doesn't establish an answer, Gemini marks it 'Verify' for manual review."
            className="w-full rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 p-4 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500/40"
          />
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-xs sm:text-sm text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={generating || !aiStatus.configured}
            onClick={handleGenerate}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold text-white brand-gradient-bg disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating {count} MCQs…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Generate with Gemini AI
              </>
            )}
          </button>
        </div>
      </div>

      {/* Editable Generated Preview */}
      {generated.length > 0 && (
        <div className="glass-card rounded-2xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Generated Questions ({generated.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Review and edit any question before saving or starting the test.
                {verifyCount > 0 && (
                  <span className="text-amber-600 dark:text-amber-400 ml-1">
                    {verifyCount} marked Verify.
                  </span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSaveAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <Save className="w-3.5 h-3.5" /> Save to Bank
              </button>
              <button
                type="button"
                onClick={handleStartTest}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg"
              >
                <Play className="w-3.5 h-3.5" /> Start Test Now
              </button>
            </div>
          </div>

          <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
            {generated.map((q, idx) => (
              <div
                key={q.tempId}
                className={`rounded-xl p-4 border space-y-3 ${
                  q.needsVerify || q.correctIndex < 0
                    ? 'border-amber-400/50 bg-amber-50/40 dark:bg-amber-500/8'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-mono-num font-bold text-purple-600 dark:text-purple-400 pt-2">
                    Q{idx + 1}
                  </span>
                  <textarea
                    value={q.text}
                    onChange={(e) => updateItem(q.tempId, { text: e.target.value })}
                    rows={2}
                    className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setGenerated((prev) => prev.filter((item) => item.tempId !== q.tempId))}
                    className="p-2 text-slate-400 hover:text-rose-500"
                    aria-label="Remove generated question"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {q.options.map((opt, oi) => (
                    <div key={oi} className="flex items-center gap-2">
                      <span className="text-xs font-mono-num font-bold text-slate-500 w-5">{OPTION_LETTERS[oi]})</span>
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) => {
                          const next = [...q.options] as [string, string, string, string];
                          next[oi] = e.target.value;
                          updateItem(q.tempId, { options: next });
                        }}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={q.correctIndex}
                    onChange={(e) => updateItem(q.tempId, { correctIndex: Number(e.target.value) })}
                    className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  >
                    <option value={-1}>Verify (Unknown Answer)</option>
                    <option value={0}>Answer: A</option>
                    <option value={1}>Answer: B</option>
                    <option value={2}>Answer: C</option>
                    <option value={3}>Answer: D</option>
                  </select>
                  <input
                    type="text"
                    value={q.explanation}
                    onChange={(e) => updateItem(q.tempId, { explanation: e.target.value })}
                    placeholder="Explanation"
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
