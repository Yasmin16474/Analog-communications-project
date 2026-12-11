import {
  designButterworthBandpassBiquads,
  runBiquadCascade,
  runButterworth4thLpf,
  Streaming2ndOrderLpf,
} from './filters';
import {
  CarrierRecoveryMode,
  ModulationMode,
  RecoveryLockStatus,
} from './types';

export interface CarrierRecoveryInput {
  rfInput: Float64Array;
  t0: number;
  dt: number;
  sampleRateHz: number;
  targetCarrierHz: number;
  actualIncomingCarrierHz: number;
  modulationMode: ModulationMode;
  effectiveAc: number;
  effectiveChannelGain: number;
  fmHz: number;
  lpfCutoffHz: number;
  normalizeCoherentGain: boolean;
  recoveryMode: CarrierRecoveryMode;
  manualLoFreqHz: number;
  manualLoPhaseDeg: number;
  costasLoopBandwidthHz: number;
  costasDisturbanceEnabled: boolean;
  disturbanceTimeS: number | null;
  evalStartIdx: number;
}

export interface CarrierRecoveryOutput {
  loSignal: Float64Array;
  mixerOut: Float64Array;
  basebandRaw: Float64Array;
  phaseDiffDeg: Float64Array;
  squaredSignal: Float64Array;
  doubledRef: Float64Array;
  costasI: Float64Array;
  costasQ: Float64Array;
  costasPhaseError: Float64Array;
  costasLoopFilterOut: Float64Array;
  costasFreqCorrectionHz: Float64Array;
  lockStatus: RecoveryLockStatus;
  lockLabel: string;
  phaseAmbiguity180Deg: boolean;
  steadyStatePhaseErrorDeg: number;
  steadyStateFreqErrorHz: number;
}

