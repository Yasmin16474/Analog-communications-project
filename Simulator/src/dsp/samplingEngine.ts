import { computeFftAmplitudeSpectrum } from './fft';
import { BiquadSection, runZeroPhaseBiquadCascade } from './filters';
import {
  MathSignalConfig,
  MediaSamplingConfig,
  NyquistStatus,
  SamplingAnalysisInfo,
  SignalData,
} from './signalTypes';

export const DEFAULT_MEDIA_SAMPLING_CONFIG: MediaSamplingConfig = {
  samplingMode: 'auto',
  manualSampleRateHz: 16000,
  useCustomRequiredBandwidth: false,
  customRequiredBandwidthHz: 4000,
  applyAntiAliasingOnDownsample: true,
};

/**
 * Computes exact aliased frequency in [0, fs/2] for a tone at fHz sampled at fsHz.
 */
export function computeAliasedFrequencyHz(fHz: number, fsHz: number): number {
  if (fsHz <= 0) return 0;
  const mod = ((Math.abs(fHz) % fsHz) + fsHz) % fsHz;
  return mod <= fsHz / 2 ? mod : fsHz - mod;
}

/**
 * Computes automatic sampling frequency from f_max using Nyquist theorem (fs > 2 * f_max)
 * with a 5x safety margin above Nyquist minimum (10 * f_max), bounded cleanly to [500, 192000] Hz.
 */
export function computeRecommendedSampleRateHz(fMaxHz: number): number {
  const safeMax = Math.max(1, fMaxHz);
  const nyquistMin = 2 * safeMax;
  const safetyMultiplier = 5; // 5 * (2 * f_max) = 10 * f_max
  const raw = Math.max(500, nyquistMin * safetyMultiplier);
  const rounded =
    raw < 2000 ? Math.ceil(raw / 50) * 50 : Math.ceil(raw / 100) * 100;
  return Math.min(192_000, Math.max(500, rounded));
}

/**
 * Determines highest significant frequency f_max for mathematically generated signals.
 */
export function estimateMathBandwidthHz(config: MathSignalConfig): {
  fMaxHz: number;
  harmonicSummary: string;
  effectiveHarmonicOrder: number;
} {
  const f0 = Math.max(1, config.frequencyHz);

  if (config.signalType === 'sinusoid') {
    if (config.bandwidthSpecMode === 'custom-bandwidth') {
      const bw = Math.max(f0, config.customBandwidthHz);
      return {
        fMaxHz: bw,
        harmonicSummary: `Sinusoid f₀ = ${f0} Hz · Custom target BW = ${bw.toFixed(0)} Hz`,
        effectiveHarmonicOrder: Math.max(1, Math.round(bw / f0)),
      };
    }
    return {
      fMaxHz: f0,
      harmonicSummary: `Pure sinusoid: single component at f₀ = ${f0} Hz`,
      effectiveHarmonicOrder: 1,
    };
  }

  if (config.signalType === 'triangular') {
    if (config.bandwidthSpecMode === 'custom-bandwidth') {
      const bw = Math.max(f0, config.customBandwidthHz);
      return {
        fMaxHz: bw,
        harmonicSummary: `Triangular wave (1/n² odd harmonics) · Custom target BW = ${bw.toFixed(0)} Hz`,
        effectiveHarmonicOrder: Math.max(1, Math.round(bw / f0)),
      };
    }
    const reqOrder = Math.max(1, Math.round(config.maxHarmonicOrder));
    const oddOrder = reqOrder <= 1 ? 1 : reqOrder % 2 === 1 ? reqOrder : reqOrder - 1;
    const fMax = oddOrder * f0;
    const relAmpPct = (100 / (oddOrder * oddOrder)).toFixed(2);
    return {
      fMaxHz: fMax,
      harmonicSummary: `Odd harmonics 1..${oddOrder} (f_max = ${oddOrder}·f₀ = ${fMax} Hz; ${oddOrder}th harmonic = ${relAmpPct}% of A₁)`,
      effectiveHarmonicOrder: oddOrder,
    };
  }

  // Pulse signal: accounts for repetition frequency f0, pulse width tau_p = D * T0, and harmonics
  const dutyFrac = Math.max(0.05, Math.min(0.95, config.dutyCyclePercent / 100));
  const minEdgeFrac = Math.min(dutyFrac, 1 - dutyFrac);
  const pulseWidthMs = (dutyFrac / f0) * 1000;
  const effEdgeMs = (minEdgeFrac / f0) * 1000;
  // At least 2 sinc main lobes beyond 1 / min_edge_duration
  const minHarmonicFromWidth = Math.min(45, Math.ceil(2 / minEdgeFrac));

  if (config.bandwidthSpecMode === 'custom-bandwidth') {
    const bw = Math.max(f0, config.customBandwidthHz);
    return {
      fMaxHz: bw,
      harmonicSummary: `Pulse τ_p = ${pulseWidthMs.toFixed(2)} ms (edge ${effEdgeMs.toFixed(2)} ms) · Custom BW = ${bw.toFixed(0)} Hz`,
      effectiveHarmonicOrder: Math.max(1, Math.round(bw / f0)),
    };
  }

  const effOrder = Math.max(
    Math.max(1, Math.round(config.maxHarmonicOrder)),
    minHarmonicFromWidth,
  );
  const fMax = effOrder * f0;
  return {
    fMaxHz: fMax,
    harmonicSummary: `Pulse f₀=${f0} Hz, τ_p=${pulseWidthMs.toFixed(2)} ms (${config.dutyCyclePercent}%) → significant harmonics up to H=${effOrder} (${fMax} Hz)`,
    effectiveHarmonicOrder: effOrder,
  };
}

