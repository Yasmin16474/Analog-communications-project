export type ModulationMode = 'dsb-fc' | 'dsb-sc' | 'ssb-sc';
export type SsbSideband = 'usb' | 'lsb';
export type SsbGenerationMethod = 'phasing' | 'filtering';
export type DemodulatorMode = 'envelope' | 'coherent';
export type CarrierRecoveryMode = 'manual' | 'pilot' | 'squaring' | 'costas';
export type ReceiverArchitecture = 'direct' | 'superheterodyne';

export type ModulationRegime = 'unmodulated' | 'under' | 'critical' | 'over';

export type DetectorRegime =
  | 'optimal'
  | 'ripple'
  | 'diagonal_clipping'
  | 'overmodulation_distortion'
  | 'carrier_too_low'
  | 'incompatible_suppressed_carrier'
  | 'coherent_synced'
  | 'coherent_phase_error'
  | 'coherent_freq_error'
  | 'coherent_lpf_misconfigured'
  | 'recovery_locked'
  | 'recovery_acquiring'
  | 'recovery_unlocked'
  | 'recovery_pilot_missing'
  | 'recovery_ambiguous_180'
  | 'superhet_mistuned';

export type RecoveryLockStatus =
  | 'locked'
  | 'acquiring'
  | 'unlocked'
  | 'manual-synced'
  | 'manual-phase-err'
  | 'manual-unlocked'
  | 'pilot-missing'
  | 'ambiguous-180';

export type MessageSourceMode = 'builtin-tone' | 'chapter1-handoff';

export interface SimulationParams {
  /** Whether transmitter uses built-in cosine controls or handed-off Chapter 1 SignalData */
  messageSource: MessageSourceMode;
  /** Active AM modulation technique */
  modulationMode: ModulationMode;
  /** Selected sideband when modulationMode === 'ssb-sc' */
  ssbSideband: SsbSideband;
  /** SSB generation method: Phase-Shift (Hilbert) or Bandpass Filtering */
  ssbGenerationMethod: SsbGenerationMethod;
  /** Prototype pole count for SSB BPF (4, 6, or 8 -> 8th/12th/16th order BP) */
  ssbFilterOrder: number;
  /** Optional Pilot Tone insertion at transmitter (at fc) */
  pilotEnabled: boolean;
  /** Pilot tone amplitude in Volts */
  pilotAmplitudeV: number;
  /** Selected receiver architecture */
  receiverArchitecture: ReceiverArchitecture;
  /** Receiver RF tuning frequency (Hz) for Superheterodyne RF BPF */
  receiverTuneHz: number;
  /** Target Intermediate Frequency f_IF (Hz) for Superheterodyne */
  ifFrequencyHz: number;
  /** Superheterodyne RF local oscillator frequency f_LO_RF (Hz) */
  superhetLoFreqHz: number;
  /** Whether Superhet LO automatically tracks receiverTuneHz + ifFrequencyHz */
  superhetLoTracksTune: boolean;
  /** Manual IF Gain multiplier */
  ifGain: number;
  /** Automatic Gain Control (AGC) to compensate channel attenuation */
  ifAgcEnabled: boolean;
  /** Selected receiver demodulation method */
  demodulatorMode: DemodulatorMode;
  /** Selected coherent carrier recovery method */
  carrierRecoveryMode: CarrierRecoveryMode;
  /** Whether manual LO is locked to incoming carrier frequency */
  loLockedToCarrier: boolean;
  /** Message signal amplitude Am (Volts) */
  am: number;
  /** Message signal frequency fm (Hz) */
  fm: number;
  /** Carrier signal amplitude Ac (Volts) */
  ac: number;
  /** Carrier signal frequency fc (Hz) */
  fc: number;
  /** Envelope detector load resistance R (Ohms) */
  resistance: number;
  /** Envelope detector filter capacitance C (Farads) */
  capacitance: number;
  /** Enable DC blocking capacitor (AC coupling) on detector output */
  dcRemoval: boolean;
  /** Coherent LO frequency f_LO (Hz) (or IF LO frequency in superheterodyne mode) */
  loFrequencyHz: number;
  /** Coherent LO initial / static phase offset phi (degrees) */
  loPhaseDeg: number;
  /** Costas / PLL loop filter bandwidth (Hz) */
  costasLoopBandwidthHz: number;
  /** Inject mid-window phase/frequency step disturbance to demonstrate reacquisition */
  costasDisturbanceEnabled: boolean;
  /** Coherent receiver 4th-order Butterworth LPF cutoff frequency (Hz) */
  lpfCutoffHz: number;
  /** Normalize coherent receiver gain (1/Ac for DSB, 2/Ac for SSB) */
  normalizeCoherentGain: boolean;
  /** Transmitter load resistance R_load (Ohms) for power analysis */
  loadResistanceOhm: number;
  /** Communication channel amplitude gain/attenuation factor (0.1 to 1.0) */
  channelAttenuation: number;
  /** Communication channel AWGN standard deviation in Volts (0.0 to 1.0) */
  channelNoiseStdV: number;
}

