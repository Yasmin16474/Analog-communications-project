import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SimulationMeasurements } from '../dsp/types';

export interface SpectrumMarker {
  freqHz: number;
  label: string;
  color: string;
  active?: boolean;
}

interface SpectrumPlotProps {
  fc: number;
  fm: number;
  fftFrequenciesHz: Float64Array;
  fftMagnitudesV: Float64Array;
  fftResolutionHz: number;
  measurements: SimulationMeasurements;
  ssbFilterFreqsHz?: Float64Array;
  ssbFilterMagResponse?: Float64Array;
  customMode?: 'rf' | 'mixer' | 'if';
  customTitle?: string;
  customSubtitle?: string;
  customCenterHz?: number;
  customMarkers?: SpectrumMarker[];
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

export const SpectrumPlot: React.FC<SpectrumPlotProps> = ({
  fc,
  fm,
  fftFrequenciesHz,
  fftMagnitudesV,
  fftResolutionHz,
  measurements,
  ssbFilterFreqsHz,
  ssbFilterMagResponse,
  customMode = 'rf',
  customTitle,
  customSubtitle,
  customCenterHz,
  customMarkers,
}) => {
  const [viewScope, setViewScope] = useState<'passband' | 'full'>(
    customMode === 'mixer' ? 'full' : 'passband',
  );
  const [hoverFreqHz, setHoverFreqHz] = useState<number | null>(null);
  const [width, setWidth] = useState(720);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const height = customMode === 'rf' ? 235 : 195;
  const padL = 56;
  const padR = 20;
  const padT = 32;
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

  const {
    modulationMode,
    ssbSideband,
    ssbGenerationMethod,
    ssbSidebandSuppressionDb,
    pilotEnabled,
    pilotAmplitudeV,
    lsbFreqHz,
    usbFreqHz,
    bandwidthHz,
    messageBandwidthHz,
    usingHandoffSignal,
    sidebandAmplitudeV,
    carrierComponentAmplitudeV,
  } = measurements;

  const isSsb = modulationMode === 'ssb-sc';
  const isRf = customMode === 'rf';
  const showFilterOverlay =
    isRf &&
    modulationMode === 'ssb-sc' &&
    ssbGenerationMethod === 'filtering' &&
    ssbFilterFreqsHz &&
    ssbFilterMagResponse &&
    ssbFilterMagResponse.length > 0;

  const [fMin, fMax] = useMemo(() => {
    const activeW = usingHandoffSignal ? Math.max(fm, messageBandwidthHz) : fm;
    if (customMode === 'mixer') {
      let maxMarker = (customCenterHz ?? fc) * 2 + activeW * 2;
      if (customMarkers) {
        for (const m of customMarkers) {
          if (m.freqHz > maxMarker) maxMarker = m.freqHz;
        }
      }
      if (viewScope === 'full') {
        return [0, maxMarker * 1.15];
      }
      const center = customCenterHz ?? measurements.actualIfCenterHz;
      const span = Math.max(activeW * 3, 500);
      return [Math.max(0, center - span), center + span];
    }

    const center = customCenterHz ?? fc;
    const spanMargin = Math.max(activeW * 1.8, fm * 2.8, 220);
    if (viewScope === 'full') {
      return [0, Math.max(center + activeW + spanMargin, center * 1.35)];
    }
    const low = Math.max(0, center - activeW - spanMargin * 0.45);
    const high = center + activeW + spanMargin * 0.45;
    return [low, high];
  }, [
    customMode,
    customCenterHz,
    customMarkers,
    viewScope,
    fc,
    fm,
    messageBandwidthHz,
    usingHandoffSignal,
    measurements.actualIfCenterHz,
  ]);

  const yMax = useMemo(() => {
    if (!isRf) {
      let peak = 0.1;
      for (let i = 0; i < fftMagnitudesV.length; i++) {
        if (fftMagnitudesV[i] > peak) peak = fftMagnitudesV[i];
      }
      return peak * 1.24;
    }
    const peakTheory = Math.max(
      carrierComponentAmplitudeV,
      pilotEnabled ? pilotAmplitudeV : 0,
      sidebandAmplitudeV,
      0.25,
    );
    return peakTheory * 1.24;
  }, [
    isRf,
    fftMagnitudesV,
    carrierComponentAmplitudeV,
    pilotEnabled,
    pilotAmplitudeV,
    sidebandAmplitudeV,
  ]);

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

    const fSpan = Math.max(1, fMax - fMin);
    const toX = (f: number) => padL + ((f - fMin) / fSpan) * plotW;
    const toY = (a: number) =>
      padT + ((yMax - Math.min(yMax, Math.max(0, a))) / yMax) * plotH;
    const baseY = padT + plotH;

    // X Gridlines (Hz)
    const fStep = niceStep(fSpan, 8);
    const firstF = Math.ceil(fMin / fStep) * fStep;
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 1;

    for (let f = firstF; f <= fMax + fStep * 1e-6; f += fStep) {
      const px = Math.round(toX(f)) + 0.5;
      if (px < padL || px > padLeftLimit(padL, plotW)) continue;
      ctx.strokeStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, baseY);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(`${Math.round(f)}`, px, baseY + 5);
    }

