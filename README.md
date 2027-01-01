# SMART TEST AI

**Learn • Practice • Test • Improve**

Live App: **https://smart-test-ai.ai.studio/**

SMART TEST AI is a fast, mobile-first examination and practice platform built for students. Practice MCQs chapter by chapter, simulate timed exams, scan Hindi & English question papers with OCR, generate practice tests with AI, and track your accuracy and mistakes over time.

---

## Features for Students

- **Live Synced Question Bank**: Automatically syncs subjects, chapters, curated test sets, and questions in real time via Firebase Firestore (with 80 built-in starter MCQs always available offline as fallback).
- **Practice Mode**: Instant green/red answer checking, clear explanations, WebAudio tones, optional Hindi & English voice feedback, answer locking, and configurable auto-advance.
- **Exam Mode**: Countdown timer with auto-submit, mark-for-review flags, question navigator palette, and free answer editing before submission.
- **Flexible Test Sizes**: Take 10, 20, 30, 50, or 100 question tests with optional question and A–D option shuffling.
- **Upload Question Paper (PDF & Image OCR)**: Upload PDF files or JPG/PNG question paper photos (including multi-page papers) to extract English & Hindi text using PDF.js and Tesseract.js OCR, review/edit questions, and launch a live test immediately.
- **AI Question Generator**: Paste study notes or choose a subject, chapter, difficulty, and language (English or Hindi) to generate practice MCQs when running with the backend server.
- **Result Analytics & PDF Export**: Animated circular score ring, grade summary (`Outstanding`, `Excellent`, `Very Good`, `Good`, `Keep Practicing`), accuracy charts, full answer review, PDF report download, and result sharing.
- **My Mistakes**: Automatically collects wrongly answered questions for targeted retry or a one-click **Practice Wrong Questions** test.
- **Profile, History & Theme**: Editable student profile, score progress trend chart, Sound/Voice toggles, and Light/Dark theme switch stored privately on your own device (`localStorage`).

---

## How Students Use It

1. Open **https://smart-test-ai.ai.studio/** on any phone, tablet, or desktop browser—no login required.
2. Pick a subject under **Quick Practice** or click **Start New Test** to choose subject, chapter, difficulty, question count, and **Practice** or **Exam** mode.
3. Have a PDF or photo of a question paper? Open **Upload Paper** to extract text in English or Hindi and turn it into an interactive test.
4. Review your score breakdown, download a PDF report, and revisit **My Mistakes** to master weak areas.

---

## Local Development & Production Build

```bash
# 1. Install dependencies
npm install

# 2. Start full-stack dev server (Express + Vite on http://localhost:3000)
npm run dev

# 3. Type-check
npm run lint

# 4. Build static production bundle (outputs to dist/)
npm run build
```

---

## GitHub Pages Deployment

The Vite config uses a relative `base` (`./` by default, configurable via `VITE_BASE_PATH`) so the production bundle in `dist/` runs cleanly on GitHub Pages or any static file host.

A ready-to-use GitHub Actions workflow is included at `.github/workflows/deploy.yml`:
1. Push your repository to GitHub on the `main` branch.
2. In your repository **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The workflow builds `dist/` and deploys it automatically.

> **Note on Static Hosting**: All core student features—Practice & Exam tests, live Firestore question bank sync, PDF/image OCR paper upload, My Mistakes, Profile & History, PDF result reports, and Sound/Voice feedback—run 100% client-side on static hosts like GitHub Pages. The **AI Question Generator** calls the Express server endpoint (`/api/ai/generate-questions`) and gracefully shows an informational message when no backend server is present.
