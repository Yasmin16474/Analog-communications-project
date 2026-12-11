import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { CarrierRecoveryPanel } from './components/CarrierRecoveryPanel';
import { Chapter1Lab } from './components/chapter1/Chapter1Lab';
import { ChannelNoiseTab } from './components/ChannelNoiseTab';
import { FmLab } from './components/FmLab';
import { ComparisonPanel } from './components/ComparisonPanel';
import { ControlDeck } from './components/ControlDeck';
import { DetectorSchematic } from './components/DetectorSchematic';
import { ExperimentPanel } from './components/ExperimentPanel';
import { MeasurementsPanel } from './components/MeasurementsPanel';
import { ModulationSelector } from './components/ModulationSelector';
import { PracticalChannelTab } from './components/PracticalChannelTab';
import { SpectrumPlot } from './components/SpectrumPlot';
import { SuperhetPanel } from './components/SuperhetPanel';
import { TheoryPanel } from './components/TheoryPanel';
import { PlotTrace, WaveformPlot } from './components/WaveformPlot';
import {
  DEFAULT_PARAMS,
  processSignalThroughAmChannel,
  runAmSimulation,
} from './dsp/amEngine';
import {
  createWavBlobUrl,
  DEFAULT_MATH_SIGNAL_CONFIG,
  generateMathSignal,
} from './dsp/signalEngine';
import { SignalData } from './dsp/signalTypes';
import { ModulationMode, SimulationParams, SsbSideband } from './dsp/types';

type ActiveSection = 'chapter1' | 'simulator' | 'chapter3' | 'chapter4' | 'channel' | 'comparison' | 'experiments' | 'theory';

