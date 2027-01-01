import * as XLSX from 'xlsx';
import type { Difficulty, Language, ParsedDraftQuestion, Question } from '../types';
import { uid } from './crypto';

const DEVANAGARI_RE = /[\u0900-\u097F]/;

export function detectLanguage(text: string): Language {
  return DEVANAGARI_RE.test(text) ? 'Hindi' : 'English';
}

const OPTION_LETTER_MAP: Record<string, number> = {
  a: 0,
  b: 1,
  c: 2,
  d: 3,
  'क': 0,
  'ख': 1,
  'ग': 2,
  'घ': 3,
  'अ': 0,
  'ब': 1,
  'स': 2,
  'द': 3,
  '1': 0,
  '2': 1,
  '3': 2,
  '4': 3,
};

function parseAnswerIndex(raw: string): number {
  const cleaned = raw.trim().replace(/^[\(\[\s]+|[\)\]\.\s]+$/g, '');
  if (!cleaned) return -1;
  const firstChar = cleaned[0].toLowerCase();
  if (firstChar in OPTION_LETTER_MAP) {
    // Only trust leading letter/digit if it looks like a standalone answer marker
    if (cleaned.length === 1 || /^[\)\.\:\-\s]/.test(cleaned[1])) {
      return OPTION_LETTER_MAP[firstChar];
    }
  }
  const match = cleaned.match(/^(?:option|विकल्प)?\s*[\(\[]?([a-dकखगघअसबद1-4])[\)\]]?\b/i);
  if (match) {
    return OPTION_LETTER_MAP[match[1].toLowerCase()] ?? -1;
  }
  return -1;
}

export function normalizeDifficulty(val: string | undefined, fallback: Difficulty = 'Medium'): Difficulty {
  if (!val) return fallback;
  const lower = val.trim().toLowerCase();
  if (lower.startsWith('e') || lower.includes('आसान') || lower.includes('सरल')) return 'Easy';
  if (lower.startsWith('h') || lower.includes('कठिन')) return 'Hard';
  if (lower.startsWith('m') || lower.includes('मध्यम')) return 'Medium';
  return fallback;
}

export function normalizeQuestionKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function recomputeDraftIssues(
  drafts: ParsedDraftQuestion[],
  existingQuestions: Question[] = []
): ParsedDraftQuestion[] {
  const existingSet = new Set(existingQuestions.map((q) => normalizeQuestionKey(q.text)));
  const seenInBatch = new Map<string, number>();

  return drafts.map((d) => {
    const issues: string[] = [];
    const trimmedText = d.text.trim();
    if (!trimmedText) {
      issues.push('Missing question text');
    }

    const emptyOpts = d.options.filter((o) => !o || !o.trim()).length;
    if (emptyOpts > 0) {
      issues.push(`Missing ${emptyOpts} option${emptyOpts > 1 ? 's' : ''}`);
    }

    if (d.correctIndex < 0 || d.correctIndex > 3 || d.needsVerify) {
      issues.push('Missing answer (Verify)');
    } else if (!d.options[d.correctIndex]?.trim()) {
      issues.push('Selected answer option is empty');
    }

    const key = normalizeQuestionKey(trimmedText);
    if (key) {
      if (existingSet.has(key)) {
        issues.push('Duplicate in bank');
      }
      const prevCount = seenInBatch.get(key) ?? 0;
      if (prevCount >= 1) {
        issues.push('Duplicate in batch');
      }
      seenInBatch.set(key, prevCount + 1);
    }

    return {
      ...d,
      issues,
    };
  });
}

function parseInlineOptions(line: string): Array<{ idx: number; text: string }> | null {
  // Detects inline format like: A) One  B) Two  C) Three  D) Four
  const re = /(?:^|\s)[\(\[]?([A-Dक-घ])[\)\.\]]\s+/g;
  const matches: Array<{ idx: number; start: number; contentStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const mapped = OPTION_LETTER_MAP[m[1].toLowerCase()];
    if (mapped !== undefined) {
      matches.push({ idx: mapped, start: m.index, contentStart: re.lastIndex });
    }
  }
  if (matches.length < 2) return null;
  const out: Array<{ idx: number; text: string }> = [];
  for (let i = 0; i < matches.length; i++) {
    const end = i + 1 < matches.length ? matches[i + 1].start : line.length;
    out.push({ idx: matches[i].idx, text: line.slice(matches[i].contentStart, end).trim() });
  }
  return out;
}

