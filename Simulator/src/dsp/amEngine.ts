import { runCarrierRecovery } from './carrierRecovery';
import {
  computeFftAmplitudeSpectrum,
  hilbertTransformPeriodic,
  hilbertTransformSignal,
} from './fft';
import {
  BiquadSection,
  designButterworthBandpassBiquads,
  evaluateBiquadCascadeResponse,
  runBiquadCascade,
  runButterworth4thLpf,
  runZeroPhaseBiquadCascade,
} from './filters';
import { resampleSignalBuffer } from './samplingEngine';
import { sampleSignalAtTime } from './signalEngine';
import { SignalData } from './signalTypes';
import {
  DetectorRegime,
  ModulationMode,
  ModulationRegime,
  PowerMetrics,
  SimulationMeasurements,
  SimulationOutput,
  SimulationParams,
  SpectralComponent,
} from './types';

export const DEFAULT_PARAMS: SimulationParams = {
  messageSource: 'builtin-tone',
  modulationMode: 'dsb-fc',
  ssbSideband: 'usb',
  ssbGenerationMethod: 'phasing',
  ssbFilterOrder: 6,
  pilotEnabled: false,
  pilotAmplitudeV: 0.4,
  receiverArchitecture: 'direct',
  receiverTuneHz: 3000,
  ifFrequencyHz: 1000,
  superhetLoFreqHz: 4000,
  superhetLoTracksTune: true,
  ifGain: 1.0,
  ifAgcEnabled: true,
  demodulatorMode: 'envelope',
  carrierRecoveryMode: 'manual',
  loLockedToCarrier: false,
  am: 1.0,
  fm: 50,
  ac: 2.0,
  fc: 3000,
  resistance: 10_000,
  capacitance: 0.25e-6,
  dcRemoval: true,
  loFrequencyHz: 3000,
  loPhaseDeg: 0,
  costasLoopBandwidthHz: 30,
  costasDisturbanceEnabled: false,
  lpfCutoffHz: 800,
  normalizeCoherentGain: true,
  loadResistanceOhm: 50,
  channelAttenuation: 1.0,
  channelNoiseStdV: 0.0,
};

export function classifyModulationRegime(mu: number): {
  regime: ModulationRegime;
  label: string;
} {
  const eps = 0.015;
  if (mu < 0.005) {
    return { regime: 'unmodulated', label: 'Unmodulated Carrier (μ = 0)' };
  }
  if (mu < 1 - eps) {
    return { regime: 'under', label: 'Under-modulated (μ < 1)' };
  }
  if (mu <= 1 + eps) {
    return { regime: 'critical', label: '100% Modulation (μ = 1)' };
  }
  return { regime: 'over', label: 'Over-modulated (μ > 1)' };
}

function buildPeriodicHilbertTable(am: number): Float64Array {
  const nTable = 1024;
  const periodMsg = new Float64Array(nTable);
  for (let i = 0; i < nTable; i++) {
    const phase = (2 * Math.PI * i) / nTable;
    periodMsg[i] = am * Math.cos(phase);
  }
  return hilbertTransformPeriodic(periodMsg);
}

function samplePeriodicTable(table: Float64Array, t: number, fm: number): number {
  const n = table.length;
  const normPhase = ((t * fm) % 1 + 1) % 1;
  const idxF = normPhase * n;
  const i0 = Math.floor(idxF) % n;
  const i1 = (i0 + 1) % n;
  const frac = idxF - Math.floor(idxF);
  return table[i0] * (1 - frac) + table[i1] * frac;
}

/**
 * Deterministic Gaussian sample at integer index (Box-Muller over fast integer hash)
 * so AWGN is reproducible across renders and zoom/pan inspections.
 */
