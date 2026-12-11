import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { BesselPoint } from '../../dsp/angleEngine';

export interface AngleTrace {
  id: string;
  label: string;
  data: Float64Array;
  color: string;
  lineWidth?: number;
  dashed?: boolean;
}

export interface HorizontalRefLine {
  value: number;
  label?: string;
  color: string;
  dashed?: boolean;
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

function formatTick(val: number, step: number): string {
  if (Math.abs(val) < step * 1e-4) return '0';
  const decimals =
    step >= 1 ? 1 : Math.min(4, Math.max(1, Math.ceil(-Math.log10(step)) + 1));
  return val
    .toFixed(decimals)
    .replace(/(\.\d*?[1-9])0+$/, '$1')
    .replace(/\.0+$/, '');
}

function sampleSeries(time: Float64Array, data: Float64Array, t: number): number | null {
  const n = time.length;
  if (n === 0 || t < time[0] || t > time[n - 1]) return null;
  const span = Math.max(1e-12, time[n - 1] - time[0]);
  const ratio = (t - time[0]) / span;
  const idxF = ratio * (n - 1);
  const i0 = Math.max(0, Math.min(n - 1, Math.floor(idxF)));
  const i1 = Math.min(n - 1, i0 + 1);
  const frac = idxF - i0;
  return data[i0] * (1 - frac) + data[i1] * frac;
}

interface AngleTimePlotProps {
  title: string;
  equation?: string;
  time: Float64Array;
  traces: AngleTrace[];
  yLabel: string;
  unitLabel: string;
  refLines?: HorizontalRefLine[];
  fixedYRange?: [number, number];
  cursorTimeS: number | null;
  hoverTimeS: number | null;
  onHoverTimeChange: (t: number | null) => void;
  tStart: number;
  tEnd: number;
  fullStart: number;
  fullEnd: number;
  onWindowChange: (nextStart: number, nextEnd: number) => void;
  onResetZoom: () => void;
  registerCanvas?: (id: string, canvas: HTMLCanvasElement | null) => void;
  plotId: string;
  height?: number;
}

export const AngleTimePlot: React.FC<AngleTimePlotProps> = ({
  title,
  equation,
  time,
  traces,
  yLabel,
  unitLabel,
  refLines,
  fixedYRange,
  cursorTimeS,
  hoverTimeS,
  onHoverTimeChange,
  tStart,
  tEnd,
  fullStart,
  fullEnd,
  onWindowChange,
  onResetZoom,
  registerCanvas,
  plotId,
  height = 195,
}) => {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const zoomBy = (factor: number, anchorRatio = 0.5) => {
    const fullSpan = Math.max(1e-6, fullEnd - fullStart);
    const curSpan = Math.max(1e-6, tEnd - tStart);
    const nextSpan = Math.max(fullSpan * 0.04, Math.min(fullSpan, curSpan * factor));
    const anchorT = tStart + anchorRatio * curSpan;
    let nextStart = anchorT - anchorRatio * nextSpan;
    let nextEnd = nextStart + nextSpan;
    if (nextStart < fullStart) {
      nextStart = fullStart;
      nextEnd = fullStart + nextSpan;
    }
    if (nextEnd > fullEnd) {
      nextEnd = fullEnd;
      nextStart = Math.max(fullStart, fullEnd - nextSpan);
    }
    onWindowChange(nextStart, nextEnd);
  };

  const panBy = (deltaS: number) => {
    const curSpan = tEnd - tStart;
    let nextStart = tStart + deltaS;
    if (nextStart < fullStart) nextStart = fullStart;
    if (nextStart + curSpan > fullEnd) nextStart = Math.max(fullStart, fullEnd - curSpan);
    onWindowChange(nextStart, nextStart + curSpan);
  };

  const renderCard = (isModal: boolean) => (
    <TimePlotCanvasCard
      title={title}
      equation={equation}
      time={time}
      traces={traces}
      yLabel={yLabel}
      unitLabel={unitLabel}
      refLines={refLines}
      fixedYRange={fixedYRange}
      cursorTimeS={cursorTimeS}
      hoverTimeS={hoverTimeS}
      onHoverTimeChange={onHoverTimeChange}
      tStart={tStart}
      tEnd={tEnd}
      onZoom={(f, a) => zoomBy(f, a)}
      onPan={panBy}
      onResetZoom={onResetZoom}
      expanded={isModal}
      onToggleExpand={() => setExpanded((v) => !v)}
      registerCanvas={isModal ? undefined : registerCanvas}
      plotId={plotId}
      height={isModal ? 400 : height}
    />
  );

  return (
    <>
      {renderCard(false)}
      {expanded && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 sm:p-8"
          onClick={() => setExpanded(false)}
        >
          <div className="w-full max-w-6xl" onClick={(e) => e.stopPropagation()}>
            {renderCard(true)}
          </div>
        </div>
      )}
    </>
  );
};