const QUESTION_START_RE = /^(?:Q\.?\s*\d+|प्रश्न\s*\d+|\d+)[\.\)\:\-]\s+(.+)/i;
const OPTION_LINE_RE = /^[\(\[]?([A-Dकखगघअसबद])[\)\.\:\]]\s*(.+)/i;
const ANSWER_LINE_RE = /^(?:ans(?:wer)?|correct\s*answer|right\s*answer|correct\s*option|उत्तर|सही\s*उत्तर)\s*[\:\-\=]\s*(.+)/i;
const EXPLANATION_LINE_RE = /^(?:exp(?:lanation)?|solution|reason|hint|note|व्याख्या|स्पष्टीकरण)\s*[\:\-\=]\s*(.+)/i;
const DIFFICULTY_LINE_RE = /^(?:diff(?:iculty)?|level|कठिनाई)\s*[\:\-\=]\s*(.+)/i;

/**
 * Parses pasted plain text containing 1 to 500+ MCQs in standard or flexible formats,
 * including English and Hindi (Devanagari).
 */
export function parseBulkText(
  rawText: string,
  defaultDifficulty: Difficulty = 'Medium',
  existingQuestions: Question[] = []
): ParsedDraftQuestion[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const drafts: ParsedDraftQuestion[] = [];

  let current: ParsedDraftQuestion | null = null;
  let lastField: 'question' | 'option' | 'explanation' | null = null;
  let lastOptionIdx = -1;

  const flush = () => {
    if (!current) return;
    const hasContent = current.text.trim().length > 0 || current.options.some((o) => o.trim().length > 0);
    if (hasContent) {
      current.text = current.text.trim();
      current.options = current.options.map((o) => o.trim()) as [string, string, string, string];
      current.explanation = current.explanation.trim();
      current.language = detectLanguage(`${current.text} ${current.options.join(' ')}`);
      current.needsVerify = current.correctIndex < 0 || current.correctIndex > 3;
      drafts.push(current);
    }
    current = null;
    lastField = null;
    lastOptionIdx = -1;
  };

  const ensureCurrent = (initialText = '') => {
    if (!current) {
      current = {
        tempId: uid('draft'),
        text: initialText,
        options: ['', '', '', ''],
        correctIndex: -1,
        explanation: '',
        difficulty: defaultDifficulty,
        language: 'English',
        needsVerify: true,
        issues: [],
      };
    }
  };

  const getCurrent = (): ParsedDraftQuestion | null => current;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      // Blank line ends current question if options or answer already captured
      const cur = getCurrent();
      if (cur && (cur.options.some((o) => o.trim()) || cur.correctIndex >= 0)) {
        flush();
      }
      continue;
    }

    // Answer line
    const ansMatch = line.match(ANSWER_LINE_RE);
    if (ansMatch) {
      ensureCurrent();
      const cur = getCurrent()!;
      const idx = parseAnswerIndex(ansMatch[1]);
      if (idx >= 0) {
        cur.correctIndex = idx;
        cur.needsVerify = false;
      } else {
        // Check if answer text matches one of the options verbatim
        const ansVal = ansMatch[1].trim().toLowerCase();
        const foundIdx = cur.options.findIndex((o) => o && o.trim().toLowerCase() === ansVal);
        if (foundIdx >= 0) {
          cur.correctIndex = foundIdx;
          cur.needsVerify = false;
        }
      }
      lastField = null;
      continue;
    }

    // Explanation line
    const expMatch = line.match(EXPLANATION_LINE_RE);
    if (expMatch) {
      ensureCurrent();
      getCurrent()!.explanation = expMatch[1].trim();
      lastField = 'explanation';
      continue;
    }

    // Difficulty line
    const diffMatch = line.match(DIFFICULTY_LINE_RE);
    if (diffMatch) {
      ensureCurrent();
      getCurrent()!.difficulty = normalizeDifficulty(diffMatch[1], defaultDifficulty);
      lastField = null;
      continue;
    }

    // New numbered question start
    const qMatch = line.match(QUESTION_START_RE);
    if (qMatch) {
      const cur = getCurrent();
      const isStrongQPrefix = /^(?:Q\.?\s*\d+|प्रश्न\s*\d+)/i.test(line);
      if (isStrongQPrefix || !cur || cur.options.some((o) => o.trim()) || cur.correctIndex >= 0) {
        flush();
        ensureCurrent(qMatch[1].trim());
        lastField = 'question';
        continue;
      }
    }

    // Inline options on one line (e.g. A) One  B) Two  C) Three  D) Four)
    const inlineOpts = parseInlineOptions(line);
    if (inlineOpts && inlineOpts.length >= 2) {
      ensureCurrent();
      const cur = getCurrent()!;
      inlineOpts.forEach(({ idx, text }) => {
        if (idx >= 0 && idx <= 3) {
          cur.options[idx] = text;
          lastOptionIdx = idx;
        }
      });
      lastField = 'option';
      continue;
    }

    // Single option line
    const optMatch = line.match(OPTION_LINE_RE);
    if (optMatch) {
      const idx = OPTION_LETTER_MAP[optMatch[1].toLowerCase()];
      if (idx !== undefined && idx >= 0 && idx <= 3) {
        ensureCurrent();
        getCurrent()!.options[idx] = optMatch[2].trim();
        lastField = 'option';
        lastOptionIdx = idx;
        continue;
      }
    }

    // Continuation line or unnumbered question text
    const cur = getCurrent();
    if (!cur) {
      ensureCurrent(line);
      lastField = 'question';
    } else if (lastField === 'explanation') {
      cur.explanation = `${cur.explanation} ${line}`.trim();
    } else if (lastField === 'option' && lastOptionIdx >= 0) {
      cur.options[lastOptionIdx] = `${cur.options[lastOptionIdx]} ${line}`.trim();
    } else if (lastField === 'question') {
      cur.text = `${cur.text} ${line}`.trim();
    } else {
      // Starting a new unnumbered block
      flush();
      ensureCurrent(line);
      lastField = 'question';
    }
  }

  flush();
  return recomputeDraftIssues(drafts, existingQuestions);
}

