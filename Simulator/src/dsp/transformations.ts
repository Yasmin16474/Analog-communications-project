import {
  computeFftAmplitudeSpectrum,
  computeSpectrogram,
  hilbertTransformSignal,
  SpectrogramResult,
  SpectrumResult,
} from './fft';
import { PhasorSummary, SignalData, SpectralPeak } from './signalTypes';

export type TransformationId = 'fourier' | 'hilbert' | 'dc-removal';

export interface TransformationResult {
  id: TransformationId;
  name: string;
  equation: string;
  theory: string;
  /** Time-domain output signal produced by the transform (where applicable) */
  outputSamples: Float64Array;
  /** Optional auxiliary time-domain signal (e.g., Analytic Envelope |z(t)| for Hilbert) */
  auxiliarySamples?: Float64Array;
  metrics: Array<{ label: string; value: string }>;
}

export interface TransformationDefinition {
  id: TransformationId;
  name: string;
  equation: string;
  theory: string;
  apply: (signal: SignalData) => TransformationResult;
}

export interface Chapter1Analysis {
  spectrum: SpectrumResult;
  topPeaks: SpectralPeak[];
  hilbertSamples: Float64Array;
  analyticEnvelope: Float64Array;
  quadratureCorrelation: number;
  phasor: PhasorSummary;
  spectrogram: SpectrogramResult;
  activeTransform: TransformationResult;
}

export function extractTopSpectralPeaks(
  spectrum: SpectrumResult,
  maxPeaks = 6,
): SpectralPeak[] {
  const { frequenciesHz, magnitudesV, phasesDeg } = spectrum;
  const n = magnitudesV.length;
  const peaks: SpectralPeak[] = [];

  let globalMax = 0;
  for (let i = 0; i < n; i++) {
    if (magnitudesV[i] > globalMax) globalMax = magnitudesV[i];
  }
  const threshold = Math.max(1e-5, globalMax * 0.04);

  for (let i = 0; i < n; i++) {
    const val = magnitudesV[i];
    if (val < threshold) continue;
    const left = i > 0 ? magnitudesV[i - 1] : -1;
    const right = i < n - 1 ? magnitudesV[i + 1] : -1;
    if (val >= left && val >= right) {
      peaks.push({
        frequencyHz: frequenciesHz[i],
        magnitudeV: val,
        phaseDeg: phasesDeg[i],
      });
    }
  }

  peaks.sort((a, b) => b.magnitudeV - a.magnitudeV);
  return peaks.slice(0, maxPeaks);
}

/**
 * Extensible registry of Chapter 1 mathematical transformations.
 */
export const TRANSFORMATION_REGISTRY: Record<TransformationId, TransformationDefinition> = {
  fourier: {
    id: 'fourier',
    name: 'Fourier Transform (FFT)',
    equation: 'X(f) = ∫ x(t) e^(−j2πft) dt',
    theory:
      'Decomposes any time-domain waveform x(t) into sinusoidal frequency components with magnitude |X(f)| and phase ∠X(f). Periodic non-sinusoidal signals (triangular, pulse) reveal discrete harmonics at integer multiples of f0.',
    apply: (signal) => {
      // Output time-domain zero-mean AC component or original signal alongside spectral summary
      const spec = computeFftAmplitudeSpectrum(signal.samples, signal.sampleRateHz, 2048);
      const peaks = extractTopSpectralPeaks(spec, 5);
      const dominant = peaks.find((p) => p.frequencyHz > 0.5) ?? peaks[0];
      return {
        id: 'fourier',
        name: 'Fourier Transform (FFT)',
        equation: 'X(f) = ∫ x(t) e^(−j2πft) dt',
        theory:
          'Decomposes any time-domain waveform x(t) into sinusoidal frequency components with magnitude |X(f)| and phase ∠X(f).',
        outputSamples: new Float64Array(signal.samples),
        metrics: [
          { label: 'FFT Resolution (Δf)', value: `${spec.dfHz.toFixed(2)} Hz` },
          {
            label: 'Dominant Component',
            value: dominant ? `${dominant.frequencyHz.toFixed(1)} Hz (${dominant.magnitudeV.toFixed(2)} V)` : '—',
          },
          { label: 'DC Component (0 Hz)', value: `${spec.magnitudesV[0].toFixed(3)} V` },
        ],
      };
    },
  },
  hilbert: {
    id: 'hilbert',
    name: 'Hilbert Transform',
    equation: 'x̂(t) = (1 / πt) * x(t)  ↔  X̂(f) = −j·sgn(f)·X(f)',
    theory:
      'Applies a −90° phase shift to all positive frequency components (+90° to negative frequencies) while keeping amplitudes intact. Together, x(t) and x̂(t) form the analytic signal z(t) = x(t) + jx̂(t) used in SSB phasing modulation.',
    apply: (signal) => {
      const h = hilbertTransformSignal(signal.samples);
      const env = new Float64Array(signal.samples.length);
      let dot = 0;
      let normX = 0;
      let normH = 0;
      for (let i = 0; i < signal.samples.length; i++) {
        const x = signal.samples[i];
        const y = h[i];
        env[i] = Math.hypot(x, y);
        dot += x * y;
        normX += x * x;
        normH += y * y;
      }
      const denom = Math.sqrt(normX * normH);
      const orthoCorr = denom > 1e-10 ? dot / denom : 0;

      return {
        id: 'hilbert',
        name: 'Hilbert Transform',
        equation: 'x̂(t) = (1 / πt) * x(t)  ↔  X̂(f) = −j·sgn(f)·X(f)',
        theory:
          'Shifts sinusoidal components by −90° (cos → sin) without altering magnitude, enabling single-sideband cancellation in Chapter 2.',
        outputSamples: h,
        auxiliarySamples: env,
        metrics: [
          { label: 'Quadrature Orthogonality ⟨x, x̂⟩', value: orthoCorr.toFixed(4) },
          { label: 'Phase Shift', value: '−90.0° (+f)' },
        ],
      };
    },
  },
  'dc-removal': {
    id: 'dc-removal',
    name: 'DC Offset Removal (AC Coupling)',
    equation: 'y(t) = x(t) − (1/T) ∫ x(t) dt',
    theory:
      'Subtracts the zero-frequency mean component from x(t) so the processed signal oscillates symmetrically around 0 V before modulation or comparison.',
    apply: (signal) => {
      const n = signal.samples.length;
      let sum = 0;
      for (let i = 0; i < n; i++) sum += signal.samples[i];
      const mean = n > 0 ? sum / n : 0;
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) out[i] = signal.samples[i] - mean;
      return {
        id: 'dc-removal',
        name: 'DC Offset Removal (AC Coupling)',
        equation: 'y(t) = x(t) − mean(x)',
        theory:
          'Removes the 0 Hz DC pedestal while leaving all AC frequency components intact.',
        outputSamples: out,
        metrics: [
          { label: 'Removed DC Offset', value: `${mean >= 0 ? '+' : ''}${mean.toFixed(3)} V` },
          { label: 'Output Mean', value: '0.000 V' },
        ],
      };
    },
  },
};

