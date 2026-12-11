export type SignalType = 'sinusoid' | 'triangular' | 'pulse' | 'audio' | 'video-audio';

export type PulsePolarity = 'bipolar' | 'unipolar';

export type SamplingMode = 'auto' | 'manual';

export type BandwidthSpecMode = 'auto-harmonics' | 'custom-bandwidth';

export type NyquistStatus = 'satisfied' | 'undersampled' | 'source-insufficient';

export interface SamplingAnalysisInfo {
  mode: SamplingMode;
  originalSampleRateHz: number | null;
  selectedSampleRateHz: number;
  recommendedSampleRateHz: number;
  estimatedMaxFreqHz: number;
  requiredBandwidthHz: number;
  nyquistFreqHz: number;
  nyquistMinimumFsHz: number;
  samplingPeriodMs: number;
  safetyMarginRatio: number;
  nyquistStatus: NyquistStatus;
  nyquistConditionMet: boolean;
  sourceFsSufficient: boolean;
  resampled: boolean;
  resamplingMethod:
    | 'none-direct-synthesis'
    | 'none-original-preserved'
    | 'anti-aliased-downsample'
    | 'unfiltered-downsample'
    | 'windowed-sinc-upsample';
  reasoning: string;
  warningText: string | null;
  aliasingNote: string | null;
  harmonicSummary?: string;
  videoFrameRateNote?: string;
}

export interface MathSignalConfig {
  signalType: 'sinusoid' | 'triangular' | 'pulse';
  amplitudeV: number;
  frequencyHz: number;
  phaseDeg: number;
  dcOffsetV: number;
  dutyCyclePercent: number;
  pulsePolarity: PulsePolarity;
  durationS: number;
  samplingMode: SamplingMode;
  bandwidthSpecMode: BandwidthSpecMode;
  maxHarmonicOrder: number;
  customBandwidthHz: number;
  manualSampleRateHz: number;
  /** Resolved processing sampling frequency (Hz) */
  sampleRateHz: number;
}

export interface MediaSamplingConfig {
  samplingMode: SamplingMode;
  manualSampleRateHz: number;
  useCustomRequiredBandwidth: boolean;
  customRequiredBandwidthHz: number;
  applyAntiAliasingOnDownsample: boolean;
}

export interface SignalMetadata {
  fileName?: string;
  fileFormat?: string;
  channels?: number;
  originalSampleRateHz?: number;
  estimatedBandwidthHz?: number;
  hasAudioTrack?: boolean;
  videoObjectUrl?: string;
  audioObjectUrl?: string;
  videoDurationS?: number;
  videoFrameRateNote?: string;
  notes?: string;
}

export interface SignalData {
  id: string;
  label: string;
  samples: Float64Array;
  sampleRateHz: number;
  durationS: number;
  signalType: SignalType;
  params: {
    amplitudeV: number;
    frequencyHz: number;
    phaseDeg: number;
    dcOffsetV: number;
    dutyCyclePercent?: number;
    pulsePolarity?: PulsePolarity;
    highestFreqHz: number;
    maxHarmonicOrder?: number;
  };
  samplingInfo: SamplingAnalysisInfo;
  metadata: SignalMetadata;
}

export interface SignalStats {
  minV: number;
  maxV: number;
  peakAbsV: number;
  meanDcV: number;
  rmsV: number;
  sampleCount: number;
  durationS: number;
  sampleRateHz: number;
}

export interface SpectralPeak {
  frequencyHz: number;
  magnitudeV: number;
  phaseDeg: number;
}

export interface PhasorSummary {
  frequencyHz: number;
  amplitudeV: number;
  phaseDeg: number;
  realPartV: number;
  imagPartV: number;
  isExactSinusoid: boolean;
}
