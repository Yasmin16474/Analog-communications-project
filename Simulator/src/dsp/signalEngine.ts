import {
  analyzeMathSampling,
  applyMediaSampling,
  DEFAULT_MEDIA_SAMPLING_CONFIG,
  detectEncodedAudioSampleRate,
  estimateAudioBandwidthHz,
  parseWavBuffer,
  resampleSignalBuffer,
} from './samplingEngine';
import { MathSignalConfig, SignalData, SignalStats } from './signalTypes';

export const DEFAULT_MATH_SIGNAL_CONFIG: MathSignalConfig = {
  signalType: 'sinusoid',
  amplitudeV: 1.5,
  frequencyHz: 50,
  phaseDeg: 0,
  dcOffsetV: 0,
  dutyCyclePercent: 50,
  pulsePolarity: 'bipolar',
  durationS: 0.1, // 100 ms -> 5 cycles at 50 Hz
  samplingMode: 'auto',
  bandwidthSpecMode: 'auto-harmonics',
  maxHarmonicOrder: 9,
  customBandwidthHz: 500,
  manualSampleRateHz: 2000,
  sampleRateHz: 500,
};

export function generateMathSignal(config: MathSignalConfig): SignalData {
  const {
    signalType,
    amplitudeV,
    frequencyHz,
    phaseDeg,
    dcOffsetV,
    dutyCyclePercent,
    pulsePolarity,
    durationS,
  } = config;

  const { resolvedSampleRateHz: safeFs, samplingInfo } = analyzeMathSampling(config);
  const safeDur = Math.max(0.005, Math.min(2.0, durationS));
  const n = Math.max(8, Math.round(safeDur * safeFs));
  const samples = new Float64Array(n);
  const phiRad = (phaseDeg * Math.PI) / 180;
  const twoPiF = 2 * Math.PI * frequencyHz;
  const phaseCycleOffset = phaseDeg / 360;
  const dutyFrac = Math.max(0.05, Math.min(0.95, dutyCyclePercent / 100));

  for (let i = 0; i < n; i++) {
    const t = i / safeFs;
    if (signalType === 'sinusoid') {
      samples[i] = amplitudeV * Math.cos(twoPiF * t + phiRad) + dcOffsetV;
    } else if (signalType === 'triangular') {
      const u = (((frequencyHz * t + phaseCycleOffset) % 1) + 1) % 1;
      samples[i] = amplitudeV * (4 * Math.abs(u - 0.5) - 1) + dcOffsetV;
    } else {
      const u = (((frequencyHz * t + phaseCycleOffset) % 1) + 1) % 1;
      const isHigh = u < dutyFrac;
      const val =
        pulsePolarity === 'bipolar'
          ? isHigh
            ? amplitudeV
            : -amplitudeV
          : isHigh
            ? amplitudeV
            : 0;
      samples[i] = val + dcOffsetV;
    }
  }

  const labelMap = {
    sinusoid: `Sinusoid (${amplitudeV.toFixed(2)} V, ${frequencyHz} Hz)`,
    triangular: `Triangular (${amplitudeV.toFixed(2)} V, ${frequencyHz} Hz)`,
    pulse: `Pulse (${amplitudeV.toFixed(2)} V, ${frequencyHz} Hz, ${dutyCyclePercent}% duty)`,
  };

  return {
    id: `math-${signalType}`,
    label: labelMap[signalType],
    samples,
    sampleRateHz: safeFs,
    durationS: n / safeFs,
    signalType,
    params: {
      amplitudeV,
      frequencyHz,
      phaseDeg,
      dcOffsetV,
      dutyCyclePercent: signalType === 'pulse' ? dutyCyclePercent : undefined,
      pulsePolarity: signalType === 'pulse' ? pulsePolarity : undefined,
      highestFreqHz: samplingInfo.estimatedMaxFreqHz,
      maxHarmonicOrder: config.maxHarmonicOrder,
    },
    samplingInfo,
    metadata: {
      notes: `Nyquist ${samplingInfo.nyquistConditionMet ? 'OK' : 'Violated'} · f_s = ${safeFs} Hz`,
    },
  };
}

