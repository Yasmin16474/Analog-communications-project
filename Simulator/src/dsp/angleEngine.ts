import { fft, nextPow2 } from './fft';

export type AngleModMode = 'fm' | 'pm';
export type AngleMessageType = 'tone' | 'square' | 'triangle';

export interface Chapter2SignalInput {
  am: number;
  fm: number;
  ac: number;
  fc: number;
}

export interface AngleParams {
  mode: AngleModMode;
  messageType: AngleMessageType;
  useChapter2Signals: boolean;
  fc: number; // Hz
  fm: number; // Hz
  am: number; // V
  ac: number; // V
  kf: number; // Hz/V (FM)
  kp: number; // rad/V (PM)
  channelNoiseStdV: number; // V
}

export const STANDALONE_DEFAULTS = {
  fc: 16,
  fm: 1.5,
  am: 1,
  ac: 1,
  kf: 3,
  kp: 2,
  channelNoiseStdV: 0,
};

export const CHAPTER2_LINKED_DEFAULTS = {
  kf: 100,
  kp: 2,
  channelNoiseStdV: 0,
};

export interface BesselPoint {
  n: number;
  freqHz: number;
  ampV: number;
  jn: number;
}

export interface AngleSimulationResult {
  effective: {
    fc: number;
    fm: number;
    am: number;
    ac: number;
    kf: number;
    kp: number;
    channelNoiseStdV: number;
  };
  windowDurationS: number;
  sampleRateHz: number;
  time: Float64Array;
  message: Float64Array;
  instFreqHz: Float64Array;
  modulated: Float64Array;
  received: Float64Array;
  recovered: Float64Array;
  /** Spectrum */
  fftFrequenciesHz: Float64Array;
  fftMagnitudesV: Float64Array;
  fftResolutionHz: number;
  specMinHz: number;
  specMaxHz: number;
  besselDots: BesselPoint[];
  /** Metrics */
  deltaFHz: number;
  beta: number;
  isNarrowband: boolean;
  carsonBwHz: number;
  carsonLowHz: number;
  carsonHighHz: number;
  powerInCarsonPercent: number;
  rmsErrorV: number;
  nrmsePercent: number;
  inputSnrDb: number | null;
  postDetectionSnrDb: number | null;
}

/**
 * Bessel function of the first kind J_n(beta) via Simpson/trapezoidal integral representation.
 */
export function besselJ(n: number, beta: number): number {
  const steps = 400;
  let sum = 0;
  for (let i = 0; i <= steps; i++) {
    const t = (Math.PI * i) / steps;
    const w = i === 0 || i === steps ? 0.5 : 1;
    sum += w * Math.cos(n * t - beta * Math.sin(t));
  }
  return sum / steps;
}

/**
 * Deterministic Gaussian noise sample (reproducible across renders).
 */
