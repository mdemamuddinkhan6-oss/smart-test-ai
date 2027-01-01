import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = 'gemini-helium';
const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

let cachedAudioClientKey = '';
let cachedAudioClient: GoogleGenAI | null = null;

function getAudioGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedAudioClient || cachedAudioClientKey !== apiKey) {
    cachedAudioClientKey = apiKey;
    // Audio transcription and TTS require v1beta (SDK 3.0+ defaults to v1).
    cachedAudioClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAudioClient;
}

function getFriendlyErrorMessage(err: unknown): { status: number; code: string; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      code: 'API_KEY_INVALID',
      message: 'The Gemini API key was rejected. Please verify GEMINI_API_KEY in the Settings > Secrets panel.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message: 'Gemini API quota exceeded. Please try again shortly or upgrade your key in Settings > Secrets.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      code: 'MODEL_NOT_FOUND',
      message: 'The requested Gemini model is unavailable. Please try again later.',
    };
  }
  return {
    status: 500,
    code: 'AI_ERROR',
    message: raw.length > 260 ? `${raw.slice(0, 260)}...` : raw || 'Failed to reach Gemini API.',
  };
}

interface GeneratedQuestionRaw {
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  needsVerify: boolean;
}

const QUESTIONS_JSON_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'The complete MCQ question text.' },
      options: {
        type: 'array',
        items: { type: 'string' },
        description: 'Exactly 4 distinct answer choices without A)/B)/C)/D) prefixes.',
      },
      correctIndex: {
        type: 'integer',
        description:
          '0-based index (0=A, 1=B, 2=C, 3=D) of the correct answer. Use -1 if the provided source text does not clearly establish the answer.',
      },
      explanation: {
        type: 'string',
        description: 'Short, accurate 1-2 sentence explanation for why the answer is correct (or why it needs manual verification).',
      },
      difficulty: {
        type: 'string',
        description: 'One of Easy, Medium, or Hard.',
      },
      needsVerify: {
        type: 'boolean',
        description: 'true if source text does not conclusively establish the correct answer, otherwise false.',
      },
    },
    required: ['text', 'options', 'correctIndex', 'explanation', 'difficulty', 'needsVerify'],
  },
};

