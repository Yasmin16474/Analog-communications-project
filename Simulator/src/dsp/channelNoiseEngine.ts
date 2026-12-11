import { deterministicGaussian, runDiodeRcDetector } from './amEngine';
import { computeFftAmplitudeSpectrum, fft, nextPow2 } from './fft';
import { resampleSignalBuffer } from './samplingEngine';
import {
  DEFAULT_MATH_SIGNAL_CONFIG,
  generateMathSignal,
} from './signalEngine';
import { MathSignalConfig, SignalData } from './signalTypes';
import { SimulationParams } from './types';

export type ChannelSignalMode = 'dsb-fc' | 'dsb-sc' | 'ssb-sc' | 'fm';

export type ChannelMessageSource =
  | 'sinusoidal'
  | 'triangular'
  | 'rectangular'
  | 'audio'
  | 'video';

export interface ChannelNoiseParams {
  signalMode: ChannelSignalMode;
  messageSource: ChannelMessageSource;
  waveformAm: number;
  waveformFm: number;
  rectangularDutyPct: number; // 10 to 90 %
  attenuationLossDb: number; // 0 to 40 dB
  awgnEnabled: boolean;
  noiseStdV: number; // 0 to 1 V
  noiseSeed: number;
  receiverNoiseFigureDb: number; // 0 to 20 dB
  fmKf: number; // Hz/V for FM mode (default 100 Hz/V)
}

export interface SnrCurvePoint {
  channelSnrDb: number;
  simulatedOutSnrDb: number;
  theoreticalOutSnrDb: number;
}

export interface ChannelNoiseOutput {
  time: Float64Array;
  tStart: number;
  tEnd: number;
  sampleRateHz: number;
  messageSource: ChannelMessageSource;
  isSinusoidalSource: boolean;
  carrierNotice: string | null;
  requestedFc: number;
  resampledFromHz: number | null;
  // Signals
  message: Float64Array;
  transmitted: Float64Array;
  attenuated: Float64Array;
  received: Float64Array;
  difference: Float64Array; // received - transmitted
  recovered: Float64Array;
  // Spectra before & after channel
  fftFrequenciesHz: Float64Array;
  fftTxMagnitudesV: Float64Array;
  fftRxMagnitudesV: Float64Array;
  fftResolutionHz: number;
  // Channel & signal summary
  fc: number;
  fm: number;
  am: number;
  ac: number;
  mu: number;
  beta: number;
  messageBandwidthHz: number;
  attenuationGainA: number;
  attenuationLossDb: number;
  effectiveSigmaV: number;
  // SNR, Figure of Merit, Noise Factor & Noise Figure
  channelOutSnrDb: number | null; // null -> infinity (zero noise)
  channelInBandSnrDb: number | null; // P_rx / (N0 * W), null -> infinity
  demodOutSnrDb: number | null; // null -> infinity
  gammaMeasured: number | null;
  gammaTheory: number;
  gammaFormulaText: string;
  noiseFactorF: number;
  noiseFigureDb: number;
  rxInputSnrDb: number | null;
  rxOutputSnrDb: number | null;
  // Operating curve
  snrCurve: SnrCurvePoint[];
}

function applyZeroPhaseFreqFilterSingle(
  signal: Float64Array,
  sampleRateHz: number,
  gainFn: (fSignedHz: number, fAbsHz: number) => number,
): Float64Array {
  const n = signal.length;
  const nFft = nextPow2(n * 2);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  re.set(signal);

  fft(re, im, false);
  const df = sampleRateHz / nFft;
  const half = nFft >> 1;

  re[0] *= gainFn(0, 0);
  im[0] *= gainFn(0, 0);
  re[half] *= gainFn(half * df, half * df);
  im[half] *= gainFn(half * df, half * df);

  for (let k = 1; k < half; k++) {
    const f = k * df;
    const g = gainFn(f, f);
    re[k] *= g;
    im[k] *= g;
    const mirror = nFft - k;
    re[mirror] *= g;
    im[mirror] *= g;
  }

  fft(re, im, true);
  return re.subarray(0, n);
}

/**
 * Overlap-save zero-phase frequency filter for arbitrarily long buffers (e.g. 30 s audio).
 */
function applyZeroPhaseFreqFilter(
  signal: Float64Array,
  sampleRateHz: number,
  gainFn: (fSignedHz: number, fAbsHz: number) => number,
): Float64Array {
  const n = signal.length;
  if (n <= 16384) {
    return applyZeroPhaseFreqFilterSingle(signal, sampleRateHz, gainFn);
  }

  const blockSize = 16384;
  const pad = 2048;
  const nFft = 32768; // > pad + blockSize + pad (20480)
  const df = sampleRateHz / nFft;
  const half = nFft >> 1;

  // Precompute gain curve for this filter
  const gains = new Float64Array(half + 1);
  for (let k = 0; k <= half; k++) {
    const f = k * df;
    gains[k] = gainFn(f, f);
  }

  const out = new Float64Array(n);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);

  for (let start = 0; start < n; start += blockSize) {
    const end = Math.min(n, start + blockSize);
    const len = end - start;

    re.fill(0);
    im.fill(0);

    const winStart = start - pad;
    const winEnd = end + pad;
    const winLen = winEnd - winStart;
    for (let i = 0; i < winLen; i++) {
      const srcIdx = winStart + i;
      if (srcIdx >= 0 && srcIdx < n) {
        re[i] = signal[srcIdx];
      }
    }

    fft(re, im, false);
    re[0] *= gains[0];
    im[0] *= gains[0];
    re[half] *= gains[half];
    im[half] *= gains[half];
    for (let k = 1; k < half; k++) {
      const g = gains[k];
      re[k] *= g;
      im[k] *= g;
      const mirror = nFft - k;
      re[mirror] *= g;
      im[mirror] *= g;
    }
    fft(re, im, true);

    for (let i = 0; i < len; i++) {
      out[start + i] = re[pad + i];
    }
  }

  return out;
}

