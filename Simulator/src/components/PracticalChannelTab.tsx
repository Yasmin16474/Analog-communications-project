import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  Film,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Sliders,
  Volume2,
  Waves,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  applyExistingChannelModel,
  processSignalThroughAmChannelStages,
  processSignalThroughDirectChannelStages,
  runDirectBasebandChannel,
} from '../dsp/amEngine';
import { computeFftAmplitudeSpectrum } from '../dsp/fft';
import {
  createWavBlobUrl,
  DEFAULT_MATH_SIGNAL_CONFIG,
  generateMathSignal,
} from '../dsp/signalEngine';
import { SignalData } from '../dsp/signalTypes';
import {
  ModulationMode,
  SimulationOutput,
  SimulationParams,
  SsbSideband,
} from '../dsp/types';
import { PlotTrace, WaveformPlot } from './WaveformPlot';

interface PracticalChannelTabProps {
  params: SimulationParams;
  onChangeParams: React.Dispatch<React.SetStateAction<SimulationParams>>;
  sim: SimulationOutput;
  chapter1Signal: SignalData;
  uploadedMediaSignals: SignalData[];
  onUpdateChapter1Signal: (signal: SignalData) => void;
  onSwitchToChapter1: () => void;
  onSelectMode: (mode: ModulationMode) => void;
  onSelectSideband: (sb: SsbSideband) => void;
  cyclesVisible: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  hoverTimeS: number | null;
  onHoverTimeChange: (t: number | null) => void;
  onZoomWheel: (factor: number, anchorRatio: number) => void;
  onPanDelta: (deltaS: number) => void;
  onResetZoom: () => void;
  panOffsetS: number;
  visibleSpanS: number;
}

type TransmissionMode = 'am' | 'direct';

interface TransmissionRunResult {
  runNumber: number;
  sourceId: string;
  sourceLabel: string;
  fileName: string;
  transmissionMode: TransmissionMode;
  modulationMode: ModulationMode;
  ssbSideband: SsbSideband;
  demodulatorMode: SimulationParams['demodulatorMode'];
  summaryLabel: string;
  alpha: number;
  sigma: number;
  fsBase: number;
  fsChannel: number;
  originalUrl: string;
  transmittedUrl: string;
  attenuatedUrl: string;
  noiseUrl: string | null;
  receivedUrl: string;
  filteredUrl: string;
  recoveredUrl: string;
  finalUrl: string;
  rmsOriginal: number;
  rmsTransmitted: number;
  rmsAttenuated: number;
  rmsNoise: number;
  rmsReceived: number;
  rmsFiltered: number;
  rmsRecovered: number;
  rmsFinal: number;
  nrmsePercent: number;
  corr: number;
  channelAttenuationDb: number;
  channelSnrDb: number | null;
  durationProcS: number;
}

function computeArrayRms(arr: Float64Array): number {
  if (arr.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < arr.length; i++) {
    sumSq += arr[i] * arr[i];
  }
  return Math.sqrt(sumSq / arr.length);
}

function niceStep(range: number, targetTicks: number): number {
  if (range <= 0 || !Number.isFinite(range)) return 100;
  const rough = range / Math.max(1, targetTicks);
  const exp = Math.floor(Math.log10(rough));
  const frac = rough / Math.pow(10, exp);
  let niceFrac = 1;
  if (frac <= 1.2) niceFrac = 1;
  else if (frac <= 2.5) niceFrac = 2;
  else if (frac <= 5.5) niceFrac = 5;
  else niceFrac = 10;
  return niceFrac * Math.pow(10, exp);
}

interface SpectrumOverlayTrace {
  id: string;
  label: string;
  magnitudesV: Float64Array;
  color: string;
  dashed?: boolean;
  visible: boolean;
}