export function computeSignalStats(signal: SignalData): SignalStats {
  const arr = signal.samples;
  const n = arr.length;
  if (n === 0) {
    return {
      minV: 0,
      maxV: 0,
      peakAbsV: 0,
      meanDcV: 0,
      rmsV: 0,
      sampleCount: 0,
      durationS: 0,
      sampleRateHz: signal.sampleRateHz,
    };
  }

  let minV = Infinity;
  let maxV = -Infinity;
  let sum = 0;
  let sumSq = 0;

  for (let i = 0; i < n; i++) {
    const v = arr[i];
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    sum += v;
    sumSq += v * v;
  }

  return {
    minV,
    maxV,
    peakAbsV: Math.max(Math.abs(minV), Math.abs(maxV)),
    meanDcV: sum / n,
    rmsV: Math.sqrt(sumSq / n),
    sampleCount: n,
    durationS: signal.durationS,
    sampleRateHz: signal.sampleRateHz,
  };
}

/**
 * Samples a SignalData buffer at continuous time t (in seconds) using smooth cubic Catmull-Rom
 * interpolation. Periodic signals wrap seamlessly; finite media clips clamp/zero-pad cleanly.
 */
export function sampleSignalAtTime(
  signal: SignalData,
  tSeconds: number,
  wrapPeriodic?: boolean,
): number {
  const arr = signal.samples;
  const n = arr.length;
  if (n === 0) return 0;
  if (n === 1) return arr[0];

  const isPeriodic =
    wrapPeriodic ??
    (signal.signalType === 'sinusoid' ||
      signal.signalType === 'triangular' ||
      signal.signalType === 'pulse');

  const fs = signal.sampleRateHz;
  let idxF = tSeconds * fs;

  if (isPeriodic) {
    idxF = ((idxF % n) + n) % n;
    const i1 = Math.floor(idxF) % n;
    const t = idxF - Math.floor(idxF);
    const i0 = (i1 - 1 + n) % n;
    const i2 = (i1 + 1) % n;
    const i3 = (i1 + 2) % n;
    if (signal.signalType === 'pulse') {
      return arr[i1] * (1 - t) + arr[i2] * t;
    }
    const p0 = arr[i0];
    const p1 = arr[i1];
    const p2 = arr[i2];
    const p3 = arr[i3];
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      0.5 *
      (2 * p1 +
        (-p0 + p2) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
    );
  }

  if (idxF < 0 || idxF >= n - 1) {
    if (idxF >= -0.5 && idxF < 0) return arr[0];
    if (idxF >= n - 1 && idxF <= n - 0.5) return arr[n - 1];
    return 0;
  }

  const i1 = Math.floor(idxF);
  const t = idxF - i1;
  const i0 = Math.max(0, i1 - 1);
  const i2 = Math.min(n - 1, i1 + 1);
  const i3 = Math.min(n - 1, i1 + 2);
  const p0 = arr[i0];
  const p1 = arr[i1];
  const p2 = arr[i2];
  const p3 = arr[i3];
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Estimates dominant frequency of an arbitrary real signal via zero-crossing analysis.
 */
export function estimateDominantFrequencyHz(
  samples: Float64Array,
  sampleRateHz: number,
): number {
  const nProbe = Math.min(samples.length, 4096);
  if (nProbe < 32) return 50;
  let zeroCrossings = 0;
  let sum = 0;
  for (let i = 0; i < nProbe; i++) sum += samples[i];
  const mean = sum / nProbe;
  for (let i = 1; i < nProbe; i++) {
    const a = samples[i - 1] - mean;
    const b = samples[i] - mean;
    if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) zeroCrossings++;
  }
  const dur = nProbe / sampleRateHz;
  const est = zeroCrossings / (2 * Math.max(1e-6, dur));
  return Math.max(10, Math.min(sampleRateHz * 0.45, Math.round(est)));
}

