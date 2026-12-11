import React from 'react';

interface QuadraturePlotProps {
  original: Float64Array;
  hilbert: Float64Array;
  quadratureCorrelation: number;
}

/**
 * Plots x(t) vs x_hat(t) in the XY quadrature plane.
 * For pure sinusoids, forms a circle proving exact 90-degree phase orthogonality.
 */
export const QuadraturePlot: React.FC<QuadraturePlotProps> = ({
  original,
  hilbert,
  quadratureCorrelation,
}) => {
  const size = 210;
  const pad = 26;
  const plotS = size - 2 * pad;
  const cx = size / 2;
  const cy = size / 2;

  let maxVal = 0.25;
  const n = Math.min(original.length, hilbert.length, 4000);
  for (let i = 0; i < n; i++) {
    const ax = Math.abs(original[i]);
    const ay = Math.abs(hilbert[i]);
    if (ax > maxVal) maxVal = ax;
    if (ay > maxVal) maxVal = ay;
  }
  maxVal *= 1.15;

  const step = Math.max(1, Math.floor(n / 600));
  const points: string[] = [];
  for (let i = 0; i < n; i += step) {
    const px = cx + (original[i] / maxVal) * (plotS / 2);
    const py = cy - (hilbert[i] / maxVal) * (plotS / 2);
    points.push(`${px.toFixed(1)},${py.toFixed(1)}`);
  }

  return (
    <div className="bg-slate-50/70 border border-slate-200 rounded p-3 flex flex-col items-center gap-2">
      <div className="w-full flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-900">Quadrature Plane (x vs. x̂)</span>
        <span className="font-mono text-[11px] text-slate-600">
          ⟨x, x̂⟩ = {quadratureCorrelation.toFixed(3)}
        </span>
      </div>

      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="bg-white border border-slate-200 rounded"
        role="img"
        aria-label="Quadrature XY plot of original signal versus Hilbert transform"
      >
        <line x1={pad} y1={cy} x2={size - pad} y2={cy} stroke="#cbd5e1" strokeWidth="1" />
        <line x1={cx} y1={pad} x2={cx} y2={size - pad} stroke="#cbd5e1" strokeWidth="1" />
        {points.length > 1 && (
          <polyline
            fill="none"
            stroke="#7c3aed"
            strokeWidth="1.6"
            points={points.join(' ')}
          />
        )}
        <text x={size - 8} y={cy - 4} textAnchor="end" className="fill-slate-500 text-[9px] font-mono">
          x(t)
        </text>
        <text x={cx + 5} y={14} className="fill-slate-500 text-[9px] font-mono">
          x̂(t)
        </text>
      </svg>

      <p className="text-[11px] text-slate-600 text-center leading-snug">
        A circular trajectory confirms 90° quadrature phase shift between x(t) and x̂(t).
      </p>
    </div>
  );
};