function mapSpreadsheetRow(
  row: Record<string, unknown>,
  defaultDifficulty: Difficulty
): ParsedDraftQuestion | null {
  const get = (...keys: string[]) => {
    for (const k of Object.keys(row)) {
      const nk = k.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]/g, '');
      if (keys.some((target) => nk === target || nk.includes(target))) {
        const v = row[k];
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          return String(v).trim();
        }
      }
    }
    return '';
  };

  const text = get('question', 'qtext', 'प्रश्न', 'prompt');
  const optA = get('optiona', 'opta', 'choicea', 'a', 'विकल्प1');
  const optB = get('optionb', 'optb', 'choiceb', 'b', 'विकल्प2');
  const optC = get('optionc', 'optc', 'choicec', 'c', 'विकल्प3');
  const optD = get('optiond', 'optd', 'choiced', 'd', 'विकल्प4');
  const ansRaw = get('answer', 'correctanswer', 'correct', 'ans', 'उत्तर');
  const explanation = get('explanation', 'solution', 'hint', 'व्याख्या');
  const diffRaw = get('difficulty', 'level', 'कठिनाई');

  if (!text && !optA && !optB) return null;

  const options: [string, string, string, string] = [optA, optB, optC, optD];
  let correctIndex = parseAnswerIndex(ansRaw);
  if (correctIndex === -1 && ansRaw) {
    const found = options.findIndex((o) => o && o.toLowerCase() === ansRaw.toLowerCase());
    if (found >= 0) correctIndex = found;
  }

  return {
    tempId: uid('draft'),
    text,
    options,
    correctIndex,
    explanation,
    difficulty: normalizeDifficulty(diffRaw, defaultDifficulty),
    language: detectLanguage(`${text} ${options.join(' ')}`),
    needsVerify: correctIndex < 0,
    issues: [],
  };
}