async function decodeWithNativeOrWebAudio(
  arrayBuffer: ArrayBuffer,
): Promise<{
  mono: Float64Array;
  sampleRateHz: number;
  channels: number;
  durationS: number;
}> {
  // 1. Direct RIFF/WAV parser preserves exact file sampleRateHz without browser AudioContext resampling
  const wav = parseWavBuffer(arrayBuffer);
  if (wav) {
    return {
      mono: wav.samples,
      sampleRateHz: wav.sampleRateHz,
      channels: wav.channels,
      durationS: wav.durationS,
    };
  }

  // 2. For encoded formats (MP3, FLAC, OGG, M4A, MP4), inspect header sample rate first
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser.');
  }

  const detectedHeaderRate = detectEncodedAudioSampleRate(arrayBuffer);
  let ctx: AudioContext;
  try {
    ctx = detectedHeaderRate ? new AudioCtx({ sampleRate: detectedHeaderRate }) : new AudioCtx();
  } catch {
    ctx = new AudioCtx();
  }

  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const numChannels = decoded.numberOfChannels;
    const len = decoded.length;
    const mono = new Float64Array(len);

    for (let ch = 0; ch < numChannels; ch++) {
      const chData = decoded.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        mono[i] += chData[i] / numChannels;
      }
    }

    return {
      mono,
      sampleRateHz: decoded.sampleRate,
      channels: numChannels,
      durationS: decoded.duration,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Decodes an uploaded audio file into a mono SignalData object, reading original
 * sampling rate metadata, estimating signal bandwidth, and applying Nyquist validation.
 */
export async function decodeAudioFile(file: File): Promise<SignalData> {
  const arrayBuffer = await file.arrayBuffer();
  const { mono, sampleRateHz, channels, durationS } =
    await decodeWithNativeOrWebAudio(arrayBuffer);

  let maxAbs = 0;
  let sum = 0;
  for (let i = 0; i < mono.length; i++) {
    const a = Math.abs(mono[i]);
    if (a > maxAbs) maxAbs = a;
    sum += mono[i];
  }

  const estFreq = estimateDominantFrequencyHz(mono, sampleRateHz);
  const estBwHz = estimateAudioBandwidthHz(mono, sampleRateHz);
  const objectUrl = URL.createObjectURL(file);

  const rawSignal: SignalData = {
    id: `audio-${Date.now()}`,
    label: `Audio: ${file.name}`,
    samples: mono,
    sampleRateHz,
    durationS,
    signalType: 'audio',
    params: {
      amplitudeV: maxAbs || 1,
      frequencyHz: estFreq,
      phaseDeg: 0,
      dcOffsetV: sum / Math.max(1, mono.length),
      highestFreqHz: estBwHz,
    },
    samplingInfo: {
      mode: 'auto',
      originalSampleRateHz: sampleRateHz,
      selectedSampleRateHz: sampleRateHz,
      recommendedSampleRateHz: sampleRateHz,
      estimatedMaxFreqHz: estBwHz,
      requiredBandwidthHz: estBwHz,
      nyquistFreqHz: sampleRateHz / 2,
      nyquistMinimumFsHz: 2 * estBwHz,
      samplingPeriodMs: 1000 / sampleRateHz,
      safetyMarginRatio: sampleRateHz / Math.max(1, 2 * estBwHz),
      nyquistStatus: 'satisfied',
      nyquistConditionMet: true,
      sourceFsSufficient: true,
      resampled: false,
      resamplingMethod: 'none-original-preserved',
      reasoning: '',
      warningText: null,
      aliasingNote: null,
    },
    metadata: {
      fileName: file.name,
      fileFormat: file.type || file.name.split('.').pop()?.toUpperCase() || 'Audio',
      channels,
      originalSampleRateHz: sampleRateHz,
      estimatedBandwidthHz: estBwHz,
      hasAudioTrack: true,
      audioObjectUrl: objectUrl,
      notes: `${channels} ch · ${sampleRateHz} Hz · ${durationS.toFixed(2)} s`,
    },
  };

  return applyMediaSampling(rawSignal, DEFAULT_MEDIA_SAMPLING_CONFIG);
}

export const MAX_VIDEO_DURATION_S = 30.0;

export interface VideoUploadResult {
  videoUrl: string;
  durationS: number;
  fileName: string;
  fileFormat: string;
  hasAudio: boolean;
  audioSignal: SignalData | null;
}

/**
 * Validates uploaded video (<= 30 seconds), preserves original video frame rate & playback URL,
 * and extracts the audio track with independent audio sampling rate & Nyquist validation.
 */
export async function processVideoUpload(file: File): Promise<VideoUploadResult> {
  const supportedMimePrefixes = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'];
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const supportedExts = ['mp4', 'webm', 'ogv', 'ogg', 'mov', 'm4v'];

  if (
    file.type &&
    !supportedMimePrefixes.some((p) => file.type.startsWith(p)) &&
    !supportedExts.includes(ext)
  ) {
    throw new Error(
      `Unsupported video format (${file.type || ext}). Supported formats: MP4, WebM, OGG, MOV.`,
    );
  }

  const videoUrl = URL.createObjectURL(file);

  const durationS = await new Promise<number>((resolve, reject) => {
    const vid = document.createElement('video');
    vid.preload = 'metadata';
    vid.onloadedmetadata = () => {
      const dur = vid.duration;
      if (!Number.isFinite(dur) || dur <= 0) {
        reject(new Error('Could not read video duration metadata.'));
        return;
      }
      resolve(dur);
    };
    vid.onerror = () => {
      reject(new Error('Browser could not decode this video file format.'));
    };
    vid.src = videoUrl;
  }).catch((err) => {
    URL.revokeObjectURL(videoUrl);
    throw err;
  });

  if (durationS > MAX_VIDEO_DURATION_S) {
    URL.revokeObjectURL(videoUrl);
    throw new Error(
      `Video duration is ${durationS.toFixed(1)} s, which exceeds the 30.0-second maximum limit.`,
    );
  }

  let audioSignal: SignalData | null = null;
  let hasAudio = false;
  try {
    const buf = await file.arrayBuffer();
    const { mono, sampleRateHz, channels, durationS: audioDur } =
      await decodeWithNativeOrWebAudio(buf);

    let maxAbs = 0;
    let sum = 0;
    for (let i = 0; i < mono.length; i++) {
      const a = Math.abs(mono[i]);
      if (a > maxAbs) maxAbs = a;
      sum += mono[i];
    }
    const estFreq = estimateDominantFrequencyHz(mono, sampleRateHz);
    const estBwHz = estimateAudioBandwidthHz(mono, sampleRateHz);
    hasAudio = true;

    const rawVideoAudio: SignalData = {
      id: `video-audio-${Date.now()}`,
      label: `Video Audio: ${file.name}`,
      samples: mono,
      sampleRateHz,
      durationS: audioDur,
      signalType: 'video-audio',
      params: {
        amplitudeV: maxAbs || 1,
        frequencyHz: estFreq,
        phaseDeg: 0,
        dcOffsetV: sum / Math.max(1, mono.length),
        highestFreqHz: estBwHz,
      },
      samplingInfo: {
        mode: 'auto',
        originalSampleRateHz: sampleRateHz,
        selectedSampleRateHz: sampleRateHz,
        recommendedSampleRateHz: sampleRateHz,
        estimatedMaxFreqHz: estBwHz,
        requiredBandwidthHz: estBwHz,
        nyquistFreqHz: sampleRateHz / 2,
        nyquistMinimumFsHz: 2 * estBwHz,
        samplingPeriodMs: 1000 / sampleRateHz,
        safetyMarginRatio: sampleRateHz / Math.max(1, 2 * estBwHz),
        nyquistStatus: 'satisfied',
        nyquistConditionMet: true,
        sourceFsSufficient: true,
        resampled: false,
        resamplingMethod: 'none-original-preserved',
        reasoning: '',
        warningText: null,
        aliasingNote: null,
      },
      metadata: {
        fileName: file.name,
        fileFormat: file.type || ext.toUpperCase(),
        channels,
        originalSampleRateHz: sampleRateHz,
        estimatedBandwidthHz: estBwHz,
        hasAudioTrack: true,
        videoObjectUrl: videoUrl,
        videoDurationS: durationS,
        videoFrameRateNote: 'Original video frame rate preserved independently of extracted audio f_s',
        notes: `Extracted audio (${channels} ch, ${sampleRateHz} Hz) from ${durationS.toFixed(1)} s video`,
      },
    };

    audioSignal = applyMediaSampling(rawVideoAudio, DEFAULT_MEDIA_SAMPLING_CONFIG);
  } catch {
    hasAudio = false;
    audioSignal = null;
  }

  return {
    videoUrl,
    durationS,
    fileName: file.name,
    fileFormat: file.type || ext.toUpperCase(),
    hasAudio,
    audioSignal,
  };
}

/**
 * Encodes a mono floating-point sample array into a playable 16-bit PCM WAV Blob URL.
 * If sampleRateHz < 8000 Hz, upsamples only the temporary playback buffer to 8000 Hz
 * for browser <audio> compatibility without altering the DSP SignalData sampleRateHz.
 */
export function createWavBlobUrl(samples: Float64Array, sampleRateHz: number): string {
  const playbackRate = sampleRateHz < 8000 ? 8000 : Math.round(sampleRateHz);
  const playbackSamples =
    sampleRateHz < 8000
      ? resampleSignalBuffer(samples, sampleRateHz, playbackRate, false)
      : samples;

  const n = playbackSamples.length;
  const buffer = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  let peak = 1;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(playbackSamples[i]);
    if (a > peak) peak = a;
  }
  const scale = peak > 1 ? 1 / peak : 1;

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, playbackRate, true);
  view.setUint32(28, playbackRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, n * 2, true);

  for (let i = 0; i < n; i++) {
    const clamped = Math.max(-1, Math.min(1, playbackSamples[i] * scale));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}