interface TimePlotCanvasCardProps {
  title: string;
  equation?: string;
  time: Float64Array;
  traces: AngleTrace[];
  yLabel: string;
  unitLabel: string;
  refLines?: HorizontalRefLine[];
  fixedYRange?: [number, number];
  cursorTimeS: number | null;
  hoverTimeS: number | null;
  onHoverTimeChange: (t: number | null) => void;
  tStart: number;
  tEnd: number;
  onZoom: (factor: number, anchorRatio?: number) => void;
  onPan: (deltaS: number) => void;
  onResetZoom: () => void;
  expanded: boolean;
  onToggleExpand: () => void;
  registerCanvas?: (id: string, canvas: HTMLCanvasElement | null) => void;
  plotId: string;
  height: number;
}

const TimePlotCanvasCard: React.FC<TimePlotCanvasCardProps> = ({
  title,
  equation,
  time,
  traces,
  yLabel,
  unitLabel,
  refLines,
  fixedYRange,
  cursorTimeS,
  hoverTimeS,
  onHoverTimeChange,
  tStart,
  tEnd,
  onZoom,
  onPan,
  onResetZoom,
  expanded,
  onToggleExpand,
  registerCanvas,
  plotId,
  height,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(720);
  const dragRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });

  useEffect(() => {
    if (registerCanvas) {
      registerCanvas(plotId, canvasRef.current);
      return () => registerCanvas(plotId, null);
    }
  }, [registerCanvas, plotId]);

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

  const useMs = tEnd - tStart < 0.25;
  const xLabel = useMs ? 'Time (ms)' : 'Time (s)';

  const [yMin, yMax] = useMemo(() => {
    if (fixedYRange) return fixedYRange;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const tr of traces) {
      for (let i = 0; i < tr.data.length; i++) {
        const t = time[i];
        if (t < tStart || t > tEnd) continue;
        const v = tr.data[i];
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    if (refLines) {
      for (const rl of refLines) {
        if (rl.value < minV) minV = rl.value;
        if (rl.value > maxV) maxV = rl.value;
      }
    }
    if (!Number.isFinite(minV) || !Number.isFinite(maxV)) return [-1, 1];
    if (Math.abs(maxV - minV) < 1e-4) {
      const pad = Math.max(0.5, Math.abs(maxV) * 0.2);
      return [minV - pad, maxV + pad];
    }
    const pad = (maxV - minV) * 0.14;
    return [minV - pad, maxV + pad];
  }, [fixedYRange, traces, time, tStart, tEnd, refLines]);

  const padL = 62;
  const padR = 18;
  const padT = 14;
  const padB = 34;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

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

    const tSpan = Math.max(1e-9, tEnd - tStart);
    const ySpan = Math.max(1e-9, yMax - yMin);
    const toX = (t: number) => padL + ((t - tStart) / tSpan) * plotW;
    const toY = (y: number) => padT + ((yMax - y) / ySpan) * plotH;

    // X Gridlines
    const xMult = useMs ? 1000 : 1;
    const xMinDisp = tStart * xMult;
    const xMaxDisp = tEnd * xMult;
    const xStep = niceStep(xMaxDisp - xMinDisp, 7);
    const firstX = Math.ceil(xMinDisp / xStep) * xStep;

    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.lineWidth = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (let xv = firstX; xv <= xMaxDisp + xStep * 1e-6; xv += xStep) {
      const px = Math.round(toX(xv / xMult)) + 0.5;
      if (px < padL || px > padL + plotW) continue;
      ctx.strokeStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, padT + plotH);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(formatTick(xv, xStep), px, padT + plotH + 5);
    }

    // Y Gridlines
    const yStep = niceStep(ySpan, 5);
    const firstY = Math.ceil(yMin / yStep) * yStep;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let yv = firstY; yv <= yMax + yStep * 1e-6; yv += yStep) {
      const py = Math.round(toY(yv)) + 0.5;
      if (py < padT || py > padT + plotH) continue;
      const isZero = Math.abs(yv) < yStep * 1e-4;
      ctx.strokeStyle = isZero ? '#cbd5e1' : '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
      ctx.stroke();

      ctx.fillStyle = isZero ? '#334155' : '#64748b';
      ctx.fillText(formatTick(yv, yStep), padL - 7, py);
    }

    // Clip region for reference lines & traces
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padTop(padT), plotW, plotH);
    ctx.clip();

    if (refLines) {
      for (const rl of refLines) {
        const py = Math.round(toY(rl.value)) + 0.5;
        if (py < padT || py > padT + plotH) continue;
        ctx.strokeStyle = rl.color;
        ctx.lineWidth = 1;
        ctx.setLineDash(rl.dashed === false ? [] : [4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + plotW, py);
        ctx.stroke();
        ctx.setLineDash([]);
        if (rl.label) {
          ctx.fillStyle = rl.color;
          ctx.font = '500 10px "IBM Plex Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(rl.label, padL + 6, py - 2);
        }
      }
    }

    // Find slice indices for [tStart, tEnd]
    const n = time.length;
    const fullStartT = n > 0 ? time[0] : tStart;
    const fullSpanT = n > 1 ? Math.max(1e-12, time[n - 1] - fullStartT) : 1;
    const iStart = Math.max(0, Math.floor(((tStart - fullStartT) / fullSpanT) * (n - 1)) - 1);
    const iEnd = Math.min(n - 1, Math.ceil(((tEnd - fullStartT) / fullSpanT) * (n - 1)) + 1);
    const visibleCount = Math.max(0, iEnd - iStart + 1);

    for (const tr of traces) {
      if (visibleCount <= 1) continue;
      ctx.strokeStyle = tr.color;
      ctx.lineWidth = tr.lineWidth ?? 1.75;
      ctx.setLineDash(tr.dashed ? [6, 4] : []);
      ctx.lineJoin = 'round';
      ctx.beginPath();

      if (visibleCount > plotW * 2.5) {
        const cols = Math.floor(plotW);
        for (let col = 0; col < cols; col++) {
          const s0 = iStart + Math.floor((col / cols) * visibleCount);
          const s1 = Math.min(
            iEnd + 1,
            Math.max(s0 + 1, iStart + Math.floor(((col + 1) / cols) * visibleCount)),
          );
          let colMin = Infinity;
          let colMax = -Infinity;
          for (let i = s0; i < s1; i++) {
            const v = tr.data[i];
            if (v < colMin) colMin = v;
            if (v > colMax) colMax = v;
          }
          const px = padL + col + 0.5;
          const pyTop = toY(colMax);
          const pyBot = toY(colMin);
          if (col === 0) ctx.moveTo(px, pyTop);
          else ctx.lineTo(px, pyTop);
          if (Math.abs(pyBot - pyTop) > 0.75) ctx.lineTo(px, pyBot);
        }
      } else {
        for (let i = iStart; i <= iEnd; i++) {
          const px = toX(time[i]);
          const py = toY(tr.data[i]);
          if (i === iStart) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();

    // Border frame
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, plotW - 1, plotH - 1);

    // Axis titles
    ctx.fillStyle = '#475569';
    ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
    ctx.save();
    ctx.translate(14, padT + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();

    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(xLabel, padL + plotW, height - 3);

    // Moving playback cursor
    if (cursorTimeS !== null && cursorTimeS >= tStart && cursorTimeS <= tEnd) {
      const cx = Math.round(toX(cursorTimeS)) + 0.5;
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + plotH);
      ctx.stroke();

      for (const tr of traces) {
        const val = sampleSeries(time, tr.data, cursorTimeS);
        if (val === null) continue;
        const cy = toY(val);
        if (cy >= padT && cy <= padT + plotH) {
          ctx.fillStyle = tr.color;
          ctx.beginPath();
          ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
    }

    // Hover crosshair
    if (hoverTimeS !== null && hoverTimeS >= tStart && hoverTimeS <= tEnd) {
      const cx = Math.round(toX(hoverTimeS)) + 0.5;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [
    width,
    height,
    plotW,
    plotH,
    time,
    traces,
    tStart,
    tEnd,
    yMin,
    yMax,
    refLines,
    cursorTimeS,
    hoverTimeS,
    yLabel,
    xLabel,
    useMs,
  ]);

  const inspectTime = hoverTimeS ?? cursorTimeS;
  const inspectValues = useMemo(() => {
    if (inspectTime === null || inspectTime < tStart || inspectTime > tEnd) return null;
    return traces.map((tr) => ({
      id: tr.id,
      color: tr.color,
      value: sampleSeries(time, tr.data, inspectTime),
    }));
  }, [inspectTime, tStart, tEnd, traces, time]);

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {equation && (
            <span className="text-xs font-mono text-slate-500">{equation}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {traces.map((tr) => (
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

          <div className="inline-flex items-center border border-slate-200 rounded bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => onZoom(0.65, 0.5)}
              title="Zoom in"
              aria-label={`Zoom in ${title}`}
              className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-slate-50 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onZoom(1.5, 0.5)}
              title="Zoom out"
              aria-label={`Zoom out ${title}`}
              className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-slate-50 border-l border-slate-200 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onResetZoom}
              title="Reset zoom"
              aria-label={`Reset zoom ${title}`}
              className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-slate-50 border-l border-slate-200 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleExpand}
              title={expanded ? 'Close expanded view' : 'Expand plot'}
              aria-label={expanded ? `Collapse ${title}` : `Expand ${title}`}
              className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-slate-50 border-l border-slate-200 cursor-pointer"
            >
              {expanded ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      <div ref={containerRef} className="relative w-full select-none">
        <canvas
          ref={canvasRef}
          style={{ width: `${width}px`, height: `${height}px` }}
          className="block cursor-crosshair"
          onMouseDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            dragRef.current = { active: true, lastX: e.clientX - rect.left };
          }}
          onMouseUp={() => {
            dragRef.current.active = false;
          }}
          onMouseLeave={() => {
            dragRef.current.active = false;
            onHoverTimeChange(null);
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            if (dragRef.current.active) {
              const dx = x - dragRef.current.lastX;
              dragRef.current.lastX = x;
              const dtPerPx = (tEnd - tStart) / Math.max(1, plotW);
              onPan(-dx * dtPerPx);
              return;
            }
            if (x < padL || x > padL + plotW) {
              onHoverTimeChange(null);
              return;
            }
            onHoverTimeChange(tStart + ((x - padL) / plotW) * (tEnd - tStart));
          }}
          onDoubleClick={onResetZoom}
          onWheel={(e) => {
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const anchor = Math.max(0, Math.min(1, (x - padL) / Math.max(1, plotW)));
            onZoom(e.deltaY > 0 ? 1.25 : 0.8, anchor);
          }}
        />

        {inspectValues && inspectTime !== null && (
          <div className="pointer-events-none absolute top-2 right-4 bg-white/95 border border-slate-200 rounded px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-800 shadow-xs flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="text-slate-500">
              {useMs ? `t = ${(inspectTime * 1000).toFixed(2)} ms` : `t = ${inspectTime.toFixed(3)} s`}
            </span>
            {inspectValues.map((iv) => (
              <span key={iv.id} className="inline-flex items-center gap-1">
                <span
                  className="inline-block w-2 h-2 rounded-full"
                  style={{ backgroundColor: iv.color }}
                />
                <span>
                  {iv.value !== null
                    ? `${unitLabel === 'Hz' ? iv.value.toFixed(2) : iv.value.toFixed(3)} ${unitLabel}`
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

function padTop(v: number): number {
  return v;
}

interface AngleSpectrumPlotProps {
  title: string;
  equation?: string;
  frequenciesHz: Float64Array;
  magnitudesV: Float64Array;
  dfHz: number;
  fc: number;
  fm: number;
  carsonBwHz: number;
  carsonLowHz: number;
  carsonHighHz: number;
  defaultMinHz: number;
  defaultMaxHz: number;
  besselDots: BesselPoint[];
  showBesselDots: boolean;
  onToggleBesselDots: () => void;
  isSingleTone: boolean;
  registerCanvas?: (id: string, canvas: HTMLCanvasElement | null) => void;
}

export const AngleSpectrumPlot: React.FC<AngleSpectrumPlotProps> = ({
  title,
  equation,
  frequenciesHz,
  magnitudesV,
  dfHz,
  fc,
  fm,
  carsonBwHz,
  carsonLowHz,
  carsonHighHz,
  defaultMinHz,
  defaultMaxHz,
  besselDots,
  showBesselDots,
  onToggleBesselDots,
  isSingleTone,
  registerCanvas,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null);

  useEffect(() => {
    setZoomRange(null);
  }, [defaultMinHz, defaultMaxHz]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const fMin = zoomRange ? zoomRange[0] : defaultMinHz;
  const fMax = zoomRange ? zoomRange[1] : defaultMaxHz;
  const maxAvailHz =
    frequenciesHz.length > 0 ? frequenciesHz[frequenciesHz.length - 1] : defaultMaxHz * 2;

  const zoomBy = (factor: number, anchorRatio = 0.5) => {
    const curSpan = Math.max(0.5, fMax - fMin);
    const minSpan = Math.max(2 * fm, 2);
    const maxSpan = Math.max(defaultMaxHz - defaultMinHz, maxAvailHz * 0.6);
    const nextSpan = Math.max(minSpan, Math.min(maxSpan, curSpan * factor));
    const anchorF = fMin + anchorRatio * curSpan;
    let nextMin = Math.max(0, anchorF - anchorRatio * nextSpan);
    let nextMax = nextMin + nextSpan;
    if (nextMax > maxAvailHz) {
      nextMax = maxAvailHz;
      nextMin = Math.max(0, nextMax - nextSpan);
    }
    setZoomRange([nextMin, nextMax]);
  };

  const panBy = (deltaHz: number) => {
    const span = fMax - fMin;
    let nextMin = Math.max(0, fMin + deltaHz);
    if (nextMin + span > maxAvailHz) nextMin = Math.max(0, maxAvailHz - span);
    setZoomRange([nextMin, nextMin + span]);
  };

  const renderCard = (isModal: boolean) => (
    <SpectrumCanvasCard
      title={title}
      equation={equation}
      frequenciesHz={frequenciesHz}
      magnitudesV={magnitudesV}
      dfHz={dfHz}
      fc={fc}
      fm={fm}
      carsonBwHz={carsonBwHz}
      carsonLowHz={carsonLowHz}
      carsonHighHz={carsonHighHz}
      fMin={fMin}
      fMax={fMax}
      besselDots={besselDots}
      showBesselDots={showBesselDots}
      onToggleBesselDots={onToggleBesselDots}
      isSingleTone={isSingleTone}
      onZoom={zoomBy}
      onPan={panBy}
      onResetZoom={() => setZoomRange(null)}
      expanded={isModal}
      onToggleExpand={() => setExpanded((v) => !v)}
      registerCanvas={isModal ? undefined : registerCanvas}
      height={isModal ? 430 : 285}
    />
  );

  return (
    <>
      {renderCard(false)}
      {expanded && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 sm:p-8"
          onClick={() => setExpanded(false)}
        >
          <div className="w-full max-w-6xl" onClick={(e) => e.stopPropagation()}>
            {renderCard(true)}
          </div>
        </div>
      )}
    </>
  );
};

interface SpectrumCanvasCardProps {
  title: string;
  equation?: string;
  frequenciesHz: Float64Array;
  magnitudesV: Float64Array;
  dfHz: number;
  fc: number;
  fm: number;
  carsonBwHz: number;
  carsonLowHz: number;
  carsonHighHz: number;
  fMin: number;
  fMax: number;
  besselDots: BesselPoint[];
  showBesselDots: boolean;
  onToggleBesselDots: () => void;
  isSingleTone: boolean;
  onZoom: (factor: number, anchorRatio?: number) => void;
  onPan: (deltaHz: number) => void;
  onResetZoom: () => void;
  expanded: boolean;
  onToggleExpand: () => void;
  registerCanvas?: (id: string, canvas: HTMLCanvasElement | null) => void;
  height: number;
}

const SpectrumCanvasCard: React.FC<SpectrumCanvasCardProps> = ({
  title,
  equation,
  frequenciesHz,
  magnitudesV,
  dfHz,
  fc,
  fm,
  carsonBwHz,
  carsonLowHz,
  carsonHighHz,
  fMin,
  fMax,
  besselDots,
  showBesselDots,
  onToggleBesselDots,
  isSingleTone,
  onZoom,
  onPan,
  onResetZoom,
  expanded,
  onToggleExpand,
  registerCanvas,
  height,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(720);
  const [hoverFreqHz, setHoverFreqHz] = useState<number | null>(null);
  const dragRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });

  useEffect(() => {
    if (registerCanvas) {
      registerCanvas('spectrum', canvasRef.current);
      return () => registerCanvas('spectrum', null);
    }
  }, [registerCanvas]);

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

  const padL = 62;
  const padR = 20;
  const padT = 30;
  const padB = 34;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  const yMax = useMemo(() => {
    let peak = 0.05;
    const b0 = Math.max(0, Math.floor(fMin / Math.max(1e-6, dfHz)));
    const b1 = Math.min(magnitudesV.length - 1, Math.ceil(fMax / Math.max(1e-6, dfHz)));
    for (let b = b0; b <= b1; b++) {
      if (magnitudesV[b] > peak) peak = magnitudesV[b];
    }
    if (showBesselDots && isSingleTone) {
      for (const bd of besselDots) {
        if (bd.freqHz >= fMin && bd.freqHz <= fMax && bd.ampV > peak) {
          peak = bd.ampV;
        }
      }
    }
    return peak * 1.24;
  }, [fMin, fMax, dfHz, magnitudesV, showBesselDots, isSingleTone, besselDots]);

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

    const fSpan = Math.max(1e-6, fMax - fMin);
    const toX = (f: number) => padL + ((f - fMin) / fSpan) * plotW;
    const toY = (a: number) =>
      padT + ((yMax - Math.min(yMax, Math.max(0, a))) / yMax) * plotH;
    const baseY = padT + plotH;

    // X Gridlines
    const fStep = niceStep(fSpan, 8);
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
      ctx.fillText(formatTick(f, fStep), px, baseY + 5);
    }

    // Y Gridlines
    const yStep = niceStep(yMax, 5);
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
      ctx.fillText(formatTick(y, yStep), padL - 7, py);
    }

    // Carson Bandwidth shaded region
    const bx1 = Math.max(padL, toX(carsonLowHz));
    const bx2 = Math.min(padL + plotW, toX(carsonHighHz));
    if (bx2 > bx1) {
      ctx.save();
      ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
      ctx.fillRect(bx1, padT, bx2 - bx1, plotH);

      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      if (carsonLowHz >= fMin && carsonLowHz <= fMax) {
        const lx = Math.round(toX(carsonLowHz)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(lx, padT);
        ctx.lineTo(lx, baseY);
        ctx.stroke();
      }
      if (carsonHighHz >= fMin && carsonHighHz <= fMax) {
        const rx = Math.round(toX(carsonHighHz)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(rx, padT);
        ctx.lineTo(rx, baseY);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Carson bracket at top
      if (bx2 - bx1 > 28) {
        const by = padT - 12;
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(bx1, by);
        ctx.lineTo(bx2, by);
        ctx.moveTo(bx1, by - 4);
        ctx.lineTo(bx1, by + 4);
        ctx.moveTo(bx2, by - 4);
        ctx.lineTo(bx2, by + 4);
        ctx.stroke();

        ctx.fillStyle = '#1d4ed8';
        ctx.font = '600 10px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(
          `BT = ${carsonBwHz.toFixed(carsonBwHz < 20 ? 1 : 0)} Hz`,
          (bx1 + bx2) / 2,
          by - 2,
        );
      }
      ctx.restore();
    }

    // Carrier fc reference marker
    if (fc >= fMin && fc <= fMax) {
      const fcx = Math.round(toX(fc)) + 0.5;
      ctx.save();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(fcx, padT);
      ctx.lineTo(fcx, baseY);
      ctx.stroke();
      ctx.restore();
    }

    // Clip to plot area for FFT curve & Bessel dots
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    const nBins = frequenciesHz.length;
    const res = Math.max(1e-6, dfHz);
    if (nBins > 0) {
      const b0 = Math.max(0, Math.floor(fMin / res) - 1);
      const b1 = Math.min(nBins - 1, Math.ceil(fMax / res) + 1);
      const visibleBins = b1 - b0 + 1;

      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      let started = false;

      if (visibleBins > plotW * 2) {
        const cols = Math.floor(plotW);
        for (let col = 0; col < cols; col++) {
          const fa = fMin + (col / cols) * fSpan;
          const fb = fMin + ((col + 1) / cols) * fSpan;
          const k0 = Math.max(0, Math.floor(fa / res));
          const k1 = Math.min(nBins - 1, Math.ceil(fb / res));
          let colMax = 0;
          for (let k = k0; k <= k1; k++) {
            if (magnitudesV[k] > colMax) colMax = magnitudesV[k];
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
        for (let k = b0; k <= b1; k++) {
          const px = toX(frequenciesHz[k]);
          const py = toY(magnitudesV[k]);
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
      }
      ctx.stroke();

      ctx.lineTo(toX(Math.min(fMax, frequenciesHz[b1] ?? fMax)), baseY);
      ctx.lineTo(toX(Math.max(fMin, frequenciesHz[b0] ?? fMin)), baseY);
      ctx.closePath();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
      ctx.fill();
    }

    // Bessel dots Ac * |Jn(beta)| / 2
    if (showBesselDots && isSingleTone) {
      for (const bd of besselDots) {
        if (bd.freqHz < fMin || bd.freqHz > fMax) continue;
        const px = toX(bd.freqHz);
        const py = toY(bd.ampV);
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    }

    ctx.restore();

    // Outer frame
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, plotW - 1, plotH - 1);

    // Axis titles
    ctx.fillStyle = '#475569';
    ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
    ctx.save();
    ctx.translate(14, padT + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Magnitude (V)', 0, 0);
    ctx.restore();

    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Frequency (Hz)', padL + plotW, height - 3);

    // Hover crosshair
    if (hoverFreqHz !== null && hoverFreqHz >= fMin && hoverFreqHz <= fMax) {
      const cx = Math.round(toX(hoverFreqHz)) + 0.5;
      ctx.strokeStyle = '#2563eb';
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
    frequenciesHz,
    magnitudesV,
    dfHz,
    fc,
    carsonBwHz,
    carsonLowHz,
    carsonHighHz,
    besselDots,
    showBesselDots,
    isSingleTone,
    hoverFreqHz,
  ]);

  const hoverInfo = useMemo(() => {
    if (hoverFreqHz === null) return null;
    const bin = Math.round(hoverFreqHz / Math.max(1e-6, dfHz));
    const mag =
      bin >= 0 && bin < magnitudesV.length ? magnitudesV[bin] : null;
    let nearestBessel: BesselPoint | null = null;
    if (showBesselDots && isSingleTone) {
      let bestDist = fm * 0.35;
      for (const bd of besselDots) {
        const d = Math.abs(bd.freqHz - hoverFreqHz);
        if (d < bestDist) {
          bestDist = d;
          nearestBessel = bd;
        }
      }
    }
    return { mag, nearestBessel };
  }, [hoverFreqHz, dfHz, magnitudesV, showBesselDots, isSingleTone, besselDots, fm]);

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {equation && (
            <span className="text-xs font-mono text-slate-500">{equation}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showBesselDots && isSingleTone}
              disabled={!isSingleTone}
              onChange={onToggleBesselDots}
              className="accent-blue-600 rounded cursor-pointer disabled:opacity-50"
            />
            <span className={!isSingleTone ? 'text-slate-400' : ''}>
              Bessel dots Ac|Jn(β)|/2
            </span>
          </label>

          <span className="inline-flex items-center gap-1.5 text-xs text-blue-700">
            <span className="inline-block w-3 h-2.5 bg-blue-600/15 border border-blue-600/50 rounded-xs" />
            <span>Carson BT</span>
          </span>

          <div className="inline-flex items-center border border-slate-200 rounded bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => onZoom(0.65, 0.5)}
              title="Zoom in"
              aria-label="Zoom in spectrum"
              className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-slate-50 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onZoom(1.5, 0.5)}
              title="Zoom out"
              aria-label="Zoom out spectrum"
              className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-slate-50 border-l border-slate-200 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onResetZoom}
              title="Reset zoom"
              aria-label="Reset spectrum zoom"
              className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-slate-50 border-l border-slate-200 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleExpand}
              title={expanded ? 'Close expanded view' : 'Expand spectrum'}
              aria-label={expanded ? 'Collapse spectrum' : 'Expand spectrum'}
              className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-slate-50 border-l border-slate-200 cursor-pointer"
            >
              {expanded ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      <div ref={containerRef} className="relative w-full select-none">
        <canvas
          ref={canvasRef}
          style={{ width: `${width}px`, height: `${height}px` }}
          className="block cursor-crosshair"
          onMouseDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            dragRef.current = { active: true, lastX: e.clientX - rect.left };
          }}
          onMouseUp={() => {
            dragRef.current.active = false;
          }}
          onMouseLeave={() => {
            dragRef.current.active = false;
            setHoverFreqHz(null);
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            if (dragRef.current.active) {
              const dx = x - dragRef.current.lastX;
              dragRef.current.lastX = x;
              const dfPerPx = (fMax - fMin) / Math.max(1, plotW);
              onPan(-dx * dfPerPx);
              return;
            }
            if (x < padL || x > padL + plotW) {
              setHoverFreqHz(null);
              return;
            }
            setHoverFreqHz(fMin + ((x - padL) / plotW) * (fMax - fMin));
          }}
          onDoubleClick={onResetZoom}
          onWheel={(e) => {
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const anchor = Math.max(0, Math.min(1, (x - padL) / Math.max(1, plotW)));
            onZoom(e.deltaY > 0 ? 1.25 : 0.8, anchor);
          }}
        />

        {hoverFreqHz !== null && hoverInfo && (
          <div className="pointer-events-none absolute top-2 right-4 bg-white/95 border border-slate-200 rounded px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-800 shadow-xs flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span>f = {hoverFreqHz.toFixed(2)} Hz</span>
            {hoverInfo.mag !== null && (
              <span>|S(f)| = {hoverInfo.mag.toFixed(4)} V</span>
            )}
            {hoverInfo.nearestBessel && (
              <span className="text-red-600">
                n = {hoverInfo.nearestBessel.n >= 0 ? `+${hoverInfo.nearestBessel.n}` : hoverInfo.nearestBessel.n}:{' '}
                {hoverInfo.nearestBessel.ampV.toFixed(4)} V
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
