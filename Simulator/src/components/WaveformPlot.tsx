import React, { useEffect, useMemo, useRef, useState } from 'react';

export interface PlotTrace {
  id: string;
  label: string;
  data: Float64Array;
  color: string;
  lineWidth?: number;
  dashed?: boolean;
  visible?: boolean;
  alpha?: number;
}

interface WaveformPlotProps {
  title: string;
  equation?: string;
  rightSummary?: string;
  time: Float64Array;
  tStart: number;
  tEnd: number;
  traces: PlotTrace[];
  yLabel?: string;
  xLabel?: string;
  hoverUnit?: string;
  fixedYRange?: [number, number];
  hoverTimeS: number | null;
  onHoverTimeChange: (t: number | null) => void;
  onZoomWheel?: (factor: number, anchorRatio: number) => void;
  onPanDelta?: (deltaTimeS: number) => void;
  onResetZoom?: () => void;
  height?: number;
  annotationBanner?: {
    text: string;
    tone: 'neutral' | 'warn' | 'danger' | 'ok';
  };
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

function formatAxisNum(val: number, step: number): string {
  if (Math.abs(val) < step * 1e-4) return '0';
  const decimals = step >= 1 ? 1 : Math.min(4, Math.max(1, Math.ceil(-Math.log10(step)) + 1));
  // Trim trailing zeros cleanly when integer-ish
  const fixed = val.toFixed(decimals);
  return fixed.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

function sampleAtTime(
  time: Float64Array,
  data: Float64Array,
  t: number,
  tStart: number,
  tEnd: number,
): number | null {
  const n = time.length;
  if (n === 0 || t < tStart || t > tEnd) return null;
  const ratio = (t - tStart) / Math.max(1e-12, tEnd - tStart);
  const idxF = ratio * (n - 1);
  const i0 = Math.max(0, Math.min(n - 1, Math.floor(idxF)));
  const i1 = Math.min(n - 1, i0 + 1);
  const frac = idxF - i0;
  return data[i0] * (1 - frac) + data[i1] * frac;
}

export const WaveformPlot: React.FC<WaveformPlotProps> = ({
  title,
  equation,
  rightSummary,
  time,
  tStart,
  tEnd,
  traces,
  yLabel = 'Amplitude (V)',
  xLabel = 'Time (ms)',
  hoverUnit = 'V',
  fixedYRange,
  hoverTimeS,
  onHoverTimeChange,
  onZoomWheel,
  onPanDelta,
  onResetZoom,
  height = 200,
  annotationBanner,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(720);
  const dragState = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });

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

  const visibleTraces = useMemo(
    () => traces.filter((tr) => tr.visible !== false),
    [traces],
  );

  // Compute Y bounds across visible traces
  const [yMin, yMax] = useMemo(() => {
    if (fixedYRange) return fixedYRange;
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const tr of visibleTraces) {
      const arr = tr.data;
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      return [-1, 1];
    }
    if (Math.abs(maxVal - minVal) < 1e-4) {
      const pad = Math.max(0.5, Math.abs(maxVal) * 0.25);
      return [minVal - pad, maxVal + pad];
    }
    const span = maxVal - minVal;
    const pad = span * 0.14;
    return [minVal - pad, maxVal + pad];
  }, [fixedYRange, visibleTraces]);

  const padLeft = 56;
  const padRight = 16;
  const padTop = 12;
  const padBottom = 30;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(40, height - padTop - padBottom);

  // Draw waveform onto high-DPI canvas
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

    // Plot area background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    const tSpan = Math.max(1e-9, tEnd - tStart);
    const ySpan = Math.max(1e-9, yMax - yMin);

    const toX = (t: number) => padLeft + ((t - tStart) / tSpan) * plotW;
    const toY = (y: number) => padTop + ((yMax - y) / ySpan) * plotH;

    // Gridlines: X in milliseconds
    const tStartMs = tStart * 1000;
    const tEndMs = tEnd * 1000;
    const xStepMs = niceStep(tEndMs - tStartMs, 7);
    const firstXTickMs = Math.ceil(tStartMs / xStepMs) * xStepMs;

