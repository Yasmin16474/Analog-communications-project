import {
  ChannelNoiseOutput,
  ChannelNoiseParams,
  runChannelNoiseSimulation,
} from './channelNoiseEngine';
import { SignalData } from './signalTypes';
import { SimulationParams } from './types';

export interface ChannelNoiseWorkerRequest {
  requestId: number;
  ch2Params: SimulationParams;
  ch4Params: ChannelNoiseParams;
  mediaSignal: SignalData | null;
}

export type ChannelNoiseWorkerResponse =
  | { type: 'progress'; requestId: number; percent: number }
  | { type: 'result'; requestId: number; output: ChannelNoiseOutput }
  | { type: 'error'; requestId: number; message: string };

interface WorkerScopeLike {
  onmessage: ((e: MessageEvent<ChannelNoiseWorkerRequest>) => void) | null;
  postMessage: (
    message: ChannelNoiseWorkerResponse,
    transfer?: Transferable[],
  ) => void;
}

const ctx = self as unknown as WorkerScopeLike;

ctx.onmessage = (e: MessageEvent<ChannelNoiseWorkerRequest>) => {
  const { requestId, ch2Params, ch4Params, mediaSignal } = e.data;
  try {
    let lastSentPct = -1;
    const output = runChannelNoiseSimulation(
      ch2Params,
      ch4Params,
      mediaSignal,
      (percent) => {
        if (percent !== lastSentPct) {
          lastSentPct = percent;
          ctx.postMessage({
            type: 'progress',
            requestId,
            percent,
          });
        }
      },
    );

    const transferSet = new Set<ArrayBuffer>([
      output.time.buffer as ArrayBuffer,
      output.message.buffer as ArrayBuffer,
      output.transmitted.buffer as ArrayBuffer,
      output.attenuated.buffer as ArrayBuffer,
      output.received.buffer as ArrayBuffer,
      output.difference.buffer as ArrayBuffer,
      output.recovered.buffer as ArrayBuffer,
      output.fftFrequenciesHz.buffer as ArrayBuffer,
      output.fftTxMagnitudesV.buffer as ArrayBuffer,
      output.fftRxMagnitudesV.buffer as ArrayBuffer,
    ]);

    ctx.postMessage(
      {
        type: 'result',
        requestId,
        output,
      },
      Array.from(transferSet),
    );
  } catch (err) {
    ctx.postMessage({
      type: 'error',
      requestId,
      message:
        err instanceof Error ? err.message : 'Background simulation failed.',
    });
  }
};