/**
 * Overlap-save Hilbert transform for arbitrarily long real signals (used for SSB-SC).
 */
function computeHilbert(signal: Float64Array): Float64Array {
  const n = signal.length;
  if (n <= 16384) {
    const nFft = nextPow2(n * 2);
    const re = new Float64Array(nFft);
    const im = new Float64Array(nFft);
    re.set(signal);
    fft(re, im, false);
    const half = nFft >> 1;
    re[0] = 0;
    im[0] = 0;
    re[half] = 0;
    im[half] = 0;
    for (let k = 1; k < half; k++) {
      const rk = re[k];
      const ik = im[k];
      re[k] = ik;
      im[k] = -rk;
      const mirror = nFft - k;
      re[mirror] = -im[mirror];
      // Wait: conjugate symmetry for -i*sign(f): H(+f) = -i, H(-f) = +i
      // Recompute cleanly from rk, ik since signal is real:
      re[mirror] = ik;
      im[mirror] = rk;
    }
    fft(re, im, true);
    return re.subarray(0, n);
  }

  const blockSize = 16384;
  const pad = 2048;
  const nFft = 32768;
  const half = nFft >> 1;

  const out = new Float64Array(n);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);

  for (let start = 0; start < n; start += blockSize) {
    const end = Math.min(n, start + blockSize);
    const len = end - start;
    re.fill(0);
    im.fill(0);

    const winStart = start - pad;
    const winEnd = end + pad;
    const winLen = winEnd - winStart;
    for (let i = 0; i < winLen; i++) {
      const srcIdx = winStart + i;
      if (srcIdx >= 0 && srcIdx < n) {
        re[i] = signal[srcIdx];
      }
    }

    fft(re, im, false);
    re[0] = 0;
    im[0] = 0;
    re[half] = 0;
    im[half] = 0;
    for (let k = 1; k < half; k++) {
      const rk = re[k];
      const ik = im[k];
      re[k] = ik;
      im[k] = -rk;
      const mirror = nFft - k;
      re[mirror] = ik;
      im[mirror] = rk;
    }
    fft(re, im, true);

    for (let i = 0; i < len; i++) {
      out[start + i] = re[pad + i];
    }
  }
  return out;
}

function computeFmDiscriminatorSingle(
  signal: Float64Array,
  sampleRateHz: number,
  fc: number,
  bpfHalfBw: number,
): Float64Array {
  const n = signal.length;
  const nFft = nextPow2(n * 2);
  const reZ = new Float64Array(nFft);
  const imZ = new Float64Array(nFft);
  reZ.set(signal);

  fft(reZ, imZ, false);
  const df = sampleRateHz / nFft;
  const half = nFft >> 1;

  const reDz = new Float64Array(nFft);
  const imDz = new Float64Array(nFft);

  reZ[0] = 0;
  imZ[0] = 0;
  reZ[half] = 0;
  imZ[half] = 0;

  for (let k = 1; k < half; k++) {
    const f = k * df;
    const dist = Math.abs(f - fc) / bpfHalfBw;
    const g = 1 / Math.sqrt(1 + Math.pow(dist, 12));
    const zr = 2 * reZ[k] * g;
    const zi = 2 * imZ[k] * g;
    reZ[k] = zr;
    imZ[k] = zi;
    const w = 2 * Math.PI * f;
    reDz[k] = -w * zi;
    imDz[k] = w * zr;
  }

  for (let k = half + 1; k < nFft; k++) {
    reZ[k] = 0;
    imZ[k] = 0;
  }

  fft(reZ, imZ, true);
  fft(reDz, imDz, true);

  const instFreq = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const zr = reZ[i];
    const zi = imZ[i];
    const magSq = Math.max(1e-12, zr * zr + zi * zi);
    const num = imDz[i] * zr - reDz[i] * zi;
    instFreq[i] = num / (2 * Math.PI * magSq);
  }
  return instFreq;
}

/**
 * Hard-limited analytic quadrature FM discriminator (supports chunked overlap-save for long files).
 */