/**
 * Performs full Nyquist evaluation and resolves the processing sample rate for a math signal.
 */
export function analyzeMathSampling(config: MathSignalConfig): {
  resolvedSampleRateHz: number;
  samplingInfo: SamplingAnalysisInfo;
} {
  const { fMaxHz, harmonicSummary } = estimateMathBandwidthHz(config);
  const recommendedFs = computeRecommendedSampleRateHz(fMaxHz);
  const selectedFs =
    config.samplingMode === 'auto'
      ? recommendedFs
      : Math.max(20, Math.min(192_000, Math.round(config.manualSampleRateHz)));

  const nyquistMinFs = 2 * fMaxHz;
  const nyquistFreqHz = selectedFs / 2;
  const nyquistConditionMet = selectedFs > nyquistMinFs;
  const safetyMarginRatio = nyquistMinFs > 0 ? selectedFs / nyquistMinFs : 1;

  let warningText: string | null = null;
  let aliasingNote: string | null = null;
  if (!nyquistConditionMet) {
    const aliasF0 = computeAliasedFrequencyHz(config.frequencyHz, selectedFs);
    const aliasFMax = computeAliasedFrequencyHz(fMaxHz, selectedFs);
    warningText = `Nyquist violation: f_s (${selectedFs.toLocaleString()} Hz) ≤ 2·f_max (${nyquistMinFs.toLocaleString()} Hz). Components above f_N = ${nyquistFreqHz.toLocaleString()} Hz alias below Nyquist.`;
    aliasingNote =
      config.frequencyHz >= nyquistFreqHz
        ? `Fundamental ${config.frequencyHz} Hz aliases to ${aliasF0.toFixed(1)} Hz`
        : `Upper harmonics near ${fMaxHz.toFixed(0)} Hz fold back to ${aliasFMax.toFixed(1)} Hz`;
  }

  const reasoning =
    config.samplingMode === 'auto'
      ? `f_max = ${fMaxHz.toFixed(0)} Hz → Nyquist minimum 2·f_max = ${nyquistMinFs.toFixed(0)} Hz → Auto f_s = ${selectedFs.toLocaleString()} Hz (${safetyMarginRatio.toFixed(1)}× Nyquist min).`
      : `Manual f_s = ${selectedFs.toLocaleString()} Hz (f_N = ${nyquistFreqHz.toFixed(1)} Hz vs. required f_max = ${fMaxHz.toFixed(0)} Hz; ${safetyMarginRatio.toFixed(2)}× Nyquist min).`;

  return {
    resolvedSampleRateHz: selectedFs,
    samplingInfo: {
      mode: config.samplingMode,
      originalSampleRateHz: null,
      selectedSampleRateHz: selectedFs,
      recommendedSampleRateHz: recommendedFs,
      estimatedMaxFreqHz: fMaxHz,
      requiredBandwidthHz: fMaxHz,
      nyquistFreqHz,
      nyquistMinimumFsHz: nyquistMinFs,
      samplingPeriodMs: 1000 / selectedFs,
      safetyMarginRatio,
      nyquistStatus: nyquistConditionMet ? 'satisfied' : 'undersampled',
      nyquistConditionMet,
      sourceFsSufficient: true,
      resampled: false,
      resamplingMethod: 'none-direct-synthesis',
      reasoning,
      warningText,
      aliasingNote,
      harmonicSummary,
    },
  };
}

