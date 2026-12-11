import React from 'react';
import {
  ModulationMode,
  SimulationMeasurements,
  SimulationParams,
  SsbGenerationMethod,
  SsbSideband,
} from '../dsp/types';

interface ModulationSelectorProps {
  params: SimulationParams;
  measurements: SimulationMeasurements;
  onSelectMode: (mode: ModulationMode) => void;
  onSelectSideband: (sb: SsbSideband) => void;
  onChangeParams: (next: SimulationParams) => void;
}

const MODE_INFO: Record<
  ModulationMode,
  {
    title: string;
    equation: string;
    summary: string;
    transmitterFlow: string;
  }
> = {
  'dsb-fc': {
    title: 'Conventional AM (DSB-FC)',
    equation: 's(t) = Ac[1 + μ cos(2πfmt)] cos(2πfct)',
    summary:
      'Transmits full carrier Ac cos(2πfct) along with both USB and LSB. Enables simple non-coherent diode-RC envelope detection when μ ≤ 1, at the cost of carrier power overhead and 2fm bandwidth.',
    transmitterFlow: 'm(t) → [ × 1/Ac + 1 ] → [ × Ac cos(2πfct) ] → s(t)',
  },
  'dsb-sc': {
    title: 'Double Sideband Suppressed Carrier (DSB-SC)',
    equation: 's(t) = m(t) · c(t) = Am cos(2πfmt) · Ac cos(2πfct)',
    summary:
      'Product modulator suppresses the carrier component completely unless an optional pilot tone is injected. Because the envelope changes sign at zero crossings of m(t), coherent detection is required.',
    transmitterFlow: 'm(t) → [ Product Modulator × c(t) ] → s(t) (Carrier Suppressed)',
  },
  'ssb-sc': {
    title: 'Single Sideband Suppressed Carrier (SSB-SC)',
    equation: 's(t) = (Ac/2)[m(t)cos(2πfct) ∓ m̂(t)sin(2πfct)]',
    summary:
      'Generates a single sideband (USB or LSB) via either wideband Hilbert Phase-Shift cancellation or DSB-SC followed by a sharp Sideband Bandpass Filter, cutting bandwidth in half (BW = W).',
    transmitterFlow: 'm(t) → [ I: ×cos(ωct) | Q: Hilbert m̂(t) × sin(ωct) ] → Σ → sSSB(t)',
  },
};