function deterministicGaussian(index: number): number {
  let a = (index + 1) | 0;
  a = (a ^ 61) ^ (a >>> 16);
  a = (a + (a << 3)) | 0;
  a = a ^ (a >>> 4);
  a = Math.imul(a, 0x27d4eb2d);
  a = a ^ (a >>> 15);
  const u1 = Math.max(1e-7, (a >>> 0) / 4294967296);

  let b = (index + 104729) | 0;
  b = (b ^ 61) ^ (b >>> 16);
  b = (b + (b << 3)) | 0;
  b = b ^ (b >>> 4);
  b = Math.imul(b, 0x27d4eb2d);
  b = b ^ (b >>> 15);
  const u2 = (b >>> 0) / 4294967296;

  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Evaluate message value, analytical integral (from 0 to t, zero-mean), and derivative at time t.
 */
function evaluateMessage(
  type: AngleMessageType,
  am: number,
  fm: number,
  t: number,
): { value: number; integral: number; derivative: number } {
  const w = 2 * Math.PI * fm;
  // Phase u in [0, 1) aligned so t=0 is positive peak (cosine-aligned)
  const phaseCycles = t * fm;
  const u = ((phaseCycles % 1) + 1) % 1;

  if (type === 'tone') {
    return {
      value: am * Math.cos(w * t),
      integral: (am / w) * Math.sin(w * t),
      derivative: -w * am * Math.sin(w * t),
    };
  }

  if (type === 'square') {
    // Cosine-phased square wave: +Am on [0, 0.25) and [0.75, 1), -Am on [0.25, 0.75)
    const isPos = u < 0.25 || u >= 0.75;
    const value = isPos ? am : -am;
    // Exact zero-mean integral of cosine-phased square wave (peak Am / (4 fm))
    let integral: number;
    if (u < 0.25) {
      integral = (am * u) / fm;
    } else if (u < 0.75) {
      integral = (am * (0.5 - u)) / fm;
    } else {
      integral = (am * (u - 1)) / fm;
    }
    return {
      value,
      integral,
      derivative: 0,
    };
  }

  // Cosine-phased triangle wave: +Am at u=0, -Am at u=0.5, linear slopes ±4*fm*Am
  let value: number;
  let derivative: number;
  let integral: number;
  if (u < 0.5) {
    value = am * (1 - 4 * u);
    derivative = -4 * fm * am;
    // ∫_0^u (1 - 4x) dx / fm = (u - 2 u^2) / fm
    integral = (am * (u - 2 * u * u)) / fm;
  } else {
    const v = u - 0.5;
    value = am * (-1 + 4 * v);
    derivative = 4 * fm * am;
    // Symmetric negative half: -(v - 2 v^2) / fm
    integral = -(am * (v - 2 * v * v)) / fm;
  }
  return { value, integral, derivative };
}

/**
 * Apply a zero-phase frequency-domain filter to a real signal (zero-padded to avoid circular wrap).
 */
function applyFrequencyFilter(
  signal: Float64Array,
  sampleRateHz: number,
  gainFn: (freqAbsHz: number) => number,
): Float64Array {
  const n = signal.length;
  const nFft = nextPow2(n * 2);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  re.set(signal);

  fft(re, im, false);
  const df = sampleRateHz / nFft;
  const half = nFft >> 1;

  for (let k = 0; k <= half; k++) {
    const f = k * df;
    const g = gainFn(f);
    re[k] *= g;
    im[k] *= g;
    if (k > 0 && k < half) {
      const mirror = nFft - k;
      re[mirror] *= g;
      im[mirror] *= g;
    }
  }

  fft(re, im, true);
  return re.subarray(0, n);
}

/**
 * Single-pass zero-padded analytic BPF + differentiator (1/(2*pi) d/dt) + envelope detector.
 * Zeroes negative frequencies so ifft returns y_diff + j*H{y_diff}, whose magnitude is |fi(t)| * Ac.
 */
function computeDiscriminatorEnvelope(
  signal: Float64Array,
  sampleRateHz: number,
  fc: number,
  bpfHalfBw: number,
  ac: number,
): Float64Array {
  const n = signal.length;
  const nFft = nextPow2(n * 2);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  re.set(signal);

  fft(re, im, false);
  const df = sampleRateHz / nFft;
  const half = nFft >> 1;

  re[0] = 0;
  im[0] = 0;
  re[half] = 0;
  im[half] = 0;

  for (let k = 1; k < half; k++) {
    const f = k * df;
    const dist = Math.abs(f - fc) / bpfHalfBw;
    const g = 1 / Math.sqrt(1 + Math.pow(dist, 8));
    // Multiply positive-freq bins by 2 * j * f * g
    const rk = re[k];
    const ik = im[k];
    re[k] = -2 * ik * f * g;
    im[k] = 2 * rk * f * g;
  }

  for (let k = half + 1; k < nFft; k++) {
    re[k] = 0;
    im[k] = 0;
  }

  fft(re, im, true);
  const env = new Float64Array(n);
  const invAc = 1 / Math.max(1e-6, ac);
  for (let i = 0; i < n; i++) {
    env[i] = Math.hypot(re[i], im[i]) * invAc;
  }
  return env;
}

/**
 * Compute single-sided frequency axis with two-sided peak scaling |X[k]| / sumW
 * so that a cosine A cos(2 pi f0 t) peaks at A / 2 (matching Bessel Ac |Jn(beta)| / 2).
 */
function computeAngleSpectrum(
  signal: Float64Array,
  sampleRateHz: number,
  minFftSize = 8192,
): { frequenciesHz: Float64Array; magnitudesV: Float64Array; dfHz: number } {
  const nRaw = signal.length;
  const nFft = Math.max(minFftSize, nextPow2(nRaw * 2));
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);

  const denom = Math.max(1, nRaw - 1);
  let sumW = 0;
  for (let i = 0; i < nRaw; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
    re[i] = signal[i] * w;
    sumW += w;
  }

  fft(re, im, false);

  const half = (nFft >> 1) + 1;
  const frequenciesHz = new Float64Array(half);
  const magnitudesV = new Float64Array(half);
  const dfHz = sampleRateHz / nFft;
  const safeSumW = Math.max(1e-9, sumW);

  for (let k = 0; k < half; k++) {
    frequenciesHz[k] = k * dfHz;
    magnitudesV[k] = Math.hypot(re[k], im[k]) / safeSumW;
  }

  return { frequenciesHz, magnitudesV, dfHz };
}

