export interface DecodedClip {
  buffer: AudioBuffer;
  durationSec: number;
}

export interface TtsClipResult {
  clip: DecodedClip | null;
  voiceLabel: string;
  serverAvailable: boolean;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Trim leading/trailing silence from an AudioBuffer while keeping short edge padding.
 */
export function trimSilenceFromBuffer(ctx: AudioContext, buf: AudioBuffer, threshold = 0.008): AudioBuffer {
  const numChannels = buf.numberOfChannels;
  const sampleRate = buf.sampleRate;
  const length = buf.length;
  if (length === 0) return buf;

  let firstSample = length;
  let lastSample = 0;

  for (let ch = 0; ch < numChannels; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      if (Math.abs(data[i]) > threshold) {
        if (i < firstSample) firstSample = i;
        if (i > lastSample) lastSample = i;
      }
    }
  }

  if (firstSample >= lastSample) {
    return buf;
  }

  const padSamples = Math.floor(sampleRate * 0.05);
  const start = Math.max(0, firstSample - padSamples);
  const end = Math.min(length, lastSample + padSamples);
  const outLen = Math.max(1, end - start);

  const trimmed = ctx.createBuffer(numChannels, outLen, sampleRate);
  for (let ch = 0; ch < numChannels; ch++) {
    const src = buf.getChannelData(ch);
    const dst = trimmed.getChannelData(ch);
    dst.set(src.subarray(start, end));
  }
  return trimmed;
}

/**
 * Normalize loudness per clip (RMS target + peak ceiling) so successive questions sound balanced.
 */
export function normalizeAudioBuffer(ctx: AudioContext, buf: AudioBuffer): AudioBuffer {
  const numChannels = buf.numberOfChannels;
  const length = buf.length;
  if (length === 0) return buf;

  let peak = 0;
  let sumSq = 0;
  let totalCount = 0;

  for (let ch = 0; ch < numChannels; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
      sumSq += data[i] * data[i];
    }
    totalCount += length;
  }

  if (peak < 1e-4) return buf;
  const rms = Math.sqrt(sumSq / Math.max(1, totalCount));
  const targetRms = 0.17;
  const rmsGain = rms > 1e-4 ? targetRms / rms : 1;
  const maxPeakGain = 0.88 / peak;
  const gain = Math.min(rmsGain, maxPeakGain, 4.0);

  const normalized = ctx.createBuffer(numChannels, length, buf.sampleRate);
  for (let ch = 0; ch < numChannels; ch++) {
    const src = buf.getChannelData(ch);
    const dst = normalized.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      dst[i] = Math.max(-0.98, Math.min(0.98, src[i] * gain));
    }
  }
  return normalized;
}

export async function fetchGeminiCharonClip(
  ctx: AudioContext,
  text: string,
  language: 'Hindi' | 'English',
  signal?: AbortSignal
): Promise<TtsClipResult> {
  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language }),
      signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return {
        clip: null,
        voiceLabel: 'Voice: Browser Hindi (fallback)',
        serverAvailable: false,
      };
    }
    const data = (await res.json()) as { audioBase64?: string; voice?: string };
    if (!data.audioBase64) {
      return {
        clip: null,
        voiceLabel: 'Voice: Browser Hindi (fallback)',
        serverAvailable: false,
      };
    }

    const rawBytes = base64ToArrayBuffer(data.audioBase64);
    const decoded = await ctx.decodeAudioData(rawBytes);
    const trimmed = trimSilenceFromBuffer(ctx, decoded);
    const normalized = normalizeAudioBuffer(ctx, trimmed);

    return {
      clip: {
        buffer: normalized,
        durationSec: normalized.duration,
      },
      voiceLabel: data.voice ? `Voice: ${data.voice}` : 'Voice: Gemini Charon',
      serverAvailable: true,
    };
  } catch {
    return {
      clip: null,
      voiceLabel: 'Voice: Browser Hindi (fallback)',
      serverAvailable: false,
    };
  }
}

interface CachedRawAudio {
  wavBytes: ArrayBuffer;
  voiceLabel: string;
}

const rawTtsCache = new Map<string, CachedRawAudio>();

