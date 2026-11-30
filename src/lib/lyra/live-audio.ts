/**
 * Real-time browser PCM audio capture (16kHz mono Int16) and playback (24kHz mono Int16)
 * for Gemini Live bidirectional voice streaming.
 */

import { recordLyraDiag } from "./diag";

export const LIVE_INPUT_SAMPLE_RATE = 16000;
export const LIVE_OUTPUT_SAMPLE_RATE = 24000;

function audioContextConstructor(): (typeof AudioContext) | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

export function isLiveAudioSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    audioContextConstructor() !== null
  );
}

/** Linearly resamples mono Float32 audio from `fromRate` to `toRate`. */
export function resampleFloat32(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const low = Math.floor(srcIndex);
    const high = Math.min(low + 1, input.length - 1);
    const frac = srcIndex - low;
    output[i] = input[low]! * (1 - frac) + input[high]! * frac;
  }
  return output;
}

/** Converts normalized Float32 [-1, 1] samples into signed 16-bit little-endian PCM. */
export function float32ToInt16Pcm(input: Float32Array): Int16Array {
  const pcm = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const clamped = Math.max(-1, Math.min(1, input[i]!));
    pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return pcm;
}

/** Encodes Int16 PCM samples to base64 without call-stack overflow. */
export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]!);
    }
  }
  return btoa(binary);
}

/** Decodes base64 16-bit little-endian PCM into normalized Float32 samples. */
export function pcmBase64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLength = binary.length - (binary.length % 2);
  const sampleCount = byteLength / 2;
  const float32 = new Float32Array(sampleCount);
  const view = new DataView(new ArrayBuffer(byteLength));
  for (let i = 0; i < byteLength; i++) {
    view.setUint8(i, binary.charCodeAt(i));
  }
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export interface LiveMicStream {
  stop(): void;
}

const WORKLET_PROCESSOR_SOURCE = `
class LyraPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel && channel.length > 0) {
      this.port.postMessage(channel.slice());
    }
    return true;
  }
}
registerProcessor("lyra-pcm-capture", LyraPcmCaptureProcessor);
`;

/**
 * Starts real-time microphone capture and streams 16kHz Int16 PCM base64 chunks
 * to `onChunk`. Prefers AudioWorkletNode and falls back to ScriptProcessorNode.
 */
export async function startLiveMicStream(
  onChunk: (base64Pcm16k: string) => void,
  turnId = "live-turn",
): Promise<LiveMicStream> {
  const AudioCtx = audioContextConstructor();
  if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("Audio capture is unsupported in this browser.");
  }

  recordLyraDiag(turnId, "C.getUserMedia-called");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      sampleRate: LIVE_INPUT_SAMPLE_RATE,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const audioTrack = stream.getAudioTracks()[0];
  recordLyraDiag(turnId, "C.getUserMedia-resolved", {
    trackCount: stream.getAudioTracks().length,
    enabled: audioTrack?.enabled ?? false,
    readyState: audioTrack?.readyState ?? "none",
    muted: audioTrack?.muted ?? null,
  });

  let ctx: AudioContext;
  try {
    ctx = new AudioCtx({ sampleRate: LIVE_INPUT_SAMPLE_RATE });
  } catch {
    ctx = new AudioCtx();
  }
  recordLyraDiag(turnId, "D.AudioContext-created", {
    state: ctx.state,
    sampleRate: ctx.sampleRate,
  });
  if (ctx.state === "suspended") {
    await Promise.race([
      ctx.resume().catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 500)),
    ]);
    recordLyraDiag(turnId, "D.AudioContext-resumed", {
      state: ctx.state,
    });
  }

  const source = ctx.createMediaStreamSource(stream);
  let stopped = false;
  let cleanupNode: (() => void) | null = null;
  let framesCaptured = 0;
  let nonZeroFrames = 0;
  let peakAmplitude = 0;

  const handleSamples = (raw: Float32Array) => {
    if (stopped) return;
    framesCaptured += 1;
    let sumSq = 0;
    let framePeak = 0;
    for (let i = 0; i < raw.length; i++) {
      const sample = raw[i]!;
      const abs = Math.abs(sample);
      if (abs > framePeak) framePeak = abs;
      sumSq += sample * sample;
    }
    const rms = raw.length > 0 ? Math.sqrt(sumSq / raw.length) : 0;
    if (framePeak > 0.0001) {
      nonZeroFrames += 1;
      if (nonZeroFrames === 1) {
        recordLyraDiag(turnId, "G.nonZeroFrame-first", {
          framesCaptured,
          rms: Number(rms.toFixed(4)),
          peak: Number(framePeak.toFixed(4)),
        });
      }
    }
    if (framePeak > peakAmplitude) {
      peakAmplitude = framePeak;
    }
    if (framesCaptured === 1) {
      recordLyraDiag(turnId, "F.audioFrame-first", {
        length: raw.length,
        rms: Number(rms.toFixed(4)),
        peak: Number(framePeak.toFixed(4)),
      });
    }
    if (framesCaptured === 1 || framesCaptured % 50 === 0) {
      console.info(
        `[LYRA Audio] frames=${framesCaptured}, nonZero=${nonZeroFrames}, rms=${rms.toFixed(4)}, peak=${peakAmplitude.toFixed(4)}, ctxState=${ctx.state}, track=${audioTrack?.readyState ?? "none"}`,
      );
    }
    const resampled = resampleFloat32(raw, ctx.sampleRate, LIVE_INPUT_SAMPLE_RATE);
    const pcm = float32ToInt16Pcm(resampled);
    onChunk(int16ToBase64(pcm));
  };

  let usedWorklet = false;
  if (ctx.audioWorklet && typeof Blob !== "undefined" && typeof URL.createObjectURL === "function") {
    try {
      const blob = new Blob([WORKLET_PROCESSOR_SOURCE], { type: "application/javascript" });
      const workletUrl = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(workletUrl);
      } finally {
        URL.revokeObjectURL(workletUrl);
      }
      const workletNode = new AudioWorkletNode(ctx, "lyra-pcm-capture");
      workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (event.data) handleSamples(event.data);
      };
      source.connect(workletNode);
      // Connect through a silent gain to keep graph active without mic feedback
      const mute = ctx.createGain();
      mute.gain.value = 0;
      workletNode.connect(mute);
      mute.connect(ctx.destination);
      cleanupNode = () => {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
        mute.disconnect();
      };
      usedWorklet = true;
    } catch {
      usedWorklet = false;
    }
  }

  if (!usedWorklet) {
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    processor.onaudioprocess = (event) => {
      handleSamples(event.inputBuffer.getChannelData(0));
    };
    source.connect(processor);
    processor.connect(mute);
    mute.connect(ctx.destination);
    cleanupNode = () => {
      processor.onaudioprocess = null;
      processor.disconnect();
      mute.disconnect();
    };
  }

  console.info(
    `[LYRA Audio] Capture started: mode=${usedWorklet ? "worklet" : "script-processor"}, inputRate=${ctx.sampleRate}, targetRate=${LIVE_INPUT_SAMPLE_RATE}, ctxState=${ctx.state}, trackEnabled=${audioTrack?.enabled ?? false}, trackReadyState=${audioTrack?.readyState ?? "none"}`,
  );
  recordLyraDiag(turnId, "E.capture-initialized", {
    mode: usedWorklet ? "worklet" : "script-processor",
    inputRate: ctx.sampleRate,
    ctxState: ctx.state,
  });

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      recordLyraDiag(turnId, "F.capture-stopped", {
        framesCaptured,
        nonZeroFrames,
        peakAmplitude: Number(peakAmplitude.toFixed(4)),
      });
      console.info(
        `[LYRA Audio] Capture stopped: framesCaptured=${framesCaptured}, nonZeroFrames=${nonZeroFrames}, peakAmplitude=${peakAmplitude.toFixed(4)}`,
      );
      cleanupNode?.();
      source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      void ctx.close().catch(() => {});
    },
  };
}