function sanitizeQuestions(rawItems: unknown, fallbackDifficulty: string): GeneratedQuestionRaw[] {
  if (!Array.isArray(rawItems)) return [];
  const allowedDiff = new Set(['Easy', 'Medium', 'Hard']);
  const results: GeneratedQuestionRaw[] = [];

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const text = typeof obj.text === 'string' ? obj.text.trim() : '';
    const rawOpts = Array.isArray(obj.options) ? obj.options : [];
    const options = rawOpts
      .slice(0, 4)
      .map((o) => (typeof o === 'string' ? o.trim().replace(/^[A-Dअ-घक-घ][\)\.\:]\s*/i, '') : ''));
    while (options.length < 4) options.push('');
    if (!text) continue;

    let correctIndex = typeof obj.correctIndex === 'number' && Number.isInteger(obj.correctIndex)
      ? obj.correctIndex
      : -1;
    let needsVerify = Boolean(obj.needsVerify);

    if (correctIndex < 0 || correctIndex > 3) {
      correctIndex = -1;
      needsVerify = true;
    }

    const diffRaw = typeof obj.difficulty === 'string' ? obj.difficulty : fallbackDifficulty;
    const difficulty = (allowedDiff.has(diffRaw) ? diffRaw : fallbackDifficulty) as 'Easy' | 'Medium' | 'Hard';
    const explanation = typeof obj.explanation === 'string' ? obj.explanation.trim() : '';

    results.push({
      text,
      options,
      correctIndex,
      explanation,
      difficulty,
      needsVerify,
    });
  }

  return results;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/ai/status', (_req, res) => {
    const configured = Boolean(getGeminiClient());
    res.json({
      configured,
      ttsConfigured: configured,
      ttsVoice: 'Charon',
      ttsModel: GEMINI_TTS_MODEL,
      model: GEMINI_MODEL,
      message: configured
        ? 'Gemini API is connected on the server and ready to generate questions and Charon voiceover.'
        : 'GEMINI_API_KEY is not configured on the server yet. Manual tests, bulk import, PDF/OCR upload, and offline features work normally.',
    });
  });

  app.post('/api/tts', async (req, res) => {
    const audioAi = getAudioGeminiClient();
    if (!audioAi) {
      res.status(503).json({
        code: 'NOT_CONFIGURED',
        error: 'Gemini TTS is unavailable because GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    try {
      const body = req.body ?? {};
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 1500) : '';
      if (!text) {
        res.status(400).json({ code: 'INVALID_INPUT', error: 'Text is required for speech synthesis.' });
        return;
      }

      const language = body.language === 'English' ? 'en-US' : 'hi-IN';
      const style =
        typeof body.style === 'string' && body.style.trim()
          ? body.style.trim().slice(0, 160)
          : language === 'hi-IN'
            ? 'Clear, steady, articulate Hindi educational narrator'
            : 'Clear, steady, articulate English educational narrator';

      const interaction = await audioAi.interactions.create({
        model: GEMINI_TTS_MODEL,
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language,
              voice: 'Charon',
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({
          code: 'EMPTY_AUDIO',
          error: 'Gemini TTS did not return audio data.',
        });
        return;
      }

      res.json({
        audioBase64: audio.data,
        mimeType: audio.mime_type || 'audio/wav',
        voice: 'Gemini Charon',
        model: GEMINI_TTS_MODEL,
      });
    } catch (err) {
      const info = getFriendlyErrorMessage(err);
      res.status(info.status).json({ code: info.code, error: info.message });
    }
  });

  app.post('/api/ai/generate-questions', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        code: 'NOT_CONFIGURED',
        error:
          'Gemini API is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets (or in your local .env file) to enable AI question generation.',
      });
      return;
    }

    try {
      const body = req.body ?? {};
      const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 100) : 'General Knowledge';
      const chapter = typeof body.chapter === 'string' ? body.chapter.trim().slice(0, 120) : '';
      const difficulty = ['Easy', 'Medium', 'Hard', 'Mixed'].includes(body.difficulty)
        ? String(body.difficulty)
        : 'Medium';
      const language = body.language === 'Hindi' ? 'Hindi' : 'English';
      const requestedCount = Number(body.count);
      const count = Number.isFinite(requestedCount) ? Math.min(Math.max(Math.round(requestedCount), 1), 30) : 10;
      const sourceText = typeof body.sourceText === 'string' ? body.sourceText.trim().slice(0, 28000) : '';
      const existingQuestions: string[] = Array.isArray(body.existingQuestions)
        ? body.existingQuestions
            .filter((q: unknown): q is string => typeof q === 'string')
            .slice(0, 50)
            .map((q: string) => q.slice(0, 180))
        : [];
      const strictSourceMode = Boolean(sourceText.length >= 40 && body.strictSource !== false);

      const avoidClause =
        existingQuestions.length > 0
          ? `\nAvoid duplicating these existing questions:\n${existingQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}\n`
          : '';

      const systemInstruction = [
        'You are an expert examination paper setter creating high-accuracy multiple-choice questions (MCQs) for competitive and academic exams.',
        `Write all question text, options, and explanations strictly in ${language === 'Hindi' ? 'clear, natural Hindi (Devanagari script)' : 'clear, natural English'}.`,
        'Each question MUST have exactly 4 distinct options with no A)/B)/C)/D) prefix.',
        'Do NOT hallucinate or fabricate answers.',
        strictSourceMode
          ? 'IMPORTANT: Because source material is provided, base the questions directly on the source material. If the source text does NOT clearly establish which option is correct for a question, set correctIndex to -1, set needsVerify to true, and write "Verify manually — answer not explicitly established in source text." in explanation.'
          : 'Only include factually verified standard curriculum questions with unambiguous single correct answers (correctIndex 0-3 and needsVerify: false).',
        'Return ONLY a valid JSON array matching the requested schema.',
      ].join(' ');

      const userPrompt = sourceText
        ? `Generate ${count} ${difficulty === 'Mixed' ? 'mixed-difficulty (Easy, Medium, Hard)' : difficulty} MCQs for Subject: "${subject}"${chapter ? `, Chapter: "${chapter}"` : ''}.\n${avoidClause}\nSource Material:\n"""\n${sourceText}\n"""`
        : `Generate ${count} original, factually accurate ${difficulty === 'Mixed' ? 'mixed-difficulty (Easy, Medium, Hard)' : difficulty} MCQs for Subject: "${subject}"${chapter ? `, Chapter: "${chapter}"` : ''}.\n${avoidClause}`;

      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        input: userPrompt,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: QUESTIONS_JSON_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim() ?? '[]';
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        const match = rawText.match(/\[[\s\S]*\]/);
        parsed = match ? JSON.parse(match[0]) : [];
      }

      const fallbackDiff = difficulty === 'Mixed' ? 'Medium' : difficulty;
      const questions = sanitizeQuestions(parsed, fallbackDiff);

      if (questions.length === 0) {
        res.status(502).json({
          code: 'EMPTY_OUTPUT',
          error: 'Gemini returned no valid MCQs. Please adjust your prompt or source text and try again.',
        });
        return;
      }

      res.json({
        model: GEMINI_MODEL,
        count: questions.length,
        questions,
      });
    } catch (err) {
      const info = getFriendlyErrorMessage(err);
      res.status(info.status).json({
        code: info.code,
        error: info.message,
      });
    }
  });

  app.post('/api/ai/parse-paper', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        code: 'NOT_CONFIGURED',
        error: 'Gemini API is not configured on the server. Use the built-in automatic text parser instead.',
      });
      return;
    }

    try {
      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 30000) : '';
      const language = req.body?.language === 'Hindi' ? 'Hindi' : 'English';
      if (rawText.length < 10) {
        res.status(400).json({ code: 'INVALID_INPUT', error: 'Please provide extracted paper text to parse.' });
        return;
      }

      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        input: `Extract EVERY multiple-choice question present in the following OCR/PDF text:\n"""\n${rawText}\n"""`,
        system_instruction: [
          'You are a precise exam paper parser.',
          'Extract every MCQ preserving its original language (Hindi or English).',
          'For each question provide exactly 4 options (leave trailing strings empty if fewer are present).',
          'CRITICAL: Do NOT invent or guess answers if the text does not contain an answer key or clearly marked correct answer. If the answer is missing or uncertain, set correctIndex to -1 and needsVerify to true.',
          `If an explanation is missing and the answer is explicitly known from the text, write a concise 1-sentence explanation in ${language}. Otherwise write "Verify manually — answer not provided in paper."`,
          'Return ONLY the JSON array.',
        ].join(' '),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: QUESTIONS_JSON_SCHEMA,
        },
      });

      const outText = interaction.output_text?.trim() ?? '[]';
      let parsed: unknown;
      try {
        parsed = JSON.parse(outText);
      } catch {
        const match = outText.match(/\[[\s\S]*\]/);
        parsed = match ? JSON.parse(match[0]) : [];
      }

      const questions = sanitizeQuestions(parsed, 'Medium');
      res.json({ model: GEMINI_MODEL, count: questions.length, questions });
    } catch (err) {
      const info = getFriendlyErrorMessage(err);
      res.status(info.status).json({ code: info.code, error: info.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SMART TEST AI server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SMART TEST AI server:', err);
  process.exit(1);
});
