import jsPDF from 'jspdf';
import type { Question, Subject, TestAttempt } from '../types';
import { triggerDownload } from './questionParser';
import { formatDuration } from './testHelpers';

export function getGradeInfo(percentage: number): { grade: string; message: string; colorClass: string } {
  if (percentage >= 90) {
    return {
      grade: 'A+',
      message: 'Outstanding',
      colorClass: 'text-emerald-600 dark:text-emerald-400',
    };
  }
  if (percentage >= 80) {
    return {
      grade: 'A',
      message: 'Excellent',
      colorClass: 'text-blue-600 dark:text-sky-400',
    };
  }
  if (percentage >= 60) {
    return {
      grade: 'B',
      message: 'Very Good',
      colorClass: 'text-indigo-600 dark:text-indigo-400',
    };
  }
  if (percentage >= 40) {
    return {
      grade: 'C',
      message: 'Good',
      colorClass: 'text-amber-600 dark:text-amber-400',
    };
  }
  return {
    grade: 'D',
    message: 'Keep Practicing',
    colorClass: 'text-rose-600 dark:text-rose-400',
  };
}

export function exportAttemptToPdf(attempt: TestAttempt, subjects: Subject[]) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 44;
  let y = 48;

  // Header banner
  doc.setFillColor(12, 20, 40);
  doc.rect(0, 0, pageWidth, 96, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(20);
  doc.setFont('helvetica', 'bold');
  doc.text('SMART TEST AI — Test Report', margin, 42);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(186, 208, 255);
  doc.text('Learn • Practice • Test • Improve', margin, 62);
  doc.text(
    `Student: ${attempt.studentName || 'Student'}   |   Date: ${new Date(attempt.completedAt).toLocaleString()}`,
    margin,
    78
  );

  y = 128;
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(attempt.title, margin, y);
  y += 20;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Mode: ${attempt.mode === 'exam' ? 'Exam Mode' : 'Practice Mode'}   |   Time Taken: ${formatDuration(attempt.timeTakenSeconds)}   |   Grade: ${attempt.grade} (${attempt.message})`,
    margin,
    y
  );
  y += 26;

  // KPI strip
  const stats = [
    ['Total Questions', String(attempt.totalQuestions)],
    ['Correct', String(attempt.correctCount)],
    ['Wrong', String(attempt.wrongCount)],
    ['Unanswered', String(attempt.unansweredCount)],
    ['Score', `${attempt.percentage.toFixed(1)}%`],
    ['Accuracy', `${attempt.accuracy.toFixed(1)}%`],
  ];
  const colW = (pageWidth - margin * 2) / stats.length;
  stats.forEach(([label, value], i) => {
    const x = margin + i * colW;
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(x, y, colW - 6, 46, 5, 5, 'F');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(label, x + 8, y + 17);
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(value, x + 8, y + 36);
    doc.setFont('helvetica', 'normal');
  });

  y += 72;
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Answer Review', margin, y);
  y += 18;

  const subjectMap = new Map(subjects.map((s) => [s.id, s.name]));
  const optionLabels = ['A', 'B', 'C', 'D'];

  attempt.items.forEach((item, idx) => {
    const hasDevanagari = /[\u0900-\u097F]/.test(item.text + item.options.join(''));
    const qText = hasDevanagari
      ? `Q${idx + 1}. [Unicode/Hindi question — view in app for Devanagari rendering]`
      : `Q${idx + 1}. ${item.text}`;

    const lines = doc.splitTextToSize(qText, pageWidth - margin * 2);
    const needed = lines.length * 13 + 46;
    if (y + needed > doc.internal.pageSize.getHeight() - 40) {
      doc.addPage();
      y = 48;
    }

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(lines, margin, y);
    y += lines.length * 13 + 4;

    const statusLabel = item.needsVerify
      ? 'Verify'
      : item.isUnanswered
        ? 'Unanswered'
        : item.isCorrect
          ? 'Correct'
          : 'Wrong';
    const selectedText = item.selectedIndex !== null ? optionLabels[item.selectedIndex] : 'None';
    const correctText = item.correctIndex >= 0 ? optionLabels[item.correctIndex] : 'Verify';
    const subName = subjectMap.get(item.subjectId) || 'General';

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    if (item.isCorrect) doc.setTextColor(22, 163, 74);
    else if (item.isUnanswered) doc.setTextColor(100, 116, 139);
    else if (item.needsVerify) doc.setTextColor(217, 119, 6);
    else doc.setTextColor(220, 38, 38);

    doc.text(
      `Status: ${statusLabel}   |   Your Answer: ${selectedText}   |   Correct Answer: ${correctText}   |   ${subName}`,
      margin,
      y
    );
    y += 14;

    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, pageWidth - margin, y);
    y += 14;
  });

  const safeTitle = attempt.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'result';
  doc.save(`smart-test-ai-${safeTitle}.pdf`);
}

export function exportQuestionsJson(questions: Question[], subjects: Subject[]) {
  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'SMART TEST AI',
    subjects: subjects.map((s) => ({ id: s.id, name: s.name, chapters: s.chapters })),
    questions,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  triggerDownload(blob, `smart-test-ai-questions-${Date.now()}.json`);
}

export function exportQuestionsCsv(questions: Question[], subjects: Subject[]) {
  const subjectMap = new Map(subjects.map((s) => [s.id, s.name]));
  const letters = ['A', 'B', 'C', 'D'];
  const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;

  const header = ['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Answer', 'Explanation', 'Subject', 'Chapter', 'Difficulty', 'Language'];
  const rows = questions.map((q) => [
    esc(q.text),
    esc(q.options[0]),
    esc(q.options[1]),
    esc(q.options[2]),
    esc(q.options[3]),
    esc(q.correctIndex >= 0 ? letters[q.correctIndex] : 'Verify'),
    esc(q.explanation),
    esc(subjectMap.get(q.subjectId) || q.subjectId),
    esc(q.chapter),
    esc(q.difficulty),
    esc(q.language),
  ]);

  const csv = '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `smart-test-ai-questions-${Date.now()}.csv`);
}

export async function shareResultSummary(attempt: TestAttempt): Promise<'shared' | 'copied' | 'failed'> {
  const text = [
    `SMART TEST AI — Test Result`,
    `Test: ${attempt.title}`,
    `Student: ${attempt.studentName}`,
    `Score: ${attempt.percentage.toFixed(1)}% (${attempt.correctCount}/${attempt.totalQuestions} correct)`,
    `Grade: ${attempt.grade} — ${attempt.message}`,
    `Accuracy: ${attempt.accuracy.toFixed(1)}%`,
    `Time: ${formatDuration(attempt.timeTakenSeconds)}`,
  ].join('\n');

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: `SMART TEST AI — ${attempt.title}`, text });
      return 'shared';
    } catch {
      // User dismissed or share blocked — fall through to clipboard
    }
  }

  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
