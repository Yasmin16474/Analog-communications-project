import React from 'react';
import { SignalData } from '../dsp/signalTypes';
import {
  CarrierRecoveryMode,
  DemodulatorMode,
  MessageSourceMode,
  ReceiverArchitecture,
  SimulationMeasurements,
  SimulationParams,
} from '../dsp/types';

interface ControlDeckProps {
  params: SimulationParams;
  measurements: SimulationMeasurements;
  handoffSignal?: SignalData | null;
  onChangeParams: (next: SimulationParams) => void;
  onReset: () => void;
  onSwitchToChapter1?: () => void;
}

function sliderToLog(pos: number, minVal: number, maxVal: number): number {
  const minLog = Math.log10(minVal);
  const maxLog = Math.log10(maxVal);
  return Math.pow(10, minLog + pos * (maxLog - minLog));
}

function logToSlider(val: number, minVal: number, maxVal: number): number {
  const minLog = Math.log10(minVal);
  const maxLog = Math.log10(maxVal);
  const clamped = Math.max(minVal, Math.min(maxVal, val));
  return (Math.log10(clamped) - minLog) / (maxLog - minLog);
}

export const ControlDeck: React.FC<ControlDeckProps> = ({
  params,
  measurements,
  handoffSignal,
  onChangeParams,
  onReset,
  onSwitchToChapter1,
}) => {
  const {
    mu,
    modulationPercent,
    regime,
    regimeLabel,
    tauSeconds,
    loFrequencyErrorHz,
    channelAttenuationDb,
    channelSnrDb,
    messageBandwidthHz,
    usingHandoffSignal,
    actualIfCenterHz,
    recoveryLockStatus,
    recoveryLockLabel,
  } = measurements;

  const isDsbFc = params.modulationMode === 'dsb-fc';
  const isSuperhet = params.receiverArchitecture === 'superheterodyne';
  const targetCenterFreq = isSuperhet ? Math.max(10, actualIfCenterHz) : params.fc;

  const effectiveAm =
    usingHandoffSignal && handoffSignal ? handoffSignal.params.amplitudeV : params.am;

  const setMessageSource = (source: MessageSourceMode) => {
    if (source === 'chapter1-handoff' && !handoffSignal) {
      onSwitchToChapter1?.();
      return;
    }
    onChangeParams({ ...params, messageSource: source });
  };

  const setAm = (newAm: number) => {
    onChangeParams({ ...params, am: Number(newAm.toFixed(3)) });
  };

  const setAc = (newAc: number) => {
    onChangeParams({ ...params, ac: Number(newAc.toFixed(3)) });
  };

  const setFc = (newFc: number) => {
    const wasTuneAligned = Math.abs(params.receiverTuneHz - params.fc) < 1;
    const nextTune = wasTuneAligned ? newFc : params.receiverTuneHz;
    const nextSuperhetLo = params.superhetLoTracksTune
      ? nextTune + params.ifFrequencyHz
      : params.superhetLoFreqHz;
    const nextDemodLo =
      !isSuperhet && (params.loLockedToCarrier || Math.abs(params.loFrequencyHz - params.fc) < 0.05)
        ? newFc
        : params.loFrequencyHz;

    onChangeParams({
      ...params,
      fc: newFc,
      receiverTuneHz: nextTune,
      superhetLoFreqHz: nextSuperhetLo,
      loFrequencyHz: nextDemodLo,
    });
  };

  const setMu = (targetMu: number) => {
    if (usingHandoffSignal) {
      const safeMu = Math.max(0.1, targetMu);
      const nextAc = Math.max(0.5, Math.min(10.0, effectiveAm / safeMu));
      onChangeParams({ ...params, ac: Number(nextAc.toFixed(3)) });
      return;
    }
    const nextAm = Number((targetMu * params.ac).toFixed(3));
    onChangeParams({ ...params, am: nextAm });
  };

  const handleAutoTuneForHandoff = () => {
    const targetFc = Math.min(
      50000,
      Math.max(3000, Math.ceil((messageBandwidthHz * 5) / 500) * 500),
    );
    const targetLpf = Math.min(
      8000,
      Math.max(800, Math.round((messageBandwidthHz * 1.35) / 25) * 25),
    );
    const nextSuperhetLo = params.superhetLoTracksTune
      ? targetFc + params.ifFrequencyHz
      : params.superhetLoFreqHz;
    onChangeParams({
      ...params,
      fc: targetFc,
      receiverTuneHz: targetFc,
      superhetLoFreqHz: nextSuperhetLo,
      loFrequencyHz: isSuperhet ? params.ifFrequencyHz : targetFc,
      lpfCutoffHz: targetLpf,
    });
  };

  const setArchitecture = (arch: ReceiverArchitecture) => {
    if (arch === params.receiverArchitecture) return;
    if (arch === 'superheterodyne') {
      const nextIf = Math.min(params.ifFrequencyHz, Math.max(400, Math.round(params.fc * 0.45)));
      onChangeParams({
        ...params,
        receiverArchitecture: 'superheterodyne',
        receiverTuneHz: params.fc,
        ifFrequencyHz: nextIf,
        superhetLoFreqHz: params.fc + nextIf,
        loFrequencyHz: nextIf,
      });
    } else {
      onChangeParams({
        ...params,
        receiverArchitecture: 'direct',
        loFrequencyHz: params.fc,
      });
    }
  };

  const setDemodulator = (mode: DemodulatorMode) => {
    onChangeParams({ ...params, demodulatorMode: mode });
  };

  const setRecoveryMode = (mode: CarrierRecoveryMode) => {
    onChangeParams({
      ...params,
      demodulatorMode: 'coherent',
      carrierRecoveryMode: mode,
      loLockedToCarrier: mode === 'manual' ? params.loLockedToCarrier : false,
    });
  };

  const regimeBadgeStyle =
    regime === 'under' || regime === 'unmodulated'
      ? 'text-blue-700 bg-blue-50 border-blue-200'
      : regime === 'critical'
        ? 'text-amber-800 bg-amber-50 border-amber-200'
        : 'text-rose-800 bg-rose-50 border-rose-200';

  const regimeIcon =
    regime === 'under' || regime === 'unmodulated'
      ? '●'
      : regime === 'critical'
        ? '◆'
        : '▲';

  const rMin = 200;
  const rMax = 150_000;
  const cMin = 0.005e-6;
  const cMax = 2.0e-6;

  const rSliderPos = logToSlider(params.resistance, rMin, rMax);
  const cSliderPos = logToSlider(params.capacitance, cMin, cMax);

  const loSpan = Math.max(120, Math.round(targetCenterFreq * 0.08));
  const loSliderMin = Math.max(50, targetCenterFreq - loSpan);
  const loSliderMax = targetCenterFreq + loSpan;
  const needsCarrierTune = usingHandoffSignal && params.fc < 4 * messageBandwidthHz;

  const currentOffsetHz = params.loFrequencyHz - targetCenterFreq;

  const lockBadgeTone =
    recoveryLockStatus === 'locked' || recoveryLockStatus === 'manual-synced'
      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
      : recoveryLockStatus === 'acquiring' || recoveryLockStatus === 'manual-phase-err'
        ? 'text-amber-800 bg-amber-50 border-amber-200'
        : 'text-rose-800 bg-rose-50 border-rose-200';

  return (
    <aside className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
      {/* Header */}
      <div className="p-4 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">
          Signal & Receiver Controls
        </h2>
        <button
          type="button"
          onClick={onReset}
          className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Reset Defaults
        </button>
      </div>

      {/* Message Input Source Selector (Chapter 1 Integration) */}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">Message Input Source</span>
          {onSwitchToChapter1 && (
            <button
              type="button"
              onClick={onSwitchToChapter1}
              className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
            >
              Open Ch. 1
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 border border-slate-200 rounded overflow-hidden">
          <button
            type="button"
            onClick={() => setMessageSource('builtin-tone')}
            className={`px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
              params.messageSource === 'builtin-tone'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Built-in Tone
          </button>
          <button
            type="button"
            onClick={() => setMessageSource('chapter1-handoff')}
            className={`px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors border-l border-slate-200 whitespace-nowrap ${
              params.messageSource === 'chapter1-handoff'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Ch. 1 Handoff
          </button>
        </div>

        {usingHandoffSignal && handoffSignal && (
          <div className="p-2.5 rounded border border-blue-200 bg-blue-50/60 space-y-1.5 text-[11px]">
            <div className="font-semibold text-slate-900 truncate">
              {handoffSignal.label}
            </div>
            <div className="font-mono text-slate-600 tabular-nums">
              Peak {handoffSignal.params.amplitudeV.toFixed(2)} V · W ={' '}
              {messageBandwidthHz.toFixed(0)} Hz · fs = {handoffSignal.sampleRateHz.toLocaleString()} Hz (f_N = {(handoffSignal.sampleRateHz / 2).toLocaleString()} Hz)
            </div>
            {measurements.basebandResampledToRf && (
              <div className="font-mono text-[10px] text-slate-500">
                RF rate conversion: {handoffSignal.sampleRateHz.toLocaleString()} Hz → {Math.round(measurements.rfSampleRateHz).toLocaleString()} Hz
              </div>
            )}
            {!measurements.basebandNyquistOk && (
              <div className="p-1.5 rounded bg-rose-50 border border-rose-200 text-rose-800 text-[10px] font-medium">
                Warning: Ch. 1 source violates Nyquist (f_s ≤ 2·f_max); aliased baseband enters modulation.
              </div>
            )}
            {needsCarrierTune && (
              <button
                type="button"
                onClick={handleAutoTuneForHandoff}
                className="w-full mt-1 px-2 py-1 text-[11px] font-medium bg-blue-600 hover:bg-blue-700 text-white rounded cursor-pointer transition-colors"
              >
                Auto-Tune fc & LPF (fc ≫ W)
              </button>
            )}
          </div>
        )}
      </div>

      {/* Modulation Index Section (DSB-FC) or Suppressed-Carrier Info */}
      {isDsbFc ? (
        <div className="p-4 space-y-2.5 bg-slate-50/50">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="slider-mu" className="text-xs font-semibold text-slate-900">
              Modulation Index (μ = Am / Ac)
            </label>
            <span className="text-sm font-mono font-semibold tabular-nums text-slate-900">
              {mu.toFixed(2)}{' '}
              <span className="text-xs font-normal text-slate-500">
                ({modulationPercent.toFixed(0)}%)
              </span>
            </span>
          </div>

          <input
            id="slider-mu"
            type="range"
            min={usingHandoffSignal ? 0.15 : 0}
            max={2.0}
            step={0.01}
            value={Math.min(2.0, mu)}
            onChange={(e) => setMu(parseFloat(e.target.value))}
            className="w-full lab-slider"
          />

          <div className="grid grid-cols-3 gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setMu(0.5)}
              className={`px-2 py-1 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                Math.abs(mu - 0.5) < 0.015
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Under (0.5)
            </button>
            <button
              type="button"
              onClick={() => setMu(1.0)}
              className={`px-2 py-1 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                Math.abs(mu - 1.0) < 0.015
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              100% (1.0)
            </button>
            <button
              type="button"
              onClick={() => setMu(1.5)}
              className={`px-2 py-1 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                Math.abs(mu - 1.5) < 0.015
                  ? 'bg-rose-700 text-white border-rose-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Over (1.5)
            </button>
          </div>

          <div className={`px-2.5 py-1.5 rounded border text-xs font-medium ${regimeBadgeStyle}`}>
            {regimeIcon} {regimeLabel}
          </div>
        </div>
      ) : (
        <div className="p-4 space-y-1 bg-slate-50/50">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">
              {params.pilotEnabled ? 'Pilot-Assisted Suppressed Carrier' : 'Suppressed-Carrier Mode'}
            </span>
            <span className="font-mono text-slate-600">
              {params.pilotEnabled
                ? `Pilot = ${params.pilotAmplitudeV.toFixed(2)} V`
                : 'Pc = 0 W'}
            </span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            In {params.modulationMode.toUpperCase()}, envelope reverses/distorts without full carrier; use Coherent Detection with carrier recovery.
          </p>
        </div>
      )}

      {/* Message Signal m(t) */}
      {!usingHandoffSignal && (
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5 rounded-xs bg-blue-600" />
              Message Signal m(t)
            </h3>
            <span className="text-[11px] font-mono text-slate-500">Am cos(2πfmt)</span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="slider-am" className="text-slate-700">
                Message Amplitude (Am)
              </label>
              <span className="font-mono font-medium tabular-nums text-slate-900">
                {params.am.toFixed(2)} V
              </span>
            </div>
            <input
              id="slider-am"
              type="range"
              min={0.1}
              max={5.0}
              step={0.05}
              value={Math.min(5.0, params.am)}
              onChange={(e) => setAm(parseFloat(e.target.value))}
              className="w-full lab-slider"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="slider-fm" className="text-slate-700">
                Message Frequency (fm)
              </label>
              <span className="font-mono font-medium tabular-nums text-slate-900">
                {params.fm.toFixed(0)} Hz
              </span>
            </div>
            <input
              id="slider-fm"
              type="range"
              min={10}
              max={500}
              step={5}
              value={params.fm}
              onChange={(e) =>
                onChangeParams({ ...params, fm: parseFloat(e.target.value) })
              }
              className="w-full lab-slider"
            />
          </div>
        </div>
      )}

      {/* Carrier Signal c(t) */}
      <div className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-xs bg-teal-600" />
            Carrier Reference c(t)
          </h3>
          <span className="text-[11px] font-mono text-slate-500">Ac cos(2πfct)</span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="slider-ac" className="text-slate-700">
              Carrier Amplitude (Ac)
            </label>
            <span className="font-mono font-medium tabular-nums text-slate-900">
              {params.ac.toFixed(2)} V
            </span>
          </div>
          <input
            id="slider-ac"
            type="range"
            min={0.5}
            max={5.0}
            step={0.05}
            value={Math.min(5.0, params.ac)}
            onChange={(e) => setAc(parseFloat(e.target.value))}
            className="w-full lab-slider"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="slider-fc" className="text-slate-700">
              Carrier Frequency (fc)
            </label>
            <span className="font-mono font-medium tabular-nums text-slate-900">
              {params.fc >= 1000
                ? `${(params.fc / 1000).toFixed(2)} kHz`
                : `${params.fc.toFixed(0)} Hz`}
            </span>
          </div>
          <input
            id="slider-fc"
            type="range"
            min={500}
            max={50000}
            step={50}
            value={Math.min(50000, params.fc)}
            onChange={(e) => setFc(parseFloat(e.target.value))}
            className="w-full lab-slider"
          />
        </div>
      </div>

      {/* Communication Channel (Attenuation & AWGN) */}
      <div className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-xs bg-amber-600" />
            Communication Channel
          </h3>
          {(params.channelAttenuation < 0.999 || params.channelNoiseStdV > 0) && (
            <button
              type="button"
              onClick={() =>
                onChangeParams({
                  ...params,
                  channelAttenuation: 1.0,
                  channelNoiseStdV: 0.0,
                })
              }
              className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
            >
              Ideal (No Loss)
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="slider-ch-atten" className="text-slate-700">
              Channel Gain (α)
            </label>
            <span className="font-mono font-medium tabular-nums text-slate-900">
              {params.channelAttenuation.toFixed(2)} ({channelAttenuationDb.toFixed(1)} dB)
            </span>
          </div>
          <input
            id="slider-ch-atten"
            type="range"
            min={0.1}
            max={1.0}
            step={0.02}
            value={params.channelAttenuation}
            onChange={(e) =>
              onChangeParams({ ...params, channelAttenuation: parseFloat(e.target.value) })
            }
            className="w-full lab-slider"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="slider-ch-noise" className="text-slate-700">
              AWGN Noise (σ)
            </label>
            <span className="font-mono font-medium tabular-nums text-slate-900">
              {params.channelNoiseStdV.toFixed(2)} V
            </span>
          </div>
          <input
            id="slider-ch-noise"
            type="range"
            min={0}
            max={1.0}
            step={0.02}
            value={params.channelNoiseStdV}
            onChange={(e) =>
              onChangeParams({ ...params, channelNoiseStdV: parseFloat(e.target.value) })
            }
            className="w-full lab-slider"
          />
        </div>

        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 pt-1 border-t border-slate-100">
          <span>Channel SNR</span>
          <span className="font-semibold text-slate-900">
            {channelSnrDb !== null ? `${channelSnrDb.toFixed(1)} dB` : '∞ dB (Noiseless)'}
          </span>
        </div>
      </div>

      {/* Receiver Architecture (Direct vs Superheterodyne) */}
      <div className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-xs bg-indigo-600" />
            Receiver Architecture
          </h3>
          <span className="text-[11px] font-mono text-slate-500">
            {isSuperhet ? `IF = ${actualIfCenterHz.toFixed(0)} Hz` : 'Baseband'}
          </span>
        </div>

        <div className="grid grid-cols-2 border border-slate-200 rounded overflow-hidden">
          <button
            type="button"
            onClick={() => setArchitecture('direct')}
            className={`px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
              !isSuperhet
                ? 'bg-slate-900 text-white'
                : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Direct RF
          </button>
          <button
            type="button"
            onClick={() => setArchitecture('superheterodyne')}
            className={`px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors border-l border-slate-200 whitespace-nowrap ${
              isSuperhet
                ? 'bg-slate-900 text-white'
                : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Superheterodyne
          </button>
        </div>

        {isSuperhet && (
          <div className="space-y-2.5 pt-1">
            {/* RF Preselector Tune */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="slider-rftune" className="text-slate-700">
                  RF Preselector (f_tune)
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-medium tabular-nums text-slate-900">
                    {params.receiverTuneHz.toFixed(0)} Hz
                  </span>
                  {Math.abs(params.receiverTuneHz - params.fc) > 5 && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeParams({
                          ...params,
                          receiverTuneHz: params.fc,
                          superhetLoFreqHz: params.superhetLoTracksTune
                            ? params.fc + params.ifFrequencyHz
                            : params.superhetLoFreqHz,
                        })
                      }
                      className="text-[10px] font-medium text-blue-700 hover:underline cursor-pointer"
                    >
                      = fc
                    </button>
                  )}
                </div>
              </div>
              <input
                id="slider-rftune"
                type="range"
                min={Math.max(400, Math.round(params.fc * 0.4))}
                max={Math.min(55000, Math.round(params.fc * 1.6))}
                step={25}
                value={params.receiverTuneHz}
                onChange={(e) => {
                  const tune = parseFloat(e.target.value);
                  onChangeParams({
                    ...params,
                    receiverTuneHz: tune,
                    superhetLoFreqHz: params.superhetLoTracksTune
                      ? tune + params.ifFrequencyHz
                      : params.superhetLoFreqHz,
                  });
                }}
                className="w-full lab-slider"
              />
            </div>

            {/* Target Intermediate Frequency */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="slider-if" className="text-slate-700">
                  Target IF (f_IF)
                </label>
                <span className="font-mono font-medium tabular-nums text-slate-900">
                  {params.ifFrequencyHz.toFixed(0)} Hz
                </span>
              </div>
              <input
                id="slider-if"
                type="range"
                min={400}
                max={3000}
                step={50}
                value={params.ifFrequencyHz}
                onChange={(e) => {
                  const nextIf = parseFloat(e.target.value);
                  const wasIfSynced =
                    Math.abs(params.loFrequencyHz - params.ifFrequencyHz) < 1;
                  onChangeParams({
                    ...params,
                    ifFrequencyHz: nextIf,
                    superhetLoFreqHz: params.superhetLoTracksTune
                      ? params.receiverTuneHz + nextIf
                      : params.superhetLoFreqHz,
                    loFrequencyHz: wasIfSynced ? nextIf : params.loFrequencyHz,
                  });
                }}
                className="w-full lab-slider"
              />
            </div>

            {/* Superhet RF LO */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="slider-shlo" className="text-slate-700">
                  RF Mixer LO (f_LO_RF)
                </label>
                <span className="font-mono font-medium tabular-nums text-slate-900">
                  {(params.superhetLoTracksTune
                    ? params.receiverTuneHz + params.ifFrequencyHz
                    : params.superhetLoFreqHz
                  ).toFixed(0)}{' '}
                  Hz
                </span>
              </div>
              <input
                id="slider-shlo"
                type="range"
                disabled={params.superhetLoTracksTune}
                min={Math.max(800, params.fc)}
                max={Math.min(60000, params.fc + params.ifFrequencyHz + 2500)}
                step={25}
                value={
                  params.superhetLoTracksTune
                    ? params.receiverTuneHz + params.ifFrequencyHz
                    : params.superhetLoFreqHz
                }
                onChange={(e) =>
                  onChangeParams({
                    ...params,
                    superhetLoFreqHz: parseFloat(e.target.value),
                  })
                }
                className="w-full lab-slider disabled:opacity-50"
              />
              <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600 cursor-pointer pt-0.5">
                <span>Track f_tune + f_IF (High-Side Injection)</span>
                <input
                  type="checkbox"
                  checked={params.superhetLoTracksTune}
                  onChange={(e) =>
                    onChangeParams({
                      ...params,
                      superhetLoTracksTune: e.target.checked,
                      superhetLoFreqHz: e.target.checked
                        ? params.receiverTuneHz + params.ifFrequencyHz
                        : params.superhetLoFreqHz,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                />
              </label>
            </div>

            {/* IF AGC / Manual IF Gain */}
            <div className="pt-1.5 border-t border-slate-100 space-y-1.5">
              <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                <span>IF Automatic Gain Control (AGC)</span>
                <input
                  type="checkbox"
                  checked={params.ifAgcEnabled}
                  onChange={(e) =>
                    onChangeParams({ ...params, ifAgcEnabled: e.target.checked })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 cursor-pointer"
                />
              </label>
              {!params.ifAgcEnabled && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-700">Manual IF Gain</span>
                    <span className="font-mono tabular-nums text-slate-900">
                      {params.ifGain.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={5.0}
                    step={0.05}
                    value={params.ifGain}
                    onChange={(e) =>
                      onChangeParams({ ...params, ifGain: parseFloat(e.target.value) })
                    }
                    className="w-full lab-slider"
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Receiver Demodulator & Carrier Recovery Section */}
      <div className="p-4 space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5 rounded-xs bg-emerald-600" />
              {isSuperhet ? 'IF Demodulator & Recovery' : 'Demodulator & Carrier Recovery'}
            </h3>
          </div>

          <div className="grid grid-cols-2 border border-slate-200 rounded overflow-hidden">
            <button
              type="button"
              onClick={() => setDemodulator('envelope')}
              className={`px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                params.demodulatorMode === 'envelope'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Envelope (RC)
            </button>
            <button
              type="button"
              onClick={() => setDemodulator('coherent')}
              className={`px-2 py-1.5 text-xs font-medium cursor-pointer transition-colors border-l border-slate-200 whitespace-nowrap ${
                params.demodulatorMode === 'coherent'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Coherent (LO)
            </button>
          </div>
        </div>

        {params.demodulatorMode === 'envelope' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600">
              <span>Diode + RC ({isSuperhet ? 'at IF' : 'at RF'})</span>
              <span>
                τ ={' '}
                {tauSeconds < 1e-3
                  ? `${(tauSeconds * 1e6).toFixed(0)} µs`
                  : `${(tauSeconds * 1e3).toFixed(2)} ms`}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="slider-r" className="text-slate-700">
                  Load Resistance (R)
                </label>
                <span className="font-mono font-medium tabular-nums text-slate-900">
                  {params.resistance >= 1000
                    ? `${(params.resistance / 1000).toFixed(2)} kΩ`
                    : `${params.resistance.toFixed(0)} Ω`}
                </span>
              </div>
              <input
                id="slider-r"
                type="range"
                min={0}
                max={1}
                step={0.005}
                value={rSliderPos}
                onChange={(e) => {
                  const r = sliderToLog(parseFloat(e.target.value), rMin, rMax);
                  onChangeParams({ ...params, resistance: Math.round(r) });
                }}
                className="w-full lab-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="slider-c" className="text-slate-700">
                  Filter Capacitance (C)
                </label>
                <span className="font-mono font-medium tabular-nums text-slate-900">
                  {(params.capacitance * 1e6).toFixed(3)} µF
                </span>
              </div>
              <input
                id="slider-c"
                type="range"
                min={0}
                max={1}
                step={0.005}
                value={cSliderPos}
                onChange={(e) => {
                  const c = sliderToLog(parseFloat(e.target.value), cMin, cMax);
                  onChangeParams({ ...params, capacitance: c });
                }}
                className="w-full lab-slider"
              />
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onChangeParams({ ...params, resistance: 1500, capacitance: 0.03e-6 })
                }
                className="px-2 py-1 text-[11px] font-medium bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded cursor-pointer whitespace-nowrap"
              >
                Small RC
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeParams({ ...params, resistance: 10000, capacitance: 0.25e-6 })
                }
                className="px-2 py-1 text-[11px] font-medium bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded cursor-pointer whitespace-nowrap"
              >
                Optimal RC
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeParams({ ...params, resistance: 50000, capacitance: 0.6e-6 })
                }
                className="px-2 py-1 text-[11px] font-medium bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded cursor-pointer whitespace-nowrap"
              >
                Large RC
              </button>
            </div>

            <label className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 cursor-pointer">
              <span className="text-xs text-slate-700">DC Removal (AC Coupling)</span>
              <input
                type="checkbox"
                checked={params.dcRemoval}
                onChange={(e) =>
                  onChangeParams({ ...params, dcRemoval: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-300 text-slate-900 cursor-pointer"
              />
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Carrier Recovery Selection */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-800">Carrier Recovery Method</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'manual', label: 'Manual LO' },
                    { id: 'pilot', label: 'Pilot Tone' },
                    { id: 'squaring', label: 'Squaring Loop' },
                    { id: 'costas', label: 'Costas Loop' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setRecoveryMode(item.id)}
                    className={`px-2 py-1.5 text-[11px] font-medium rounded border cursor-pointer transition-colors whitespace-nowrap ${
                      params.carrierRecoveryMode === item.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className={`px-2.5 py-1.5 rounded border text-[11px] font-medium ${lockBadgeTone}`}>
                {recoveryLockLabel}
              </div>
            </div>

            {params.carrierRecoveryMode === 'pilot' && !params.pilotEnabled && (
              <div className="p-2.5 rounded border border-amber-200 bg-amber-50 text-[11px] text-amber-900 space-y-1.5">
                <div>TX Pilot Tone is currently OFF, so the receiver PLL has no carrier reference.</div>
                <button
                  type="button"
                  onClick={() => onChangeParams({ ...params, pilotEnabled: true })}
                  className="px-2.5 py-1 bg-amber-700 hover:bg-amber-800 text-white rounded font-medium cursor-pointer"
                >
                  Enable TX Pilot Tone
                </button>
              </div>
            )}

            {/* Manual Lock Toggle */}
            {params.carrierRecoveryMode === 'manual' && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-xs text-slate-700">Lock LO to Incoming Carrier</span>
                <button
                  type="button"
                  onClick={() => {
                    const nextLock = !params.loLockedToCarrier;
                    onChangeParams({
                      ...params,
                      loLockedToCarrier: nextLock,
                      loFrequencyHz: nextLock ? targetCenterFreq : params.loFrequencyHz,
                      loPhaseDeg: nextLock ? 0 : params.loPhaseDeg,
                    });
                  }}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer whitespace-nowrap ${
                    params.loLockedToCarrier
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {params.loLockedToCarrier ? 'Locked (Unlock)' : 'Unlocked (Lock Now)'}
                </button>
              </div>
            )}

            {/* LO Frequency / Initial Offset */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="slider-flo" className="text-slate-700">
                  {params.carrierRecoveryMode === 'manual'
                    ? isSuperhet
                      ? 'IF LO Frequency (f_LO)'
                      : 'LO Frequency (f_LO)'
                    : 'Initial NCO Freq (f_0)'}
                </label>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-medium tabular-nums text-slate-900">
                    {params.loFrequencyHz.toFixed(1)} Hz
                  </span>
                  {Math.abs(loFrequencyErrorHz) >= 0.1 && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeParams({ ...params, loFrequencyHz: targetCenterFreq })
                      }
                      className="text-[10px] font-medium text-blue-700 hover:underline cursor-pointer"
                    >
                      Zero Δf
                    </button>
                  )}
                </div>
              </div>
              <input
                id="slider-flo"
                type="range"
                disabled={params.carrierRecoveryMode === 'manual' && params.loLockedToCarrier}
                min={loSliderMin}
                max={loSliderMax}
                step={0.5}
                value={Math.max(loSliderMin, Math.min(loSliderMax, params.loFrequencyHz))}
                onChange={(e) =>
                  onChangeParams({
                    ...params,
                    loLockedToCarrier: false,
                    loFrequencyHz: parseFloat(e.target.value),
                  })
                }
                className="w-full lab-slider disabled:opacity-50"
              />
              <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-500">
                <span>
                  Δf₀ = {currentOffsetHz >= 0 ? '+' : ''}
                  {currentOffsetHz.toFixed(1)} Hz
                </span>
                <span>
                  Target {isSuperhet ? 'f_IF' : 'fc'} = {targetCenterFreq.toFixed(0)} Hz
                </span>
              </div>
            </div>

            {/* Fine Δf Offset Slider */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="slider-df" className="text-slate-700">
                  {params.carrierRecoveryMode === 'manual'
                    ? 'Frequency Offset (Δf)'
                    : 'Initial Freq Offset (Δf₀)'}
                </label>
                <span className="font-mono font-medium tabular-nums text-slate-900">
                  {currentOffsetHz >= 0 ? '+' : ''}
                  {currentOffsetHz.toFixed(1)} Hz
                </span>
              </div>
              <input
                id="slider-df"
                type="range"
                disabled={params.carrierRecoveryMode === 'manual' && params.loLockedToCarrier}
                min={-60}
                max={60}
                step={0.5}
                value={Math.max(-60, Math.min(60, currentOffsetHz))}
                onChange={(e) =>
                  onChangeParams({
                    ...params,
                    loLockedToCarrier: false,
                    loFrequencyHz: targetCenterFreq + parseFloat(e.target.value),
                  })
                }
                className="w-full lab-slider disabled:opacity-50"
              />
            </div>

            {/* LO Phase / Initial Phase */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="slider-phi" className="text-slate-700">
                  {params.carrierRecoveryMode === 'manual'
                    ? 'LO Phase Offset (φ)'
                    : 'Initial Phase Offset (φ₀)'}
                </label>
                <span className="font-mono font-medium tabular-nums text-slate-900">
                  {params.loPhaseDeg >= 0 ? '+' : ''}
                  {params.loPhaseDeg.toFixed(0)}°
                </span>
              </div>
              <input
                id="slider-phi"
                type="range"
                disabled={params.carrierRecoveryMode === 'manual' && params.loLockedToCarrier}
                min={-180}
                max={180}
                step={1}
                value={params.loPhaseDeg}
                onChange={(e) =>
                  onChangeParams({
                    ...params,
                    loLockedToCarrier: false,
                    loPhaseDeg: parseFloat(e.target.value),
                  })
                }
                className="w-full lab-slider disabled:opacity-50"
              />
              <div className="grid grid-cols-4 gap-1">
                {[0, 45, 90, 180].map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    onClick={() =>
                      onChangeParams({
                        ...params,
                        loLockedToCarrier: false,
                        loPhaseDeg: deg,
                      })
                    }
                    className={`px-1.5 py-1 text-[11px] font-mono rounded border cursor-pointer ${
                      Math.abs(params.loPhaseDeg - deg) < 0.5
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {deg}°
                  </button>
                ))}
              </div>
            </div>

            {/* Loop Dynamics for Pilot / Squaring / Costas */}
            {params.carrierRecoveryMode !== 'manual' && (
              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="slider-loopbw" className="text-slate-700">
                      Loop Bandwidth (B_L)
                    </label>
                    <span className="font-mono font-medium tabular-nums text-slate-900">
                      {params.costasLoopBandwidthHz.toFixed(0)} Hz
                    </span>
                  </div>
                  <input
                    id="slider-loopbw"
                    type="range"
                    min={5}
                    max={80}
                    step={1}
                    value={params.costasLoopBandwidthHz}
                    onChange={(e) =>
                      onChangeParams({
                        ...params,
                        costasLoopBandwidthHz: parseFloat(e.target.value),
                      })
                    }
                    className="w-full lab-slider"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeParams({ ...params, costasLoopBandwidthHz: 10 })
                      }
                      className="px-2 py-1 text-[11px] bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded cursor-pointer"
                    >
                      Slow Acq. (10 Hz)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeParams({ ...params, costasLoopBandwidthHz: 45 })
                      }
                      className="px-2 py-1 text-[11px] bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded cursor-pointer"
                    >
                      Fast Acq. (45 Hz)
                    </button>
                  </div>
                </div>

                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                  <span>Inject Mid-Sweep Phase Disturbance</span>
                  <input
                    type="checkbox"
                    checked={params.costasDisturbanceEnabled}
                    onChange={(e) =>
                      onChangeParams({
                        ...params,
                        costasDisturbanceEnabled: e.target.checked,
                      })
                    }
                    className="h-4 w-4 rounded border-slate-300 text-slate-900 cursor-pointer"
                  />
                </label>
              </div>
            )}

            {/* LPF Cutoff */}
            <div className="space-y-1.5 pt-1 border-t border-slate-100">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="slider-lpf" className="text-slate-700">
                  Baseband LPF Cutoff (f_LPF)
                </label>
                <span className="font-mono font-medium tabular-nums text-slate-900">
                  {params.lpfCutoffHz.toFixed(0)} Hz
                </span>
              </div>
              <input
                id="slider-lpf"
                type="range"
                min={25}
                max={8000}
                step={25}
                value={Math.min(8000, params.lpfCutoffHz)}
                onChange={(e) =>
                  onChangeParams({ ...params, lpfCutoffHz: parseFloat(e.target.value) })
                }
                className="w-full lab-slider"
              />
            </div>

            <label className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 cursor-pointer">
              <span className="text-xs text-slate-700">Carrier Gain Norm (÷ Ac)</span>
              <input
                type="checkbox"
                checked={params.normalizeCoherentGain}
                onChange={(e) =>
                  onChangeParams({ ...params, normalizeCoherentGain: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-300 text-slate-900 cursor-pointer"
              />
            </label>

            {isDsbFc && (
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-xs text-slate-700">DC Removal (AC Coupling)</span>
                <input
                  type="checkbox"
                  checked={params.dcRemoval}
                  onChange={(e) =>
                    onChangeParams({ ...params, dcRemoval: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-slate-900 cursor-pointer"
                />
              </label>
            )}
          </div>
        )}
      </div>

      {/* Load Resistance for Power Analysis */}
      <div className="p-4 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <label htmlFor="select-rload" className="font-medium text-slate-700">
            Power Load Resistance (R_load)
          </label>
          <span className="font-mono font-semibold tabular-nums text-slate-900">
            {params.loadResistanceOhm} Ω
          </span>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {[50, 75, 100, 600].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => onChangeParams({ ...params, loadResistanceOhm: r })}
              className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer ${
                params.loadResistanceOhm === r
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {r} Ω
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
};
