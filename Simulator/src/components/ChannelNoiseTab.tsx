import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  FileAudio,
  FileVideo,
  Info,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ChannelMessageSource,
  ChannelNoiseOutput,
  ChannelNoiseParams,
  ChannelSignalMode,
  runChannelNoiseSimulation,
  SnrCurvePoint,
} from '../dsp/channelNoiseEngine';
import type {
  ChannelNoiseWorkerRequest,
  ChannelNoiseWorkerResponse,
} from '../dsp/channelNoiseWorker';
import {
  createWavBlobUrl,
  decodeAudioFile,
  MAX_VIDEO_DURATION_S,
  processVideoUpload,
  VideoUploadResult,
} from '../dsp/signalEngine';
import { SignalData } from '../dsp/signalTypes';
import { SimulationParams } from '../dsp/types';
import { WaveformPlot } from './WaveformPlot';

interface ChannelNoiseTabProps {
  chapter2Params: SimulationParams;
  handoffSignal?: SignalData | null;
}

const DEFAULT_CH4_PARAMS: ChannelNoiseParams = {
  signalMode: 'dsb-fc',
  messageSource: 'sinusoidal',
  waveformAm: 1.0,
  waveformFm: 50,
  rectangularDutyPct: 50,
  attenuationLossDb: 6,
  awgnEnabled: true,
  noiseStdV: 0.15,
  noiseSeed: 1,
  receiverNoiseFigureDb: 0,
  fmKf: 100,
};

function fmtSnr(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '∞';
  return `${val.toFixed(2)} dB`;
}