    // Y Gridlines (V)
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

    // Highlight active bandwidth band in RF mode
    let bx1 = 0;
    let bx2 = 0;
    if (isRf) {
      ctx.save();
      const bwSide = usingHandoffSignal ? Math.max(fm, messageBandwidthHz) : fm;
      let bwStart = fc - bwSide;
      let bwEnd = fc + bwSide;
      if (modulationMode === 'ssb-sc') {
        if (ssbSideband === 'usb') {
          bwStart = fc;
          bwEnd = fc + bwSide;
        } else {
          bwStart = fc - bwSide;
          bwEnd = fc;
        }
      }
      bx1 = Math.max(padL, toX(bwStart));
      bx2 = Math.min(padL + plotW, toX(bwEnd));
      if (bx2 > bx1) {
        ctx.fillStyle = 'rgba(79, 70, 229, 0.06)';
        ctx.fillRect(bx1, padT, bx2 - bx1, plotH);
      }
      ctx.restore();
    }

    const drawRefMarker = (
      freq: number,
      label: string,
      active: boolean,
      color: string,
    ) => {
      if (freq < fMin || freq > fMax) return;
      const px = Math.round(toX(freq)) + 0.5;
      ctx.save();
      ctx.strokeStyle = active ? color : '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, baseY);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = active ? color : '#94a3b8';
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(label, px, padT - 4);
    };

    if (customMarkers && customMarkers.length > 0) {
      for (const mk of customMarkers) {
        drawRefMarker(mk.freqHz, mk.label, mk.active ?? true, mk.color);
      }
    } else if (isRf) {
      drawRefMarker(
        lsbFreqHz,
        'fc−fm',
        modulationMode !== 'ssb-sc' || ssbSideband === 'lsb',
        '#2563eb',
      );
      drawRefMarker(
        fc,
        modulationMode === 'dsb-fc'
          ? 'fc'
          : pilotEnabled
            ? 'Pilot fc'
            : 'fc (suppr.)',
        modulationMode === 'dsb-fc' || pilotEnabled,
        pilotEnabled && modulationMode !== 'dsb-fc' ? '#d97706' : '#0d9488',
      );
      drawRefMarker(
        usbFreqHz,
        'fc+fm',
        modulationMode !== 'ssb-sc' || ssbSideband === 'usb',
        '#7c3aed',
      );
    }