/**
 * Estimates active signal bandwidth from FFT energy & -40 dB spectral floor (ignoring DC).
 */
export function estimateAudioBandwidthHz(
  samples: Float64Array,
  sampleRateHz: number,
): number {
  const n = samples.length;
  if (n < 32 || sampleRateHz <= 0) {
    return Math.max(50, Math.min(4000, sampleRateHz * 0.4));
  }

  // Pick a non-silent segment up to 16384 samples
  const probeLen = Math.min(n, 16384);
  let bestOffset = 0;
  if (n > probeLen) {
    let bestEnergy = -1;
    const step = Math.max(1, Math.floor((n - probeLen) / 6));
    for (let off = 0; off + probeLen <= n; off += step) {
      let e = 0;
      for (let i = 0; i < probeLen; i += 8) {
        const v = samples[off + i];
        e += v * v;
      }
      if (e > bestEnergy) {
        bestEnergy = e;
        bestOffset = off;
      }
    }
  }

  const slice = samples.subarray(bestOffset, bestOffset + probeLen);
  const spec = computeFftAmplitudeSpectrum(slice, sampleRateHz, 2048);
  const { frequenciesHz, magnitudesV } = spec;

  let maxAc = 0;
  let totalAcPower = 0;
  for (let k = 1; k < magnitudesV.length; k++) {
    const m = magnitudesV[k];
    if (m > maxAc) maxAc = m;
    totalAcPower += m * m;
  }

  if (maxAc < 1e-8 || totalAcPower < 1e-14) {
    return Math.round(Math.min(4000, sampleRateHz * 0.4));
  }

  // 99.5% cumulative AC energy edge + -40 dB spectral threshold
  const targetPower = totalAcPower * 0.995;
  const threshold = maxAc * 0.01;
  let cumPower = 0;
  let energyEdgeHz = frequenciesHz[1] ?? 50;
  let peakEdgeHz = frequenciesHz[1] ?? 50;

  for (let k = 1; k < magnitudesV.length; k++) {
    const m = magnitudesV[k];
    cumPower += m * m;
    if (cumPower <= targetPower) {
      energyEdgeHz = frequenciesHz[k];
    }
    if (m >= threshold) {
      peakEdgeHz = frequenciesHz[k];
    }
  }

  const est = Math.max(energyEdgeHz, Math.min(peakEdgeHz, sampleRateHz * 0.49));
  return Math.max(20, Math.min(Math.round(sampleRateHz * 0.495), Math.round(est / 10) * 10));
}