function niceStep(range: number, targetTicks: number): number {
  if (range <= 0 || !Number.isFinite(range)) return 1;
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

const MODE_OPTIONS: Array<{
  id: ChannelSignalMode;
  label: string;
  detector: string;
}> = [
  { id: 'dsb-fc', label: 'Conventional AM', detector: 'Envelope Detector' },
  { id: 'dsb-sc', label: 'DSB-SC', detector: 'Coherent Product Detector' },
  { id: 'ssb-sc', label: 'SSB-SC', detector: 'SSB BPF + Coherent Detector' },
  { id: 'fm', label: 'Angle Modulation (FM)', detector: 'FM Discriminator' },
];

const SOURCE_OPTIONS: Array<{ id: ChannelMessageSource; label: string }> = [
  { id: 'sinusoidal', label: 'Sinusoidal' },
  { id: 'triangular', label: 'Triangular' },
  { id: 'rectangular', label: 'Rectangular' },
  { id: 'audio', label: 'Audio' },
  { id: 'video', label: 'Video' },
];

type ListenTrack = 'original' | 'received' | 'recovered';

function buildPlayableWavUrlForTrack(
  samples: Float64Array,
  sampleRateHz: number,
  isPeriodicWaveform: boolean,
  fmHz: number,
): { url: string; shiftFactor: number } {
  if (!isPeriodicWaveform) {
    // Limit to 30 s safety cap, play at real sample rate
    const maxLen = Math.min(samples.length, Math.round(sampleRateHz * MAX_VIDEO_DURATION_S));
    const slice = samples.length > maxLen ? samples.subarray(0, maxLen) : samples;
    return { url: createWavBlobUrl(slice, sampleRateHz), shiftFactor: 1 };
  }

  // Shift low-Hz periodic waveforms into audible range (~220 Hz) and tile to ~1.5 s
  const shiftFactor = fmHz < 150 ? Math.max(1, Math.round(220 / Math.max(1, fmHz))) : 1;
  const shiftedFs = Math.min(96_000, Math.max(8000, Math.round(sampleRateHz * shiftFactor)));
  const targetDurationS = 1.5;
  const targetSamples = Math.min(
    shiftedFs * 2,
    Math.max(samples.length, Math.round(targetDurationS * shiftedFs)),
  );
  const tiled = new Float64Array(targetSamples);
  for (let i = 0; i < targetSamples; i++) {
    tiled[i] = samples[i % samples.length];
  }
  return { url: createWavBlobUrl(tiled, shiftedFs), shiftFactor };
}

export const ChannelNoiseTab: React.FC<ChannelNoiseTabProps> = ({
  chapter2Params,
}) => {
  const [ch4, setCh4] = useState<ChannelNoiseParams>(() => ({
    ...DEFAULT_CH4_PARAMS,
    waveformAm: chapter2Params.am,
    waveformFm: chapter2Params.fm,
  }));

  // Uploaded media state
  const [audioSignal, setAudioSignal] = useState<SignalData | null>(null);
  const [videoUpload, setVideoUpload] = useState<VideoUploadResult | null>(null);
  const [mediaStatus, setMediaStatus] = useState<{
    kind: 'idle' | 'loading' | 'ok' | 'error';
    text: string;
  }>({ kind: 'idle', text: '' });

  // Background worker state for Audio & Video
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef<number>(0);
  const [workerOutput, setWorkerOutput] = useState<ChannelNoiseOutput | null>(null);
  const [workerProgress, setWorkerProgress] = useState<number | null>(null);
  const [workerError, setWorkerError] = useState<string | null>(null);

  // Time window & zoom
  const [hoverTimeS, setHoverTimeS] = useState<number | null>(null);
  const [zoomSpanRatio, setZoomSpanRatio] = useState<number>(1);
  const [panStartRatio, setPanStartRatio] = useState<number>(0);

  // Audio playback state (only one plays at a time)
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const activeWavUrlRef = useRef<string | null>(null);
  const [playingTrack, setPlayingTrack] = useState<ListenTrack | null>(null);
  const [audioShiftNote, setAudioShiftNote] = useState<string | null>(null);

  const isMediaSource =
    ch4.messageSource === 'audio' || ch4.messageSource === 'video';
  const activeMediaSignal =
    ch4.messageSource === 'audio'
      ? audioSignal
      : ch4.messageSource === 'video'
        ? videoUpload?.audioSignal ?? null
        : null;

  // Synchronous path for fast math waveforms; background worker for Audio & Video
  const syncWaveformOutput = useMemo(() => {
    if (isMediaSource) return null;
    return runChannelNoiseSimulation(chapter2Params, ch4, null);
  }, [isMediaSource, chapter2Params, ch4]);

  // Manage Web Worker lifecycle
  useEffect(() => {
    const worker = new Worker(
      new URL('../dsp/channelNoiseWorker.ts', import.meta.url),
      { type: 'module' },
    );
    workerRef.current = worker;

    worker.onmessage = (e: MessageEvent<ChannelNoiseWorkerResponse>) => {
      const msg = e.data;
      if (msg.requestId !== reqIdRef.current) return;
      if (msg.type === 'progress') {
        setWorkerProgress(msg.percent);
      } else if (msg.type === 'result') {
        setWorkerOutput(msg.output);
        setWorkerProgress(null);
        setWorkerError(null);
      } else if (msg.type === 'error') {
        setWorkerProgress(null);
        setWorkerError(msg.message);
      }
    };

    worker.onerror = (err) => {
      setWorkerProgress(null);
      setWorkerError(err.message || 'Background simulation error.');
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Dispatch background simulation whenever Audio/Video params or media change
  useEffect(() => {
    if (!isMediaSource) {
      setWorkerProgress(null);
      setWorkerError(null);
      return;
    }

    const requestId = ++reqIdRef.current;
    if (!activeMediaSignal) {
      // No file uploaded yet -> run tiny placeholder synchronously
      setWorkerOutput(runChannelNoiseSimulation(chapter2Params, ch4, null));
      setWorkerProgress(null);
      setWorkerError(null);
      return;
    }

    setWorkerProgress(5);
    setWorkerError(null);

    const timer = window.setTimeout(() => {
      const worker = workerRef.current;
      if (!worker) {
        setWorkerOutput(
          runChannelNoiseSimulation(chapter2Params, ch4, activeMediaSignal),
        );
        setWorkerProgress(null);
        return;
      }
      const payload: ChannelNoiseWorkerRequest = {
        requestId,
        ch2Params: chapter2Params,
        ch4Params: ch4,
        mediaSignal: activeMediaSignal,
      };
      worker.postMessage(payload);
    }, 35);

    return () => window.clearTimeout(timer);
  }, [isMediaSource, activeMediaSignal, chapter2Params, ch4]);

  const out: ChannelNoiseOutput = useMemo(() => {
    if (!isMediaSource && syncWaveformOutput) return syncWaveformOutput;
    if (workerOutput) return workerOutput;
    return runChannelNoiseSimulation(chapter2Params, {
      ...ch4,
      messageSource: 'sinusoidal',
    });
  }, [isMediaSource, syncWaveformOutput, workerOutput, chapter2Params, ch4]);

  // Stop any playing audio when simulation output changes
  const stopAudioPlayback = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.src = '';
      audioElRef.current = null;
    }
    if (activeWavUrlRef.current) {
      URL.revokeObjectURL(activeWavUrlRef.current);
      activeWavUrlRef.current = null;
    }
    setPlayingTrack(null);
    setAudioShiftNote(null);
  }, []);

  useEffect(() => {
    stopAudioPlayback();
  }, [out, stopAudioPlayback]);

  // Revoke video URL & audio on unmount
  useEffect(() => {
    return () => {
      stopAudioPlayback();
    };
  }, [stopAudioPlayback]);

  useEffect(() => {
    const vUrl = videoUpload?.videoUrl;
    return () => {
      if (vUrl) URL.revokeObjectURL(vUrl);
    };
  }, [videoUpload]);

  // Reset zoom cleanly when switching source or file duration
  useEffect(() => {
    if (out.tEnd > 0.5) {
      setZoomSpanRatio(Math.min(1, 0.25 / out.tEnd));
    } else {
      setZoomSpanRatio(1);
    }
    setPanStartRatio(0);
  }, [out.tEnd, out.messageSource]);

  const fullSpan = Math.max(1e-6, out.tEnd - out.tStart);
  const visSpan = fullSpan * zoomSpanRatio;
  const visStart = Math.max(
    out.tStart,
    Math.min(out.tEnd - visSpan, out.tStart + panStartRatio * fullSpan),
  );
  const visEnd = visStart + visSpan;

  const sliceRange = useMemo(() => {
    const n = out.time.length;
    if (n === 0) {
      const empty = new Float64Array(0);
      return {
        time: empty,
        tx: empty,
        rx: empty,
        diff: empty,
        msg: empty,
        rec: empty,
      };
    }
    const i0 = Math.max(0, Math.floor((visStart / fullSpan) * (n - 1)));
    const i1 = Math.min(n, Math.ceil((visEnd / fullSpan) * (n - 1)) + 1);
    return {
      time: out.time.subarray(i0, i1),
      tx: out.transmitted.subarray(i0, i1),
      rx: out.received.subarray(i0, i1),
      diff: out.difference.subarray(i0, i1),
      msg: out.message.subarray(i0, i1),
      rec: out.recovered.subarray(i0, i1),
    };
  }, [out, visStart, visEnd, fullSpan]);

  const handleZoomWheel = (factor: number, anchorRatio: number) => {
    const minRatio = Math.max(0.002, Math.min(0.08, 0.01 / fullSpan));
    const nextRatio = Math.max(minRatio, Math.min(1, zoomSpanRatio * factor));
    const anchorT = panStartRatio + anchorRatio * zoomSpanRatio;
    const nextStart = Math.max(
      0,
      Math.min(1 - nextRatio, anchorT - anchorRatio * nextRatio),
    );
    setZoomSpanRatio(nextRatio);
    setPanStartRatio(nextStart);
  };

  const handlePanDelta = (deltaS: number) => {
    const deltaRatio = deltaS / fullSpan;
    setPanStartRatio((prev) =>
      Math.max(0, Math.min(1 - zoomSpanRatio, prev + deltaRatio)),
    );
  };

  const handleResetZoom = () => {
    setZoomSpanRatio(1);
    setPanStartRatio(0);
  };

  const handleSelectSource = (src: ChannelMessageSource) => {
    setCh4((prev) => {
      const nextIsMedia = src === 'audio' || src === 'video';
      const nextKf =
        nextIsMedia && prev.fmKf <= 400
          ? 3000
          : !nextIsMedia && prev.fmKf > 500
            ? 100
            : prev.fmKf;
      return { ...prev, messageSource: src, fmKf: nextKf };
    });
    setMediaStatus({ kind: 'idle', text: '' });
  };

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (
      ext !== 'wav' &&
      ext !== 'mp3' &&
      !file.type.includes('wav') &&
      !file.type.includes('mpeg') &&
      !file.type.includes('mp3')
    ) {
      setMediaStatus({
        kind: 'error',
        text: `Unsupported audio format (${file.type || ext}). Please upload a WAV or MP3 file.`,
      });
      e.target.value = '';
      return;
    }

    setMediaStatus({ kind: 'loading', text: `Decoding ${file.name}...` });
    try {
      const decoded = await decodeAudioFile(file);
      if (decoded.durationS > MAX_VIDEO_DURATION_S) {
        if (decoded.metadata.audioObjectUrl) {
          URL.revokeObjectURL(decoded.metadata.audioObjectUrl);
        }
        throw new Error(
          `Audio duration is ${decoded.durationS.toFixed(1)} s, which exceeds the 30.0-second limit.`,
        );
      }
      setAudioSignal(decoded);
      setCh4((p) => ({
        ...p,
        messageSource: 'audio',
        fmKf: p.fmKf <= 400 ? 3000 : p.fmKf,
      }));
      setMediaStatus({
        kind: 'ok',
        text: `Loaded ${file.name} (${decoded.durationS.toFixed(2)} s · orig fs = ${decoded.sampleRateHz.toLocaleString()} Hz · est BW = ${decoded.samplingInfo.estimatedMaxFreqHz.toLocaleString()} Hz)`,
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
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (
      ext !== 'mp4' &&
      ext !== 'webm' &&
      !file.type.startsWith('video/mp4') &&
      !file.type.startsWith('video/webm')
    ) {
      setMediaStatus({
        kind: 'error',
        text: `Unsupported video format (${file.type || ext}). Please upload an MP4 or WebM file.`,
      });
      e.target.value = '';
      return;
    }

    setMediaStatus({
      kind: 'loading',
      text: `Extracting audio track from ${file.name}...`,
    });
    try {
      const res = await processVideoUpload(file);
      if (!res.hasAudio || !res.audioSignal) {
        URL.revokeObjectURL(res.videoUrl);
        throw new Error(
          `Loaded ${res.fileName} (${res.durationS.toFixed(1)} s), but no decodable audio track was found.`,
        );
      }
      setVideoUpload(res);
      setCh4((p) => ({
        ...p,
        messageSource: 'video',
        fmKf: p.fmKf <= 400 ? 3000 : p.fmKf,
      }));
      setMediaStatus({
        kind: 'ok',
        text: `Loaded ${res.fileName} (${res.durationS.toFixed(1)} s) · Extracted audio fs = ${res.audioSignal.sampleRateHz.toLocaleString()} Hz · est BW = ${res.audioSignal.samplingInfo.estimatedMaxFreqHz.toLocaleString()} Hz`,
      });
    } catch (err) {
      setMediaStatus({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to process video file.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleTogglePlayTrack = (track: ListenTrack) => {
    if (playingTrack === track) {
      stopAudioPlayback();
      return;
    }

    stopAudioPlayback();
    if (videoElRef.current && !videoElRef.current.paused) {
      videoElRef.current.pause();
    }

    const buf =
      track === 'original'
        ? out.message
        : track === 'received'
          ? out.received
          : out.recovered;
    if (buf.length === 0) return;

    const { url, shiftFactor } = buildPlayableWavUrlForTrack(
      buf,
      out.sampleRateHz,
      !isMediaSource,
      out.fm,
    );
    const audio = new Audio(url);
    activeWavUrlRef.current = url;
    audioElRef.current = audio;
    setPlayingTrack(track);
    setAudioShiftNote(
      shiftFactor > 1
        ? `Audible preview shifted ×${shiftFactor} (${(out.fm * shiftFactor).toFixed(0)} Hz)`
        : null,
    );

    audio.onended = () => {
      if (audioElRef.current === audio) {
        stopAudioPlayback();
      }
    };
    audio.onerror = () => {
      if (audioElRef.current === audio) {
        stopAudioPlayback();
      }
    };
    audio.play().catch(() => {
      stopAudioPlayback();
    });
  };

  const activeDetector =
    MODE_OPTIONS.find((m) => m.id === ch4.signalMode)?.detector ??
    'Matching Detector';

  const gammaSingleToneTable = [
    {
      name: 'DSB-SC',
      formula: '1',
      value: '1.000',
      active: ch4.signalMode === 'dsb-sc',
    },
    {
      name: 'SSB-SC',
      formula: '1',
      value: '1.000',
      active: ch4.signalMode === 'ssb-sc',
    },
    {
      name: 'Conventional AM',
      formula: 'μ² / (2 + μ²)',
      value: ((out.mu * out.mu) / (2 + out.mu * out.mu)).toFixed(3),
      active: ch4.signalMode === 'dsb-fc',
    },
    {
      name: 'FM',
      formula: '1.5 β²',
      value: (1.5 * out.beta * out.beta).toFixed(3),
      active: ch4.signalMode === 'fm',
    },
  ];

  const timeWindowLabel =
    fullSpan >= 2
      ? `${visStart.toFixed(2)} – ${visEnd.toFixed(2)} s`
      : `${(visStart * 1000).toFixed(1)} – ${(visEnd * 1000).toFixed(1)} ms`;

  const mediaMissing = isMediaSource && !activeMediaSignal;

  return (
    <div className="space-y-4">
      {/* Page Header */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            Communication Channel and Noise
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Select a message source, modulate onto Chapter 2&apos;s carrier, and analyze attenuation loss, AWGN, receiver noise figure, and SNR performance.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 shrink-0">
          <span>Ch 2 Carrier:</span>
          <span>fc = {out.fc.toLocaleString()} Hz</span>
          <span>Ac = {out.ac.toFixed(2)} V</span>
          <span>W = {out.messageBandwidthHz.toFixed(0)} Hz</span>
          <span>fs = {out.sampleRateHz.toLocaleString()} Hz</span>
        </div>
      </section>

      {/* Notices: Carrier raised, resampling, or background processing */}
      {out.carrierNotice && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-4 py-2.5 text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Carrier Frequency Adjusted: </span>
            <span>{out.carrierNotice}</span>
            {out.resampledFromHz !== null && (
              <span className="block mt-0.5 font-mono text-[11px] text-amber-800">
                Message resampled from {out.resampledFromHz.toLocaleString()} Hz →{' '}
                {out.sampleRateHz.toLocaleString()} Hz to satisfy Nyquist for both message and carrier.
              </span>
            )}
          </div>
        </div>
      )}

      {!out.carrierNotice && out.resampledFromHz !== null && (
        <div className="bg-blue-50 border border-blue-200 text-blue-900 rounded-lg px-4 py-2 text-xs flex items-center gap-2">
          <Info className="w-4 h-4 text-blue-600 shrink-0" />
          <span>
            Message resampled from {out.resampledFromHz.toLocaleString()} Hz →{' '}
            {out.sampleRateHz.toLocaleString()} Hz to satisfy Nyquist for message and carrier.
          </span>
        </div>
      )}

      {workerProgress !== null && (
        <div className="bg-white border border-blue-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2 text-slate-800 font-medium">
            <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
            <span>Processing {ch4.messageSource} signal in background...</span>
          </div>
          <div className="flex items-center gap-2 w-48">
            <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-150"
                style={{ width: `${workerProgress}%` }}
              />
            </div>
            <span className="font-mono text-slate-600 w-9 text-right">
              {workerProgress}%
            </span>
          </div>
        </div>
      )}

      {workerError && (
        <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-4 py-2.5 text-xs">
          {workerError}
        </div>
      )}

      {/* Main Split: Controls + Readouts/Plots */}
      <div className="flex flex-col lg:flex-row gap-5 items-start">
        {/* Left Control Column */}
        <aside className="w-full lg:w-[360px] shrink-0 space-y-4 lg:sticky lg:top-[68px]">
          {/* 1. Message Source */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                1. Message Source
              </h2>
              <button
                type="button"
                onClick={() =>
                  setCh4({
                    ...DEFAULT_CH4_PARAMS,
                    waveformAm: chapter2Params.am,
                    waveformFm: chapter2Params.fm,
                  })
                }
                className="text-xs text-slate-500 hover:text-blue-600 cursor-pointer"
              >
                Reset
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {SOURCE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectSource(opt.id)}
                  className={`px-2 py-1.5 text-xs font-medium rounded-md border text-center cursor-pointer transition-colors ${
                    ch4.messageSource === opt.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {!isMediaSource ? (
              <div className="pt-2 border-t border-slate-100 space-y-3">
                {/* Amplitude slider */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600">Amplitude A_m</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {ch4.waveformAm.toFixed(2)} V
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={5}
                    step={0.05}
                    value={ch4.waveformAm}
                    onChange={(e) =>
                      setCh4((p) => ({ ...p, waveformAm: Number(e.target.value) }))
                    }
                    className="w-full accent-blue-600 cursor-pointer"
                  />
                </div>

                {/* Frequency slider */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600">Frequency f_m</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {ch4.waveformFm} Hz
                    </span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={500}
                    step={5}
                    value={ch4.waveformFm}
                    onChange={(e) =>
                      setCh4((p) => ({ ...p, waveformFm: Number(e.target.value) }))
                    }
                    className="w-full accent-blue-600 cursor-pointer"
                  />
                </div>

                {/* Duty cycle slider for Rectangular */}
                {ch4.messageSource === 'rectangular' && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">Duty Cycle</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {ch4.rectangularDutyPct}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={90}
                      step={1}
                      value={ch4.rectangularDutyPct}
                      onChange={(e) =>
                        setCh4((p) => ({
                          ...p,
                          rectangularDutyPct: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>
                )}

                {ch4.messageSource !== 'sinusoidal' && (
                  <div className="text-[11px] text-slate-500 font-mono">
                    Harmonic bandwidth W = {out.messageBandwidthHz.toFixed(0)} Hz · f_s ={' '}
                    {out.sampleRateHz.toLocaleString()} Hz
                  </div>
                )}
              </div>
            ) : ch4.messageSource === 'audio' ? (
              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-md border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer transition-colors">
                  <FileAudio className="w-4 h-4 text-blue-600" />
                  <span>
                    {audioSignal
                      ? `Replace Audio (${audioSignal.metadata.fileName})`
                      : 'Upload Audio (WAV, MP3 · ≤ 30 s)'}
                  </span>
                  <input
                    type="file"
                    accept=".wav,.mp3,audio/wav,audio/mpeg"
                    onChange={handleAudioUpload}
                    className="hidden"
                  />
                </label>
                {audioSignal && (
                  <div className="text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 space-y-0.5">
                    <div>Duration: {audioSignal.durationS.toFixed(2)} s</div>
                    <div>
                      Source fs: {audioSignal.sampleRateHz.toLocaleString()} Hz · Est BW:{' '}
                      {out.messageBandwidthHz.toFixed(0)} Hz
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-md border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer transition-colors">
                  <FileVideo className="w-4 h-4 text-blue-600" />
                  <span>
                    {videoUpload
                      ? `Replace Video (${videoUpload.fileName})`
                      : 'Upload Video (MP4, WebM · ≤ 30 s)'}
                  </span>
                  <input
                    type="file"
                    accept=".mp4,.webm,video/mp4,video/webm"
                    onChange={handleVideoUpload}
                    className="hidden"
                  />
                </label>

                {videoUpload && (
                  <div className="space-y-1.5">
                    <video
                      ref={videoElRef}
                      src={videoUpload.videoUrl}
                      controls
                      onPlay={() => stopAudioPlayback()}
                      className="w-full max-h-48 rounded border border-slate-200 bg-black"
                    />
                    <div className="text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 space-y-0.5">
                      <div>
                        Video: {videoUpload.durationS.toFixed(2)} s (reference only)
                      </div>
                      <div>
                        Extracted audio BW: {out.messageBandwidthHz.toFixed(0)} Hz
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {mediaStatus.kind !== 'idle' && (
              <div
                className={`text-[11px] rounded px-2.5 py-1.5 border ${
                  mediaStatus.kind === 'error'
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : mediaStatus.kind === 'loading'
                      ? 'bg-blue-50 border-blue-200 text-blue-800'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {mediaStatus.text}
              </div>
            )}
          </section>

          {/* 2. Transmitted Signal / Modulation */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              2. Transmitted Signal
            </h2>
            <div className="grid grid-cols-2 gap-1.5">
              {MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCh4((p) => ({ ...p, signalMode: opt.id }))}
                  className={`px-2.5 py-2 text-xs font-medium rounded-md border text-left cursor-pointer transition-colors ${
                    ch4.signalMode === opt.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="text-xs text-slate-600 flex items-center justify-between pt-1 border-t border-slate-100">
              <span>Detector:</span>
              <span className="font-medium text-slate-900">{activeDetector}</span>
            </div>
            {ch4.signalMode === 'fm' && (
              <div className="pt-2 border-t border-slate-100 space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-600">FM Sensitivity k_f</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {ch4.fmKf} Hz/V (β = {out.beta.toFixed(2)})
                  </span>
                </div>
                <input
                  type="range"
                  min={isMediaSource ? 100 : 10}
                  max={isMediaSource ? 10000 : 500}
                  step={isMediaSource ? 100 : 5}
                  value={ch4.fmKf}
                  onChange={(e) =>
                    setCh4((p) => ({ ...p, fmKf: Number(e.target.value) }))
                  }
                  className="w-full accent-blue-600 cursor-pointer"
                />
              </div>
            )}
          </section>

          {/* 3. Channel Controls */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              3. Communication Channel
            </h2>

            {/* Attenuation */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Attenuation Loss</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {ch4.attenuationLossDb.toFixed(1)} dB (a ={' '}
                  {out.attenuationGainA.toFixed(4)})
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={40}
                step={0.5}
                value={ch4.attenuationLossDb}
                onChange={(e) =>
                  setCh4((p) => ({
                    ...p,
                    attenuationLossDb: Number(e.target.value),
                  }))
                }
                className="w-full accent-blue-600 cursor-pointer"
              />
              <div className="text-[11px] font-mono text-slate-500">
                received = a × transmitted, a = 10^(−loss/20)
              </div>
            </div>

            {/* AWGN */}
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">
                  AWGN (Zero-Mean Gaussian)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ch4.awgnEnabled}
                    onClick={() =>
                      setCh4((p) => ({ ...p, awgnEnabled: !p.awgnEnabled }))
                    }
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer ${
                      ch4.awgnEnabled ? 'bg-blue-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        ch4.awgnEnabled ? 'translate-x-4.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                  <span className="text-xs font-mono text-slate-700 w-6">
                    {ch4.awgnEnabled ? 'ON' : 'OFF'}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600">Noise Std Dev σ</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {ch4.noiseStdV.toFixed(2)} V
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  disabled={!ch4.awgnEnabled}
                  value={ch4.noiseStdV}
                  onChange={(e) =>
                    setCh4((p) => ({ ...p, noiseStdV: Number(e.target.value) }))
                  }
                  className="w-full accent-blue-600 cursor-pointer disabled:opacity-45"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  setCh4((p) => ({ ...p, noiseSeed: p.noiseSeed + 1 }))
                }
                disabled={!ch4.awgnEnabled || ch4.noiseStdV === 0}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 hover:text-blue-600 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>New noise</span>
              </button>
            </div>
          </section>

          {/* 4. Receiver Noise Figure */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">
              4. Receiver Front-End
            </h2>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Receiver Noise Figure NF
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {ch4.receiverNoiseFigureDb.toFixed(1)} dB
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                step={0.5}
                value={ch4.receiverNoiseFigureDb}
                onChange={(e) =>
                  setCh4((p) => ({
                    ...p,
                    receiverNoiseFigureDb: Number(e.target.value),
                  }))
                }
                className="w-full accent-blue-600 cursor-pointer"
              />
              <p className="text-[11px] text-slate-500">
                Adds internal receiver noise so F = SNR_in / SNR_out = 10^(NF/10). At 0 dB, F = 1.
              </p>
            </div>
          </section>
        </aside>

        {/* Right Main Lab Stage */}
        <div className="flex-1 min-w-0 w-full space-y-4">
          {mediaMissing && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-xs text-blue-900">
              Upload {ch4.messageSource === 'audio' ? 'a WAV or MP3 audio file' : 'an MP4 or WebM video file'} (up to 30 seconds) in Section 1 on the left to modulate and simulate its audio track through the channel.
            </div>
          )}

          {/* Listening Bar */}
          <section className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-semibold text-slate-900">
                Audio Listening
              </span>
              {audioShiftNote && (
                <span className="text-[11px] font-mono text-slate-500">
                  · {audioShiftNote}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'original', label: 'Play original', stopLabel: 'Stop original' },
                  { id: 'received', label: 'Play received', stopLabel: 'Stop received' },
                  { id: 'recovered', label: 'Play recovered', stopLabel: 'Stop recovered' },
                ] as const
              ).map((btn) => {
                const active = playingTrack === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={mediaMissing || out.message.length === 0}
                    onClick={() => handleTogglePlayTrack(btn.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      active
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50 hover:text-blue-600'
                    }`}
                  >
                    {active ? (
                      <Pause className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>{active ? btn.stopLabel : btn.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Calculations Strip */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Live Calculations & Formulas
              </h2>
              <span className="text-xs font-mono text-slate-500">
                Calculated from actual signal & noise samples
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              <CalcCard
                title="Channel Output SNR"
                formula="SNR_ch(dB) = 10 log10(P_sig,ch / P_noise,ch)"
                value={fmtSnr(out.channelOutSnrDb)}
                detail={
                  out.effectiveSigmaV > 0
                    ? `a = ${out.attenuationGainA.toFixed(3)}, σ = ${out.effectiveSigmaV.toFixed(2)} V`
                    : 'Zero channel noise'
                }
              />

              <CalcCard
                title="Channel SNR (Msg BW W)"
                formula={`SNR_C = P_rx / (N0 · W), W = ${out.messageBandwidthHz.toFixed(0)} Hz`}
                value={fmtSnr(out.channelInBandSnrDb)}
                detail="Reference input SNR for γ"
              />

              <CalcCard
                title="Demodulator Output SNR"
                formula="SNR_out(dB) = 10 log10(P_sig,out / P_noise,out)"
                value={fmtSnr(out.demodOutSnrDb)}
                detail={`Detector: ${activeDetector}`}
                accent
              />

              <CalcCard
                title="Figure of Merit γ"
                formula="γ = SNR_out / SNR_C"
                value={
                  out.gammaMeasured !== null
                    ? `${out.gammaMeasured.toFixed(3)} (${(
                        10 * Math.log10(Math.max(1e-9, out.gammaMeasured))
                      ).toFixed(1)} dB)`
                    : '∞ (noise-free)'
                }
                detail={
                  out.isSinusoidalSource
                    ? `Theoretical (${out.gammaFormulaText}): ${out.gammaTheory.toFixed(3)}`
                    : 'Measured from actual samples'
                }
              />

              <CalcCard
                title="Noise Factor F"
                formula="F = SNR_rx,in / SNR_rx,out (same RF BW)"
                value={out.noiseFactorF.toFixed(3)}
                detail={
                  out.rxInputSnrDb !== null && out.rxOutputSnrDb !== null
                    ? `${out.rxInputSnrDb.toFixed(1)} dB → ${out.rxOutputSnrDb.toFixed(1)} dB`
                    : 'No added Rx noise ⇒ F = 1'
                }
              />

              <CalcCard
                title="Noise Figure NF"
                formula="NF = 10 log10(F)"
                value={`${out.noiseFigureDb.toFixed(2)} dB`}
                detail={`Target slider: ${ch4.receiverNoiseFigureDb.toFixed(1)} dB`}
              />
            </div>

            {/* Theoretical γ only shown for Sinusoidal message */}
            <div className="pt-2 border-t border-slate-100">
              {out.isSinusoidalSource ? (
                <>
                  <div className="text-[11px] font-medium text-slate-500 mb-2">
                    Theoretical Figure of Merit γ (single-tone sinusoidal, high-SNR conditions)
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {gammaSingleToneTable.map((row) => (
                      <div
                        key={row.name}
                        className={`rounded-md border px-2.5 py-1.5 text-xs ${
                          row.active
                            ? 'bg-blue-50/70 border-blue-300 text-slate-900'
                            : 'bg-slate-50/50 border-slate-200 text-slate-600'
                        }`}
                      >
                        <div className="font-medium flex items-center justify-between">
                          <span>{row.name}</span>
                          <span className="font-mono font-semibold">{row.value}</span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          γ = {row.formula}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-500">
                  Single-tone theoretical γ formulas apply only to sinusoidal messages. For{' '}
                  <span className="font-medium text-slate-700 capitalize">
                    {ch4.messageSource}
                  </span>{' '}
                  messages, γ is measured directly from the simulated channel and demodulator output samples.
                </div>
              )}
            </div>
          </section>

          {/* Zoom Bar */}
          <div className="bg-white border border-slate-200 rounded-lg px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-700">
              Time Window: {timeWindowLabel} (total{' '}
              {fullSpan >= 2 ? `${fullSpan.toFixed(2)} s` : `${(fullSpan * 1000).toFixed(1)} ms`})
            </span>
            <div className="inline-flex items-center border border-slate-200 rounded overflow-hidden">
              <button
                type="button"
                onClick={() => handleZoomWheel(0.65, 0.5)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-slate-700 hover:bg-slate-50 hover:text-blue-600 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
                <span>Zoom In</span>
              </button>
              <button
                type="button"
                onClick={() => handleZoomWheel(1.5, 0.5)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-slate-700 hover:bg-slate-50 hover:text-blue-600 border-l border-slate-200 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
                <span>Zoom Out</span>
              </button>
              <button
                type="button"
                onClick={handleResetZoom}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-slate-700 hover:bg-slate-50 hover:text-blue-600 border-l border-slate-200 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Full</span>
              </button>
            </div>
          </div>

          {/* Plot 1a & 1b: Transmitted vs Received + Difference */}
          <WaveformPlot
            title="Transmitted vs Received Signal"
            equation={`r(t) = ${out.attenuationGainA.toFixed(3)}·s(t) + n(t) · loss = ${ch4.attenuationLossDb.toFixed(1)} dB`}
            time={sliceRange.time}
            tStart={visStart}
            tEnd={visEnd}
            traces={[
              {
                id: 'tx',
                label: 'Transmitted s(t)',
                data: sliceRange.tx,
                color: '#2563eb',
                lineWidth: 1.6,
              },
              {
                id: 'rx',
                label: 'Received r(t)',
                data: sliceRange.rx,
                color: '#dc2626',
                lineWidth: 1.5,
              },
            ]}
            hoverTimeS={hoverTimeS}
            onHoverTimeChange={setHoverTimeS}
            onZoomWheel={handleZoomWheel}
            onPanDelta={handlePanDelta}
            onResetZoom={handleResetZoom}
            height={195}
          />

          <WaveformPlot
            title="Channel Difference Signal"
            equation="Δ(t) = r(t) − s(t) = (a − 1)s(t) + n(t)"
            time={sliceRange.time}
            tStart={visStart}
            tEnd={visEnd}
            traces={[
              {
                id: 'diff',
                label: 'Difference r(t) − s(t)',
                data: sliceRange.diff,
                color: '#0f172a',
                lineWidth: 1.5,
              },
            ]}
            hoverTimeS={hoverTimeS}
            onHoverTimeChange={setHoverTimeS}
            onZoomWheel={handleZoomWheel}
            onPanDelta={handlePanDelta}
            onResetZoom={handleResetZoom}
            height={165}
          />

          {/* Plot 2: Original vs Recovered Message overlaid */}
          <WaveformPlot
            title="Original vs Recovered Message"
            equation={`Demodulator Output SNR = ${fmtSnr(out.demodOutSnrDb)}`}
            time={sliceRange.time}
            tStart={visStart}
            tEnd={visEnd}
            traces={[
              {
                id: 'orig',
                label: 'Original m(t)',
                data: sliceRange.msg,
                color: '#2563eb',
                lineWidth: 1.75,
              },
              {
                id: 'rec',
                label: 'Recovered m̂(t)',
                data: sliceRange.rec,
                color: '#dc2626',
                dashed: true,
                lineWidth: 1.85,
              },
            ]}
            hoverTimeS={hoverTimeS}
            onHoverTimeChange={setHoverTimeS}
            onZoomWheel={handleZoomWheel}
            onPanDelta={handlePanDelta}
            onResetZoom={handleResetZoom}
            height={200}
          />

          {/* Plot 3 & Plot 4 */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <BeforeAfterSpectrumPlot
              frequenciesHz={out.fftFrequenciesHz}
              txMagnitudesV={out.fftTxMagnitudesV}
              rxMagnitudesV={out.fftRxMagnitudesV}
              dfHz={out.fftResolutionHz}
              fc={out.fc}
              bandwidthHintHz={
                ch4.signalMode === 'fm'
                  ? 2 * (ch4.fmKf * out.am + out.messageBandwidthHz)
                  : 2 * out.messageBandwidthHz
              }
            />

            <SnrCurvePlot
              curve={out.snrCurve}
              currentChannelSnrDb={out.channelInBandSnrDb}
              currentOutputSnrDb={out.demodOutSnrDb}
              showTheory={out.isSinusoidalSource}
              gammaLabel={out.gammaFormulaText}
              nfDb={ch4.receiverNoiseFigureDb}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

const CalcCard: React.FC<{
  title: string;
  formula: string;
  value: string;
  detail: string;
  accent?: boolean;
}> = ({ title, formula, value, detail, accent }) => (
  <div className="border border-slate-200 rounded-md p-3 bg-slate-50/50 space-y-1">
    <div className="text-xs font-medium text-slate-600">{title}</div>
    <div
      className={`text-lg font-semibold font-mono tabular-nums ${
        accent ? 'text-blue-600' : 'text-slate-900'
      }`}
    >
      {value}
    </div>
    <div className="text-[11px] font-mono text-slate-700 truncate" title={formula}>
      {formula}
    </div>
    <div className="text-[11px] text-slate-500 truncate">{detail}</div>
  </div>
);

const BeforeAfterSpectrumPlot: React.FC<{
  frequenciesHz: Float64Array;
  txMagnitudesV: Float64Array;
  rxMagnitudesV: Float64Array;
  dfHz: number;
  fc: number;
  bandwidthHintHz: number;
}> = ({
  frequenciesHz,
  txMagnitudesV,
  rxMagnitudesV,
  dfHz,
  fc,
  bandwidthHintHz,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(560);
  const [scope, setScope] = useState<'passband' | 'full'>('passband');
  const [hoverFreq, setHoverFreq] = useState<number | null>(null);

  const height = 240;
  const padL = 56;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 120) setWidth(w);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const nyquist =
    frequenciesHz.length > 0 ? frequenciesHz[frequenciesHz.length - 1] : fc * 2;
  const spanHalf = Math.max(bandwidthHintHz * 1.4, fc * 0.35, 300);
  const fMin = scope === 'full' ? 0 : Math.max(0, fc - spanHalf);
  const fMax = scope === 'full' ? nyquist : Math.min(nyquist, fc + spanHalf);

  const yMax = useMemo(() => {
    let peak = 0.05;
    const b0 = Math.max(0, Math.floor(fMin / Math.max(1e-6, dfHz)));
    const b1 = Math.min(
      frequenciesHz.length - 1,
      Math.ceil(fMax / Math.max(1e-6, dfHz)),
    );
    for (let b = b0; b <= b1; b++) {
      if (txMagnitudesV[b] > peak) peak = txMagnitudesV[b];
      if (rxMagnitudesV[b] > peak) peak = rxMagnitudesV[b];
    }
    return peak * 1.18;
  }, [fMin, fMax, dfHz, frequenciesHz.length, txMagnitudesV, rxMagnitudesV]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    const fSpan = Math.max(1, fMax - fMin);
    const toX = (f: number) => padL + ((f - fMin) / fSpan) * plotW;
    const toY = (v: number) =>
      padT + ((yMax - Math.min(yMax, Math.max(0, v))) / yMax) * plotH;
    const baseY = padT + plotH;

    const fStep = niceStep(fSpan, 6);
    const firstF = Math.ceil(fMin / fStep) * fStep;
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 1;
    for (let f = firstF; f <= fMax + fStep * 1e-6; f += fStep) {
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

    const yStep = niceStep(yMax, 4);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let y = 0; y <= yMax + yStep * 1e-6; y += yStep) {
      const py = Math.round(toY(y)) + 0.5;
      if (py < padT || py > baseY) continue;
      ctx.strokeStyle = y === 0 ? '#cbd5e1' : '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.fillText(y.toFixed(yStep >= 1 ? 1 : 2), padL - 7, py);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    const drawSpec = (mags: Float64Array, color: string) => {
      const res = Math.max(1e-6, dfHz);
      const b0 = Math.max(0, Math.floor(fMin / res) - 1);
      const b1 = Math.min(mags.length - 1, Math.ceil(fMax / res) + 1);
      const visBins = b1 - b0 + 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let started = false;
      if (visBins > plotW * 2) {
        const cols = Math.floor(plotW);
        for (let c = 0; c < cols; c++) {
          const fa = fMin + (c / cols) * fSpan;
          const fb = fMin + ((c + 1) / cols) * fSpan;
          const k0 = Math.max(0, Math.floor(fa / res));
          const k1 = Math.min(mags.length - 1, Math.ceil(fb / res));
          let m = 0;
          for (let k = k0; k <= k1; k++) if (mags[k] > m) m = mags[k];
          const px = padL + c + 0.5;
          const py = toY(m);
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else ctx.lineTo(px, py);
        }
      } else {
        for (let k = b0; k <= b1; k++) {
          const px = toX(frequenciesHz[k]);
          const py = toY(mags[k]);
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    };

    drawSpec(txMagnitudesV, '#2563eb');
    drawSpec(rxMagnitudesV, '#dc2626');
    ctx.restore();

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

    if (hoverFreq !== null && hoverFreq >= fMin && hoverFreq <= fMax) {
      const cx = Math.round(toX(hoverFreq)) + 0.5;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, baseY);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [
    width,
    plotW,
    plotH,
    fMin,
    fMax,
    yMax,
    frequenciesHz,
    txMagnitudesV,
    rxMagnitudesV,
    dfHz,
    hoverFreq,
  ]);

  const hoverBin =
    hoverFreq !== null ? Math.round(hoverFreq / Math.max(1e-6, dfHz)) : -1;

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">
          Spectrum Before & After Channel
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
            <span className="inline-block w-3 h-0.5 bg-blue-600" />
            <span>Before</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
            <span className="inline-block w-3 h-0.5 bg-red-600" />
            <span>After</span>
          </span>
          <div className="inline-flex border border-slate-200 rounded overflow-hidden">
            <button
              type="button"
              onClick={() => setScope('passband')}
              className={`px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                scope === 'passband'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Passband
            </button>
            <button
              type="button"
              onClick={() => setScope('full')}
              className={`px-2 py-0.5 text-[11px] font-medium border-l border-slate-200 cursor-pointer ${
                scope === 'full'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Full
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
              setHoverFreq(null);
              return;
            }
            setHoverFreq(fMin + ((x - padL) / plotW) * (fMax - fMin));
          }}
          onMouseLeave={() => setHoverFreq(null)}
        />
        {hoverFreq !== null && hoverBin >= 0 && hoverBin < txMagnitudesV.length && (
          <div className="pointer-events-none absolute top-2 right-3 bg-white/95 border border-slate-200 rounded px-2 py-1 text-[11px] font-mono tabular-nums text-slate-800 shadow-xs">
            f={hoverFreq.toFixed(0)} Hz · Tx={txMagnitudesV[hoverBin].toFixed(3)} V · Rx={rxMagnitudesV[hoverBin].toFixed(3)} V
          </div>
        )}
      </div>
    </section>
  );
};

const SnrCurvePlot: React.FC<{
  curve: SnrCurvePoint[];
  currentChannelSnrDb: number | null;
  currentOutputSnrDb: number | null;
  showTheory: boolean;
  gammaLabel: string;
  nfDb: number;
}> = ({
  curve,
  currentChannelSnrDb,
  currentOutputSnrDb,
  showTheory,
  gammaLabel,
  nfDb,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(560);

  const height = 240;
  const padL = 56;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 120) setWidth(w);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const xMin = -5;
  const xMax = 40;
  const [yMin, yMax] = useMemo(() => {
    let lo = -10;
    let hi = 45;
    for (const pt of curve) {
      lo = Math.min(lo, pt.simulatedOutSnrDb);
      hi = Math.max(hi, pt.simulatedOutSnrDb);
      if (showTheory) {
        lo = Math.min(lo, pt.theoreticalOutSnrDb);
        hi = Math.max(hi, pt.theoreticalOutSnrDb);
      }
    }
    if (currentOutputSnrDb !== null && Number.isFinite(currentOutputSnrDb)) {
      lo = Math.min(lo, currentOutputSnrDb);
      hi = Math.max(hi, currentOutputSnrDb);
    }
    return [Math.floor(lo / 10) * 10, Math.ceil(hi / 10) * 10];
  }, [curve, currentOutputSnrDb, showTheory]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    const toX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
    const toY = (y: number) =>
      padT + ((yMax - y) / Math.max(1, yMax - yMin)) * plotH;
    const baseY = padT + plotH;

    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 1;
    for (let x = 0; x <= xMax; x += 10) {
      const px = Math.round(toX(x)) + 0.5;
      ctx.strokeStyle = x === 0 ? '#cbd5e1' : '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, baseY);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.fillText(`${x}`, px, baseY + 5);
    }

    const yStep = niceStep(yMax - yMin, 5);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax; y += yStep) {
      const py = Math.round(toY(y)) + 0.5;
      if (py < padT || py > baseY) continue;
      ctx.strokeStyle = Math.abs(y) < 1e-4 ? '#cbd5e1' : '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.fillText(`${Math.round(y)}`, padL - 7, py);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    if (showTheory) {
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      curve.forEach((pt, idx) => {
        const px = toX(pt.channelSnrDb);
        const py = toY(pt.theoreticalOutSnrDb);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.beginPath();
    curve.forEach((pt, idx) => {
      const px = toX(pt.channelSnrDb);
      const py = toY(pt.simulatedOutSnrDb);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    if (
      currentChannelSnrDb !== null &&
      currentOutputSnrDb !== null &&
      Number.isFinite(currentChannelSnrDb) &&
      Number.isFinite(currentOutputSnrDb)
    ) {
      const ox = toX(currentChannelSnrDb);
      const oy = toY(currentOutputSnrDb);
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(ox, oy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.restore();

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
    ctx.fillText('Output SNR (dB)', 0, 0);
    ctx.restore();

    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Channel SNR in W (dB)', padL + plotW, height - 2);
  }, [
    width,
    plotW,
    plotH,
    yMin,
    yMax,
    curve,
    currentChannelSnrDb,
    currentOutputSnrDb,
    showTheory,
  ]);

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">
          Output SNR vs Channel SNR
        </h3>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-blue-600" />
            <span>Measured</span>
          </span>
          {showTheory && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-0.5"
                style={{ borderTop: '2px dashed #64748b' }}
              />
              <span>
                Theory ({gammaLabel}
                {nfDb > 0 ? ` − ${nfDb.toFixed(1)}dB` : ''})
              </span>
            </span>
          )}
          {currentChannelSnrDb === null ? (
            <span className="font-mono text-slate-500">Current: ∞</span>
          ) : (
            <span className="inline-flex items-center gap-1 font-mono text-red-700">
              <span className="inline-block w-2 h-2 rounded-full bg-red-600" />
              <span>
                ({currentChannelSnrDb.toFixed(1)},{' '}
                {(currentOutputSnrDb ?? 0).toFixed(1)})
              </span>
            </span>
          )}
        </div>
      </div>
      <div ref={containerRef} className="relative w-full select-none">
        <canvas
          ref={canvasRef}
          style={{ width: `${width}px`, height: `${height}px` }}
          className="block"
        />
      </div>
    </section>
  );
};