    // Draw actual FFT amplitude spectrum curve inside plot clip
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    const nBins = fftFrequenciesHz.length;
    const resHz = Math.max(1e-6, fftResolutionHz);
    if (nBins > 0) {
      ctx.strokeStyle = isRf ? '#4f46e5' : customMode === 'mixer' ? '#0f766e' : '#059669';
      ctx.lineWidth = 1.75;
      ctx.beginPath();

      let started = false;
      const firstBin = Math.max(0, Math.floor(fMin / resHz) - 1);
      const lastBin = Math.min(nBins - 1, Math.ceil(fMax / resHz) + 1);
      const visibleBins = lastBin - firstBin + 1;

      if (visibleBins > plotW * 2) {
        const cols = Math.floor(plotW);
        for (let col = 0; col < cols; col++) {
          const fA = fMin + (col / cols) * fSpan;
          const fB = fMin + ((col + 1) / cols) * fSpan;
          const b0 = Math.max(0, Math.floor(fA / resHz));
          const b1 = Math.min(nBins - 1, Math.ceil(fB / resHz));
          let colMax = 0;
          for (let b = b0; b <= b1; b++) {
            if (fftMagnitudesV[b] > colMax) colMax = fftMagnitudesV[b];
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
        for (let b = firstBin; b <= lastBin; b++) {
          const px = toX(fftFrequenciesHz[b]);
          const py = toY(fftMagnitudesV[b]);
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
      }
      ctx.stroke();

      ctx.lineTo(toX(Math.min(fMax, fftFrequenciesHz[lastBin] ?? fMax)), baseY);
      ctx.lineTo(toX(Math.max(fMin, fftFrequenciesHz[firstBin] ?? fMin)), baseY);
      ctx.closePath();
      ctx.fillStyle = isRf
        ? 'rgba(79, 70, 229, 0.10)'
        : customMode === 'mixer'
          ? 'rgba(15, 118, 110, 0.10)'
          : 'rgba(5, 150, 105, 0.10)';
      ctx.fill();
    }

    // Overlay |H_SSB(f)| bandpass response when SSB Filtering Method is selected
    if (showFilterOverlay && ssbFilterFreqsHz && ssbFilterMagResponse) {
      const fLen = ssbFilterFreqsHz.length;
      const dfResp = fLen > 1 ? ssbFilterFreqsHz[1] - ssbFilterFreqsHz[0] : resHz;
      const b0 = Math.max(0, Math.floor(fMin / Math.max(1e-6, dfResp)) - 1);
      const b1 = Math.min(fLen - 1, Math.ceil(fMax / Math.max(1e-6, dfResp)) + 1);
      const scaleH = yMax * 0.85;

      ctx.save();
      ctx.strokeStyle = '#e11d48';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      let hStarted = false;
      for (let b = b0; b <= b1; b++) {
        const px = toX(ssbFilterFreqsHz[b]);
        const py = toY(ssbFilterMagResponse[b] * scaleH);
        if (!hStarted) {
          ctx.moveTo(px, py);
          hStarted = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // Peak dots in RF mode
    if (isRf && nBins > 0) {
      const samplePeakNear = (targetHz: number) => {
        const center = Math.round(targetHz / resHz);
        let best = 0;
        for (
          let b = Math.max(0, center - 2);
          b <= Math.min(nBins - 1, center + 2);
          b++
        ) {
          if (fftMagnitudesV[b] > best) best = fftMagnitudesV[b];
        }
        return best;
      };

      const plotPeakDot = (freq: number, color: string) => {
        if (freq < fMin || freq > fMax) return;
        const mag = samplePeakNear(freq);
        const px = toX(freq);
        const py = toY(mag);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(px, py, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.25;
        ctx.stroke();
      };

      if (
        modulationMode === 'dsb-fc' ||
        modulationMode === 'dsb-sc' ||
        ssbSideband === 'lsb'
      ) {
        plotPeakDot(lsbFreqHz, '#2563eb');
      }
      if (modulationMode === 'dsb-fc') {
        plotPeakDot(fc, '#0d9488');
      } else if (pilotEnabled) {
        plotPeakDot(fc, '#d97706');
      }
      if (
        modulationMode === 'dsb-fc' ||
        modulationMode === 'dsb-sc' ||
        ssbSideband === 'usb'
      ) {
        plotPeakDot(usbFreqHz, '#7c3aed');
      }
    }

    ctx.restore();

    // Bandwidth bracket inside top of RF plot
    if (isRf && bx2 > bx1 + 8) {
      const bracketY = padT + 12;
      ctx.strokeStyle = '#312e81';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(bx1, bracketY);
      ctx.lineTo(bx2, bracketY);
      ctx.moveTo(bx1, bracketY - 4);
      ctx.lineTo(bx1, bracketY + 4);
      ctx.moveTo(bx2, bracketY - 4);
      ctx.lineTo(bx2, bracketY + 4);
      ctx.stroke();

      ctx.fillStyle = '#312e81';
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `BW = ${bandwidthHz.toFixed(0)} Hz`,
        (bx1 + bx2) / 2,
        bracketY + 4,
      );
    }

    // Frame border
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, plotW - 1, plotH - 1);

    // Axis labels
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

    // Hover crosshair
    if (hoverFreqHz !== null && hoverFreqHz >= fMin && hoverFreqHz <= fMax) {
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
  }, [
    width,
    height,
    plotW,
    plotH,
    fMin,
    fMax,
    yMax,
    fftFrequenciesHz,
    fftMagnitudesV,
    fftResolutionHz,
    fc,
    fm,
    lsbFreqHz,
    usbFreqHz,
    bandwidthHz,
    messageBandwidthHz,
    usingHandoffSignal,
    modulationMode,
    ssbSideband,
    pilotEnabled,
    showFilterOverlay,
    ssbFilterFreqsHz,
    ssbFilterMagResponse,
    hoverFreqHz,
    isRf,
    customMode,
    customMarkers,
  ]);

  const hoverMagV = useMemo(() => {
    if (hoverFreqHz === null) return null;
    const bin = Math.round(hoverFreqHz / Math.max(1e-6, fftResolutionHz));
    if (bin < 0 || bin >= fftMagnitudesV.length) return null;
    return fftMagnitudesV[bin];
  }, [hoverFreqHz, fftResolutionHz, fftMagnitudesV]);

  const headingTitle =
    customTitle ?? 'Frequency-Domain Visualization · FFT Amplitude Spectrum';
  const headingSub =
    customSubtitle ?? `|S(f)| · Δf = ${fftResolutionHz.toFixed(2)} Hz`;

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h3 className="text-sm font-semibold text-slate-900">{headingTitle}</h3>
          <span className="text-xs font-mono text-slate-500">{headingSub}</span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {showFilterOverlay && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-700">
              <span
                className="inline-block w-4 h-0.5"
                style={{ borderTop: '2px dashed #e11d48' }}
              />
              <span>|H_SSB(f)| Filter ({ssbSidebandSuppressionDb.toFixed(1)} dB rej.)</span>
            </span>
          )}

          <div className="inline-flex border border-slate-200 rounded overflow-hidden">
            <button
              type="button"
              onClick={() => setViewScope('passband')}
              className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                viewScope === 'passband'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              Passband Zoom
            </button>
            <button
              type="button"
              onClick={() => setViewScope('full')}
              className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors border-l border-slate-200 ${
                viewScope === 'full'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              Full Span
            </button>
          </div>

          {isRf && (
            <span className="text-xs font-mono tabular-nums text-slate-700">
              BW = {bandwidthHz.toFixed(0)} Hz
            </span>
          )}
        </div>
      </div>

      {/* Component summary strip for RF TX Spectrum */}
      {isRf && (
        <div className="px-4 py-1.5 bg-slate-50/40 border-b border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] font-mono tabular-nums">
          <span className="text-blue-700">
            ● LSB ({lsbFreqHz.toFixed(0)} Hz):{' '}
            {modulationMode === 'ssb-sc' && ssbSideband === 'usb'
              ? isSsb && ssbGenerationMethod === 'filtering'
                ? `Attenuated (−${ssbSidebandSuppressionDb.toFixed(1)} dB)`
                : '0.000 V (cancelled)'
              : `${sidebandAmplitudeV.toFixed(3)} V`}
          </span>
          <span className={pilotEnabled && modulationMode !== 'dsb-fc' ? 'text-amber-700' : 'text-teal-700'}>
            ● {pilotEnabled && modulationMode !== 'dsb-fc' ? 'Pilot' : 'Carrier'} ({fc.toFixed(0)} Hz):{' '}
            {modulationMode === 'dsb-fc'
              ? `${carrierComponentAmplitudeV.toFixed(3)} V`
              : pilotEnabled
                ? `${pilotAmplitudeV.toFixed(3)} V (Pilot)`
                : '0.000 V (suppressed)'}
          </span>
          <span className="text-violet-700">
            ● USB ({usbFreqHz.toFixed(0)} Hz):{' '}
            {modulationMode === 'ssb-sc' && ssbSideband === 'lsb'
              ? isSsb && ssbGenerationMethod === 'filtering'
                ? `Attenuated (−${ssbSidebandSuppressionDb.toFixed(1)} dB)`
                : '0.000 V (cancelled)'
              : `${sidebandAmplitudeV.toFixed(3)} V`}
          </span>
        </div>
      )}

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
            const ratio = (x - padL) / plotW;
            setHoverFreqHz(fMin + ratio * (fMax - fMin));
          }}
          onMouseLeave={() => setHoverFreqHz(null)}
        />

        {hoverFreqHz !== null && hoverMagV !== null && (
          <div className="pointer-events-none absolute top-2 right-4 bg-white/95 border border-slate-200 rounded px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-800 shadow-xs">
            f = {hoverFreqHz.toFixed(1)} Hz · |S(f)| = {hoverMagV.toFixed(3)} V
          </div>
        )}
      </div>
    </section>
  );
};

function padLeftLimit(padL: number, plotW: number): number {
  return padL + plotW;
}