export default function App() {
  const [params, setParams] = useState<SimulationParams>(DEFAULT_PARAMS);
  const [activeSection, setActiveSection] = useState<ActiveSection>('simulator');

  const [fmResetKey, setFmResetKey] = useState(0);

  // Shared Chapter 1 signal state (original samples remain untouched by downstream stages)
  const [chapter1Signal, setChapter1Signal] = useState<SignalData>(() =>
    generateMathSignal(DEFAULT_MATH_SIGNAL_CONFIG),
  );
  // Preserved list of uploaded audio / video-audio signals across tab switches
  const [uploadedMediaSignals, setUploadedMediaSignals] = useState<SignalData[]>([]);

  // Oscilloscope time-base state
  const [cyclesVisible, setCyclesVisible] = useState<number>(2);
  const [panOffsetS, setPanOffsetS] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hoverTimeS, setHoverTimeS] = useState<number | null>(null);

  // Trace visibility toggles
  const [showAmEnvelopes, setShowAmEnvelopes] = useState<boolean>(true);
  const [showHilbertOnMsg, setShowHilbertOnMsg] = useState<boolean>(true);
  const [showQuadCarrier, setShowQuadCarrier] = useState<boolean>(false);
  const [showSsbComponents, setShowSsbComponents] = useState<boolean>(false);
  const [showChannelTrace, setShowChannelTrace] = useState<boolean>(false);
  const [showOrigTrace, setShowOrigTrace] = useState<boolean>(true);
  const [showRecTrace, setShowRecTrace] = useState<boolean>(true);
  const [showModOverlayTrace, setShowModOverlayTrace] = useState<boolean>(false);
  const [showIntermediateTrace, setShowIntermediateTrace] = useState<boolean>(false);
  const [showErrorTrace, setShowErrorTrace] = useState<boolean>(false);

  // Full-clip audio/video reconstruction comparison state
  const [originalAudioWavUrl, setOriginalAudioWavUrl] = useState<string | null>(null);
  const [reconstructedAudio, setReconstructedAudio] = useState<{
    wavUrl: string;
    nrmsePercent: number;
    corr: number;
    summary: string;
  } | null>(null);

  const activeMessageFm = useMemo(
    () =>
      params.messageSource === 'chapter1-handoff'
        ? Math.max(1, chapter1Signal.params.frequencyHz)
        : Math.max(1, params.fm),
    [params.messageSource, params.fm, chapter1Signal.params.frequencyHz],
  );

  const activeMessageAm = useMemo(
    () =>
      params.messageSource === 'chapter1-handoff'
        ? Math.max(0.05, chapter1Signal.params.amplitudeV)
        : params.am,
    [params.messageSource, params.am, chapter1Signal.params.amplitudeV],
  );

  const visibleSpanS = useMemo(
    () => Math.max(0.0005, cyclesVisible / activeMessageFm),
    [cyclesVisible, activeMessageFm],
  );

  // Optional live oscilloscope sweep animation
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      lastFrameRef.current = null;
      return;
    }

    const tick = (now: number) => {
      if (lastFrameRef.current !== null) {
        const dtWall = (now - lastFrameRef.current) / 1000;
        const simAdvance = dtWall * (0.35 / activeMessageFm);
        setPanOffsetS((prev) => prev + simAdvance);
      }
      lastFrameRef.current = now;
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, activeMessageFm]);

  const sim = useMemo(
    () => runAmSimulation(params, panOffsetS, visibleSpanS, chapter1Signal),
    [params, panOffsetS, visibleSpanS, chapter1Signal],
  );

  const m = sim.measurements;

  // Prepare original audio playback URL for audio/video-audio handoffs
  useEffect(() => {
    if (
      params.messageSource !== 'chapter1-handoff' ||
      (chapter1Signal.signalType !== 'audio' && chapter1Signal.signalType !== 'video-audio')
    ) {
      setOriginalAudioWavUrl(null);
      return;
    }
    if (chapter1Signal.metadata.audioObjectUrl) {
      setOriginalAudioWavUrl(chapter1Signal.metadata.audioObjectUrl);
      return;
    }
    const maxSamples = Math.min(
      chapter1Signal.samples.length,
      Math.round(chapter1Signal.sampleRateHz * 30),
    );
    const url = createWavBlobUrl(
      chapter1Signal.samples.subarray(0, maxSamples),
      chapter1Signal.sampleRateHz,
    );
    setOriginalAudioWavUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [params.messageSource, chapter1Signal]);

  // Invalidate stale reconstructed audio when parameters or source signal change
  useEffect(() => {
    setReconstructedAudio((prev) => {
      if (prev?.wavUrl) URL.revokeObjectURL(prev.wavUrl);
      return null;
    });
  }, [params, chapter1Signal]);

  const handleReconstructMediaAudio = useCallback(() => {
    const recovered = processSignalThroughAmChannel(chapter1Signal, params);
    const n = recovered.length;
    if (n === 0) return;

    let sumOrig = 0;
    let sumRec = 0;
    for (let i = 0; i < n; i++) {
      sumOrig += chapter1Signal.samples[i];
      sumRec += recovered[i];
    }
    const meanO = sumOrig / n;
    const meanR = sumRec / n;
    let errSq = 0;
    let origSq = 0;
    let cov = 0;
    let varO = 0;
    let varR = 0;
    for (let i = 0; i < n; i++) {
      const o = chapter1Signal.samples[i];
      const r = recovered[i];
      errSq += (r - o) * (r - o);
      origSq += o * o;
      const doVal = o - meanO;
      const drVal = r - meanR;
      cov += doVal * drVal;
      varO += doVal * doVal;
      varR += drVal * drVal;
    }
    const nrmsePercent =
      origSq > 1e-10 ? (Math.sqrt(errSq / n) / Math.sqrt(origSq / n)) * 100 : 0;
    const corrDenom = Math.sqrt(varO * varR);
    const corr = corrDenom > 1e-10 ? cov / corrDenom : 0;

    const wavUrl = createWavBlobUrl(recovered, chapter1Signal.sampleRateHz);
    setReconstructedAudio((prev) => {
      if (prev?.wavUrl) URL.revokeObjectURL(prev.wavUrl);
      return {
        wavUrl,
        nrmsePercent,
        corr,
        summary: `${params.modulationMode.toUpperCase()} · ${
          params.demodulatorMode === 'coherent'
            ? `Coherent (${params.carrierRecoveryMode})`
            : 'Envelope RC'
        } · fc=${params.fc} Hz`,
      };
    });
  }, [chapter1Signal, params]);

  const handleResetAll = useCallback(() => {
    setFmResetKey((k) => k + 1);
    setParams(DEFAULT_PARAMS);
    setCyclesVisible(2);
    setPanOffsetS(0);
    setIsPlaying(false);
    setHoverTimeS(null);
    setShowChannelTrace(false);
    setShowQuadCarrier(false);
    setShowSsbComponents(false);
    setShowErrorTrace(false);
  }, []);

  const registerUploadedMediaIfApplicable = useCallback((signal: SignalData) => {
    if (signal.signalType === 'audio' || signal.signalType === 'video-audio') {
      setUploadedMediaSignals((prev) => {
        const idx = prev.findIndex((s) => s.id === signal.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = signal;
          return next;
        }
        return [signal, ...prev];
      });
    }
  }, []);

  const handleUpdateChapter1Signal = useCallback(
    (signal: SignalData) => {
      setChapter1Signal(signal);
      registerUploadedMediaIfApplicable(signal);
    },
    [registerUploadedMediaIfApplicable],
  );

  const handleSendToCommSystem = useCallback(
    (signal: SignalData) => {
      setChapter1Signal(signal);
      registerUploadedMediaIfApplicable(signal);
    setParams((prev) => {
      const highestW = Math.max(1, signal.params.highestFreqHz);
      const nextFc =
        prev.fc < 4 * highestW
          ? Math.min(50000, Math.max(3000, Math.ceil((highestW * 5) / 500) * 500))
          : prev.fc;
      const isSuper = prev.receiverArchitecture === 'superheterodyne';
      const nextLo = isSuper
        ? prev.ifFrequencyHz
        : Math.abs(prev.loFrequencyHz - prev.fc) < 0.5 || prev.fc !== nextFc
          ? nextFc
          : prev.loFrequencyHz;
      const minLpf = Math.min(8000, Math.max(800, Math.round((highestW * 1.35) / 25) * 25));
      return {
        ...prev,
        messageSource: 'chapter1-handoff',
        fc: nextFc,
        receiverTuneHz: nextFc,
        superhetLoFreqHz: prev.superhetLoTracksTune
          ? nextFc + prev.ifFrequencyHz
          : prev.superhetLoFreqHz,
        loFrequencyHz: nextLo,
        lpfCutoffHz: Math.max(prev.lpfCutoffHz, minLpf),
      };
    });
    setCyclesVisible(2);
    setPanOffsetS(0);
    setHoverTimeS(null);
      setActiveSection('simulator');
    },
    [registerUploadedMediaIfApplicable],
  );

  const handleSelectMode = useCallback((mode: ModulationMode) => {
    setParams((prev) => {
      const targetLo =
        prev.receiverArchitecture === 'superheterodyne' ? prev.ifFrequencyHz : prev.fc;
      return {
        ...prev,
        modulationMode: mode,
        demodulatorMode: mode === 'dsb-fc' ? 'envelope' : 'coherent',
        loFrequencyHz: mode === 'dsb-fc' ? prev.loFrequencyHz : targetLo,
      };
    });
  }, []);

  const handleSelectSideband = useCallback((sb: SsbSideband) => {
    setParams((prev) => ({
      ...prev,
      modulationMode: 'ssb-sc',
      ssbSideband: sb,
      demodulatorMode: 'coherent',
    }));
  }, []);

  const handleZoomWheel = useCallback(
    (factor: number, anchorRatio: number) => {
      const nextCycles = Math.max(0.08, Math.min(8, cyclesVisible * factor));
      const oldSpan = visibleSpanS;
      const newSpan = nextCycles / activeMessageFm;
      const anchorTime = panOffsetS + anchorRatio * oldSpan;
      setPanOffsetS(anchorTime - anchorRatio * newSpan);
      setCyclesVisible(nextCycles);
    },
    [cyclesVisible, visibleSpanS, activeMessageFm, panOffsetS],
  );

  const handlePanDelta = useCallback((deltaS: number) => {
    setPanOffsetS((prev) => prev + deltaS);
  }, []);

  const handleResetZoom = useCallback(() => {
    setCyclesVisible(2);
    setPanOffsetS(0);
  }, []);

  const handleApplyExperimentPatch = useCallback((patch: Partial<SimulationParams>) => {
    setParams((prev) => ({ ...prev, ...patch }));
  }, []);

  // Plot 1: Message signal (+ Hilbert m_hat(t) in SSB-SC mode)
  const messageTraces: PlotTrace[] = useMemo(() => {
    const traces: PlotTrace[] = [
      {
        id: 'msg',
        label: m.usingHandoffSignal ? `m(t) · ${chapter1Signal.label}` : 'm(t)',
        data: sim.message,
        color: '#2563eb',
        lineWidth: 2,
      },
    ];
    if (params.modulationMode === 'ssb-sc' && showHilbertOnMsg) {
      traces.push({
        id: 'msg-hilbert',
        label: 'm̂(t) Hilbert (−90°)',
        data: sim.messageHilbert,
        color: '#7c3aed',
        lineWidth: 1.5,
        dashed: true,
      });
    }
    return traces;
  }, [
    sim.message,
    sim.messageHilbert,
    params.modulationMode,
    showHilbertOnMsg,
    m.usingHandoffSignal,
    chapter1Signal.label,
  ]);

  // Plot 2: Carrier signal (+ optional Quadrature sin carrier for SSB phasing inspection)
  const carrierTraces: PlotTrace[] = useMemo(() => {
    const traces: PlotTrace[] = [
      {
        id: 'car',
        label: 'c(t) = Ac cos(ωct)',
        data: sim.carrier,
        color: '#0d9488',
        lineWidth: 1.35,
      },
    ];
    if (params.modulationMode === 'ssb-sc' && showQuadCarrier) {
      traces.push({
        id: 'car-sin',
        label: 'c_q(t) = Ac sin(ωct)',
        data: sim.carrierSin,
        color: '#9333ea',
        lineWidth: 1.15,
        dashed: true,
        alpha: 0.75,
      });
    }
    return traces;
  }, [sim.carrier, sim.carrierSin, params.modulationMode, showQuadCarrier]);

  // Plot 3: Modulated signal + optional Channel output + SSB internals + envelope curves
  const envColor =
    params.modulationMode === 'dsb-fc' && m.regime === 'over' ? '#dc2626' : '#d97706';
  const channelActive =
    showChannelTrace || params.channelNoiseStdV > 0 || params.channelAttenuation < 0.999;

  const modulatedTraces: PlotTrace[] = useMemo(() => {
    const list: PlotTrace[] = [
      {
        id: 'mod',
        label:
          params.modulationMode === 'dsb-fc'
            ? 's(t) Conventional AM'
            : params.modulationMode === 'dsb-sc'
              ? 's(t) DSB-SC'
              : `s(t) SSB-${params.ssbSideband.toUpperCase()} (${params.ssbGenerationMethod === 'filtering' ? 'Filtered' : 'Phased'})`,
        data: sim.modulatedSignal,
        color: '#4f46e5',
        lineWidth: 1.35,
      },
    ];

    if (params.modulationMode === 'ssb-sc' && showSsbComponents) {
      if (params.ssbGenerationMethod === 'filtering') {
        list.push({
          id: 'ssb-pre-dsb',
          label: 'Pre-Filter DSB-SC',
          data: sim.ssbPreFilterDsbSc,
          color: '#94a3b8',
          lineWidth: 1.15,
          dashed: true,
          alpha: 0.75,
        });
      } else {
        list.push(
          {
            id: 'ssb-i-comp',
            label: 'I: (Ac/2)m(t)cos(ωct)',
            data: sim.ssbInPhaseComp,
            color: '#0d9488',
            lineWidth: 1.1,
            alpha: 0.65,
          },
          {
            id: 'ssb-q-comp',
            label: 'Q: ∓(Ac/2)m̂(t)sin(ωct)',
            data: sim.ssbQuadComp,
            color: '#e11d48',
            lineWidth: 1.1,
            dashed: true,
            alpha: 0.65,
          },
        );
      }
    }

    if (channelActive) {
      list.push({
        id: 'ch-out',
        label: 's_ch(t) Channel Output',
        data: sim.channelSignal,
        color: '#b45309',
        lineWidth: 1.15,
        alpha: 0.72,
      });
    }

    if (showAmEnvelopes) {
      if (params.modulationMode === 'dsb-fc') {
        list.push(
          {
            id: 'env-up',
            label: m.regime === 'over' ? '+|E(t)| Folded Envelope' : '+E(t) Upper Envelope',
            data: sim.upperEnvelope,
            color: envColor,
            lineWidth: 1.8,
            dashed: true,
          },
          {
            id: 'env-low',
            label: m.regime === 'over' ? '−|E(t)| Lower Envelope' : '−E(t) Lower Envelope',
            data: sim.lowerEnvelope,
            color: envColor,
            lineWidth: 1.8,
            dashed: true,
          },
        );
        if (m.regime === 'over') {
          list.push({
            id: 'env-signed',
            label: 'E(t) Signed (Crosses 0)',
            data: sim.signedEnvelope,
            color: '#64748b',
            lineWidth: 1.3,
            dashed: true,
            alpha: 0.75,
          });
        }
      } else if (params.modulationMode === 'dsb-sc') {
        list.push(
          {
            id: 'env-dsb-signed',
            label: 'm(t)·Ac (Sign-Reversing)',
            data: sim.signedEnvelope,
            color: '#d97706',
            lineWidth: 1.6,
            dashed: true,
          },
          {
            id: 'env-dsb-abs-neg',
            label: '−m(t)·Ac',
            data: sim.lowerEnvelope,
            color: '#94a3b8',
            lineWidth: 1.2,
            dashed: true,
            alpha: 0.7,
          },
        );
      } else {
        list.push(
          {
            id: 'env-ssb-up',
            label: '+|sSSB| Envelope',
            data: sim.upperEnvelope,
            color: '#d97706',
            lineWidth: 1.5,
            dashed: true,
          },
          {
            id: 'env-ssb-low',
            label: '−|sSSB| Envelope',
            data: sim.lowerEnvelope,
            color: '#d97706',
            lineWidth: 1.5,
            dashed: true,
          },
        );
      }
    }
    return list;
  }, [
    sim.modulatedSignal,
    sim.ssbPreFilterDsbSc,
    sim.ssbInPhaseComp,
    sim.ssbQuadComp,
    sim.channelSignal,
    sim.upperEnvelope,
    sim.lowerEnvelope,
    sim.signedEnvelope,
    channelActive,
    showAmEnvelopes,
    showSsbComponents,
    params.modulationMode,
    params.ssbSideband,
    params.ssbGenerationMethod,
    m.regime,
    envColor,
  ]);

  // Plot 4: Original vs Recovered Message (+ optional Modulated s(t), Pre-LPF/Raw vC, and Error e(t))
  const comparisonTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'orig-m',
        label: 'Original m(t)',
        data: sim.message,
        color: '#2563eb',
        lineWidth: 2,
        visible: showOrigTrace,
      },
      {
        id: 'rec-m',
        label:
          params.demodulatorMode === 'coherent'
            ? 'Recovered v_rec(t) (Post-LPF)'
            : params.dcRemoval
              ? 'Recovered v_rec(t) (AC)'
              : 'Detector Output vC(t) (with DC)',
        data: sim.recovered,
        color: '#059669',
        lineWidth: 2,
        visible: showRecTrace,
      },
      {
        id: 'err-m',
        label: 'Error e(t) = v_rec − m(t)',
        data: sim.recoveryErrorSignal,
        color: '#dc2626',
        lineWidth: 1.4,
        dashed: true,
        visible: showErrorTrace,
      },
      {
        id: 'mod-overlay',
        label: 'Modulated s(t)',
        data: sim.modulatedSignal,
        color: '#4f46e5',
        lineWidth: 1.0,
        alpha: 0.45,
        visible: showModOverlayTrace,
      },
      {
        id: 'rx-intermediate',
        label:
          params.demodulatorMode === 'coherent'
            ? 'Pre-LPF Mixer v_mix(t)'
            : 'Raw Capacitor vC(t)',
        data: sim.demodulatorIntermediate,
        color: '#d97706',
        lineWidth: 1.2,
        dashed: params.demodulatorMode === 'envelope',
        alpha: params.demodulatorMode === 'coherent' ? 0.55 : 0.9,
        visible: showIntermediateTrace,
      },
    ],
    [
      sim.message,
      sim.recovered,
      sim.recoveryErrorSignal,
      sim.modulatedSignal,
      sim.demodulatorIntermediate,
      showOrigTrace,
      showRecTrace,
      showErrorTrace,
      showModOverlayTrace,
      showIntermediateTrace,
      params.demodulatorMode,
      params.dcRemoval,
    ],
  );

  const messageYBound = Math.max(0.5, activeMessageAm * 1.28, params.ac * 0.45);
  const modulatedYBound = Math.max(
    1.0,
    (params.modulationMode === 'dsb-fc'
      ? m.envelopeMaxTheoryV
      : params.modulationMode === 'dsb-sc'
        ? activeMessageAm * params.ac
        : 0.5 * activeMessageAm * params.ac) *
      1.18 +
      (m.pilotEnabled ? params.pilotAmplitudeV : 0) +
      params.channelNoiseStdV * 2.5,
  );

  const modulatedBanner = useMemo(() => {
    if (params.modulationMode === 'dsb-fc') {
      if (m.regime === 'over') {
        return {
          tone: 'danger' as const,
          text: `Over-modulation (μ = ${m.mu.toFixed(2)} > 1): E(t) dips to ${m.envelopeMinTheoryV.toFixed(2)} V (< 0), inverting carrier phase by 180° and distorting envelope detection.`,
        };
      }
      if (m.regime === 'critical') {
        return {
          tone: 'warn' as const,
          text: `100% Modulation (μ = ${m.mu.toFixed(2)}): Envelope troughs touch 0.00 V without phase reversal (Emax = ${m.envelopeMaxTheoryV.toFixed(2)} V).`,
        };
      }
      if (m.regime === 'unmodulated') {
        return {
          tone: 'neutral' as const,
          text: `Unmodulated Carrier (μ = 0.00): s(t) equals constant-amplitude carrier Ac cos(2πfct).`,
        };
      }
      return undefined;
    }

    if (params.modulationMode === 'dsb-sc') {
      return {
        tone: 'neutral' as const,
        text: m.pilotEnabled
          ? `DSB-SC + TX Pilot (${params.pilotAmplitudeV.toFixed(2)} V at fc): Symmetric sidebands with low-level pilot tone for receiver PLL synchronization.`
          : 'DSB-SC Phase Reversals: The envelope m(t)·Ac crosses zero twice per message period with 180° carrier phase flips. Ordinary envelope detection cannot recover sign.',
      };
    }

    return {
      tone: 'neutral' as const,
      text: `SSB-SC (${params.ssbSideband.toUpperCase()} · ${
        params.ssbGenerationMethod === 'filtering'
          ? `${params.ssbFilterOrder * 2}th-Order Bandpass Filter`
          : 'Hilbert Phase-Shift'
      }): Sideband suppression = ${m.ssbSidebandSuppressionDb.toFixed(1)} dB · BW = ${m.bandwidthHz.toFixed(0)} Hz${
        m.pilotEnabled ? ` · +Pilot (${params.pilotAmplitudeV.toFixed(2)} V)` : ''
      }.`,
    };
  }, [
    params.modulationMode,
    params.ssbSideband,
    params.ssbGenerationMethod,
    params.ssbFilterOrder,
    params.pilotAmplitudeV,
    m.regime,
    m.mu,
    m.envelopeMinTheoryV,
    m.envelopeMaxTheoryV,
    m.pilotEnabled,
    m.ssbSidebandSuppressionDb,
    m.bandwidthHz,
  ]);

  const showAutoYInComparison =
    showIntermediateTrace ||
    showModOverlayTrace ||
    showErrorTrace ||
    m.usingHandoffSignal ||
    params.channelNoiseStdV > 0 ||
    (params.demodulatorMode === 'envelope' && !params.dcRemoval) ||
    (params.demodulatorMode === 'coherent' && !params.normalizeCoherentGain);

  const isMediaHandoff =
    m.usingHandoffSignal &&
    (chapter1Signal.signalType === 'audio' || chapter1Signal.signalType === 'video-audio');

  const navTabs = [
    { id: 'chapter1', label: 'Ch 1 · Signals' },
    { id: 'simulator', label: 'Ch 2 · AM Lab' },
    { id: 'chapter3', label: 'Ch 3 · Angle Mod' },
    { id: 'chapter4', label: 'Ch 4 · Channel & Noise' },
    { id: 'channel', label: 'Practical Channel Effects' },
    { id: 'comparison', label: 'Comparison' },
    { id: 'experiments', label: 'Experiments' },
    { id: 'theory', label: 'Theory' },
  ] as const;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-6 py-3 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setActiveSection('simulator')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            AM Communication Lab
          </button>

          <nav className="hidden md:flex items-center gap-4 lg:gap-5 text-sm font-medium text-slate-600">
            {navTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer pb-0.5 ${
                  activeSection === tab.id
                    ? 'text-slate-900 border-b-2 border-blue-600'
                    : 'hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleResetAll}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Reset Lab
            </button>
          </div>
        </div>
      </header>

      {/* Mobile section nav */}
      <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-3 text-xs font-medium overflow-x-auto">
        {navTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveSection(tab.id)}
            className={`whitespace-nowrap shrink-0 px-2.5 py-1 rounded ${
              activeSection === tab.id ? 'bg-slate-900 text-white' : 'text-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
        {activeSection === 'chapter1' ? (
          <Chapter1Lab
            activeSignal={chapter1Signal}
            onUpdateActiveSignal={handleUpdateChapter1Signal}
            onSendToCommSystem={handleSendToCommSystem}
            commSystemOutput={sim}
            isSignalConnectedToComm={params.messageSource === 'chapter1-handoff'}
          />
        ) : activeSection === 'chapter3' ? (
          <FmLab
            key={fmResetKey}
            chapter2Signals={{
              am: activeMessageAm,
              fm: activeMessageFm,
              ac: params.ac,
              fc: params.fc,
            }}
          />
        ) : activeSection === 'chapter4' ? (
          <ChannelNoiseTab
            key={fmResetKey}
            chapter2Params={params}
            handoffSignal={chapter1Signal}
          />
        ) : activeSection === 'channel' ? (
          <PracticalChannelTab
            params={params}
            onChangeParams={setParams}
            sim={sim}
            chapter1Signal={chapter1Signal}
            uploadedMediaSignals={uploadedMediaSignals}
            onUpdateChapter1Signal={handleUpdateChapter1Signal}
            onSwitchToChapter1={() => setActiveSection('chapter1')}
            onSelectMode={handleSelectMode}
            onSelectSideband={handleSelectSideband}
            cyclesVisible={cyclesVisible}
            isPlaying={isPlaying}
            onTogglePlay={() => setIsPlaying((p) => !p)}
            hoverTimeS={hoverTimeS}
            onHoverTimeChange={setHoverTimeS}
            onZoomWheel={handleZoomWheel}
            onPanDelta={handlePanDelta}
            onResetZoom={handleResetZoom}
            panOffsetS={panOffsetS}
            visibleSpanS={visibleSpanS}
          />
        ) : activeSection === 'theory' ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h1 className="text-xl font-semibold text-slate-900">
                  Theory & Mathematical Equations
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Signal Transformations, Conventional AM, DSB-SC, SSB-SC (Phasing & Filtering), Carrier Recovery Loops, and Superheterodyne Reception.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSection('simulator')}
                className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Return to Simulator
              </button>
            </div>
            <TheoryPanel />
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row gap-5 items-start">
            {/* Left Column: Signal & Receiver Controls */}
            <div className="w-full lg:w-[345px] xl:w-[360px] shrink-0 lg:sticky lg:top-[68px]">
              <ControlDeck
                params={params}
                measurements={m}
                handoffSignal={chapter1Signal}
                onChangeParams={setParams}
                onReset={handleResetAll}
                onSwitchToChapter1={() => setActiveSection('chapter1')}
              />
            </div>

            {/* Right Main Laboratory Stage */}
            <div className="flex-1 min-w-0 w-full space-y-4">
              {/* Modulation Selection & Transmitter Stage */}
              <ModulationSelector
                params={params}
                measurements={m}
                onSelectMode={handleSelectMode}
                onSelectSideband={handleSelectSideband}
                onChangeParams={setParams}
              />

              {/* Guided Experiments Panel when Experiments mode active */}
              {activeSection === 'experiments' && (
                <ExperimentPanel
                  params={params}
                  measurements={m}
                  onApplyPatch={handleApplyExperimentPatch}
                />
              )}

              {/* Interactive Comparison Lab prioritized near top when Comparison tab active */}
              {activeSection === 'comparison' && (
                <ComparisonPanel
                  params={params}
                  measurements={m}
                  onSelectMode={handleSelectMode}
                />
              )}

              {/* Oscilloscope Toolbar */}
              <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                      isPlaying
                        ? 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700'
                        : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                    }`}
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {isPlaying ? 'Pause Sweep' : 'Run Sweep'}
                  </button>

                  <div className="flex items-center border border-slate-200 rounded overflow-hidden">
                    <button
                      type="button"
                      onClick={() => handleZoomWheel(0.7, 0.5)}
                      className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 border-r border-slate-200 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                      Zoom In
                    </button>
                    <button
                      type="button"
                      onClick={() => handleZoomWheel(1.4, 0.5)}
                      className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 border-r border-slate-200 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                      Zoom Out
                    </button>
                    <button
                      type="button"
                      onClick={handleResetZoom}
                      className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 ml-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showAmEnvelopes}
                      onChange={(e) => setShowAmEnvelopes(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 cursor-pointer"
                    />
                    <span>Show Envelope</span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 ml-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={channelActive}
                      onChange={(e) => setShowChannelTrace(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 cursor-pointer"
                    />
                    <span>Show Channel s_ch(t)</span>
                  </label>

                  {params.modulationMode === 'ssb-sc' && (
                    <>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 ml-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showHilbertOnMsg}
                          onChange={(e) => setShowHilbertOnMsg(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 cursor-pointer"
                        />
                        <span>Hilbert m̂(t)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 ml-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showQuadCarrier}
                          onChange={(e) => setShowQuadCarrier(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 cursor-pointer"
                        />
                        <span>Quad sin(ωct)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 ml-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showSsbComponents}
                          onChange={(e) => setShowSsbComponents(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 cursor-pointer"
                        />
                        <span>
                          {params.ssbGenerationMethod === 'filtering'
                            ? 'Pre-Filter DSB-SC'
                            : 'SSB I/Q Components'}
                        </span>
                      </label>
                    </>
                  )}
                </div>

                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  Window: {(sim.tStart * 1000).toFixed(2)} → {(sim.tEnd * 1000).toFixed(2)} ms ·{' '}
                  {cyclesVisible.toFixed(2)} msg cycles · fs = {(sim.sampleRateHz / 1000).toFixed(1)} kHz
                </div>
              </div>

              {/* Time-Domain Visualization (Plots 1–3) */}
              <div className="space-y-3">
                <WaveformPlot
                  title="Plot 1 · Message Signal"
                  equation={
                    m.usingHandoffSignal
                      ? `Ch. 1 Handoff · ${chapter1Signal.label}`
                      : params.modulationMode === 'ssb-sc' && showHilbertOnMsg
                        ? 'm(t) = Am cos(2πfmt) & Hilbert m̂(t)'
                        : 'm(t) = Am cos(2πfmt)'
                  }
                  rightSummary={
                    m.usingHandoffSignal
                      ? `W = ${m.messageBandwidthHz.toFixed(0)} Hz · Peak = ${activeMessageAm.toFixed(2)} V`
                      : `fm = ${params.fm} Hz · Am = ${params.am.toFixed(2)} V`
                  }
                  time={sim.time}
                  tStart={sim.tStart}
                  tEnd={sim.tEnd}
                  traces={messageTraces}
                  fixedYRange={m.usingHandoffSignal ? undefined : [-messageYBound, messageYBound]}
                  hoverTimeS={hoverTimeS}
                  onHoverTimeChange={setHoverTimeS}
                  onZoomWheel={handleZoomWheel}
                  onPanDelta={handlePanDelta}
                  onResetZoom={handleResetZoom}
                  height={165}
                />

                <WaveformPlot
                  title="Plot 2 · Carrier Reference Signal"
                  equation={
                    params.modulationMode === 'ssb-sc' && showQuadCarrier
                      ? 'c(t) = Ac cos(2πfct) & Ac sin(2πfct)'
                      : 'c(t) = Ac cos(2πfct)'
                  }
                  rightSummary={`fc = ${params.fc} Hz · Ac = ${params.ac.toFixed(2)} V · ${m.carrierToMessageRatio.toFixed(1)}× W`}
                  time={sim.time}
                  tStart={sim.tStart}
                  tEnd={sim.tEnd}
                  traces={carrierTraces}
                  fixedYRange={[-params.ac * 1.25, params.ac * 1.25]}
                  hoverTimeS={hoverTimeS}
                  onHoverTimeChange={setHoverTimeS}
                  onZoomWheel={handleZoomWheel}
                  onPanDelta={handlePanDelta}
                  onResetZoom={handleResetZoom}
                  height={155}
                />

                <WaveformPlot
                  title={
                    params.modulationMode === 'dsb-fc'
                      ? 'Plot 3 · Conventional AM (DSB-FC) & Channel Signal'
                      : params.modulationMode === 'dsb-sc'
                        ? 'Plot 3 · DSB-SC Modulated & Channel Signal'
                        : `Plot 3 · SSB-SC (${params.ssbSideband.toUpperCase()}) & Channel Signal`
                  }
                  equation={
                    params.modulationMode === 'dsb-fc'
                      ? 's(t) = Ac[1 + m(t)/Ac]cos(2πfct) · s_ch = αs(t) + n(t)'
                      : params.modulationMode === 'dsb-sc'
                        ? 's(t) = m(t)·Ac cos(2πfct) · s_ch = αs(t) + n(t)'
                        : params.ssbGenerationMethod === 'filtering'
                          ? `s_${params.ssbSideband.toUpperCase()}(t) = BPF{ m(t)·Ac cos(ωct) }`
                          : params.ssbSideband === 'usb'
                            ? 'sUSB(t) = (Ac/2)[m(t)cos(ωct) − m̂(t)sin(ωct)]'
                            : 'sLSB(t) = (Ac/2)[m(t)cos(ωct) + m̂(t)sin(ωct)]'
                  }
                  rightSummary={
                    params.modulationMode === 'dsb-fc'
                      ? `μ = ${m.mu.toFixed(2)} · Emax = ${m.envelopeMaxTheoryV.toFixed(2)} V · α = ${params.channelAttenuation.toFixed(2)}`
                      : `Peak = ${m.envelopeMaxTheoryV.toFixed(2)} V · α = ${params.channelAttenuation.toFixed(2)}`
                  }
                  time={sim.time}
                  tStart={sim.tStart}
                  tEnd={sim.tEnd}
                  traces={modulatedTraces}
                  fixedYRange={[-modulatedYBound, modulatedYBound]}
                  hoverTimeS={hoverTimeS}
                  onHoverTimeChange={setHoverTimeS}
                  onZoomWheel={handleZoomWheel}
                  onPanDelta={handlePanDelta}
                  onResetZoom={handleResetZoom}
                  height={225}
                  annotationBanner={modulatedBanner}
                />
              </div>

              {/* Frequency-Domain FFT Visualization */}
              <SpectrumPlot
                fc={params.fc}
                fm={activeMessageFm}
                fftFrequenciesHz={sim.fftFrequenciesHz}
                fftMagnitudesV={sim.fftMagnitudesV}
                fftResolutionHz={sim.fftResolutionHz}
                measurements={m}
                ssbFilterFreqsHz={sim.ssbFilterFreqsHz}
                ssbFilterMagResponse={sim.ssbFilterMagResponse}
              />

              {/* Superheterodyne Receiver Stages (when Superheterodyne architecture selected) */}
              {params.receiverArchitecture === 'superheterodyne' && (
                <SuperhetPanel
                  params={params}
                  sim={sim}
                  hoverTimeS={hoverTimeS}
                  onHoverTimeChange={setHoverTimeS}
                  onZoomWheel={handleZoomWheel}
                  onPanDelta={handlePanDelta}
                  onResetZoom={handleResetZoom}
                />
              )}

              {/* Receiver / Demodulator Stage */}
              <DetectorSchematic
                params={params}
                measurements={m}
                onSwitchToCoherent={() =>
                  setParams((prev) => ({
                    ...prev,
                    demodulatorMode: 'coherent',
                    loFrequencyHz:
                      prev.receiverArchitecture === 'superheterodyne'
                        ? prev.ifFrequencyHz
                        : prev.fc,
                  }))
                }
              />

              {/* Coherent Synchronization & Carrier Recovery Workbench */}
              {params.demodulatorMode === 'coherent' && (
                <CarrierRecoveryPanel
                  params={params}
                  sim={sim}
                  hoverTimeS={hoverTimeS}
                  onHoverTimeChange={setHoverTimeS}
                  onZoomWheel={handleZoomWheel}
                  onPanDelta={handlePanDelta}
                  onResetZoom={handleResetZoom}
                  onChangeParams={setParams}
                />
              )}

              {/* Original vs. Recovered Signal Comparison */}
              <div className="space-y-2">
                <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3.5 text-xs">
                    <span className="font-semibold text-slate-900">Comparison Traces:</span>
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showOrigTrace}
                        onChange={(e) => setShowOrigTrace(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                      />
                      <span>Original m(t)</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showRecTrace}
                        onChange={(e) => setShowRecTrace(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                      />
                      <span>Recovered Signal</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showErrorTrace}
                        onChange={(e) => setShowErrorTrace(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                      />
                      <span>Error e(t)</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showModOverlayTrace}
                        onChange={(e) => setShowModOverlayTrace(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                      />
                      <span>Modulated s(t)</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showIntermediateTrace}
                        onChange={(e) => setShowIntermediateTrace(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                      />
                      <span>
                        {params.demodulatorMode === 'coherent'
                          ? 'Pre-LPF Mixer v_mix(t)'
                          : 'Raw Diode-RC vC(t)'}
                      </span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs font-mono tabular-nums text-slate-700">
                    <span>Orig: {activeMessageAm.toFixed(2)} V</span>
                    <span>Rec: {m.recoveredAmplitudeV.toFixed(2)} V</span>
                    <span>MSE: {m.recoveryMseV2.toFixed(4)} V²</span>
                    <span>
                      Corr ρ: {m.normalizedCorrelation >= 0 ? '+' : ''}
                      {m.normalizedCorrelation.toFixed(3)}
                    </span>
                    <span
                      className={
                        m.recoveryNrmsePercent > 15
                          ? 'text-rose-700 font-semibold'
                          : m.recoveryNrmsePercent > 6
                            ? 'text-amber-700 font-semibold'
                            : 'text-emerald-700 font-semibold'
                      }
                    >
                      Error: {m.recoveryNrmsePercent.toFixed(1)}%
                    </span>
                  </div>
                </div>

                <WaveformPlot
                  title="Plot 4 · Original vs. Recovered Message Signal"
                  equation={
                    params.demodulatorMode === 'coherent'
                      ? `m(t) vs. LPF{ ${
                          params.receiverArchitecture === 'superheterodyne' ? 's_IF(t)' : 's_ch(t)'
                        } · 2cos(θ_LO(t)) }`
                      : params.dcRemoval
                        ? 'm(t) vs. [vC(t) − DC Offset]'
                        : 'm(t) vs. Raw Diode-RC vC(t)'
                  }
                  rightSummary={`Δφ = ${m.recoveredFundamentalPhaseDeg.toFixed(1)}° · ρ = ${m.normalizedCorrelation.toFixed(3)} · NRMSE = ${m.recoveryNrmsePercent.toFixed(1)}%`}
                  time={sim.time}
                  tStart={sim.tStart}
                  tEnd={sim.tEnd}
                  traces={comparisonTraces}
                  fixedYRange={showAutoYInComparison ? undefined : [-messageYBound, messageYBound]}
                  hoverTimeS={hoverTimeS}
                  onHoverTimeChange={setHoverTimeS}
                  onZoomWheel={handleZoomWheel}
                  onPanDelta={handlePanDelta}
                  onResetZoom={handleResetZoom}
                  height={220}
                />
              </div>

              {/* Audio & Video Media Comparison when an Audio or Video Track is Handed Off */}
              {isMediaHandoff && (
                <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Original vs. Reconstructed Media Comparison
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Compare the preserved Chapter 1 audio/video clip against audio recovered from the AM channel.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleReconstructMediaAudio}
                      className="px-3.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded cursor-pointer whitespace-nowrap"
                    >
                      Process & Reconstruct Full Audio
                    </button>
                  </div>

                  <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-800">
                        Original Preserved Source ({chapter1Signal.durationS.toFixed(2)} s)
                      </div>
                      {chapter1Signal.metadata.videoObjectUrl && (
                        <video
                          src={chapter1Signal.metadata.videoObjectUrl}
                          controls
                          className="w-full rounded border border-slate-200 bg-black max-h-44"
                        />
                      )}
                      {originalAudioWavUrl && (
                        <audio src={originalAudioWavUrl} controls className="w-full" />
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-800">
                        AM Demodulated Output Audio
                      </div>
                      {reconstructedAudio ? (
                        <div className="space-y-2">
                          <audio src={reconstructedAudio.wavUrl} controls className="w-full" />
                          <div className="text-[11px] font-mono text-slate-600 tabular-nums">
                            {reconstructedAudio.summary} · Full-Clip Corr ρ ={' '}
                            {reconstructedAudio.corr.toFixed(3)} · NRMSE ={' '}
                            {reconstructedAudio.nrmsePercent.toFixed(1)}%
                          </div>
                        </div>
                      ) : (
                        <div className="p-4 rounded border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-600">
                          Click &ldquo;Process & Reconstruct Full Audio&rdquo; to modulate, pass through the active channel (α ={' '}
                          {params.channelAttenuation.toFixed(2)}, σ = {params.channelNoiseStdV.toFixed(2)} V), and demodulate the full audio buffer.
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              )}

              {/* Bandwidth & Power Analysis + Measurements */}
              <div id="measurements" className="space-y-4 pt-1">
                <MeasurementsPanel params={params} measurements={m} />
              </div>

              {/* Modulation Comparison Laboratory at bottom in Simulator/Experiments view */}
              {activeSection !== 'comparison' && (
                <ComparisonPanel
                  params={params}
                  measurements={m}
                  onSelectMode={handleSelectMode}
                />
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