export function deterministicGaussian(index: number): number {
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

export interface SharedChannelResult {
  attenuated: Float64Array;
  noise: Float64Array;
  received: Float64Array;
  channelAttenuationDb: number;
  channelSnrDb: number | null;
}

/**
 * Single shared communication channel implementation (Gain α + deterministic AWGN σ + SNR)
 * reused across AM modulation, Direct Baseband transmission, and media reconstruction.
 */
export function applyExistingChannelModel(
  txSignal: Float64Array,
  channelAttenuation: number,
  channelNoiseStdV: number,
  t0 = 0,
  dt = 0,
  useTimeSeed = true,
  evalStartIdx = 0,
): SharedChannelResult {
  const n = txSignal.length;
  const attenuated = new Float64Array(n);
  const noise = new Float64Array(n);
  const received = new Float64Array(n);

  const alpha = Math.max(0.05, Math.min(1.0, channelAttenuation));
  const sigma = Math.max(0, channelNoiseStdV);

  let sumChSigSq = 0;
  let evalCount = 0;

  for (let i = 0; i < n; i++) {
    const att = alpha * txSignal[i];
    const seed = useTimeSeed ? Math.round((t0 + i * dt) * 100_000) + i : i;
    const w = sigma > 0 ? sigma * deterministicGaussian(seed) : 0;
    attenuated[i] = att;
    noise[i] = w;
    received[i] = att + w;
    if (i >= evalStartIdx) {
      sumChSigSq += att * att;
      evalCount++;
    }
  }

  const rxSignalPower = evalCount > 0 ? sumChSigSq / evalCount : 0;
  const channelSnrDb =
    sigma > 1e-6 && rxSignalPower > 1e-12
      ? 10 * Math.log10(rxSignalPower / (sigma * sigma))
      : null;
  const channelAttenuationDb = 20 * Math.log10(alpha);

  return {
    attenuated,
    noise,
    received,
    channelAttenuationDb,
    channelSnrDb,
  };
}

export function runDiodeRcDetector(
  signal: Float64Array,
  dt: number,
  tau: number,
  initialVc = 0,
): Float64Array {
  const n = signal.length;
  const vC = new Float64Array(n);
  const decay = tau > 1e-12 ? Math.exp(-dt / tau) : 0;

  let vcPrev = Math.max(0, initialVc);
  for (let i = 0; i < n; i++) {
    const vin = signal[i];
    const discharged = vcPrev * decay;
    const nextVc = vin > discharged ? vin : discharged;
    vC[i] = nextVc;
    vcPrev = nextVc;
  }
  return vC;
}

function computePowerComparison(
  amEff: number,
  ac: number,
  rLoad: number,
  pilotActive: boolean,
  pilotAmp: number,
) {
  const safeAc = Math.max(1e-6, ac);
  const safeR = Math.max(1, rLoad);
  const mu = amEff / safeAc;
  const pilotW = pilotActive ? (pilotAmp * pilotAmp) / (2 * safeR) : 0;

  const pcDsbFc = (safeAc * safeAc) / (2 * safeR);
  const pSbEachDsbFc = (pcDsbFc * mu * mu) / 4;
  const pSbTotalDsbFc = 2 * pSbEachDsbFc;
  const ptDsbFc = pcDsbFc * (1 + (mu * mu) / 2);
  const effDsbFc = ptDsbFc > 0 ? (pSbTotalDsbFc / ptDsbFc) * 100 : 0;

  const dsbFc: PowerMetrics = {
    carrierPowerW: pcDsbFc,
    pilotPowerW: 0,
    lsbPowerW: pSbEachDsbFc,
    usbPowerW: pSbEachDsbFc,
    totalSidebandPowerW: pSbTotalDsbFc,
    totalPowerW: ptDsbFc,
    efficiencyPercent: effDsbFc,
  };

  const pSbEachDsbSc = (amEff * amEff * safeAc * safeAc) / (8 * safeR);
  const pSbTotalDsbSc = 2 * pSbEachDsbSc;
  const ptDsbSc = pSbTotalDsbSc + pilotW;
  const dsbSc: PowerMetrics = {
    carrierPowerW: 0,
    pilotPowerW: pilotW,
    lsbPowerW: pSbEachDsbSc,
    usbPowerW: pSbEachDsbSc,
    totalSidebandPowerW: pSbTotalDsbSc,
    totalPowerW: ptDsbSc,
    efficiencyPercent: ptDsbSc > 0 ? (pSbTotalDsbSc / ptDsbSc) * 100 : 0,
  };

  const pSbTotalSsbSc = (amEff * amEff * safeAc * safeAc) / (8 * safeR);
  const ptSsbSc = pSbTotalSsbSc + pilotW;
  const ssbSc: PowerMetrics = {
    carrierPowerW: 0,
    pilotPowerW: pilotW,
    lsbPowerW: pSbTotalSsbSc,
    usbPowerW: 0,
    totalSidebandPowerW: pSbTotalSsbSc,
    totalPowerW: ptSsbSc,
    efficiencyPercent: ptSsbSc > 0 ? (pSbTotalSsbSc / ptSsbSc) * 100 : 0,
  };

  return { dsbFc, dsbSc, ssbSc };
}

function getSsbFilterBand(
  fc: number,
  fm: number,
  messageBandwidthHz: number,
  sideband: 'usb' | 'lsb',
  sampleRateHz: number,
): [number, number] {
  const bwSpread = Math.max(fm * 2.4, messageBandwidthHz * 1.35);
  const innerMargin = Math.max(12, Math.min(fm * 0.35, 80));
  if (sideband === 'usb') {
    const fLow = Math.max(20, fc + innerMargin);
    const fHigh = Math.min(0.45 * sampleRateHz, fc + bwSpread);
    return [fLow, Math.max(fLow + 25, fHigh)];
  }
  const fHigh = Math.max(30, fc - innerMargin);
  const fLow = Math.max(15, fc - bwSpread);
  return [fLow, Math.max(fLow + 25, fHigh)];
}

export function runAmSimulation(
  params: SimulationParams,
  visibleStartS: number,
  visibleSpanS: number,
  handoffSignal?: SignalData | null,
): SimulationOutput {
  const {
    messageSource,
    modulationMode,
    ssbSideband,
    ssbGenerationMethod,
    ssbFilterOrder,
    pilotEnabled,
    pilotAmplitudeV,
    receiverArchitecture,
    receiverTuneHz,
    ifFrequencyHz,
    superhetLoFreqHz,
    superhetLoTracksTune,
    ifGain,
    ifAgcEnabled,
    demodulatorMode,
    carrierRecoveryMode,
    am: paramAm,
    fm: paramFm,
    ac,
    fc,
    resistance,
    capacitance,
    dcRemoval,
    loFrequencyHz,
    loPhaseDeg,
    costasLoopBandwidthHz,
    costasDisturbanceEnabled,
    lpfCutoffHz,
    normalizeCoherentGain,
    loadResistanceOhm,
    channelAttenuation,
    channelNoiseStdV,
  } = params;

  const useHandoff =
    messageSource === 'chapter1-handoff' &&
    Boolean(handoffSignal && handoffSignal.samples.length > 0);
  const activeSignal = useHandoff ? handoffSignal! : null;

  const effectiveAm = activeSignal ? Math.max(1e-4, activeSignal.params.amplitudeV) : paramAm;
  const effectiveFm = activeSignal ? Math.max(1, activeSignal.params.frequencyHz) : paramFm;
  const messageBandwidthHz = activeSignal ? activeSignal.params.highestFreqHz : paramFm;

  const safeAc = Math.max(1e-6, ac);
  const mu = effectiveAm / safeAc;
  const tau = Math.max(1e-9, resistance * capacitance);
  const hasTxPilot = pilotEnabled && modulationMode !== 'dsb-fc' && pilotAmplitudeV > 1e-4;

  const twoPiFm = 2 * Math.PI * effectiveFm;
  const twoPiFc = 2 * Math.PI * fc;

  // Prepare Hilbert signal source without modifying handoffSignal.samples
  let handoffHilbertSignal: SignalData | null = null;
  let builtinHilbertTable: Float64Array | null = null;
  if (activeSignal) {
    const maxLen = Math.min(activeSignal.samples.length, 65536);
    const slice = activeSignal.samples.subarray(0, maxLen);
    const hilb = hilbertTransformSignal(slice);
    handoffHilbertSignal = {
      ...activeSignal,
      samples: hilb,
      durationS: maxLen / activeSignal.sampleRateHz,
    };
  } else {
    builtinHilbertTable = buildPeriodicHilbertTable(effectiveAm);
  }

  const evalMessageAndHilbert = (t: number): [number, number] => {
    if (activeSignal && handoffHilbertSignal) {
      const mVal = sampleSignalAtTime(activeSignal, t);
      const mHatVal = sampleSignalAtTime(handoffHilbertSignal, t);
      return [mVal, mHatVal];
    }
    const mVal = effectiveAm * Math.cos(twoPiFm * t);
    const mHatVal = samplePeriodicTable(builtinHilbertTable!, t, effectiveFm);
    return [mVal, mHatVal];
  };

  const visibleEndS = visibleStartS + visibleSpanS;
  const messagePeriod = 1 / Math.max(1, effectiveFm);

  const isLoopRecovery =
    demodulatorMode === 'coherent' && carrierRecoveryMode !== 'manual';
  const lpfSettlingTime =
    demodulatorMode === 'coherent' ? 6 / Math.max(10, lpfCutoffHz) : 0;
  const rcSettlingTime = Math.min(4 * tau, 6 * messagePeriod);
  const preRollTime = Math.max(2.5 * messagePeriod, rcSettlingTime, lpfSettlingTime);

  const activeLoRf = superhetLoTracksTune
    ? receiverTuneHz + ifFrequencyHz
    : superhetLoFreqHz;
  const maxFreqNeeded = Math.max(
    fc + messageBandwidthHz,
    loFrequencyHz + messageBandwidthHz,
    receiverArchitecture === 'superheterodyne' ? activeLoRf + fc + messageBandwidthHz : 0,
    carrierRecoveryMode === 'squaring' ? 2 * (fc + messageBandwidthHz) : 0,
  );

  const simStart = Math.min(0, visibleStartS) - preRollTime;
  const simEnd = Math.max(visibleEndS, messagePeriod);
  const totalSimTime = simEnd - simStart;

  // Compute RF simulation sample rate directly from Nyquist theorem (fs_rf > 2 * f_rf_max) with safety oversampling
  const targetFsFromCarrier = 24 * maxFreqNeeded;
  const targetFsFromSpan = 1200 / Math.max(1e-6, visibleSpanS);
  const basebandSourceFs = activeSignal ? activeSignal.sampleRateHz : 0;
  const rawFs = Math.max(targetFsFromCarrier, targetFsFromSpan, basebandSourceFs, 1000);
  const maxSamples = 95_000;
  const fs = Math.min(rawFs, maxSamples / Math.max(1e-6, totalSimTime));
  const dt = 1 / fs;

  // Transmitter synthesis helper (supports DSB-FC, DSB-SC, SSB Phasing, SSB Filtering, + Pilot)
  const synthesizeTx = (tStartGrid: number, count: number) => {
    const msgArr = new Float64Array(count);
    const hilbArr = new Float64Array(count);
    const carCosArr = new Float64Array(count);
    const carSinArr = new Float64Array(count);
    const ssbIArr = new Float64Array(count);
    const ssbQArr = new Float64Array(count);
    const preFilterDsb = new Float64Array(count);
    const modRaw = new Float64Array(count);

    for (let i = 0; i < count; i++) {
      const t = tStartGrid + i * dt;
      const [mVal, mHatVal] = evalMessageAndHilbert(t);
      const cosC = Math.cos(twoPiFc * t);
      const sinC = Math.sin(twoPiFc * t);

      msgArr[i] = mVal;
      hilbArr[i] = mHatVal;
      carCosArr[i] = safeAc * cosC;
      carSinArr[i] = safeAc * sinC;

      const dsbSample = mVal * safeAc * cosC;
      preFilterDsb[i] = dsbSample;
      const iComp = 0.5 * safeAc * mVal * cosC;
      const qComp =
        ssbSideband === 'usb'
          ? -0.5 * safeAc * mHatVal * sinC
          : 0.5 * safeAc * mHatVal * sinC;
      ssbIArr[i] = iComp;
      ssbQArr[i] = qComp;

      if (modulationMode === 'dsb-fc') {
        modRaw[i] = (safeAc + mVal) * cosC;
      } else if (modulationMode === 'dsb-sc') {
        modRaw[i] = dsbSample;
      } else if (ssbGenerationMethod === 'phasing') {
        modRaw[i] = iComp + qComp;
      } else {
        modRaw[i] = dsbSample;
      }
    }

    let ssbFilterSections: BiquadSection[] = [];
    let txSignal: Float64Array = modRaw;

    if (modulationMode === 'ssb-sc' && ssbGenerationMethod === 'filtering') {
      const [fLow, fHigh] = getSsbFilterBand(
        fc,
        effectiveFm,
        messageBandwidthHz,
        ssbSideband,
        fs,
      );
      ssbFilterSections = designButterworthBandpassBiquads(
        fs,
        fLow,
        fHigh,
        Math.max(2, Math.round(ssbFilterOrder / 2)),
      );
      txSignal = runZeroPhaseBiquadCascade(modRaw, ssbFilterSections, Math.round(0.015 * fs));
    }

    if (hasTxPilot) {
      const withPilot = txSignal === modRaw ? new Float64Array(modRaw) : txSignal;
      for (let i = 0; i < count; i++) {
        const t = tStartGrid + i * dt;
        withPilot[i] += pilotAmplitudeV * Math.cos(twoPiFc * t);
      }
      txSignal = withPilot;
    }

    return {
      msgArr,
      hilbArr,
      carCosArr,
      carSinArr,
      ssbIArr,
      ssbQArr,
      preFilterDsb,
      txSignal,
      ssbFilterSections,
    };
  };

  const applyChannel = (txSignal: Float64Array, t0: number): Float64Array =>
    applyExistingChannelModel(
      txSignal,
      channelAttenuation,
      channelNoiseStdV,
      t0,
      dt,
      true,
    ).received;

  const actualIfCenterHz = Math.abs(activeLoRf - fc);

  const runReceiverPipeline = (
    chInput: Float64Array,
    t0: number,
    evalStartIdx: number,
    disturbanceTimeS: number | null,
  ) => {
    const n = chInput.length;
    const rfFiltered = new Float64Array(n);
    const superhetLo = new Float64Array(n);
    const superhetMixer = new Float64Array(n);
    const superhetIf = new Float64Array(n);

    let receiverIn = chInput;
    let targetCarrierForDemod = fc;
    let actualIncomingCarrierForDemod = fc;
    let rfAttenDb = 0;
    let effIfGain = 1.0;

    if (receiverArchitecture === 'superheterodyne') {
      // 1. RF Preselector Bandpass Filter centered at receiverTuneHz (zero-phase 8th-order BP)
      const rfHalfBw = Math.max(2.5 * messageBandwidthHz, 0.2 * receiverTuneHz, 250);
      const rfBpf = designButterworthBandpassBiquads(
        fs,
        Math.max(40, receiverTuneHz - rfHalfBw),
        Math.min(0.45 * fs, receiverTuneHz + rfHalfBw),
        2,
      );
      const rfOut = runZeroPhaseBiquadCascade(chInput, rfBpf, Math.round(0.015 * fs));
      rfFiltered.set(rfOut);

      // Measure RF filter attenuation over steady-state segment
      let chSq = 0;
      let rfSq = 0;
      const cnt = Math.max(1, n - evalStartIdx);
      for (let i = evalStartIdx; i < n; i++) {
        chSq += chInput[i] * chInput[i];
        rfSq += rfOut[i] * rfOut[i];
      }
      const chRms = Math.sqrt(chSq / cnt);
      const rfRms = Math.sqrt(rfSq / cnt);
      rfAttenDb =
        chRms > 1e-8 ? 20 * Math.log10(Math.max(1e-5, rfRms / chRms)) : 0;

      // 2. Superhet RF LO & 3. Frequency Mixer
      const twoPiLoRf = 2 * Math.PI * activeLoRf;
      for (let i = 0; i < n; i++) {
        const t = t0 + i * dt;
        const loVal = Math.cos(twoPiLoRf * t);
        superhetLo[i] = loVal;
        superhetMixer[i] = rfOut[i] * 2 * loVal;
      }

      // 4. Intermediate Frequency (IF) Filter (zero-phase 8th-order BP) + 5. IF Gain/AGC
      const ifHalfBw = Math.max(1.8 * messageBandwidthHz, 0.25 * ifFrequencyHz, 120);
      const ifBpf = designButterworthBandpassBiquads(
        fs,
        Math.max(30, ifFrequencyHz - ifHalfBw),
        Math.min(0.45 * fs, ifFrequencyHz + ifHalfBw),
        2,
      );
      const ifRaw = runZeroPhaseBiquadCascade(superhetMixer, ifBpf, Math.round(0.015 * fs));

      const alpha = Math.max(0.05, Math.min(1.0, channelAttenuation));
      effIfGain = ifAgcEnabled ? Math.min(10, Math.max(0.5, 1 / alpha)) : ifGain;
      for (let i = 0; i < n; i++) {
        superhetIf[i] = ifRaw[i] * effIfGain;
      }

      receiverIn = superhetIf;
      targetCarrierForDemod = ifFrequencyHz;
      actualIncomingCarrierForDemod = Math.max(10, actualIfCenterHz);
    }

    // Demodulation at Baseband (Direct) or IF (Superheterodyne)
    if (demodulatorMode === 'envelope') {
      const vC = runDiodeRcDetector(receiverIn, dt, tau, 0);
      const zeros = new Float64Array(n);
      const manualErr = new Float64Array(n);
      return {
        rfFiltered,
        superhetLo,
        superhetMixer,
        superhetIf,
        receiverIn,
        rfAttenDb,
        effIfGain,
        loSignal: zeros,
        intermediate: vC,
        basebandRaw: vC,
        phaseDiffDeg: manualErr,
        squaredSignal: zeros,
        doubledRef: zeros,
        costasI: zeros,
        costasQ: zeros,
        costasPhaseError: zeros,
        costasLoopFilterOut: zeros,
        costasFreqCorrectionHz: zeros,
        lockStatus: 'manual-synced' as const,
        lockLabel: 'Non-Coherent Envelope Detector',
        phaseAmbiguity180Deg: false,
        steadyStatePhaseErrorDeg: 0,
        steadyStateFreqErrorHz: 0,
      };
    }

    // Coherent Demodulation with selectable Carrier Recovery (operates at fc in Direct, or f_IF in Superhet)
    const demodLoCenterFreq = loFrequencyHz;

    const recOut = runCarrierRecovery({
      rfInput: receiverIn,
      t0,
      dt,
      sampleRateHz: fs,
      targetCarrierHz: targetCarrierForDemod,
      actualIncomingCarrierHz: actualIncomingCarrierForDemod,
      modulationMode,
      effectiveAc: safeAc,
      effectiveChannelGain:
        receiverArchitecture === 'superheterodyne'
          ? Math.max(0.05, channelAttenuation) * effIfGain
          : Math.max(0.05, channelAttenuation),
      fmHz: effectiveFm,
      lpfCutoffHz,
      normalizeCoherentGain,
      recoveryMode: carrierRecoveryMode,
      manualLoFreqHz: demodLoCenterFreq,
      manualLoPhaseDeg: loPhaseDeg,
      costasLoopBandwidthHz,
      costasDisturbanceEnabled,
      disturbanceTimeS,
      evalStartIdx,
    });

    return {
      rfFiltered,
      superhetLo,
      superhetMixer,
      superhetIf,
      receiverIn,
      rfAttenDb,
      effIfGain,
      loSignal: recOut.loSignal,
      intermediate: recOut.mixerOut,
      basebandRaw: recOut.basebandRaw,
      phaseDiffDeg: recOut.phaseDiffDeg,
      squaredSignal: recOut.squaredSignal,
      doubledRef: recOut.doubledRef,
      costasI: recOut.costasI,
      costasQ: recOut.costasQ,
      costasPhaseError: recOut.costasPhaseError,
      costasLoopFilterOut: recOut.costasLoopFilterOut,
      costasFreqCorrectionHz: recOut.costasFreqCorrectionHz,
      lockStatus: recOut.lockStatus,
      lockLabel: recOut.lockLabel,
      phaseAmbiguity180Deg: recOut.phaseAmbiguity180Deg,
      steadyStatePhaseErrorDeg: recOut.steadyStatePhaseErrorDeg,
      steadyStateFreqErrorHz: recOut.steadyStateFreqErrorHz,
    };
  };

  // 1. Steady-state reference evaluation
  const loFrequencyErrorHz =
    receiverArchitecture === 'superheterodyne'
      ? loFrequencyHz - actualIfCenterHz
      : loFrequencyHz - fc;
  const hasFreqMismatch =
    demodulatorMode === 'coherent' && Math.abs(loFrequencyErrorHz) >= 0.05;

  const refPreStart = -preRollTime;
  const refEvalDuration =
    useHandoff || hasFreqMismatch || isLoopRecovery
      ? Math.max(messagePeriod, visibleSpanS)
      : messagePeriod;
  const refTotalSamples = Math.max(64, Math.round((preRollTime + refEvalDuration) / dt));
  const cycleStartIdx = Math.max(0, Math.round(preRollTime / dt));

  const refTxData = synthesizeTx(refPreStart, refTotalSamples);
  const refCh = applyChannel(refTxData.txSignal, refPreStart);
  const refRx = runReceiverPipeline(
    refCh,
    refPreStart,
    cycleStartIdx,
    costasDisturbanceEnabled ? refEvalDuration * 0.28 : null,
  );

  const cycleCount = Math.max(1, refTotalSamples - cycleStartIdx);
  let sumBase = 0;
  let detMax = -Infinity;
  let detMin = Infinity;
  let sumChSigSq = 0;
  let ifPeak = 0;

  for (let i = cycleStartIdx; i < refTotalSamples; i++) {
    const val = refRx.basebandRaw[i];
    sumBase += val;
    if (val > detMax) detMax = val;
    if (val < detMin) detMin = val;
    const attenuatedTx = channelAttenuation * refTxData.txSignal[i];
    sumChSigSq += attenuatedTx * attenuatedTx;
    if (Math.abs(refRx.superhetIf[i]) > ifPeak) {
      ifPeak = Math.abs(refRx.superhetIf[i]);
    }
  }
  const detectorDcOffsetV = sumBase / cycleCount;
  const rxSignalPower = sumChSigSq / cycleCount;
  const channelSnrDb =
    channelNoiseStdV > 1e-6 && rxSignalPower > 1e-12
      ? 10 * Math.log10(rxSignalPower / (channelNoiseStdV * channelNoiseStdV))
      : null;
  const channelAttenuationDb = 20 * Math.log10(Math.max(0.05, channelAttenuation));

  const shouldRemoveDc =
    dcRemoval && (demodulatorMode === 'envelope' || modulationMode === 'dsb-fc');

  let sumCos = 0;
  let sumSin = 0;
  let sumSqErr = 0;
  let sumM = 0;
  let sumR = 0;
  let sumMSq = 0;

  for (let i = cycleStartIdx; i < refTotalSamples; i++) {
    const t = refPreStart + i * dt;
    const vRec = shouldRemoveDc
      ? refRx.basebandRaw[i] - detectorDcOffsetV
      : refRx.basebandRaw[i];
    const mRef = refTxData.msgArr[i];
    const err = vRec - mRef;
    sumSqErr += err * err;
    sumCos += vRec * Math.cos(twoPiFm * t);
    sumSin += vRec * Math.sin(twoPiFm * t);
    sumM += mRef;
    sumR += vRec;
    sumMSq += mRef * mRef;
  }

  const a1 = (2 / cycleCount) * sumCos;
  const b1 = (2 / cycleCount) * sumSin;
  const recoveredAmplitudeV = Math.hypot(a1, b1);
  const phaseLagRad = recoveredAmplitudeV > 1e-5 ? Math.atan2(b1, a1) : 0;
  const recoveredFundamentalPhaseDeg = (phaseLagRad * 180) / Math.PI;

  const recoveryMseV2 = sumSqErr / cycleCount;
  const recoveryRmsErrorV = Math.sqrt(recoveryMseV2);
  const mRmsActual = Math.sqrt(sumMSq / cycleCount);
  const recoveryNrmsePercent =
    mRmsActual > 1e-5
      ? (recoveryRmsErrorV / mRmsActual) * 100
      : (recoveryRmsErrorV / safeAc) * 100;

  const meanM = sumM / cycleCount;
  const meanR = sumR / cycleCount;
  let covMR = 0;
  let varM = 0;
  let varR = 0;
  for (let i = cycleStartIdx; i < refTotalSamples; i++) {
    const vRec = shouldRemoveDc
      ? refRx.basebandRaw[i] - detectorDcOffsetV
      : refRx.basebandRaw[i];
    const dm = refTxData.msgArr[i] - meanM;
    const dr = vRec - meanR;
    covMR += dm * dr;
    varM += dm * dm;
    varR += dr * dr;
  }
  const denomCorr = Math.sqrt(varM * varR);
  const normalizedCorrelation = denomCorr > 1e-10 ? covMR / denomCorr : 0;

  const carrierForRipple =
    receiverArchitecture === 'superheterodyne' ? Math.max(10, actualIfCenterHz) : fc;
  const samplesPerCarrier = Math.max(2, Math.round(fs / Math.max(1, carrierForRipple)));
  let rippleSum = 0;
  let rippleCount = 0;
  for (
    let i = cycleStartIdx;
    i + samplesPerCarrier < refTotalSamples;
    i += samplesPerCarrier
  ) {
    const vStart = refRx.basebandRaw[i];
    const vEnd = refRx.basebandRaw[i + samplesPerCarrier];
    let localMax = -Infinity;
    let localMin = Infinity;
    for (let k = 0; k <= samplesPerCarrier; k++) {
      const trend = vStart + ((vEnd - vStart) * k) / samplesPerCarrier;
      const dev = refRx.basebandRaw[i + k] - trend;
      if (dev > localMax) localMax = dev;
      if (dev < localMin) localMin = dev;
    }
    rippleSum += localMax - localMin;
    rippleCount++;
  }
  const rippleEstimateVpp = rippleCount > 0 ? rippleSum / rippleCount : 0;

  // 2. Visible window time-domain simulation
  const visPreStart = visibleStartS - preRollTime;
  const visPreSamples = Math.max(32, Math.round(preRollTime / dt));
  const visSamples = Math.max(200, Math.round(visibleSpanS / dt));
  const totalVisSim = visPreSamples + visSamples;

  const visTxData = synthesizeTx(visPreStart, totalVisSim);
  const fullChForVis = applyChannel(visTxData.txSignal, visPreStart);
  const visRx = runReceiverPipeline(
    fullChForVis,
    visPreStart,
    visPreSamples,
    costasDisturbanceEnabled ? visibleStartS + visibleSpanS * 0.28 : null,
  );

  const time = new Float64Array(visSamples);
  const message = new Float64Array(visSamples);
  const messageHilbert = new Float64Array(visSamples);
  const carrier = new Float64Array(visSamples);
  const carrierSin = new Float64Array(visSamples);
  const ssbInPhaseComp = new Float64Array(visSamples);
  const ssbQuadComp = new Float64Array(visSamples);
  const ssbPreFilterDsbSc = new Float64Array(visSamples);
  const modulatedSignal = new Float64Array(visSamples);
  const channelSignal = new Float64Array(visSamples);
  const signedEnvelope = new Float64Array(visSamples);
  const upperEnvelope = new Float64Array(visSamples);
  const lowerEnvelope = new Float64Array(visSamples);
  const receiverInputSignal = new Float64Array(visSamples);
  const receiverLoSignal = new Float64Array(visSamples);
  const instantaneousPhaseDiffDeg = new Float64Array(visSamples);
  const demodulatorIntermediate = new Float64Array(visSamples);
  const recovered = new Float64Array(visSamples);
  const recoveryErrorSignal = new Float64Array(visSamples);
  const squaringSquaredSignal = new Float64Array(visSamples);
  const squaringDoubledRef = new Float64Array(visSamples);
  const costasI = new Float64Array(visSamples);
  const costasQ = new Float64Array(visSamples);
  const costasPhaseError = new Float64Array(visSamples);
  const costasLoopFilterOut = new Float64Array(visSamples);
  const costasFreqCorrectionHz = new Float64Array(visSamples);
  const superhetRfFiltered = new Float64Array(visSamples);
  const superhetLoSignal = new Float64Array(visSamples);
  const superhetMixerOut = new Float64Array(visSamples);
  const superhetIfSignal = new Float64Array(visSamples);

  for (let i = 0; i < visSamples; i++) {
    const srcIdx = visPreSamples + i;
    const t = visibleStartS + i * dt;
    const mVal = visTxData.msgArr[srcIdx];
    const mHatVal = visTxData.hilbArr[srcIdx];

    let sEnv: number;
    if (modulationMode === 'dsb-fc') {
      sEnv = safeAc + mVal;
    } else if (modulationMode === 'dsb-sc') {
      sEnv = mVal * safeAc;
    } else {
      sEnv = 0.5 * safeAc * Math.hypot(mVal, mHatVal);
    }
    const absEnv = Math.abs(sEnv);

    const recVal = shouldRemoveDc
      ? visRx.basebandRaw[srcIdx] - detectorDcOffsetV
      : visRx.basebandRaw[srcIdx];

    time[i] = t;
    message[i] = mVal;
    messageHilbert[i] = mHatVal;
    carrier[i] = visTxData.carCosArr[srcIdx];
    carrierSin[i] = visTxData.carSinArr[srcIdx];
    ssbInPhaseComp[i] = visTxData.ssbIArr[srcIdx];
    ssbQuadComp[i] = visTxData.ssbQArr[srcIdx];
    ssbPreFilterDsbSc[i] = visTxData.preFilterDsb[srcIdx];
    modulatedSignal[i] = visTxData.txSignal[srcIdx];
    channelSignal[i] = fullChForVis[srcIdx];
    signedEnvelope[i] = sEnv;
    upperEnvelope[i] = absEnv;
    lowerEnvelope[i] = -absEnv;
    receiverInputSignal[i] = visRx.receiverIn[srcIdx];
    receiverLoSignal[i] = visRx.loSignal[srcIdx];
    instantaneousPhaseDiffDeg[i] = visRx.phaseDiffDeg[srcIdx];
    demodulatorIntermediate[i] = visRx.intermediate[srcIdx];
    recovered[i] = recVal;
    recoveryErrorSignal[i] = recVal - mVal;
    squaringSquaredSignal[i] = visRx.squaredSignal[srcIdx];
    squaringDoubledRef[i] = visRx.doubledRef[srcIdx];
    costasI[i] = visRx.costasI[srcIdx];
    costasQ[i] = visRx.costasQ[srcIdx];
    costasPhaseError[i] = visRx.costasPhaseError[srcIdx];
    costasLoopFilterOut[i] = visRx.costasLoopFilterOut[srcIdx];
    costasFreqCorrectionHz[i] = visRx.costasFreqCorrectionHz[srcIdx];
    superhetRfFiltered[i] = visRx.rfFiltered[srcIdx];
    superhetLoSignal[i] = visRx.superhetLo[srcIdx];
    superhetMixerOut[i] = visRx.superhetMixer[srcIdx];
    superhetIfSignal[i] = visRx.superhetIf[srcIdx];
  }

  // 3. FFT Spectrum Analysis (RF TX, SSB Filter Response, Superhet Mixer & IF Spectra)
  const nFft = 8192;
  const fftMaxFreq = Math.max(fc + messageBandwidthHz, activeLoRf + fc, 2000);
  const fftFs = Math.max(4 * fftMaxFreq, basebandSourceFs, 4000);
  const fftDt = 1 / fftFs;

  const synthesizeForFft = (count: number) => {
    const raw = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const t = i * fftDt;
      const [mVal, mHatVal] = evalMessageAndHilbert(t);
      const cosC = Math.cos(twoPiFc * t);
      const sinC = Math.sin(twoPiFc * t);
      if (modulationMode === 'dsb-fc') {
        raw[i] = (safeAc + mVal) * cosC;
      } else if (modulationMode === 'dsb-sc' || ssbGenerationMethod === 'filtering') {
        raw[i] = mVal * safeAc * cosC;
      } else {
        raw[i] =
          ssbSideband === 'usb'
            ? 0.5 * safeAc * (mVal * cosC - mHatVal * sinC)
            : 0.5 * safeAc * (mVal * cosC + mHatVal * sinC);
      }
    }
    let outSig: Float64Array = raw;
    let ssbSectionsFft: BiquadSection[] = [];
    if (modulationMode === 'ssb-sc' && ssbGenerationMethod === 'filtering') {
      const [fLow, fHigh] = getSsbFilterBand(
        fc,
        effectiveFm,
        messageBandwidthHz,
        ssbSideband,
        fftFs,
      );
      ssbSectionsFft = designButterworthBandpassBiquads(
        fftFs,
        fLow,
        fHigh,
        Math.max(2, Math.round(ssbFilterOrder / 2)),
      );
      outSig = runZeroPhaseBiquadCascade(raw, ssbSectionsFft, Math.round(0.02 * fftFs));
    }
    if (hasTxPilot) {
      const pOut = outSig === raw ? new Float64Array(raw) : outSig;
      for (let i = 0; i < count; i++) {
        pOut[i] += pilotAmplitudeV * Math.cos(twoPiFc * i * fftDt);
      }
      outSig = pOut;
    }
    return { outSig, ssbSectionsFft };
  };

  const fftTx = synthesizeForFft(nFft);
  const fftRes = computeFftAmplitudeSpectrum(fftTx.outSig, fftFs);

  // Evaluate SSB Filter |H(f)| and sideband suppression ratio in dB
  let ssbFilterMagResponse: Float64Array = new Float64Array(fftRes.frequenciesHz.length);
  if (modulationMode === 'ssb-sc' && ssbGenerationMethod === 'filtering') {
    const singlePass = evaluateBiquadCascadeResponse(
      fftTx.ssbSectionsFft,
      fftRes.frequenciesHz,
      fftFs,
    );
    for (let i = 0; i < singlePass.length; i++) {
      ssbFilterMagResponse[i] = singlePass[i] * singlePass[i];
    }
  }

  const sampleFftPeakNear = (
    freqs: Float64Array,
    mags: Float64Array,
    targetHz: number,
  ) => {
    const df = freqs.length > 1 ? freqs[1] - freqs[0] : 1;
    const center = Math.round(targetHz / Math.max(1e-6, df));
    let best = 0;
    for (
      let b = Math.max(0, center - 3);
      b <= Math.min(mags.length - 1, center + 3);
      b++
    ) {
      if (mags[b] > best) best = mags[b];
    }
    return best;
  };

  let ssbSidebandSuppressionDb = 60;
  if (modulationMode === 'ssb-sc') {
    const retainedHz = ssbSideband === 'usb' ? fc + effectiveFm : fc - effectiveFm;
    const rejectedHz = ssbSideband === 'usb' ? fc - effectiveFm : fc + effectiveFm;
    const retPeak = sampleFftPeakNear(fftRes.frequenciesHz, fftRes.magnitudesV, retainedHz);
    const rejPeak = Math.max(
      1e-6,
      sampleFftPeakNear(fftRes.frequenciesHz, fftRes.magnitudesV, rejectedHz),
    );
    ssbSidebandSuppressionDb = 20 * Math.log10(Math.max(1e-6, retPeak) / rejPeak);
  }

  // Superhet Mixer & IF Spectra
  let mixerFftFrequenciesHz: Float64Array = new Float64Array(0);
  let mixerFftMagnitudesV: Float64Array = new Float64Array(0);
  let ifFftFrequenciesHz: Float64Array = new Float64Array(0);
  let ifFftMagnitudesV: Float64Array = new Float64Array(0);

  if (receiverArchitecture === 'superheterodyne') {
    const rfHalfBw = Math.max(2.5 * messageBandwidthHz, 0.2 * receiverTuneHz, 250);
    const rfBpfFft = designButterworthBandpassBiquads(
      fftFs,
      Math.max(40, receiverTuneHz - rfHalfBw),
      Math.min(0.45 * fftFs, receiverTuneHz + rfHalfBw),
      2,
    );
    const chForFft = new Float64Array(nFft);
    const alpha = Math.max(0.05, Math.min(1.0, channelAttenuation));
    for (let i = 0; i < nFft; i++) {
      chForFft[i] =
        alpha * fftTx.outSig[i] +
        (channelNoiseStdV > 0 ? channelNoiseStdV * deterministicGaussian(i) : 0);
    }
    const rfFilteredFft = runZeroPhaseBiquadCascade(chForFft, rfBpfFft, Math.round(0.015 * fftFs));
    const mixForFft = new Float64Array(nFft);
    const twoPiLoRf = 2 * Math.PI * activeLoRf;
    for (let i = 0; i < nFft; i++) {
      mixForFft[i] = rfFilteredFft[i] * 2 * Math.cos(twoPiLoRf * i * fftDt);
    }
    const ifHalfBw = Math.max(1.8 * messageBandwidthHz, 0.25 * ifFrequencyHz, 120);
    const ifBpfFft = designButterworthBandpassBiquads(
      fftFs,
      Math.max(30, ifFrequencyHz - ifHalfBw),
      Math.min(0.45 * fftFs, ifFrequencyHz + ifHalfBw),
      2,
    );
    const ifFilteredFft = runZeroPhaseBiquadCascade(mixForFft, ifBpfFft, Math.round(0.015 * fftFs));
    const effGain = ifAgcEnabled ? Math.min(10, Math.max(0.5, 1 / alpha)) : ifGain;
    for (let i = 0; i < nFft; i++) ifFilteredFft[i] *= effGain;

    const mixSpec = computeFftAmplitudeSpectrum(mixForFft, fftFs);
    const ifSpec = computeFftAmplitudeSpectrum(ifFilteredFft, fftFs);
    mixerFftFrequenciesHz = mixSpec.frequenciesHz;
    mixerFftMagnitudesV = mixSpec.magnitudesV;
    ifFftFrequenciesHz = ifSpec.frequenciesHz;
    ifFftMagnitudesV = ifSpec.magnitudesV;
  }

  // 4. Regime Diagnostics & Power/Bandwidth Analysis
  const { regime, label: regimeLabel } = classifyModulationRegime(mu);
  const effectiveEnvCarrierHz =
    receiverArchitecture === 'superheterodyne' ? Math.max(10, actualIfCenterHz) : fc;
  const minRecommendedTauS = 1 / Math.max(1, effectiveEnvCarrierHz);
  const maxRecommendedTauS = 1 / Math.max(1, effectiveFm);
  const diagonalClippingLimitTauS =
    mu > 0.001 && mu < 1 ? Math.sqrt(1 - mu * mu) / (twoPiFm * mu) : null;
  const carrierToMessageRatio = fc / Math.max(1, messageBandwidthHz);

  let detectorRegime: DetectorRegime = 'optimal';
  let detectorRegimeLabel = 'Optimal Envelope Tracking';
  let detectorDiagnosis =
    '1/fc ≪ RC ≪ 1/fm is satisfied: capacitor holds carrier peaks and tracks message troughs.';

  if (receiverArchitecture === 'superheterodyne' && refRx.rfAttenDb < -8) {
    detectorRegime = 'superhet_mistuned';
    detectorRegimeLabel = `Superhet RF/IF Mistuned (${refRx.rfAttenDb.toFixed(1)} dB RF Loss)`;
    detectorDiagnosis =
      'The RF preselector or Superheterodyne LO is tuned away from the incoming station carrier fc. Align f_tune = fc and f_LO = f_tune + f_IF.';
  } else if (demodulatorMode === 'envelope') {
    if (modulationMode === 'dsb-sc') {
      detectorRegime = 'incompatible_suppressed_carrier';
      detectorRegimeLabel = 'Envelope Detection Fails on DSB-SC';
      detectorDiagnosis =
        'DSB-SC envelope |m(t)·Ac| crosses zero and reverses carrier phase. The diode detector rectifies negative lobes; switch to Coherent Detection.';
    } else if (modulationMode === 'ssb-sc') {
      detectorRegime = 'incompatible_suppressed_carrier';
      detectorRegimeLabel = 'Envelope Detection Fails on SSB-SC';
      detectorDiagnosis =
        'SSB-SC has a suppressed carrier and distorted/constant envelope, so an envelope detector cannot recover m(t). Coherent Detection is required.';
    } else if (carrierToMessageRatio < 4) {
      detectorRegime = 'carrier_too_low';
      detectorRegimeLabel = 'Insufficient Carrier Separation';
      detectorDiagnosis =
        'Carrier frequency fc is too close to message highest frequency W. Increase fc for clean envelope separation.';
    } else if (mu > 1.015) {
      detectorRegime = 'overmodulation_distortion';
      detectorRegimeLabel = 'Over-modulation Envelope Distortion';
      detectorDiagnosis =
        'Because μ > 1, E(t) crosses zero and reverses carrier phase. The diode detector folds negative troughs upward.';
    } else if (tau < 3.5 * minRecommendedTauS) {
      detectorRegime = 'ripple';
      detectorRegimeLabel = 'Excessive Carrier Ripple (RC Too Small)';
      detectorDiagnosis =
        'RC is near 1/fc. The capacitor discharges rapidly between carrier peaks, introducing sawtooth ripple.';
    } else if (
      (diagonalClippingLimitTauS !== null && tau > diagonalClippingLimitTauS * 1.15) ||
      tau > 0.45 * maxRecommendedTauS
    ) {
      detectorRegime = 'diagonal_clipping';
      detectorRegimeLabel = 'Diagonal Clipping (RC Too Large)';
      detectorDiagnosis =
        'RC exceeds the downward envelope slope limit; the capacitor cannot discharge fast enough during message troughs.';
    }
  } else {
    // Coherent Receiver Diagnostics across Manual / Pilot / Squaring / Costas
    if (lpfCutoffHz < effectiveFm * 1.1) {
      detectorRegime = 'coherent_lpf_misconfigured';
      detectorRegimeLabel = 'LPF Cutoff Attenuates Message';
      detectorDiagnosis = `LPF cutoff (${lpfCutoffHz} Hz) is too close to or below message frequency (${effectiveFm} Hz).`;
    } else if (carrierRecoveryMode === 'manual') {
      const absFreqErr = Math.abs(loFrequencyErrorHz);
      const normPhaseErr = Math.abs((((loPhaseDeg + 180) % 360) + 360) % 360 - 180);
      if (absFreqErr >= 0.5) {
        detectorRegime = 'coherent_freq_error';
        detectorRegimeLabel = `LO Frequency Mismatch (Δf = ${loFrequencyErrorHz >= 0 ? '+' : ''}${loFrequencyErrorHz.toFixed(1)} Hz)`;
        detectorDiagnosis =
          modulationMode === 'ssb-sc'
            ? 'SSB frequency offset shifts the recovered frequency by Δf.'
            : 'DSB frequency mismatch multiplies m(t) by cos(2π·Δf·t), producing slow beating and phase flips.';
      } else if (normPhaseErr > 5) {
        detectorRegime = 'coherent_phase_error';
        detectorRegimeLabel = `LO Phase Mismatch (φ = ${loPhaseDeg.toFixed(0)}°)`;
        detectorDiagnosis =
          modulationMode === 'ssb-sc'
            ? `In SSB-SC, phase error φ = ${loPhaseDeg.toFixed(0)}° preserves single-tone amplitude while shifting output phase by ${loPhaseDeg.toFixed(0)}°.`
            : `In DSB, phase error φ = ${loPhaseDeg.toFixed(0)}° scales recovered amplitude by cos(φ) = ${Math.cos((normPhaseErr * Math.PI) / 180).toFixed(3)}.`;
      } else {
        detectorRegime = 'coherent_synced';
        detectorRegimeLabel = 'Manual LO Synchronized (Δf = 0, φ = 0°)';
        detectorDiagnosis =
          'Local oscillator frequency and phase match incoming carrier. Product detector + 4th-order Butterworth LPF cleanly recovers m(t).';
      }
    } else {
      if (refRx.lockStatus === 'pilot-missing') {
        detectorRegime = 'recovery_pilot_missing';
        detectorRegimeLabel = refRx.lockLabel;
        detectorDiagnosis =
          'Pilot recovery requires a transmitted pilot tone at fc. Enable Pilot Tone in the Transmitter section to lock the receiver PLL.';
      } else if (refRx.lockStatus === 'ambiguous-180') {
        detectorRegime = 'recovery_ambiguous_180';
        detectorRegimeLabel = refRx.lockLabel;
        detectorDiagnosis =
          'Both 0° and 180° are stable phase equilibria for squaring/Costas DSB-SC recovery, causing inverted recovered message polarity (−m(t)).';
      } else if (refRx.lockStatus === 'acquiring') {
        detectorRegime = 'recovery_acquiring';
        detectorRegimeLabel = refRx.lockLabel;
        detectorDiagnosis =
          'The closed-loop carrier recovery loop is pulling toward frequency/phase lock. Increase Loop Bandwidth or reduce initial offset.';
      } else if (refRx.lockStatus === 'unlocked') {
        detectorRegime = 'recovery_unlocked';
        detectorRegimeLabel = refRx.lockLabel;
        detectorDiagnosis =
          modulationMode === 'ssb-sc'
            ? 'Squaring and Costas loops rely on symmetric sidebands and cannot lock onto asymmetric SSB-SC. Use a stable Manual IF LO or Pilot Tone.'
            : 'Initial frequency offset exceeds pull-in range or loop bandwidth is too narrow to achieve lock.';
      } else {
        detectorRegime = 'recovery_locked';
        detectorRegimeLabel = refRx.lockLabel;
        detectorDiagnosis =
          'Carrier recovery loop acquired coherent frequency and phase lock from the received signal.';
      }
    }
  }

  const lsbFreqHz = fc - effectiveFm;
  const usbFreqHz = fc + effectiveFm;
  const sidebandAmplitudeV =
    modulationMode === 'dsb-fc' ? (mu * safeAc) / 2 : (effectiveAm * safeAc) / 2;
  const carrierComponentAmplitudeV = modulationMode === 'dsb-fc' ? safeAc : 0;
  const bandwidthHz =
    modulationMode === 'ssb-sc' ? messageBandwidthHz : 2 * messageBandwidthHz;

  const spectrumComponents: SpectralComponent[] = [];
  if (modulationMode === 'dsb-fc') {
    spectrumComponents.push(
      { label: 'LSB (fc − fm)', frequencyHz: lsbFreqHz, amplitudeV: sidebandAmplitudeV, kind: 'lsb' },
      { label: 'Carrier (fc)', frequencyHz: fc, amplitudeV: safeAc, kind: 'carrier' },
      { label: 'USB (fc + fm)', frequencyHz: usbFreqHz, amplitudeV: sidebandAmplitudeV, kind: 'usb' },
    );
  } else if (modulationMode === 'dsb-sc') {
    spectrumComponents.push(
      { label: 'LSB (fc − fm)', frequencyHz: lsbFreqHz, amplitudeV: sidebandAmplitudeV, kind: 'lsb' },
      ...(hasTxPilot
        ? [{ label: 'Pilot (fc)', frequencyHz: fc, amplitudeV: pilotAmplitudeV, kind: 'pilot' as const }]
        : []),
      { label: 'USB (fc + fm)', frequencyHz: usbFreqHz, amplitudeV: sidebandAmplitudeV, kind: 'usb' },
    );
  } else if (ssbSideband === 'usb') {
    if (hasTxPilot) {
      spectrumComponents.push({
        label: 'Pilot (fc)',
        frequencyHz: fc,
        amplitudeV: pilotAmplitudeV,
        kind: 'pilot',
      });
    }
    spectrumComponents.push({
      label: 'USB (fc + fm)',
      frequencyHz: usbFreqHz,
      amplitudeV: sidebandAmplitudeV,
      kind: 'usb',
    });
  } else {
    spectrumComponents.push({
      label: 'LSB (fc − fm)',
      frequencyHz: lsbFreqHz,
      amplitudeV: sidebandAmplitudeV,
      kind: 'lsb',
    });
    if (hasTxPilot) {
      spectrumComponents.push({
        label: 'Pilot (fc)',
        frequencyHz: fc,
        amplitudeV: pilotAmplitudeV,
        kind: 'pilot',
      });
    }
  }

  const comparisonPower = computePowerComparison(
    effectiveAm,
    safeAc,
    loadResistanceOhm,
    hasTxPilot,
    pilotAmplitudeV,
  );
  const activePower: PowerMetrics =
    modulationMode === 'dsb-fc'
      ? comparisonPower.dsbFc
      : modulationMode === 'dsb-sc'
        ? comparisonPower.dsbSc
        : {
            carrierPowerW: 0,
            pilotPowerW: comparisonPower.ssbSc.pilotPowerW,
            lsbPowerW: ssbSideband === 'lsb' ? comparisonPower.ssbSc.totalSidebandPowerW : 0,
            usbPowerW: ssbSideband === 'usb' ? comparisonPower.ssbSc.totalSidebandPowerW : 0,
            totalSidebandPowerW: comparisonPower.ssbSc.totalSidebandPowerW,
            totalPowerW: comparisonPower.ssbSc.totalPowerW,
            efficiencyPercent: comparisonPower.ssbSc.efficiencyPercent,
          };

  const measurements: SimulationMeasurements = {
    modulationMode,
    ssbSideband,
    ssbGenerationMethod,
    ssbSidebandSuppressionDb,
    demodulatorMode,
    carrierRecoveryMode,
    recoveryLockStatus: refRx.lockStatus,
    recoveryLockLabel: refRx.lockLabel,
    phaseAmbiguity180Deg: refRx.phaseAmbiguity180Deg,
    steadyStatePhaseErrorDeg: refRx.steadyStatePhaseErrorDeg,
    steadyStateFreqErrorHz: refRx.steadyStateFreqErrorHz,
    pilotEnabled: hasTxPilot,
    pilotAmplitudeV: hasTxPilot ? pilotAmplitudeV : 0,
    pilotPowerW: activePower.pilotPowerW,
    mu,
    modulationPercent: mu * 100,
    regime,
    regimeLabel,
    envelopeMaxTheoryV:
      modulationMode === 'dsb-fc'
        ? safeAc * (1 + mu)
        : modulationMode === 'dsb-sc'
          ? effectiveAm * safeAc
          : 0.5 * effectiveAm * safeAc,
    envelopeMinTheoryV:
      modulationMode === 'dsb-fc'
        ? safeAc * (1 - mu)
        : modulationMode === 'dsb-sc'
          ? -effectiveAm * safeAc
          : 0.5 * effectiveAm * safeAc,
    envelopeMinPhysicalV:
      modulationMode === 'dsb-fc'
        ? mu >= 1
          ? 0
          : safeAc * (1 - mu)
        : modulationMode === 'dsb-sc'
          ? 0
          : 0.5 * effectiveAm * safeAc,
    lsbFreqHz,
    usbFreqHz,
    bandwidthHz,
    sidebandAmplitudeV,
    carrierComponentAmplitudeV,
    carrierToMessageRatio,
    spectrumComponents,
    activePower,
    comparisonPower,
    tauSeconds: tau,
    minRecommendedTauS,
    maxRecommendedTauS,
    diagonalClippingLimitTauS,
    detectorRegime,
    detectorRegimeLabel,
    detectorDiagnosis,
    detectorMaxV: detMax,
    detectorMinV: detMin,
    detectorDcOffsetV,
    recoveredAmplitudeV,
    recoveredFundamentalPhaseDeg,
    recoveryMseV2,
    recoveryNrmsePercent,
    recoveryRmsErrorV,
    normalizedCorrelation,
    rippleEstimateVpp,
    loFrequencyErrorHz,
    loPhaseErrorDeg: loPhaseDeg,
    channelAttenuationDb,
    channelSnrDb,
    messageBandwidthHz,
    usingHandoffSignal: useHandoff,
    basebandSampleRateHz: activeSignal ? activeSignal.sampleRateHz : fs,
    basebandNyquistHz: (activeSignal ? activeSignal.sampleRateHz : fs) / 2,
    rfSampleRateHz: fs,
    rfNyquistHz: fs / 2,
    basebandResampledToRf: Boolean(activeSignal && Math.abs(fs - activeSignal.sampleRateHz) >= 1),
    basebandNyquistOk: activeSignal ? activeSignal.samplingInfo.nyquistConditionMet : true,
    receiverArchitecture,
    actualIfCenterHz,
    rfFilterAttenuationDb: refRx.rfAttenDb,
    effectiveIfGain: refRx.effIfGain,
    ifSignalPeakV: ifPeak,
  };

  return {
    time,
    message,
    messageHilbert,
    carrier,
    carrierSin,
    ssbInPhaseComp,
    ssbQuadComp,
    ssbPreFilterDsbSc,
    modulatedSignal,
    channelSignal,
    signedEnvelope,
    upperEnvelope,
    lowerEnvelope,
    receiverInputSignal,
    receiverLoSignal,
    instantaneousPhaseDiffDeg,
    demodulatorIntermediate,
    recovered,
    recoveryErrorSignal,
    squaringSquaredSignal,
    squaringDoubledRef,
    costasI,
    costasQ,
    costasPhaseError,
    costasLoopFilterOut,
    costasFreqCorrectionHz,
    superhetRfFiltered,
    superhetLoSignal,
    superhetMixerOut,
    superhetIfSignal,
    fftFrequenciesHz: fftRes.frequenciesHz,
    fftMagnitudesV: fftRes.magnitudesV,
    fftResolutionHz: fftRes.dfHz,
    ssbFilterFreqsHz: fftRes.frequenciesHz,
    ssbFilterMagResponse,
    mixerFftFrequenciesHz,
    mixerFftMagnitudesV,
    ifFftFrequenciesHz,
    ifFftMagnitudesV,
    sampleRateHz: fs,
    tStart: visibleStartS,
    tEnd: visibleEndS,
    measurements,
  };
}

