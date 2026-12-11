import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileAudio,
  FileVideo,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  applyMediaSampling,
  DEFAULT_MEDIA_SAMPLING_CONFIG,
} from '../../dsp/samplingEngine';
import {
  computeSignalStats,
  createWavBlobUrl,
  decodeAudioFile,
  DEFAULT_MATH_SIGNAL_CONFIG,
  generateMathSignal,
  processVideoUpload,
} from '../../dsp/signalEngine';
import {
  MathSignalConfig,
  MediaSamplingConfig,
  SignalData,
} from '../../dsp/signalTypes';
import {
  analyzeChapter1Signal,
  TRANSFORMATION_REGISTRY,
  TransformationId,
} from '../../dsp/transformations';
import { SimulationOutput } from '../../dsp/types';
import { PlotTrace, WaveformPlot } from '../WaveformPlot';
import { FourierSpectrumPlot } from './FourierSpectrumPlot';
import { PhasorPlot } from './PhasorPlot';
import { QuadraturePlot } from './QuadraturePlot';
import { WaterfallPlot } from './WaterfallPlot';

interface Chapter1LabProps {
  activeSignal: SignalData;
  onUpdateActiveSignal: (signal: SignalData) => void;
  onSendToCommSystem: (signal: SignalData) => void;
  commSystemOutput: SimulationOutput | null;
  isSignalConnectedToComm: boolean;
}

