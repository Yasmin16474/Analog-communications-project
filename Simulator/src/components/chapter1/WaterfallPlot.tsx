import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SpectrogramResult } from '../../dsp/fft';

interface WaterfallPlotProps {
  spectrogram: SpectrogramResult;
  maxFreqDisplayHz: number;
}

/**
 * Perceptual Inferno/Viridis-inspired scientific spectrogram color ramp for dB in [minDb, 0].
 */
function dbToRgb(norm: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, norm));
  // 5-stop scientific ramp: deep slate-navy -> indigo -> teal/cyan -> amber -> bright yellow
  const stops: Array<[number, number, number]> = [
    [15, 23, 42],    // 0.0: #0f172a
    [49, 46, 129],   // 0.25: #312e81
    [13, 148, 136],  // 0.50: #0d9488
    [245, 158, 11],  // 0.78: #f59e0b
    [254, 240, 138], // 1.00: #fef08a
  ];
  const positions = [0, 0.25, 0.5, 0.78, 1.0];
  let idx = 0;
  while (idx < positions.length - 2 && t > positions[idx + 1]) idx++;
  const localT =
    (t - positions[idx]) / Math.max(1e-6, positions[idx + 1] - positions[idx]);
  const c0 = stops[idx];
  const c1 = stops[idx + 1];
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * localT),
    Math.round(c0[1] + (c1[1] - c0[1]) * localT),
    Math.round(c0[2] + (c1[2] - c0[2]) * localT),
  ];
}

