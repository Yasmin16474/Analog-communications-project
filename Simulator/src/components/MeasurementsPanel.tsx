import React from 'react';
import { SimulationMeasurements, SimulationParams } from '../dsp/types';

interface MeasurementsPanelProps {
  params: SimulationParams;
  measurements: SimulationMeasurements;
}

function fmtFreq(hz: number): string {
  return hz >= 1000
    ? `${(hz / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} kHz`
    : `${hz.toFixed(1)} Hz`;
}

function fmtTau(s: number): string {
  return s < 1e-3 ? `${(s * 1e6).toFixed(1)} µs` : `${(s * 1e3).toFixed(3)} ms`;
}

function fmtPower(watts: number): string {
  if (watts === 0) return '0.00 mW';
  if (watts < 1e-3) return `${(watts * 1e6).toFixed(1)} µW`;
  if (watts < 1) return `${(watts * 1e3).toFixed(2)} mW`;
  return `${watts.toFixed(4)} W`;
}

export const MeasurementsPanel: React.FC<MeasurementsPanelProps> = ({
  params,
  measurements,
}) => {
  const m = measurements;
  const { ssbSc } = m.comparisonPower;

  const rowsModulation: Array<{ label: string; value: string; note?: string }> = [
    {
      label: 'Active Technique',
      value: params.modulationMode.toUpperCase(),
      note:
        params.modulationMode === 'ssb-sc'
          ? `${params.ssbSideband.toUpperCase()} (${m.ssbGenerationMethod === 'filtering' ? 'Filtering' : 'Phasing'})`
          : 'Dual Sideband',
    },
    {
      label: m.usingHandoffSignal ? 'Msg Bandwidth (W)' : 'Message Frequency (fm)',
      value: fmtFreq(m.usingHandoffSignal ? m.messageBandwidthHz : params.fm),
      note: m.usingHandoffSignal ? 'Ch. 1 Handoff' : 'Sinusoid',
    },
    {
      label: 'Carrier Frequency (fc)',
      value: fmtFreq(params.fc),
      note: `${m.carrierToMessageRatio.toFixed(1)}× W`,
    },
    { label: 'Am / Ac', value: `${(m.mu * params.ac).toFixed(2)} V / ${params.ac.toFixed(2)} V` },
    ...(params.modulationMode === 'dsb-fc'
      ? [
          {
            label: 'Modulation Index (μ)',
            value: m.mu.toFixed(3),
            note: `${m.modulationPercent.toFixed(1)}%`,
          },
          {
            label: 'Envelope Max / Min',
            value: `${m.envelopeMaxTheoryV.toFixed(2)} / ${m.envelopeMinTheoryV.toFixed(2)} V`,
          },
        ]
      : [
          {
            label: 'Modulated Peak Amp',
            value: `${m.envelopeMaxTheoryV.toFixed(3)} V`,
            note: params.modulationMode === 'dsb-sc' ? 'Am·Ac' : 'Am·Ac / 2',
          },
          ...(params.modulationMode === 'ssb-sc'
            ? [
                {
                  label: 'Sideband Rejection',
                  value: `${m.ssbSidebandSuppressionDb.toFixed(1)} dB`,
                  note: m.ssbGenerationMethod === 'filtering' ? `${params.ssbFilterOrder * 2}th BPF` : 'Hilbert',
                },
              ]
            : []),
        ]),
    {
      label: 'Transmission Bandwidth',
      value: fmtFreq(m.bandwidthHz),
      note: params.modulationMode === 'ssb-sc' ? 'BW = W' : 'BW = 2W',
    },
    {
      label: 'RF Sim Rate / Nyquist',
      value: fmtFreq(m.rfSampleRateHz),
      note: `f_N = ${fmtFreq(m.rfNyquistHz)}`,
    },
    ...(m.usingHandoffSignal
      ? [
          {
            label: 'Baseband fs / Nyquist',
            value: fmtFreq(m.basebandSampleRateHz),
            note: `f_N = ${fmtFreq(m.basebandNyquistHz)} · ${m.basebandResampledToRf ? 'Interp.' : 'Matched'}`,
          },
        ]
      : []),
  ];

  const rowsPower: Array<{ label: string; value: string; note?: string }> = [
    { label: 'Load Resistance (R_load)', value: `${params.loadResistanceOhm} Ω` },
    {
      label: m.pilotEnabled ? 'Carrier / TX Pilot Power' : 'Active Carrier Power (Pc)',
      value: m.pilotEnabled
        ? fmtPower(m.pilotPowerW)
        : fmtPower(m.activePower.carrierPowerW),
      note:
        params.modulationMode === 'dsb-fc'
          ? 'No message info'
          : m.pilotEnabled
            ? `Pilot ${m.pilotAmplitudeV.toFixed(2)}V`
            : 'Suppressed',
    },
    { label: 'Active Sideband Power (Psb)', value: fmtPower(m.activePower.totalSidebandPowerW) },
    {
      label: 'Active Total Power (Pt)',
      value: fmtPower(m.activePower.totalPowerW),
      note: `η = ${m.activePower.efficiencyPercent.toFixed(1)}%`,
    },
    {
      label: 'Channel Gain / Atten',
      value: `${params.channelAttenuation.toFixed(2)} (${m.channelAttenuationDb.toFixed(1)} dB)`,
    },
    {
      label: 'Channel SNR',
      value: m.channelSnrDb !== null ? `${m.channelSnrDb.toFixed(1)} dB` : '∞ dB (Noiseless)',
    },
    {
      label: 'SSB-SC Power / Eff.',
      value: fmtPower(ssbSc.totalPowerW),
      note: `${ssbSc.efficiencyPercent.toFixed(1)}%`,
    },
  ];

  const rowsReceiver: Array<{ label: string; value: string; note?: string }> = [
    {
      label: 'Receiver Stage',
      value:
        m.receiverArchitecture === 'superheterodyne'
          ? `Superhet (IF ${m.actualIfCenterHz.toFixed(0)} Hz)`
          : 'Direct RF',
      note:
        m.receiverArchitecture === 'superheterodyne'
          ? `Gain ${m.effectiveIfGain.toFixed(2)}×`
          : undefined,
    },
    {
      label: 'Demod / Recovery',
      value:
        params.demodulatorMode === 'coherent'
          ? `Coherent (${params.carrierRecoveryMode})`
          : 'Diode-RC',
      note:
        params.demodulatorMode === 'coherent'
          ? `Δf=${m.steadyStateFreqErrorHz >= 0 ? '+' : ''}${m.steadyStateFreqErrorHz.toFixed(1)} Hz`
          : `τ=${fmtTau(m.tauSeconds)}`,
    },
    { label: 'Original Peak (Am)', value: `${(m.mu * params.ac).toFixed(3)} V` },
    { label: 'Recovered Amplitude (Âm)', value: `${m.recoveredAmplitudeV.toFixed(3)} V` },
    {
      label: 'Phase Shift (Δφ)',
      value: `${m.recoveredFundamentalPhaseDeg >= 0 ? '+' : ''}${m.recoveredFundamentalPhaseDeg.toFixed(1)}°`,
    },
    { label: 'Mean Squared Error (MSE)', value: `${m.recoveryMseV2.toFixed(4)} V²` },
    {
      label: 'Recovery Error (NRMSE)',
      value: `${m.recoveryNrmsePercent.toFixed(1)}%`,
      note: `ρ=${m.normalizedCorrelation.toFixed(3)}`,
    },
  ];

  const renderGroup = (
    title: string,
    subtitle: string,
    rows: Array<{ label: string; value: string; note?: string }>,
  ) => (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold text-slate-900">{title}</h3>
        <span className="text-[11px] text-slate-500">{subtitle}</span>
      </div>
      <div className="divide-y divide-slate-100">
        {rows.map((r) => (
          <div
            key={r.label}
            className="px-4 py-2 flex items-center justify-between gap-3 text-xs"
          >
            <span className="text-slate-600">{r.label}</span>
            <div className="text-right shrink-0">
              <span className="font-mono font-medium tabular-nums text-slate-900">
                {r.value}
              </span>
              {r.note && (
                <span className="ml-2 font-mono text-[11px] tabular-nums text-slate-500">
                  ({r.note})
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <section aria-label="Bandwidth, Power & Engineering Measurements" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">
          Bandwidth, Power & Recovery Measurements
        </h2>
        <span className="text-xs text-slate-500">
          Consistent scaling across DSB-FC, DSB-SC, and SSB-SC across R_load = {params.loadResistanceOhm} Ω
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {renderGroup('Signal & Bandwidth', 'Modulated signal', rowsModulation)}
        {renderGroup('Power Analysis', `Across ${params.loadResistanceOhm} Ω load`, rowsPower)}
        {renderGroup('Receiver Recovery Quality', 'Actual demodulator output', rowsReceiver)}
      </div>

      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-slate-600">
        <div>
          <strong className="text-slate-900">Why SSB halves bandwidth:</strong>{' '}
          For a real baseband signal m(t) of highest frequency W (or fm), Hermitian symmetry creates redundant mirror sidebands above and below fc (BW = 2fm). Removing one sideband via quadrature Hilbert phasing or steep bandpass filtering preserves full message information in BW = fm.
        </div>
        <div>
          <strong className="text-slate-900">Power, Pilot & Superhet Note:</strong>{' '}
          Conventional AM transmits Pc = Ac²/(2R) in an unmodulated carrier (efficiency &le; 33.3% at μ = 1). Pure DSB-SC and SSB-SC are carrier-free (100% sideband efficiency), whereas enabling a TX Pilot Tone adds P_pilot = A_pilot²/(2R) at fc to aid receiver PLL locking.
        </div>
      </div>
    </section>
  );
};