function computeFmDiscriminator(
  signal: Float64Array,
  sampleRateHz: number,
  fc: number,
  bpfHalfBw: number,
): Float64Array {
  const n = signal.length;
  if (n <= 16384) {
    return computeFmDiscriminatorSingle(signal, sampleRateHz, fc, bpfHalfBw);
  }

  const blockSize = 16384;
  const pad = 2048;
  const nFft = 32768;
  const df = sampleRateHz / nFft;
  const half = nFft >> 1;

  const gains = new Float64Array(half + 1);
  for (let k = 1; k < half; k++) {
    const f = k * df;
    const dist = Math.abs(f - fc) / bpfHalfBw;
    gains[k] = 1 / Math.sqrt(1 + Math.pow(dist, 12));
  }

  const out = new Float64Array(n);
  const reZ = new Float64Array(nFft);
  const imZ = new Float64Array(nFft);
  const reDz = new Float64Array(nFft);
  const imDz = new Float64Array(nFft);

  for (let start = 0; start < n; start += blockSize) {
    const end = Math.min(n, start + blockSize);
    const len = end - start;

    reZ.fill(0);
    imZ.fill(0);
    reDz.fill(0);
    imDz.fill(0);

    const winStart = start - pad;
    const winEnd = end + pad;
    const winLen = winEnd - winStart;
    for (let i = 0; i < winLen; i++) {
      const srcIdx = winStart + i;
      if (srcIdx >= 0 && srcIdx < n) {
        reZ[i] = signal[srcIdx];
      }
    }

    fft(reZ, imZ, false);
    reZ[0] = 0;
    imZ[0] = 0;
    reZ[half] = 0;
    imZ[half] = 0;

    for (let k = 1; k < half; k++) {
      const g = gains[k];
      const zr = 2 * reZ[k] * g;
      const zi = 2 * imZ[k] * g;
      reZ[k] = zr;
      imZ[k] = zi;
      const w = 2 * Math.PI * k * df;
      reDz[k] = -w * zi;
      imDz[k] = w * zr;
    }

    for (let k = half + 1; k < nFft; k++) {
      reZ[k] = 0;
      imZ[k] = 0;
    }

    fft(reZ, imZ, true);
    fft(reDz, imDz, true);

    for (let i = 0; i < len; i++) {
      const idx = pad + i;
      const zr = reZ[idx];
      const zi = imZ[idx];
      const magSq = Math.max(1e-12, zr * zr + zi * zi);
      const num = imDz[idx] * zr - reDz[idx] * zi;
      out[start + i] = num / (2 * Math.PI * magSq);
    }
  }

  return out;
}

function meanSquareSlice(arr: Float64Array, startIdx: number, endIdx: number): number {
  const count = Math.max(1, endIdx - startIdx);
  let sum = 0;
  for (let i = startIdx; i < endIdx; i++) {
    const v = arr[i];
    sum += v * v;
  }
  return sum / count;
}