export const Chapter1Lab: React.FC<Chapter1LabProps> = ({
  activeSignal,
  onUpdateActiveSignal,
  onSendToCommSystem,
  commSystemOutput,
  isSignalConnectedToComm,
}) => {
  const [sourceTab, setSourceTab] = useState<'math' | 'audio' | 'video'>('math');
  const [mathConfig, setMathConfig] = useState<MathSignalConfig>(DEFAULT_MATH_SIGNAL_CONFIG);

  // Uploaded media state (raw source buffers remain unmodified)
  const [rawAudioSignal, setRawAudioSignal] = useState<SignalData | null>(null);
  const [uploadedVideo, setUploadedVideo] = useState<{
    videoUrl: string;
    durationS: number;
    fileName: string;
    fileFormat: string;
    hasAudio: boolean;
    audioSignal: SignalData | null;
  } | null>(null);
  const [mediaSamplingConfig, setMediaSamplingConfig] = useState<MediaSamplingConfig>(
    DEFAULT_MEDIA_SAMPLING_CONFIG,
  );
  const [mediaStatus, setMediaStatus] = useState<{
    kind: 'idle' | 'loading' | 'ok' | 'error';
    text: string;
  }>({ kind: 'idle', text: '' });

  // Exploration & transform state
  const [activeTransformId, setActiveTransformId] = useState<TransformationId>('hilbert');
  const [compareMode, setCompareMode] = useState<'hilbert' | 'processed' | 'comm-recovered'>('hilbert');
  const [showPhaseSpectrum, setShowPhaseSpectrum] = useState<boolean>(true);
  const [stftWindowSize, setStftWindowSize] = useState<number>(256);
  const [maxFreqDisplayHz, setMaxFreqDisplayHz] = useState<number>(250);

  // Time exploration zoom & pan across activeSignal
  const [viewStartS, setViewStartS] = useState<number>(0);
  const [viewSpanS, setViewSpanS] = useState<number>(0.1);
  const [hoverTimeS, setHoverTimeS] = useState<number | null>(null);

  // Phasor rotation preview
  const [phasorAnimate, setPhasorAnimate] = useState<boolean>(false);
  const [phasorTimeS, setPhasorTimeS] = useState<number>(0);

  // Audio playback
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState<boolean>(false);
  const [playableWavUrl, setPlayableWavUrl] = useState<string | null>(null);

  // Keep mathematical signal synced when mathConfig changes in 'math' tab
  const updateMathConfig = useCallback(
    (next: MathSignalConfig) => {
      setSourceTab('math');
      const sig = generateMathSignal(next);
      setMathConfig({ ...next, sampleRateHz: sig.sampleRateHz });
      onUpdateActiveSignal(sig);
      setViewStartS(0);
      setViewSpanS(Math.min(sig.durationS, Math.max(0.02, 4 / Math.max(1, next.frequencyHz))));
      setMaxFreqDisplayHz(Math.max(50, sig.sampleRateHz / 2));
    },
    [onUpdateActiveSignal],
  );

  // Apply Automatic or Manual Nyquist sampling policy to preserved Audio/Video source
  const updateMediaSamplingConfig = useCallback(
    (nextCfg: MediaSamplingConfig, targetTab?: 'audio' | 'video') => {
      setMediaSamplingConfig(nextCfg);
      const tab = targetTab ?? sourceTab;
      const rawSrc =
        tab === 'video' ? uploadedVideo?.audioSignal ?? null : rawAudioSignal;
      if (!rawSrc) return;
      const processed = applyMediaSampling(rawSrc, nextCfg);
      onUpdateActiveSignal(processed);
      setMaxFreqDisplayHz(Math.max(50, Math.min(processed.sampleRateHz / 2, 8000)));
    },
    [sourceTab, uploadedVideo, rawAudioSignal, onUpdateActiveSignal],
  );

  // Generate playable WAV URL whenever activeSignal changes
  useEffect(() => {
    const url =
      activeSignal.metadata.audioObjectUrl ??
      createWavBlobUrl(
        activeSignal.samples.subarray(
          0,
          Math.min(activeSignal.samples.length, Math.round(activeSignal.sampleRateHz * 30)),
        ),
        activeSignal.sampleRateHz,
      );
    setPlayableWavUrl(url);
    setIsPlayingAudio(false);
    return () => {
      if (!activeSignal.metadata.audioObjectUrl && url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [activeSignal]);

  // Phasor rotation animation loop
  useEffect(() => {
    if (!phasorAnimate) return;
    let raf = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      if (last !== null) {
        const dt = (now - last) / 1000;
        // Slow visual rotation (~0.025 cycles per second of real wall time)
        setPhasorTimeS((prev) => prev + dt * 0.008);
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phasorAnimate]);

  const stats = useMemo(() => computeSignalStats(activeSignal), [activeSignal]);

  const analysis = useMemo(
    () => analyzeChapter1Signal(activeSignal, activeTransformId, stftWindowSize),
    [activeSignal, activeTransformId, stftWindowSize],
  );

  // Slice visible window for Plot 1 (Signal Exploration) and Transform plots
  const visibleWindow = useMemo(() => {
    const totalDur = Math.max(1e-4, activeSignal.durationS);
    const clampedStart = Math.max(0, Math.min(totalDur - 1e-4, viewStartS));
    const clampedSpan = Math.max(1e-4, Math.min(totalDur - clampedStart, viewSpanS));
    const fs = activeSignal.sampleRateHz;

    const i0 = Math.max(0, Math.floor(clampedStart * fs));
    const i1 = Math.min(activeSignal.samples.length, Math.ceil((clampedStart + clampedSpan) * fs));
    const count = Math.max(2, i1 - i0);

    const time = new Float64Array(count);
    const orig = new Float64Array(count);
    const hilb = new Float64Array(count);
    const env = new Float64Array(count);
    const proc = new Float64Array(count);

    for (let k = 0; k < count; k++) {
      const idx = i0 + k;
      time[k] = idx / fs;
      orig[k] = activeSignal.samples[idx] ?? 0;
      hilb[k] = idx < analysis.hilbertSamples.length ? analysis.hilbertSamples[idx] : 0;
      env[k] = idx < analysis.analyticEnvelope.length ? analysis.analyticEnvelope[idx] : 0;
      proc[k] =
        idx < analysis.activeTransform.outputSamples.length
          ? analysis.activeTransform.outputSamples[idx]
          : 0;
    }

    return {
      time,
      orig,
      hilb,
      env,
      proc,
      tStart: i0 / fs,
      tEnd: (i0 + count - 1) / fs,
    };
  }, [activeSignal, viewStartS, viewSpanS, analysis]);

  const handleZoom = useCallback(
    (factor: number, anchorRatio = 0.5) => {
      const totalDur = activeSignal.durationS;
      const nextSpan = Math.max(0.002, Math.min(totalDur, viewSpanS * factor));
      const anchorT = viewStartS + anchorRatio * viewSpanS;
      const nextStart = Math.max(0, Math.min(totalDur - nextSpan, anchorT - anchorRatio * nextSpan));
      setViewStartS(nextStart);
      setViewSpanS(nextSpan);
    },
    [activeSignal.durationS, viewSpanS, viewStartS],
  );

  const handlePan = useCallback(
    (deltaS: number) => {
      const totalDur = activeSignal.durationS;
      setViewStartS((prev) => Math.max(0, Math.min(totalDur - viewSpanS, prev + deltaS)));
    },
    [activeSignal.durationS, viewSpanS],
  );

  const handleResetExploration = useCallback(() => {
    setViewStartS(0);
    setViewSpanS(Math.min(activeSignal.durationS, 0.25));
    setHoverTimeS(null);
  }, [activeSignal.durationS]);

  const handleResetChapter1 = useCallback(() => {
    setMathConfig(DEFAULT_MATH_SIGNAL_CONFIG);
    setMediaSamplingConfig(DEFAULT_MEDIA_SAMPLING_CONFIG);
    setSourceTab('math');
    const fresh = generateMathSignal(DEFAULT_MATH_SIGNAL_CONFIG);
    onUpdateActiveSignal(fresh);
    setViewStartS(0);
    setViewSpanS(fresh.durationS);
    setMaxFreqDisplayHz(Math.max(50, fresh.sampleRateHz / 2));
    setMediaStatus({ kind: 'idle', text: '' });
  }, [onUpdateActiveSignal]);

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaStatus({ kind: 'loading', text: `Decoding ${file.name}...` });
    try {
      const decoded = await decodeAudioFile(file);
      const initCfg: MediaSamplingConfig = {
        samplingMode: 'auto',
        manualSampleRateHz: decoded.sampleRateHz,
        useCustomRequiredBandwidth: false,
        customRequiredBandwidthHz: decoded.samplingInfo.estimatedMaxFreqHz,
        applyAntiAliasingOnDownsample: true,
      };
      setRawAudioSignal(decoded);
      setMediaSamplingConfig(initCfg);
      const processed = applyMediaSampling(decoded, initCfg);
      onUpdateActiveSignal(processed);
      setSourceTab('audio');
      setViewStartS(0);
      setViewSpanS(Math.min(processed.durationS, 0.25));
      setMaxFreqDisplayHz(Math.max(50, Math.min(processed.sampleRateHz / 2, 8000)));
      setMediaStatus({
        kind: 'ok',
        text: `Loaded ${file.name} (${processed.durationS.toFixed(2)} s · orig fs = ${decoded.sampleRateHz.toLocaleString()} Hz · est BW = ${decoded.samplingInfo.estimatedMaxFreqHz.toLocaleString()} Hz)`,
      });
    } catch (err) {
      setMediaStatus({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to decode audio file.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaStatus({ kind: 'loading', text: `Validating and extracting audio from ${file.name}...` });
    try {
      const res = await processVideoUpload(file);
      setUploadedVideo((prev) => {
        if (prev?.videoUrl) URL.revokeObjectURL(prev.videoUrl);
        return res;
      });
      setSourceTab('video');
      if (res.audioSignal) {
        const initCfg: MediaSamplingConfig = {
          samplingMode: 'auto',
          manualSampleRateHz: res.audioSignal.sampleRateHz,
          useCustomRequiredBandwidth: false,
          customRequiredBandwidthHz: res.audioSignal.samplingInfo.estimatedMaxFreqHz,
          applyAntiAliasingOnDownsample: true,
        };
        setMediaSamplingConfig(initCfg);
        const processed = applyMediaSampling(res.audioSignal, initCfg);
        onUpdateActiveSignal(processed);
        setViewStartS(0);
        setViewSpanS(Math.min(processed.durationS, 0.25));
        setMaxFreqDisplayHz(Math.max(50, Math.min(processed.sampleRateHz / 2, 8000)));
        setMediaStatus({
          kind: 'ok',
          text: `Loaded ${res.fileName} (${res.durationS.toFixed(1)} s) and extracted audio track (fs = ${res.audioSignal.sampleRateHz.toLocaleString()} Hz, est BW = ${res.audioSignal.samplingInfo.estimatedMaxFreqHz.toLocaleString()} Hz).`,
        });
      } else {
        setMediaStatus({
          kind: 'ok',
          text: `Loaded ${res.fileName} (${res.durationS.toFixed(1)} s). No decodable audio track found in video container.`,
        });
      }
    } catch (err) {
      setMediaStatus({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to process video file.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const toggleAudioPlay = () => {
    const el = audioElRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play();
      setIsPlayingAudio(true);
    } else {
      el.pause();
      setIsPlayingAudio(false);
    }
  };

  const exploreTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'ch1-orig',
        label: `x(t) · ${activeSignal.label}`,
        data: visibleWindow.orig,
        color: '#2563eb',
        lineWidth: 2,
      },
    ],
    [visibleWindow.orig, activeSignal.label],
  );

  const hilbertTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'h-orig',
        label: 'Original x(t)',
        data: visibleWindow.orig,
        color: '#2563eb',
        lineWidth: 1.8,
      },
      {
        id: 'h-hilb',
        label: 'Hilbert x̂(t)',
        data: visibleWindow.hilb,
        color: '#7c3aed',
        lineWidth: 1.8,
        dashed: true,
      },
      {
        id: 'h-env',
        label: 'Analytic Envelope |z(t)|',
        data: visibleWindow.env,
        color: '#d97706',
        lineWidth: 1.4,
      },
    ],
    [visibleWindow.orig, visibleWindow.hilb, visibleWindow.env],
  );

  const comparisonPlotData = useMemo(() => {
    if (compareMode === 'comm-recovered' && commSystemOutput && isSignalConnectedToComm) {
      return {
        time: commSystemOutput.time,
        tStart: commSystemOutput.tStart,
        tEnd: commSystemOutput.tEnd,
        traces: [
          {
            id: 'cmp-orig-comm',
            label: 'Original Message m(t)',
            data: commSystemOutput.message,
            color: '#2563eb',
            lineWidth: 2,
          },
          {
            id: 'cmp-rec-comm',
            label: 'AM System Recovered v_rec(t)',
            data: commSystemOutput.recovered,
            color: '#059669',
            lineWidth: 2,
          },
        ] as PlotTrace[],
        equation: `Orig m(t) vs. AM Receiver Output (NRMSE = ${commSystemOutput.measurements.recoveryNrmsePercent.toFixed(1)}%, ρ = ${commSystemOutput.measurements.normalizedCorrelation.toFixed(3)})`,
      };
    }

    if (compareMode === 'processed') {
      return {
        time: visibleWindow.time,
        tStart: visibleWindow.tStart,
        tEnd: visibleWindow.tEnd,
        traces: [
          {
            id: 'cmp-orig-proc',
            label: 'Original x(t) (Preserved)',
            data: visibleWindow.orig,
            color: '#2563eb',
            lineWidth: 2,
          },
          {
            id: 'cmp-out-proc',
            label: `Transformed (${analysis.activeTransform.name})`,
            data: visibleWindow.proc,
            color: '#059669',
            lineWidth: 1.8,
            dashed: true,
          },
        ] as PlotTrace[],
        equation: analysis.activeTransform.equation,
      };
    }

    return {
      time: visibleWindow.time,
      tStart: visibleWindow.tStart,
      tEnd: visibleWindow.tEnd,
      traces: [
        {
          id: 'cmp-orig-h',
          label: 'Original x(t)',
          data: visibleWindow.orig,
          color: '#2563eb',
          lineWidth: 2,
        },
        {
          id: 'cmp-out-h',
          label: 'Hilbert Transform x̂(t)',
          data: visibleWindow.hilb,
          color: '#7c3aed',
          lineWidth: 1.8,
          dashed: true,
        },
      ] as PlotTrace[],
      equation: 'x(t) vs. x̂(t) (−90° Quadrature Shift)',
    };
  }, [compareMode, commSystemOutput, isSignalConnectedToComm, visibleWindow, analysis.activeTransform]);

  const nyquistHz = activeSignal.sampleRateHz / 2;

  return (
    <div className="flex flex-col lg:flex-row gap-5 items-start">
      {/* Left Rail: 1. Signal Input & Generation, 2. Audio/Video Upload, 9. Send to Comm System */}
      <aside className="w-full lg:w-[350px] xl:w-[370px] shrink-0 space-y-4 lg:sticky lg:top-[68px]">
        {/* Section 1: Signal Input and Generation */}
        <section className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
          <div className="p-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                1. Signal Input & Generation
              </h2>
              <p className="text-[11px] text-slate-500">
                Generate mathematical waveforms or import media
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetChapter1}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 cursor-pointer whitespace-nowrap"
            >
              Reset Ch. 1
            </button>
          </div>

          {/* Mathematical Signal Type Tabs */}
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-3 border border-slate-200 rounded overflow-hidden">
              {(
                [
                  { id: 'sinusoid', label: 'Sinusoid' },
                  { id: 'triangular', label: 'Triangular' },
                  { id: 'pulse', label: 'Pulse' },
                ] as const
              ).map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    updateMathConfig({ ...mathConfig, signalType: item.id })
                  }
                  className={`px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                    idx > 0 ? 'border-l border-slate-200' : ''
                  } ${
                    sourceTab === 'math' && mathConfig.signalType === item.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
              {mathConfig.signalType === 'sinusoid'
                ? 'x(t) = A cos(2πft + φ) + Vdc'
                : mathConfig.signalType === 'triangular'
                  ? 'x(t) = A·tri(2πft + φ) + Vdc'
                  : 'x(t) = pulse(f, duty D, φ) + Vdc'}
            </div>

            {/* Amplitude */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <label htmlFor="ch1-amp" className="text-slate-700">Amplitude (A)</label>
                <span className="font-mono font-medium tabular-nums">{mathConfig.amplitudeV.toFixed(2)} V</span>
              </div>
              <input
                id="ch1-amp"
                type="range"
                min={0.1}
                max={5.0}
                step={0.05}
                value={mathConfig.amplitudeV}
                onChange={(e) =>
                  updateMathConfig({ ...mathConfig, amplitudeV: parseFloat(e.target.value) })
                }
                className="w-full lab-slider"
              />
            </div>

            {/* Frequency */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <label htmlFor="ch1-freq" className="text-slate-700">Frequency (f)</label>
                <span className="font-mono font-medium tabular-nums">{mathConfig.frequencyHz} Hz</span>
              </div>
              <input
                id="ch1-freq"
                type="range"
                min={10}
                max={500}
                step={5}
                value={mathConfig.frequencyHz}
                onChange={(e) =>
                  updateMathConfig({ ...mathConfig, frequencyHz: parseFloat(e.target.value) })
                }
                className="w-full lab-slider"
              />
            </div>

            {/* Phase */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <label htmlFor="ch1-phase" className="text-slate-700">Phase (φ)</label>
                <span className="font-mono font-medium tabular-nums">
                  {mathConfig.phaseDeg >= 0 ? '+' : ''}{mathConfig.phaseDeg}°
                </span>
              </div>
              <input
                id="ch1-phase"
                type="range"
                min={-180}
                max={180}
                step={5}
                value={mathConfig.phaseDeg}
                onChange={(e) =>
                  updateMathConfig({ ...mathConfig, phaseDeg: parseFloat(e.target.value) })
                }
                className="w-full lab-slider"
              />
            </div>

            {/* DC Offset */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <label htmlFor="ch1-dc" className="text-slate-700">DC Offset (Vdc)</label>
                <span className="font-mono font-medium tabular-nums">
                  {mathConfig.dcOffsetV >= 0 ? '+' : ''}{mathConfig.dcOffsetV.toFixed(2)} V
                </span>
              </div>
              <input
                id="ch1-dc"
                type="range"
                min={-2.0}
                max={2.0}
                step={0.05}
                value={mathConfig.dcOffsetV}
                onChange={(e) =>
                  updateMathConfig({ ...mathConfig, dcOffsetV: parseFloat(e.target.value) })
                }
                className="w-full lab-slider"
              />
            </div>

            {/* Duty cycle & polarity for Pulse */}
            {mathConfig.signalType === 'pulse' && (
              <div className="space-y-2 pt-1 border-t border-slate-100">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="ch1-duty" className="text-slate-700">Duty Cycle (D)</label>
                    <span className="font-mono font-medium tabular-nums">{mathConfig.dutyCyclePercent}%</span>
                  </div>
                  <input
                    id="ch1-duty"
                    type="range"
                    min={5}
                    max={95}
                    step={5}
                    value={mathConfig.dutyCyclePercent}
                    onChange={(e) =>
                      updateMathConfig({
                        ...mathConfig,
                        dutyCyclePercent: parseFloat(e.target.value),
                      })
                    }
                    className="w-full lab-slider"
                  />
                </div>

                <div className="grid grid-cols-2 border border-slate-200 rounded overflow-hidden">
                  <button
                    type="button"
                    onClick={() => updateMathConfig({ ...mathConfig, pulsePolarity: 'bipolar' })}
                    className={`py-1 text-[11px] font-medium cursor-pointer ${
                      mathConfig.pulsePolarity === 'bipolar'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-50 text-slate-700'
                    }`}
                  >
                    Bipolar (±A)
                  </button>
                  <button
                    type="button"
                    onClick={() => updateMathConfig({ ...mathConfig, pulsePolarity: 'unipolar' })}
                    className={`py-1 text-[11px] font-medium border-l border-slate-200 cursor-pointer ${
                      mathConfig.pulsePolarity === 'unipolar'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-50 text-slate-700'
                    }`}
                  >
                    Unipolar (0..+A)
                  </button>
                </div>
              </div>
            )}

            {/* Harmonic / Bandwidth Specification for Non-Sinusoidal or Custom BW */}
            {(mathConfig.signalType === 'triangular' || mathConfig.signalType === 'pulse') && (
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-800">
                    Harmonic & Bandwidth Limit
                  </span>
                  <div className="inline-flex border border-slate-200 rounded overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        updateMathConfig({ ...mathConfig, bandwidthSpecMode: 'auto-harmonics' })
                      }
                      className={`px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                        mathConfig.bandwidthSpecMode === 'auto-harmonics'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-600'
                      }`}
                    >
                      Harmonics
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateMathConfig({ ...mathConfig, bandwidthSpecMode: 'custom-bandwidth' })
                      }
                      className={`px-2 py-0.5 text-[10px] font-medium border-l border-slate-200 cursor-pointer ${
                        mathConfig.bandwidthSpecMode === 'custom-bandwidth'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-600'
                      }`}
                    >
                      Custom BW
                    </button>
                  </div>
                </div>

                {mathConfig.bandwidthSpecMode === 'auto-harmonics' ? (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="ch1-harm" className="text-slate-700">
                        Max Harmonic Order (H)
                      </label>
                      <span className="font-mono font-medium tabular-nums">
                        H = {mathConfig.maxHarmonicOrder}
                      </span>
                    </div>
                    <input
                      id="ch1-harm"
                      type="range"
                      min={1}
                      max={35}
                      step={mathConfig.signalType === 'triangular' ? 2 : 1}
                      value={mathConfig.maxHarmonicOrder}
                      onChange={(e) =>
                        updateMathConfig({
                          ...mathConfig,
                          maxHarmonicOrder: parseInt(e.target.value, 10),
                        })
                      }
                      className="w-full lab-slider"
                    />
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="ch1-cbw" className="text-slate-700">
                        Target Signal BW (f_max)
                      </label>
                      <span className="font-mono font-medium tabular-nums">
                        {mathConfig.customBandwidthHz} Hz
                      </span>
                    </div>
                    <input
                      id="ch1-cbw"
                      type="number"
                      min={mathConfig.frequencyHz}
                      max={25000}
                      step={50}
                      value={mathConfig.customBandwidthHz}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v) && v > 0) {
                          updateMathConfig({ ...mathConfig, customBandwidthHz: v });
                        }
                      }}
                      className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded px-2 py-1"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Duration & Nyquist-Driven Sampling Frequency */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="grid grid-cols-2 gap-2 items-end">
                <div className="space-y-1">
                  <label htmlFor="ch1-dur" className="text-[11px] text-slate-600 block">
                    Duration (s)
                  </label>
                  <select
                    id="ch1-dur"
                    value={mathConfig.durationS}
                    onChange={(e) =>
                      updateMathConfig({ ...mathConfig, durationS: parseFloat(e.target.value) })
                    }
                    className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded px-2 py-1.5"
                  >
                    <option value={0.05}>0.05 s (50 ms)</option>
                    <option value={0.1}>0.10 s (100 ms)</option>
                    <option value={0.2}>0.20 s (200 ms)</option>
                    <option value={0.5}>0.50 s (500 ms)</option>
                    <option value={1.0}>1.00 s</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <span className="text-[11px] text-slate-600 block">Sampling Mode</span>
                  <div className="grid grid-cols-2 border border-slate-200 rounded overflow-hidden">
                    <button
                      type="button"
                      onClick={() => updateMathConfig({ ...mathConfig, samplingMode: 'auto' })}
                      className={`py-1.5 text-[11px] font-medium cursor-pointer ${
                        mathConfig.samplingMode === 'auto'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Auto
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateMathConfig({
                          ...mathConfig,
                          samplingMode: 'manual',
                          manualSampleRateHz: mathConfig.sampleRateHz,
                        })
                      }
                      className={`py-1.5 text-[11px] font-medium border-l border-slate-200 cursor-pointer ${
                        mathConfig.samplingMode === 'manual'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Manual
                    </button>
                  </div>
                </div>
              </div>

              {mathConfig.samplingMode === 'auto' ? (
                <div className="text-[11px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 font-mono text-slate-700 flex items-center justify-between">
                  <span>Auto Nyquist f_s:</span>
                  <span className="font-semibold text-slate-900">
                    {mathConfig.sampleRateHz.toLocaleString()} Hz
                  </span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="ch1-manual-fs" className="text-slate-700 font-medium">
                      Manual f_s (Hz)
                    </label>
                    <span className="font-mono text-[11px] text-slate-500">
                      Nyquist min: {(2 * activeSignal.samplingInfo.estimatedMaxFreqHz).toLocaleString()} Hz
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      id="ch1-manual-fs"
                      type="number"
                      min={20}
                      max={192000}
                      step={25}
                      value={mathConfig.manualSampleRateHz}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v) && v >= 20) {
                          updateMathConfig({ ...mathConfig, manualSampleRateHz: v });
                        }
                      }}
                      className="flex-1 text-xs font-mono bg-white border border-slate-300 rounded px-2 py-1"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateMathConfig({
                          ...mathConfig,
                          manualSampleRateHz: Math.max(
                            40,
                            Math.round(activeSignal.samplingInfo.estimatedMaxFreqHz * 1.4),
                          ),
                        })
                      }
                      className="px-2 py-1 text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                    >
                      Test Alias
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Section 2: Audio and Video Upload */}
          <div className="p-4 space-y-3">
            <h3 className="text-xs font-semibold text-slate-900">
              2. Audio & Video File Upload
            </h3>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 rounded cursor-pointer transition-colors">
                <FileAudio className="w-3.5 h-3.5 text-blue-600" />
                <span>Upload Audio</span>
                <input
                  type="file"
                  accept="audio/*,.wav,.mp3,.ogg,.m4a,.flac,.aac"
                  onChange={handleAudioUpload}
                  className="hidden"
                />
              </label>

              <label className="flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 rounded cursor-pointer transition-colors">
                <FileVideo className="w-3.5 h-3.5 text-indigo-600" />
                <span>Video (≤ 30s)</span>
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/ogg,.mp4,.webm,.ogv,.mov"
                  onChange={handleVideoUpload}
                  className="hidden"
                />
              </label>
            </div>

            <div className="text-[11px] text-slate-500 leading-snug">
              Audio: WAV, MP3, OGG, M4A, FLAC · Video: MP4, WebM, OGG, MOV (max 30.0 s; extracts audio track).
            </div>

            {mediaStatus.kind !== 'idle' && (
              <div
                className={`p-2 rounded border text-[11px] leading-snug ${
                  mediaStatus.kind === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : mediaStatus.kind === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                {mediaStatus.text}
              </div>
            )}

            {/* Quick re-select uploaded media & Media Sampling Controls */}
            {(rawAudioSignal || uploadedVideo) && (
              <div className="space-y-2.5 pt-1 border-t border-slate-100">
                <div className="flex flex-wrap gap-1.5">
                  {rawAudioSignal && (
                    <button
                      type="button"
                      onClick={() => {
                        setSourceTab('audio');
                        const processed = applyMediaSampling(rawAudioSignal, mediaSamplingConfig);
                        onUpdateActiveSignal(processed);
                        setMaxFreqDisplayHz(Math.max(50, Math.min(processed.sampleRateHz / 2, 8000)));
                      }}
                      className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                        sourceTab === 'audio'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      Active: Audio File
                    </button>
                  )}
                  {uploadedVideo?.audioSignal && (
                    <button
                      type="button"
                      onClick={() => {
                        setSourceTab('video');
                        if (uploadedVideo.audioSignal) {
                          const processed = applyMediaSampling(
                            uploadedVideo.audioSignal,
                            mediaSamplingConfig,
                          );
                          onUpdateActiveSignal(processed);
                          setMaxFreqDisplayHz(
                            Math.max(50, Math.min(processed.sampleRateHz / 2, 8000)),
                          );
                        }
                      }}
                      className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                        sourceTab === 'video'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      Active: Video Audio
                    </button>
                  )}
                </div>

                {(sourceTab === 'audio' || sourceTab === 'video') && (
                  <div className="p-2.5 rounded bg-slate-50 border border-slate-200 space-y-2 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">
                        Media Sampling Mode
                      </span>
                      <div className="inline-flex border border-slate-200 rounded overflow-hidden bg-white">
                        <button
                          type="button"
                          onClick={() =>
                            updateMediaSamplingConfig({
                              ...mediaSamplingConfig,
                              samplingMode: 'auto',
                            })
                          }
                          className={`px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                            mediaSamplingConfig.samplingMode === 'auto'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          Auto
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateMediaSamplingConfig({
                              ...mediaSamplingConfig,
                              samplingMode: 'manual',
                            })
                          }
                          className={`px-2 py-0.5 text-[10px] font-medium border-l border-slate-200 cursor-pointer ${
                            mediaSamplingConfig.samplingMode === 'manual'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          Manual
                        </button>
                      </div>
                    </div>

                    {mediaSamplingConfig.samplingMode === 'manual' && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor="ch1-media-fs" className="text-slate-700">
                            Processing f_s (Hz):
                          </label>
                          <input
                            id="ch1-media-fs"
                            type="number"
                            min={200}
                            max={192000}
                            step={500}
                            value={mediaSamplingConfig.manualSampleRateHz}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v) && v >= 200) {
                                updateMediaSamplingConfig({
                                  ...mediaSamplingConfig,
                                  manualSampleRateHz: v,
                                });
                              }
                            }}
                            className="w-24 text-[11px] font-mono bg-white border border-slate-300 rounded px-1.5 py-0.5"
                          />
                        </div>
                        <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={mediaSamplingConfig.applyAntiAliasingOnDownsample}
                            onChange={(e) =>
                              updateMediaSamplingConfig({
                                ...mediaSamplingConfig,
                                applyAntiAliasingOnDownsample: e.target.checked,
                              })
                            }
                            className="h-3 w-3 rounded border-slate-300 cursor-pointer"
                          />
                          <span>Anti-aliasing LPF before downsample</span>
                        </label>
                      </div>
                    )}

                    <div className="pt-1 border-t border-slate-200 space-y-1">
                      <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={mediaSamplingConfig.useCustomRequiredBandwidth}
                          onChange={(e) =>
                            updateMediaSamplingConfig({
                              ...mediaSamplingConfig,
                              useCustomRequiredBandwidth: e.target.checked,
                            })
                          }
                          className="h-3 w-3 rounded border-slate-300 cursor-pointer"
                        />
                        <span>Specify Required BW (f_max)</span>
                      </label>
                      {mediaSamplingConfig.useCustomRequiredBandwidth && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-600">Required f_max (Hz):</span>
                          <input
                            type="number"
                            min={50}
                            max={48000}
                            step={250}
                            value={mediaSamplingConfig.customRequiredBandwidthHz}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v) && v >= 50) {
                                updateMediaSamplingConfig({
                                  ...mediaSamplingConfig,
                                  customRequiredBandwidthHz: v,
                                });
                              }
                            }}
                            className="w-24 text-[11px] font-mono bg-white border border-slate-300 rounded px-1.5 py-0.5"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Section 9: Send Signal to Communication System */}
          <div className="p-4 space-y-2.5 bg-slate-50/70">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                9. Send to Communication System
              </h3>
              {isSignalConnectedToComm && (
                <span className="text-[11px] font-medium text-emerald-700">
                  ● Linked
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono text-slate-600 space-y-0.5">
              <div className="truncate font-semibold text-slate-800">{activeSignal.label}</div>
              <div>
                fs = {activeSignal.sampleRateHz} Hz · T = {activeSignal.durationS.toFixed(3)} s · Peak = {stats.peakAbsV.toFixed(2)} V
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSendToCommSystem(activeSignal)}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md transition-colors cursor-pointer"
            >
              <span>Send Signal to AM Transmitter</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      </aside>

      {/* Right Main Stage: Nyquist Sampling Analysis + Sections 3–8 */}
      <div className="flex-1 min-w-0 w-full space-y-4">
        {/* Sampling & Nyquist Theorem Analysis Card */}
        <section
          aria-label="Nyquist Sampling Analysis"
          className="bg-white border border-slate-200 rounded-lg overflow-hidden"
        >
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Sampling & Nyquist Theorem Analysis
              </h2>
              <span className="text-xs font-mono text-slate-600">
                f_N = f_s / 2 = {activeSignal.samplingInfo.selectedSampleRateHz.toLocaleString()} / 2 ={' '}
                {activeSignal.samplingInfo.nyquistFreqHz.toLocaleString()} Hz
              </span>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[11px] font-medium border ${
                activeSignal.samplingInfo.nyquistStatus === 'satisfied'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : activeSignal.samplingInfo.nyquistStatus === 'source-insufficient'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {activeSignal.samplingInfo.nyquistStatus === 'satisfied' ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5" />
              )}
              {activeSignal.samplingInfo.nyquistStatus === 'satisfied'
                ? `Nyquist Satisfied (f_s > 2·f_max · ${activeSignal.samplingInfo.safetyMarginRatio.toFixed(1)}× margin)`
                : activeSignal.samplingInfo.nyquistStatus === 'source-insufficient'
                  ? 'Original Source f_s Insufficient for Required BW'
                  : 'Nyquist Violated (Undersampling / Aliasing)'}
            </span>
          </div>

          <div className="p-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Original f_s</div>
              <div className="font-mono font-semibold text-slate-900 tabular-nums">
                {activeSignal.samplingInfo.originalSampleRateHz !== null
                  ? `${activeSignal.samplingInfo.originalSampleRateHz.toLocaleString()} Hz`
                  : 'Direct Synth'}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Processing f_s</div>
              <div className="font-mono font-semibold text-slate-900 tabular-nums">
                {activeSignal.samplingInfo.selectedSampleRateHz.toLocaleString()} Hz
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Est. / Req. f_max</div>
              <div className="font-mono font-semibold text-slate-900 tabular-nums">
                {activeSignal.samplingInfo.requiredBandwidthHz.toLocaleString()} Hz
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Nyquist f_N = f_s/2</div>
              <div className="font-mono font-semibold text-slate-900 tabular-nums">
                {activeSignal.samplingInfo.nyquistFreqHz.toLocaleString()} Hz
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Period T_s = 1/f_s</div>
              <div className="font-mono font-semibold text-slate-900 tabular-nums">
                {activeSignal.samplingInfo.samplingPeriodMs < 0.1
                  ? `${(activeSignal.samplingInfo.samplingPeriodMs * 1000).toFixed(1)} µs`
                  : `${activeSignal.samplingInfo.samplingPeriodMs.toFixed(3)} ms`}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Resampling</div>
              <div className="font-mono font-semibold text-slate-900">
                {activeSignal.samplingInfo.resampled
                  ? activeSignal.samplingInfo.resamplingMethod === 'anti-aliased-downsample'
                    ? 'Yes (Anti-Aliased)'
                    : activeSignal.samplingInfo.resamplingMethod === 'unfiltered-downsample'
                      ? 'Yes (Unfiltered)'
                      : 'Yes (Sinc Interp.)'
                  : activeSignal.samplingInfo.originalSampleRateHz !== null
                    ? 'No (Preserved)'
                    : 'No (Direct)'}
              </div>
            </div>
          </div>

          <div className="px-4 pb-3 space-y-1.5 text-[11px] text-slate-600">
            <div>
              <strong className="text-slate-800">Calculation ({activeSignal.samplingInfo.mode === 'auto' ? 'Automatic' : 'Manual'}):</strong>{' '}
              {activeSignal.samplingInfo.reasoning}{' '}
              {activeSignal.samplingInfo.harmonicSummary && (
                <span className="text-slate-500">({activeSignal.samplingInfo.harmonicSummary})</span>
              )}
            </div>
            {activeSignal.samplingInfo.videoFrameRateNote && (
              <div className="text-indigo-700 font-medium">
                {activeSignal.samplingInfo.videoFrameRateNote}
              </div>
            )}
            {activeSignal.samplingInfo.warningText && (
              <div className="p-2 rounded border border-rose-200 bg-rose-50 text-rose-800 font-medium">
                {activeSignal.samplingInfo.warningText}
                {activeSignal.samplingInfo.aliasingNote && (
                  <span className="block font-mono text-[10px] mt-0.5 text-rose-700">
                    {activeSignal.samplingInfo.aliasingNote}
                  </span>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Video Player Card when uploaded video exists */}
        {uploadedVideo && sourceTab === 'video' && (
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Uploaded Video Clip (Preserved Original)
              </h3>
              <span className="text-xs font-mono text-slate-600">
                {uploadedVideo.fileName} · {uploadedVideo.durationS.toFixed(1)} s / 30.0 s max ·{' '}
                {uploadedVideo.hasAudio ? 'Audio extracted' : 'No audio track'}
              </span>
            </div>
            <div className="p-4 flex flex-col sm:flex-row gap-4 items-center">
              <video
                src={uploadedVideo.videoUrl}
                controls
                className="w-full sm:w-80 rounded border border-slate-200 bg-black max-h-48"
              />
              <div className="text-xs text-slate-600 space-y-1.5">
                <p>
                  Original video frames and frame rate are preserved intact independently of extracted audio sampling frequency.
                </p>
                {uploadedVideo.audioSignal && (
                  <p className="font-mono text-[11px] text-slate-700">
                    Original audio track: {uploadedVideo.audioSignal.sampleRateHz.toLocaleString()} Hz · Processing f_s:{' '}
                    {activeSignal.sampleRateHz.toLocaleString()} Hz ·{' '}
                    {activeSignal.samples.length.toLocaleString()} samples
                  </p>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Section 3: Signal Exploration */}
        <section className="space-y-2.5">
          <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-900 mr-1">
                3. Signal Exploration
              </span>

              <div className="flex items-center border border-slate-200 rounded overflow-hidden">
                <button
                  type="button"
                  onClick={() => handleZoom(0.65, 0.5)}
                  className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 border-r border-slate-200 cursor-pointer inline-flex items-center gap-1"
                >
                  <ZoomIn className="w-3.5 h-3.5" /> Zoom In
                </button>
                <button
                  type="button"
                  onClick={() => handleZoom(1.5, 0.5)}
                  className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 border-r border-slate-200 cursor-pointer inline-flex items-center gap-1"
                >
                  <ZoomOut className="w-3.5 h-3.5" /> Zoom Out
                </button>
                <button
                  type="button"
                  onClick={handleResetExploration}
                  className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset View
                </button>
              </div>

              {playableWavUrl && (
                <div className="inline-flex items-center gap-2 ml-1">
                  <button
                    type="button"
                    onClick={toggleAudioPlay}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
                  >
                    {isPlayingAudio ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    <Volume2 className="w-3.5 h-3.5" />
                    {isPlayingAudio ? 'Pause Audio' : 'Play Signal'}
                  </button>
                  <audio
                    ref={audioElRef}
                    src={playableWavUrl}
                    onEnded={() => setIsPlayingAudio(false)}
                    className="hidden"
                  />
                </div>
              )}
            </div>

            <div className="text-[11px] font-mono tabular-nums text-slate-600 flex flex-wrap gap-x-3">
              <span>Peak: {stats.peakAbsV.toFixed(2)} V</span>
              <span>RMS: {stats.rmsV.toFixed(2)} V</span>
              <span>DC: {stats.meanDcV >= 0 ? '+' : ''}{stats.meanDcV.toFixed(2)} V</span>
              <span>fs: {stats.sampleRateHz} Hz</span>
              <span>T: {stats.durationS.toFixed(3)} s</span>
            </div>
          </div>

          <WaveformPlot
            title="Time-Domain Input Signal"
            equation={activeSignal.label}
            rightSummary={`Samples: ${stats.sampleCount.toLocaleString()} · fs = ${stats.sampleRateHz} Hz`}
            time={visibleWindow.time}
            tStart={visibleWindow.tStart}
            tEnd={visibleWindow.tEnd}
            traces={exploreTraces}
            hoverTimeS={hoverTimeS}
            onHoverTimeChange={setHoverTimeS}
            onZoomWheel={handleZoom}
            onPanDelta={handlePan}
            onResetZoom={handleResetExploration}
            height={195}
          />
        </section>

        {/* Section 4: Fourier Transform */}
        <section className="space-y-2">
          <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-sm font-semibold text-slate-900">
                4. Fourier Transform Controls
              </h2>
              <span className="text-xs font-mono text-slate-500">
                X(f) = ∫ x(t)e^(−j2πft) dt
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div className="flex items-center gap-2">
                <label htmlFor="ch1-fmax" className="text-slate-700 whitespace-nowrap">
                  Max Freq: <span className="font-mono">{Math.round(maxFreqDisplayHz)} Hz</span>
                </label>
                <input
                  id="ch1-fmax"
                  type="range"
                  min={Math.min(50, Math.round(nyquistHz))}
                  max={Math.max(50, Math.round(nyquistHz))}
                  step={Math.max(10, Math.round(nyquistHz / 20))}
                  value={Math.min(nyquistHz, maxFreqDisplayHz)}
                  onChange={(e) => setMaxFreqDisplayHz(parseFloat(e.target.value))}
                  className="w-28 lab-slider"
                />
              </div>

              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPhaseSpectrum}
                  onChange={(e) => setShowPhaseSpectrum(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                />
                <span>Show Phase Spectrum</span>
              </label>
            </div>
          </div>

          <FourierSpectrumPlot
            spectrum={analysis.spectrum}
            topPeaks={analysis.topPeaks}
            maxFreqDisplayHz={maxFreqDisplayHz}
            showPhase={showPhaseSpectrum}
          />
        </section>

        {/* Sections 5 & 6: Hilbert Transform & Phasor Analysis */}
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
          <div className="xl:col-span-7 space-y-3">
            <WaveformPlot
              title="5. Hilbert Transform & Analytic Envelope"
              equation="x̂(t) = H{x(t)}  ·  |z(t)| = √(x² + x̂²)"
              rightSummary={`⟨x, x̂⟩ = ${analysis.quadratureCorrelation.toFixed(4)}`}
              time={visibleWindow.time}
              tStart={visibleWindow.tStart}
              tEnd={visibleWindow.tEnd}
              traces={hilbertTraces}
              hoverTimeS={hoverTimeS}
              onHoverTimeChange={setHoverTimeS}
              onZoomWheel={handleZoom}
              onPanDelta={handlePan}
              onResetZoom={handleResetExploration}
              height={205}
              annotationBanner={{
                tone: 'neutral',
                text: 'The Hilbert transform shifts all positive frequencies by −90° (turning cos into sin), creating the quadrature component x̂(t) used in Chapter 2 SSB-SC modulation.',
              }}
            />
          </div>

          <div className="xl:col-span-5 flex flex-col gap-3">
            <div className="flex items-center justify-between bg-white border border-slate-200 rounded-lg px-4 py-2">
              <span className="text-xs font-semibold text-slate-900">
                6. Phasor Analysis
              </span>
              <button
                type="button"
                onClick={() => setPhasorAnimate((p) => !p)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                  phasorAnimate
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {phasorAnimate ? 'Pause Rotation' : 'Rotate Phasor'}
              </button>
            </div>
            <PhasorPlot
              phasor={analysis.phasor}
              showHilbertPhasor={true}
              rotationTimeS={phasorTimeS}
            />
          </div>
        </section>

        {/* Quadrature XY + Section 7: Spectrum Waterfall */}
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          <div className="xl:col-span-4">
            <QuadraturePlot
              original={visibleWindow.orig}
              hilbert={visibleWindow.hilb}
              quadratureCorrelation={analysis.quadratureCorrelation}
            />
          </div>

          <div className="xl:col-span-8 space-y-2">
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                7. Spectrum Waterfall Settings
              </span>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-600">STFT Window:</span>
                {[128, 256, 512, 1024].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setStftWindowSize(w)}
                    className={`px-2 py-0.5 font-mono text-[11px] rounded border cursor-pointer ${
                      stftWindowSize === w
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            <WaterfallPlot
              spectrogram={analysis.spectrogram}
              maxFreqDisplayHz={maxFreqDisplayHz}
            />
          </div>
        </section>

        {/* Section 8: Signal Comparison & Extensible Transformation Framework */}
        <section className="space-y-2.5">
          <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-slate-900">
                8. Signal Comparison & Mathematical Transformations
              </h2>
              <p className="text-xs text-slate-500">
                Original samples remain unmodified; compare original x(t) against transformed or AM-recovered outputs.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex border border-slate-200 rounded overflow-hidden">
                {(
                  [
                    { id: 'hilbert', label: 'Orig vs. Hilbert' },
                    { id: 'processed', label: 'Orig vs. Transform' },
                    { id: 'comm-recovered', label: 'Orig vs. AM Recovered' },
                  ] as const
                ).map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCompareMode(item.id)}
                    className={`px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      idx > 0 ? 'border-l border-slate-200' : ''
                    } ${
                      compareMode === item.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {compareMode === 'processed' && (
                <select
                  aria-label="Select mathematical transformation"
                  value={activeTransformId}
                  onChange={(e) => setActiveTransformId(e.target.value as TransformationId)}
                  className="text-xs bg-white border border-slate-200 rounded px-2 py-1"
                >
                  {Object.values(TRANSFORMATION_REGISTRY).map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {compareMode === 'comm-recovered' && (!commSystemOutput || !isSignalConnectedToComm) ? (
            <div className="bg-white border border-slate-200 rounded-lg p-6 text-center space-y-2.5">
              <div className="text-sm font-semibold text-slate-900">
                Signal Not Yet Linked to AM Communication System
              </div>
              <p className="text-xs text-slate-600 max-w-lg mx-auto">
                Click &ldquo;Send Signal to AM Transmitter&rdquo; in the left panel to route this signal through the AM Modulator, Communication Channel, and Receiver, then compare original vs. recovered waveforms here or in Chapter 2.
              </p>
              <button
                type="button"
                onClick={() => onSendToCommSystem(activeSignal)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-600 text-white rounded hover:bg-blue-700 cursor-pointer"
              >
                Send Signal to AM Transmitter <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <WaveformPlot
              title="Original vs. Processed / Recovered Comparison"
              equation={comparisonPlotData.equation}
              time={comparisonPlotData.time}
              tStart={comparisonPlotData.tStart}
              tEnd={comparisonPlotData.tEnd}
              traces={comparisonPlotData.traces}
              hoverTimeS={hoverTimeS}
              onHoverTimeChange={setHoverTimeS}
              onZoomWheel={compareMode === 'comm-recovered' ? undefined : handleZoom}
              onPanDelta={compareMode === 'comm-recovered' ? undefined : handlePan}
              onResetZoom={compareMode === 'comm-recovered' ? undefined : handleResetExploration}
              height={205}
            />
          )}
        </section>
      </div>
    </div>
  );
};