export async function parseUploadedStructuredFile(
  file: File,
  defaultDifficulty: Difficulty = 'Medium',
  existingQuestions: Question[] = []
): Promise<ParsedDraftQuestion[]> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

  if (ext === 'txt') {
    const text = await file.text();
    return parseBulkText(text, defaultDifficulty, existingQuestions);
  }

  if (ext === 'json') {
    const raw = await file.text();
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : [];
    const drafts: ParsedDraftQuestion[] = arr
      .filter((item: unknown) => item && typeof item === 'object')
      .map((item: Record<string, unknown>) => {
        const text = String(item.text ?? item.question ?? '').trim();
        const optsRaw = Array.isArray(item.options)
          ? item.options.map((o) => String(o ?? '').trim())
          : [
              String(item.optionA ?? item.A ?? '').trim(),
              String(item.optionB ?? item.B ?? '').trim(),
              String(item.optionC ?? item.C ?? '').trim(),
              String(item.optionD ?? item.D ?? '').trim(),
            ];
        const options: [string, string, string, string] = [
          optsRaw[0] ?? '',
          optsRaw[1] ?? '',
          optsRaw[2] ?? '',
          optsRaw[3] ?? '',
        ];
        let correctIndex = -1;
        if (typeof item.correctIndex === 'number' && item.correctIndex >= 0 && item.correctIndex <= 3) {
          correctIndex = item.correctIndex;
        } else if (typeof item.answer === 'string' || typeof item.correctAnswer === 'string') {
          correctIndex = parseAnswerIndex(String(item.answer ?? item.correctAnswer));
        }
        return {
          tempId: uid('draft'),
          text,
          options,
          correctIndex,
          explanation: String(item.explanation ?? '').trim(),
          difficulty: normalizeDifficulty(String(item.difficulty ?? ''), defaultDifficulty),
          language:
            item.language === 'Hindi' || item.language === 'English'
              ? item.language
              : detectLanguage(`${text} ${options.join(' ')}`),
          needsVerify: correctIndex < 0,
          issues: [],
        };
      });
    return recomputeDraftIssues(drafts, existingQuestions);
  }

  if (ext === 'csv' || ext === 'xlsx' || ext === 'xls') {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];
    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    const drafts = rows
      .map((r) => mapSpreadsheetRow(r, defaultDifficulty))
      .filter((d): d is ParsedDraftQuestion => d !== null);
    return recomputeDraftIssues(drafts, existingQuestions);
  }

  throw new Error('Unsupported file format. Upload .txt, .csv, .xlsx, .xls, or .json.');
}

const TEMPLATE_ROWS = [
  {
    Question: 'Which planet is known as the Red Planet?',
    'Option A': 'Venus',
    'Option B': 'Mars',
    'Option C': 'Jupiter',
    'Option D': 'Saturn',
    Answer: 'B',
    Explanation: 'Iron oxide dust on Mars gives it a reddish appearance.',
    Difficulty: 'Easy',
  },
  {
    Question: 'हिंदी भाषा की लिपि क्या है?',
    'Option A': 'गुरुमुखी',
    'Option B': 'देवनागरी',
    'Option C': 'रोमन',
    'Option D': 'ब्राह्मी',
    Answer: 'B',
    Explanation: 'हिंदी देवनागरी लिपि में लिखी जाती है।',
    Difficulty: 'Easy',
  },
];

export function downloadCsvTemplate() {
  const ws = XLSX.utils.json_to_sheet(TEMPLATE_ROWS);
  const csv = XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, 'smart-test-ai-bulk-template.csv');
}

export function downloadExcelTemplate() {
  const ws = XLSX.utils.json_to_sheet(TEMPLATE_ROWS);
  ws['!cols'] = [
    { wch: 46 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 10 },
    { wch: 42 },
    { wch: 12 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Questions');
  XLSX.writeFile(wb, 'smart-test-ai-bulk-template.xlsx');
}

export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildAiBulkPrompt(subject: string, chapter: string, count = 100, language: Language = 'English'): string {
  const topic = chapter ? `${subject} — Chapter: ${chapter}` : subject;
  return `Generate exactly ${count} factually accurate multiple-choice questions (MCQs) on "${topic}" in ${language}.
Follow this EXACT format with one blank line between every question. Do NOT include tables, markdown bold, or extra commentary:

Q1. Question text?
A) Option 1
B) Option 2
C) Option 3
D) Option 4
Answer: B
Explanation: Short 1-sentence explanation.

Q2. Next question text?
A) Option 1
B) Option 2
C) Option 3
D) Option 4
Answer: A
Explanation: Short 1-sentence explanation.

Rules:
- Exactly 4 distinct options labeled A), B), C), D).
- Answer must be a single letter: A, B, C, or D.
- Mix Easy, Medium, and Hard difficulty questions.
- Avoid repeating questions.`;
}