export interface FullClipChannelStages {
  fsBase: number;
  fsChannel: number;
  original: Float64Array;
  transmitted: Float64Array;
  attenuated: Float64Array;
  noise: Float64Array;
  received: Float64Array;
  filtered: Float64Array;
  recovered: Float64Array;
  finalReconstructed: Float64Array;
  channelAttenuationDb: number;
  channelSnrDb: number | null;
  nrmsePercent: number;
  corr: number;
}

function computeClipComparisonMetrics(orig: Float64Array, rec: Float64Array) {
  const n = Math.min(orig.length, rec.length);
  if (n === 0) return { nrmsePercent: 0, corr: 0 };
  let sumO = 0;
  let sumR = 0;
  for (let i = 0; i < n; i++) {
    sumO += orig[i];
    sumR += rec[i];
  }
  const meanO = sumO / n;
  const meanR = sumR / n;
  let errSq = 0;
  let origSq = 0;
  let cov = 0;
  let varO = 0;
  let varR = 0;
  for (let i = 0; i < n; i++) {
    const o = orig[i];
    const r = rec[i];
    errSq += (r - o) * (r - o);
    origSq += o * o;
    const doV = o - meanO;
    const drV = r - meanR;
    cov += doV * drV;
    varO += doV * doV;
    varR += drV * drV;
  }
  const nrmsePercent =
    origSq > 1e-10 ? (Math.sqrt(errSq / n) / Math.sqrt(origSq / n)) * 100 : 0;
  const denom = Math.sqrt(varO * varR);
  const corr = denom > 1e-10 ? cov / denom : 0;
  return { nrmsePercent, corr };
}

