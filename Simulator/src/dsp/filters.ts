export interface BiquadSection {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * 2nd-order Butterworth Low-Pass Filter (single biquad section).
 */
export function runButterworth2ndLpf(
  input: Float64Array,
  sampleRateHz: number,
  cutoffHz: number,
): Float64Array {
  const safeCutoff = Math.max(10, Math.min(0.42 * sampleRateHz, cutoffHz));
  const K = Math.tan((Math.PI * safeCutoff) / sampleRateHz);
  const K2 = K * K;
  const alpha = Math.SQRT2;
  const norm = 1 / (1 + alpha * K + K2);
  const b0 = K2 * norm;
  const b1 = 2 * b0;
  const b2 = b0;
  const a1 = 2 * (K2 - 1) * norm;
  const a2 = (1 - alpha * K + K2) * norm;

  const out = new Float64Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/**
 * 4th-order Butterworth Low-Pass Filter (two cascaded biquad sections).
 */
export function runButterworth4thLpf(
  input: Float64Array,
  sampleRateHz: number,
  cutoffHz: number,
): Float64Array {
  const safeCutoff = Math.max(10, Math.min(0.42 * sampleRateHz, cutoffHz));
  const K = Math.tan((Math.PI * safeCutoff) / sampleRateHz);
  const K2 = K * K;

  const alphas = [
    2 * Math.cos((3 * Math.PI) / 8),
    2 * Math.cos(Math.PI / 8),
  ];

  let current = input;
  for (const alpha of alphas) {
    const norm = 1 / (1 + alpha * K + K2);
    const b0 = K2 * norm;
    const b1 = 2 * b0;
    const b2 = b0;
    const a1 = 2 * (K2 - 1) * norm;
    const a2 = (1 - alpha * K + K2) * norm;

    const out = new Float64Array(current.length);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;

    for (let i = 0; i < current.length; i++) {
      const x0 = current[i];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      out[i] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
    current = out;
  }

  return current;
}

/**
 * Evaluates complex frequency response magnitude |H(e^{j 2pi f / fs})| of a biquad cascade.
 */
export function evaluateBiquadCascadeGainAtFreq(
  sections: BiquadSection[],
  freqHz: number,
  sampleRateHz: number,
): number {
  const w = (2 * Math.PI * freqHz) / sampleRateHz;
  const cosW = Math.cos(w);
  const sinW = Math.sin(w);
  const cos2W = Math.cos(2 * w);
  const sin2W = Math.sin(2 * w);

  let mag = 1;
  for (const s of sections) {
    const numRe = s.b0 + s.b1 * cosW + s.b2 * cos2W;
    const numIm = -(s.b1 * sinW + s.b2 * sin2W);
    const denRe = 1 + s.a1 * cosW + s.a2 * cos2W;
    const denIm = -(s.a1 * sinW + s.a2 * sin2W);
    const numMag = Math.hypot(numRe, numIm);
    const denMag = Math.max(1e-12, Math.hypot(denRe, denIm));
    mag *= numMag / denMag;
  }
  return mag;
}

export function evaluateBiquadCascadeResponse(
  sections: BiquadSection[],
  frequenciesHz: Float64Array,
  sampleRateHz: number,
): Float64Array {
  const out = new Float64Array(frequenciesHz.length);
  for (let i = 0; i < frequenciesHz.length; i++) {
    out[i] = evaluateBiquadCascadeGainAtFreq(sections, frequenciesHz[i], sampleRateHz);
  }
  return out;
}

/**
 * Designs a bilinear-transformed Butterworth Bandpass Filter cascade
 * from an Nth-order low-pass prototype (order 1..8 -> 2N-order BP).
 */
export function designButterworthBandpassBiquads(
  sampleRateHz: number,
  fLowHz: number,
  fHighHz: number,
  prototypeOrder = 4,
): BiquadSection[] {
  const nyq = sampleRateHz * 0.46;
  const safeLow = Math.max(5, Math.min(nyq - 20, fLowHz));
  const safeHigh = Math.max(safeLow + 10, Math.min(nyq, fHighHz));

  const w1 = 2 * sampleRateHz * Math.tan((Math.PI * safeLow) / sampleRateHz);
  const w2 = 2 * sampleRateHz * Math.tan((Math.PI * safeHigh) / sampleRateHz);
  const w0 = Math.sqrt(w1 * w2);
  const bw = Math.max(1e-3, w2 - w1);
  const c = 2 * sampleRateHz;
  const c2 = c * c;

  const order = Math.max(1, Math.min(8, Math.round(prototypeOrder)));
  const pairs = Math.floor(order / 2);
  const hasRealPole = order % 2 === 1;
  const rawSections: BiquadSection[] = [];

  const pushBiquadFromSQuad = (twoRe: number, magSq: number) => {
    const a0 = c2 - twoRe * c + magSq;
    const a1 = (-2 * c2 + 2 * magSq) / a0;
    const a2 = (c2 + twoRe * c + magSq) / a0;
    const b0 = (bw * c) / a0;
    const b1 = 0;
    const b2 = -(bw * c) / a0;
    rawSections.push({ b0, b1, b2, a1, a2 });
  };

  if (hasRealPole) {
    // Real prototype pole p = -1 -> s^2 + bw*s + w0^2 = 0 -> twoRe = -bw, magSq = w0^2
    pushBiquadFromSQuad(-bw, w0 * w0);
  }

  for (let k = 0; k < pairs; k++) {
    const theta = (Math.PI * (2 * k + 1)) / (2 * order);
    const pRe = -Math.sin(theta);
    const pIm = Math.cos(theta);

    const bpRe = bw * pRe;
    const bpIm = bw * pIm;
    const dRe = bpRe * bpRe - bpIm * bpIm - 4 * w0 * w0;
    const dIm = 2 * bpRe * bpIm;

    const dMag = Math.hypot(dRe, dIm);
    const sqrtRe = Math.sqrt(Math.max(0, (dMag + dRe) / 2));
    const sqrtIm = (dIm >= 0 ? 1 : -1) * Math.sqrt(Math.max(0, (dMag - dRe) / 2));

    const roots = [
      { re: 0.5 * (bpRe + sqrtRe), im: 0.5 * (bpIm + sqrtIm) },
      { re: 0.5 * (bpRe - sqrtRe), im: 0.5 * (bpIm - sqrtIm) },
    ];

    for (const root of roots) {
      pushBiquadFromSQuad(2 * root.re, root.re * root.re + root.im * root.im);
    }
  }

  const fCenter = Math.sqrt(safeLow * safeHigh);
  const centerGain = Math.max(
    1e-30,
    evaluateBiquadCascadeGainAtFreq(rawSections, fCenter, sampleRateHz),
  );
  const perSectionScale = Math.pow(1 / centerGain, 1 / Math.max(1, rawSections.length));

  return rawSections.map((s) => ({
    b0: s.b0 * perSectionScale,
    b1: s.b1 * perSectionScale,
    b2: s.b2 * perSectionScale,
    a1: s.a1,
    a2: s.a2,
  }));
}

export function runBiquadCascade(
  input: Float64Array,
  sections: BiquadSection[],
): Float64Array {
  let current = input;
  for (const s of sections) {
    const out = new Float64Array(current.length);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < current.length; i++) {
      const x0 = current[i];
      const y0 = s.b0 * x0 + s.b1 * x1 + s.b2 * x2 - s.a1 * y1 - s.a2 * y2;
      out[i] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
    current = out;
  }
  return current;
}

/**
 * Zero-phase forward-backward biquad filtering with odd/even reflection padding
 * to eliminate group-delay distortion while squaring the magnitude selectivity.
 */
export function runZeroPhaseBiquadCascade(
  input: Float64Array,
  sections: BiquadSection[],
  padLen = 512,
): Float64Array {
  const n = input.length;
  if (n === 0) return new Float64Array(0);
  const pad = Math.min(padLen, Math.max(16, n - 1));
  const padded = new Float64Array(n + 2 * pad);

  const first = input[0];
  const last = input[n - 1];
  for (let i = 0; i < pad; i++) {
    padded[i] = 2 * first - input[pad - i];
  }
  padded.set(input, pad);
  for (let i = 0; i < pad; i++) {
    padded[pad + n + i] = 2 * last - input[n - 2 - i];
  }

  const fwd = runBiquadCascade(padded, sections);
  const revIn = new Float64Array(fwd.length);
  for (let i = 0; i < fwd.length; i++) {
    revIn[i] = fwd[fwd.length - 1 - i];
  }
  const revOut = runBiquadCascade(revIn, sections);

  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = revOut[revOut.length - 1 - (pad + i)];
  }
  return out;
}

/**
 * Single-sample biquad filter helper for real-time closed-loop processing (Costas I/Q arms).
 */
export class Streaming2ndOrderLpf {
  private b0: number;
  private b1: number;
  private b2: number;
  private a1: number;
  private a2: number;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(sampleRateHz: number, cutoffHz: number) {
    const safeCutoff = Math.max(10, Math.min(0.42 * sampleRateHz, cutoffHz));
    const K = Math.tan((Math.PI * safeCutoff) / sampleRateHz);
    const K2 = K * K;
    const norm = 1 / (1 + Math.SQRT2 * K + K2);
    this.b0 = K2 * norm;
    this.b1 = 2 * this.b0;
    this.b2 = this.b0;
    this.a1 = 2 * (K2 - 1) * norm;
    this.a2 = (1 - Math.SQRT2 * K + K2) * norm;
  }

  step(x0: number): number {
    const y0 =
      this.b0 * x0 +
      this.b1 * this.x1 +
      this.b2 * this.x2 -
      this.a1 * this.y1 -
      this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x0;
    this.y2 = this.y1;
    this.y1 = y0;
    return y0;
  }
}
