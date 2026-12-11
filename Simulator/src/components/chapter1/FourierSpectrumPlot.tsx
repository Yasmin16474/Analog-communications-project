import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SpectrumResult } from '../../dsp/fft';
import { SpectralPeak } from '../../dsp/signalTypes';

interface FourierSpectrumPlotProps {
  spectrum: SpectrumResult;
  topPeaks: SpectralPeak[];
  maxFreqDisplayHz: number;
  showPhase: boolean;
}

function niceStep(range: number, targetTicks: number): number {
  if (range <= 0 || !Number.isFinite(range)) return 50;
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

export const FourierSpectrumPlot: React.FC<FourierSpectrumPlotProps> = ({
  spectrum,
  topPeaks,
  maxFreqDisplayHz,
  showPhase,
}) => {
  const [width, setWidth] = useState(720);
  const [hoverFreqHz, setHoverFreqHz] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const height = showPhase ? 295 : 205;
  const padL = 56;
  const padR = 20;
  const padT = 18;
  const padB = 30;
  const gapY = showPhase ? 26 : 0;
  const plotW = Math.max(40, width - padL - padR);
  const magH = showPhase ? Math.floor((height - padT - padB - gapY) * 0.6) : height - padT - padB;
  const phaseTop = padT + magH + gapY;
  const phaseH = showPhase ? height - phaseTop - padB : 0;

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

  const fMax = useMemo(() => {
    const nyquist = spectrum.frequenciesHz[spectrum.frequenciesHz.length - 1] ?? 1000;
    return Math.max(50, Math.min(nyquist, maxFreqDisplayHz));
  }, [spectrum.frequenciesHz, maxFreqDisplayHz]);

  const yMaxMag = useMemo(() => {
    let m = 0.25;
    const { frequenciesHz, magnitudesV } = spectrum;
    for (let i = 0; i < frequenciesHz.length; i++) {
      if (frequenciesHz[i] > fMax) break;
      if (magnitudesV[i] > m) m = magnitudesV[i];
    }
    return m * 1.18;
  }, [spectrum, fMax]);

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

    const toX = (f: number) => padL + (f / Math.max(1, fMax)) * plotW;
    const toYMag = (v: number) => padT + ((yMaxMag - Math.min(yMaxMag, Math.max(0, v))) / yMaxMag) * magH;

    // 1. Magnitude Panel
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(padL, padT, plotW, magH);

    const fStep = niceStep(fMax, 8);
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.lineWidth = 1;

    for (let f = 0; f <= fMax + fStep * 1e-6; f += fStep) {
      const px = Math.round(toX(f)) + 0.5;
      if (px < padL || px > padL + plotW) continue;
      ctx.strokeStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, padT + magH);
      ctx.stroke();

      if (!showPhase) {
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(`${Math.round(f)}`, px, padT + magH + 5);
      }
    }

    const yStep = niceStep(yMaxMag, 4);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let y = 0; y <= yMaxMag + yStep * 1e-6; y += yStep) {
      const py = Math.round(toYMag(y)) + 0.5;
      if (py < padT || py > padT + magH) continue;
      ctx.strokeStyle = y === 0 ? '#cbd5e1' : '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(y.toFixed(yStep >= 1 ? 1 : 2), padL - 7, py);
    }

    // Plot Magnitude Spectrum
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, magH);
    ctx.clip();

    const { frequenciesHz, magnitudesV, phasesDeg, dfHz } = spectrum;
    const maxBin = Math.min(
      frequenciesHz.length - 1,
      Math.ceil(fMax / Math.max(1e-6, dfHz)),
    );

    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    if (maxBin > plotW * 2) {
      const cols = Math.floor(plotW);
      for (let col = 0; col < cols; col++) {
        const b0 = Math.floor(((col / cols) * fMax) / dfHz);
        const b1 = Math.min(maxBin, Math.ceil((((col + 1) / cols) * fMax) / dfHz));
        let colMax = 0;
        for (let b = b0; b <= b1; b++) {
          if (magnitudesV[b] > colMax) colMax = magnitudesV[b];
        }
        const px = padL + col + 0.5;
        const py = toYMag(colMax);
        if (col === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
    } else {
      for (let b = 0; b <= maxBin; b++) {
        const px = toX(frequenciesHz[b]);
        const py = toYMag(magnitudesV[b]);
        if (b === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
    }
    ctx.stroke();

    ctx.lineTo(toX(frequenciesHz[maxBin] ?? fMax), padT + magH);
    ctx.lineTo(padL, padT + magH);
    ctx.closePath();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.10)';
    ctx.fill();

    // Mark top spectral peaks
    for (const pk of topPeaks) {
      if (pk.frequencyHz > fMax) continue;
      const px = toX(pk.frequencyHz);
      const py = toYMag(pk.magnitudeV);
      ctx.fillStyle = '#1d4ed8';
      ctx.beginPath();
      ctx.arc(px, py, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, plotW - 1, magH - 1);

    ctx.fillStyle = '#475569';
    ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
    ctx.save();
    ctx.translate(13, padT + magH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('|X(f)| (V)', 0, 0);
    ctx.restore();

    // 2. Phase Spectrum Panel (if enabled)
    if (showPhase && phaseH > 20) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(padL, phaseTop, plotW, phaseH);

      const toYPhase = (deg: number) => phaseTop + ((180 - deg) / 360) * phaseH;

      ctx.font = '500 10px "IBM Plex Mono", monospace';
      for (let f = 0; f <= fMax + fStep * 1e-6; f += fStep) {
        const px = Math.round(toX(f)) + 0.5;
        if (px < padL || px > padL + plotW) continue;
        ctx.strokeStyle = '#f1f5f9';
        ctx.beginPath();
        ctx.moveTo(px, phaseTop);
        ctx.lineTo(px, phaseTop + phaseH);
        ctx.stroke();

        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(`${Math.round(f)}`, px, phaseTop + phaseH + 5);
      }

      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const deg of [-180, -90, 0, 90, 180]) {
        const py = Math.round(toYPhase(deg)) + 0.5;
        ctx.strokeStyle = deg === 0 ? '#cbd5e1' : '#f1f5f9';
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + plotW, py);
        ctx.stroke();

        ctx.fillStyle = '#64748b';
        ctx.fillText(`${deg}°`, padL - 7, py);
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, phaseTop, plotW, phaseH);
      ctx.clip();

      const zeroY = toYPhase(0);
      for (let b = 0; b <= maxBin; b++) {
        if (Math.abs(phasesDeg[b]) < 0.01 && magnitudesV[b] < yMaxMag * 0.015) continue;
        const px = toX(frequenciesHz[b]);
        const py = toYPhase(phasesDeg[b]);
        ctx.strokeStyle = '#0d9488';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(px, zeroY);
        ctx.lineTo(px, py);
        ctx.stroke();

        ctx.fillStyle = '#0d9488';
        ctx.beginPath();
        ctx.arc(px, py, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, phaseTop + 0.5, plotW - 1, phaseH - 1);

      ctx.fillStyle = '#475569';
      ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
      ctx.save();
      ctx.translate(13, phaseTop + phaseH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('∠X(f) (deg)', 0, 0);
      ctx.restore();
    }

    ctx.fillStyle = '#475569';
    ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Frequency (Hz)', padL + plotW, height - 2);

    // Crosshair
    if (hoverFreqHz !== null && hoverFreqHz >= 0 && hoverFreqHz <= fMax) {
      const cx = Math.round(toX(hoverFreqHz)) + 0.5;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + magH);
      if (showPhase) {
        ctx.moveTo(cx, phaseTop);
        ctx.lineTo(cx, phaseTop + phaseH);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [width, height, plotW, magH, phaseTop, phaseH, fMax, yMaxMag, spectrum, topPeaks, showPhase, hoverFreqHz]);

  const hoverBin = useMemo(() => {
    if (hoverFreqHz === null) return null;
    const bin = Math.round(hoverFreqHz / Math.max(1e-6, spectrum.dfHz));
    if (bin < 0 || bin >= spectrum.frequenciesHz.length) return null;
    return {
      f: spectrum.frequenciesHz[bin],
      mag: spectrum.magnitudesV[bin],
      phase: spectrum.phasesDeg[bin],
    };
  }, [hoverFreqHz, spectrum]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Fourier Transform · Magnitude & Phase Spectrum
          </h3>
          <span className="text-xs font-mono text-slate-500">
            Δf = {spectrum.dfHz.toFixed(2)} Hz
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-700">
            <span className="inline-block w-3 h-0.5 bg-blue-600" />
            Magnitude |X(f)|
          </span>
          {showPhase && (
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <span className="inline-block w-3 h-0.5 bg-teal-600" />
              Phase ∠X(f)
            </span>
          )}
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

        {hoverBin && (
          <div className="pointer-events-none absolute top-2 right-4 bg-white/95 border border-slate-200 rounded px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-800 shadow-xs">
            f = {hoverBin.f.toFixed(1)} Hz · |X| = {hoverBin.mag.toFixed(3)} V · ∠X = {hoverBin.phase.toFixed(1)}°
          </div>
        )}
      </div>

      {/* Detected Harmonic / Frequency Components Table */}
      <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/40 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-mono tabular-nums">
        <span className="font-sans font-semibold text-slate-700">Top Components:</span>
        {topPeaks.length === 0 ? (
          <span className="text-slate-500">No significant components above threshold</span>
        ) : (
          topPeaks.map((pk, idx) => (
            <span key={`${pk.frequencyHz}-${idx}`} className="text-slate-700">
              <strong className="text-blue-700">{pk.frequencyHz.toFixed(1)} Hz</strong>:{' '}
              {pk.magnitudeV.toFixed(3)} V ({pk.phaseDeg >= 0 ? '+' : ''}{pk.phaseDeg.toFixed(0)}°)
            </span>
          ))
        )}
      </div>
    </div>
  );
};