/**
 * Processes an uploaded audio/video SignalData buffer through the full
 * Transmitter -> Communication Channel -> Receiver pipeline, returning all intermediate stages.
 */
export function processSignalThroughAmChannelStages(
  signal: SignalData,
  params: SimulationParams,
): FullClipChannelStages {
  const nIn = signal.samples.length;
  if (nIn === 0) {
    const empty = new Float64Array(0);
    return {
      fsBase: signal.sampleRateHz,
      fsChannel: signal.sampleRateHz,
      original: empty,
      transmitted: empty,
      attenuated: empty,
      noise: empty,
      received: empty,
      filtered: empty,
      recovered: empty,
      finalReconstructed: empty,
      channelAttenuationDb: 0,
      channelSnrDb: null,
      nrmsePercent: 0,
      corr: 0,
    };
  }

  const fsBase = signal.sampleRateHz;
  const maxProcSamples = Math.min(nIn, Math.round(fsBase * 30));
  const msgSlice = signal.samples.subarray(0, maxProcSamples);
  const hilbSlice = hilbertTransformSignal(msgSlice);

  const oversample = Math.max(
    1,
    Math.ceil(
      (8 * Math.max(params.fc + signal.params.highestFreqHz, params.loFrequencyHz)) / fsBase,
    ),
  );
  const fsRf = fsBase * oversample;
  const dtRf = 1 / fsRf;
  const nRf = maxProcSamples * oversample;

  const twoPiFc = 2 * Math.PI * params.fc;
  const safeAc = Math.max(1e-6, params.ac);
  const alpha = Math.max(0.05, Math.min(1.0, params.channelAttenuation));
  const hasPilot =
    params.pilotEnabled &&
    params.modulationMode !== 'dsb-fc' &&
    params.pilotAmplitudeV > 1e-4;

  const txRf = new Float64Array(nRf);
  for (let i = 0; i < nRf; i++) {
    const pos = i / oversample;
    const i0 = Math.floor(pos);
    const i1 = Math.min(maxProcSamples - 1, i0 + 1);
    const frac = pos - i0;
    const mVal = msgSlice[i0] * (1 - frac) + msgSlice[i1] * frac;
    const mHatVal = hilbSlice[i0] * (1 - frac) + hilbSlice[i1] * frac;
    const t = i * dtRf;
    const cosC = Math.cos(twoPiFc * t);
    const sinC = Math.sin(twoPiFc * t);

    if (params.modulationMode === 'dsb-fc') {
      txRf[i] = (safeAc + mVal) * cosC;
    } else if (
      params.modulationMode === 'dsb-sc' ||
      params.ssbGenerationMethod === 'filtering'
    ) {
      txRf[i] = mVal * safeAc * cosC;
    } else {
      txRf[i] =
        params.ssbSideband === 'usb'
          ? 0.5 * safeAc * (mVal * cosC - mHatVal * sinC)
          : 0.5 * safeAc * (mVal * cosC + mHatVal * sinC);
    }
  }

  let procTx: Float64Array = txRf;
  if (
    params.modulationMode === 'ssb-sc' &&
    params.ssbGenerationMethod === 'filtering'
  ) {
    const [fLow, fHigh] = getSsbFilterBand(
      params.fc,
      signal.params.frequencyHz,
      signal.params.highestFreqHz,
      params.ssbSideband,
      fsRf,
    );
    const ssbBpf = designButterworthBandpassBiquads(
      fsRf,
      fLow,
      fHigh,
      Math.max(2, Math.round(params.ssbFilterOrder / 2)),
    );
    procTx = runZeroPhaseBiquadCascade(txRf, ssbBpf, Math.round(0.015 * fsRf));
  }

  const txFinal = new Float64Array(nRf);
  for (let i = 0; i < nRf; i++) {
    const t = i * dtRf;
    txFinal[i] =
      procTx[i] + (hasPilot ? params.pilotAmplitudeV * Math.cos(twoPiFc * t) : 0);
  }

  const chStage = applyExistingChannelModel(
    txFinal,
    params.channelAttenuation,
    params.channelNoiseStdV,
    0,
    dtRf,
    false,
  );
  const chRf = chStage.received;

  let rxRf: Float64Array;
  let filteredRf: Float64Array;
  if (params.demodulatorMode === 'envelope') {
    const tau = Math.max(1e-9, params.resistance * params.capacitance);
    rxRf = runDiodeRcDetector(chRf, dtRf, tau, 0);
    filteredRf = rxRf;
  } else {
    const rec = runCarrierRecovery({
      rfInput: chRf,
      t0: 0,
      dt: dtRf,
      sampleRateHz: fsRf,
      targetCarrierHz: params.fc,
      actualIncomingCarrierHz: params.fc,
      modulationMode: params.modulationMode,
      effectiveAc: safeAc,
      effectiveChannelGain: alpha,
      fmHz: signal.params.frequencyHz,
      lpfCutoffHz: params.lpfCutoffHz,
      normalizeCoherentGain: params.normalizeCoherentGain,
      recoveryMode: params.carrierRecoveryMode,
      manualLoFreqHz: params.loFrequencyHz,
      manualLoPhaseDeg: params.loPhaseDeg,
      costasLoopBandwidthHz: params.costasLoopBandwidthHz,
      costasDisturbanceEnabled: false,
      disturbanceTimeS: null,
      evalStartIdx: 0,
    });
    rxRf = rec.basebandRaw;
    filteredRf = rec.basebandRaw;
  }

  // Anti-aliased downsampling back from RF processing rate to original baseband sample rate
  const filteredBaseRaw =
    oversample > 1
      ? resampleSignalBuffer(filteredRf, fsRf, fsBase, true)
      : new Float64Array(filteredRf);
  const filteredBase = filteredBaseRaw.subarray(0, maxProcSamples);

  const outRaw =
    oversample > 1
      ? resampleSignalBuffer(rxRf, fsRf, fsBase, true)
      : new Float64Array(rxRf);
  const recovered = outRaw.subarray(0, maxProcSamples);
  const finalReconstructed = new Float64Array(recovered);

  let mean = 0;
  for (let i = 0; i < finalReconstructed.length; i++) {
    mean += finalReconstructed[i];
  }
  mean /= Math.max(1, finalReconstructed.length);

  if (
    params.dcRemoval &&
    (params.demodulatorMode === 'envelope' || params.modulationMode === 'dsb-fc')
  ) {
    for (let i = 0; i < finalReconstructed.length; i++) finalReconstructed[i] -= mean;
  }

  const { nrmsePercent, corr } = computeClipComparisonMetrics(msgSlice, finalReconstructed);

  return {
    fsBase,
    fsChannel: fsRf,
    original: msgSlice,
    transmitted: txFinal,
    attenuated: chStage.attenuated,
    noise: chStage.noise,
    received: chRf,
    filtered: filteredBase,
    recovered,
    finalReconstructed,
    channelAttenuationDb: chStage.channelAttenuationDb,
    channelSnrDb: chStage.channelSnrDb,
    nrmsePercent,
    corr,
  };
}