export function runAngleSimulation(
  params: AngleParams,
  chapter2Signals: Chapter2SignalInput,
): AngleSimulationResult {
  const fc = Math.max(1, params.useChapter2Signals ? chapter2Signals.fc : params.fc);
  const fm = Math.max(0.1, params.useChapter2Signals ? chapter2Signals.fm : params.fm);
  const am = Math.max(0.05, params.useChapter2Signals ? chapter2Signals.am : params.am);
  const ac = Math.max(0.05, params.useChapter2Signals ? chapter2Signals.ac : params.ac);
  const kf = Math.max(0.05, params.kf);
  const kp = Math.max(0.05, params.kp);
  const noiseStdV = Math.max(0, params.channelNoiseStdV);

  const isFm = params.mode === 'fm';

  // Peak frequency deviation & modulation index
  let deltaFHz: number;
  let beta: number;
  if (isFm) {
    deltaFHz = kf * am;
    beta = deltaFHz / fm;
  } else {
    beta = kp * am;
    if (params.messageType === 'triangle') {
      deltaFHz = (2 / Math.PI) * kp * fm * am;
    } else {
      deltaFHz = kp * am * fm;
    }
  }

  const carsonBwHz = 2 * (deltaFHz + fm);
  const carsonLowHz = Math.max(0, fc - carsonBwHz / 2);
  const carsonHighHz = fc + carsonBwHz / 2;
  const isNarrowband = beta < 0.3;

  // Window duration: 3 message cycles when linked to Ch2, 2 seconds when standalone
  const windowDurationS = params.useChapter2Signals ? 3 / fm : 2.0;

  // Choose time-domain sample rate safely above carrier + Carson bandwidth
  const highestSignalHz = fc + deltaFHz + 6 * fm;
  const targetTimeFs = Math.max(256, Math.ceil(12 * highestSignalHz));
  const padDurationS = Math.max(4 / fm, 0.35 * windowDurationS);
  const totalSimDurationS = windowDurationS + 2 * padDurationS;

  // Keep sample count bounded for 60fps interactivity
  const maxTimeSamples = 12000;
  const timeFs = Math.min(
    targetTimeFs,
    Math.max(Math.ceil(4 * highestSignalHz), Math.floor(maxTimeSamples / totalSimDurationS)),
  );
  const nVis = Math.max(256, Math.round(windowDurationS * timeFs));
  const nPad = Math.max(64, Math.round(padDurationS * timeFs));
  const nTotal = nVis + 2 * nPad;
  const actualTimeFs = nVis / windowDurationS;

  const simMessage = new Float64Array(nTotal);
  const simInstFreq = new Float64Array(nTotal);
  const simModulated = new Float64Array(nTotal);
  const simReceived = new Float64Array(nTotal);

  for (let i = 0; i < nTotal; i++) {
    const t = (i - nPad) / actualTimeFs;
    const { value, integral, derivative } = evaluateMessage(params.messageType, am, fm, t);
    simMessage[i] = value;

    let phaseRad: number;
    let instFreq: number;
    if (isFm) {
      phaseRad = 2 * Math.PI * fc * t + 2 * Math.PI * kf * integral;
      instFreq = fc + kf * value;
    } else {
      phaseRad = 2 * Math.PI * fc * t + kp * value;
      if (params.messageType === 'square') {
        const prev = evaluateMessage(
          params.messageType,
          am,
          fm,
          t - 1 / actualTimeFs,
        ).value;
        instFreq = fc + ((kp / (2 * Math.PI)) * (value - prev) * actualTimeFs);
      } else {
        instFreq = fc + (kp / (2 * Math.PI)) * derivative;
      }
    }

    simInstFreq[i] = instFreq;
    const sVal = ac * Math.cos(phaseRad);
    simModulated[i] = sVal;
    simReceived[i] = sVal + noiseStdV * deterministicGaussian(i);
  }

  // --- Demodulation Chain: BPF -> Differentiator -> Envelope Detector -> DC Removal -> LPF (+ Integrator for PM) ---
  // Taper outer padding edges smoothly so zero-padding has no step discontinuity
  const taperedReceived = new Float64Array(simReceived);
  const edgeTaper = Math.max(8, Math.floor(nPad * 0.45));
  for (let i = 0; i < edgeTaper; i++) {
    const w = 0.5 * (1 - Math.cos((Math.PI * i) / edgeTaper));
    taperedReceived[i] *= w;
    taperedReceived[nTotal - 1 - i] *= w;
  }
  const bpfHalfBw = Math.max(carsonBwHz * 0.65 + fm, 3 * fm);
  const env = computeDiscriminatorEnvelope(taperedReceived, actualTimeFs, fc, bpfHalfBw, ac);

  // DC Removal (estimate steady-state DC over visible region)
  let dcSum = 0;
  for (let i = nPad; i < nPad + nVis; i++) {
    dcSum += env[i];
  }
  const dcMean = dcSum / nVis;
  const acCoupled = new Float64Array(nTotal);
  for (let i = 0; i < nTotal; i++) {
    acCoupled[i] = env[i] - dcMean;
  }

  // LPF cutoff (passes baseband harmonics while rejecting out-of-band noise)
  const lpfCutoff =
    params.messageType === 'tone'
      ? Math.min(0.85 * fc, Math.max(2.2 * fm, 1.5 * fm))
      : Math.min(0.85 * fc, Math.max(6 * fm, 1.25 * (carsonBwHz / 2)));

  let demodRaw: Float64Array;
  if (isFm) {
    demodRaw = new Float64Array(nTotal);
    for (let i = 0; i < nTotal; i++) {
      demodRaw[i] = acCoupled[i] / kf;
    }
  } else {
    // Integrate (kp / 2pi) * dm/dt back to m(t)
    const integrated = new Float64Array(nTotal);
    let acc = 0;
    const intScale = (2 * Math.PI) / (kp * actualTimeFs);
    for (let i = 0; i < nTotal; i++) {
      acc += acCoupled[i] * intScale;
      integrated[i] = acc;
    }
    // Remove mean & linear drift across visible window
    let meanInt = 0;
    for (let i = nPad; i < nPad + nVis; i++) meanInt += integrated[i];
    meanInt /= nVis;
    demodRaw = new Float64Array(nTotal);
    for (let i = 0; i < nTotal; i++) {
      demodRaw[i] = integrated[i] - meanInt;
    }
  }

  for (let i = 0; i < edgeTaper; i++) {
    demodRaw[i] = 0;
    demodRaw[nTotal - 1 - i] = 0;
  }

  const demodFiltered = applyFrequencyFilter(demodRaw, actualTimeFs, (f) => {
    const ratio = f / Math.max(0.2, lpfCutoff);
    return 1 / Math.sqrt(1 + Math.pow(ratio, 8));
  });

  // Slice visible window [0, windowDurationS]
  const time = new Float64Array(nVis);
  const message = new Float64Array(nVis);
  const instFreqHz = new Float64Array(nVis);
  const modulated = new Float64Array(nVis);
  const received = new Float64Array(nVis);
  const recovered = new Float64Array(nVis);

  // Align recovered zero-mean over visible window to eliminate tiny residual DC offset
  let recMean = 0;
  for (let i = 0; i < nVis; i++) recMean += demodFiltered[nPad + i];
  recMean /= nVis;

  let sigPower = 0;
  let errPower = 0;
  let modPower = 0;

  for (let i = 0; i < nVis; i++) {
    const idx = nPad + i;
    time[i] = i / actualTimeFs;
    message[i] = simMessage[idx];
    instFreqHz[i] = simInstFreq[idx];
    modulated[i] = simModulated[idx];
    received[i] = simReceived[idx];
    recovered[i] = demodFiltered[idx] - recMean;

    sigPower += message[i] * message[i];
    const err = recovered[i] - message[i];
    errPower += err * err;
    modPower += modulated[i] * modulated[i];
  }

  sigPower /= nVis;
  errPower /= nVis;
  modPower /= nVis;

  const rmsErrorV = Math.sqrt(errPower);
  const nrmsePercent =
    sigPower > 1e-12 ? (rmsErrorV / Math.sqrt(sigPower)) * 100 : 0;
  const inputSnrDb =
    noiseStdV > 1e-9
      ? 10 * Math.log10(modPower / (noiseStdV * noiseStdV))
      : null;
  const postDetectionSnrDb =
    errPower > 1e-12 ? 10 * Math.log10(sigPower / errPower) : null;

  // --- Dedicated High-Resolution Spectrum Simulation ---
  const specSpanHalf = Math.max(carsonBwHz * 0.95, 5 * fm, 0.35 * fc);
  const specMinHz = Math.max(0, fc - specSpanHalf);
  const specMaxHz = fc + specSpanHalf;
  const specFs = Math.max(256, Math.ceil(4 * (specMaxHz + 4 * fm)));
  const specDurS = Math.max(12 / fm, 4 / Math.max(0.5, fm));
  const specSamples = Math.min(16384, Math.max(2048, Math.round(specDurS * specFs)));
  const specBuf = new Float64Array(specSamples);

  for (let i = 0; i < specSamples; i++) {
    const t = i / specFs;
    const { value, integral } = evaluateMessage(params.messageType, am, fm, t);
    const phaseRad = isFm
      ? 2 * Math.PI * fc * t + 2 * Math.PI * kf * integral
      : 2 * Math.PI * fc * t + kp * value;
    specBuf[i] = ac * Math.cos(phaseRad) + noiseStdV * deterministicGaussian(i + 50000);
  }

  const spec = computeAngleSpectrum(specBuf, specFs, 8192);

  // Power inside Carson's Bandwidth BT (ignoring DC bin k=0)
  const lobeGuardHz = 1.5 * (specFs / specSamples);
  let totalRfPower = 0;
  let carsonPower = 0;
  for (let k = 1; k < spec.frequenciesHz.length; k++) {
    const f = spec.frequenciesHz[k];
    const p = spec.magnitudesV[k] * spec.magnitudesV[k];
    totalRfPower += p;
    if (f >= carsonLowHz - lobeGuardHz && f <= carsonHighHz + lobeGuardHz) {
      carsonPower += p;
    }
  }
  const powerInCarsonPercent =
    totalRfPower > 1e-18 ? Math.min(100, (carsonPower / totalRfPower) * 100) : 100;

  // Theoretical Bessel dots Ac * |J_n(beta)| / 2 for single tone
  const besselDots: BesselPoint[] = [];
  if (params.messageType === 'tone') {
    const maxOrder = Math.min(40, Math.ceil(specSpanHalf / fm) + 1);
    for (let n = -maxOrder; n <= maxOrder; n++) {
      const fLine = fc + n * fm;
      if (fLine < specMinHz || fLine > specMaxHz) continue;
      const jn = besselJ(n, beta);
      besselDots.push({
        n,
        freqHz: fLine,
        ampV: (ac * Math.abs(jn)) / 2,
        jn,
      });
    }
  }

  return {
    effective: {
      fc,
      fm,
      am,
      ac,
      kf,
      kp,
      channelNoiseStdV: noiseStdV,
    },
    windowDurationS,
    sampleRateHz: actualTimeFs,
    time,
    message,
    instFreqHz,
    modulated,
    received,
    recovered,
    fftFrequenciesHz: spec.frequenciesHz,
    fftMagnitudesV: spec.magnitudesV,
    fftResolutionHz: spec.dfHz,
    specMinHz,
    specMaxHz,
    besselDots,
    deltaFHz,
    beta,
    isNarrowband,
    carsonBwHz,
    carsonLowHz,
    carsonHighHz,
    powerInCarsonPercent,
    rmsErrorV,
    nrmsePercent,
    inputSnrDb,
    postDetectionSnrDb,
  };
}