function niceStep(range: number, targetTicks: number): number {
  if (range <= 0 || !Number.isFinite(range)) return 10;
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

export const WaterfallPlot: React.FC<WaterfallPlotProps> = ({
  spectrogram,
  maxFreqDisplayHz,
}) => {
  const [width, setWidth] = useState(720);
  const [hoverInfo, setHoverInfo] = useState<{
    tMs: number;
    fHz: number;
    db: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const height = 240;
  const padL = 56;
  const padR = 72; // space for dB colorbar
  const padT = 14;
  const padB = 32;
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

  const { timeCentersS, frequenciesHz, magnitudesDb, numFrames, numBins, minDb } =
    spectrogram;

  const tMin = timeCentersS[0] ?? 0;
  const tMax = Math.max(tMin + 1e-4, timeCentersS[numFrames - 1] ?? 0.1);
  const fNyquist = frequenciesHz[numBins - 1] ?? 1000;
  const fMax = Math.max(50, Math.min(fNyquist, maxFreqDisplayHz));

  const maxBin = useMemo(() => {
    let b = numBins - 1;
    for (let i = 0; i < numBins; i++) {
      if (frequenciesHz[i] >= fMax) {
        b = i;
        break;
      }
    }
    return Math.max(1, b);
  }, [frequenciesHz, numBins, fMax]);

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

    // Offscreen image buffer for crisp heatmap pixels
    const offW = Math.max(1, Math.min(numFrames, 360));
    const offH = Math.max(1, Math.min(maxBin + 1, 200));
    const imgCanvas = document.createElement('canvas');
    imgCanvas.width = offW;
    imgCanvas.height = offH;
    const imgCtx = imgCanvas.getContext('2d');
    if (imgCtx) {
      const imgData = imgCtx.createImageData(offW, offH);
      const data = imgData.data;
      const dbSpan = Math.abs(minDb);

      for (let py = 0; py < offH; py++) {
        // top row (py=0) -> fMax, bottom row (py=offH-1) -> 0 Hz
        const freqRatio = 1 - py / Math.max(1, offH - 1);
        const bin = Math.min(numBins - 1, Math.round(freqRatio * maxBin));
        for (let px = 0; px < offW; px++) {
          const frame = Math.min(
            numFrames - 1,
            Math.floor((px / Math.max(1, offW - 1)) * (numFrames - 1)),
          );
          const db = magnitudesDb[frame * numBins + bin];
          const norm = (db - minDb) / Math.max(1, dbSpan);
          const [r, g, b] = dbToRgb(norm);
          const idx = (py * offW + px) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
      imgCtx.putImageData(imgData, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(imgCanvas, padL, padT, plotW, plotH);
    }

    // Subtle overlay gridlines and axes ticks
    const tStartMs = tMin * 1000;
    const tEndMs = tMax * 1000;
    const tStepMs = niceStep(tEndMs - tStartMs, 7);
    const firstTMs = Math.ceil(tStartMs / tStepMs) * tStepMs;

    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 1;

    for (let tMs = firstTMs; tMs <= tEndMs + tStepMs * 1e-6; tMs += tStepMs) {
      const px = Math.round(padL + ((tMs - tStartMs) / Math.max(1e-6, tEndMs - tStartMs)) * plotW) + 0.5;
      if (px < padL || px > padL + plotW) continue;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, padT + plotH);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(tMs >= 100 ? tMs.toFixed(0) : tMs.toFixed(1), px, padT + plotH + 5);
    }

    const fStep = niceStep(fMax, 5);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let f = 0; f <= fMax + fStep * 1e-6; f += fStep) {
      const py = Math.round(padT + (1 - f / Math.max(1, fMax)) * plotH) + 0.5;
      if (py < padT || py > padT + plotH) continue;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(`${Math.round(f)}`, padL - 7, py);
    }

    // Outer frame
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(padL + 0.5, padT + 0.5, plotW - 1, plotH - 1);

    // Colorbar legend on right
    const barX = padL + plotW + 14;
    const barW = 12;
    for (let y = 0; y < plotH; y++) {
      const norm = 1 - y / Math.max(1, plotH - 1);
      const [r, g, b] = dbToRgb(norm);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(barX, padT + y, barW, 1.5);
    }
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(barX + 0.5, padT + 0.5, barW - 1, plotH - 1);

    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('0 dB', barX + barW + 5, padT);
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(minDb / 2)}`, barX + barW + 5, padT + plotH / 2);
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${minDb} dB`, barX + barW + 5, padT + plotH);

    // Axis titles
    ctx.fillStyle = '#475569';
    ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
    ctx.save();
    ctx.translate(13, padT + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Frequency (Hz)', 0, 0);
    ctx.restore();

    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Time (ms)', padL + plotW, height - 2);
  }, [width, height, plotW, plotH, spectrogram, maxBin, fMax, tMin, tMax, minDb, numFrames, numBins, magnitudesDb]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Spectrum Waterfall · STFT Time-Frequency Spectrogram
          </h3>
          <span className="text-xs font-mono text-slate-500">
            {numFrames} time frames · 0 to {Math.round(fMax)} Hz
          </span>
        </div>
        <span className="text-xs text-slate-500">
          Color intensity represents relative spectral magnitude (dB)
        </span>
      </div>

      <div ref={containerRef} className="relative w-full select-none">
        <canvas
          ref={canvasRef}
          style={{ width: `${width}px`, height: `${height}px` }}
          className="block cursor-crosshair"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            if (x < padL || x > padL + plotW || y < padT || y > padT + plotH) {
              setHoverInfo(null);
              return;
            }
            const tFrac = (x - padL) / plotW;
            const fFrac = 1 - (y - padT) / plotH;
            const frame = Math.min(numFrames - 1, Math.max(0, Math.round(tFrac * (numFrames - 1))));
            const bin = Math.min(numBins - 1, Math.max(0, Math.round(fFrac * maxBin)));
            setHoverInfo({
              tMs: (timeCentersS[frame] ?? 0) * 1000,
              fHz: frequenciesHz[bin] ?? 0,
              db: magnitudesDb[frame * numBins + bin] ?? minDb,
            });
          }}
          onMouseLeave={() => setHoverInfo(null)}
        />

        {hoverInfo && (
          <div className="pointer-events-none absolute top-2 right-20 bg-white/95 border border-slate-200 rounded px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-800 shadow-xs">
            t = {hoverInfo.tMs.toFixed(1)} ms · f = {hoverInfo.fHz.toFixed(1)} Hz · {hoverInfo.db.toFixed(1)} dB
          </div>
        )}
      </div>
    </div>
  );
};