/**
 * Processes an uploaded audio/video SignalData buffer through the full
 * Transmitter -> Communication Channel -> Receiver pipeline for audio playback comparison.
 */
export function processSignalThroughAmChannel(
  signal: SignalData,
  params: SimulationParams,
): Float64Array {
  return processSignalThroughAmChannelStages(signal, params).finalReconstructed;
}

/**
 * Processes a signal directly at baseband through the exact same communication channel
 * (Gain α + deterministic AWGN σ) and baseband Butterworth LPF, returning all stages.
 */
export function processSignalThroughDirectChannelStages(
  signal: SignalData,
  params: SimulationParams,
): FullClipChannelStages {
  const nIn = signal.samples.length;
  if (nIn === 0) {
    const empty = new Float64Array(0);
    return {
      fsBase: signal.sampleRateHz,
      fsChannel: signal.sampleRateHz,
      original: empty,
      transmitted: empty,
      attenuated: empty,
      noise: empty,
      received: empty,
      filtered: empty,
      recovered: empty,
      finalReconstructed: empty,
      channelAttenuationDb: 0,
      channelSnrDb: null,
      nrmsePercent: 0,
      corr: 0,
    };
  }

  const fsBase = signal.sampleRateHz;
  const maxProcSamples = Math.min(nIn, Math.round(fsBase * 30));
  const msgSlice = signal.samples.subarray(0, maxProcSamples);
  const transmitted = new Float64Array(msgSlice);

  const chStage = applyExistingChannelModel(
    transmitted,
    params.channelAttenuation,
    params.channelNoiseStdV,
    0,
    1 / fsBase,
    false,
  );

  const filtered = runButterworth4thLpf(chStage.received, fsBase, params.lpfCutoffHz);
  const finalReconstructed = new Float64Array(filtered);
  const { nrmsePercent, corr } = computeClipComparisonMetrics(msgSlice, finalReconstructed);

  return {
    fsBase,
    fsChannel: fsBase,
    original: msgSlice,
    transmitted,
    attenuated: chStage.attenuated,
    noise: chStage.noise,
    received: chStage.received,
    filtered,
    recovered: filtered,
    finalReconstructed,
    channelAttenuationDb: chStage.channelAttenuationDb,
    channelSnrDb: chStage.channelSnrDb,
    nrmsePercent,
    corr,
  };
}

