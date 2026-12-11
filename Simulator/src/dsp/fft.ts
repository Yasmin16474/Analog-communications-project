export interface ComplexArray {
  re: Float64Array;
  im: Float64Array;
}

export function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * In-place iterative Radix-2 Cooley-Tukey FFT.
 * Length N must be a power of 2.
 */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n <= 1) return;

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tmpRe = re[i];
      re[i] = re[j];
      re[j] = tmpRe;
      const tmpIm = im[i];
      im[i] = im[j];
      im[j] = tmpIm;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angleStep = (sign * 2 * Math.PI) / len;
    const wStepRe = Math.cos(angleStep);
    const wStepIm = Math.sin(angleStep);

    for (let start = 0; start < n; start += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const idxEven = start + k;
        const idxOdd = idxEven + half;

        const oddRe = re[idxOdd] * wRe - im[idxOdd] * wIm;
        const oddIm = re[idxOdd] * wIm + im[idxOdd] * wRe;

        re[idxOdd] = re[idxEven] - oddRe;
        im[idxOdd] = im[idxEven] - oddIm;
        re[idxEven] += oddRe;
        im[idxEven] += oddIm;

        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

/**
 * Computes the numerical Hilbert transform of a periodic real-valued buffer
 * whose length N is a power of 2 via frequency-domain phase shifting:
 * H{X}(k) = -j * sgn(k) * X(k).
 */
export function hilbertTransformPeriodic(input: Float64Array): Float64Array {
  const n = input.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(input);

  fft(re, im, false);

  re[0] = 0;
  im[0] = 0;
  const half = n >> 1;
  re[half] = 0;
  im[half] = 0;

  for (let k = 1; k < half; k++) {
    const a = re[k];
    const b = im[k];
    re[k] = b;
    im[k] = -a;
  }

  for (let k = half + 1; k < n; k++) {
    const a = re[k];
    const b = im[k];
    re[k] = -b;
    im[k] = a;
  }

  fft(re, im, true);
  return re;
}

/**
 * Computes the numerical Hilbert transform for an arbitrary-length real signal.
 * Pads to next power of 2 (with DC preserved separately as 0 in Hilbert output),
 * applies H{X}(f) = -j * sgn(f) * X(f), and returns length equal to input.length.
 */
export function hilbertTransformSignal(input: Float64Array): Float64Array {
  const n = input.length;
  if (n === 0) return new Float64Array(0);
  const nPow2 = nextPow2(n);
  const padded = new Float64Array(nPow2);
  padded.set(input);
  const fullHilbert = hilbertTransformPeriodic(padded);
  return fullHilbert.subarray(0, n);
}

export interface SpectrumResult {
  frequenciesHz: Float64Array;
  magnitudesV: Float64Array;
  phasesDeg: Float64Array;
  dfHz: number;
}

/**
 * Computes single-sided amplitude and phase spectrum using a Hann-windowed FFT.
 * Phase is masked to 0 deg when magnitude < 1.5% of peak to avoid floating-point noise clutter.
 */
export function computeFftAmplitudeSpectrum(
  signal: Float64Array,
  sampleRateHz: number,
  minFftSize = 0,
): SpectrumResult {
  const nRaw = signal.length;
  const nFft = Math.max(256, nextPow2(Math.max(nRaw, minFftSize)));
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);

  // Use zero-phase (fftshift-like centered or standard t=0 Hann window)
  // Note: standard Hann window over nRaw samples preserves phase at t=0 if we do NOT shift,
  // wait: multiplying real symmetric window by cos(w0 t + phi) keeps exact phase phi at bin k0!
  // Scale by nRaw (coherent sum of Hann window over nRaw samples is 0.5 * nRaw).
  const denom = Math.max(1, nRaw - 1);
  for (let i = 0; i < nRaw; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
    re[i] = signal[i] * w;
  }

  fft(re, im, false);

  const half = (nFft >> 1) + 1;
  const frequenciesHz = new Float64Array(half);
  const magnitudesV = new Float64Array(half);
  const phasesDeg = new Float64Array(half);
  const dfHz = sampleRateHz / nFft;

  let maxMag = 0;
  for (let k = 0; k < half; k++) {
    frequenciesHz[k] = k * dfHz;
    const mag = Math.hypot(re[k], im[k]);
    const scaled =
      k === 0 || k === nFft >> 1 ? (2 * mag) / nRaw : (4 * mag) / nRaw;
    magnitudesV[k] = scaled;
    if (scaled > maxMag) maxMag = scaled;
  }

  const phaseThreshold = Math.max(1e-6, maxMag * 0.015);
  for (let k = 0; k < half; k++) {
    if (magnitudesV[k] >= phaseThreshold) {
      phasesDeg[k] = (Math.atan2(im[k], re[k]) * 180) / Math.PI;
    } else {
      phasesDeg[k] = 0;
    }
  }

  return { frequenciesHz, magnitudesV, phasesDeg, dfHz };
}

