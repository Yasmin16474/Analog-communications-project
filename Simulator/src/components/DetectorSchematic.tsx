import React from 'react';
import { SimulationMeasurements, SimulationParams } from '../dsp/types';

interface DetectorSchematicProps {
  params: SimulationParams;
  measurements: SimulationMeasurements;
  onSwitchToCoherent?: () => void;
}

function formatTimeConstant(seconds: number): string {
  if (seconds < 1e-3) return `${(seconds * 1e6).toFixed(1)} µs`;
  return `${(seconds * 1e3).toFixed(2)} ms`;
}

function formatResistance(ohms: number): string {
  return ohms >= 1000 ? `${(ohms / 1000).toFixed(1)} kΩ` : `${ohms.toFixed(0)} Ω`;
}

function formatCap(farads: number): string {
  return `${(farads * 1e6).toFixed(2)} µF`;
}

export const DetectorSchematic: React.FC<DetectorSchematicProps> = ({
  params,
  measurements,
  onSwitchToCoherent,
}) => {
  const {
    tauSeconds,
    minRecommendedTauS,
    maxRecommendedTauS,
    diagonalClippingLimitTauS,
    detectorRegime,
    detectorRegimeLabel,
    detectorDiagnosis,
    steadyStateFreqErrorHz,
    steadyStatePhaseErrorDeg,
    receiverArchitecture,
    actualIfCenterHz,
  } = measurements;

  const isCoherent = params.demodulatorMode === 'coherent';
  const isSuperhet = receiverArchitecture === 'superheterodyne';
  const inputLabel = isSuperhet ? 's_IF(t)' : 's(t)';
  const refCenterHz = isSuperhet ? actualIfCenterHz : params.fc;

  const statusTone =
    detectorRegime === 'optimal' ||
    detectorRegime === 'coherent_synced' ||
    detectorRegime === 'recovery_locked'
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : detectorRegime === 'ripple' ||
          detectorRegime === 'diagonal_clipping' ||
          detectorRegime === 'coherent_phase_error' ||
          detectorRegime === 'coherent_lpf_misconfigured' ||
          detectorRegime === 'recovery_acquiring'
        ? 'text-amber-800 bg-amber-50 border-amber-200'
        : 'text-rose-800 bg-rose-50 border-rose-200';

  const statusSymbol =
    detectorRegime === 'optimal' ||
    detectorRegime === 'coherent_synced' ||
    detectorRegime === 'recovery_locked'
      ? '●'
      : detectorRegime === 'overmodulation_distortion' ||
          detectorRegime === 'carrier_too_low' ||
          detectorRegime === 'incompatible_suppressed_carrier' ||
          detectorRegime === 'coherent_freq_error' ||
          detectorRegime === 'recovery_unlocked' ||
          detectorRegime === 'recovery_pilot_missing' ||
          detectorRegime === 'superhet_mistuned'
        ? '✖'
        : '▲';

  const minBound = minRecommendedTauS * 0.1;
  const maxBound = maxRecommendedTauS * 3;
  const logMin = Math.log10(minBound);
  const logMax = Math.log10(maxBound);
  const clampFrac = (val: number) =>
    Math.max(
      0,
      Math.min(1, (Math.log10(Math.max(val, minBound)) - logMin) / (logMax - logMin)),
    );

  const fcMarker = clampFrac(minRecommendedTauS) * 100;
  const fmMarker = clampFrac(maxRecommendedTauS) * 100;
  const clipMarker =
    diagonalClippingLimitTauS !== null ? clampFrac(diagonalClippingLimitTauS) * 100 : null;
  const tauPos = clampFrac(tauSeconds) * 100;

  const recoveryShort =
    params.carrierRecoveryMode === 'manual'
      ? `Manual LO (${params.loFrequencyHz.toFixed(0)} Hz)`
      : params.carrierRecoveryMode === 'pilot'
        ? 'Pilot BPF + PLL'
        : params.carrierRecoveryMode === 'squaring'
          ? 'Squaring r² → ÷2 PLL'
          : 'Costas I/Q Loop';

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h3 className="text-sm font-semibold text-slate-900">
            {isCoherent
              ? `Receiver Demodulator · Coherent (${isSuperhet ? 'IF' : 'RF'})`
              : `Receiver Demodulator · Diode-RC Envelope (${isSuperhet ? 'IF' : 'RF'})`}
          </h3>
          <span className="text-xs font-mono text-slate-500">
            {isCoherent
              ? `${recoveryShort} · LPF ${params.lpfCutoffHz} Hz`
              : `τ = RC = ${formatTimeConstant(tauSeconds)} · f_carrier = ${refCenterHz.toFixed(0)} Hz`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className={`text-xs font-medium px-2 py-0.5 rounded border ${statusTone}`}>
            {statusSymbol} {detectorRegimeLabel}
          </span>
          {detectorRegime === 'incompatible_suppressed_carrier' && onSwitchToCoherent && (
            <button
              type="button"
              onClick={onSwitchToCoherent}
              className="px-2.5 py-0.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              Use Coherent Detector
            </button>
          )}
        </div>
      </div>

      {isCoherent ? (
        <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-6">
            <svg
              viewBox="0 0 460 138"
              className="w-full h-auto block bg-slate-50/60 border border-slate-200/80 rounded"
              role="img"
              aria-label="Coherent synchronous demodulator block diagram with carrier recovery loop, multiplier, and 4th-order Butterworth low-pass filter"
            >
              <circle cx="24" cy="46" r="3.5" fill="#4f46e5" />
              <text x="14" y="30" className="fill-indigo-700 text-[10px] font-mono font-medium">
                {inputLabel}
              </text>
              <line x1="27.5" y1="46" x2="96" y2="46" stroke="#334155" strokeWidth="1.75" />

              <circle cx="114" cy="46" r="18" fill="#ffffff" stroke="#0f172a" strokeWidth="1.75" />
              <line x1="104" y1="36" x2="124" y2="56" stroke="#0f172a" strokeWidth="1.75" />
              <line x1="124" y1="36" x2="104" y2="56" stroke="#0f172a" strokeWidth="1.75" />

              <line x1="114" y1="96" x2="114" y2="64" stroke="#0d9488" strokeWidth="1.75" />
              <polygon points="109,70 119,70 114,64" fill="#0d9488" />
              <rect
                x="34"
                y="96"
                width="160"
                height="28"
                rx="4"
                fill="#ffffff"
                stroke="#0d9488"
                strokeWidth="1.4"
              />
              <text
                x="114"
                y="113"
                textAnchor="middle"
                className="fill-teal-800 text-[10px] font-mono font-medium"
              >
                {recoveryShort}
              </text>

              <line x1="132" y1="46" x2="216" y2="46" stroke="#334155" strokeWidth="1.75" />
              <text x="174" y="36" textAnchor="middle" className="fill-slate-600 text-[9.5px] font-mono">
                v_mix(t)
              </text>

              <rect
                x="216"
                y="24"
                width="126"
                height="44"
                rx="4"
                fill="#ffffff"
                stroke="#0f172a"
                strokeWidth="1.75"
              />
              <text x="279" y="42" textAnchor="middle" className="fill-slate-900 text-[10.5px] font-semibold">
                4th-Order LPF
              </text>
              <text x="279" y="57" textAnchor="middle" className="fill-slate-600 text-[9.5px] font-mono">
                fc = {params.lpfCutoffHz} Hz
              </text>

              <line x1="342" y1="46" x2="424" y2="46" stroke="#334155" strokeWidth="1.75" />
              <circle cx="424" cy="46" r="3.5" fill="#059669" />
              <text x="424" y="30" textAnchor="end" className="fill-emerald-700 text-[10px] font-mono font-semibold">
                v_rec(t)
              </text>
            </svg>
          </div>

          <div className="lg:col-span-6 space-y-2.5">
            <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
              <div className="p-2 bg-slate-50 border border-slate-200 rounded">
                <div className="text-[10px] text-slate-500">Steady Δf</div>
                <div className="font-semibold text-slate-900">
                  {steadyStateFreqErrorHz >= 0 ? '+' : ''}
                  {steadyStateFreqErrorHz.toFixed(1)} Hz
                </div>
              </div>
              <div className="p-2 bg-slate-50 border border-slate-200 rounded">
                <div className="text-[10px] text-slate-500">Steady Δφ</div>
                <div className="font-semibold text-slate-900">
                  {steadyStatePhaseErrorDeg >= 0 ? '+' : ''}
                  {steadyStatePhaseErrorDeg.toFixed(0)}°
                </div>
              </div>
              <div className="p-2 bg-slate-50 border border-slate-200 rounded">
                <div className="text-[10px] text-slate-500">
                  {params.modulationMode === 'ssb-sc' ? 'Phase Shift' : 'cos(Δφ) Gain'}
                </div>
                <div className="font-semibold text-slate-900">
                  {params.modulationMode === 'ssb-sc'
                    ? `${steadyStatePhaseErrorDeg.toFixed(0)}°`
                    : `${Math.cos((steadyStatePhaseErrorDeg * Math.PI) / 180).toFixed(3)}×`}
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{detectorDiagnosis}</p>
          </div>
        </div>
      ) : (
        <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-6">
            <svg
              viewBox="0 0 460 138"
              className="w-full h-auto block bg-slate-50/60 border border-slate-200/80 rounded"
              role="img"
              aria-label="Diode-RC envelope detector circuit schematic"
            >
              <circle cx="24" cy="44" r="3.5" fill="#4f46e5" />
              <text x="14" y="30" className="fill-indigo-700 text-[10px] font-mono font-medium">
                {inputLabel}
              </text>
              <line x1="27.5" y1="44" x2="72" y2="44" stroke="#334155" strokeWidth="1.75" />

              <polygon
                points="72,32 72,56 96,44"
                fill="#ffffff"
                stroke="#0f172a"
                strokeWidth="1.75"
              />
              <line x1="96" y1="32" x2="96" y2="56" stroke="#0f172a" strokeWidth="2.2" />
              <text x="84" y="24" textAnchor="middle" className="fill-slate-700 text-[10px] font-mono">
                D1 (Ideal)
              </text>

              <line x1="96" y1="44" x2="292" y2="44" stroke="#334155" strokeWidth="1.75" />
              <circle cx="152" cy="44" r="3" fill="#0f172a" />
              <circle cx="232" cy="44" r="3" fill="#0f172a" />

              <line x1="152" y1="44" x2="152" y2="70" stroke="#334155" strokeWidth="1.5" />
              <line x1="138" y1="70" x2="166" y2="70" stroke="#0f172a" strokeWidth="2.2" />
              <line x1="138" y1="78" x2="166" y2="78" stroke="#0f172a" strokeWidth="2.2" />
              <line x1="152" y1="78" x2="152" y2="108" stroke="#334155" strokeWidth="1.5" />
              <text x="172" y="78" className="fill-slate-800 text-[10px] font-mono">
                C = {formatCap(params.capacitance)}
              </text>

              <line x1="232" y1="44" x2="232" y2="58" stroke="#334155" strokeWidth="1.5" />
              <polyline
                points="232,58 225,62 239,68 225,74 239,80 225,86 239,92 232,96"
                fill="none"
                stroke="#0f172a"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <line x1="232" y1="96" x2="232" y2="108" stroke="#334155" strokeWidth="1.5" />
              <text x="245" y="80" className="fill-slate-800 text-[10px] font-mono">
                R = {formatResistance(params.resistance)}
              </text>

              <line x1="24" y1="108" x2="424" y2="108" stroke="#64748b" strokeWidth="1.5" />
              <circle cx="24" cy="108" r="3" fill="#64748b" />
              <line x1="185" y1="108" x2="185" y2="117" stroke="#64748b" strokeWidth="1.5" />
              <line x1="173" y1="117" x2="197" y2="117" stroke="#64748b" strokeWidth="1.5" />
              <line x1="177" y1="122" x2="193" y2="122" stroke="#64748b" strokeWidth="1.5" />
              <line x1="181" y1="127" x2="189" y2="127" stroke="#64748b" strokeWidth="1.5" />

              <text x="275" y="34" textAnchor="middle" className="fill-slate-600 text-[10px] font-mono">
                vC(t)
              </text>

              {params.dcRemoval ? (
                <g>
                  <line x1="292" y1="44" x2="334" y2="44" stroke="#334155" strokeWidth="1.75" />
                  <line x1="334" y1="32" x2="334" y2="56" stroke="#059669" strokeWidth="2.2" />
                  <line x1="342" y1="32" x2="342" y2="56" stroke="#059669" strokeWidth="2.2" />
                  <line x1="342" y1="44" x2="424" y2="44" stroke="#334155" strokeWidth="1.75" />
                  <text x="338" y="23" textAnchor="middle" className="fill-emerald-700 text-[9.5px] font-mono">
                    DC Block
                  </text>
                </g>
              ) : (
                <g>
                  <line x1="292" y1="44" x2="424" y2="44" stroke="#334155" strokeWidth="1.75" strokeDasharray="4 3" />
                  <text x="356" y="34" textAnchor="middle" className="fill-slate-500 text-[9.5px] font-mono">
                    Direct (DC On)
                  </text>
                </g>
              )}

              <circle cx="424" cy="44" r="3.5" fill="#059669" />
              <text x="424" y="28" textAnchor="end" className="fill-emerald-700 text-[10px] font-mono font-semibold">
                {params.dcRemoval ? 'v_rec(t)' : 'vC(t)'}
              </text>
            </svg>
          </div>

          <div className="lg:col-span-6 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800">
                Time-Constant Criterion:{' '}
                <span className="font-mono">
                  1/{isSuperhet ? 'f_IF' : 'fc'} ≪ RC ≪ 1/fm
                </span>
              </span>
              <span className="font-mono tabular-nums text-slate-600">
                τ = {formatTimeConstant(tauSeconds)}
              </span>
            </div>

            <div className="relative h-7 bg-slate-100 border border-slate-200 rounded overflow-hidden">
              <div
                className="absolute top-0 bottom-0 bg-emerald-100/80 border-x border-emerald-300"
                style={{
                  left: `${fcMarker}%`,
                  width: `${Math.max(2, (clipMarker ?? fmMarker) - fcMarker)}%`,
                }}
              />
              <div
                className="absolute top-0 bottom-0 w-px bg-slate-500"
                style={{ left: `${fcMarker}%` }}
              />
              {clipMarker !== null && (
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-amber-600"
                  style={{ left: `${clipMarker}%` }}
                />
              )}
              <div
                className="absolute top-0 bottom-0 w-px bg-slate-500"
                style={{ left: `${fmMarker}%` }}
              />
              <div
                className="absolute top-0.5 bottom-0.5 w-2 -ml-1 rounded-sm bg-slate-900 border border-white shadow-xs"
                style={{ left: `${tauPos}%` }}
              />
            </div>

            <div className="flex flex-wrap justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600">
              <span>
                1/{isSuperhet ? 'f_IF' : 'fc'} = {formatTimeConstant(minRecommendedTauS)}
              </span>
              {diagonalClippingLimitTauS !== null && (
                <span className="text-amber-700">
                  τ_clip = {formatTimeConstant(diagonalClippingLimitTauS)}
                </span>
              )}
              <span>1/fm = {formatTimeConstant(maxRecommendedTauS)}</span>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">{detectorDiagnosis}</p>
          </div>
        </div>
      )}
    </div>
  );
};