    ctx.lineWidth = 1;
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';

    for (let tMs = firstXTickMs; tMs <= tEndMs + xStepMs * 1e-6; tMs += xStepMs) {
      const px = Math.round(toX(tMs / 1000)) + 0.5;
      if (px < padLeft || px > padLeft + plotW) continue;
      ctx.strokeStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(px, padTop);
      ctx.lineTo(px, padTop + plotH);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(formatAxisNum(tMs, xStepMs), px, padTop + plotH + 5);
    }

    // Gridlines: Y in Volts
    const yStep = niceStep(ySpan, 5);
    const firstYTick = Math.ceil(yMin / yStep) * yStep;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';

    for (let yVal = firstYTick; yVal <= yMax + yStep * 1e-6; yVal += yStep) {
      const py = Math.round(toY(yVal)) + 0.5;
      if (py < padTop || py > padTop + plotH) continue;
      const isZero = Math.abs(yVal) < yStep * 1e-4;
      ctx.strokeStyle = isZero ? '#cbd5e1' : '#f1f5f9';
      ctx.lineWidth = isZero ? 1.25 : 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, py);
      ctx.lineTo(padLeft + plotW, py);
      ctx.stroke();

      ctx.fillStyle = isZero ? '#334155' : '#64748b';
      ctx.fillText(formatAxisNum(yVal, yStep), padLeft - 7, py);
    }

    // Explicit 0V line if within bounds and wasn't hit by tick
    if (yMin < 0 && yMax > 0) {
      const zeroY = Math.round(toY(0)) + 0.5;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, zeroY);
      ctx.lineTo(padLeft + plotW, zeroY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Clip to plot box before drawing waveforms
    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    const nSamples = time.length;
    for (const tr of visibleTraces) {
      const arr = tr.data;
      if (arr.length === 0 || nSamples === 0) continue;

      ctx.strokeStyle = tr.color;
      ctx.lineWidth = tr.lineWidth ?? 1.75;
      ctx.globalAlpha = tr.alpha ?? 1;
      ctx.setLineDash(tr.dashed ? [5, 4] : []);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();

      // Use min-max pixel-column envelope when densely oversampled to prevent moire/aliasing
      if (nSamples > plotW * 2.5) {
        const numCols = Math.floor(plotW);
        for (let col = 0; col < numCols; col++) {
          const iStart = Math.floor((col / numCols) * nSamples);
          const iEnd = Math.max(iStart + 1, Math.floor(((col + 1) / numCols) * nSamples));
          let colMin = Infinity;
          let colMax = -Infinity;
          for (let i = iStart; i < iEnd && i < nSamples; i++) {
            const v = arr[i];
            if (v < colMin) colMin = v;
            if (v > colMax) colMax = v;
          }
          const px = padLeft + col + 0.5;
          const pyTop = toY(colMax);
          const pyBot = toY(colMin);
          if (col === 0) {
            ctx.moveTo(px, pyTop);
          } else {
            ctx.lineTo(px, pyTop);
          }
          if (Math.abs(pyBot - pyTop) > 0.75) {
            ctx.lineTo(px, pyBot);
          }
        }
      } else {
        for (let i = 0; i < nSamples; i++) {
          const px = toX(time[i]);
          const py = toY(arr[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    }

    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);

    // Outer frame border
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);

    // Axis titles
    ctx.fillStyle = '#475569';
    ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
    ctx.save();
    ctx.translate(13, padTop + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();

    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(xLabel, padLeft + plotW, height - 2);

    // Synchronized crosshair
    if (hoverTimeS !== null && hoverTimeS >= tStart && hoverTimeS <= tEnd) {
      const cx = Math.round(toX(hoverTimeS)) + 0.5;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, padTop);
      ctx.lineTo(cx, padTop + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const tr of visibleTraces) {
        const val = sampleAtTime(time, tr.data, hoverTimeS, tStart, tEnd);
        if (val === null) continue;
        const cy = toY(val);
        if (cy >= padTop && cy <= padTop + plotH) {
          ctx.fillStyle = tr.color;
          ctx.beginPath();
          ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
    }
  }, [width, height, plotW, plotH, time, tStart, tEnd, yMin, yMax, visibleTraces, hoverTimeS, yLabel, xLabel]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;

    if (dragState.current.active && onPanDelta) {
      const dx = x - dragState.current.lastX;
      dragState.current.lastX = x;
      const dtPerPx = (tEnd - tStart) / Math.max(1, plotW);
      onPanDelta(-dx * dtPerPx);
      return;
    }

    if (x < padLeft || x > padLeft + plotW) {
      onHoverTimeChange(null);
      return;
    }
    const ratio = (x - padLeft) / plotW;
    onHoverTimeChange(tStart + ratio * (tEnd - tStart));
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    dragState.current = { active: true, lastX: e.clientX - rect.left };
  };

  const handleMouseUp = () => {
    dragState.current.active = false;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!onZoomWheel) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const anchorRatio = Math.max(0, Math.min(1, (x - padLeft) / Math.max(1, plotW)));
    const factor = e.deltaY > 0 ? 1.22 : 0.82;
    onZoomWheel(factor, anchorRatio);
  };

  const hoverValues = useMemo(() => {
    if (hoverTimeS === null || hoverTimeS < tStart || hoverTimeS > tEnd) return null;
    return visibleTraces.map((tr) => ({
      id: tr.id,
      label: tr.label,
      color: tr.color,
      value: sampleAtTime(time, tr.data, hoverTimeS, tStart, tEnd),
    }));
  }, [hoverTimeS, tStart, tEnd, visibleTraces, time]);

  const bannerToneClass =
    annotationBanner?.tone === 'danger'
      ? 'bg-rose-50 text-rose-800 border-rose-200'
      : annotationBanner?.tone === 'warn'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : annotationBanner?.tone === 'ok'
          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
          : 'bg-slate-50 text-slate-700 border-slate-200';

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 bg-slate-50/70">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {equation && (
            <span className="text-xs font-mono text-slate-500">{equation}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {rightSummary && (
            <span className="text-xs font-mono tabular-nums text-slate-600">
              {rightSummary}
            </span>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {visibleTraces.map((tr) => (
              <span key={tr.id} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                <span
                  className="inline-block w-3.5 h-0.5 rounded-full"
                  style={{
                    backgroundColor: tr.dashed ? 'transparent' : tr.color,
                    borderTop: tr.dashed ? `2px dashed ${tr.color}` : 'none',
                  }}
                />
                <span>{tr.label}</span>
              </span>
            ))}
          </div>
        </div>
      </div>

      {annotationBanner && (
        <div className={`px-4 py-1.5 text-xs border-b ${bannerToneClass}`}>
          {annotationBanner.text}
        </div>
      )}

      <div ref={containerRef} className="relative w-full select-none">
        <canvas
          ref={canvasRef}
          style={{ width: `${width}px`, height: `${height}px` }}
          className="block cursor-crosshair"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => {
            dragState.current.active = false;
            onHoverTimeChange(null);
          }}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onDoubleClick={onResetZoom}
          onWheel={handleWheel}
        />

        {hoverValues && hoverTimeS !== null && (
          <div className="pointer-events-none absolute top-2 right-4 bg-white/95 border border-slate-200 rounded px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-800 shadow-xs flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="text-slate-500">
              t = {(hoverTimeS * 1000).toFixed(3)} ms
            </span>
            {hoverValues.map((hv) => (
              <span key={hv.id} className="inline-flex items-center gap-1">
                <span
                  className="inline-block w-2 h-2 rounded-full"
                  style={{ backgroundColor: hv.color }}
                />
                <span>
                  {hv.value !== null
                    ? `${hv.value >= 0 ? '+' : ''}${
                        hoverUnit === '°' || hoverUnit === 'Hz'
                          ? hv.value.toFixed(1)
                          : hv.value.toFixed(3)
                      }${hoverUnit === '°' ? '°' : ` ${hoverUnit}`}`
                    : '—'}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