export interface SpectrogramResult {
  timeCentersS: Float64Array;
  frequenciesHz: Float64Array;
  /** Row-major [frameIdx * numFreqBins + freqIdx] magnitude in dB relative to peak (or V) */
  magnitudesDb: Float32Array;
  numFrames: number;
  numBins: number;
  maxMagV: number;
  minDb: number;
}

/**
 * Computes Short-Time Fourier Transform (STFT) spectrogram for time-frequency waterfall visualization.
 */
export function computeSpectrogram(
  signal: Float64Array,
  sampleRateHz: number,
  requestedWindowSize = 256,
  maxFrames = 180,
): SpectrogramResult {
  const n = signal.length;
  const winSize = Math.min(nextPow2(Math.max(64, requestedWindowSize)), nextPow2(Math.max(64, n)));
  const numBins = (winSize >> 1) + 1;

  const minHop = Math.max(16, Math.floor(winSize / 4));
  const hop = Math.max(minHop, Math.ceil(Math.max(1, n - winSize) / Math.max(1, maxFrames - 1)));

  const frameStarts: number[] = [];
  if (n <= winSize) {
    frameStarts.push(0);
  } else {
    for (let start = 0; start + winSize <= n; start += hop) {
      frameStarts.push(start);
    }
    if (frameStarts[frameStarts.length - 1] + winSize < n) {
      frameStarts.push(Math.max(0, n - winSize));
    }
  }

  const numFrames = frameStarts.length;
  const timeCentersS = new Float64Array(numFrames);
  const frequenciesHz = new Float64Array(numBins);
  const dfHz = sampleRateHz / winSize;
  for (let k = 0; k < numBins; k++) {
    frequenciesHz[k] = k * dfHz;
  }

  const hann = new Float64Array(winSize);
  for (let i = 0; i < winSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / Math.max(1, winSize - 1)));
  }

  const rawMags = new Float64Array(numFrames * numBins);
  const re = new Float64Array(winSize);
  const im = new Float64Array(winSize);
  let maxMagV = 1e-9;

  for (let f = 0; f < numFrames; f++) {
    const start = frameStarts[f];
    timeCentersS[f] = (start + winSize / 2) / sampleRateHz;

    re.fill(0);
    im.fill(0);
    const available = Math.min(winSize, n - start);
    for (let i = 0; i < available; i++) {
      re[i] = signal[start + i] * hann[i];
    }

    fft(re, im, false);

    const rowOffset = f * numBins;
    for (let k = 0; k < numBins; k++) {
      const mag = Math.hypot(re[k], im[k]);
      const scaled = k === 0 || k === winSize >> 1 ? (2 * mag) / winSize : (4 * mag) / winSize;
      rawMags[rowOffset + k] = scaled;
      if (scaled > maxMagV) maxMagV = scaled;
    }
  }

  const minDb = -60;
  const magnitudesDb = new Float32Array(numFrames * numBins);
  for (let i = 0; i < rawMags.length; i++) {
    const ratio = rawMags[i] / maxMagV;
    const db = ratio > 1e-6 ? 20 * Math.log10(ratio) : minDb;
    magnitudesDb[i] = Math.max(minDb, Math.min(0, db));
  }

  return {
    timeCentersS,
    frequenciesHz,
    magnitudesDb,
    numFrames,
    numBins,
    maxMagV,
    minDb,
  };
}
