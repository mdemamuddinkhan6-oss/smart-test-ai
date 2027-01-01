import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker } from 'tesseract.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractionProgress {
  stage: string;
  progress: number; // 0..100
  fileName: string;
}

export async function extractTextFromPdf(
  file: File,
  onProgress?: (p: ExtractionProgress) => void,
  enableOcrFallback = true,
  ocrLang = 'eng+hin'
): Promise<string> {
  onProgress?.({ stage: 'Reading PDF pages', progress: 8, fileName: file.name });
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const pageTexts: string[] = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    // Preserve approximate line breaks based on Y coordinates
    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const textItem = item as { str: string; transform: number[]; hasEOL?: boolean };
      const y = Math.round(textItem.transform?.[5] ?? 0);
      if (lastY !== null && Math.abs(y - lastY) > 5) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = textItem.str;
      } else {
        currentLine += (currentLine && textItem.str && !currentLine.endsWith(' ') ? ' ' : '') + textItem.str;
      }
      if (textItem.hasEOL) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = '';
        lastY = null;
      } else {
        lastY = y;
      }
    }
    if (currentLine.trim()) lines.push(currentLine.trim());
    pageTexts.push(lines.join('\n'));
    onProgress?.({
      stage: `Extracted page ${i} of ${pdf.numPages}`,
      progress: Math.round(10 + (i / pdf.numPages) * 50),
      fileName: file.name,
    });
  }

  const combined = pageTexts.join('\n\n').trim();
  // If PDF appears to be scanned (very little embedded text), fall back to OCR on rendered pages
  if (combined.length < 40 && enableOcrFallback && pdf.numPages > 0) {
    onProgress?.({ stage: 'Scanned PDF detected — running Hindi + English OCR', progress: 35, fileName: file.name });
    const ocrTexts: string[] = [];
    const worker = await createWorker(ocrLang, 1, {
      logger: (m) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress?.({
            stage: `OCR scanning PDF (${ocrLang})`,
            progress: Math.min(98, Math.round(40 + m.progress * 55)),
            fileName: file.name,
          });
        }
      },
    });
    try {
      const maxPages = Math.min(pdf.numPages, 8);
      for (let i = 1; i <= maxPages; i++) {
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: 1.8 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        const { data } = await worker.recognize(canvas);
        if (data.text.trim()) ocrTexts.push(data.text.trim());
      }
    } finally {
      await worker.terminate();
    }
    return ocrTexts.join('\n\n').trim();
  }

  onProgress?.({ stage: 'PDF extraction complete', progress: 100, fileName: file.name });
  return combined;
}

export async function extractTextFromImages(
  files: File[],
  onProgress?: (p: ExtractionProgress) => void,
  ocrLang = 'eng+hin'
): Promise<string> {
  if (files.length === 0) return '';
  const results: string[] = [];

  onProgress?.({
    stage: `Loading OCR engine (${ocrLang === 'eng+hin' ? 'English + Hindi' : ocrLang})`,
    progress: 5,
    fileName: files[0].name,
  });

  const worker = await createWorker(ocrLang, 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.({
          stage: `Reading text with OCR (${ocrLang === 'eng+hin' ? 'Hindi + English' : ocrLang})`,
          progress: Math.min(99, Math.round(15 + m.progress * 80)),
          fileName: files[0].name,
        });
      }
    },
  });

  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      onProgress?.({
        stage: `Scanning image ${i + 1} of ${files.length}`,
        progress: Math.round(10 + (i / files.length) * 80),
        fileName: f.name,
      });
      const { data } = await worker.recognize(f);
      if (data.text.trim()) {
        results.push(data.text.trim());
      }
    }
  } finally {
    await worker.terminate();
  }

  onProgress?.({ stage: 'OCR complete', progress: 100, fileName: files[files.length - 1].name });
  return results.join('\n\n').trim();
}

export async function extractTextFromAnyPaperFiles(
  files: File[],
  onProgress?: (p: ExtractionProgress) => void,
  ocrLang = 'eng+hin'
): Promise<string> {
  const chunks: string[] = [];
  const images: File[] = [];

  for (const file of files) {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (ext === 'pdf' || file.type === 'application/pdf') {
      const text = await extractTextFromPdf(file, onProgress, true, ocrLang);
      if (text) chunks.push(text);
    } else if (ext === 'txt' || file.type.startsWith('text/')) {
      const text = await file.text();
      if (text.trim()) chunks.push(text.trim());
    } else if (file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'bmp'].includes(ext)) {
      images.push(file);
    }
  }

  if (images.length > 0) {
    const imgText = await extractTextFromImages(images, onProgress, ocrLang);
    if (imgText) chunks.push(imgText);
  }

  return chunks.join('\n\n').trim();
}
