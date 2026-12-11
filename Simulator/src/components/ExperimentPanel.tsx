import React, { useState } from 'react';
import { SimulationMeasurements, SimulationParams } from '../dsp/types';

interface ExperimentStep {
  label: string;
  instruction: string;
  patch: Partial<SimulationParams>;
}

interface ExperimentDef {
  id: string;
  shortTitle: string;
  title: string;
  principle: string;
  steps: ExperimentStep[];
}

const EXPERIMENTS: ExperimentDef[] = [
  {
    id: 'exp-am-superhet',
    shortTitle: '1. AM Superhet',
    title: 'Experiment 1: Conventional AM via Superheterodyne + Envelope Detector',
    principle:
      'A Superheterodyne receiver translates the RF station (fc = 4000 Hz) down to a fixed Intermediate Frequency (f_IF = 1000 Hz) via f_LO = f_tune + f_IF before IF bandpass filtering and diode-RC envelope detection.',
    steps: [
      {
        label: 'Step 1 · Superhet Under-Mod (μ = 0.5)',
        instruction:
          'RF 4000 Hz mixes with 5000 Hz LO to f_IF = 1000 Hz. Inspect Mixer Sum (9000 Hz) vs IF (1000 Hz) spectra and clean IF envelope recovery.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-fc',
          pilotEnabled: false,
          receiverArchitecture: 'superheterodyne',
          demodulatorMode: 'envelope',
          am: 1.0,
          ac: 2.0,
          fm: 50,
          fc: 4000,
          receiverTuneHz: 4000,
          ifFrequencyHz: 1000,
          superhetLoTracksTune: true,
          superhetLoFreqHz: 5000,
          ifAgcEnabled: true,
          resistance: 10_000,
          capacitance: 0.4e-6,
          dcRemoval: true,
        },
      },
      {
        label: 'Step 2 · 100% Modulation (μ = 1.0)',
        instruction:
          'Envelope troughs at IF touch zero without phase reversal; diode-RC still tracks cleanly.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-fc',
          pilotEnabled: false,
          receiverArchitecture: 'superheterodyne',
          demodulatorMode: 'envelope',
          am: 2.0,
          ac: 2.0,
          fm: 50,
          fc: 4000,
          receiverTuneHz: 4000,
          ifFrequencyHz: 1000,
          superhetLoTracksTune: true,
          superhetLoFreqHz: 5000,
          ifAgcEnabled: true,
          resistance: 10_000,
          capacitance: 0.4e-6,
          dcRemoval: true,
        },
      },
      {
        label: 'Step 3 · Over-Modulation (μ = 1.5)',
        instruction:
          'Envelope crosses zero and reverses phase. Both RF and IF envelopes invert troughs, causing severe diode folding distortion.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-fc',
          pilotEnabled: false,
          receiverArchitecture: 'superheterodyne',
          demodulatorMode: 'envelope',
          am: 3.0,
          ac: 2.0,
          fm: 50,
          fc: 4000,
          receiverTuneHz: 4000,
          ifFrequencyHz: 1000,
          superhetLoTracksTune: true,
          superhetLoFreqHz: 5000,
          ifAgcEnabled: true,
          resistance: 10_000,
          capacitance: 0.35e-6,
          dcRemoval: true,
        },
      },
      {
        label: 'Step 4 · RF Preselector Mistuned',
        instruction:
          'Tuning f_tune to 2600 Hz (station at 4000 Hz) causes severe RF BPF attenuation and IF misalignment.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-fc',
          pilotEnabled: false,
          receiverArchitecture: 'superheterodyne',
          demodulatorMode: 'envelope',
          am: 1.0,
          ac: 2.0,
          fm: 50,
          fc: 4000,
          receiverTuneHz: 2600,
          ifFrequencyHz: 1000,
          superhetLoTracksTune: true,
          superhetLoFreqHz: 3600,
          ifAgcEnabled: true,
          resistance: 10_000,
          capacitance: 0.4e-6,
          dcRemoval: true,
        },
      },
    ],
  },
  {
    id: 'exp-dsbsc-sync',
    shortTitle: '2. DSB-SC Sync',
    title: 'Experiment 2: DSB-SC Carrier Synchronization & Imperfect LO Errors',
    principle:
      'DSB-SC requires coherent mixing with an independently generated receiver LO. Any phase error φ scales recovered amplitude by cos(φ), while frequency error Δf multiplies m(t) by cos(2πΔft).',
    steps: [
      {
        label: 'Step 1 · Ideal Manual Sync (Δf = 0, φ = 0°)',
        instruction:
          'Manual LO locked to fc = 3000 Hz, φ = 0°: phase difference Δθ(t) stays 0° and recovery error e(t) ≈ 0.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-sc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: false,
          am: 1.0,
          ac: 2.0,
          fm: 50,
          fc: 3000,
          loFrequencyHz: 3000,
          loPhaseDeg: 0,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 2 · Phase Error (φ = 60°)',
        instruction:
          'Recovered amplitude drops precisely to cos(60°) = 0.500 × Am (0.50 V). Inspect Δθ(t) = +60° and error e(t).',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-sc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: false,
          am: 1.0,
          ac: 2.0,
          fm: 50,
          fc: 3000,
          loFrequencyHz: 3000,
          loPhaseDeg: 60,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 3 · Quadrature Null (φ = 90°)',
        instruction:
          'At φ = 90°, cos(90°) = 0: the baseband message vanishes completely despite full RF reception!',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-sc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: false,
          am: 1.0,
          ac: 2.0,
          fm: 50,
          fc: 3000,
          loFrequencyHz: 3000,
          loPhaseDeg: 90,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 4 · Frequency Offset (Δf = +12 Hz)',
        instruction:
          'Free-running LO at 3012 Hz causes Δθ(t) to ramp linearly across ±180°, producing slow 12 Hz beating and phase inversions.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-sc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: false,
          am: 1.0,
          ac: 2.0,
          fm: 50,
          fc: 3000,
          loFrequencyHz: 3012,
          loPhaseDeg: 0,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
    ],
  },
  {
    id: 'exp-carrier-recovery',
    shortTitle: '3. Carrier Recovery',
    title: 'Experiment 3: Carrier Recovery Methods (Pilot, Squaring, Costas)',
    principle:
      'When no pre-shared LO exists, receivers recover carrier phase using a transmitted Pilot Tone (unambiguous, minor power cost) or blind nonlinear/I-Q loops (Squaring & Costas, both exhibiting 180° ambiguity).',
    steps: [
      {
        label: 'Step 1 · Pilot Tone + PLL (Locked)',
        instruction:
          'TX injects a 0.40 V pilot at fc (visible in FFT). Even with Δf₀ = +12 Hz and φ₀ = 45°, the narrowband Pilot PLL locks cleanly without ambiguity.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-sc',
          pilotEnabled: true,
          pilotAmplitudeV: 0.4,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'pilot',
          am: 1.0,
          ac: 2.0,
          fm: 80,
          fc: 3000,
          loFrequencyHz: 3012,
          loPhaseDeg: 45,
          costasLoopBandwidthHz: 30,
          costasDisturbanceEnabled: false,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 2 · Pilot Disabled (Recovery Fails)',
        instruction:
          'With TX pilot turned OFF, the Pilot PLL detects no carrier energy at fc and fails to lock.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-sc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'pilot',
          am: 1.0,
          ac: 2.0,
          fm: 80,
          fc: 3000,
          loFrequencyHz: 3012,
          loPhaseDeg: 45,
          costasLoopBandwidthHz: 30,
          costasDisturbanceEnabled: false,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 3 · Squaring Loop (180° Ambiguity)',
        instruction:
          'Squaring r²(t) creates a 2fc line extracted by BPF and ÷2 PLL. Starting near φ₀ = 165° settles at the 180° equilibrium, inverting −m(t)!',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-sc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'squaring',
          am: 1.0,
          ac: 2.0,
          fm: 80,
          fc: 3000,
          loFrequencyHz: 3000,
          loPhaseDeg: 165,
          costasLoopBandwidthHz: 35,
          costasDisturbanceEnabled: false,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 4 · Costas Loop (Slow Acq. 10 Hz)',
        instruction:
          'Closed-loop Costas I/Q tracking with narrow 10 Hz bandwidth pulls Δf₀ = +15 Hz slowly toward lock; watch Δθ(t) and Δf(t) converge.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-sc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'costas',
          am: 1.0,
          ac: 2.0,
          fm: 80,
          fc: 3000,
          loFrequencyHz: 3015,
          loPhaseDeg: 35,
          costasLoopBandwidthHz: 10,
          costasDisturbanceEnabled: false,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 5 · Costas Disturbance & Reacquisition',
        instruction:
          'Fast 45 Hz loop tracks Δf₀ = +15 Hz, experiences a mid-sweep phase/freq disturbance, temporarily loses lock, and reacquires!',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-sc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'costas',
          am: 1.0,
          ac: 2.0,
          fm: 80,
          fc: 3000,
          loFrequencyHz: 3015,
          loPhaseDeg: 35,
          costasLoopBandwidthHz: 45,
          costasDisturbanceEnabled: true,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
    ],
  },
  {
    id: 'exp-ssb-methods',
    shortTitle: '4. SSB Methods',
    title: 'Experiment 4: SSB Generation Methods (Phase-Shift vs. Filtering)',
    principle:
      'SSB-SC can be generated by Hilbert quadrature cancellation (Phase-Shift Method) or by passing DSB-SC through a steep bandpass filter (Filtering Method). Compare spectral suppression and low-fm filter limitations.',
    steps: [
      {
        label: 'Step 1 · Phase-Shift Method (Hilbert)',
        instruction:
          'Quadrature cancellation suppresses LSB completely (> 50 dB) without requiring a sharp RF filter transition band.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'ssb-sc',
          ssbSideband: 'usb',
          ssbGenerationMethod: 'phasing',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: true,
          am: 1.0,
          ac: 2.0,
          fm: 150,
          fc: 3000,
          loFrequencyHz: 3000,
          loPhaseDeg: 0,
          lpfCutoffHz: 1200,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 2 · Filtering Method (12th-Order BPF)',
        instruction:
          'DSB-SC passes through a 12th-order Butterworth USB BPF. Inspect the dashed |H_SSB(f)| curve overlaid on the FFT spectrum.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'ssb-sc',
          ssbSideband: 'usb',
          ssbGenerationMethod: 'filtering',
          ssbFilterOrder: 6,
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: true,
          am: 1.0,
          ac: 2.0,
          fm: 150,
          fc: 3000,
          loFrequencyHz: 3000,
          loPhaseDeg: 0,
          lpfCutoffHz: 1200,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 3 · Low-fm Stress (8th-Order BPF)',
        instruction:
          'With fm = 40 Hz near fc = 3000 Hz and shallower 8th-order filter, sideband rejection drops noticeably because LSB and USB sit close together!',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'ssb-sc',
          ssbSideband: 'usb',
          ssbGenerationMethod: 'filtering',
          ssbFilterOrder: 4,
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: true,
          am: 1.0,
          ac: 2.0,
          fm: 40,
          fc: 3000,
          loFrequencyHz: 3000,
          loPhaseDeg: 0,
          lpfCutoffHz: 800,
          normalizeCoherentGain: true,
        },
      },
    ],
  },
  {
    id: 'exp-ssb-superhet',
    shortTitle: '5. SSB Coherent IF',
    title: 'Experiment 5: SSB Coherent Reception (Superhet IF & Sync Errors)',
    principle:
      'SSB signals pass through channel → Superheterodyne RF/IF conversion (f_IF = 1000 Hz) → stable IF coherent LO. Unlike DSB-SC, single-tone SSB phase error preserves amplitude while shifting phase, and Δf shifts recovered frequency.',
    steps: [
      {
        label: 'Step 1 · USB via Superhet (Synced IF LO)',
        instruction:
          'USB at fc = 4000 Hz converts to IF (1000 Hz); coherent IF LO at 1000 Hz recovers m(t) with ρ ≈ +1.000.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'ssb-sc',
          ssbSideband: 'usb',
          ssbGenerationMethod: 'phasing',
          pilotEnabled: false,
          receiverArchitecture: 'superheterodyne',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: false,
          am: 1.0,
          ac: 2.0,
          fm: 100,
          fc: 4000,
          receiverTuneHz: 4000,
          ifFrequencyHz: 1000,
          superhetLoTracksTune: true,
          superhetLoFreqHz: 5000,
          ifAgcEnabled: true,
          loFrequencyHz: 1000,
          loPhaseDeg: 0,
          lpfCutoffHz: 750,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 2 · LSB via Superhet (Synced IF LO)',
        instruction:
          'Switch to LSB while keeping identical IF receiver settings; m(t) recovers cleanly at half bandwidth.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'ssb-sc',
          ssbSideband: 'lsb',
          ssbGenerationMethod: 'phasing',
          pilotEnabled: false,
          receiverArchitecture: 'superheterodyne',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: false,
          am: 1.0,
          ac: 2.0,
          fm: 100,
          fc: 4000,
          receiverTuneHz: 4000,
          ifFrequencyHz: 1000,
          superhetLoTracksTune: true,
          superhetLoFreqHz: 5000,
          ifAgcEnabled: true,
          loFrequencyHz: 1000,
          loPhaseDeg: 0,
          lpfCutoffHz: 750,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 3 · IF LO Phase Error (φ = 60°)',
        instruction:
          'At φ = 60°, recovered SSB tone keeps full 1.00 V amplitude (no cos φ null!) but shifts phase by 60°.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'ssb-sc',
          ssbSideband: 'usb',
          ssbGenerationMethod: 'phasing',
          pilotEnabled: false,
          receiverArchitecture: 'superheterodyne',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: false,
          am: 1.0,
          ac: 2.0,
          fm: 100,
          fc: 4000,
          receiverTuneHz: 4000,
          ifFrequencyHz: 1000,
          superhetLoTracksTune: true,
          superhetLoFreqHz: 5000,
          ifAgcEnabled: true,
          loFrequencyHz: 1000,
          loPhaseDeg: 60,
          lpfCutoffHz: 750,
          normalizeCoherentGain: true,
        },
      },
      {
        label: 'Step 4 · IF LO Freq Drift (Δf = +20 Hz)',
        instruction:
          'IF LO shifted to 1020 Hz shifts recovered USB tone frequency (Donald Duck/pitch-shift effect in voice/audio!).',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'ssb-sc',
          ssbSideband: 'usb',
          ssbGenerationMethod: 'phasing',
          pilotEnabled: false,
          receiverArchitecture: 'superheterodyne',
          demodulatorMode: 'coherent',
          carrierRecoveryMode: 'manual',
          loLockedToCarrier: false,
          am: 1.0,
          ac: 2.0,
          fm: 100,
          fc: 4000,
          receiverTuneHz: 4000,
          ifFrequencyHz: 1000,
          superhetLoTracksTune: true,
          superhetLoFreqHz: 5000,
          ifAgcEnabled: true,
          loFrequencyHz: 1020,
          loPhaseDeg: 0,
          lpfCutoffHz: 750,
          normalizeCoherentGain: true,
        },
      },
    ],
  },
  {
    id: 'exp-rc-envelope',
    shortTitle: '6. RC Criterion',
    title: 'Experiment 6: Direct Envelope Detector RC Time-Constant Trade-off',
    principle:
      'For Conventional AM (DSB-FC), the diode-RC detector requires 1/fc ≪ RC ≪ 1/fm and μ ≤ 1. Too-small RC causes carrier ripple; too-large RC causes diagonal clipping.',
    steps: [
      {
        label: 'Step 1 · Small RC (Ripple)',
        instruction:
          'RC = 0.15 ms (< 1/fc): capacitor discharges rapidly between carrier peaks, injecting sawtooth ripple.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-fc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'envelope',
          am: 1.4,
          ac: 2.0,
          fm: 50,
          fc: 3000,
          resistance: 1_500,
          capacitance: 0.1e-6,
          dcRemoval: true,
        },
      },
      {
        label: 'Step 2 · Optimal RC',
        instruction: 'RC = 2.0 ms: cleanly satisfies 1/fc ≪ RC ≤ τ_clip.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-fc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'envelope',
          am: 1.4,
          ac: 2.0,
          fm: 50,
          fc: 3000,
          resistance: 10_000,
          capacitance: 0.2e-6,
          dcRemoval: true,
        },
      },
      {
        label: 'Step 3 · Large RC (Clipping)',
        instruction:
          'RC = 30 ms (> 1/fm): capacitor fails to track falling envelope troughs, producing diagonal clipping.',
        patch: {
          messageSource: 'builtin-tone',
          modulationMode: 'dsb-fc',
          pilotEnabled: false,
          receiverArchitecture: 'direct',
          demodulatorMode: 'envelope',
          am: 1.4,
          ac: 2.0,
          fm: 50,
          fc: 3000,
          resistance: 50_000,
          capacitance: 0.6e-6,
          dcRemoval: true,
        },
      },
    ],
  },
];

