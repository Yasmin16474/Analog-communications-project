import React from 'react';
import { PhasorSummary } from '../../dsp/signalTypes';

interface PhasorPlotProps {
  phasor: PhasorSummary;
  showHilbertPhasor?: boolean;
  rotationTimeS?: number;
}

export const PhasorPlot: React.FC<PhasorPlotProps> = ({
  phasor,
  showHilbertPhasor = true,
  rotationTimeS = 0,
}) => {
  const size = 248;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 84;

  const instAngleRad =
    (phasor.phaseDeg * Math.PI) / 180 + 2 * Math.PI * phasor.frequencyHz * rotationTimeS;
  const instAngleDeg = ((((instAngleRad * 180) / Math.PI) % 360) + 540) % 360 - 180;

  // Primary phasor tip (SVG Y goes downward, so negate sin)
  const tipX = cx + radius * Math.cos(instAngleRad);
  const tipY = cy - radius * Math.sin(instAngleRad);

  // Hilbert (-90 deg) quadrature phasor tip
  const hilbRad = instAngleRad - Math.PI / 2;
  const hTipX = cx + radius * Math.cos(hilbRad);
  const hTipY = cy - radius * Math.sin(hilbRad);

  const realVal = phasor.amplitudeV * Math.cos(instAngleRad);
  const imagVal = phasor.amplitudeV * Math.sin(instAngleRad);

  // Arc path from 0 rad to instAngleRad
  const arcR = 26;
  const arcEndX = cx + arcR * Math.cos(instAngleRad);
  const arcEndY = cy - arcR * Math.sin(instAngleRad);
  const normRad = Math.atan2(Math.sin(instAngleRad), Math.cos(instAngleRad));
  const largeArc = Math.abs(normRad) > Math.PI ? 1 : 0;
  const sweepFlag = normRad >= 0 ? 0 : 1;

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden h-full flex flex-col">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">
          Phasor Representation
        </h3>
        <span className="text-xs font-mono text-slate-500">
          {phasor.isExactSinusoid ? 'Exact Sinusoid' : 'Fundamental Peak'}
        </span>
      </div>

      <div className="p-4 flex-1 flex flex-col sm:flex-row items-center gap-4">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="shrink-0 bg-slate-50/50 border border-slate-200/80 rounded"
          role="img"
          aria-label="Polar phasor diagram showing amplitude and phase angle"
        >
          <defs>
            <marker
              id="arrow-blue"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="3"
              orient="auto"
            >
              <path d="M0,0 L0,6 L7,3 z" fill="#2563eb" />
            </marker>
            <marker
              id="arrow-violet"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="3"
              orient="auto"
            >
              <path d="M0,0 L0,6 L7,3 z" fill="#7c3aed" />
            </marker>
          </defs>

          {/* Concentric polar rings */}
          <circle cx={cx} cy={cy} r={radius * 0.5} fill="none" stroke="#e2e8f0" strokeWidth="1" />
          <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#cbd5e1" strokeWidth="1.25" />

          {/* Real & Imaginary axes */}
          <line x1={18} y1={cy} x2={size - 18} y2={cy} stroke="#94a3b8" strokeWidth="1" />
          <line x1={cx} y1={18} x2={cx} y2={size - 18} stroke="#94a3b8" strokeWidth="1" />

          <text x={size - 14} y={cy - 6} textAnchor="end" className="fill-slate-600 text-[9.5px] font-mono">
            Re (V)
          </text>
          <text x={cx + 6} y={24} className="fill-slate-600 text-[9.5px] font-mono">
            Im (jV)
          </text>

          {/* Real & Imag projection dashed lines */}
          <line
            x1={tipX}
            y1={tipY}
            x2={tipX}
            y2={cy}
            stroke="#94a3b8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <line
            x1={tipX}
            y1={tipY}
            x2={cx}
            y2={tipY}
            stroke="#94a3b8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {/* Real axis projection highlight */}
          <line x1={cx} y1={cy} x2={tipX} y2={cy} stroke="#059669" strokeWidth="2.5" />

          {/* Phase arc */}
          {Math.abs(normRad) > 0.03 && (
            <path
              d={`M ${cx + arcR} ${cy} A ${arcR} ${arcR} 0 ${largeArc} ${sweepFlag} ${arcEndX} ${arcEndY}`}
              fill="none"
              stroke="#d97706"
              strokeWidth="1.75"
            />
          )}

          {/* Hilbert -90 deg quadrature phasor */}
          {showHilbertPhasor && (
            <line
              x1={cx}
              y1={cy}
              x2={hTipX}
              y2={hTipY}
              stroke="#7c3aed"
              strokeWidth="1.75"
              strokeDasharray="4 3"
              markerEnd="url(#arrow-violet)"
            />
          )}

          {/* Primary phasor vector */}
          <line
            x1={cx}
            y1={cy}
            x2={tipX}
            y2={tipY}
            stroke="#2563eb"
            strokeWidth="2.5"
            markerEnd="url(#arrow-blue)"
          />
          <circle cx={cx} cy={cy} r="3" fill="#0f172a" />
        </svg>

        <div className="flex-1 w-full space-y-2 text-xs">
          <div className="space-y-1">
            <div className="font-mono text-slate-900 font-semibold">
              X = {phasor.amplitudeV.toFixed(3)} ∠ {instAngleDeg.toFixed(1)}° V
            </div>
            <div className="font-mono text-[11px] text-slate-500">
              f = {phasor.frequencyHz.toFixed(1)} Hz
            </div>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded bg-slate-50/50 font-mono tabular-nums text-[11px]">
            <div className="px-2.5 py-1.5 flex justify-between">
              <span className="text-slate-600">Magnitude |X|</span>
              <span className="font-medium text-blue-700">{phasor.amplitudeV.toFixed(3)} V</span>
            </div>
            <div className="px-2.5 py-1.5 flex justify-between">
              <span className="text-slate-600">Phase ∠X</span>
              <span className="font-medium text-amber-700">{instAngleDeg.toFixed(1)}°</span>
            </div>
            <div className="px-2.5 py-1.5 flex justify-between">
              <span className="text-slate-600">Real Re&#123;X&#125;</span>
              <span className="font-medium text-emerald-700">{realVal >= 0 ? '+' : ''}{realVal.toFixed(3)} V</span>
            </div>
            <div className="px-2.5 py-1.5 flex justify-between">
              <span className="text-slate-600">Imag Im&#123;X&#125;</span>
              <span className="font-medium text-slate-800">{imagVal >= 0 ? '+' : ''}{imagVal.toFixed(3)} V</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 text-[11px] text-slate-600 pt-0.5">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-0.5 bg-blue-600 inline-block" /> x(t) Phasor
            </span>
            {showHilbertPhasor && (
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-0.5 border-t-2 border-dashed border-violet-600 inline-block" /> Hilbert (−90°)
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