const ChannelSpectrumOverlayPlot: React.FC<{
  title: string;
  subtitle: string;
  frequenciesHz: Float64Array;
  dfHz: number;
  maxFreqDefaultHz: number;
  traces: SpectrumOverlayTrace[];
}> = ({ title, subtitle, frequenciesHz, dfHz, maxFreqDefaultHz, traces }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(720);
  const [hoverFreqHz, setHoverFreqHz] = useState<number | null>(null);
  const [fullSpan, setFullSpan] = useState(false);

  const height = 220;
  const padL = 56;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 100) setWidth(w);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleTraces = useMemo(() => traces.filter((t) => t.visible), [traces]);

  const fMax = useMemo(() => {
    const nyquist = frequenciesHz.length > 0 ? frequenciesHz[frequenciesHz.length - 1] : 1000;
    if (fullSpan) return Math.max(100, nyquist);
    return Math.min(nyquist, Math.max(250, maxFreqDefaultHz));
  }, [frequenciesHz, fullSpan, maxFreqDefaultHz]);

  const yMax = useMemo(() => {
    let peak = 0.05;
    const maxBin = Math.min(
      frequenciesHz.length - 1,
      Math.ceil(fMax / Math.max(1e-6, dfHz)),
    );
    for (const tr of visibleTraces) {
      const len = Math.min(tr.magnitudesV.length - 1, maxBin);
      for (let i = 0; i <= len; i++) {
        if (tr.magnitudesV[i] > peak) peak = tr.magnitudesV[i];
      }
    }
    return peak * 1.18;
  }, [visibleTraces, frequenciesHz.length, fMax, dfHz]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(padL, padT, plotW, plotH);

    const fSpan = Math.max(1, fMax);
    const toX = (f: number) => padL + (f / fSpan) * plotW;
    const toY = (v: number) =>
      padT + ((yMax - Math.min(yMax, Math.max(0, v))) / Math.max(1e-9, yMax)) * plotH;
    const baseY = padT + plotH;

    // Grid X
    const fStep = niceStep(fSpan, 8);
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 1;
    for (let f = 0; f <= fMax + fStep * 1e-6; f += fStep) {
      const px = Math.round(toX(f)) + 0.5;
      if (px < padL || px > padL + plotW) continue;
      ctx.strokeStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, baseY);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.fillText(`${Math.round(f)}`, px, baseY + 5);
    }

    // Grid Y
    const yStep = niceStep(yMax, 4);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let y = 0; y <= yMax + yStep * 1e-6; y += yStep) {
      const py = Math.round(toY(y)) + 0.5;
      if (py < padTopLimit(padT) || py > baseY) continue;
      ctx.strokeStyle = y === 0 ? '#cbd5e1' : '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.fillText(y.toFixed(yStep >= 1 ? 1 : 2), padL - 7, py);
    }

    // Curves
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    const nBins = frequenciesHz.length;
    const resHz = Math.max(1e-6, dfHz);
    const lastBin = Math.min(nBins - 1, Math.ceil(fMax / resHz));

    for (const tr of visibleTraces) {
      const mags = tr.magnitudesV;
      if (mags.length === 0 || nBins === 0) continue;
      ctx.strokeStyle = tr.color;
      ctx.lineWidth = 1.6;
      ctx.setLineDash(tr.dashed ? [5, 4] : []);
      ctx.beginPath();
      let started = false;

      if (lastBin + 1 > plotW * 2) {
        const cols = Math.floor(plotW);
        for (let col = 0; col < cols; col++) {
          const fA = (col / cols) * fSpan;
          const fB = ((col + 1) / cols) * fSpan;
          const b0 = Math.max(0, Math.floor(fA / resHz));
          const b1 = Math.min(mags.length - 1, Math.ceil(fB / resHz));
          let colMax = 0;
          for (let b = b0; b <= b1; b++) {
            if (mags[b] > colMax) colMax = mags[b];
          }
          const px = padL + col + 0.5;
          const py = toY(colMax);
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
      } else {
        for (let b = 0; b <= lastBin && b < mags.length; b++) {
          const px = toX(frequenciesHz[b]);
          const py = toY(mags[b]);
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
      }
      ctx.stroke();
    }
    ctx.restore();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, plotW - 1, plotH - 1);

    ctx.fillStyle = '#475569';
    ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
    ctx.save();
    ctx.translate(13, padT + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Magnitude (V)', 0, 0);
    ctx.restore();

    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Frequency (Hz)', padL + plotW, height - 2);

    if (hoverFreqHz !== null && hoverFreqHz >= 0 && hoverFreqHz <= fMax) {
      const cx = Math.round(toX(hoverFreqHz)) + 0.5;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, baseY);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [width, plotW, plotH, fMax, yMax, frequenciesHz, dfHz, visibleTraces, hoverFreqHz]);

  const hoverValues = useMemo(() => {
    if (hoverFreqHz === null) return null;
    const bin = Math.round(hoverFreqHz / Math.max(1e-6, dfHz));
    return visibleTraces.map((tr) => ({
      id: tr.id,
      label: tr.label,
      color: tr.color,
      val: bin >= 0 && bin < tr.magnitudesV.length ? tr.magnitudesV[bin] : null,
    }));
  }, [hoverFreqHz, dfHz, visibleTraces]);

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <span className="text-xs font-mono text-slate-500">{subtitle}</span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {visibleTraces.map((tr) => (
              <span key={tr.id} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                <span
                  className="inline-block w-3.5 h-0.5"
                  style={{
                    backgroundColor: tr.dashed ? 'transparent' : tr.color,
                    borderTop: tr.dashed ? `2px dashed ${tr.color}` : 'none',
                  }}
                />
                <span>{tr.label}</span>
              </span>
            ))}
          </div>

          <div className="inline-flex border border-slate-200 rounded overflow-hidden">
            <button
              type="button"
              onClick={() => setFullSpan(false)}
              className={`px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                !fullSpan ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              Active Band
            </button>
            <button
              type="button"
              onClick={() => setFullSpan(true)}
              className={`px-2 py-0.5 text-[11px] font-medium border-l border-slate-200 cursor-pointer ${
                fullSpan ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              Full Nyquist
            </button>
          </div>
        </div>
      </div>

      <div ref={containerRef} className="relative w-full select-none">
        <canvas
          ref={canvasRef}
          style={{ width: `${width}px`, height: `${height}px` }}
          className="block cursor-crosshair"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            if (x < padL || x > padL + plotW) {
              setHoverFreqHz(null);
              return;
            }
            setHoverFreqHz(((x - padL) / plotW) * fMax);
          }}
          onMouseLeave={() => setHoverFreqHz(null)}
        />

        {hoverValues && hoverFreqHz !== null && (
          <div className="pointer-events-none absolute top-2 right-4 bg-white/95 border border-slate-200 rounded px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-800 shadow-xs flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="text-slate-500">f = {hoverFreqHz.toFixed(1)} Hz</span>
            {hoverValues.map((hv) => (
              <span key={hv.id} className="inline-flex items-center gap-1">
                <span
                  className="inline-block w-2 h-2 rounded-full"
                  style={{ backgroundColor: hv.color }}
                />
                <span>{hv.val !== null ? `${hv.val.toFixed(3)} V` : '—'}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

function padTopLimit(padT: number): number {
  return padT;
}

const SyncedVideoStageCard: React.FC<{
  title: string;
  subtitle: string;
  videoUrl: string;
  audioUrl: string | null;
  nativeAudio?: boolean;
  badgeText: string;
  badgeTone: 'slate' | 'amber' | 'emerald';
  onRequestGenerate?: () => void;
}> = ({
  title,
  subtitle,
  videoUrl,
  audioUrl,
  nativeAudio = false,
  badgeText,
  badgeTone,
  onRequestGenerate,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const badgeClass =
    badgeTone === 'emerald'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : badgeTone === 'amber'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : 'bg-slate-100 text-slate-700 border-slate-200';

  const handlePlay = () => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || !a) return;
    a.currentTime = v.currentTime;
    a.playbackRate = v.playbackRate;
    void a.play().catch(() => {});
  };

  const handlePause = () => {
    const a = audioRef.current;
    if (!a) return;
    a.pause();
  };

  const handleSeeked = () => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || !a) return;
    a.currentTime = v.currentTime;
  };

  const handleRateChange = () => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || !a) return;
    a.playbackRate = v.playbackRate;
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || !a || v.paused) return;
    if (Math.abs(a.currentTime - v.currentTime) > 0.08) {
      a.currentTime = v.currentTime;
    }
  };

  return (
    <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/40 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-slate-900">{title}</h4>
          <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        <span className={`px-2 py-0.5 text-[10px] font-medium rounded border shrink-0 ${badgeClass}`}>
          {badgeText}
        </span>
      </div>

      {nativeAudio ? (
        <video
          src={videoUrl}
          controls
          className="w-full rounded border border-slate-200 bg-black max-h-48"
        />
      ) : audioUrl ? (
        <>
          <video
            ref={videoRef}
            src={videoUrl}
            muted
            controls
            onPlay={handlePlay}
            onPause={handlePause}
            onSeeked={handleSeeked}
            onRateChange={handleRateChange}
            onTimeUpdate={handleTimeUpdate}
            className="w-full rounded border border-slate-200 bg-black max-h-48"
          />
          <div className="space-y-1">
            <div className="text-[10px] font-medium text-slate-500">
              Synchronized Stage Audio Track (controls above drive video & audio in lockstep)
            </div>
            <audio ref={audioRef} src={audioUrl} controls className="w-full h-8" />
          </div>
        </>
      ) : (
        <div className="rounded border border-dashed border-slate-300 bg-white p-4 text-center space-y-2">
          <p className="text-xs text-slate-600">
            Click Run Transmission to process and audition this stage&apos;s audio synchronized with the video track.
          </p>
          {onRequestGenerate && (
            <button
              type="button"
              onClick={onRequestGenerate}
              className="px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded cursor-pointer"
            >
              Run Transmission
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const PracticalChannelTab: React.FC<PracticalChannelTabProps> = ({
  params,
  onChangeParams,
  sim,
  chapter1Signal,
  uploadedMediaSignals,
  onUpdateChapter1Signal,
  onSwitchToChapter1,
  onSelectMode,
  onSelectSideband,
  cyclesVisible,
  isPlaying,
  onTogglePlay,
  hoverTimeS,
  onHoverTimeChange,
  onZoomWheel,
  onPanDelta,
  onResetZoom,
  panOffsetS,
  visibleSpanS,
}) => {
  const [transmissionMode, setTransmissionMode] = useState<TransmissionMode>('am');

  // Stage visibility toggles
  const [showStageOrig, setShowStageOrig] = useState(true);
  const [showStageTx, setShowStageTx] = useState(true);
  const [showStageAtten, setShowStageAtten] = useState(true);
  const [showStageNoise, setShowStageNoise] = useState(true);
  const [showStageRx, setShowStageRx] = useState(true);
  const [showStageFiltered, setShowStageFiltered] = useState(true);
  const [showStageRecovered, setShowStageRecovered] = useState(true);

  // Frequency spectrum stage overlay toggles
  const [showSpecTx, setShowSpecTx] = useState(true);
  const [showSpecAtten, setShowSpecAtten] = useState(true);
  const [showSpecRx, setShowSpecRx] = useState(true);
  const [showSpecOut, setShowSpecOut] = useState(true);

  // Selected uploaded audio / video-audio signal ID from existing simulator uploads
  const [selectedMediaId, setSelectedMediaId] = useState<string>(() =>
    chapter1Signal.signalType === 'audio' || chapter1Signal.signalType === 'video-audio'
      ? chapter1Signal.id
      : uploadedMediaSignals[0]?.id ?? '',
  );

  // Keep selectedMediaId synced if a new audio/video upload arrives
  useEffect(() => {
    if (chapter1Signal.signalType === 'audio' || chapter1Signal.signalType === 'video-audio') {
      setSelectedMediaId(chapter1Signal.id);
    } else if (!selectedMediaId && uploadedMediaSignals.length > 0) {
      setSelectedMediaId(uploadedMediaSignals[0].id);
    }
  }, [chapter1Signal, uploadedMediaSignals, selectedMediaId]);

  const selectedUploadedMedia = useMemo(() => {
    if (uploadedMediaSignals.length === 0) {
      return chapter1Signal.signalType === 'audio' || chapter1Signal.signalType === 'video-audio'
        ? chapter1Signal
        : null;
    }
    return (
      uploadedMediaSignals.find((s) => s.id === selectedMediaId) ??
      uploadedMediaSignals[0] ??
      null
    );
  }, [uploadedMediaSignals, selectedMediaId, chapter1Signal]);

  // Explicit transmission run state (preserved across channel edits so user can re-run & compare)
  const [currentRun, setCurrentRun] = useState<TransmissionRunResult | null>(null);
  const [previousRun, setPreviousRun] = useState<TransmissionRunResult | null>(null);
  const runCounterRef = useRef<number>(0);
  const currentRunRef = useRef<TransmissionRunResult | null>(null);
  const previousRunRef = useRef<TransmissionRunResult | null>(null);

  const revokeRunUrls = useCallback((run: TransmissionRunResult | null) => {
    if (!run) return;
    URL.revokeObjectURL(run.originalUrl);
    URL.revokeObjectURL(run.transmittedUrl);
    URL.revokeObjectURL(run.attenuatedUrl);
    if (run.noiseUrl) URL.revokeObjectURL(run.noiseUrl);
    URL.revokeObjectURL(run.receivedUrl);
    URL.revokeObjectURL(run.filteredUrl);
    URL.revokeObjectURL(run.recoveredUrl);
    URL.revokeObjectURL(run.finalUrl);
  }, []);

  useEffect(() => {
    currentRunRef.current = currentRun;
  }, [currentRun]);

  useEffect(() => {
    previousRunRef.current = previousRun;
  }, [previousRun]);

  // Clean up all Blob URLs on unmount only
  useEffect(() => {
    return () => {
      revokeRunUrls(currentRunRef.current);
      revokeRunUrls(previousRunRef.current);
    };
  }, [revokeRunUrls]);

  // Compute direct baseband windowed simulation when transmissionMode === 'direct'
  const directSim = useMemo(() => {
    if (transmissionMode !== 'direct') return null;
    return runDirectBasebandChannel(params, panOffsetS, visibleSpanS, chapter1Signal);
  }, [transmissionMode, params, panOffsetS, visibleSpanS, chapter1Signal]);

  // Compute AM windowed attenuated, noise, and FFT spectra reusing exact same channel function
  const amChannelDetails = useMemo(() => {
    if (transmissionMode !== 'am') return null;
    const n = sim.modulatedSignal.length;
    const alpha = Math.max(0.05, Math.min(1.0, params.channelAttenuation));
    const attenuated = new Float64Array(n);
    const noise = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const att = alpha * sim.modulatedSignal[i];
      attenuated[i] = att;
      noise[i] = sim.channelSignal[i] - att;
    }

    const specTx = computeFftAmplitudeSpectrum(sim.modulatedSignal, sim.sampleRateHz, 1024);
    const specAtten = computeFftAmplitudeSpectrum(attenuated, sim.sampleRateHz, 1024);
    const specRx = computeFftAmplitudeSpectrum(sim.channelSignal, sim.sampleRateHz, 1024);
    const specOut = computeFftAmplitudeSpectrum(sim.recovered, sim.sampleRateHz, 1024);

    // Ensure shared channel function agrees on SNR/dB
    const checkCh = applyExistingChannelModel(
      sim.modulatedSignal,
      params.channelAttenuation,
      params.channelNoiseStdV,
      sim.tStart,
      1 / Math.max(1, sim.sampleRateHz),
      true,
      0,
    );

    return {
      attenuated,
      noise,
      fftFrequenciesHz: specTx.frequenciesHz,
      dfHz: specTx.dfHz,
      fftTx: specTx.magnitudesV,
      fftAtten: specAtten.magnitudesV,
      fftRx: specRx.magnitudesV,
      fftOut: specOut.magnitudesV,
      windowSnrDb: sim.measurements.channelSnrDb ?? checkCh.channelSnrDb,
    };
  }, [transmissionMode, sim, params.channelAttenuation, params.channelNoiseStdV]);

  const alpha = params.channelAttenuation;
  const sigma = params.channelNoiseStdV;
  const channelAttenDb = 20 * Math.log10(Math.max(0.05, alpha));

  const activeSnrDb =
    transmissionMode === 'direct'
      ? directSim?.channelSnrDb ?? null
      : sim.measurements.channelSnrDb;
  const activeNrmse =
    transmissionMode === 'direct'
      ? directSim?.nrmsePercent ?? 0
      : sim.measurements.recoveryNrmsePercent;
  const activeCorr =
    transmissionMode === 'direct'
      ? directSim?.corr ?? 1
      : sim.measurements.normalizedCorrelation;

  const isIdeal = alpha >= 0.999 && sigma <= 1e-6;
  const isAttenOnly = alpha < 0.999 && sigma <= 1e-6;
  const isNoiseOnly = alpha >= 0.999 && sigma > 1e-6;

  const channelConditionBadge = useMemo(() => {
    if (isIdeal) {
      return {
        label: 'Ideal Channel (α = 1.00, σ = 0.00 V)',
        desc: 'No attenuation and zero AWGN noise: s_ch(t) = s(t).',
        cls: 'bg-emerald-50 border-emerald-200 text-emerald-900',
      };
    }
    if (isAttenOnly) {
      return {
        label: `Attenuation Only (α = ${alpha.toFixed(2)}, σ = 0.00 V)`,
        desc: `Signal scaled by ${channelAttenDb.toFixed(1)} dB with zero additive noise (SNR = ∞ dB).`,
        cls: 'bg-sky-50 border-sky-200 text-sky-900',
      };
    }
    if (isNoiseOnly) {
      return {
        label: `AWGN Only · No Attenuation (α = 1.00, σ = ${sigma.toFixed(2)} V)`,
        desc: 'Channel gain α = 1.00 (0 dB loss), NOT an ideal channel because AWGN noise is active.',
        cls: 'bg-amber-50 border-amber-200 text-amber-900',
      };
    }
    return {
      label: `Attenuation + AWGN (α = ${alpha.toFixed(2)}, σ = ${sigma.toFixed(2)} V)`,
      desc: `Realistic impaired channel with ${channelAttenDb.toFixed(1)} dB path loss and σ = ${sigma.toFixed(2)} V additive Gaussian noise.`,
      cls: 'bg-rose-50 border-rose-200 text-rose-900',
    };
  }, [isIdeal, isAttenOnly, isNoiseOnly, alpha, sigma, channelAttenDb]);

  // Quick Math Signal Preset loader into Chapter 1 SignalData + handoff
  const handleLoadQuickMathSignal = (type: 'sinusoid' | 'triangular' | 'pulse') => {
    const nextSig = generateMathSignal({
      ...DEFAULT_MATH_SIGNAL_CONFIG,
      signalType: type,
      amplitudeV: 1.5,
      frequencyHz: 50,
      dutyCyclePercent: 35,
      pulsePolarity: 'bipolar',
      durationS: 0.1,
    });
    onUpdateChapter1Signal(nextSig);
    onChangeParams((prev) => ({
      ...prev,
      messageSource: 'chapter1-handoff',
    }));
  };

  // Active time & arrays for waveform plots
  const timeVec = transmissionMode === 'direct' && directSim ? directSim.time : sim.time;
  const tStartVal = transmissionMode === 'direct' && directSim ? directSim.tStart : sim.tStart;
  const tEndVal = transmissionMode === 'direct' && directSim ? directSim.tEnd : sim.tEnd;
  const activeFs =
    transmissionMode === 'direct' && directSim ? directSim.sampleRateHz : sim.sampleRateHz;

  const stageOriginal =
    transmissionMode === 'direct' && directSim ? directSim.original : sim.message;
  const stageTransmitted =
    transmissionMode === 'direct' && directSim ? directSim.transmitted : sim.modulatedSignal;
  const stageAttenuated =
    transmissionMode === 'direct' && directSim
      ? directSim.attenuated
      : (amChannelDetails?.attenuated ?? sim.modulatedSignal);
  const stageNoise =
    transmissionMode === 'direct' && directSim
      ? directSim.noise
      : (amChannelDetails?.noise ?? new Float64Array(sim.time.length));
  const stageReceived =
    transmissionMode === 'direct' && directSim ? directSim.received : sim.channelSignal;
  const stageFiltered =
    transmissionMode === 'direct' && directSim
      ? directSim.filtered
      : params.receiverArchitecture === 'superheterodyne'
        ? sim.superhetIfSignal
        : sim.demodulatorIntermediate;
  const stageRecovered =
    transmissionMode === 'direct' && directSim ? directSim.recovered : sim.recovered;

  // Plot 1: Original + Transmitted + After Attenuation
  const txAttenTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'st-orig',
        label: '1. Original Input m(t)',
        data: stageOriginal,
        color: '#2563eb',
        lineWidth: 2,
        visible: showStageOrig,
      },
      {
        id: 'st-tx',
        label: transmissionMode === 'am' ? '2. Transmitted s(t)' : '2. Transmitted x(t)',
        data: stageTransmitted,
        color: '#4f46e5',
        lineWidth: 1.4,
        alpha: 0.85,
        visible: showStageTx,
      },
      {
        id: 'st-atten',
        label: `3. After Attenuation (α=${alpha.toFixed(2)})`,
        data: stageAttenuated,
        color: '#0d9488',
        lineWidth: 1.5,
        dashed: true,
        visible: showStageAtten,
      },
    ],
    [
      stageOriginal,
      stageTransmitted,
      stageAttenuated,
      showStageOrig,
      showStageTx,
      showStageAtten,
      transmissionMode,
      alpha,
    ],
  );

  // Plot 2: AWGN Noise & Received Signal
  const noiseRxTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'st-rx',
        label: '5. Received Signal r(t) = α·tx + n(t)',
        data: stageReceived,
        color: '#b45309',
        lineWidth: 1.4,
        visible: showStageRx,
      },
      {
        id: 'st-noise',
        label: `4. Noise Component n(t) (σ=${sigma.toFixed(2)} V)`,
        data: stageNoise,
        color: '#e11d48',
        lineWidth: 1.15,
        alpha: 0.78,
        visible: showStageNoise,
      },
    ],
    [stageReceived, stageNoise, showStageRx, showStageNoise, sigma],
  );

  // Plot 3: Filtered, Demodulated/Recovered & Final Output vs Original
  const recoveryTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'st-orig-cmp',
        label: '1. Original Input m(t)',
        data: stageOriginal,
        color: '#2563eb',
        lineWidth: 1.9,
        visible: showStageOrig,
      },
      {
        id: 'st-filt',
        label:
          transmissionMode === 'direct'
            ? '6. LPF Output'
            : params.receiverArchitecture === 'superheterodyne'
              ? '6. IF Stage Signal'
              : params.demodulatorMode === 'coherent'
                ? '6. Mixer Intermediate'
                : '6. Diode-RC vC(t)',
        data: stageFiltered,
        color: '#d97706',
        lineWidth: 1.2,
        dashed: true,
        alpha: 0.8,
        visible: showStageFiltered && transmissionMode === 'am',
      },
      {
        id: 'st-rec',
        label:
          transmissionMode === 'direct'
            ? '7–8. Filtered / Final Output'
            : '7–8. Demodulated & Final Output',
        data: stageRecovered,
        color: '#059669',
        lineWidth: 2,
        visible: showStageRecovered,
      },
    ],
    [
      stageOriginal,
      stageFiltered,
      stageRecovered,
      showStageOrig,
      showStageFiltered,
      showStageRecovered,
      transmissionMode,
      params.receiverArchitecture,
      params.demodulatorMode,
    ],
  );

  // Frequency-domain spectra traces
  const specFreqs =
    transmissionMode === 'direct' && directSim
      ? directSim.fftFrequenciesHz
      : (amChannelDetails?.fftFrequenciesHz ?? new Float64Array(0));
  const specDf =
    transmissionMode === 'direct' && directSim
      ? directSim.fftFrequenciesHz.length > 1
        ? directSim.fftFrequenciesHz[1] - directSim.fftFrequenciesHz[0]
        : 1
      : (amChannelDetails?.dfHz ?? 1);

  const specTraces: SpectrumOverlayTrace[] = useMemo(() => {
    if (transmissionMode === 'direct' && directSim) {
      return [
        {
          id: 'sp-tx',
          label: 'Transmitted |X(f)|',
          magnitudesV: directSim.fftTransmittedV,
          color: '#4f46e5',
          visible: showSpecTx,
        },
        {
          id: 'sp-rx',
          label: 'Received |R(f)| (αX + N)',
          magnitudesV: directSim.fftReceivedV,
          color: '#b45309',
          visible: showSpecRx,
        },
        {
          id: 'sp-out',
          label: 'Filtered Output |Y(f)|',
          magnitudesV: directSim.fftFilteredV,
          color: '#059669',
          dashed: true,
          visible: showSpecOut,
        },
      ];
    }
    return [
      {
        id: 'sp-tx',
        label: 'Transmitted |S_tx(f)|',
        magnitudesV: amChannelDetails?.fftTx ?? new Float64Array(0),
        color: '#4f46e5',
        visible: showSpecTx,
      },
      {
        id: 'sp-atten',
        label: 'After Attenuation α|S_tx(f)|',
        magnitudesV: amChannelDetails?.fftAtten ?? new Float64Array(0),
        color: '#0d9488',
        dashed: true,
        visible: showSpecAtten,
      },
      {
        id: 'sp-rx',
        label: 'Received |R(f)| (Channel)',
        magnitudesV: amChannelDetails?.fftRx ?? new Float64Array(0),
        color: '#b45309',
        visible: showSpecRx,
      },
      {
        id: 'sp-out',
        label: 'Demodulated Output |V_rec(f)|',
        magnitudesV: amChannelDetails?.fftOut ?? new Float64Array(0),
        color: '#059669',
        visible: showSpecOut,
      },
    ];
  }, [
    transmissionMode,
    directSim,
    amChannelDetails,
    showSpecTx,
    showSpecAtten,
    showSpecRx,
    showSpecOut,
  ]);

  const defaultSpecMaxHz =
    transmissionMode === 'direct'
      ? Math.max(
          params.lpfCutoffHz * 2.5,
          (params.messageSource === 'chapter1-handoff'
            ? chapter1Signal.params.highestFreqHz
            : params.fm) * 4,
          400,
        )
      : Math.max(params.fc * 1.65, params.fc + params.fm * 4, 4000);

  const handleSelectUploadedMedia = useCallback(
    (signalId: string) => {
      setSelectedMediaId(signalId);
      const found = uploadedMediaSignals.find((s) => s.id === signalId);
      if (!found) return;
      onUpdateChapter1Signal(found);
      onChangeParams((prev) => ({
        ...prev,
        messageSource: 'chapter1-handoff',
      }));
    },
    [uploadedMediaSignals, onUpdateChapter1Signal, onChangeParams],
  );

  // Run Transmission explicitly on the selected uploaded audio (does NOT auto-reprocess on slider changes)
  const handleRunTransmission = useCallback(() => {
    const targetSignal = selectedUploadedMedia;
    if (!targetSignal) return;

    // Ensure the active simulator signal is connected to the selected uploaded audio
    if (chapter1Signal.id !== targetSignal.id) {
      onUpdateChapter1Signal(targetSignal);
    }
    if (params.messageSource !== 'chapter1-handoff') {
      onChangeParams((prev) => ({
        ...prev,
        messageSource: 'chapter1-handoff',
      }));
    }

    const stages =
      transmissionMode === 'am'
        ? processSignalThroughAmChannelStages(targetSignal, params)
        : processSignalThroughDirectChannelStages(targetSignal, params);

    if (stages.original.length === 0) return;

    const originalUrl = createWavBlobUrl(stages.original, stages.fsBase);
    const transmittedUrl = createWavBlobUrl(stages.transmitted, stages.fsChannel);
    const attenuatedUrl = createWavBlobUrl(stages.attenuated, stages.fsChannel);
    const noiseUrl =
      params.channelNoiseStdV > 1e-6
        ? createWavBlobUrl(stages.noise, stages.fsChannel)
        : null;
    const receivedUrl = createWavBlobUrl(stages.received, stages.fsChannel);
    const filteredUrl = createWavBlobUrl(stages.filtered, stages.fsBase);
    const recoveredUrl = createWavBlobUrl(stages.recovered, stages.fsBase);
    const finalUrl = createWavBlobUrl(stages.finalReconstructed, stages.fsBase);

    runCounterRef.current += 1;
    const summaryLabel =
      transmissionMode === 'direct'
        ? `Direct Baseband (LPF ${params.lpfCutoffHz} Hz)`
        : `${params.modulationMode.toUpperCase()}${
            params.modulationMode === 'ssb-sc' ? `-${params.ssbSideband.toUpperCase()}` : ''
          } · ${params.demodulatorMode === 'coherent' ? 'Coherent' : 'Envelope'} · fc=${params.fc} Hz`;

    const nextRun: TransmissionRunResult = {
      runNumber: runCounterRef.current,
      sourceId: targetSignal.id,
      sourceLabel: targetSignal.label,
      fileName: targetSignal.metadata.fileName ?? targetSignal.label,
      transmissionMode,
      modulationMode: params.modulationMode,
      ssbSideband: params.ssbSideband,
      demodulatorMode: params.demodulatorMode,
      summaryLabel,
      alpha: params.channelAttenuation,
      sigma: params.channelNoiseStdV,
      fsBase: stages.fsBase,
      fsChannel: stages.fsChannel,
      originalUrl,
      transmittedUrl,
      attenuatedUrl,
      noiseUrl,
      receivedUrl,
      filteredUrl,
      recoveredUrl,
      finalUrl,
      rmsOriginal: computeArrayRms(stages.original),
      rmsTransmitted: computeArrayRms(stages.transmitted),
      rmsAttenuated: computeArrayRms(stages.attenuated),
      rmsNoise: computeArrayRms(stages.noise),
      rmsReceived: computeArrayRms(stages.received),
      rmsFiltered: computeArrayRms(stages.filtered),
      rmsRecovered: computeArrayRms(stages.recovered),
      rmsFinal: computeArrayRms(stages.finalReconstructed),
      nrmsePercent: stages.nrmsePercent,
      corr: stages.corr,
      channelAttenuationDb: stages.channelAttenuationDb,
      channelSnrDb: stages.channelSnrDb,
      durationProcS: stages.original.length / stages.fsBase,
    };

    const oldPrev = previousRunRef.current;
    const oldCurr = currentRunRef.current;
    if (oldPrev) revokeRunUrls(oldPrev);
    setPreviousRun(oldCurr);
    setCurrentRun(nextRun);
  }, [
    selectedUploadedMedia,
    chapter1Signal.id,
    params,
    transmissionMode,
    onUpdateChapter1Signal,
    onChangeParams,
    revokeRunUrls,
  ]);

  const isSettingsChangedSinceRun = Boolean(
    currentRun &&
      (Math.abs(currentRun.alpha - params.channelAttenuation) > 1e-4 ||
        Math.abs(currentRun.sigma - params.channelNoiseStdV) > 1e-4 ||
        currentRun.transmissionMode !== transmissionMode ||
        (transmissionMode === 'am' &&
          (currentRun.modulationMode !== params.modulationMode ||
            currentRun.ssbSideband !== params.ssbSideband ||
            currentRun.demodulatorMode !== params.demodulatorMode)) ||
        (selectedUploadedMedia && currentRun.sourceId !== selectedUploadedMedia.id)),
  );

  const hasVideoTrack = Boolean(
    selectedUploadedMedia &&
      selectedUploadedMedia.signalType === 'video-audio' &&
      selectedUploadedMedia.metadata.videoObjectUrl,
  );

  const activeSourceLabel =
    params.messageSource === 'chapter1-handoff'
      ? `${chapter1Signal.label} (${chapter1Signal.signalType}, fs = ${chapter1Signal.sampleRateHz} Hz)`
      : `Built-in Tone (${params.am.toFixed(2)} V, ${params.fm} Hz)`;

  return (
    <div className="space-y-4">
      {/* Header & Shared Channel Architecture Summary */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              Practical Channel Effects Laboratory
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Inspect attenuation (α), Additive White Gaussian Noise (σ), SNR, and stage-by-stage signal reconstruction across direct baseband and AM transmission using the shared communication channel.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 text-[11px] font-mono tabular-nums bg-slate-100 border border-slate-200 rounded text-slate-700">
              Source: {activeSourceLabel}
            </span>
            <button
              type="button"
              onClick={onSwitchToChapter1}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded hover:bg-slate-100 text-slate-800 cursor-pointer whitespace-nowrap"
            >
              Ch 1 · Upload Audio / Video
            </button>
          </div>
        </div>

        {/* Row 1: Signal Source + Transmission Scheme */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          {/* Signal Source & Quick Input Selection */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <Waves className="w-3.5 h-3.5 text-blue-600" />
                Input Signal Source
              </span>
              <span className="text-[11px] font-mono text-slate-500">
                {params.messageSource === 'chapter1-handoff' ? 'Ch. 1 Handoff' : 'Built-in Cosine'}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onChangeParams((prev) => ({ ...prev, messageSource: 'builtin-tone' }))
                }
                className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                  params.messageSource === 'builtin-tone'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                Built-in Tone
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedUploadedMedia) {
                    handleSelectUploadedMedia(selectedUploadedMedia.id);
                  } else {
                    onChangeParams((prev) => ({ ...prev, messageSource: 'chapter1-handoff' }));
                  }
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                  params.messageSource === 'chapter1-handoff'
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {selectedUploadedMedia
                  ? `Uploaded: ${selectedUploadedMedia.metadata.fileName ?? selectedUploadedMedia.label}`
                  : `Ch. 1 Active (${chapter1Signal.signalType})`}
              </button>

              <span className="text-[11px] text-slate-400 self-center mx-0.5">|</span>

              <button
                type="button"
                onClick={() => handleLoadQuickMathSignal('sinusoid')}
                className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
              >
                Sinusoid
              </button>
              <button
                type="button"
                onClick={() => handleLoadQuickMathSignal('triangular')}
                className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
              >
                Triangular
              </button>
              <button
                type="button"
                onClick={() => handleLoadQuickMathSignal('pulse')}
                className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
              >
                Pulse
              </button>
            </div>
          </div>

          {/* Transmission & Modulation Pipeline */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-indigo-600" />
                Transmission &amp; Modulation Pipeline
              </span>
              <span className="text-[11px] font-mono text-slate-500">
                {transmissionMode === 'direct'
                  ? `Direct Baseband (LPF ${params.lpfCutoffHz} Hz)`
                  : `${params.modulationMode.toUpperCase()} · fc=${params.fc} Hz`}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setTransmissionMode('am');
                  onSelectMode('dsb-fc');
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                  transmissionMode === 'am' && params.modulationMode === 'dsb-fc'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                Conventional AM (DSB-FC)
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransmissionMode('am');
                  onSelectMode('dsb-sc');
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                  transmissionMode === 'am' && params.modulationMode === 'dsb-sc'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                DSB-SC
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransmissionMode('am');
                  onSelectSideband('usb');
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                  transmissionMode === 'am' &&
                  params.modulationMode === 'ssb-sc' &&
                  params.ssbSideband === 'usb'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                SSB-USB
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransmissionMode('am');
                  onSelectSideband('lsb');
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                  transmissionMode === 'am' &&
                  params.modulationMode === 'ssb-sc' &&
                  params.ssbSideband === 'lsb'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                SSB-LSB
              </button>
              <button
                type="button"
                onClick={() => setTransmissionMode('direct')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer ${
                  transmissionMode === 'direct'
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                Direct Baseband
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: Shared Channel Parameters + Practical Channel Experiments */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 pt-3 border-t border-slate-200">
          {/* Shared Channel Controls (Exact same state as ControlDeck) */}
          <div className="xl:col-span-6 space-y-3 bg-slate-50/70 border border-slate-200 rounded-lg p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-amber-600" />
                Shared Communication Channel (α &amp; AWGN σ)
              </h2>
              <span className="text-[11px] font-mono text-slate-500">
                Synced with Ch 2 · AM Lab
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="ch-tab-atten" className="text-slate-700">
                    Channel Gain (α)
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {alpha.toFixed(2)} ({channelAttenDb.toFixed(1)} dB)
                  </span>
                </div>
                <input
                  id="ch-tab-atten"
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.02}
                  value={alpha}
                  onChange={(e) =>
                    onChangeParams((prev) => ({
                      ...prev,
                      channelAttenuation: parseFloat(e.target.value),
                    }))
                  }
                  className="w-full lab-slider"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="ch-tab-noise" className="text-slate-700">
                    AWGN Noise (σ)
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {sigma.toFixed(2)} V
                  </span>
                </div>
                <input
                  id="ch-tab-noise"
                  type="range"
                  min={0}
                  max={1.0}
                  step={0.02}
                  value={sigma}
                  onChange={(e) =>
                    onChangeParams((prev) => ({
                      ...prev,
                      channelNoiseStdV: parseFloat(e.target.value),
                    }))
                  }
                  className="w-full lab-slider"
                />
              </div>
            </div>

            {/* Channel Condition Banner */}
            <div className={`px-3 py-2 rounded border text-xs ${channelConditionBadge.cls}`}>
              <div className="font-semibold">{channelConditionBadge.label}</div>
              <div className="text-[11px] opacity-90 mt-0.5">{channelConditionBadge.desc}</div>
            </div>
          </div>

          {/* 4 Practical Channel Experiment Presets + Metrics */}
          <div className="xl:col-span-6 space-y-3 bg-slate-50/70 border border-slate-200 rounded-lg p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-blue-600" />
                Practical Channel Experiments
              </h2>
              <span className="text-[11px] text-slate-500">One-click presets</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() =>
                  onChangeParams((prev) => ({
                    ...prev,
                    channelAttenuation: 1.0,
                    channelNoiseStdV: 0.0,
                  }))
                }
                className={`p-2 text-left rounded border cursor-pointer transition-colors ${
                  isIdeal
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="text-xs font-semibold">Ideal Channel</div>
                <div className="text-[10px] font-mono opacity-85 mt-0.5">α = 1.00, σ = 0.00 V</div>
              </button>

              <button
                type="button"
                onClick={() =>
                  onChangeParams((prev) => ({
                    ...prev,
                    channelAttenuation: 0.35,
                    channelNoiseStdV: 0.0,
                  }))
                }
                className={`p-2 text-left rounded border cursor-pointer transition-colors ${
                  isAttenOnly
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="text-xs font-semibold">Attenuation Only</div>
                <div className="text-[10px] font-mono opacity-85 mt-0.5">α = 0.35, σ = 0.00 V</div>
              </button>

              <button
                type="button"
                onClick={() =>
                  onChangeParams((prev) => ({
                    ...prev,
                    channelAttenuation: 1.0,
                    channelNoiseStdV: 0.35,
                  }))
                }
                className={`p-2 text-left rounded border cursor-pointer transition-colors ${
                  isNoiseOnly
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="text-xs font-semibold">AWGN Only</div>
                <div className="text-[10px] font-mono opacity-85 mt-0.5">α = 1.00, σ = 0.35 V</div>
              </button>

              <button
                type="button"
                onClick={() =>
                  onChangeParams((prev) => ({
                    ...prev,
                    channelAttenuation: 0.4,
                    channelNoiseStdV: 0.3,
                  }))
                }
                className={`p-2 text-left rounded border cursor-pointer transition-colors ${
                  !isIdeal && !isAttenOnly && !isNoiseOnly
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="text-xs font-semibold">Atten + AWGN</div>
                <div className="text-[10px] font-mono opacity-85 mt-0.5">α = 0.40, σ = 0.30 V</div>
              </button>
            </div>

            {/* Live Channel & Reconstruction Measurements */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <div className="text-[10px] text-slate-500">Channel Gain</div>
                <div className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                  {alpha.toFixed(2)} ({channelAttenDb.toFixed(1)} dB)
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <div className="text-[10px] text-slate-500">Channel SNR</div>
                <div className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                  {activeSnrDb !== null ? `${activeSnrDb.toFixed(1)} dB` : '∞ dB (Noiseless)'}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <div className="text-[10px] text-slate-500">Recovery NRMSE</div>
                <div
                  className={`text-xs font-mono font-semibold tabular-nums ${
                    activeNrmse > 15
                      ? 'text-rose-700'
                      : activeNrmse > 6
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {activeNrmse.toFixed(1)}%
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <div className="text-[10px] text-slate-500">Correlation ρ</div>
                <div className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                  {activeCorr >= 0 ? '+' : ''}
                  {activeCorr.toFixed(3)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Oscilloscope / Stage Trace Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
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
              onClick={() => onZoomWheel(0.7, 0.5)}
              className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 border-r border-slate-200 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              Zoom In
            </button>
            <button
              type="button"
              onClick={() => onZoomWheel(1.4, 0.5)}
              className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 border-r border-slate-200 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
            >
              <ZoomOut className="w-3.5 h-3.5" />
              Zoom Out
            </button>
            <button
              type="button"
              onClick={onResetZoom}
              className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 ml-1">
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={showStageOrig}
                onChange={(e) => setShowStageOrig(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Original</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={showStageTx}
                onChange={(e) => setShowStageTx(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Transmitted</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={showStageAtten}
                onChange={(e) => setShowStageAtten(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Attenuated</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={showStageNoise}
                onChange={(e) => setShowStageNoise(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Noise</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={showStageRx}
                onChange={(e) => setShowStageRx(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Received</span>
            </label>
            {transmissionMode === 'am' && (
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showStageFiltered}
                  onChange={(e) => setShowStageFiltered(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                />
                <span>Filtered/Interm.</span>
              </label>
            )}
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={showStageRecovered}
                onChange={(e) => setShowStageRecovered(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Final Output</span>
            </label>
          </div>
        </div>

        <div className="text-[11px] font-mono tabular-nums text-slate-500">
          Window: {(tStartVal * 1000).toFixed(2)} → {(tEndVal * 1000).toFixed(2)} ms ·{' '}
          {cyclesVisible.toFixed(2)} cycles · fs = {(activeFs / 1000).toFixed(1)} kHz
        </div>
      </div>

      {/* Stage-by-Stage Time-Domain Plots */}
      <div className="space-y-3">
        <WaveformPlot
          title="Stage 1–3 · Original Input, Transmitted &amp; After Attenuation"
          equation={
            transmissionMode === 'am'
              ? 'm(t) → s_tx(t) → α·s_tx(t)'
              : 'x(t) → x_tx(t) → α·x_tx(t)'
          }
          rightSummary={`α = ${alpha.toFixed(2)} (${channelAttenDb.toFixed(1)} dB)`}
          time={timeVec}
          tStart={tStartVal}
          tEnd={tEndVal}
          traces={txAttenTraces}
          hoverTimeS={hoverTimeS}
          onHoverTimeChange={onHoverTimeChange}
          onZoomWheel={onZoomWheel}
          onPanDelta={onPanDelta}
          onResetZoom={onResetZoom}
          height={185}
        />

        <WaveformPlot
          title="Stage 4–5 · AWGN Noise Component &amp; Received Channel Signal"
          equation="r(t) = α·s_tx(t) + n(t),  n(t) ~ N(0, σ²)"
          rightSummary={`σ = ${sigma.toFixed(2)} V · SNR = ${
            activeSnrDb !== null ? `${activeSnrDb.toFixed(1)} dB` : '∞ dB'
          }`}
          time={timeVec}
          tStart={tStartVal}
          tEnd={tEndVal}
          traces={noiseRxTraces}
          hoverTimeS={hoverTimeS}
          onHoverTimeChange={onHoverTimeChange}
          onZoomWheel={onZoomWheel}
          onPanDelta={onPanDelta}
          onResetZoom={onResetZoom}
          height={185}
        />

        <WaveformPlot
          title="Stage 6–8 · Filtered, Demodulated &amp; Final Reconstructed Output"
          equation={
            transmissionMode === 'direct'
              ? `y(t) = LPF_${params.lpfCutoffHz}Hz{ r(t) } vs. Original x(t)`
              : `${params.demodulatorMode === 'coherent' ? 'Coherent Demod + LPF' : 'Envelope Detector'} Output v_rec(t) vs. m(t)`
          }
          rightSummary={`NRMSE = ${activeNrmse.toFixed(1)}% · Corr ρ = ${activeCorr.toFixed(3)}`}
          time={timeVec}
          tStart={tStartVal}
          tEnd={tEndVal}
          traces={recoveryTraces}
          hoverTimeS={hoverTimeS}
          onHoverTimeChange={onHoverTimeChange}
          onZoomWheel={onZoomWheel}
          onPanDelta={onPanDelta}
          onResetZoom={onResetZoom}
          height={200}
        />
      </div>

      {/* Stage-by-Stage Frequency-Domain Spectrum Overlay */}
      <div className="space-y-2">
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-900">Spectrum Stage Overlay:</span>
          <div className="flex flex-wrap items-center gap-3 text-slate-700">
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={showSpecTx}
                onChange={(e) => setShowSpecTx(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Transmitted</span>
            </label>
            {transmissionMode === 'am' && (
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showSpecAtten}
                  onChange={(e) => setShowSpecAtten(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                />
                <span>After Attenuation</span>
              </label>
            )}
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={showSpecRx}
                onChange={(e) => setShowSpecRx(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Received (Channel)</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={showSpecOut}
                onChange={(e) => setShowSpecOut(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Final Reconstructed</span>
            </label>
          </div>
        </div>

        <ChannelSpectrumOverlayPlot
          title="Frequency-Domain Stage Comparison · Transmitted vs. Channel vs. Final Output"
          subtitle={`Δf = ${specDf.toFixed(2)} Hz · fs = ${(activeFs / 1000).toFixed(1)} kHz`}
          frequenciesHz={specFreqs}
          dfHz={specDf}
          maxFreqDefaultHz={defaultSpecMaxHz}
          traces={specTraces}
        />
      </div>

      {/* Uploaded Audio Input Selection, Run Transmission & Stage-by-Stage Audio/Video Playback */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
              <AudioLines className="w-4 h-4 text-blue-600" />
              Uploaded Audio Input, Channel Transmission &amp; Stage Playback
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Select an audio file already uploaded in Ch 1 · Signals, apply the shared channel settings (α, σ), and run transmission to inspect and listen to each stage.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedUploadedMedia && (
              <button
                type="button"
                onClick={handleRunTransmission}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded cursor-pointer whitespace-nowrap shadow-xs"
              >
                <Play className="w-3.5 h-3.5" />
                Run Transmission
              </button>
            )}
            <button
              type="button"
              onClick={onSwitchToChapter1}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 rounded cursor-pointer whitespace-nowrap"
            >
              Ch 1 · Signals Upload
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {/* Audio Input Selector */}
          {selectedUploadedMedia ? (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                <div className="lg:col-span-5 space-y-1">
                  <label
                    htmlFor="practical-audio-select"
                    className="text-xs font-semibold text-slate-800 block"
                  >
                    Uploaded Audio Source (from existing simulator)
                  </label>
                  <select
                    id="practical-audio-select"
                    value={selectedUploadedMedia.id}
                    onChange={(e) => handleSelectUploadedMedia(e.target.value)}
                    className="w-full text-xs bg-white border border-slate-300 rounded px-2.5 py-1.5 text-slate-900 font-medium"
                  >
                    {(uploadedMediaSignals.length > 0
                      ? uploadedMediaSignals
                      : [selectedUploadedMedia]
                    ).map((sig) => (
                      <option key={sig.id} value={sig.id}>
                        {sig.metadata.fileName ?? sig.label} · {sig.durationS.toFixed(2)} s ·{' '}
                        {sig.sampleRateHz.toLocaleString()} Hz
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <div className="text-slate-500">Filename</div>
                    <div
                      className="font-mono font-semibold text-slate-900 truncate"
                      title={selectedUploadedMedia.metadata.fileName ?? selectedUploadedMedia.label}
                    >
                      {selectedUploadedMedia.metadata.fileName ?? selectedUploadedMedia.label}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <div className="text-slate-500">Duration</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums">
                      {selectedUploadedMedia.durationS.toFixed(2)} s
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <div className="text-slate-500">Sampling Freq (fs)</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums">
                      {selectedUploadedMedia.sampleRateHz.toLocaleString()} Hz
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <div className="text-slate-500">Audio Info / BW</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums">
                      {selectedUploadedMedia.params.highestFreqHz.toLocaleString()} Hz ·{' '}
                      {selectedUploadedMedia.metadata.channels ?? 1} ch
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
                <span>
                  Target pipeline:{' '}
                  <strong className="text-slate-900">
                    {transmissionMode === 'direct'
                      ? `Direct Baseband (LPF ${params.lpfCutoffHz} Hz)`
                      : `${params.modulationMode.toUpperCase()} (${params.demodulatorMode}, fc = ${params.fc} Hz)`}
                  </strong>{' '}
                  · Channel: α = {alpha.toFixed(2)}, σ = {sigma.toFixed(2)} V
                </span>
                <span className="font-mono">
                  {selectedUploadedMedia.samplingInfo.nyquistConditionMet
                    ? `Nyquist OK (fs/2 = ${(selectedUploadedMedia.sampleRateHz / 2).toLocaleString()} Hz)`
                    : 'Nyquist Warning'}
                </span>
              </div>
            </div>
          ) : (
            <div className="border border-dashed border-slate-300 rounded-lg p-5 bg-slate-50 text-center space-y-2.5">
              <p className="text-xs font-medium text-slate-800">
                No uploaded audio file is currently available in the simulator.
              </p>
              <p className="text-xs text-slate-500 max-w-xl mx-auto">
                Upload an audio file (such as WAV, MP3, or video with audio) through the existing{' '}
                <strong className="text-slate-700">Ch 1 · Signals</strong> upload interface, then return to this tab to select it and run it through the communication channel.
              </p>
              <button
                type="button"
                onClick={onSwitchToChapter1}
                className="px-3.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded cursor-pointer"
              >
                Open Ch 1 · Signals to Upload Audio
              </button>
            </div>
          )}

          {/* Settings-Changed Prompt without auto-overwriting previous output */}
          {isSettingsChangedSinceRun && currentRun && (
            <div className="px-3.5 py-2.5 rounded border border-amber-200 bg-amber-50 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                Channel or modulation settings changed (current: α = {alpha.toFixed(2)}, σ ={' '}
                {sigma.toFixed(2)} V vs. Run #{currentRun.runNumber}: α ={' '}
                {currentRun.alpha.toFixed(2)}, σ = {currentRun.sigma.toFixed(2)} V). Click{' '}
                <strong>Run Transmission</strong> to reprocess and compare against the previous output.
              </span>
              <button
                type="button"
                onClick={handleRunTransmission}
                className="px-3 py-1 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded cursor-pointer whitespace-nowrap"
              >
                Run Transmission Again
              </button>
            </div>
          )}

          {/* Stage-by-Stage Transmission Results & Playback */}
          {currentRun ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded px-3 py-2 text-slate-700">
                <span className="font-semibold text-slate-900">
                  Run #{currentRun.runNumber} ({currentRun.fileName})
                </span>
                <span>{currentRun.summaryLabel}</span>
                <span>α = {currentRun.alpha.toFixed(2)} ({currentRun.channelAttenuationDb.toFixed(1)} dB)</span>
                <span>σ = {currentRun.sigma.toFixed(2)} V</span>
                <span>
                  SNR ={' '}
                  {currentRun.channelSnrDb !== null
                    ? `${currentRun.channelSnrDb.toFixed(1)} dB`
                    : '∞ dB'}
                </span>
                <span>Baseband fs = {currentRun.fsBase} Hz</span>
                <span>Channel fs = {currentRun.fsChannel} Hz</span>
                <span>NRMSE = {currentRun.nrmsePercent.toFixed(1)}%</span>
                <span>Corr ρ = {currentRun.corr.toFixed(3)}</span>
              </div>

              {/* 8-Stage Audio Playback Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {[
                  {
                    step: '1. Original Uploaded Audio',
                    desc: `Unchanged input · fs = ${currentRun.fsBase} Hz · RMS = ${currentRun.rmsOriginal.toFixed(3)} V`,
                    url: currentRun.originalUrl,
                  },
                  {
                    step: '2. Transmitted Audio',
                    desc:
                      currentRun.transmissionMode === 'am'
                        ? `AM TX · fs = ${currentRun.fsChannel} Hz · RMS = ${currentRun.rmsTransmitted.toFixed(3)} V`
                        : `Baseband TX · fs = ${currentRun.fsChannel} Hz · RMS = ${currentRun.rmsTransmitted.toFixed(3)} V`,
                    url: currentRun.transmittedUrl,
                  },
                  {
                    step: '3. Audio After Attenuation',
                    desc: `Scaled by α = ${currentRun.alpha.toFixed(2)} (${currentRun.channelAttenuationDb.toFixed(1)} dB) · RMS = ${currentRun.rmsAttenuated.toFixed(3)} V`,
                    url: currentRun.attenuatedUrl,
                  },
                  {
                    step: '4. Noise Component n(t)',
                    desc:
                      currentRun.sigma > 1e-6
                        ? `AWGN σ = ${currentRun.sigma.toFixed(2)} V · fs = ${currentRun.fsChannel} Hz · RMS = ${currentRun.rmsNoise.toFixed(3)} V`
                        : 'Zero AWGN noise (σ = 0.00 V)',
                    url: currentRun.noiseUrl,
                  },
                  {
                    step: '5. Received Audio (After Channel)',
                    desc: `α·tx + n(t) · fs = ${currentRun.fsChannel} Hz · RMS = ${currentRun.rmsReceived.toFixed(3)} V`,
                    url: currentRun.receivedUrl,
                  },
                  {
                    step: '6. Filtered Audio',
                    desc: `Post-filter · fs = ${currentRun.fsBase} Hz · RMS = ${currentRun.rmsFiltered.toFixed(3)} V`,
                    url: currentRun.filteredUrl,
                  },
                  {
                    step: '7. Demodulated / Recovered Audio',
                    desc: `Recovered · fs = ${currentRun.fsBase} Hz · RMS = ${currentRun.rmsRecovered.toFixed(3)} V`,
                    url: currentRun.recoveredUrl,
                  },
                  {
                    step: '8. Final Reconstructed Audio',
                    desc: `Final output · fs = ${currentRun.fsBase} Hz · RMS = ${currentRun.rmsFinal.toFixed(3)} V`,
                    url: currentRun.finalUrl,
                  },
                ].map((item) => (
                  <div
                    key={item.step}
                    className="border border-slate-200 rounded-lg p-3 bg-slate-50/40 space-y-2"
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                        <Volume2 className="w-3.5 h-3.5 text-slate-500" />
                        {item.step}
                      </div>
                      <div className="text-[11px] text-slate-500">{item.desc}</div>
                    </div>
                    {item.url ? (
                      <audio src={item.url} controls className="w-full h-8" />
                    ) : (
                      <div className="text-[11px] text-slate-400 italic py-1.5">
                        No noise component when σ = 0.00 V
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Previous Run vs Current Run Reprocessing Comparison */}
              {previousRun && (
                <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/60 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900">
                      Reprocessing Comparison · Run #{previousRun.runNumber} (Previous) vs. Run #
                      {currentRun.runNumber} (Current)
                    </h3>
                    <span className="text-[11px] font-mono text-slate-500">
                      Original audio stays preserved for A/B listening
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800">
                          Previous Run #{previousRun.runNumber}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600">
                          α={previousRun.alpha.toFixed(2)}, σ={previousRun.sigma.toFixed(2)}V · SNR{' '}
                          {previousRun.channelSnrDb !== null
                            ? `${previousRun.channelSnrDb.toFixed(1)} dB`
                            : '∞'}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-600">
                        {previousRun.summaryLabel} · NRMSE = {previousRun.nrmsePercent.toFixed(1)}% ·
                        ρ = {previousRun.corr.toFixed(3)}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <div>
                          <div className="text-[10px] text-slate-500 mb-1">Previous Received</div>
                          <audio src={previousRun.receivedUrl} controls className="w-full h-8" />
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500 mb-1">
                            Previous Reconstructed
                          </div>
                          <audio src={previousRun.finalUrl} controls className="w-full h-8" />
                        </div>
                      </div>
                    </div>

                    <div className="bg-white border border-blue-200 rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-blue-900">
                          Current Run #{currentRun.runNumber}
                        </span>
                        <span className="font-mono text-[11px] text-blue-800">
                          α={currentRun.alpha.toFixed(2)}, σ={currentRun.sigma.toFixed(2)}V · SNR{' '}
                          {currentRun.channelSnrDb !== null
                            ? `${currentRun.channelSnrDb.toFixed(1)} dB`
                            : '∞'}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-600">
                        {currentRun.summaryLabel} · NRMSE = {currentRun.nrmsePercent.toFixed(1)}% ·
                        ρ = {currentRun.corr.toFixed(3)}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <div>
                          <div className="text-[10px] text-slate-500 mb-1">Current Received</div>
                          <audio src={currentRun.receivedUrl} controls className="w-full h-8" />
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500 mb-1">
                            Current Reconstructed
                          </div>
                          <audio src={currentRun.finalUrl} controls className="w-full h-8" />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : selectedUploadedMedia ? (
            <div className="border border-dashed border-slate-300 rounded-lg p-4 bg-slate-50 text-xs text-slate-600">
              Selected audio <strong>{selectedUploadedMedia.metadata.fileName ?? selectedUploadedMedia.label}</strong> is ready. Click{' '}
              <strong>Run Transmission</strong> above to pass it through the active pipeline and channel (α ={' '}
              {alpha.toFixed(2)}, σ = {sigma.toFixed(2)} V) and listen to every stage.
            </div>
          ) : null}

          {/* Synchronized Video Stage Previews (for uploaded video-audio) */}
          {hasVideoTrack && selectedUploadedMedia?.metadata.videoObjectUrl && (
            <div className="space-y-3 pt-2 border-t border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                  <Film className="w-4 h-4 text-indigo-600" />
                  Synchronized Video Stage Previews (Original Frame Rate &amp; Duration Preserved)
                </h3>
                <span className="text-[11px] font-mono text-slate-500">
                  Duration: {selectedUploadedMedia.durationS.toFixed(2)} s ·{' '}
                  {selectedUploadedMedia.sampleRateHz} Hz audio
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <SyncedVideoStageCard
                  title="Original Video"
                  subtitle="Preserved original video and native audio track"
                  videoUrl={selectedUploadedMedia.metadata.videoObjectUrl}
                  audioUrl={null}
                  nativeAudio
                  badgeText="Original"
                  badgeTone="slate"
                />

                <SyncedVideoStageCard
                  title="Received Video (Post-Channel)"
                  subtitle="Original video frames synced with post-channel received audio"
                  videoUrl={selectedUploadedMedia.metadata.videoObjectUrl}
                  audioUrl={currentRun?.receivedUrl ?? null}
                  badgeText={
                    currentRun
                      ? `α=${currentRun.alpha.toFixed(2)}, σ=${currentRun.sigma.toFixed(2)}V`
                      : `α=${alpha.toFixed(2)}, σ=${sigma.toFixed(2)}V`
                  }
                  badgeTone="amber"
                  onRequestGenerate={handleRunTransmission}
                />

                <SyncedVideoStageCard
                  title="Final Reconstructed Video"
                  subtitle="Original video frames synced with final demodulated & filtered audio"
                  videoUrl={selectedUploadedMedia.metadata.videoObjectUrl}
                  audioUrl={currentRun?.finalUrl ?? null}
                  badgeText={
                    currentRun
                      ? `NRMSE ${currentRun.nrmsePercent.toFixed(1)}%`
                      : 'Ready'
                  }
                  badgeTone="emerald"
                  onRequestGenerate={handleRunTransmission}
                />
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
