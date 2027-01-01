import type { Language } from '../types';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

function playTone(
  frequency: number,
  startOffset: number,
  duration: number,
  type: OscillatorType = 'sine',
  volume = 0.12
) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, ctx.currentTime + startOffset);

  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
  gain.gain.exponentialRampToValueAtTime(volume, ctx.currentTime + startOffset + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.02);
}

export function playCorrectSound(enabled: boolean) {
  if (!enabled) return;
  try {
    playTone(587.33, 0, 0.12, 'triangle', 0.13); // D5
    playTone(880, 0.09, 0.22, 'triangle', 0.14); // A5
  } catch {
    // Audio playback blocked or unsupported
  }
}

export function playWrongSound(enabled: boolean) {
  if (!enabled) return;
  try {
    playTone(230, 0, 0.15, 'sawtooth', 0.08);
    playTone(175, 0.11, 0.24, 'sawtooth', 0.08);
  } catch {
    // Audio playback blocked or unsupported
  }
}

export function playVictorySound(enabled: boolean) {
  if (!enabled) return;
  try {
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
    notes.forEach((freq, i) => {
      playTone(freq, i * 0.11, i === notes.length - 1 ? 0.45 : 0.18, 'triangle', 0.13);
    });
  } catch {
    // Audio playback blocked or unsupported
  }
}

export function stopSpeaking() {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export function speakFeedback(text: string, language: Language, enabled: boolean) {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const targetLang = language === 'Hindi' ? 'hi-IN' : 'en-US';
    utterance.lang = targetLang;
    utterance.rate = language === 'Hindi' ? 0.96 : 1.0;

    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(language === 'Hindi' ? 'hi' : 'en'));
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }

    window.speechSynthesis.speak(utterance);
  } catch {
    // ignore speech errors
  }
}

export function getVoiceAnswerFeedback(
  isCorrect: boolean,
  language: Language,
  correctOptionLabel: string
): string {
  if (language === 'Hindi') {
    return isCorrect
      ? 'शाबाश! सही उत्तर।'
      : `गलत उत्तर। सही उत्तर विकल्प ${correctOptionLabel} है।`;
  }
  return isCorrect
    ? 'Correct answer! Well done.'
    : `Incorrect. The correct answer is option ${correctOptionLabel}.`;
}

export function getVoiceCompletionFeedback(percentage: number, language: Language): string {
  if (language === 'Hindi') {
    return `टेस्ट पूरा हुआ। आपका स्कोर ${Math.round(percentage)} प्रतिशत है।`;
  }
  return `Test complete. You scored ${Math.round(percentage)} percent.`;
}