export interface SpectralComponent {
  label: string;
  frequencyHz: number;
  amplitudeV: number;
  kind: 'lsb' | 'carrier' | 'usb' | 'pilot';
}

export interface PowerMetrics {
  carrierPowerW: number;
  pilotPowerW: number;
  lsbPowerW: number;
  usbPowerW: number;
  totalSidebandPowerW: number;
  totalPowerW: number;
  efficiencyPercent: number;
}

export interface SimulationMeasurements {
  modulationMode: ModulationMode;
  ssbSideband: SsbSideband;
  ssbGenerationMethod: SsbGenerationMethod;
  ssbSidebandSuppressionDb: number;
  demodulatorMode: DemodulatorMode;
  carrierRecoveryMode: CarrierRecoveryMode;
  recoveryLockStatus: RecoveryLockStatus;
  recoveryLockLabel: string;
  phaseAmbiguity180Deg: boolean;
  steadyStatePhaseErrorDeg: number;
  steadyStateFreqErrorHz: number;
  pilotEnabled: boolean;
  pilotAmplitudeV: number;
  pilotPowerW: number;
  mu: number;
  modulationPercent: number;
  regime: ModulationRegime;
  regimeLabel: string;
  /** Theoretical signed envelope extrema */
  envelopeMaxTheoryV: number;
  envelopeMinTheoryV: number;
  envelopeMinPhysicalV: number;
  /** Spectral components */
  lsbFreqHz: number;
  usbFreqHz: number;
  bandwidthHz: number;
  sidebandAmplitudeV: number;
  carrierComponentAmplitudeV: number;
  carrierToMessageRatio: number;
  spectrumComponents: SpectralComponent[];
  /** Power comparison across all three techniques at current Am, Ac, R_load */
  activePower: PowerMetrics;
  comparisonPower: {
    dsbFc: PowerMetrics;
    dsbSc: PowerMetrics;
    ssbSc: PowerMetrics;
  };
  /** Envelope detector time constant & bounds */
  tauSeconds: number;
  minRecommendedTauS: number; // 1 / fc (or 1 / f_IF in superhet)
  maxRecommendedTauS: number; // 1 / fm
  diagonalClippingLimitTauS: number | null;
  detectorRegime: DetectorRegime;
  detectorRegimeLabel: string;
  detectorDiagnosis: string;
  /** Actual receiver output metrics (steady-state) */
  detectorMaxV: number;
  detectorMinV: number;
  detectorDcOffsetV: number;
  recoveredAmplitudeV: number;
  recoveredFundamentalPhaseDeg: number;
  recoveryMseV2: number;
  recoveryNrmsePercent: number;
  recoveryRmsErrorV: number;
  normalizedCorrelation: number;
  rippleEstimateVpp: number;
  /** Coherent receiver errors */
  loFrequencyErrorHz: number;
  loPhaseErrorDeg: number;
  /** Communication channel & handoff metrics */
  channelAttenuationDb: number;
  channelSnrDb: number | null;
  messageBandwidthHz: number;
  usingHandoffSignal: boolean;
  /** Nyquist & sampling rate integration metrics */
  basebandSampleRateHz: number;
  basebandNyquistHz: number;
  rfSampleRateHz: number;
  rfNyquistHz: number;
  basebandResampledToRf: boolean;
  basebandNyquistOk: boolean;
  /** Superheterodyne metrics */
  receiverArchitecture: ReceiverArchitecture;
  actualIfCenterHz: number;
  rfFilterAttenuationDb: number;
  effectiveIfGain: number;
  ifSignalPeakV: number;
}

