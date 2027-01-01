import jsPDF from 'jspdf';
import type { Question, Subject } from '../types';
import { OPTION_LETTERS } from './testHelpers';

export interface ClassPdfOptions {
  className: string;
  subjectName?: string;
  questions: Question[];
  subjects: Subject[];
  includeAnswers: boolean;
  isStarterFallback?: boolean;
}

const PAGE_W = 1240; // ~150 DPI A4
const PAGE_H = 1754;
const MARGIN_X = 76;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const TOP_Y = 72;
const FOOTER_Y = PAGE_H - 64;
const MAX_BODY_Y = FOOTER_Y - 34;

const FONT_STACK = "'Noto Sans Devanagari', 'Inter', system-ui, sans-serif";

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: string
): string[] {
  ctx.font = font;
  const cleaned = (text || '').replace(/\r\n/g, '\n');
  const paragraphs = cleaned.split('\n');
  const out: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        if (line) out.push(line);
        // Handle extremely long single tokens safely
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width > maxWidth) {
              out.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          line = chunk;
        } else {
          line = word;
        }
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function drawRoundedRect(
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

export async function generateClassPdfDownload(opts: ClassPdfOptions): Promise<string> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore
    }
  }

  const subjectNameMap = new Map(opts.subjects.map((s) => [s.id, s.name]));

  // Sort cleanly by subject -> chapter
  const sorted = [...opts.questions].sort((a, b) => {
    const sa = subjectNameMap.get(a.subjectId) || a.subject || 'General';
    const sb = subjectNameMap.get(b.subjectId) || b.subject || 'General';
    const sc = sa.localeCompare(sb);
    if (sc !== 0) return sc;
    return (a.chapter || 'General').localeCompare(b.chapter || 'General');
  });

  const pages: HTMLCanvasElement[] = [];

  const createPage = () => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.textBaseline = 'top';
    pages.push(canvas);
    return { canvas, ctx };
  };

  let { ctx } = createPage();
  let y = TOP_Y;

  // Header Banner on Page 1
  const headerH = 148;
  const grad = ctx.createLinearGradient(MARGIN_X, y, MARGIN_X + CONTENT_W, y + headerH);
  grad.addColorStop(0, '#0a1433');
  grad.addColorStop(0.55, '#1e3a8a');
  grad.addColorStop(1, '#4c1d95');
  drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, headerH, 18);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.fillStyle = '#93c5fd';
  ctx.font = `700 18px ${FONT_STACK}`;
  ctx.fillText('SMART TEST AI  •  Learn · Practice · Test · Improve', MARGIN_X + 28, y + 24);

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 34px ${FONT_STACK}`;
  const titleText = opts.subjectName
    ? `${opts.className} — ${opts.subjectName}`
    : `${opts.className} Question Bank`;
  ctx.fillText(titleText, MARGIN_X + 28, y + 54);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `500 20px ${FONT_STACK}`;
  const metaLine = `${sorted.length} Questions  •  ${
    opts.includeAnswers ? 'With Answers & Explanations' : 'Practice Sheet (Questions Only)'
  }${opts.isStarterFallback ? '  •  Mixed Starter Bank' : ''}`;
  ctx.fillText(metaLine, MARGIN_X + 28, y + 104);

  y += headerH + 34;

  const ensureSpace = (neededH: number) => {
    if (y + neededH > MAX_BODY_Y) {
      const next = createPage();
      ctx = next.ctx;
      y = TOP_Y;
    }
  };

  let currentSubjectHeading = '';
  let currentChapterHeading = '';

  sorted.forEach((q, idx) => {
    const subTitle = opts.subjectName || subjectNameMap.get(q.subjectId) || q.subject || 'General';
    const chapTitle = q.chapter || 'General';

    // Subject Banner when subject changes
    if (subTitle !== currentSubjectHeading) {
      ensureSpace(90);
      currentSubjectHeading = subTitle;
      currentChapterHeading = '';

      drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, 48, 10);
      ctx.fillStyle = '#eff6ff';
      ctx.fill();
      ctx.strokeStyle = '#bfdbfe';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#1e3a8a';
      ctx.font = `700 24px ${FONT_STACK}`;
      ctx.fillText(`Subject: ${subTitle}`, MARGIN_X + 18, y + 11);
      y += 62;
    }

    // Chapter subheading
    if (chapTitle !== currentChapterHeading) {
      ensureSpace(64);
      currentChapterHeading = chapTitle;
      ctx.fillStyle = '#475569';
      ctx.font = `700 20px ${FONT_STACK}`;
      ctx.fillText(`Chapter: ${chapTitle}`, MARGIN_X + 4, y);
      y += 32;
    }

    // Measure question card height cleanly before drawing
    const qFont = `700 23px ${FONT_STACK}`;
    const optFont = `500 20px ${FONT_STACK}`;
    const expFont = `500 18px ${FONT_STACK}`;

    const qLines = wrapTextLines(ctx, `Q${idx + 1}. ${q.text}`, CONTENT_W - 28, qFont);
    const optLinesList = q.options.map((opt, oi) =>
      wrapTextLines(ctx, `${OPTION_LETTERS[oi]})  ${opt || '—'}`, CONTENT_W - 60, optFont)
    );

    const hasAnswer = opts.includeAnswers && q.correctIndex >= 0 && !q.needsVerify;
    const answerText = hasAnswer
      ? `Answer: ${OPTION_LETTERS[q.correctIndex]})${q.explanation ? `  —  ${q.explanation}` : ''}`
      : opts.includeAnswers && q.needsVerify
        ? 'Answer: Verify manually'
        : '';
    const expLines = answerText ? wrapTextLines(ctx, answerText, CONTENT_W - 44, expFont) : [];

    const qHeight = qLines.length * 32;
    const optsHeight = optLinesList.reduce((sum, lines) => sum + lines.length * 28 + 8, 0);
    const expHeight = expLines.length > 0 ? expLines.length * 25 + 22 : 0;
    const cardHeight = 20 + qHeight + 12 + optsHeight + expHeight + 16;

    ensureSpace(cardHeight + 14);

    // Subtle card container
    drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, cardHeight, 12);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    let cy = y + 18;
    ctx.fillStyle = '#0f172a';
    ctx.font = qFont;
    qLines.forEach((line) => {
      ctx.fillText(line, MARGIN_X + 16, cy);
      cy += 32;
    });
    cy += 8;

    optLinesList.forEach((lines, oi) => {
      const isRight = opts.includeAnswers && q.correctIndex === oi && !q.needsVerify;
      if (isRight) {
        drawRoundedRect(ctx, MARGIN_X + 16, cy - 3, CONTENT_W - 32, lines.length * 28 + 6, 8);
        ctx.fillStyle = '#dcfce7';
        ctx.fill();
      }
      ctx.fillStyle = isRight ? '#14532d' : '#334155';
      ctx.font = isRight ? `700 20px ${FONT_STACK}` : optFont;
      lines.forEach((line) => {
        ctx.fillText(line, MARGIN_X + 28, cy);
        cy += 28;
      });
      cy += 8;
    });

    if (expLines.length > 0) {
      drawRoundedRect(ctx, MARGIN_X + 16, cy, CONTENT_W - 32, expLines.length * 25 + 16, 8);
      ctx.fillStyle = '#eef2ff';
      ctx.fill();
      ctx.fillStyle = '#312e81';
      ctx.font = expFont;
      let ey = cy + 8;
      expLines.forEach((line) => {
        ctx.fillText(line, MARGIN_X + 26, ey);
        ey += 25;
      });
    }

    y += cardHeight + 16;
  });

  // Render footer with "Developer: EZAAN" on EVERY page
  const totalPages = pages.length;
  pages.forEach((pageCanvas, pageIdx) => {
    const pCtx = pageCanvas.getContext('2d')!;
    pCtx.strokeStyle = '#cbd5e1';
    pCtx.lineWidth = 1.5;
    pCtx.beginPath();
    pCtx.moveTo(MARGIN_X, FOOTER_Y - 12);
    pCtx.lineTo(MARGIN_X + CONTENT_W, FOOTER_Y - 12);
    pCtx.stroke();

    pCtx.textBaseline = 'top';
    pCtx.fillStyle = '#475569';
    pCtx.font = `600 18px ${FONT_STACK}`;
    pCtx.fillText('SMART TEST AI  •  Developer: EZAAN', MARGIN_X, FOOTER_Y);

    const pageLabel = `Page ${pageIdx + 1} of ${totalPages}`;
    const labelW = pCtx.measureText(pageLabel).width;
    pCtx.fillText(pageLabel, MARGIN_X + CONTENT_W - labelW, FOOTER_Y);
  });

  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const pdfW = doc.internal.pageSize.getWidth();
  const pdfH = doc.internal.pageSize.getHeight();

  pages.forEach((pageCanvas, idx) => {
    if (idx > 0) doc.addPage();
    const imgData = pageCanvas.toDataURL('image/jpeg', 0.92);
    doc.addImage(imgData, 'JPEG', 0, 0, pdfW, pdfH, undefined, 'FAST');
  });

  const safeSlug = `${opts.className}-${opts.subjectName || 'all'}`
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);
  const filename = `smart-test-ai-${safeSlug || 'notes'}.pdf`;
  doc.save(filename);
  return filename;
}