function designButterworthLowpassBiquads(
  sampleRateHz: number,
  cutoffHz: number,
  order = 4,
): BiquadSection[] {
  const safeCutoff = Math.max(10, Math.min(0.45 * sampleRateHz, cutoffHz));
  const K = Math.tan((Math.PI * safeCutoff) / sampleRateHz);
  const K2 = K * K;
  const pairs = Math.max(1, Math.floor(order / 2));
  const sections: BiquadSection[] = [];

  for (let k = 0; k < pairs; k++) {
    const theta = (Math.PI * (2 * k + 1)) / (2 * (pairs * 2));
    const alpha = 2 * Math.cos(theta);
    const norm = 1 / (1 + alpha * K + K2);
    const b0 = K2 * norm;
    sections.push({
      b0,
      b1: 2 * b0,
      b2: b0,
      a1: 2 * (K2 - 1) * norm,
      a2: (1 - alpha * K + K2) * norm,
    });
  }
  return sections;
}

/**
 * Resamples a real-valued buffer from srcFs to dstFs while preserving total duration.
 * - Downsampling applies zero-phase anti-aliasing Butterworth LPF (unless disabled for aliasing demos).
 * - Upsampling uses windowed-sinc (Lanczos-4) interpolation to prevent high-frequency imaging.
 */
export function resampleSignalBuffer(
  samples: Float64Array,
  srcFs: number,
  dstFs: number,
  applyAntiAliasing = true,
): Float64Array {
  const nIn = samples.length;
  if (nIn === 0 || srcFs <= 0 || dstFs <= 0) return new Float64Array(0);
  if (Math.abs(srcFs - dstFs) < 0.5) {
    return new Float64Array(samples);
  }

  const durationS = nIn / srcFs;
  const nOut = Math.max(16, Math.round(durationS * dstFs));
  const out = new Float64Array(nOut);

  let sourceForInterp = samples;
  if (dstFs < srcFs && applyAntiAliasing) {
    const aaCutoff = Math.max(10, Math.min(0.44 * dstFs, 0.45 * srcFs));
    const lpfSections = designButterworthLowpassBiquads(srcFs, aaCutoff, 4);
    sourceForInterp = runZeroPhaseBiquadCascade(
      samples,
      lpfSections,
      Math.min(256, Math.max(16, Math.round(0.01 * srcFs))),
    );
  }

  // Use Lanczos-4 windowed sinc for smooth bandlimited interpolation (or linear if unfiltered downsample)
  const useSinc = dstFs > srcFs || applyAntiAliasing;
  const a = 4;

  for (let k = 0; k < nOut; k++) {
    const t = k / dstFs;
    const x = t * srcFs;
    if (!useSinc) {
      const i0 = Math.max(0, Math.min(nIn - 1, Math.floor(x)));
      const i1 = Math.min(nIn - 1, i0 + 1);
      const frac = x - Math.floor(x);
      out[k] = sourceForInterp[i0] * (1 - frac) + sourceForInterp[i1] * frac;
      continue;
    }

    const center = Math.floor(x);
    let acc = 0;
    let wSum = 0;
    for (let m = center - a + 1; m <= center + a; m++) {
      const dx = x - m;
      let w: number;
      if (Math.abs(dx) < 1e-9) {
        w = 1;
      } else if (Math.abs(dx) < a) {
        const piDx = Math.PI * dx;
        w = (Math.sin(piDx) / piDx) * (Math.sin(piDx / a) / (piDx / a));
      } else {
        w = 0;
      }
      const idx = Math.max(0, Math.min(nIn - 1, m));
      acc += sourceForInterp[idx] * w;
      wSum += w;
    }
    out[k] = wSum > 1e-9 ? acc / wSum : 0;
  }

  return out;
}

/**
 * Applies Automatic or Manual Nyquist sampling policy to an uploaded Audio or Video-Audio SignalData
 * without mutating the preserved raw original signal.
 */