interface ExperimentPanelProps {
  params: SimulationParams;
  measurements: SimulationMeasurements;
  onApplyPatch: (patch: Partial<SimulationParams>) => void;
}

export const ExperimentPanel: React.FC<ExperimentPanelProps> = ({
  measurements,
  onApplyPatch,
}) => {
  const [activeExpId, setActiveExpId] = useState<string>(EXPERIMENTS[0].id);
  const [activeStepIdx, setActiveStepIdx] = useState<number>(0);

  const activeExp = EXPERIMENTS.find((e) => e.id === activeExpId) ?? EXPERIMENTS[0];
  const currentStep = activeExp.steps[activeStepIdx] ?? activeExp.steps[0];

  const handleSelectExperiment = (id: string) => {
    setActiveExpId(id);
    setActiveStepIdx(0);
    const found = EXPERIMENTS.find((e) => e.id === id);
    if (found && found.steps[0]) {
      onApplyPatch(found.steps[0].patch);
    }
  };

  const handleSelectStep = (idx: number) => {
    setActiveStepIdx(idx);
    const step = activeExp.steps[idx];
    if (step) onApplyPatch(step.patch);
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Guided Engineering Experiments
          </h2>
          <p className="text-xs text-slate-500">
            Choose a laboratory experiment and click each step to configure transmitter, channel, and receiver parameters automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {EXPERIMENTS.map((exp) => (
            <button
              key={exp.id}
              type="button"
              onClick={() => handleSelectExperiment(exp.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                exp.id === activeExpId
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {exp.shortTitle}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 space-y-3">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-5 space-y-1.5">
            <h3 className="text-sm font-semibold text-slate-900">{activeExp.title}</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {activeExp.principle}
            </p>
          </div>

          <div className="lg:col-span-7 space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {activeExp.steps.map((step, idx) => (
                <button
                  key={step.label}
                  type="button"
                  onClick={() => handleSelectStep(idx)}
                  className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                    idx === activeStepIdx
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {step.label}
                </button>
              ))}
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-700 flex flex-wrap items-center justify-between gap-3">
              <span className="leading-relaxed">{currentStep.instruction}</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-600 shrink-0">
                Live: BW = {measurements.bandwidthHz} Hz · ρ = {measurements.normalizedCorrelation.toFixed(3)} · NRMSE = {measurements.recoveryNrmsePercent.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
