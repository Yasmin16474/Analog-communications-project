import React, { useMemo, useState } from 'react';
import { SimulationOutput, SimulationParams } from '../dsp/types';
import { SpectrumMarker, SpectrumPlot } from './SpectrumPlot';
import { PlotTrace, WaveformPlot } from './WaveformPlot';

interface SuperhetPanelProps {
  params: SimulationParams;
  sim: SimulationOutput;
  hoverTimeS: number | null;
  onHoverTimeChange: (t: number | null) => void;
  onZoomWheel: (factor: number, anchorRatio: number) => void;
  onPanDelta: (deltaTimeS: number) => void;
  onResetZoom: () => void;
}

export const SuperhetPanel: React.FC<SuperhetPanelProps> = ({
  params,
  sim,
  hoverTimeS,
  onHoverTimeChange,
  onZoomWheel,
  onPanDelta,
  onResetZoom,
}) => {
  const m = sim.measurements;
  const activeLoRf = params.superhetLoTracksTune
    ? params.receiverTuneHz + params.ifFrequencyHz
    : params.superhetLoFreqHz;
  const sumFreqHz = activeLoRf + params.fc;
  const diffFreqHz = Math.abs(activeLoRf - params.fc);
  const imageFreqHz = activeLoRf + params.ifFrequencyHz;

  const [showRfFiltered, setShowRfFiltered] = useState(true);
  const [showLoTrace, setShowLoTrace] = useState(false);
  const [showMixerOut, setShowMixerOut] = useState(false);
  const [showIfSignal, setShowIfSignal] = useState(true);
  const [specTab, setSpecTab] = useState<'mixer' | 'if'>('mixer');

  const superhetTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'sh-rf',
        label: `RF BPF Out (${params.receiverTuneHz.toFixed(0)} Hz)`,
        data: sim.superhetRfFiltered,
        color: '#4f46e5',
        lineWidth: 1.25,
        visible: showRfFiltered,
      },
      {
        id: 'sh-lo',
        label: `Superhet LO (${activeLoRf.toFixed(0)} Hz)`,
        data: sim.superhetLoSignal,
        color: '#0d9488',
        lineWidth: 1.15,
        alpha: 0.75,
        visible: showLoTrace,
      },
      {
        id: 'sh-mix',
        label: 'Mixer Out (f_LO ± f_RF)',
        data: sim.superhetMixerOut,
        color: '#d97706',
        lineWidth: 1.15,
        alpha: 0.65,
        visible: showMixerOut,
      },
      {
        id: 'sh-if',
        label: `IF Out (${diffFreqHz.toFixed(0)} Hz, ×${m.effectiveIfGain.toFixed(2)})`,
        data: sim.superhetIfSignal,
        color: '#059669',
        lineWidth: 1.6,
        visible: showIfSignal,
      },
    ],
    [
      sim.superhetRfFiltered,
      sim.superhetLoSignal,
      sim.superhetMixerOut,
      sim.superhetIfSignal,
      params.receiverTuneHz,
      activeLoRf,
      diffFreqHz,
      m.effectiveIfGain,
      showRfFiltered,
      showLoTrace,
      showMixerOut,
      showIfSignal,
    ],
  );

  const mixerMarkers: SpectrumMarker[] = useMemo(
    () => [
      {
        freqHz: diffFreqHz,
        label: `|f_LO−fc|=${diffFreqHz.toFixed(0)}`,
        color: '#059669',
        active: true,
      },
      {
        freqHz: sumFreqHz,
        label: `f_LO+fc=${sumFreqHz.toFixed(0)}`,
        color: '#dc2626',
        active: true,
      },
    ],
    [diffFreqHz, sumFreqHz],
  );

  const ifMarkers: SpectrumMarker[] = useMemo(
    () => [
      {
        freqHz: params.ifFrequencyHz,
        label: `f_IF=${params.ifFrequencyHz.toFixed(0)}`,
        color: '#059669',
        active: true,
      },
    ],
    [params.ifFrequencyHz],
  );

  const mistuned = m.rfFilterAttenuationDb < -8 || Math.abs(diffFreqHz - params.ifFrequencyHz) > 80;

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Superheterodyne Receiver Architecture (RF → Mixer → IF → Demodulator)
          </h3>
          <span className="text-xs font-mono text-slate-500">
            f_IF = |f_LO − f_RF| = {diffFreqHz.toFixed(0)} Hz
          </span>
        </div>

        <span
          className={`text-xs font-medium px-2 py-0.5 rounded border ${
            mistuned
              ? 'text-rose-800 bg-rose-50 border-rose-200'
              : 'text-emerald-800 bg-emerald-50 border-emerald-200'
          }`}
        >
          {mistuned ? '▲ RF/IF Mistuned' : '● Tuned to Station'}
        </span>
      </div>

      {/* Block Diagram Flow + Stage Metrics */}
      <div className="p-4 border-b border-slate-200 space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[10px] font-semibold text-slate-500">1. RF Input</div>
            <div className="font-mono font-semibold text-slate-900 mt-0.5">
              fc = {params.fc} Hz
            </div>
            <div className="text-[10px] text-slate-500">
              BW = {m.bandwidthHz.toFixed(0)} Hz
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[10px] font-semibold text-slate-500">2. RF BPF</div>
            <div className="font-mono font-semibold text-slate-900 mt-0.5">
              {params.receiverTuneHz.toFixed(0)} Hz
            </div>
            <div className="text-[10px] font-mono text-slate-600">
              Loss: {m.rfFilterAttenuationDb.toFixed(1)} dB
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[10px] font-semibold text-slate-500">3. RF LO & Mixer</div>
            <div className="font-mono font-semibold text-slate-900 mt-0.5">
              f_LO = {activeLoRf.toFixed(0)} Hz
            </div>
            <div className="text-[10px] font-mono text-slate-600">
              Image: {imageFreqHz.toFixed(0)} Hz
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[10px] font-semibold text-slate-500">4. IF BPF</div>
            <div className="font-mono font-semibold text-emerald-700 mt-0.5">
              {params.ifFrequencyHz.toFixed(0)} Hz
            </div>
            <div className="text-[10px] font-mono text-slate-600">
              Actual: {diffFreqHz.toFixed(0)} Hz
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[10px] font-semibold text-slate-500">5. IF Gain / AGC</div>
            <div className="font-mono font-semibold text-slate-900 mt-0.5">
              {m.effectiveIfGain.toFixed(2)}×
            </div>
            <div className="text-[10px] text-slate-600">
              {params.ifAgcEnabled ? 'AGC Active' : 'Manual Gain'}
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
            <div className="text-[10px] font-semibold text-slate-500">6. IF Demod</div>
            <div className="font-mono font-semibold text-slate-900 mt-0.5">
              {params.demodulatorMode === 'envelope' ? 'Envelope RC' : 'Coherent IF'}
            </div>
            <div className="text-[10px] font-mono text-slate-600">
              IF Pk: {m.ifSignalPeakV.toFixed(2)} V
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3.5 text-slate-700">
            <span className="font-semibold text-slate-900">Time-Domain Stages:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showRfFiltered}
                onChange={(e) => setShowRfFiltered(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>RF Filtered</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showLoTrace}
                onChange={(e) => setShowLoTrace(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Superhet LO</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showMixerOut}
                onChange={(e) => setShowMixerOut(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Mixer Out</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showIfSignal}
                onChange={(e) => setShowIfSignal(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>IF Output</span>
            </label>
          </div>

          <div className="inline-flex border border-slate-200 rounded overflow-hidden">
            <button
              type="button"
              onClick={() => setSpecTab('mixer')}
              className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                specTab === 'mixer'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              Mixer Sum & Diff Spectrum
            </button>
            <button
              type="button"
              onClick={() => setSpecTab('if')}
              className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer border-l border-slate-200 ${
                specTab === 'if'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              IF Filter Output Spectrum
            </button>
          </div>
        </div>
      </div>

      <div className="p-3 space-y-3 bg-slate-50/40">
        <WaveformPlot
          title="Superheterodyne RF, Mixer & Intermediate Frequency (IF) Signals"
          equation={`f_LO (${activeLoRf.toFixed(0)} Hz) × RF (${params.fc} Hz) → f_IF = ${diffFreqHz.toFixed(0)} Hz`}
          rightSummary={`Sum = ${sumFreqHz.toFixed(0)} Hz (rejected by IF BPF)`}
          time={sim.time}
          tStart={sim.tStart}
          tEnd={sim.tEnd}
          traces={superhetTraces}
          hoverTimeS={hoverTimeS}
          onHoverTimeChange={onHoverTimeChange}
          onZoomWheel={onZoomWheel}
          onPanDelta={onPanDelta}
          onResetZoom={onResetZoom}
          height={185}
        />

        {specTab === 'mixer' ? (
          <SpectrumPlot
            fc={params.fc}
            fm={m.usingHandoffSignal ? m.messageBandwidthHz : params.fm}
            fftFrequenciesHz={sim.mixerFftFrequenciesHz}
            fftMagnitudesV={sim.mixerFftMagnitudesV}
            fftResolutionHz={sim.fftResolutionHz}
            measurements={m}
            customMode="mixer"
            customTitle="Superheterodyne Mixer Output Spectrum · Sum & Difference Products"
            customSubtitle={`Difference |f_LO − fc| = ${diffFreqHz.toFixed(0)} Hz · Sum f_LO + fc = ${sumFreqHz.toFixed(0)} Hz`}
            customCenterHz={diffFreqHz}
            customMarkers={mixerMarkers}
          />
        ) : (
          <SpectrumPlot
            fc={params.ifFrequencyHz}
            fm={m.usingHandoffSignal ? m.messageBandwidthHz : params.fm}
            fftFrequenciesHz={sim.ifFftFrequenciesHz}
            fftMagnitudesV={sim.ifFftMagnitudesV}
            fftResolutionHz={sim.fftResolutionHz}
            measurements={m}
            customMode="if"
            customTitle="IF Bandpass Filter Output Spectrum"
            customSubtitle={`Centered at f_IF = ${params.ifFrequencyHz.toFixed(0)} Hz (Sum component removed)`}
            customCenterHz={params.ifFrequencyHz}
            customMarkers={ifMarkers}
          />
        )}
      </div>
    </section>
  );
};