export function applyMediaSampling(
  rawSignal: SignalData,
  mediaConfig: MediaSamplingConfig,
): SignalData {
  const origFs = rawSignal.metadata.originalSampleRateHz ?? rawSignal.sampleRateHz;
  const estBw =
    rawSignal.metadata.estimatedBandwidthHz ??
    estimateAudioBandwidthHz(rawSignal.samples, origFs);
  const requiredBw = mediaConfig.useCustomRequiredBandwidth
    ? Math.max(20, mediaConfig.customRequiredBandwidthHz)
    : estBw;

  const origNyquist = origFs / 2;
  const sourceFsSufficient = origFs > 2 * requiredBw;
  const recommendedFs = sourceFsSufficient
    ? origFs
    : computeRecommendedSampleRateHz(requiredBw);

  // Automatic mode preserves original sampling rate when suitable (never downsamples audio automatically,
  // and does not falsely upsample an insufficient recording because lost bandwidth cannot be recovered).
  const selectedFs =
    mediaConfig.samplingMode === 'auto'
      ? origFs
      : Math.max(200, Math.min(192_000, Math.round(mediaConfig.manualSampleRateHz)));

  const nyquistFreqHz = selectedFs / 2;
  const nyquistMinFs = 2 * requiredBw;
  const nyquistConditionMet = selectedFs > nyquistMinFs;
  const safetyMarginRatio = nyquistMinFs > 0 ? selectedFs / nyquistMinFs : 1;

  const needsResample = Math.abs(selectedFs - origFs) >= 1;
  const resampledSamples = needsResample
    ? resampleSignalBuffer(
        rawSignal.samples,
        origFs,
        selectedFs,
        mediaConfig.applyAntiAliasingOnDownsample,
      )
    : rawSignal.samples;

  let resamplingMethod: SamplingAnalysisInfo['resamplingMethod'] = 'none-original-preserved';
  if (needsResample) {
    if (selectedFs < origFs) {
      resamplingMethod = mediaConfig.applyAntiAliasingOnDownsample
        ? 'anti-aliased-downsample'
        : 'unfiltered-downsample';
    } else {
      resamplingMethod = 'windowed-sinc-upsample';
    }
  }

  let nyquistStatus: NyquistStatus = 'satisfied';
  let warningText: string | null = null;
  let aliasingNote: string | null = null;

  if (!sourceFsSufficient) {
    nyquistStatus = 'source-insufficient';
    warningText = `Source limit: Original file f_s = ${origFs.toLocaleString()} Hz (Nyquist f_N = ${origNyquist.toLocaleString()} Hz) cannot represent required bandwidth ${requiredBw.toLocaleString()} Hz. Missing high-frequency information cannot be recovered by increasing f_s.`;
  } else if (!nyquistConditionMet) {
    nyquistStatus = 'undersampled';
    warningText = mediaConfig.applyAntiAliasingOnDownsample && selectedFs < origFs
      ? `Nyquist violation: Selected f_s (${selectedFs.toLocaleString()} Hz) ≤ 2·f_max (${nyquistMinFs.toLocaleString()} Hz). Anti-aliasing LPF truncates content above f_N = ${nyquistFreqHz.toLocaleString()} Hz.`
      : `Nyquist violation: Selected f_s (${selectedFs.toLocaleString()} Hz) ≤ 2·f_max (${nyquistMinFs.toLocaleString()} Hz). Frequencies above f_N = ${nyquistFreqHz.toLocaleString()} Hz alias into the baseband!`;
    aliasingNote =
      selectedFs < origFs && !mediaConfig.applyAntiAliasingOnDownsample
        ? 'Unfiltered downsampling active: aliasing enabled for inspection.'
        : 'Signal bandwidth exceeds Nyquist limit f_N = f_s / 2.';
  } else if (needsResample && selectedFs > origFs) {
    aliasingNote = `Upsampled ${origFs.toLocaleString()} → ${selectedFs.toLocaleString()} Hz via Lanczos interpolation (cannot invent content above original ${origNyquist.toLocaleString()} Hz Nyquist).`;
  }

  const videoNote =
    rawSignal.signalType === 'video-audio'
      ? 'Video container frame rate is preserved intact; extracted audio uses its own independent f_s and Nyquist check.'
      : undefined;

  const reasoning =
    mediaConfig.samplingMode === 'auto'
      ? sourceFsSufficient
        ? `Original f_s = ${origFs.toLocaleString()} Hz satisfies f_s > 2·f_max (${nyquistMinFs.toLocaleString()} Hz) with ${safetyMarginRatio.toFixed(2)}× margin; original rate preserved.`
        : `Original f_s = ${origFs.toLocaleString()} Hz preserved (f_N = ${origNyquist.toLocaleString()} Hz < required ${requiredBw.toLocaleString()} Hz); upsampling cannot recover missing source frequencies.`
      : needsResample
        ? `Manual f_s = ${selectedFs.toLocaleString()} Hz applied via ${
            selectedFs < origFs
              ? mediaConfig.applyAntiAliasingOnDownsample
                ? 'anti-aliased Butterworth LPF + resampling'
                : 'direct unfiltered downsampling'
              : 'windowed-sinc interpolation'
          } from preserved ${origFs.toLocaleString()} Hz source.`
        : `Manual f_s = ${selectedFs.toLocaleString()} Hz matches original source rate (no resampling).`;

  const samplingInfo: SamplingAnalysisInfo = {
    mode: mediaConfig.samplingMode,
    originalSampleRateHz: origFs,
    selectedSampleRateHz: selectedFs,
    recommendedSampleRateHz: recommendedFs,
    estimatedMaxFreqHz: estBw,
    requiredBandwidthHz: requiredBw,
    nyquistFreqHz,
    nyquistMinimumFsHz: nyquistMinFs,
    samplingPeriodMs: 1000 / selectedFs,
    safetyMarginRatio,
    nyquistStatus,
    nyquistConditionMet: nyquistConditionMet && sourceFsSufficient,
    sourceFsSufficient,
    resampled: needsResample,
    resamplingMethod,
    reasoning,
    warningText,
    aliasingNote,
    videoFrameRateNote: videoNote,
  };

  return {
    ...rawSignal,
    samples: resampledSamples,
    sampleRateHz: selectedFs,
    durationS: resampledSamples.length / selectedFs,
    params: {
      ...rawSignal.params,
      highestFreqHz: Math.min(requiredBw, nyquistFreqHz * 0.99),
    },
    samplingInfo,
    metadata: {
      ...rawSignal.metadata,
      originalSampleRateHz: origFs,
      estimatedBandwidthHz: estBw,
      audioObjectUrl: needsResample ? undefined : rawSignal.metadata.audioObjectUrl,
    },
  };
}