/**
 * Runs complete Chapter 1 mathematical analysis (FFT, Hilbert, Phasor, Spectrogram, active transform)
 * without mutating the original SignalData.
 */
export function analyzeChapter1Signal(
  signal: SignalData,
  activeTransformId: TransformationId,
  stftWindowSize = 256,
): Chapter1Analysis {
  // Use up to 65536 samples for FFT & Spectrogram on long audio files so UI stays responsive
  const maxAnalysisSamples = 65536;
  const analysisSlice =
    signal.samples.length > maxAnalysisSamples
      ? signal.samples.subarray(0, maxAnalysisSamples)
      : signal.samples;

  const spectrum = computeFftAmplitudeSpectrum(analysisSlice, signal.sampleRateHz, 2048);
  const topPeaks = extractTopSpectralPeaks(spectrum, 6);

  // For Hilbert transform, run on up to 32768 samples (still covers >0.7s at 44.1 kHz or full math signal)
  const maxHilbertSamples = 32768;
  const hilbertInput =
    signal.samples.length > maxHilbertSamples
      ? signal.samples.subarray(0, maxHilbertSamples)
      : signal.samples;
  const hilbertSamples = hilbertTransformSignal(hilbertInput);
  const analyticEnvelope = new Float64Array(hilbertInput.length);

  let dot = 0;
  let normX = 0;
  let normH = 0;
  for (let i = 0; i < hilbertInput.length; i++) {
    const x = hilbertInput[i];
    const y = hilbertSamples[i];
    analyticEnvelope[i] = Math.hypot(x, y);
    dot += x * y;
    normX += x * x;
    normH += y * y;
  }
  const denom = Math.sqrt(normX * normH);
  const quadratureCorrelation = denom > 1e-10 ? dot / denom : 0;

  // Phasor extraction: exact analytical parameters for pure sinusoid, else dominant AC FFT peak
  let phasor: PhasorSummary;
  if (signal.signalType === 'sinusoid') {
    const rad = (signal.params.phaseDeg * Math.PI) / 180;
    phasor = {
      frequencyHz: signal.params.frequencyHz,
      amplitudeV: signal.params.amplitudeV,
      phaseDeg: signal.params.phaseDeg,
      realPartV: signal.params.amplitudeV * Math.cos(rad),
      imagPartV: signal.params.amplitudeV * Math.sin(rad),
      isExactSinusoid: true,
    };
  } else {
    const acPeak = topPeaks.find((p) => p.frequencyHz > 0.5) ?? topPeaks[0];
    const amp = acPeak?.magnitudeV ?? signal.params.amplitudeV;
    const deg = acPeak?.phaseDeg ?? 0;
    const rad = (deg * Math.PI) / 180;
    phasor = {
      frequencyHz: acPeak?.frequencyHz ?? signal.params.frequencyHz,
      amplitudeV: amp,
      phaseDeg: deg,
      realPartV: amp * Math.cos(rad),
      imagPartV: amp * Math.sin(rad),
      isExactSinusoid: false,
    };
  }

  const spectrogram = computeSpectrogram(analysisSlice, signal.sampleRateHz, stftWindowSize, 180);

  const transformDef = TRANSFORMATION_REGISTRY[activeTransformId] ?? TRANSFORMATION_REGISTRY.hilbert;
  const activeTransform = transformDef.apply({
    ...signal,
    samples: hilbertInput,
  });

  return {
    spectrum,
    topPeaks,
    hilbertSamples,
    analyticEnvelope,
    quadratureCorrelation,
    phasor,
    spectrogram,
    activeTransform,
  };
}