export interface SimulationOutput {
  /** Time vector in seconds for the visible window */
  time: Float64Array;
  /** Message signal m(t) */
  message: Float64Array;
  /** Numerical Hilbert transform m_hat(t) of m(t) */
  messageHilbert: Float64Array;
  /** Unmodulated carrier c(t) */
  carrier: Float64Array;
  /** Quadrature carrier Ac sin(2*pi*fc*t) for SSB phasing inspection */
  carrierSin: Float64Array;
  /** SSB phasing I component: (Ac/2)*m(t)*cos(wct) */
  ssbInPhaseComp: Float64Array;
  /** SSB phasing Q component: ∓(Ac/2)*m_hat(t)*sin(wct) */
  ssbQuadComp: Float64Array;
  /** Pre-filter DSB-SC signal when SSB Filtering Method is inspected */
  ssbPreFilterDsbSc: Float64Array;
  /** Active modulated signal s(t) (DSB-FC, DSB-SC, or SSB-SC, + optional pilot) */
  modulatedSignal: Float64Array;
  /** Modulated signal after Communication Channel (attenuation + AWGN) */
  channelSignal: Float64Array;
  /** Signed theoretical envelope */
  signedEnvelope: Float64Array;
  /** Physical positive envelope +|E(t)| */
  upperEnvelope: Float64Array;
  /** Physical negative envelope -|E(t)| */
  lowerEnvelope: Float64Array;
  /** Signal entering the demodulator (channelSignal in Direct, or IF signal in Superhet) */
  receiverInputSignal: Float64Array;
  /** Active receiver Local Oscillator reference */
  receiverLoSignal: Float64Array;
  /** Instantaneous LO-vs-carrier phase difference in degrees [-180, 180] */
  instantaneousPhaseDiffDeg: Float64Array;
  /** Raw diode-RC capacitor voltage or pre-LPF mixer output depending on demodulatorMode */
  demodulatorIntermediate: Float64Array;
  /** Final recovered baseband waveform shown for comparison against m(t) */
  recovered: Float64Array;
  /** Recovery error e(t) = v_rec(t) - m(t) */
  recoveryErrorSignal: Float64Array;
  /** Squaring loop intermediates */
  squaringSquaredSignal: Float64Array;
  squaringDoubledRef: Float64Array;
  /** Costas loop intermediates */
  costasI: Float64Array;
  costasQ: Float64Array;
  costasPhaseError: Float64Array;
  costasLoopFilterOut: Float64Array;
  costasFreqCorrectionHz: Float64Array;
  /** Superheterodyne intermediates */
  superhetRfFiltered: Float64Array;
  superhetLoSignal: Float64Array;
  superhetMixerOut: Float64Array;
  superhetIfSignal: Float64Array;
  /** FFT spectra */
  fftFrequenciesHz: Float64Array;
  fftMagnitudesV: Float64Array;
  fftResolutionHz: number;
  ssbFilterFreqsHz: Float64Array;
  ssbFilterMagResponse: Float64Array;
  mixerFftFrequenciesHz: Float64Array;
  mixerFftMagnitudesV: Float64Array;
  ifFftFrequenciesHz: Float64Array;
  ifFftMagnitudesV: Float64Array;
  /** Sampling frequency used for time-domain simulation (Hz) */
  sampleRateHz: number;
  tStart: number;
  tEnd: number;
  measurements: SimulationMeasurements;
}