export interface ParsedWavResult {
  samples: Float64Array;
  sampleRateHz: number;
  channels: number;
  durationS: number;
  bitsPerSample: number;
}

/**
 * Directly parses RIFF/WAVE PCM or IEEE-Float buffers so exact original WAV sample rates
 * (e.g., 8 kHz, 16 kHz, 22.05 kHz, 44.1 kHz, 96 kHz) are preserved without AudioContext resampling.
 */
export function parseWavBuffer(arrayBuffer: ArrayBuffer): ParsedWavResult | null {
  if (arrayBuffer.byteLength < 44) return null;
  const view = new DataView(arrayBuffer);
  const tag = (off: number) =>
    String.fromCharCode(
      view.getUint8(off),
      view.getUint8(off + 1),
      view.getUint8(off + 2),
      view.getUint8(off + 3),
    );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let audioFormat = 1;
  let channels = 1;
  let sampleRateHz = 0;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataByteLength = 0;

  let offset = 12;
  while (offset + 8 <= arrayBuffer.byteLength) {
    const chunkId = tag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkBody = offset + 8;
    if (chunkId === 'fmt ' && chunkBody + 16 <= arrayBuffer.byteLength) {
      audioFormat = view.getUint16(chunkBody, true);
      channels = view.getUint16(chunkBody + 2, true);
      sampleRateHz = view.getUint32(chunkBody + 4, true);
      bitsPerSample = view.getUint16(chunkBody + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkBody;
      dataByteLength = Math.min(chunkSize, arrayBuffer.byteLength - chunkBody);
      break;
    }
    offset = chunkBody + chunkSize + (chunkSize % 2);
  }

  if (
    dataOffset < 0 ||
    sampleRateHz <= 0 ||
    channels <= 0 ||
    (audioFormat !== 1 && audioFormat !== 3)
  ) {
    return null;
  }

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  if (blockAlign <= 0) return null;
  const numFrames = Math.floor(dataByteLength / blockAlign);
  const mono = new Float64Array(numFrames);

  for (let i = 0; i < numFrames; i++) {
    let chSum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const pos = dataOffset + i * blockAlign + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = view.getFloat32(pos, true);
      } else if (audioFormat === 3 && bitsPerSample === 64) {
        val = view.getFloat64(pos, true);
      } else if (bitsPerSample === 8) {
        val = (view.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 16) {
        val = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(pos);
        const b1 = view.getUint8(pos + 1);
        const b2 = view.getUint8(pos + 2);
        let raw = b0 | (b1 << 8) | (b2 << 16);
        if (raw & 0x800000) raw |= ~0xffffff;
        val = raw / 8388608;
      } else if (bitsPerSample === 32) {
        val = view.getInt32(pos, true) / 2147483648;
      }
      chSum += val;
    }
    mono[i] = chSum / channels;
  }

  return {
    samples: mono,
    sampleRateHz,
    channels,
    durationS: numFrames / sampleRateHz,
    bitsPerSample,
  };
}