export interface LiveAudioPlayer {
  enqueuePcm24k(base64Pcm: string): void;
  clear(): void;
  waitUntilDrained(): Promise<void>;
  close(): void;
}

/**
 * Plays gapless 24kHz Int16 PCM chunks returned by Gemini Live and supports
 * immediate interruption (`clear()`) for natural barge-in.
 */
export function createLiveAudioPlayer(): LiveAudioPlayer {
  const AudioCtx = audioContextConstructor();
  let ctx: AudioContext | null = null;
  let nextPlayTime = 0;
  const activeSources = new Set<AudioBufferSourceNode>();
  let drainWaiters: Array<() => void> = [];

  function notifyIfDrained() {
    if (activeSources.size === 0 && drainWaiters.length > 0) {
      const waiters = drainWaiters;
      drainWaiters = [];
      waiters.forEach((resolve) => resolve());
    }
  }

  function ensureContext(): AudioContext | null {
    if (!AudioCtx) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtx({ sampleRate: LIVE_OUTPUT_SAMPLE_RATE });
      } catch {
        ctx = new AudioCtx();
      }
    }
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }

  return {
    enqueuePcm24k(base64Pcm: string) {
      const audioCtx = ensureContext();
      if (!audioCtx || !base64Pcm) return;

      const samples = pcmBase64ToFloat32(base64Pcm);
      if (samples.length === 0) return;

      const buffer = audioCtx.createBuffer(1, samples.length, LIVE_OUTPUT_SAMPLE_RATE);
      buffer.getChannelData(0).set(samples);

      const source = audioCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(audioCtx.destination);

      const startAt = Math.max(audioCtx.currentTime, nextPlayTime);
      nextPlayTime = startAt + buffer.duration;

      activeSources.add(source);
      source.onended = () => {
        activeSources.delete(source);
        notifyIfDrained();
      };
      source.start(startAt);
    },

    clear() {
      for (const source of activeSources) {
        try {
          source.onended = null;
          source.stop();
          source.disconnect();
        } catch {
          // ignore already-stopped nodes
        }
      }
      activeSources.clear();
      nextPlayTime = 0;
      notifyIfDrained();
    },

    waitUntilDrained(): Promise<void> {
      if (activeSources.size === 0) return Promise.resolve();
      if (ctx?.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      const remainingMs = ctx ? Math.max(0, (nextPlayTime - ctx.currentTime) * 1000) : 0;
      const timeoutMs = Math.max(1500, remainingMs + 1500);
      return new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          console.warn("[LYRA Audio] Playback drain timed out; releasing turn.");
          done();
        }, timeoutMs);
        drainWaiters.push(done);
      });
    },

    close() {
      this.clear();
      if (ctx) {
        void ctx.close().catch(() => {});
        ctx = null;
      }
    },
  };
}
