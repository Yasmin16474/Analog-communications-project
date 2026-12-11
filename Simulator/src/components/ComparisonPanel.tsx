import React from 'react';
import { ModulationMode, SimulationMeasurements, SimulationParams } from '../dsp/types';

interface ComparisonPanelProps {
  params: SimulationParams;
  measurements: SimulationMeasurements;
  onSelectMode: (mode: ModulationMode) => void;
}

function fmtPower(watts: number): string {
  if (watts === 0) return '0.00 mW';
  if (watts < 1e-3) return `${(watts * 1e6).toFixed(1)} µW`;
  if (watts < 1) return `${(watts * 1e3).toFixed(2)} mW`;
  return `${watts.toFixed(3)} W`;
}

export const ComparisonPanel: React.FC<ComparisonPanelProps> = ({
  params,
  measurements,
  onSelectMode,
}) => {
  const { dsbFc, dsbSc, ssbSc } = measurements.comparisonPower;
  const fm = params.fm;
  const hasPilot = measurements.pilotEnabled;

  const modes: Array<{
    id: ModulationMode;
    name: string;
    pros: string;
    cons: string;
  }> = [
    {
      id: 'dsb-fc',
      name: 'Conventional AM (DSB-FC)',
      pros: 'Inexpensive non-coherent diode-RC envelope detector; simple superheterodyne receiver architecture.',
      cons: 'Wastes ≥ 66.7% of power in unmodulated carrier (at μ ≤ 1); uses 2fm bandwidth; distorts if μ > 1.',
    },
    {
      id: 'dsb-sc',
      name: 'DSB-SC',
      pros: hasPilot
        ? 'High power efficiency with symmetric sidebands; supports Squaring, Costas, or Pilot carrier recovery.'
        : '100% power efficiency (no carrier wasted); linear modulation without μ ≤ 1 threshold.',
      cons: 'Still requires 2fm bandwidth; requires coherent carrier recovery (or pilot overhead) with 180° ambiguity in blind loops.',
    },
    {
      id: 'ssb-sc',
      name: 'SSB-SC (USB / LSB)',
      pros: '50% bandwidth reduction (BW = fm); highest spectral and sideband power efficiency via Phasing or Filtering.',
      cons: 'Asymmetric sideband defeats blind Costas/Squaring loops; requires stable IF LO or TX Pilot Tone plus sharp BPF/Hilbert network.',
    },
  ];

  const rows = [
    {
      param: 'Carrier transmission',
      fc: 'Full Carrier (Ac)',
      sc: hasPilot ? `Pilot (${measurements.pilotAmplitudeV.toFixed(2)} V)` : 'Suppressed (0 V)',
      ssb: hasPilot ? `Pilot (${measurements.pilotAmplitudeV.toFixed(2)} V)` : 'Suppressed (0 V)',
    },
    {
      param: 'Sidebands transmitted',
      fc: 'Two (LSB + USB)',
      sc: 'Two (LSB + USB)',
      ssb: `One (${params.ssbSideband.toUpperCase()} via ${params.ssbGenerationMethod === 'filtering' ? 'BPF' : 'Hilbert'})`,
    },
    {
      param: 'Transmission bandwidth',
      fc: `2fm (${2 * fm} Hz)`,
      sc: `2fm (${2 * fm} Hz)`,
      ssb: `fm (${fm} Hz)`,
    },
    {
      param: 'Envelope detection',
      fc: 'Possible (μ ≤ 1, 1/fc ≪ RC ≪ 1/fm)',
      sc: 'Not suitable (sign reversals)',
      ssb: 'Not suitable (distorted envelope)',
    },
    {
      param: 'Carrier Recovery / LO',
      fc: 'Not needed (or coherent)',
      sc: 'Manual / Pilot / Squaring / Costas',
      ssb: 'Stable LO / Pilot (no blind Costas)',
    },
    {
      param: `Carrier / Pilot Power (@ ${params.loadResistanceOhm} Ω)`,
      fc: fmtPower(dsbFc.carrierPowerW),
      sc: fmtPower(dsbSc.pilotPowerW),
      ssb: fmtPower(ssbSc.pilotPowerW),
    },
    {
      param: `Total power Pt (@ ${params.loadResistanceOhm} Ω)`,
      fc: fmtPower(dsbFc.totalPowerW),
      sc: fmtPower(dsbSc.totalPowerW),
      ssb: fmtPower(ssbSc.totalPowerW),
    },
    {
      param: 'Sideband efficiency (Psb / Pt)',
      fc: `${dsbFc.efficiencyPercent.toFixed(1)}%`,
      sc: `${dsbSc.efficiencyPercent.toFixed(1)}%`,
      ssb: `${ssbSc.efficiencyPercent.toFixed(1)}%`,
    },
  ];

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Modulation Comparison Laboratory
          </h2>
          <p className="text-xs text-slate-500">
            Interactive side-by-side comparison using identical message (Am = {params.am.toFixed(2)} V, fm = {params.fm} Hz) and carrier (Ac = {params.ac.toFixed(2)} V, fc = {params.fc} Hz) parameters. Click any technique to activate it.
          </p>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/40">
              <th className="py-2.5 px-4 font-semibold text-slate-700 w-1/4">Parameter</th>
              {(
                [
                  { id: 'dsb-fc', label: 'Conventional AM (DSB-FC)' },
                  { id: 'dsb-sc', label: 'DSB-SC' },
                  { id: 'ssb-sc', label: 'SSB-SC' },
                ] as const
              ).map((col) => {
                const active = params.modulationMode === col.id;
                return (
                  <th key={col.id} className="py-2 px-4 w-1/4">
                    <button
                      type="button"
                      onClick={() => onSelectMode(col.id)}
                      className={`w-full text-left px-2.5 py-1.5 rounded border font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {col.label}
                      {active ? ' (Active)' : ''}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.param} className="hover:bg-slate-50/60">
                <td className="py-2 px-4 font-medium text-slate-700">{r.param}</td>
                <td
                  className={`py-2 px-4 font-mono tabular-nums ${
                    params.modulationMode === 'dsb-fc'
                      ? 'bg-blue-50/40 text-slate-900 font-medium'
                      : 'text-slate-700'
                  }`}
                >
                  {r.fc}
                </td>
                <td
                  className={`py-2 px-4 font-mono tabular-nums ${
                    params.modulationMode === 'dsb-sc'
                      ? 'bg-blue-50/40 text-slate-900 font-medium'
                      : 'text-slate-700'
                  }`}
                >
                  {r.sc}
                </td>
                <td
                  className={`py-2 px-4 font-mono tabular-nums ${
                    params.modulationMode === 'ssb-sc'
                      ? 'bg-blue-50/40 text-slate-900 font-medium'
                      : 'text-slate-700'
                  }`}
                >
                  {r.ssb}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Trade-off Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 border-t border-slate-200">
        {modes.map((m) => (
          <div key={m.id} className="p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">{m.name}</h3>
              <button
                type="button"
                onClick={() => onSelectMode(m.id)}
                className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
              >
                Load
              </button>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              <strong className="text-emerald-700 font-medium">Advantage:</strong> {m.pros}
            </p>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              <strong className="text-amber-800 font-medium">Limitation:</strong> {m.cons}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
};