export interface DirectBasebandWindowOutput {
  time: Float64Array;
  tStart: number;
  tEnd: number;
  sampleRateHz: number;
  original: Float64Array;
  transmitted: Float64Array;
  attenuated: Float64Array;
  noise: Float64Array;
  received: Float64Array;
  filtered: Float64Array;
  recovered: Float64Array;
  fftFrequenciesHz: Float64Array;
  fftTransmittedV: Float64Array;
  fftReceivedV: Float64Array;
  fftFilteredV: Float64Array;
  channelAttenuationDb: number;
  channelSnrDb: number | null;
  nrmsePercent: number;
  corr: number;
}

/**
 * Windowed Direct Baseband visualization using the exact shared channel model and LPF.
 */
export function runDirectBasebandChannel(
  params: SimulationParams,
  visibleStartS: number,
  visibleSpanS: number,
  handoffSignal?: SignalData | null,
): DirectBasebandWindowOutput {
  const useHandoff =
    params.messageSource === 'chapter1-handoff' &&
    Boolean(handoffSignal && handoffSignal.samples.length > 0);
  const activeSignal = useHandoff ? handoffSignal! : null;

  const effectiveFm = activeSignal ? Math.max(1, activeSignal.params.frequencyHz) : params.fm;
  const effectiveAm = activeSignal ? Math.max(1e-4, activeSignal.params.amplitudeV) : params.am;
  const bandwidthHz = activeSignal ? activeSignal.params.highestFreqHz : effectiveFm;

  const fs = activeSignal
    ? activeSignal.sampleRateHz
    : Math.max(1000, Math.ceil((16 * Math.max(bandwidthHz, params.lpfCutoffHz)) / 100) * 100);
  const dt = 1 / fs;
  const messagePeriod = 1 / Math.max(1, effectiveFm);
  const lpfPreRoll = Math.max(2 * messagePeriod, 6 / Math.max(10, params.lpfCutoffHz));
  const preSamples = Math.max(32, Math.round(lpfPreRoll / dt));
  const visSamples = Math.max(120, Math.round(visibleSpanS / dt));
  const totalSamples = preSamples + visSamples;
  const t0 = visibleStartS - lpfPreRoll;

  const origFull = new Float64Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    const t = t0 + i * dt;
    origFull[i] = activeSignal
      ? sampleSignalAtTime(activeSignal, t)
      : effectiveAm * Math.cos(2 * Math.PI * effectiveFm * t);
  }

  const chFull = applyExistingChannelModel(
    origFull,
    params.channelAttenuation,
    params.channelNoiseStdV,
    t0,
    dt,
    true,
    preSamples,
  );
  const filtFull = runButterworth4thLpf(chFull.received, fs, params.lpfCutoffHz);

  const time = new Float64Array(visSamples);
  const original = new Float64Array(visSamples);
  const attenuated = new Float64Array(visSamples);
  const noise = new Float64Array(visSamples);
  const received = new Float64Array(visSamples);
  const filtered = new Float64Array(visSamples);

  for (let i = 0; i < visSamples; i++) {
    const idx = preSamples + i;
    time[i] = visibleStartS + i * dt;
    original[i] = origFull[idx];
    attenuated[i] = chFull.attenuated[idx];
    noise[i] = chFull.noise[idx];
    received[i] = chFull.received[idx];
    filtered[i] = filtFull[idx];
  }

  const { nrmsePercent, corr } = computeClipComparisonMetrics(original, filtered);

  const specTx = computeFftAmplitudeSpectrum(original, fs, 1024);
  const specRx = computeFftAmplitudeSpectrum(received, fs, 1024);
  const specFilt = computeFftAmplitudeSpectrum(filtered, fs, 1024);

  return {
    time,
    tStart: visibleStartS,
    tEnd: visibleStartS + visibleSpanS,
    sampleRateHz: fs,
    original,
    transmitted: original,
    attenuated,
    noise,
    received,
    filtered,
    recovered: filtered,
    fftFrequenciesHz: specTx.frequenciesHz,
    fftTransmittedV: specTx.magnitudesV,
    fftReceivedV: specRx.magnitudesV,
    fftFilteredV: specFilt.magnitudesV,
    channelAttenuationDb: chFull.channelAttenuationDb,
    channelSnrDb: chFull.channelSnrDb,
    nrmsePercent,
    corr,
  };
}