export const ModulationSelector: React.FC<ModulationSelectorProps> = ({
  params,
  measurements,
  onSelectMode,
  onSelectSideband,
  onChangeParams,
}) => {
  const info = MODE_INFO[params.modulationMode];
  const isSsb = params.modulationMode === 'ssb-sc';
  const isSsbFilter = isSsb && params.ssbGenerationMethod === 'filtering';

  const setSsbMethod = (method: SsbGenerationMethod) => {
    onChangeParams({ ...params, ssbGenerationMethod: method });
  };

  const eqText = isSsb
    ? isSsbFilter
      ? `s_${params.ssbSideband.toUpperCase()}(t) = BPF_${params.ssbSideband.toUpperCase()}{ m(t) · Ac cos(2πfct) }`
      : params.ssbSideband === 'usb'
        ? 'sUSB(t) = (Ac/2)[m(t)cos(2πfct) − m̂(t)sin(2πfct)]'
        : 'sLSB(t) = (Ac/2)[m(t)cos(2πfct) + m̂(t)sin(2πfct)]'
    : info.equation;

  const flowText = isSsb
    ? isSsbFilter
      ? `m(t) → [ × c(t) → DSB-SC ] → [ ${params.ssbFilterOrder * 2}th-Order ${params.ssbSideband.toUpperCase()} BPF ] → sSSB(t)`
      : info.transmitterFlow
    : params.pilotEnabled && params.modulationMode !== 'dsb-fc'
      ? `${info.transmitterFlow} + Pilot(${params.pilotAmplitudeV.toFixed(2)}V)`
      : info.transmitterFlow;

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Modulation Selection & Transmitter Stage
          </h2>
          <p className="text-xs text-slate-500">
            Select an AM architecture, SSB generation method, and optional TX pilot insertion.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-slate-200 rounded-md overflow-hidden bg-white">
            {(
              [
                { id: 'dsb-fc', label: 'Conventional AM (DSB-FC)' },
                { id: 'dsb-sc', label: 'DSB-SC' },
                { id: 'ssb-sc', label: 'SSB-SC' },
              ] as const
            ).map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectMode(item.id)}
                className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  idx > 0 ? 'border-l border-slate-200' : ''
                } ${
                  params.modulationMode === item.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {isSsb && (
            <div className="inline-flex border border-indigo-200 rounded-md overflow-hidden bg-indigo-50/50">
              <button
                type="button"
                onClick={() => onSelectSideband('usb')}
                className={`px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  params.ssbSideband === 'usb'
                    ? 'bg-indigo-600 text-white'
                    : 'text-indigo-800 hover:bg-indigo-100'
                }`}
              >
                USB (fc + fm)
              </button>
              <button
                type="button"
                onClick={() => onSelectSideband('lsb')}
                className={`px-2.5 py-1.5 text-xs font-medium cursor-pointer border-l border-indigo-200 transition-colors whitespace-nowrap shrink-0 ${
                  params.ssbSideband === 'lsb'
                    ? 'bg-indigo-600 text-white'
                    : 'text-indigo-800 hover:bg-indigo-100'
                }`}
              >
                LSB (fc − fm)
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="px-4 py-3 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
        <div className="lg:col-span-7 space-y-1">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="text-xs font-semibold text-slate-900">{info.title}</span>
            <span className="text-xs font-mono text-indigo-700">{eqText}</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">{info.summary}</p>
        </div>

        <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded px-3 py-2 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">
            Transmitter Signal Flow
          </div>
          <div className="text-[11px] font-mono text-slate-800 break-words">{flowText}</div>
          <div className="text-[11px] font-mono tabular-nums text-slate-600 pt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
            <span>BW = {measurements.bandwidthHz.toFixed(0)} Hz</span>
            <span>
              Pt ={' '}
              {measurements.activePower.totalPowerW < 0.01
                ? `${(measurements.activePower.totalPowerW * 1000).toFixed(2)} mW`
                : `${measurements.activePower.totalPowerW.toFixed(4)} W`}
            </span>
            <span>η = {measurements.activePower.efficiencyPercent.toFixed(1)}%</span>
            {measurements.pilotEnabled && (
              <span className="text-amber-700 font-medium">
                Pilot ={' '}
                {measurements.pilotPowerW < 0.01
                  ? `${(measurements.pilotPowerW * 1000).toFixed(2)} mW`
                  : `${measurements.pilotPowerW.toFixed(4)} W`}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Sub-bar: SSB Generation Method & TX Pilot Tone Insertion */}
      {(isSsb || params.modulationMode === 'dsb-sc') && (
        <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/40 flex flex-wrap items-center justify-between gap-4">
          {isSsb && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-slate-800">
                SSB Generation Method:
              </span>
              <div className="inline-flex border border-slate-200 rounded overflow-hidden bg-white">
                <button
                  type="button"
                  onClick={() => setSsbMethod('phasing')}
                  className={`px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    params.ssbGenerationMethod === 'phasing'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Phase-Shift (Hilbert)
                </button>
                <button
                  type="button"
                  onClick={() => setSsbMethod('filtering')}
                  className={`px-2.5 py-1 text-xs font-medium cursor-pointer border-l border-slate-200 transition-colors whitespace-nowrap shrink-0 ${
                    params.ssbGenerationMethod === 'filtering'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Filtering (DSB-SC → BPF)
                </button>
              </div>

              {isSsbFilter && (
                <div className="inline-flex items-center gap-1.5 text-xs">
                  <span className="text-slate-600">BPF Slope:</span>
                  {[4, 6, 8].map((ord) => (
                    <button
                      key={ord}
                      type="button"
                      onClick={() =>
                        onChangeParams({ ...params, ssbFilterOrder: ord })
                      }
                      className={`px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer ${
                        params.ssbFilterOrder === ord
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {ord * 2}th
                    </button>
                  ))}
                </div>
              )}

              <span className="text-[11px] font-mono tabular-nums text-slate-600">
                Sideband Suppression: {measurements.ssbSidebandSuppressionDb.toFixed(1)} dB
              </span>
            </div>
          )}

          {/* TX Pilot Tone Insertion for DSB-SC & SSB-SC */}
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={params.pilotEnabled}
                onChange={(e) =>
                  onChangeParams({ ...params, pilotEnabled: e.target.checked })
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 cursor-pointer"
              />
              <span className="font-medium">
                TX Pilot Carrier at fc
              </span>
            </label>

            {params.pilotEnabled && (
              <div className="inline-flex items-center gap-2 text-xs">
                <span className="text-slate-600">Amp:</span>
                <input
                  type="range"
                  min={0.1}
                  max={1.2}
                  step={0.05}
                  value={params.pilotAmplitudeV}
                  onChange={(e) =>
                    onChangeParams({
                      ...params,
                      pilotAmplitudeV: parseFloat(e.target.value),
                    })
                  }
                  className="w-24 lab-slider"
                />
                <span className="font-mono tabular-nums text-slate-900">
                  {params.pilotAmplitudeV.toFixed(2)} V
                </span>
                <span className="text-[11px] text-amber-800">
                  (Pilot present — not carrier-free)
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {isSsb && (
        <div className="px-4 py-2 border-t border-slate-100 bg-white text-[11px] text-slate-600 flex flex-wrap justify-between gap-2">
          <span>
            <strong className="text-slate-800">
              {isSsbFilter ? 'Filtering Method:' : 'Phase-Shift Method:'}
            </strong>{' '}
            {isSsbFilter
              ? 'Generates DSB-SC first, then attenuates the unwanted sideband with a sharp bandpass filter. Works naturally without wideband 90° phase shifters, but low fm (near fc) demands very high filter selectivity.'
              : 'Uses wideband 90° Hilbert phase-shifter m̂(t) and quadrature carriers cos(ωct), sin(ωct) to cancel the unwanted sideband mathematically without requiring steep RF transition bands.'}
          </span>
        </div>
      )}
    </section>
  );
};