export async function fetchGeminiCharonClipCached(
  ctx: AudioContext,
  text: string,
  language: 'Hindi' | 'English',
  signal?: AbortSignal
): Promise<TtsClipResult> {
  const key = `${language}::${text.trim()}`;
  const cached = rawTtsCache.get(key);
  if (cached) {
    try {
      const copy = cached.wavBytes.slice(0);
      const decoded = await ctx.decodeAudioData(copy);
      const trimmed = trimSilenceFromBuffer(ctx, decoded);
      const normalized = normalizeAudioBuffer(ctx, trimmed);
      return {
        clip: { buffer: normalized, durationSec: normalized.duration },
        voiceLabel: cached.voiceLabel,
        serverAvailable: true,
      };
    } catch {
      rawTtsCache.delete(key);
    }
  }

  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language }),
      signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return {
        clip: null,
        voiceLabel: 'Voice: Browser Hindi (fallback)',
        serverAvailable: false,
      };
    }
    const data = (await res.json()) as { audioBase64?: string; voice?: string };
    if (!data.audioBase64) {
      return {
        clip: null,
        voiceLabel: 'Voice: Browser Hindi (fallback)',
        serverAvailable: false,
      };
    }

    const rawBytes = base64ToArrayBuffer(data.audioBase64);
    const voiceLabel = data.voice ? `Voice: ${data.voice}` : 'Voice: Gemini Charon';
    if (rawTtsCache.size > 120) {
      const firstKey = rawTtsCache.keys().next().value;
      if (firstKey) rawTtsCache.delete(firstKey);
    }
    rawTtsCache.set(key, { wavBytes: rawBytes.slice(0), voiceLabel });

    const decoded = await ctx.decodeAudioData(rawBytes);
    const trimmed = trimSilenceFromBuffer(ctx, decoded);
    const normalized = normalizeAudioBuffer(ctx, trimmed);

    return {
      clip: { buffer: normalized, durationSec: normalized.duration },
      voiceLabel,
      serverAvailable: true,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      clip: null,
      voiceLabel: 'Voice: Browser Hindi (fallback)',
      serverAvailable: false,
    };
  }
}

export async function runTasksWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency = 4,
  signal?: AbortSignal,
  onStep?: (completed: number, total: number) => void
): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let nextIdx = 0;
  let completed = 0;

  const worker = async () => {
    while (nextIdx < tasks.length) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const idx = nextIdx++;
      results[idx] = await tasks[idx]();
      completed++;
      onStep?.(completed, tasks.length);
    }
  };

  const workerCount = Math.min(concurrency, Math.max(1, tasks.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

export interface AmbientMusicController {
  stop: () => void;
}

/**
 * Low-level calm background pad mixed into MediaStreamDestination via GainNode.
 */
export function startBackgroundMusicPad(
  ctx: AudioContext,
  destination: AudioNode,
  volume = 0.055
): AmbientMusicController {
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.001, ctx.currentTime);
  master.gain.exponentialRampToValueAtTime(Math.max(0.01, volume), ctx.currentTime + 1.0);
  master.connect(destination);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(620, ctx.currentTime);
  filter.connect(master);

  const freqs = [220, 277.18, 329.63, 440]; // Warm A-major/ambient chord pad
  const oscs: OscillatorNode[] = [];
  freqs.forEach((f, idx) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(f, ctx.currentTime);
    g.gain.setValueAtTime(idx === 0 ? 0.36 : 0.2, ctx.currentTime);
    osc.connect(g);
    g.connect(filter);
    osc.start();
    oscs.push(osc);
  });

  // Gentle LFO breathing modulation
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.frequency.setValueAtTime(0.18, ctx.currentTime);
  lfoGain.gain.setValueAtTime(140, ctx.currentTime);
  lfo.connect(lfoGain);
  lfoGain.connect(filter.frequency);
  lfo.start();

  return {
    stop: () => {
      try {
        master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15);
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        oscs.forEach((o) => {
          try {
            o.stop();
            o.disconnect();
          } catch {
            // ignore
          }
        });
        try {
          lfo.stop();
          lfo.disconnect();
          filter.disconnect();
          master.disconnect();
        } catch {
          // ignore
        }
      }, 260);
    },
  };
}

export function playSoftCueChime(ctx: AudioContext, destination: AudioNode, kind: 'question' | 'answer') {
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    if (kind === 'answer') {
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(880, now + 0.08);
    } else {
      osc.frequency.setValueAtTime(440, now);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(now);
    osc.stop(now + 0.3);
  } catch {
    // ignore
  }
}