/**
 * Inspects FLAC, OGG Vorbis, or MP3 frame headers to discover original encoded sample rate
 * before creating an AudioContext (preventing implicit 48 kHz OS resampling).
 */
export function detectEncodedAudioSampleRate(arrayBuffer: ArrayBuffer): number | null {
  if (arrayBuffer.byteLength < 32) return null;
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // FLAC: 'fLaC' magic + STREAMINFO sample rate (20 bits starting at byte 18)
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    const sr = (bytes[18] << 12) | (bytes[19] << 4) | (bytes[20] >> 4);
    if (sr >= 8000 && sr <= 192000) return sr;
  }

  // Ogg Vorbis: 'OggS' + search first 128 bytes for '\x01vorbis'
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    for (let i = 20; i + 16 < Math.min(bytes.length, 256); i++) {
      if (
        bytes[i] === 0x01 &&
        bytes[i + 1] === 0x76 &&
        bytes[i + 2] === 0x6f &&
        bytes[i + 3] === 0x72 &&
        bytes[i + 4] === 0x62 &&
        bytes[i + 5] === 0x69 &&
        bytes[i + 6] === 0x73
      ) {
        const sr = view.getUint32(i + 12, true);
        if (sr >= 8000 && sr <= 192000) return sr;
      }
    }
  }

  // MP3 (skip optional ID3v2 tag)
  let offset = 0;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33 && bytes.length >= 10) {
    const tagSize =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    offset = Math.min(bytes.length - 4, 10 + tagSize);
  }
  const mp3SrTable: Record<number, number[]> = {
    3: [44100, 48000, 32000], // MPEG-1
    2: [22050, 24000, 16000], // MPEG-2
    0: [11025, 12000, 8000], // MPEG-2.5
  };
  for (let i = offset; i < Math.min(bytes.length - 4, offset + 4096); i++) {
    if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) {
      const version = (bytes[i + 1] >> 3) & 0x03;
      const srIdx = (bytes[i + 2] >> 2) & 0x03;
      const table = mp3SrTable[version];
      if (table && srIdx < 3) {
        return table[srIdx];
      }
    }
  }

  return null;
}
