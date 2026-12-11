import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react';
import {
  AngleMessageType,
  AngleModMode,
  AngleParams,
  CHAPTER2_LINKED_DEFAULTS,
  Chapter2SignalInput,
  runAngleSimulation,
  STANDALONE_DEFAULTS,
} from '../dsp/angleEngine';
import { AngleSpectrumPlot, AngleTimePlot } from './chapter3/AnglePlotCard';

type SubTab = 'modulation' | 'spectrum' | 'demodulation' | 'notes';
type PlaybackSpeed = 0.5 | 1 | 2;

export interface FmLabProps {
  chapter2Signals?: Chapter2SignalInput;
}

const DEFAULT_CH2: Chapter2SignalInput = {
  am: 1,
  fm: 50,
  ac: 2,
  fc: 3000,
};

function fmtHz(val: number): string {
  if (Math.abs(val) >= 1000) {
    return `${(val / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} kHz`;
  }
  return `${val.toFixed(Math.abs(val) < 20 ? 2 : 1).replace(/\.00$/, '')} Hz`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const FmLab: React.FC<FmLabProps> = ({
  chapter2Signals = DEFAULT_CH2,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('modulation');
  const [advancedMode, setAdvancedMode] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [showBesselDots, setShowBesselDots] = useState(true);

  const [params, setParams] = useState<AngleParams>({
    mode: 'fm',
    messageType: 'tone',
    useChapter2Signals: true,
    fc: STANDALONE_DEFAULTS.fc,
    fm: STANDALONE_DEFAULTS.fm,
    am: STANDALONE_DEFAULTS.am,
    ac: STANDALONE_DEFAULTS.ac,
    kf: CHAPTER2_LINKED_DEFAULTS.kf,
    kp: CHAPTER2_LINKED_DEFAULTS.kp,
    channelNoiseStdV: 0,
  });

  // Playback cursor state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [cursorTimeS, setCursorTimeS] = useState<number | null>(null);
  const [hoverTimeS, setHoverTimeS] = useState<number | null>(null);

  // Shared time-domain zoom window across plots
  const [timeWindow, setTimeWindow] = useState<[number, number] | null>(null);

  // Audio playback state
  const [playingAudioKind, setPlayingAudioKind] = useState<'original' | 'demodulated' | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);

  // Canvas refs for PNG export
  const canvasMapRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const registerCanvas = useCallback((id: string, canvas: HTMLCanvasElement | null) => {
    if (canvas) canvasMapRef.current.set(id, canvas);
    else canvasMapRef.current.delete(id);
  }, []);

  const sim = useMemo(
    () => runAngleSimulation(params, chapter2Signals),
    [params, chapter2Signals],
  );

  const eff = sim.effective;
  const fullStart = 0;
  const fullEnd = sim.windowDurationS;
  const tStart = timeWindow ? Math.max(fullStart, timeWindow[0]) : fullStart;
  const tEnd = timeWindow ? Math.min(fullEnd, timeWindow[1]) : fullEnd;

  // Reset zoom window when duration changes
  useEffect(() => {
    setTimeWindow(null);
    setCursorTimeS(null);
  }, [sim.windowDurationS]);

  // Escape exits Focus mode
  useEffect(() => {
    if (!focusMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFocusMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusMode]);

  // Moving time cursor animation loop
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastNow = performance.now();
    // Sweep across short high-frequency windows at a human-readable pace
    const sweepWallPeriodS = Math.max(fullEnd, 2.5);
    const rateRatio = fullEnd / sweepWallPeriodS;

    setCursorTimeS((prev) => (prev === null || prev >= tEnd || prev < tStart ? tStart : prev));

    const tick = (now: number) => {
      const dtWall = Math.min(0.1, (now - lastNow) / 1000);
      lastNow = now;
      setCursorTimeS((prev) => {
        const cur = prev ?? tStart;
        let next = cur + dtWall * playbackSpeed * rateRatio;
        if (next > tEnd) next = tStart + ((next - tStart) % Math.max(1e-6, tEnd - tStart));
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, playbackSpeed, tStart, tEnd, fullEnd]);

  // Stop audio on unmount or signal change
  const stopAudio = useCallback(() => {
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.stop();
      } catch {
        // already stopped
      }
      audioSourceRef.current.disconnect();
      audioSourceRef.current = null;
    }
    setPlayingAudioKind(null);
  }, []);

  useEffect(() => {
    return () => {
      stopAudio();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [stopAudio]);

  const handleToggleChapter2Link = (useCh2: boolean) => {
    setParams((prev) => ({
      ...prev,
      useChapter2Signals: useCh2,
      kf: useCh2 ? CHAPTER2_LINKED_DEFAULTS.kf : STANDALONE_DEFAULTS.kf,
      kp: useCh2 ? CHAPTER2_LINKED_DEFAULTS.kp : STANDALONE_DEFAULTS.kp,
      fc: useCh2 ? prev.fc : STANDALONE_DEFAULTS.fc,
      fm: useCh2 ? prev.fm : STANDALONE_DEFAULTS.fm,
      am: useCh2 ? prev.am : STANDALONE_DEFAULTS.am,
      ac: useCh2 ? prev.ac : STANDALONE_DEFAULTS.ac,
    }));
  };

  // Frequency-shifted audible playback for Original or Demodulated message
  const audibleTargetHz = eff.fm < 220 ? 440 : eff.fm;
  const audioShiftFactor = eff.fm < 220 ? audibleTargetHz / eff.fm : 1;

  const handlePlayAudio = (kind: 'original' | 'demodulated') => {
    if (playingAudioKind === kind) {
      stopAudio();
      return;
    }
    stopAudio();

    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtor();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const srcArr = kind === 'original' ? sim.message : sim.recovered;
    const nSrc = srcArr.length;
    if (nSrc < 2) return;

    // Synthesize 2.0 seconds of looped pitch-shifted audio at AudioContext sampleRate
    const audioFs = ctx.sampleRate;
    const playDurS = 2.0;
    const nOut = Math.floor(audioFs * playDurS);
    const buffer = ctx.createBuffer(1, nOut, audioFs);
    const ch = buffer.getChannelData(0);

    // Find peak for safe audible normalization (~0.35 gain)
    let peak = 0.05;
    for (let i = 0; i < nSrc; i++) {
      const a = Math.abs(srcArr[i]);
      if (a > peak) peak = a;
    }
    const gain = 0.35 / peak;
    const fadeSamples = Math.min(400, Math.floor(nOut * 0.05));

    for (let i = 0; i < nOut; i++) {
      const tAudio = i / audioFs;
      const tSim = (tAudio * audioShiftFactor) % sim.windowDurationS;
      const pos = (tSim / sim.windowDurationS) * (nSrc - 1);
      const i0 = Math.floor(pos) % nSrc;
      const i1 = (i0 + 1) % nSrc;
      const frac = pos - Math.floor(pos);
      let val = (srcArr[i0] * (1 - frac) + srcArr[i1] * frac) * gain;
      if (i < fadeSamples) val *= i / fadeSamples;
      else if (i > nOut - fadeSamples) val *= (nOut - i) / fadeSamples;
      ch[i] = Math.max(-0.95, Math.min(0.95, val));
    }

    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.onended = () => {
      if (audioSourceRef.current === node) {
        audioSourceRef.current = null;
        setPlayingAudioKind(null);
      }
    };
    node.connect(ctx.destination);
    node.start();
    audioSourceRef.current = node;
    setPlayingAudioKind(kind);
  };

  // Export PNG of active tab's plots
  const handleExportPng = () => {
    const plotOrder =
      subTab === 'modulation'
        ? ['msg', 'instFreq', 'modulated']
        : subTab === 'spectrum'
          ? ['spectrum']
          : subTab === 'demodulation'
            ? ['received', 'recovered']
            : ['msg', 'instFreq', 'modulated'];

    const canvases = plotOrder
      .map((id) => canvasMapRef.current.get(id))
      .filter((c): c is HTMLCanvasElement => Boolean(c));

    if (canvases.length === 0) return;

    const maxW = Math.max(...canvases.map((c) => c.width));
    const headerH = 68;
    const gap = 16;
    const totalH =
      headerH + canvases.reduce((sum, c) => sum + c.height, 0) + gap * canvases.length;

    const out = document.createElement('canvas');
    out.width = maxW;
    out.height = totalH;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, maxW, totalH);

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`Angle Modulation (${params.mode.toUpperCase()}) · ${subTab}`, 24, 34);

    ctx.fillStyle = '#475569';
    ctx.font = '500 15px "IBM Plex Mono", monospace';
    ctx.fillText(
      `fc=${eff.fc} Hz | fm=${eff.fm} Hz | Am=${eff.am} V | Ac=${eff.ac} V | Δf=${sim.deltaFHz.toFixed(2)} Hz | β=${sim.beta.toFixed(2)} | BT=${sim.carsonBwHz.toFixed(2)} Hz`,
      24,
      56,
    );

    let y = headerH;
    for (const c of canvases) {
      ctx.drawImage(c, 0, y);
      y += c.height + gap;
    }

    out.toBlob((blob) => {
      if (blob) {
        downloadBlob(blob, `angle-modulation-${params.mode}-${subTab}.png`);
      }
    }, 'image/png');
  };

  // Export CSV of active data
  const handleExportCsv = () => {
    let csv = '';
    if (subTab === 'spectrum') {
      csv = 'frequency_Hz,magnitude_V\n';
      for (let i = 0; i < sim.fftFrequenciesHz.length; i++) {
        const f = sim.fftFrequenciesHz[i];
        if (f < sim.specMinHz || f > sim.specMaxHz) continue;
        csv += `${f.toFixed(4)},${sim.fftMagnitudesV[i].toFixed(6)}\n`;
      }
    } else {
      csv = 'time_s,message_V,inst_freq_Hz,modulated_V,received_V,recovered_V\n';
      for (let i = 0; i < sim.time.length; i++) {
        csv += `${sim.time[i].toFixed(6)},${sim.message[i].toFixed(6)},${sim.instFreqHz[i].toFixed(4)},${sim.modulated[i].toFixed(6)},${sim.received[i].toFixed(6)},${sim.recovered[i].toFixed(6)}\n`;
      }
    }
    downloadBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `angle-modulation-${params.mode}-${subTab}.csv`,
    );
  };

  // Slider ranges depend on standalone vs Chapter 2 linked mode
  const fcRange = params.useChapter2Signals
    ? { min: 500, max: 50000, step: 100 }
    : { min: 4, max: 100, step: 0.5 };
  const fmRange = params.useChapter2Signals
    ? { min: 10, max: 2000, step: 5 }
    : { min: 0.5, max: 10, step: 0.1 };
  const kfRange = params.useChapter2Signals
    ? { min: 5, max: 1000, step: 5 }
    : { min: 0.2, max: 25, step: 0.1 };
  const kpRange = { min: 0.1, max: 12, step: 0.1 };

  const handleBetaSliderChange = (newBeta: number) => {
    if (params.mode === 'fm') {
      const nextKf = (newBeta * eff.fm) / eff.am;
      setParams((p) => ({ ...p, kf: Number(nextKf.toFixed(3)) }));
    } else {
      const nextKp = newBeta / eff.am;
      setParams((p) => ({ ...p, kp: Number(nextKp.toFixed(3)) }));
    }
  };

  const resetSingleParam = (key: 'fc' | 'fm' | 'am' | 'ac' | 'kf' | 'kp' | 'beta' | 'noise') => {
    if (key === 'noise') {
      setParams((p) => ({ ...p, channelNoiseStdV: 0 }));
      return;
    }
    if (key === 'kf') {
      setParams((p) => ({
        ...p,
        kf: p.useChapter2Signals ? CHAPTER2_LINKED_DEFAULTS.kf : STANDALONE_DEFAULTS.kf,
      }));
      return;
    }
    if (key === 'kp') {
      setParams((p) => ({
        ...p,
        kp: p.useChapter2Signals ? CHAPTER2_LINKED_DEFAULTS.kp : STANDALONE_DEFAULTS.kp,
      }));
      return;
    }
    if (key === 'beta') {
      if (params.useChapter2Signals) {
        setParams((p) => ({
          ...p,
          kf: CHAPTER2_LINKED_DEFAULTS.kf,
          kp: CHAPTER2_LINKED_DEFAULTS.kp,
        }));
      } else {
        // Default beta = 2 for standalone (kf=3, Am=1, fm=1.5 -> beta=2; kp=2)
        if (params.mode === 'fm') {
          const targetKf = (2 * eff.fm) / eff.am;
          setParams((p) => ({ ...p, kf: Number(targetKf.toFixed(3)) }));
        } else {
          const targetKp = 2 / eff.am;
          setParams((p) => ({ ...p, kp: Number(targetKp.toFixed(3)) }));
        }
      }
      return;
    }
    if (!params.useChapter2Signals) {
      setParams((p) => ({ ...p, [key]: STANDALONE_DEFAULTS[key] }));
    }
  };

  const subTabs: Array<{ id: SubTab; label: string }> = [
    { id: 'modulation', label: 'Modulation' },
    { id: 'spectrum', label: 'Spectrum and bandwidth' },
    { id: 'demodulation', label: 'Demodulation' },
    { id: 'notes', label: 'Notes' },
  ];

  const isFm = params.mode === 'fm';
  const equationMod = isFm
    ? 's(t) = Ac cos(2πfc t + 2π kf ∫ m(τ)dτ)'
    : 's(t) = Ac cos(2πfc t + kp m(t))';
  const equationInstFreq = isFm
    ? 'fi(t) = fc + kf m(t)'
    : 'fi(t) = fc + (kp / 2π) dm(t)/dt';

  const containerClass = focusMode
    ? 'fixed inset-0 z-50 bg-slate-50 overflow-y-auto p-4 sm:p-6'
    : 'space-y-4';

  return (
    <div className={containerClass}>
      <div className={focusMode ? 'max-w-[1440px] mx-auto space-y-4' : 'space-y-4'}>
        {/* HEADER */}
        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold text-slate-900">
                Angle Modulation (FM and PM)
              </h1>
              <p className="text-xs text-slate-600 mt-0.5">
                How a message changes the frequency (FM) or phase (PM) of a carrier, and what that does to spectrum and bandwidth.
              </p>
            </div>

            {/* Simple/Advanced switch, Export PNG/CSV, Focus */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div
                className="inline-flex border border-slate-200 rounded-md overflow-hidden bg-slate-50 p-0.5"
                role="group"
                aria-label="Detail level"
              >
                <button
                  type="button"
                  onClick={() => setAdvancedMode(false)}
                  className={`px-3 py-1 text-xs font-medium rounded-sm cursor-pointer transition-colors whitespace-nowrap ${
                    !advancedMode
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  Simple
                </button>
                <button
                  type="button"
                  onClick={() => setAdvancedMode(true)}
                  className={`px-3 py-1 text-xs font-medium rounded-sm cursor-pointer transition-colors whitespace-nowrap ${
                    advancedMode
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  Advanced
                </button>
              </div>

              <div className="inline-flex border border-slate-200 rounded-md overflow-hidden bg-white">
                <button
                  type="button"
                  onClick={handleExportPng}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-600 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PNG</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-600 border-l border-slate-200 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setFocusMode((f) => !f)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer transition-colors whitespace-nowrap ${
                  focusMode
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {focusMode ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Exit Focus</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Focus</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Sub-tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist">
              {subTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={subTab === tab.id}
                  onClick={() => setSubTab(tab.id)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                    subTab === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="text-xs font-mono text-slate-500 tabular-nums">
              {params.useChapter2Signals
                ? `Linked to Ch 2 · 3 cycles (${(sim.windowDurationS * 1000).toFixed(1)} ms)`
                : `Standalone · ${sim.windowDurationS.toFixed(1)} s window`}
            </div>
          </div>
        </section>

        {/* SUB-TAB 1: MODULATION */}
        {subTab === 'modulation' && (
          <>
            {/* Readout strip above plots */}
            <section className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <ReadoutCell
                  label="Peak Deviation Δf"
                  value={fmtHz(sim.deltaFHz)}
                  sub={isFm ? 'Δf = kf · Am' : 'Peak freq swing'}
                />
                <ReadoutCell
                  label="Modulation Index β"
                  value={sim.beta.toFixed(2)}
                  sub={isFm ? 'β = Δf / fm' : 'β = kp · Am (rad)'}
                />
                <ReadoutCell
                  label="Bandwidth Regime"
                  value={sim.isNarrowband ? 'Narrowband' : 'Wideband'}
                  sub={sim.isNarrowband ? 'β < 0.3 · BT ≈ 2fm' : 'β ≥ 0.3 · BT = 2(Δf + fm)'}
                  highlight={sim.isNarrowband ? 'blue' : 'navy'}
                />
                {advancedMode && (
                  <>
                    <ReadoutCell
                      label="Carrier / Message"
                      value={`${fmtHz(eff.fc)} / ${fmtHz(eff.fm)}`}
                      sub={`Ac = ${eff.ac.toFixed(2)} V · Am = ${eff.am.toFixed(2)} V`}
                    />
                    <ReadoutCell
                      label={isFm ? 'Sensitivity kf' : 'Sensitivity kp'}
                      value={isFm ? `${eff.kf.toFixed(2)} Hz/V` : `${eff.kp.toFixed(2)} rad/V`}
                      sub={isFm ? `Δφ_max = ${sim.beta.toFixed(2)} rad` : `Δf = ${fmtHz(sim.deltaFHz)}`}
                    />
                    <ReadoutCell
                      label="Carson Bandwidth BT"
                      value={fmtHz(sim.carsonBwHz)}
                      sub="BT = 2(Δf + fm)"
                    />
                  </>
                )}
              </div>
              {advancedMode && (
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap gap-x-6 gap-y-1 text-xs font-mono text-slate-600">
                  <span>{equationMod}</span>
                  <span>{equationInstFreq}</span>
                </div>
              )}
            </section>

            {/* Plots */}
            <div className="space-y-4">
              <AngleTimePlot
                plotId="msg"
                title="Message Signal m(t)"
                equation={advancedMode ? `Am = ${eff.am.toFixed(2)} V, fm = ${fmtHz(eff.fm)}` : undefined}
                time={sim.time}
                traces={[{ id: 'm', label: 'm(t)', data: sim.message, color: '#2563eb' }]}
                yLabel="Amplitude (V)"
                unitLabel="V"
                cursorTimeS={cursorTimeS}
                hoverTimeS={hoverTimeS}
                onHoverTimeChange={setHoverTimeS}
                tStart={tStart}
                tEnd={tEnd}
                fullStart={fullStart}
                fullEnd={fullEnd}
                onWindowChange={(a, b) => setTimeWindow([a, b])}
                onResetZoom={() => setTimeWindow(null)}
                registerCanvas={registerCanvas}
                height={180}
              />

              <AngleTimePlot
                plotId="instFreq"
                title="Instantaneous Frequency fi(t)"
                equation={advancedMode ? equationInstFreq : undefined}
                time={sim.time}
                traces={[{ id: 'fi', label: 'fi(t)', data: sim.instFreqHz, color: '#0f172a' }]}
                yLabel="Frequency (Hz)"
                unitLabel="Hz"
                refLines={[
                  { value: eff.fc, label: `fc = ${eff.fc} Hz`, color: '#64748b', dashed: true },
                ]}
                cursorTimeS={cursorTimeS}
                hoverTimeS={hoverTimeS}
                onHoverTimeChange={setHoverTimeS}
                tStart={tStart}
                tEnd={tEnd}
                fullStart={fullStart}
                fullEnd={fullEnd}
                onWindowChange={(a, b) => setTimeWindow([a, b])}
                onResetZoom={() => setTimeWindow(null)}
                registerCanvas={registerCanvas}
                height={185}
              />

              <AngleTimePlot
                plotId="modulated"
                title={`Angle-Modulated Signal s(t) · Constant Amplitude Ac = ${eff.ac.toFixed(2)} V`}
                equation={advancedMode ? equationMod : undefined}
                time={sim.time}
                traces={[{ id: 's', label: 's(t)', data: sim.modulated, color: '#2563eb' }]}
                yLabel="Amplitude (V)"
                unitLabel="V"
                refLines={[
                  { value: eff.ac, label: `+Ac (${eff.ac.toFixed(2)} V)`, color: '#94a3b8', dashed: true },
                  { value: -eff.ac, label: `-Ac`, color: '#94a3b8', dashed: true },
                ]}
                fixedYRange={[-eff.ac * 1.32, eff.ac * 1.32]}
                cursorTimeS={cursorTimeS}
                hoverTimeS={hoverTimeS}
                onHoverTimeChange={setHoverTimeS}
                tStart={tStart}
                tEnd={tEnd}
                fullStart={fullStart}
                fullEnd={fullEnd}
                onWindowChange={(a, b) => setTimeWindow([a, b])}
                onResetZoom={() => setTimeWindow(null)}
                registerCanvas={registerCanvas}
                height={200}
              />
            </div>
          </>
        )}

        {/* SUB-TAB 2: SPECTRUM AND BANDWIDTH */}
        {subTab === 'spectrum' && (
          <>
            {/* Readout strip above plot */}
            <section className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-3">
                <ReadoutCell
                  label="Carson Bandwidth BT"
                  value={fmtHz(sim.carsonBwHz)}
                  sub="BT = 2(Δf + fm)"
                  highlight="blue"
                />
                <ReadoutCell
                  label="Power Inside BT"
                  value={`${sim.powerInCarsonPercent.toFixed(1)} %`}
                  sub={`${fmtHz(sim.carsonLowHz)} – ${fmtHz(sim.carsonHighHz)}`}
                />
                <ReadoutCell
                  label="Peak Deviation Δf"
                  value={fmtHz(sim.deltaFHz)}
                  sub={isFm ? 'kf · Am' : 'Peak freq swing'}
                />
                <ReadoutCell
                  label="Modulation Index β"
                  value={sim.beta.toFixed(2)}
                  sub={sim.isNarrowband ? 'Narrowband (β < 0.3)' : 'Wideband (β ≥ 0.3)'}
                />
                {advancedMode && (
                  <>
                    <ReadoutCell
                      label="Sideband Spacing"
                      value={fmtHz(eff.fm)}
                      sub={`Lines at fc ± n·fm around ${fmtHz(eff.fc)}`}
                    />
                    <ReadoutCell
                      label="FFT Resolution"
                      value={`${sim.fftResolutionHz.toFixed(3)} Hz`}
                      sub="Hann-windowed FFT"
                    />
                  </>
                )}
              </div>
              {advancedMode && (
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap gap-x-6 gap-y-1 text-xs font-mono text-slate-600">
                  <span>BT = 2(Δf + fm) = 2(β + 1)fm</span>
                  <span>
                    Single-tone lines: |S(fc + n·fm)| = Ac |Jn(β)| / 2
                  </span>
                </div>
              )}
            </section>

            <AngleSpectrumPlot
              title="FFT Magnitude Spectrum |S(f)| & Carson Bandwidth"
              equation={advancedMode ? `fc = ${fmtHz(eff.fc)} · spacing fm = ${fmtHz(eff.fm)}` : undefined}
              frequenciesHz={sim.fftFrequenciesHz}
              magnitudesV={sim.fftMagnitudesV}
              dfHz={sim.fftResolutionHz}
              fc={eff.fc}
              fm={eff.fm}
              carsonBwHz={sim.carsonBwHz}
              carsonLowHz={sim.carsonLowHz}
              carsonHighHz={sim.carsonHighHz}
              defaultMinHz={sim.specMinHz}
              defaultMaxHz={sim.specMaxHz}
              besselDots={sim.besselDots}
              showBesselDots={showBesselDots}
              onToggleBesselDots={() => setShowBesselDots((v) => !v)}
              isSingleTone={params.messageType === 'tone'}
              registerCanvas={registerCanvas}
            />
          </>
        )}

        {/* SUB-TAB 3: DEMODULATION */}
        {subTab === 'demodulation' && (
          <>
            {/* Readout strip above plots */}
            <section className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <ReadoutCell
                  label="RMS Error"
                  value={`${sim.rmsErrorV.toFixed(4)} V`}
                  sub={`NRMSE: ${sim.nrmsePercent.toFixed(1)} %`}
                />
                <ReadoutCell
                  label="Post-Detection SNR"
                  value={
                    sim.postDetectionSnrDb !== null
                      ? `${sim.postDetectionSnrDb.toFixed(1)} dB`
                      : '> 60 dB'
                  }
                  sub="Recovered signal / error"
                  highlight="blue"
                />
                <ReadoutCell
                  label="Noise Level σ"
                  value={`${eff.channelNoiseStdV.toFixed(2)} V`}
                  sub={
                    sim.inputSnrDb !== null
                      ? `Channel SNR: ${sim.inputSnrDb.toFixed(1)} dB`
                      : 'Noise-free channel'
                  }
                />
                {advancedMode && (
                  <>
                    <ReadoutCell
                      label="BPF Passband"
                      value={fmtHz(Math.max(sim.carsonBwHz * 1.1 + 2 * eff.fm, 5 * eff.fm))}
                      sub={`Centered at ${fmtHz(eff.fc)}`}
                    />
                    <ReadoutCell
                      label="Demodulator Mode"
                      value={isFm ? 'FM Discriminator' : 'PM Discriminator'}
                      sub={isFm ? 'Direct frequency → V' : 'Includes ∫ dt stage'}
                    />
                    <ReadoutCell
                      label="Audio Shift"
                      value={eff.fm < 220 ? `${fmtHz(eff.fm)} → 440 Hz` : '1:1 Direct'}
                      sub={eff.fm < 220 ? `${audioShiftFactor.toFixed(1)}× pitch shift` : 'Audible range'}
                    />
                  </>
                )}
              </div>

              {/* Discriminator block chain + audio buttons */}
              <div className="pt-2.5 border-t border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-medium text-slate-600 mr-1">Chain:</span>
                  {[
                    'BPF',
                    'Differentiator',
                    'Envelope Detector',
                    'DC Removal',
                    'LPF',
                    ...(isFm ? [] : ['Integrator']),
                  ].map((block, idx) => (
                    <React.Fragment key={block}>
                      {idx > 0 && <span className="text-slate-400">→</span>}
                      <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-slate-800 font-medium">
                        {block}
                      </span>
                    </React.Fragment>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handlePlayAudio('original')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                      playingAudioKind === 'original'
                        ? 'bg-slate-900 text-white'
                        : 'bg-blue-600 text-white hover:bg-blue-700'
                    }`}
                  >
                    {playingAudioKind === 'original' ? (
                      <Square className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {playingAudioKind === 'original' ? 'Stop original' : 'Play original'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handlePlayAudio('demodulated')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer transition-colors whitespace-nowrap ${
                      playingAudioKind === 'demodulated'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {playingAudioKind === 'demodulated' ? (
                      <Square className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {playingAudioKind === 'demodulated'
                        ? 'Stop demodulated'
                        : 'Play demodulated'}
                    </span>
                  </button>

                  {eff.fm < 220 && (
                    <span className="text-[11px] font-mono text-slate-500">
                      ({fmtHz(eff.fm)} → 440 Hz audible)
                    </span>
                  )}
                </div>
              </div>
            </section>

            {/* Plots */}
            <div className="space-y-4">
              <AngleTimePlot
                plotId="received"
                title="Received Signal r(t) = s(t) + n(t)"
                equation={
                  advancedMode
                    ? `σ = ${eff.channelNoiseStdV.toFixed(2)} V${
                        sim.inputSnrDb !== null ? ` · Input SNR = ${sim.inputSnrDb.toFixed(1)} dB` : ''
                      }`
                    : undefined
                }
                time={sim.time}
                traces={[{ id: 'r', label: 'r(t)', data: sim.received, color: '#0f172a' }]}
                yLabel="Amplitude (V)"
                unitLabel="V"
                cursorTimeS={cursorTimeS}
                hoverTimeS={hoverTimeS}
                onHoverTimeChange={setHoverTimeS}
                tStart={tStart}
                tEnd={tEnd}
                fullStart={fullStart}
                fullEnd={fullEnd}
                onWindowChange={(a, b) => setTimeWindow([a, b])}
                onResetZoom={() => setTimeWindow(null)}
                registerCanvas={registerCanvas}
                height={195}
              />

              <AngleTimePlot
                plotId="recovered"
                title="Recovered Message vs Original m(t)"
                equation={
                  advancedMode
                    ? `RMS err = ${sim.rmsErrorV.toFixed(4)} V · Post-SNR = ${
                        sim.postDetectionSnrDb !== null ? `${sim.postDetectionSnrDb.toFixed(1)} dB` : '> 60 dB'
                      }`
                    : undefined
                }
                time={sim.time}
                traces={[
                  { id: 'orig', label: 'Original m(t)', data: sim.message, color: '#2563eb' },
                  {
                    id: 'rec',
                    label: 'Recovered m̂(t)',
                    data: sim.recovered,
                    color: '#dc2626',
                    dashed: true,
                    lineWidth: 2,
                  },
                ]}
                yLabel="Amplitude (V)"
                unitLabel="V"
                cursorTimeS={cursorTimeS}
                hoverTimeS={hoverTimeS}
                onHoverTimeChange={setHoverTimeS}
                tStart={tStart}
                tEnd={tEnd}
                fullStart={fullStart}
                fullEnd={fullEnd}
                onWindowChange={(a, b) => setTimeWindow([a, b])}
                onResetZoom={() => setTimeWindow(null)}
                registerCanvas={registerCanvas}
                height={215}
              />
            </div>
          </>
        )}

        {/* SUB-TAB 4: NOTES */}
        {subTab === 'notes' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <article className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <h2 className="text-sm font-semibold text-slate-900">
                1. FM and PM Equations
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Angle modulation keeps the carrier envelope constant at <span className="font-mono text-slate-800">Ac</span> and embeds the message inside the instantaneous phase <span className="font-mono text-slate-800">θ(t)</span>:
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs font-mono text-slate-800 space-y-1">
                <div>FM: s(t) = Ac cos(2πfc t + 2π kf ∫ m(τ)dτ)</div>
                <div>FM freq: fi(t) = fc + kf m(t), Δf = kf Am</div>
                <div>PM: s(t) = Ac cos(2πfc t + kp m(t))</div>
                <div>PM freq: fi(t) = fc + (kp / 2π) dm(t)/dt</div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                In FM, instantaneous frequency tracks <span className="font-mono">m(t)</span> directly. In PM, instantaneous phase tracks <span className="font-mono">m(t)</span>, so frequency tracks its derivative.
              </p>
            </article>

            <article className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <h2 className="text-sm font-semibold text-slate-900">
                2. Modulation Index β
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                For a sinusoidal message <span className="font-mono">m(t) = Am cos(2πfm t)</span>, <span className="font-mono">β</span> measures the peak phase deviation in radians:
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs font-mono text-slate-800 space-y-1">
                <div>FM: β = Δf / fm = (kf Am) / fm</div>
                <div>PM: β = kp Am  (and Δf = β · fm)</div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                When <span className="font-mono">β &lt; 0.3</span>, the signal is <strong>Narrowband</strong> (mostly carrier plus one pair of sidebands, bandwidth ≈ <span className="font-mono">2fm</span>). When <span className="font-mono">β ≥ 0.3</span>, it is <strong>Wideband</strong> with many significant sidebands.
              </p>
            </article>

            <article className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <h2 className="text-sm font-semibold text-slate-900">
                3. Carson’s Rule
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Although an angle-modulated spectrum extends infinitely in theory, almost all signal power (typically ≥ 98%) lies within Carson’s transmission bandwidth:
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs font-mono text-slate-800 space-y-1">
                <div>BT = 2(Δf + fm) = 2(β + 1)fm</div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                For small <span className="font-mono">β</span>, <span className="font-mono">BT ≈ 2fm</span> (like AM). For large <span className="font-mono">β</span>, <span className="font-mono">BT ≈ 2Δf</span>, trading bandwidth for improved post-detection SNR.
              </p>
            </article>

            <article className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <h2 className="text-sm font-semibold text-slate-900">
                4. Bessel Sidebands
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Single-tone angle modulation expands via Bessel functions of the first kind <span className="font-mono">Jn(β)</span> into discrete spectral lines spaced by <span className="font-mono">fm</span> around <span className="font-mono">fc</span>:
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs font-mono text-slate-800 space-y-1">
                <div>s(t) = Ac ∑ Jn(β) cos(2π(fc + n fm)t)</div>
                <div>Two-sided line magnitude: Ac |Jn(β)| / 2</div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Carrier amplitude vanishes whenever <span className="font-mono">J0(β) = 0</span> (for example at <span className="font-mono">β ≈ 2.405</span> and <span className="font-mono">5.520</span>), shifting power completely into the sidebands.
              </p>
            </article>
          </div>
        )}

        {/* CONTROLS PANEL BELOW PLOTS */}
        {subTab !== 'notes' && (
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
            {/* Top control row: FM/PM, Message waveform, Chapter 2 switch, Play/Pause + speeds */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-3">
                {/* FM / PM selector */}
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-600">Mode</span>
                  <div className="inline-flex border border-slate-200 rounded-md overflow-hidden bg-white">
                    {(['fm', 'pm'] as AngleModMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setParams((p) => ({ ...p, mode }))}
                        className={`px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors uppercase ${
                          params.mode === mode
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Message waveform selector */}
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-600">Message</span>
                  <div className="inline-flex border border-slate-200 rounded-md overflow-hidden bg-white">
                    {(
                      [
                        { id: 'tone', label: 'Single tone' },
                        { id: 'square', label: 'Square' },
                        { id: 'triangle', label: 'Triangle' },
                      ] as const
                    ).map((msg, idx) => (
                      <button
                        key={msg.id}
                        type="button"
                        onClick={() =>
                          setParams((p) => ({ ...p, messageType: msg.id as AngleMessageType }))
                        }
                        className={`px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                          idx > 0 ? 'border-l border-slate-200' : ''
                        } ${
                          params.messageType === msg.id
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {msg.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Use Chapter 2 signals switch */}
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none pl-1">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={params.useChapter2Signals}
                    onClick={() => handleToggleChapter2Link(!params.useChapter2Signals)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      params.useChapter2Signals ? 'bg-blue-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        params.useChapter2Signals ? 'translate-x-4.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                  <span>Use Chapter 2 signals</span>
                </label>
              </div>

              {/* Play/Pause with moving time cursor & 0.5x, 1x, 2x speeds */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 cursor-pointer transition-colors whitespace-nowrap"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? 'Pause' : 'Play'}</span>
                </button>

                <div className="inline-flex border border-slate-200 rounded-md overflow-hidden bg-white">
                  {([0.5, 1, 2] as PlaybackSpeed[]).map((spd, idx) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setPlaybackSpeed(spd)}
                      className={`px-2.5 py-1.5 text-xs font-mono cursor-pointer transition-colors ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        playbackSpeed === spd
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Sliders grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <SliderControl
                label="Carrier frequency fc"
                value={eff.fc}
                displayValue={fmtHz(eff.fc)}
                min={fcRange.min}
                max={fcRange.max}
                step={fcRange.step}
                disabled={params.useChapter2Signals}
                lockedNote={params.useChapter2Signals ? 'Ch 2' : undefined}
                onChange={(v) => setParams((p) => ({ ...p, fc: v }))}
                onReset={() => resetSingleParam('fc')}
              />

              <SliderControl
                label="Message frequency fm"
                value={eff.fm}
                displayValue={fmtHz(eff.fm)}
                min={fmRange.min}
                max={fmRange.max}
                step={fmRange.step}
                disabled={params.useChapter2Signals}
                lockedNote={params.useChapter2Signals ? 'Ch 2' : undefined}
                onChange={(v) => setParams((p) => ({ ...p, fm: v }))}
                onReset={() => resetSingleParam('fm')}
              />

              <SliderControl
                label="Message amplitude Am"
                value={eff.am}
                displayValue={`${eff.am.toFixed(2)} V`}
                min={0.2}
                max={3}
                step={0.1}
                disabled={params.useChapter2Signals}
                lockedNote={params.useChapter2Signals ? 'Ch 2' : undefined}
                onChange={(v) => setParams((p) => ({ ...p, am: v }))}
                onReset={() => resetSingleParam('am')}
              />

              <SliderControl
                label="Carrier amplitude Ac"
                value={eff.ac}
                displayValue={`${eff.ac.toFixed(2)} V`}
                min={0.2}
                max={3}
                step={0.1}
                disabled={params.useChapter2Signals}
                lockedNote={params.useChapter2Signals ? 'Ch 2' : undefined}
                onChange={(v) => setParams((p) => ({ ...p, ac: v }))}
                onReset={() => resetSingleParam('ac')}
              />

              {isFm ? (
                <SliderControl
                  label="Frequency sensitivity kf"
                  value={eff.kf}
                  displayValue={`${eff.kf.toFixed(eff.kf < 20 ? 1 : 0)} Hz/V`}
                  min={kfRange.min}
                  max={kfRange.max}
                  step={kfRange.step}
                  onChange={(v) => setParams((p) => ({ ...p, kf: v }))}
                  onReset={() => resetSingleParam('kf')}
                />
              ) : (
                <SliderControl
                  label="Phase sensitivity kp"
                  value={eff.kp}
                  displayValue={`${eff.kp.toFixed(2)} rad/V`}
                  min={kpRange.min}
                  max={kpRange.max}
                  step={kpRange.step}
                  onChange={(v) => setParams((p) => ({ ...p, kp: v }))}
                  onReset={() => resetSingleParam('kp')}
                />
              )}

              <SliderControl
                label="Tone modulation index β"
                value={Math.min(12, Math.max(0.1, sim.beta))}
                displayValue={sim.beta.toFixed(2)}
                min={0.1}
                max={12}
                step={0.05}
                onChange={handleBetaSliderChange}
                onReset={() => resetSingleParam('beta')}
              />

              <SliderControl
                label="Channel noise σ"
                value={eff.channelNoiseStdV}
                displayValue={`${eff.channelNoiseStdV.toFixed(2)} V`}
                min={0}
                max={1}
                step={0.02}
                onChange={(v) => setParams((p) => ({ ...p, channelNoiseStdV: v }))}
                onReset={() => resetSingleParam('noise')}
              />
            </div>
          </section>
        )}
      </div>
    </div>
  );
};

interface ReadoutCellProps {
  label: string;
  value: string;
  sub?: string;
  highlight?: 'blue' | 'navy';
}

const ReadoutCell: React.FC<ReadoutCellProps> = ({
  label,
  value,
  sub,
  highlight,
}) => {
  const valClass =
    highlight === 'blue'
      ? 'text-blue-600'
      : highlight === 'navy'
        ? 'text-slate-900'
        : 'text-slate-900';

  return (
    <div className="border border-slate-200 rounded-md px-3 py-2 bg-slate-50/50">
      <div className="text-[11px] font-medium text-slate-500 truncate">{label}</div>
      <div className={`text-base font-semibold font-mono tabular-nums mt-0.5 ${valClass}`}>
        {value}
      </div>
      {sub && (
        <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate mt-0.5">
          {sub}
        </div>
      )}
    </div>
  );
};

interface SliderControlProps {
  label: string;
  value: number;
  displayValue: string;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  lockedNote?: string;
  onChange: (val: number) => void;
  onReset: () => void;
}

const SliderControl: React.FC<SliderControlProps> = ({
  label,
  value,
  displayValue,
  min,
  max,
  step,
  disabled = false,
  lockedNote,
  onChange,
  onReset,
}) => {
  const clamped = Math.min(max, Math.max(min, value));
  return (
    <div className="border border-slate-200 rounded-md p-2.5 bg-slate-50/40 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-700 truncate">{label}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {lockedNote && (
            <span className="text-[10px] font-mono text-blue-600">{lockedNote}</span>
          )}
          <span className="font-mono tabular-nums font-semibold text-slate-900">
            {displayValue}
          </span>
          <button
            type="button"
            onClick={onReset}
            disabled={disabled}
            title={`Reset ${label}`}
            aria-label={`Reset ${label}`}
            className="p-0.5 text-slate-400 hover:text-blue-600 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={clamped}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-blue-600 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      />
    </div>
  );
};