function wrapDeg180(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

export function runCarrierRecovery(input: CarrierRecoveryInput): CarrierRecoveryOutput {
  const {
    rfInput,
    t0,
    dt,
    sampleRateHz,
    targetCarrierHz,
    actualIncomingCarrierHz,
    modulationMode,
    effectiveAc,
    effectiveChannelGain,
    fmHz,
    lpfCutoffHz,
    normalizeCoherentGain,
    recoveryMode,
    manualLoFreqHz,
    manualLoPhaseDeg,
    costasLoopBandwidthHz,
    costasDisturbanceEnabled,
    disturbanceTimeS,
    evalStartIdx,
  } = input;

  const n = rfInput.length;
  const loSignal = new Float64Array(n);
  const mixerOut = new Float64Array(n);
  const phaseDiffDeg = new Float64Array(n);
  const squaredSignal = new Float64Array(n);
  const doubledRef = new Float64Array(n);
  const costasI = new Float64Array(n);
  const costasQ = new Float64Array(n);
  const costasPhaseError = new Float64Array(n);
  const costasLoopFilterOut = new Float64Array(n);
  const costasFreqCorrectionHz = new Float64Array(n);

  const safeGain = Math.max(1e-4, effectiveAc * effectiveChannelGain);
  const gainScale = normalizeCoherentGain
    ? modulationMode === 'ssb-sc'
      ? 2 / safeGain
      : 1 / safeGain
    : 1;

  const phi0Rad = (manualLoPhaseDeg * Math.PI) / 180;

  // 1. Manual Independent Local Oscillator
  if (recoveryMode === 'manual') {
    const twoPiFlo = 2 * Math.PI * manualLoFreqHz;
    const twoPiFin = 2 * Math.PI * actualIncomingCarrierHz;

    for (let i = 0; i < n; i++) {
      const t = t0 + i * dt;
      const thetaLo = twoPiFlo * t + phi0Rad;
      const thetaIn = twoPiFin * t;
      const cosLo = Math.cos(thetaLo);
      loSignal[i] = cosLo;
      mixerOut[i] = rfInput[i] * 2 * cosLo;
      phaseDiffDeg[i] = wrapDeg180(((thetaLo - thetaIn) * 180) / Math.PI);
      costasFreqCorrectionHz[i] = manualLoFreqHz - actualIncomingCarrierHz;
    }

    const filtered = runButterworth4thLpf(mixerOut, sampleRateHz, lpfCutoffHz);
    if (gainScale !== 1) {
      for (let i = 0; i < n; i++) filtered[i] *= gainScale;
    }

    const freqErr = manualLoFreqHz - actualIncomingCarrierHz;
    const normPhi = wrapDeg180(manualLoPhaseDeg);
    let lockStatus: RecoveryLockStatus = 'manual-synced';
    let lockLabel = 'Manual LO Synced (Δf = 0, φ = 0°)';
    if (Math.abs(freqErr) >= 0.5) {
      lockStatus = 'manual-unlocked';
      lockLabel = `Manual LO Unlocked (Δf = ${freqErr >= 0 ? '+' : ''}${freqErr.toFixed(1)} Hz)`;
    } else if (Math.abs(normPhi) > 5) {
      lockStatus = 'manual-phase-err';
      lockLabel = `Manual LO Phase Offset (φ = ${normPhi >= 0 ? '+' : ''}${normPhi.toFixed(0)}°)`;
    }

    return {
      loSignal,
      mixerOut,
      basebandRaw: filtered,
      phaseDiffDeg,
      squaredSignal,
      doubledRef,
      costasI,
      costasQ,
      costasPhaseError,
      costasLoopFilterOut,
      costasFreqCorrectionHz,
      lockStatus,
      lockLabel,
      phaseAmbiguity180Deg: false,
      steadyStatePhaseErrorDeg: normPhi,
      steadyStateFreqErrorHz: freqErr,
    };
  }

  // 2. Pilot Tone Carrier Recovery (Narrowband BPF at targetCarrierHz + 2nd-order PLL)
  if (recoveryMode === 'pilot') {
    const bwHalf = Math.max(12, Math.min(0.28 * targetCarrierHz, 0.32 * Math.max(20, fmHz)));
    const pilotBpf = designButterworthBandpassBiquads(
      sampleRateHz,
      Math.max(15, targetCarrierHz - bwHalf),
      targetCarrierHz + bwHalf,
      4,
    );
    const extractedPilot = runBiquadCascade(rfInput, pilotBpf);

    // Measure steady-state extracted pilot RMS
    let pilotSq = 0;
    const startMeasure = Math.max(0, evalStartIdx);
    const countMeasure = Math.max(1, n - startMeasure);
    for (let i = startMeasure; i < n; i++) {
      pilotSq += extractedPilot[i] * extractedPilot[i];
    }
    const pilotRms = Math.sqrt(pilotSq / countMeasure);
    const pilotDetected = pilotRms > 0.03 * effectiveChannelGain;

    const loopBw = Math.max(8, Math.min(120, costasLoopBandwidthHz));
    const zeta = 0.707;
    const wn = (2 * Math.PI * loopBw) / (zeta + 1 / (4 * zeta));
    const kp = 2 * zeta * wn;
    const ki = wn * wn;
    const pdLpf = new Streaming2ndOrderLpf(
      sampleRateHz,
      Math.min(0.3 * targetCarrierHz, Math.max(60, loopBw * 3)),
    );

    const twoPiFin = 2 * Math.PI * actualIncomingCarrierHz;
    const initFreqHz = manualLoFreqHz;
    let thetaNco = 2 * Math.PI * initFreqHz * t0 + phi0Rad;
    let integrator = 0;
    let pwrEst = Math.max(1e-4, pilotRms * pilotRms);
    let disturbanceApplied = false;

    for (let i = 0; i < n; i++) {
      const t = t0 + i * dt;
      if (costasDisturbanceEnabled && disturbanceTimeS !== null && !disturbanceApplied && t >= disturbanceTimeS) {
        thetaNco += (75 * Math.PI) / 180;
        integrator += 2 * Math.PI * 12;
        disturbanceApplied = true;
      }

      const cosNco = Math.cos(thetaNco);
      const sinNco = Math.sin(thetaNco);
      loSignal[i] = cosNco;
      mixerOut[i] = rfInput[i] * 2 * cosNco;

      const pSample = extractedPilot[i];
      pwrEst = 0.996 * pwrEst + 0.004 * (pSample * pSample);
      const normAmp = Math.max(0.01, Math.sqrt(2 * pwrEst));

      // cos(thetaIn) * (-sin(thetaNco)) -> 0.5 * sin(thetaIn - thetaNco)
      const pdRaw = pilotDetected ? (2 * (pSample / normAmp)) * -sinNco : 0;
      const pd = pdLpf.step(pdRaw);
      costasPhaseError[i] = pd;

      if (pilotDetected) {
        integrator += ki * pd * dt;
        const maxRange = 2 * Math.PI * Math.max(80, Math.min(350, targetCarrierHz * 0.25));
        integrator = Math.max(-maxRange, Math.min(maxRange, integrator));
      }

      const lf = pilotDetected ? kp * pd + integrator : 0;
      costasLoopFilterOut[i] = lf;
      const instFreqHz = initFreqHz + lf / (2 * Math.PI);
      costasFreqCorrectionHz[i] = instFreqHz - actualIncomingCarrierHz;

      const thetaIn = twoPiFin * t;
      phaseDiffDeg[i] = wrapDeg180(((thetaNco - thetaIn) * 180) / Math.PI);

      thetaNco += 2 * Math.PI * instFreqHz * dt;
    }

    const filtered = runButterworth4thLpf(mixerOut, sampleRateHz, lpfCutoffHz);
    if (gainScale !== 1) {
      for (let i = 0; i < n; i++) filtered[i] *= gainScale;
    }

    const tailIdx = Math.max(0, Math.floor(n - Math.min(n * 0.25, sampleRateHz / Math.max(10, fmHz))));
    let avgFreqErr = 0;
    let avgPhaseErr = 0;
    const tailCount = Math.max(1, n - tailIdx);
    for (let i = tailIdx; i < n; i++) {
      avgFreqErr += costasFreqCorrectionHz[i];
      avgPhaseErr += phaseDiffDeg[i];
    }
    avgFreqErr /= tailCount;
    avgPhaseErr /= tailCount;

    let lockStatus: RecoveryLockStatus = 'locked';
    let lockLabel = 'Pilot PLL Locked (Coherent Tracking)';
    if (!pilotDetected) {
      lockStatus = 'pilot-missing';
      lockLabel = 'No Pilot Detected at fc (Enable TX Pilot Tone)';
    } else if (Math.abs(avgFreqErr) > 2.5 || Math.abs(avgPhaseErr) > 20) {
      lockStatus = Math.abs(avgFreqErr) < 12 ? 'acquiring' : 'unlocked';
      lockLabel =
        lockStatus === 'acquiring'
          ? 'Pilot PLL Acquiring Lock...'
          : 'Pilot PLL Unlocked (Offset Exceeds Pull-In Range)';
    }

    return {
      loSignal,
      mixerOut,
      basebandRaw: filtered,
      phaseDiffDeg,
      squaredSignal,
      doubledRef: extractedPilot,
      costasI,
      costasQ,
      costasPhaseError,
      costasLoopFilterOut,
      costasFreqCorrectionHz,
      lockStatus,
      lockLabel,
      phaseAmbiguity180Deg: false,
      steadyStatePhaseErrorDeg: avgPhaseErr,
      steadyStateFreqErrorHz: avgFreqErr,
    };
  }

  // 3. Squaring Loop Carrier Recovery (r^2 -> BPF at 2*fc -> Divide-by-2 PLL)
  if (recoveryMode === 'squaring') {
    for (let i = 0; i < n; i++) {
      squaredSignal[i] = rfInput[i] * rfInput[i];
    }
    const twoFc = 2 * targetCarrierHz;
    const bwHalf = Math.max(25, Math.min(0.25 * twoFc, 0.45 * Math.max(25, fmHz)));
    const bpf2fc = designButterworthBandpassBiquads(
      sampleRateHz,
      Math.max(40, twoFc - bwHalf),
      Math.min(0.45 * sampleRateHz, twoFc + bwHalf),
      4,
    );
    const ref2fc = runBiquadCascade(squaredSignal, bpf2fc);
    for (let i = 0; i < n; i++) doubledRef[i] = ref2fc[i];

    const startMeasure = Math.max(0, evalStartIdx);
    const countMeasure = Math.max(1, n - startMeasure);
    let sq2 = 0;
    for (let i = startMeasure; i < n; i++) sq2 += ref2fc[i] * ref2fc[i];
    const ref2Rms = Math.sqrt(sq2 / countMeasure);
    const refDetected = ref2Rms > 1e-4 * safeGain * safeGain;

    const loopBw = Math.max(8, Math.min(120, costasLoopBandwidthHz));
    const zeta = 0.707;
    const wn = (2 * Math.PI * loopBw) / (zeta + 1 / (4 * zeta));
    const kp = 2 * zeta * wn;
    const ki = wn * wn;
    const pdLpf = new Streaming2ndOrderLpf(
      sampleRateHz,
      Math.min(0.35 * targetCarrierHz, Math.max(60, loopBw * 3)),
    );

    const twoPiFin = 2 * Math.PI * actualIncomingCarrierHz;
    const initFreqHz = manualLoFreqHz;
    let thetaNco = 2 * Math.PI * initFreqHz * t0 + phi0Rad;
    let integrator = 0;
    let pwrEst = Math.max(1e-6, ref2Rms * ref2Rms);
    let disturbanceApplied = false;

    for (let i = 0; i < n; i++) {
      const t = t0 + i * dt;
      if (costasDisturbanceEnabled && disturbanceTimeS !== null && !disturbanceApplied && t >= disturbanceTimeS) {
        thetaNco += (75 * Math.PI) / 180;
        integrator += 2 * Math.PI * 15;
        disturbanceApplied = true;
      }

      const cosNco = Math.cos(thetaNco);
      loSignal[i] = cosNco;
      mixerOut[i] = rfInput[i] * 2 * cosNco;

      // Divide-by-2 phase lock: compare 2*thetaNco against extracted 2*fc signal
      const v2 = ref2fc[i];
      pwrEst = 0.996 * pwrEst + 0.004 * (v2 * v2);
      const norm2 = Math.max(1e-5, Math.sqrt(2 * pwrEst));
      // 2*cos(2*thetaIn)*(-sin(2*thetaNco)) -> sin(2*(thetaIn - thetaNco))
      const pdRaw = refDetected ? (v2 / norm2) * -Math.sin(2 * thetaNco) : 0;
      const pd = pdLpf.step(pdRaw);
      costasPhaseError[i] = pd;

      if (refDetected) {
        integrator += ki * pd * dt;
        const maxRange = 2 * Math.PI * Math.max(80, Math.min(350, targetCarrierHz * 0.25));
        integrator = Math.max(-maxRange, Math.min(maxRange, integrator));
      }

      const lf = refDetected ? kp * pd + integrator : 0;
      costasLoopFilterOut[i] = lf;
      const instFreqHz = initFreqHz + lf / (2 * Math.PI);
      costasFreqCorrectionHz[i] = instFreqHz - actualIncomingCarrierHz;

      const thetaIn = twoPiFin * t;
      phaseDiffDeg[i] = wrapDeg180(((thetaNco - thetaIn) * 180) / Math.PI);

      thetaNco += 2 * Math.PI * instFreqHz * dt;
    }

    const filtered = runButterworth4thLpf(mixerOut, sampleRateHz, lpfCutoffHz);
    if (gainScale !== 1) {
      for (let i = 0; i < n; i++) filtered[i] *= gainScale;
    }

    const tailIdx = Math.max(0, Math.floor(n - Math.min(n * 0.25, sampleRateHz / Math.max(10, fmHz))));
    const tailCount = Math.max(1, n - tailIdx);
    let avgFreqErr = 0;
    let avgAbsPhaseMod180 = 0;
    let avgPhaseDeg = 0;
    for (let i = tailIdx; i < n; i++) {
      avgFreqErr += costasFreqCorrectionHz[i];
      const p = phaseDiffDeg[i];
      avgPhaseDeg += p;
      const mod180 = Math.min(Math.abs(p), Math.abs(Math.abs(p) - 180));
      avgAbsPhaseMod180 += mod180;
    }
    avgFreqErr /= tailCount;
    avgPhaseDeg /= tailCount;
    avgAbsPhaseMod180 /= tailCount;

    const is180Ambiguity = Math.abs(avgPhaseDeg) > 120 && avgAbsPhaseMod180 < 20;
    let lockStatus: RecoveryLockStatus = 'locked';
    let lockLabel = 'Squaring Loop Locked (÷2 Reference)';

    if (!refDetected || modulationMode === 'ssb-sc') {
      lockStatus = 'unlocked';
      lockLabel =
        modulationMode === 'ssb-sc'
          ? 'Squaring Loop Invalid for SSB (No 2fc Carrier Component)'
          : 'Squaring Loop Unlocked (Insufficient 2fc Energy)';
    } else if (is180Ambiguity) {
      lockStatus = 'ambiguous-180';
      lockLabel = 'Locked with 180° Phase Ambiguity (Inverted Polarity)';
    } else if (Math.abs(avgFreqErr) > 2.5 || avgAbsPhaseMod180 > 20) {
      lockStatus = Math.abs(avgFreqErr) < 12 ? 'acquiring' : 'unlocked';
      lockLabel =
        lockStatus === 'acquiring'
          ? 'Squaring Loop Acquiring 2fc Reference...'
          : 'Squaring Loop Unlocked';
    }

    return {
      loSignal,
      mixerOut,
      basebandRaw: filtered,
      phaseDiffDeg,
      squaredSignal,
      doubledRef,
      costasI,
      costasQ,
      costasPhaseError,
      costasLoopFilterOut,
      costasFreqCorrectionHz,
      lockStatus,
      lockLabel,
      phaseAmbiguity180Deg: is180Ambiguity,
      steadyStatePhaseErrorDeg: avgPhaseDeg,
      steadyStateFreqErrorHz: avgFreqErr,
    };
  }

  // 4. Costas Loop Carrier Recovery (Closed-loop I/Q arms + I*Q phase error + PI loop filter)
  const armLpfCutoff = Math.max(40, Math.min(0.45 * targetCarrierHz, lpfCutoffHz));
  const armLpfI = new Streaming2ndOrderLpf(sampleRateHz, armLpfCutoff);
  const armLpfQ = new Streaming2ndOrderLpf(sampleRateHz, armLpfCutoff);

  const loopBw = Math.max(5, Math.min(120, costasLoopBandwidthHz));
  const zeta = 0.707;
  const wn = (2 * Math.PI * loopBw) / (zeta + 1 / (4 * zeta));
  const kp = 2 * zeta * wn;
  const ki = wn * wn;

  const twoPiFin = 2 * Math.PI * actualIncomingCarrierHz;
  const initFreqHz = manualLoFreqHz;
  let thetaNco = 2 * Math.PI * initFreqHz * t0 + phi0Rad;
  let integrator = 0;
  let pwrEst = 0.25 * safeGain * safeGain;
  let disturbanceApplied = false;

  for (let i = 0; i < n; i++) {
    const t = t0 + i * dt;
    if (costasDisturbanceEnabled && disturbanceTimeS !== null && !disturbanceApplied && t >= disturbanceTimeS) {
      thetaNco += (50 * Math.PI) / 180;
      integrator += 2 * Math.PI * 10;
      disturbanceApplied = true;
    }

    const r = rfInput[i];
    const cosNco = Math.cos(thetaNco);
    const sinNco = Math.sin(thetaNco);
    loSignal[i] = cosNco;

    const mixI = r * 2 * cosNco;
    const mixQ = r * -2 * sinNco;
    mixerOut[i] = mixI;

    const armI = armLpfI.step(mixI);
    const armQ = armLpfQ.step(mixQ);
    costasI[i] = armI * gainScale;
    costasQ[i] = armQ * gainScale;

    pwrEst = 0.995 * pwrEst + 0.005 * (r * r);
    const norm = Math.max(0.015 * safeGain * safeGain, 2 * pwrEst);
    // I*Q = -0.5 * A^2 * sin(2*phi) -> pd ~ -0.5 * sin(2*phi)
    const pd = (armI * armQ) / norm;
    costasPhaseError[i] = pd;

    integrator += ki * pd * dt;
    const maxRange = 2 * Math.PI * Math.max(80, Math.min(350, targetCarrierHz * 0.25));
    integrator = Math.max(-maxRange, Math.min(maxRange, integrator));

    const lf = kp * pd + integrator;
    costasLoopFilterOut[i] = lf;

    const instFreqHz = initFreqHz + lf / (2 * Math.PI);
    costasFreqCorrectionHz[i] = instFreqHz - actualIncomingCarrierHz;

    const thetaIn = twoPiFin * t;
    phaseDiffDeg[i] = wrapDeg180(((thetaNco - thetaIn) * 180) / Math.PI);

    thetaNco += 2 * Math.PI * instFreqHz * dt;
  }

  const filtered = runButterworth4thLpf(mixerOut, sampleRateHz, lpfCutoffHz);
  if (gainScale !== 1) {
    for (let i = 0; i < n; i++) filtered[i] *= gainScale;
  }

  const tailIdx = Math.max(0, Math.floor(n - Math.min(n * 0.25, sampleRateHz / Math.max(10, fmHz))));
  const tailCount = Math.max(1, n - tailIdx);
  let avgFreqErr = 0;
  let avgPhaseDeg = 0;
  let avgMod180 = 0;
  for (let i = tailIdx; i < n; i++) {
    avgFreqErr += costasFreqCorrectionHz[i];
    const p = phaseDiffDeg[i];
    avgPhaseDeg += p;
    avgMod180 += Math.min(Math.abs(p), Math.abs(Math.abs(p) - 180));
  }
  avgFreqErr /= tailCount;
  avgPhaseDeg /= tailCount;
  avgMod180 /= tailCount;

  const is180Ambiguity = Math.abs(avgPhaseDeg) > 120 && avgMod180 < 20;
  let lockStatus: RecoveryLockStatus = 'locked';
  let lockLabel = 'Costas Loop Locked (Stable Tracking)';
  if (modulationMode === 'ssb-sc') {
    lockStatus = 'unlocked';
    lockLabel = 'Costas Loop Not Suitable for SSB (Asymmetric Sideband)';
  } else if (is180Ambiguity) {
    lockStatus = 'ambiguous-180';
    lockLabel = 'Costas Locked at 180° Ambiguity (Inverted Polarity)';
  } else if (Math.abs(avgFreqErr) > 2.5 || avgMod180 > 20) {
    lockStatus = Math.abs(avgFreqErr) < 15 ? 'acquiring' : 'unlocked';
    lockLabel =
      lockStatus === 'acquiring'
        ? 'Costas Loop Acquiring Carrier Lock...'
        : 'Costas Loop Unlocked (Excess Offset or Low Loop Gain)';
  }

  return {
    loSignal,
    mixerOut,
    basebandRaw: filtered,
    phaseDiffDeg,
    squaredSignal,
    doubledRef,
    costasI,
    costasQ,
    costasPhaseError,
    costasLoopFilterOut,
    costasFreqCorrectionHz,
    lockStatus,
    lockLabel,
    phaseAmbiguity180Deg: is180Ambiguity,
    steadyStatePhaseErrorDeg: avgPhaseDeg,
    steadyStateFreqErrorHz: avgFreqErr,
  };
}
