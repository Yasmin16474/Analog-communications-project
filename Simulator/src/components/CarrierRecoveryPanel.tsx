import React, { useMemo, useState } from 'react';
import { SimulationOutput, SimulationParams } from '../dsp/types';
import { PlotTrace, WaveformPlot } from './WaveformPlot';

interface CarrierRecoveryPanelProps {
  params: SimulationParams;
  sim: SimulationOutput;
  hoverTimeS: number | null;
  onHoverTimeChange: (t: number | null) => void;
  onZoomWheel: (factor: number, anchorRatio: number) => void;
  onPanDelta: (deltaTimeS: number) => void;
  onResetZoom: () => void;
  onChangeParams: (next: SimulationParams) => void;
}

export const CarrierRecoveryPanel: React.FC<CarrierRecoveryPanelProps> = ({
  params,
  sim,
  hoverTimeS,
  onHoverTimeChange,
  onZoomWheel,
  onPanDelta,
  onResetZoom,
  onChangeParams,
}) => {
  const m = sim.measurements;
  const mode = params.carrierRecoveryMode;

  const [showRxVsLo, setShowRxVsLo] = useState(true);
  const [showPhaseDiff, setShowPhaseDiff] = useState(true);
  const [showMixAndErr, setShowMixAndErr] = useState(false);
  const [showLoopDetails, setShowLoopDetails] = useState(true);

  const lockBadgeClass =
    m.recoveryLockStatus === 'locked' || m.recoveryLockStatus === 'manual-synced'
      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
      : m.recoveryLockStatus === 'acquiring' || m.recoveryLockStatus === 'manual-phase-err'
        ? 'text-amber-800 bg-amber-50 border-amber-200'
        : 'text-rose-800 bg-rose-50 border-rose-200';

  const lockSymbol =
    m.recoveryLockStatus === 'locked' || m.recoveryLockStatus === 'manual-synced'
      ? '●'
      : m.recoveryLockStatus === 'acquiring' || m.recoveryLockStatus === 'manual-phase-err'
        ? '◆'
        : '▲';

  const methodTitle =
    mode === 'manual'
      ? 'Manual Independent Local Oscillator'
      : mode === 'pilot'
        ? 'Pilot-Tone Carrier Recovery (Narrowband BPF + PLL)'
        : mode === 'squaring'
          ? 'Squaring Loop (r²(t) → 2fc BPF → ÷2 PLL)'
          : 'Costas Loop (I/Q Product Arms → I·Q Detector → PI Loop → NCO)';

  const rxVsLoTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'rx-in',
        label:
          params.receiverArchitecture === 'superheterodyne'
            ? 'IF Input s_IF(t)'
            : 'Incoming s_ch(t)',
        data: sim.receiverInputSignal,
        color: '#4f46e5',
        lineWidth: 1.35,
      },
      {
        id: 'rx-lo',
        label: 'Receiver LO cos(θ_LO)',
        data: sim.receiverLoSignal,
        color: '#0d9488',
        lineWidth: 1.5,
      },
    ],
    [sim.receiverInputSignal, sim.receiverLoSignal, params.receiverArchitecture],
  );

  const phaseDiffTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'phase-diff',
        label: 'Phase Diff Δθ(t) = θ_LO − θ_in',
        data: sim.instantaneousPhaseDiffDeg,
        color: '#d97706',
        lineWidth: 1.8,
      },
    ],
    [sim.instantaneousPhaseDiffDeg],
  );

  const mixAndErrTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'mix-pre',
        label: 'Product Mixer v_mix(t)',
        data: sim.demodulatorIntermediate,
        color: '#64748b',
        lineWidth: 1.15,
        alpha: 0.65,
      },
      {
        id: 'rec-err',
        label: 'Recovery Error e(t) = v_rec − m(t)',
        data: sim.recoveryErrorSignal,
        color: '#dc2626',
        lineWidth: 1.7,
      },
    ],
    [sim.demodulatorIntermediate, sim.recoveryErrorSignal],
  );

  const squaringTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'sq-r2',
        label: 'Squared Signal r²(t)',
        data: sim.squaringSquaredSignal,
        color: '#7c3aed',
        lineWidth: 1.25,
        alpha: 0.75,
      },
      {
        id: 'sq-2fc',
        label: 'Extracted 2fc Reference',
        data: sim.squaringDoubledRef,
        color: '#059669',
        lineWidth: 1.6,
      },
    ],
    [sim.squaringSquaredSignal, sim.squaringDoubledRef],
  );

  const pilotRefTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'pilot-ref',
        label: 'Extracted Pilot Reference',
        data: sim.squaringDoubledRef,
        color: '#d97706',
        lineWidth: 1.5,
      },
      {
        id: 'pilot-lo',
        label: 'Locked PLL Output',
        data: sim.receiverLoSignal,
        color: '#0d9488',
        lineWidth: 1.4,
        dashed: true,
      },
    ],
    [sim.squaringDoubledRef, sim.receiverLoSignal],
  );

  const costasIqTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'costas-i',
        label: 'In-Phase Arm I(t)',
        data: sim.costasI,
        color: '#2563eb',
        lineWidth: 1.75,
      },
      {
        id: 'costas-q',
        label: 'Quadrature Arm Q(t)',
        data: sim.costasQ,
        color: '#e11d48',
        lineWidth: 1.5,
        dashed: true,
      },
    ],
    [sim.costasI, sim.costasQ],
  );

  const costasErrorTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'costas-pd',
        label: 'Phase Detector (I·Q norm)',
        data: sim.costasPhaseError,
        color: '#7c3aed',
        lineWidth: 1.5,
      },
    ],
    [sim.costasPhaseError],
  );

  const freqCorrTraces: PlotTrace[] = useMemo(
    () => [
      {
        id: 'freq-corr',
        label: 'NCO Freq Error Δf(t) (Hz)',
        data: sim.costasFreqCorrectionHz,
        color: '#0f766e',
        lineWidth: 1.75,
      },
    ],
    [sim.costasFreqCorrectionHz],
  );

  const flip180 = () => {
    const flipped = ((params.loPhaseDeg + 180 + 180) % 360) - 180;
    onChangeParams({ ...params, loPhaseDeg: flipped });
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Coherent Synchronization & Carrier Recovery Workbench
          </h3>
          <span className="text-xs font-mono text-slate-500">{methodTitle}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-xs font-medium px-2 py-0.5 rounded border ${lockBadgeClass}`}>
            {lockSymbol} {m.recoveryLockLabel}
          </span>
          {(mode === 'squaring' || mode === 'costas') && (
            <button
              type="button"
              onClick={flip180}
              className="px-2.5 py-0.5 text-[11px] font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded cursor-pointer whitespace-nowrap"
            >
              Flip φ₀ ±180°
            </button>
          )}
        </div>
      </div>

      {/* Live Sync Telemetry & Diagnostic Plot Toggles */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/40 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-700">
          <span>
            Steady Δf:{' '}
            <strong className="text-slate-900">
              {m.steadyStateFreqErrorHz >= 0 ? '+' : ''}
              {m.steadyStateFreqErrorHz.toFixed(2)} Hz
            </strong>
          </span>
          <span>
            Steady Δφ:{' '}
            <strong className="text-slate-900">
              {m.steadyStatePhaseErrorDeg >= 0 ? '+' : ''}
              {m.steadyStatePhaseErrorDeg.toFixed(1)}°
            </strong>
          </span>
          {params.modulationMode !== 'ssb-sc' && (
            <span>
              cos(Δφ):{' '}
              <strong className="text-slate-900">
                {Math.cos((m.steadyStatePhaseErrorDeg * Math.PI) / 180).toFixed(3)}×
              </strong>
            </span>
          )}
          <span>
            RMS Error:{' '}
            <strong className="text-slate-900">{m.recoveryRmsErrorV.toFixed(3)} V</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showRxVsLo}
              onChange={(e) => setShowRxVsLo(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
            />
            <span>Rx vs LO</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showPhaseDiff}
              onChange={(e) => setShowPhaseDiff(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
            />
            <span>Phase Δθ(t)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showMixAndErr}
              onChange={(e) => setShowMixAndErr(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
            />
            <span>Mixer & Error e(t)</span>
          </label>
          {mode !== 'manual' && (
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showLoopDetails}
                onChange={(e) => setShowLoopDetails(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
              />
              <span>Loop Internals</span>
            </label>
          )}
        </div>
      </div>

      {m.phaseAmbiguity180Deg && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-900">
          <strong>180° Phase Ambiguity Active:</strong> Squaring and Costas loops lock at either 0° or ±180° modulo 180°, inverting recovered message polarity (−m(t)) unless differential coding or a training polarity check is used. Click &ldquo;Flip φ₀ ±180°&rdquo; to switch equilibria.
        </div>
      )}

      <div className="p-3 space-y-3 bg-slate-50/40">
        {showRxVsLo && (
          <WaveformPlot
            title="Incoming Carrier Signal vs. Receiver Local Oscillator"
            equation={
              mode === 'manual'
                ? 'LO(t) = cos(2πf_LO t + φ)'
                : 'Closed-Loop NCO Reference cos(θ_LO(t))'
            }
            time={sim.time}
            tStart={sim.tStart}
            tEnd={sim.tEnd}
            traces={rxVsLoTraces}
            hoverTimeS={hoverTimeS}
            onHoverTimeChange={onHoverTimeChange}
            onZoomWheel={onZoomWheel}
            onPanDelta={onPanDelta}
            onResetZoom={onResetZoom}
            height={160}
          />
        )}

        {showPhaseDiff && (
          <WaveformPlot
            title="Instantaneous LO-vs-Carrier Phase Difference Δθ(t)"
            equation="Δθ(t) = wrap180(θ_LO(t) − θ_in(t))"
            rightSummary={`Steady Δφ = ${m.steadyStatePhaseErrorDeg.toFixed(1)}°`}
            time={sim.time}
            tStart={sim.tStart}
            tEnd={sim.tEnd}
            traces={phaseDiffTraces}
            yLabel="Phase (deg)"
            hoverUnit="°"
            fixedYRange={[-195, 195]}
            hoverTimeS={hoverTimeS}
            onHoverTimeChange={onHoverTimeChange}
            onZoomWheel={onZoomWheel}
            onPanDelta={onPanDelta}
            onResetZoom={onResetZoom}
            height={150}
          />
        )}

        {showMixAndErr && (
          <WaveformPlot
            title="Product Detector Output & Recovery Error Signal e(t)"
            equation="e(t) = v_rec(t) − m(t)"
            rightSummary={`NRMSE = ${m.recoveryNrmsePercent.toFixed(1)}% · MSE = ${m.recoveryMseV2.toFixed(4)} V²`}
            time={sim.time}
            tStart={sim.tStart}
            tEnd={sim.tEnd}
            traces={mixAndErrTraces}
            hoverTimeS={hoverTimeS}
            onHoverTimeChange={onHoverTimeChange}
            onZoomWheel={onZoomWheel}
            onPanDelta={onPanDelta}
            onResetZoom={onResetZoom}
            height={160}
          />
        )}

        {showLoopDetails && mode === 'squaring' && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <WaveformPlot
              title="Squaring Loop Nonlinear Stage · r²(t) & Extracted 2fc"
              equation="r²(t) → BPF(2fc) → ÷2 PLL"
              time={sim.time}
              tStart={sim.tStart}
              tEnd={sim.tEnd}
              traces={squaringTraces}
              hoverTimeS={hoverTimeS}
              onHoverTimeChange={onHoverTimeChange}
              onZoomWheel={onZoomWheel}
              onPanDelta={onPanDelta}
              onResetZoom={onResetZoom}
              height={155}
            />
            <WaveformPlot
              title="Squaring PLL Frequency Tracking Error Δf(t)"
              equation="f_NCO(t) − f_in"
              time={sim.time}
              tStart={sim.tStart}
              tEnd={sim.tEnd}
              traces={freqCorrTraces}
              yLabel="Freq Error (Hz)"
              hoverUnit="Hz"
              hoverTimeS={hoverTimeS}
              onHoverTimeChange={onHoverTimeChange}
              onZoomWheel={onZoomWheel}
              onPanDelta={onPanDelta}
              onResetZoom={onResetZoom}
              height={155}
            />
          </div>
        )}

        {showLoopDetails && mode === 'pilot' && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <WaveformPlot
              title="Extracted Pilot Tone vs. Locked PLL Carrier"
              equation="BPF(fc){ r(t) } → PLL"
              time={sim.time}
              tStart={sim.tStart}
              tEnd={sim.tEnd}
              traces={pilotRefTraces}
              hoverTimeS={hoverTimeS}
              onHoverTimeChange={onHoverTimeChange}
              onZoomWheel={onZoomWheel}
              onPanDelta={onPanDelta}
              onResetZoom={onResetZoom}
              height={155}
            />
            <WaveformPlot
              title="Pilot PLL Frequency Tracking Error Δf(t)"
              equation="f_NCO(t) − f_in"
              time={sim.time}
              tStart={sim.tStart}
              tEnd={sim.tEnd}
              traces={freqCorrTraces}
              yLabel="Freq Error (Hz)"
              hoverUnit="Hz"
              hoverTimeS={hoverTimeS}
              onHoverTimeChange={onHoverTimeChange}
              onZoomWheel={onZoomWheel}
              onPanDelta={onPanDelta}
              onResetZoom={onResetZoom}
              height={155}
            />
          </div>
        )}

        {showLoopDetails && mode === 'costas' && (
          <div className="space-y-3">
            <WaveformPlot
              title="Costas Loop In-Phase I(t) & Quadrature Q(t) Arm Signals"
              equation="I(t) = LPF{2r cos θ} · Q(t) = LPF{−2r sin θ}"
              time={sim.time}
              tStart={sim.tStart}
              tEnd={sim.tEnd}
              traces={costasIqTraces}
              hoverTimeS={hoverTimeS}
              onHoverTimeChange={onHoverTimeChange}
              onZoomWheel={onZoomWheel}
              onPanDelta={onPanDelta}
              onResetZoom={onResetZoom}
              height={160}
            />
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              <WaveformPlot
                title="Costas Phase Detector Output (I · Q)"
                equation="e_pd(t) ∝ −½ sin(2Δθ)"
                time={sim.time}
                tStart={sim.tStart}
                tEnd={sim.tEnd}
                traces={costasErrorTraces}
                yLabel="Error (norm)"
                hoverTimeS={hoverTimeS}
                onHoverTimeChange={onHoverTimeChange}
                onZoomWheel={onZoomWheel}
                onPanDelta={onPanDelta}
                onResetZoom={onResetZoom}
                height={150}
              />
              <WaveformPlot
                title="Costas Loop NCO Frequency Correction Δf(t)"
                equation="f_NCO(t) − f_in (PI Loop Filter)"
                time={sim.time}
                tStart={sim.tStart}
                tEnd={sim.tEnd}
                traces={freqCorrTraces}
                yLabel="Freq Error (Hz)"
                hoverUnit="Hz"
                hoverTimeS={hoverTimeS}
                onHoverTimeChange={onHoverTimeChange}
                onZoomWheel={onZoomWheel}
                onPanDelta={onPanDelta}
                onResetZoom={onResetZoom}
                height={150}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