function meanSquareDiffSlice(
  a: Float64Array,
  b: Float64Array,
  startIdx: number,
  endIdx: number,
): number {
  const count = Math.max(1, endIdx - startIdx);
  let sum = 0;
  for (let i = startIdx; i < endIdx; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return sum / count;
}

function buildMathSignalConfigForCh4(
  source: 'sinusoidal' | 'triangular' | 'rectangular',
  am: number,
  fm: number,
  dutyPct: number,
  durationS: number,
  manualFs?: number,
): MathSignalConfig {
  const signalType =
    source === 'sinusoidal'
      ? 'sinusoid'
      : source === 'triangular'
        ? 'triangular'
        : 'pulse';
  return {
    ...DEFAULT_MATH_SIGNAL_CONFIG,
    signalType,
    amplitudeV: Math.max(0.05, am),
    frequencyHz: Math.max(1, fm),
    phaseDeg: 0,
    dcOffsetV: 0,
    dutyCyclePercent: Math.max(10, Math.min(90, dutyPct)),
    pulsePolarity: 'bipolar',
    durationS,
    samplingMode: manualFs ? 'manual' : 'auto',
    bandwidthSpecMode: 'auto-harmonics',
    maxHarmonicOrder: source === 'sinusoidal' ? 1 : 15,
    manualSampleRateHz: manualFs ?? 4000,
    sampleRateHz: manualFs ?? 4000,
  };
}

function simulateWaveformBufferChannelAndDemod(opts: {
  signalMode: ChannelSignalMode;
  messageSource: ChannelMessageSource;
  ssbSideband: 'usb' | 'lsb';
  fc: number;
  fm: number;
  amPeak: number;
  ac: number;
  kf: number;
  messageBandwidthHz: number;
  msgBuffer: Float64Array; // full buffer [0 .. nTotal)
  fs: number;
  nPad: number;
  visEnd: number;
  attenuationGainA: number;
  sigmaCh: number;
  sigmaRx: number;
  noiseSeed: number;
  isPeriodicWaveform: boolean;
}) {
  const {
    signalMode,
    messageSource,
    ssbSideband,
    fc,
    fm,
    amPeak,
    ac,
    kf,
    messageBandwidthHz,
    msgBuffer,
    fs,
    nPad,
    visEnd,
    attenuationGainA,
    sigmaCh,
    sigmaRx,
    noiseSeed,
    isPeriodicWaveform,
  } = opts;

  const nTotal = msgBuffer.length;
  const nVis = visEnd - nPad;
  const dt = 1 / fs;
  const wMsg = Math.max(1, messageBandwidthHz);
  const deltaF = kf * amPeak;
  const carsonBw = 2 * (deltaF + wMsg);

  const tx = new Float64Array(nTotal);
  const att = new Float64Array(nTotal);
  const rxCh = new Float64Array(nTotal);
  const rxFrontEnd = new Float64Array(nTotal);

  const twoPiFc = 2 * Math.PI * fc;
  const msgHilb =
    signalMode === 'ssb-sc' ? computeHilbert(msgBuffer) : null;

  let integralAcc = 0;
  const seedBase = noiseSeed * 100003;

  for (let i = 0; i < nTotal; i++) {
    const t = (i - nPad) * dt;
    const mVal = msgBuffer[i];
    const cosC = Math.cos(twoPiFc * t);
    const sinC = Math.sin(twoPiFc * t);

    let sVal: number;
    if (signalMode === 'dsb-fc') {
      sVal = (ac + mVal) * cosC;
    } else if (signalMode === 'dsb-sc') {
      sVal = mVal * ac * cosC;
    } else if (signalMode === 'ssb-sc') {
      const mHatVal = msgHilb ? msgHilb[i] : 0;
      sVal =
        ssbSideband === 'usb'
          ? 0.5 * ac * (mVal * cosC - mHatVal * sinC)
          : 0.5 * ac * (mVal * cosC + mHatVal * sinC);
    } else {
      integralAcc += mVal * dt;
      sVal = ac * Math.cos(twoPiFc * t + 2 * Math.PI * kf * integralAcc);
    }

    tx[i] = sVal;
    const aVal = attenuationGainA * sVal;
    att[i] = aVal;

    const nCh = sigmaCh > 0 ? sigmaCh * deterministicGaussian(i + seedBase) : 0;
    const nRx =
      sigmaRx > 0 ? sigmaRx * deterministicGaussian(i + seedBase + 791917) : 0;

    rxCh[i] = aVal + nCh;
    rxFrontEnd[i] = aVal + nCh + nRx;
  }

  const edgeTaper = isPeriodicWaveform ? Math.max(8, Math.floor(nPad * 0.4)) : 0;
  const taperEdges = (buf: Float64Array) => {
    if (edgeTaper <= 0) return buf;
    const out = new Float64Array(buf);
    for (let i = 0; i < edgeTaper; i++) {
      const w = 0.5 * (1 - Math.cos((Math.PI * i) / edgeTaper));
      out[i] *= w;
      out[nTotal - 1 - i] *= w;
    }
    return out;
  };

  // Baseband LPF & RF BPF sized to preserve full harmonic/audio bandwidth
  const lpfBw =
    messageSource === 'sinusoidal' ? wMsg * 1.18 : wMsg * 1.12;
  const rfHalfBwAm =
    messageSource === 'sinusoidal' ? wMsg * 1.35 : wMsg * 1.25;

  const rfGainFn = (_fSigned: number, fAbs: number) => {
    if (signalMode === 'ssb-sc') {
      const fLow = ssbSideband === 'usb' ? fc - 0.1 * wMsg : fc - rfHalfBwAm;
      const fHigh = ssbSideband === 'usb' ? fc + rfHalfBwAm : fc + 0.1 * wMsg;
      const center = 0.5 * (fLow + fHigh);
      const halfBw = Math.max(1, 0.5 * (fHigh - fLow));
      return 1 / Math.sqrt(1 + Math.pow(Math.abs(fAbs - center) / halfBw, 16));
    }
    if (signalMode === 'fm') {
      const halfBw = Math.max(carsonBw * 0.55 + fm, 2.5 * wMsg);
      return 1 / Math.sqrt(1 + Math.pow(Math.abs(fAbs - fc) / halfBw, 12));
    }
    return 1 / Math.sqrt(1 + Math.pow(Math.abs(fAbs - fc) / rfHalfBwAm, 16));
  };

  const attRf = applyZeroPhaseFreqFilter(taperEdges(att), fs, rfGainFn);
  const rxChRf = applyZeroPhaseFreqFilter(taperEdges(rxCh), fs, rfGainFn);
  const rxTotalRf = applyZeroPhaseFreqFilter(taperEdges(rxFrontEnd), fs, rfGainFn);

  const runDemod = (rfSig: Float64Array): Float64Array => {
    const safeA = Math.max(1e-6, attenuationGainA);
    const safeAc = Math.max(1e-6, ac);

    if (signalMode === 'dsb-fc') {
      let env: Float64Array;
      if (fc >= 12 * wMsg) {
        const envTauRef = Math.max(1, messageSource === 'sinusoidal' ? fm : wMsg);
        const tau = Math.max(
          2.5 / Math.max(1, fc),
          Math.min(0.18 / envTauRef, 0.35 / Math.sqrt(fc * envTauRef)),
        );
        env = runDiodeRcDetector(rfSig, dt, tau, safeA * safeAc);
      } else {
        // Ideal analytic envelope detector for wideband audio/video where fc < 12*W prevents RC tracking
        const hilb = computeHilbert(rfSig);
        env = new Float64Array(nTotal);
        for (let i = 0; i < nTotal; i++) {
          env[i] = Math.hypot(rfSig[i], hilb[i]);
        }
      }
      const acOut = new Float64Array(nTotal);
      for (let i = 0; i < nTotal; i++) {
        // Subtract known carrier envelope offset safeAc to preserve DC for asymmetric pulses
        acOut[i] = env[i] / safeA - safeAc;
      }
      for (let i = 0; i < edgeTaper; i++) {
        acOut[i] = 0;
        acOut[nTotal - 1 - i] = 0;
      }
      return applyZeroPhaseFreqFilter(acOut, fs, (_fs, fAbs) =>
        1 / Math.sqrt(1 + Math.pow(fAbs / lpfBw, 16)),
      );
    }

    if (signalMode === 'dsb-sc' || signalMode === 'ssb-sc') {
      const mixer = new Float64Array(nTotal);
      const scale =
        signalMode === 'ssb-sc' ? 4 / (safeA * safeAc) : 2 / (safeA * safeAc);
      for (let i = 0; i < nTotal; i++) {
        const t = (i - nPad) * dt;
        mixer[i] = rfSig[i] * scale * Math.cos(twoPiFc * t);
      }
      for (let i = 0; i < edgeTaper; i++) {
        mixer[i] = 0;
        mixer[nTotal - 1 - i] = 0;
      }
      return applyZeroPhaseFreqFilter(mixer, fs, (_fs, fAbs) =>
        1 / Math.sqrt(1 + Math.pow(fAbs / lpfBw, 16)),
      );
    }

    // FM limiter + quadrature discriminator
    const halfBw = Math.max(carsonBw * 0.55 + fm, 2.5 * wMsg);
    const instFreq = computeFmDiscriminator(rfSig, fs, fc, halfBw);
    const raw = new Float64Array(nTotal);
    for (let i = 0; i < nTotal; i++) {
      raw[i] = (instFreq[i] - fc) / Math.max(1e-6, kf);
    }
    for (let i = 0; i < edgeTaper; i++) {
      raw[i] = 0;
      raw[nTotal - 1 - i] = 0;
    }
    return applyZeroPhaseFreqFilter(raw, fs, (_fs, fAbs) =>
      1 / Math.sqrt(1 + Math.pow(fAbs / lpfBw, 16)),
    );
  };

  const recClean = runDemod(signalMode === 'fm' ? taperEdges(att) : attRf);
  const recNoisy = runDemod(signalMode === 'fm' ? taperEdges(rxFrontEnd) : rxTotalRf);

  // Trim tiny DC residual for symmetric zero-mean signals (keep DC intact for rectangular duty != 50%)
  if (messageSource === 'sinusoidal' || messageSource === 'triangular') {
    let recNoisyMean = 0;
    let recCleanMean = 0;
    for (let i = nPad; i < visEnd; i++) {
      recNoisyMean += recNoisy[i];
      recCleanMean += recClean[i];
    }
    recNoisyMean /= nVis;
    recCleanMean /= nVis;
    for (let i = nPad; i < visEnd; i++) {
      recNoisy[i] -= recNoisyMean;
      recClean[i] -= recCleanMean;
    }
  }

  return {
    fs,
    dt,
    nVis,
    nPad,
    visEnd,
    tx,
    att,
    rxCh,
    rxFrontEnd,
    attRf,
    rxChRf,
    rxTotalRf,
    recClean,
    recNoisy,
    wMsg,
  };
}

/**
 * Picks an active sub-slice from a long media buffer for fast SNR curve sweep.
 */
function extractActiveMediaSubslice(
  samples: Float64Array,
  fs: number,
  maxDurS = 0.25,
): Float64Array {
  const maxSamples = Math.min(samples.length, Math.max(256, Math.round(maxDurS * fs)));
  if (samples.length <= maxSamples) return samples;
  let bestOff = 0;
  let bestEnergy = -1;
  const step = Math.max(1, Math.floor((samples.length - maxSamples) / 8));
  for (let off = 0; off + maxSamples <= samples.length; off += step) {
    let e = 0;
    for (let i = 0; i < maxSamples; i += 8) {
      const v = samples[off + i];
      e += v * v;
    }
    if (e > bestEnergy) {
      bestEnergy = e;
      bestOff = off;
    }
  }
  return samples.subarray(bestOff, bestOff + maxSamples);
}

export function runChannelNoiseSimulation(
  ch2Params: SimulationParams,
  ch4Params: ChannelNoiseParams,
  mediaSignal?: SignalData | null,
  onProgress?: (percent: number) => void,
): ChannelNoiseOutput {
  const isMedia =
    ch4Params.messageSource === 'audio' || ch4Params.messageSource === 'video';
  const ac = Math.max(0.05, ch2Params.ac);
  const kf = Math.max(1, ch4Params.fmKf);
  const requestedFc = Math.max(10, ch2Params.fc);

  const lossDb = Math.max(0, Math.min(40, ch4Params.attenuationLossDb));
  const attenuationGainA = Math.pow(10, -lossDb / 20);
  const effectiveSigmaV = ch4Params.awgnEnabled
    ? Math.max(0, ch4Params.noiseStdV)
    : 0;
  const nfTargetDb = Math.max(0, Math.min(20, ch4Params.receiverNoiseFigureDb));
  const fTarget = Math.pow(10, nfTargetDb / 10);
  const sigmaRx =
    effectiveSigmaV > 0 && fTarget > 1
      ? effectiveSigmaV * Math.sqrt(fTarget - 1)
      : 0;

  let fm = Math.max(1, ch4Params.waveformFm);
  let am = Math.max(0.05, ch4Params.waveformAm);
  let wMsg = fm;
  let fc = requestedFc;
  let carrierNotice: string | null = null;
  let resampledFromHz: number | null = null;

  let fullMsgBuffer: Float64Array;
  let fs: number;
  let nPad: number;
  let nVis: number;
  let visEnd: number;
  let sweepMsgBuffer: Float64Array;
  let sweepPad: number;

  onProgress?.(5);

  if (!isMedia) {
    const waveSource = ch4Params.messageSource as
      | 'sinusoidal'
      | 'triangular'
      | 'rectangular';
    const probeMath = generateMathSignal(
      buildMathSignalConfigForCh4(
        waveSource,
        am,
        fm,
        ch4Params.rectangularDutyPct,
        3 / fm,
      ),
    );
    wMsg = Math.max(fm, probeMath.samplingInfo.estimatedMaxFreqHz);

    const bwForFc =
      ch4Params.signalMode === 'fm' ? kf * am + wMsg : wMsg;
    const fcMult =
      ch4Params.signalMode === 'fm' ? 3 : 2.5;
    const minSafeFc = Math.ceil((fcMult * bwForFc) / 250) * 250;
    if (fc < minSafeFc) {
      fc = minSafeFc;
      carrierNotice = `Carrier frequency raised from ${requestedFc.toLocaleString()} Hz to ${fc.toLocaleString()} Hz to cover message bandwidth (${Math.round(bwForFc).toLocaleString()} Hz) without spectral foldover.`;
    }

    const deltaF = kf * am;
    const highestRfHz =
      ch4Params.signalMode === 'fm'
        ? fc + deltaF + 2 * wMsg
        : fc + wMsg * 1.35;

    const numVisCycles = 3;
    const padCycles = 3;
    const visDur = numVisCycles / fm;
    const padDur = Math.max(padCycles / fm, 0.02);
    const totalDur = visDur + 2 * padDur;

    const targetFs = Math.max(
      probeMath.sampleRateHz,
      Math.ceil((8 * highestRfHz) / 500) * 500,
    );
    const maxTotalSamples = 16000;
    fs = Math.min(
      targetFs,
      Math.max(Math.ceil(3.2 * highestRfHz), Math.floor(maxTotalSamples / totalDur)),
    );
    fs = Math.max(Math.ceil(2.5 * highestRfHz), fs);

    nVis = Math.max(160, Math.round(visDur * fs));
    nPad = Math.max(48, Math.round(padDur * fs));
    const nTotal = nVis + 2 * nPad;
    visEnd = nPad + nVis;

    // Generate exact phase-aligned periodic samples using Chapter 1's generator at fs
    const exactCycleDur = (nTotal / fs);
    const generated = generateMathSignal(
      buildMathSignalConfigForCh4(
        waveSource,
        am,
        fm,
        ch4Params.rectangularDutyPct,
        exactCycleDur,
        fs,
      ),
    );
    // Align index nPad to t = 0 by shifting by (nPad % periodSamples) or generating directly from t = (i - nPad)/fs
    // Notice nPad = padDur * fs; if padCycles is integer cycles at fm, t = 0 aligns modulo 1/fm!
    fullMsgBuffer = new Float64Array(nTotal);
    const phaseShiftSamples = Math.round((nPad / fs) * fm * 1000) / 1000;
    void phaseShiftSamples;
    // Shift generated buffer so index nPad starts at exact phase 0 of generated[0]
    const periodSamples = fs / fm;
    for (let i = 0; i < nTotal; i++) {
      const phaseIdx = ((i - nPad) % generated.samples.length + generated.samples.length) % generated.samples.length;
      if (waveSource === 'sinusoidal') {
        const t = (i - nPad) / fs;
        fullMsgBuffer[i] = am * Math.cos(2 * Math.PI * fm * t);
      } else {
        const u = ((((i - nPad) / periodSamples) % 1) + 1) % 1;
        if (waveSource === 'triangular') {
          fullMsgBuffer[i] = am * (4 * Math.abs(u - 0.5) - 1);
        } else {
          const duty = Math.max(0.1, Math.min(0.9, ch4Params.rectangularDutyPct / 100));
          fullMsgBuffer[i] = u < duty ? am : -am;
        }
      }
      void phaseIdx;
    }

    // Build shorter sweep buffer (2 vis + 2 pad cycles)
    const sweepVis = Math.max(120, Math.round((2 / fm) * fs));
    sweepPad = Math.max(36, Math.round(Math.max(2 / fm, 0.02) * fs));
    const sweepTotal = sweepVis + 2 * sweepPad;
    sweepMsgBuffer = new Float64Array(sweepTotal);
    for (let i = 0; i < sweepTotal; i++) {
      const t = (i - sweepPad) / fs;
      if (waveSource === 'sinusoidal') {
        sweepMsgBuffer[i] = am * Math.cos(2 * Math.PI * fm * t);
      } else {
        const u = (((fm * t) % 1) + 1) % 1;
        if (waveSource === 'triangular') {
          sweepMsgBuffer[i] = am * (4 * Math.abs(u - 0.5) - 1);
        } else {
          const duty = Math.max(0.1, Math.min(0.9, ch4Params.rectangularDutyPct / 100));
          sweepMsgBuffer[i] = u < duty ? am : -am;
        }
      }
    }
  } else {
    // Audio or Video source (using extracted audio track SignalData)
    if (!mediaSignal || mediaSignal.samples.length === 0) {
      // Fallback empty placeholder signal when no file uploaded yet
      fs = Math.max(8000, Math.ceil((4 * requestedFc) / 100) * 100);
      wMsg = 1000;
      fm = 100;
      am = 0;
      nPad = 0;
      nVis = Math.round(0.1 * fs);
      visEnd = nVis;
      fullMsgBuffer = new Float64Array(nVis);
      sweepPad = 0;
      sweepMsgBuffer = new Float64Array(nVis);
    } else {
      fm = Math.max(10, mediaSignal.params.frequencyHz);
      am = Math.max(0.05, mediaSignal.params.amplitudeV);
      wMsg = Math.max(
        50,
        mediaSignal.metadata.estimatedBandwidthHz ??
          mediaSignal.samplingInfo.estimatedMaxFreqHz ??
          1000,
      );

      const bwForFc =
        ch4Params.signalMode === 'fm' ? kf * am + wMsg : wMsg;
      const fcMult =
        ch4Params.signalMode === 'fm' ? 3 : 2.5;
      const minSafeFc = Math.ceil((fcMult * bwForFc) / 500) * 500;
      if (fc < minSafeFc) {
        fc = minSafeFc;
        carrierNotice = `Carrier frequency raised from ${requestedFc.toLocaleString()} Hz to ${fc.toLocaleString()} Hz (≥ ${fcMult} × ${Math.round(bwForFc).toLocaleString()} Hz) to satisfy passband Nyquist & prevent spectral foldover.`;
      }

      const highestRfHz =
        ch4Params.signalMode === 'fm'
          ? fc + kf * am + 1.5 * wMsg
          : fc + wMsg * 1.25;
      const minCarrierFs = Math.ceil((2.5 * highestRfHz) / 100) * 100;
      const minMsgFs = Math.ceil((2.5 * wMsg) / 100) * 100;
      const neededFs = Math.max(minCarrierFs, minMsgFs);

      const srcFs = mediaSignal.sampleRateHz;
      if (srcFs < neededFs) {
        fs = Math.min(192_000, neededFs);
        resampledFromHz = srcFs;
        onProgress?.(20);
        fullMsgBuffer = resampleSignalBuffer(mediaSignal.samples, srcFs, fs, true);
      } else {
        fs = srcFs;
        fullMsgBuffer = mediaSignal.samples;
      }

      nPad = 0;
      nVis = fullMsgBuffer.length;
      visEnd = nVis;
      sweepPad = 0;
      sweepMsgBuffer = extractActiveMediaSubslice(fullMsgBuffer, fs, 0.25);
    }
  }

  onProgress?.(45);

  const sim = simulateWaveformBufferChannelAndDemod({
    signalMode: ch4Params.signalMode,
    messageSource: ch4Params.messageSource,
    ssbSideband: ch2Params.ssbSideband,
    fc,
    fm,
    amPeak: am,
    ac,
    kf,
    messageBandwidthHz: wMsg,
    msgBuffer: fullMsgBuffer,
    fs,
    nPad,
    visEnd,
    attenuationGainA,
    sigmaCh: effectiveSigmaV,
    sigmaRx,
    noiseSeed: ch4Params.noiseSeed,
    isPeriodicWaveform: !isMedia,
  });

  onProgress?.(75);

  const { dt } = sim;
  const time = new Float64Array(nVis);
  const message = new Float64Array(nVis);
  const transmitted = new Float64Array(nVis);
  const attenuated = new Float64Array(nVis);
  const received = new Float64Array(nVis);
  const difference = new Float64Array(nVis);
  const recovered = new Float64Array(nVis);

  for (let i = 0; i < nVis; i++) {
    const idx = nPad + i;
    time[i] = i * dt;
    message[i] = fullMsgBuffer[idx];
    transmitted[i] = sim.tx[idx];
    attenuated[i] = sim.att[idx];
    received[i] = sim.rxCh[idx];
    difference[i] = sim.rxCh[idx] - sim.tx[idx];
    recovered[i] = sim.recNoisy[idx];
  }

  // Spectra before (tx) and after (rxCh) the channel (use active slice for long audio/video)
  const specTxInput =
    transmitted.length > 32768
      ? extractActiveMediaSubslice(transmitted, fs, 0.25)
      : transmitted;
  const specRxInput =
    received.length > 32768
      ? received.subarray(0, Math.min(received.length, specTxInput.length))
      : received;
  const specTx = computeFftAmplitudeSpectrum(specTxInput, fs, 2048);
  const specRx = computeFftAmplitudeSpectrum(specRxInput, fs, 2048);

  // Power & SNR calculations over actual samples [nPad, visEnd)
  const pSigCh = meanSquareSlice(sim.att, nPad, visEnd);
  const pNoiseCh = meanSquareDiffSlice(sim.rxCh, sim.att, nPad, visEnd);

  const channelOutSnrDb =
    effectiveSigmaV > 0 && pNoiseCh > 1e-18 && pSigCh > 1e-18
      ? 10 * Math.log10(pSigCh / pNoiseCh)
      : null;

  // Channel SNR in message bandwidth W: SNR_C = S_R / (N0 * W), N0 = 2 * sigma^2 / fs
  const noisePowerInW =
    effectiveSigmaV > 0 && pNoiseCh > 1e-18
      ? pNoiseCh * ((2 * wMsg) / fs)
      : 0;
  const channelInBandSnrLinear =
    noisePowerInW > 1e-18 && pSigCh > 1e-18 ? pSigCh / noisePowerInW : null;
  const channelInBandSnrDb =
    channelInBandSnrLinear !== null ? 10 * Math.log10(channelInBandSnrLinear) : null;

  // Demodulator Output SNR (comparing noisy vs noise-free recovered message samples)
  const pSigOut = meanSquareSlice(sim.recClean, nPad, visEnd);
  const pNoiseOut = meanSquareDiffSlice(sim.recNoisy, sim.recClean, nPad, visEnd);
  const demodOutSnrLinear =
    effectiveSigmaV > 0 && pNoiseOut > 1e-18 && pSigOut > 1e-18
      ? pSigOut / pNoiseOut
      : null;
  const demodOutSnrDb =
    demodOutSnrLinear !== null ? 10 * Math.log10(demodOutSnrLinear) : null;

  // Figure of merit gamma = Output SNR / Channel SNR
  const gammaMeasured =
    demodOutSnrLinear !== null &&
    channelInBandSnrLinear !== null &&
    channelInBandSnrLinear > 1e-18
      ? demodOutSnrLinear / channelInBandSnrLinear
      : null;

  const mu = am / ac;
  const beta = (kf * am) / fm;
  const isSinusoidalSource = ch4Params.messageSource === 'sinusoidal';

  let gammaTheory = 1;
  let gammaFormulaText = '1';
  if (ch4Params.signalMode === 'dsb-fc') {
    gammaTheory = (mu * mu) / (2 + mu * mu);
    gammaFormulaText = 'μ² / (2 + μ²)';
  } else if (ch4Params.signalMode === 'dsb-sc') {
    gammaTheory = 1;
    gammaFormulaText = '1';
  } else if (ch4Params.signalMode === 'ssb-sc') {
    gammaTheory = 1;
    gammaFormulaText = '1';
  } else {
    gammaTheory = 1.5 * beta * beta;
    gammaFormulaText = '1.5 β²';
  }

  // Noise Factor F = Rx Input SNR / Rx Output SNR (measured from actual RF samples)
  const pSigRf = meanSquareSlice(sim.attRf, nPad, visEnd);
  const pNoiseRxIn = meanSquareDiffSlice(sim.rxChRf, sim.attRf, nPad, visEnd);
  const pNoiseRxOut = meanSquareDiffSlice(sim.rxTotalRf, sim.attRf, nPad, visEnd);

  let rxInputSnrDb: number | null = null;
  let rxOutputSnrDb: number | null = null;
  let noiseFactorF = sigmaRx > 0 ? fTarget : 1;
  let noiseFigureDb = sigmaRx > 0 ? nfTargetDb : 0;

  if (
    effectiveSigmaV > 0 &&
    pSigRf > 1e-18 &&
    pNoiseRxIn > 1e-18 &&
    pNoiseRxOut > 1e-18
  ) {
    const rxInLin = pSigRf / pNoiseRxIn;
    const rxOutLin = pSigRf / pNoiseRxOut;
    rxInputSnrDb = 10 * Math.log10(rxInLin);
    rxOutputSnrDb = 10 * Math.log10(rxOutLin);
    noiseFactorF = sigmaRx > 0 ? rxInLin / rxOutLin : 1;
    noiseFigureDb = sigmaRx > 0 ? 10 * Math.log10(Math.max(1, noiseFactorF)) : 0;
  }

  onProgress?.(85);

  // Output SNR vs Channel SNR sweep curve (-5 dB to 40 dB)
  const sweepSnrDbs = [-5, 0, 5, 10, 14, 18, 24, 32, 40];
  const curveSeeds = isMedia ? 1 : 2;
  const sweepVisEnd = sweepMsgBuffer.length - sweepPad;
  const pSigChSweepRef = pSigCh > 1e-18 ? pSigCh : 1;

  const snrCurve: SnrCurvePoint[] = sweepSnrDbs.map((snrDbTarget) => {
    const snrLin = Math.pow(10, snrDbTarget / 10);
    const sigmaChPt = Math.sqrt(
      (pSigChSweepRef * fs) / Math.max(1e-12, 2 * wMsg * snrLin),
    );
    const sigmaRxPt = fTarget > 1 ? sigmaChPt * Math.sqrt(fTarget - 1) : 0;

    let sumPSO = 0;
    let sumPNO = 0;
    for (let s = 0; s < curveSeeds; s++) {
      const ptSim = simulateWaveformBufferChannelAndDemod({
        signalMode: ch4Params.signalMode,
        messageSource: ch4Params.messageSource,
        ssbSideband: ch2Params.ssbSideband,
        fc,
        fm,
        amPeak: am,
        ac,
        kf,
        messageBandwidthHz: wMsg,
        msgBuffer: sweepMsgBuffer,
        fs,
        nPad: sweepPad,
        visEnd: sweepVisEnd,
        attenuationGainA,
        sigmaCh: sigmaChPt,
        sigmaRx: sigmaRxPt,
        noiseSeed: ch4Params.noiseSeed + s * 17,
        isPeriodicWaveform: !isMedia,
      });
      sumPSO += meanSquareSlice(ptSim.recClean, ptSim.nPad, ptSim.visEnd);
      sumPNO += meanSquareDiffSlice(
        ptSim.recNoisy,
        ptSim.recClean,
        ptSim.nPad,
        ptSim.visEnd,
      );
    }

    const simOutDb =
      sumPNO > 1e-18 && sumPSO > 1e-18
        ? 10 * Math.log10(sumPSO / sumPNO)
        : snrDbTarget + 10 * Math.log10(Math.max(1e-6, gammaTheory));

    const theoryOutDb =
      snrDbTarget + 10 * Math.log10(Math.max(1e-6, gammaTheory)) - nfTargetDb;

    return {
      channelSnrDb: snrDbTarget,
      simulatedOutSnrDb: simOutDb,
      theoreticalOutSnrDb: theoryOutDb,
    };
  });

  onProgress?.(100);

  return {
    time,
    tStart: 0,
    tEnd: nVis * dt,
    sampleRateHz: fs,
    messageSource: ch4Params.messageSource,
    isSinusoidalSource,
    carrierNotice,
    requestedFc,
    resampledFromHz,
    message,
    transmitted,
    attenuated,
    received,
    difference,
    recovered,
    fftFrequenciesHz: specTx.frequenciesHz,
    fftTxMagnitudesV: specTx.magnitudesV,
    fftRxMagnitudesV: specRx.magnitudesV,
    fftResolutionHz: specTx.dfHz,
    fc,
    fm,
    am,
    ac,
    mu,
    beta,
    messageBandwidthHz: wMsg,
    attenuationGainA,
    attenuationLossDb: lossDb,
    effectiveSigmaV,
    channelOutSnrDb,
    channelInBandSnrDb,
    demodOutSnrDb,
    gammaMeasured,
    gammaTheory,
    gammaFormulaText,
    noiseFactorF,
    noiseFigureDb,
    rxInputSnrDb,
    rxOutputSnrDb,
    snrCurve,
  };
}
