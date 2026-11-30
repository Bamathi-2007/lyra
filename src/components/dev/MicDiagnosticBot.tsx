import { useCallback, useEffect, useRef, useState } from "react";
import {
  LIVE_INPUT_SAMPLE_RATE,
  float32ToInt16Pcm,
  pcmBase64ToFloat32,
  resampleFloat32,
  startLiveMicStream,
} from "@/lib/lyra/live-audio";

type VerdictStatus = "PENDING" | "PASS" | "FAIL";

interface VerdictItem {
  key: string;
  label: string;
  status: VerdictStatus;
  detail: string;
  recommendation?: string | undefined;
}

interface LiveStats {
  permissionState: string;
  deviceLabel: string;
  audioInputCount: number;
  trackEnabled: boolean;
  trackReadyState: string;
  trackMuted: boolean | null;
  trackSampleRate: number | null;
  ctxState: string;
  ctxSampleRate: number | null;
  stateTransitions: string[];
  workletUsed: boolean;
  scriptProcessorFallback: boolean;
  framesCaptured: number;
  nonZeroFrames: number;
  pcmNonZeroFrames: number;
  rms: number;
  maxRms: number;
  peak: number;
  maxPeak: number;
  speechLikeDetected: boolean;
  resampledLengthSample: number;
  pcmSampleCount: number;
}

const INITIAL_STATS: LiveStats = {
  permissionState: "unknown",
  deviceLabel: "Not checked",
  audioInputCount: 0,
  trackEnabled: false,
  trackReadyState: "none",
  trackMuted: null,
  trackSampleRate: null,
  ctxState: "none",
  ctxSampleRate: null,
  stateTransitions: [],
  workletUsed: false,
  scriptProcessorFallback: false,
  framesCaptured: 0,
  nonZeroFrames: 0,
  pcmNonZeroFrames: 0,
  rms: 0,
  maxRms: 0,
  peak: 0,
  maxPeak: 0,
  speechLikeDetected: false,
  resampledLengthSample: 0,
  pcmSampleCount: 0,
};

const WORKLET_DIAG_SOURCE = `
class LyraDiagCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel && channel.length > 0) {
      this.port.postMessage(channel.slice());
    }
    return true;
  }
}
registerProcessor("lyra-diag-capture", LyraDiagCaptureProcessor);
`;

function computeEnergy(samples: Float32Array): { rms: number; peak: number } {
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]!;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
    sumSq += v * v;
  }
  const rms = samples.length > 0 ? Math.sqrt(sumSq / samples.length) : 0;
  return { rms, peak };
}

function buildVerdicts(stats: LiveStats, completed: boolean, errorMsg: string | null): VerdictItem[] {
  const hasRun = completed || stats.framesCaptured > 0 || errorMsg !== null;
  if (!hasRun) {
    return [
      { key: "access", label: "MICROPHONE ACCESS", status: "PENDING", detail: "Not tested yet" },
      { key: "device", label: "INPUT DEVICE", status: "PENDING", detail: "Not tested yet" },
      { key: "stream", label: "LIVE AUDIO STREAM", status: "PENDING", detail: "Not tested yet" },
      { key: "ctx", label: "AUDIO CONTEXT", status: "PENDING", detail: "Not tested yet" },
      { key: "capture", label: "AUDIO CAPTURE", status: "PENDING", detail: "Not tested yet" },
      { key: "nonzero", label: "NON-ZERO AUDIO", status: "PENDING", detail: "Not tested yet" },
      { key: "worklet", label: "AUDIOWORKLET", status: "PENDING", detail: "Not tested yet" },
      { key: "resample", label: "16 kHz RESAMPLING", status: "PENDING", detail: "Not tested yet" },
      { key: "pcm", label: "PCM OUTPUT", status: "PENDING", detail: "Not tested yet" },
    ];
  }

  const accessOk = stats.trackReadyState !== "none" && !errorMsg;
  const deviceOk = stats.audioInputCount > 0;
  const streamOk = stats.trackEnabled && stats.trackReadyState === "live";
  const ctxOk = stats.ctxState === "running" || stats.stateTransitions.includes("running");
  const captureOk = stats.framesCaptured > 0;
  const nonZeroOk = stats.nonZeroFrames > 0;
  const workletOk = stats.workletUsed;
  const resampleOk = stats.resampledLengthSample > 0;
  const pcmOk = stats.pcmNonZeroFrames > 0;

  return [
    {
      key: "access",
      label: "MICROPHONE ACCESS",
      status: accessOk ? "PASS" : "FAIL",
      detail: accessOk
        ? `Granted (permission=${stats.permissionState})`
        : errorMsg ?? "Permission denied or getUserMedia failed",
      recommendation: accessOk
        ? undefined
        : "Allow microphone access in Chrome site settings and ensure no OS privacy block is active.",
    },
    {
      key: "device",
      label: "INPUT DEVICE",
      status: deviceOk ? "PASS" : "FAIL",
      detail: deviceOk
        ? `${stats.audioInputCount} input(s) — selected: ${stats.deviceLabel}`
        : "No audioinput devices enumerated",
      recommendation: deviceOk
        ? undefined
        : "Connect or enable a microphone in Windows Sound Settings.",
    },
    {
      key: "stream",
      label: "LIVE AUDIO STREAM",
      status: streamOk ? "PASS" : "FAIL",
      detail: `enabled=${stats.trackEnabled}, readyState=${stats.trackReadyState}, muted=${String(stats.trackMuted)}`,
      recommendation: streamOk
        ? undefined
        : "Check if another app holds exclusive mic access or the track is muted at OS level.",
    },
    {
      key: "ctx",
      label: "AUDIO CONTEXT",
      status: ctxOk ? "PASS" : "FAIL",
      detail: `sampleRate=${stats.ctxSampleRate ?? "n/a"} Hz, transitions=[${stats.stateTransitions.join(" -> ")}]`,
      recommendation: ctxOk
        ? undefined
        : "AudioContext stayed suspended; ensure capture starts from a direct user click.",
    },
    {
      key: "capture",
      label: "AUDIO CAPTURE",
      status: captureOk ? "PASS" : "FAIL",
      detail: `framesCaptured=${stats.framesCaptured}`,
      recommendation: captureOk
        ? undefined
        : "No frames arrived from AudioWorklet or ScriptProcessor.",
    },
    {
      key: "nonzero",
      label: "NON-ZERO AUDIO",
      status: nonZeroOk ? "PASS" : "FAIL",
      detail: `nonZeroFrames=${stats.nonZeroFrames}, maxRms=${stats.maxRms.toFixed(4)}, maxPeak=${stats.maxPeak.toFixed(4)}`,
      recommendation: nonZeroOk
        ? undefined
        : "Microphone stream is pure silence. Check Windows input volume, hardware mute switch, or default input device.",
    },
    {
      key: "worklet",
      label: "AUDIOWORKLET",
      status: workletOk ? "PASS" : "FAIL",
      detail: workletOk
        ? "AudioWorkletNode initialized and produced frames"
        : `Fell back to ScriptProcessor=${stats.scriptProcessorFallback}`,
      recommendation: workletOk
        ? undefined
        : "Check CSP/Blob URL restrictions for AudioWorklet in Chrome.",
    },
    {
      key: "resample",
      label: "16 kHz RESAMPLING",
      status: resampleOk ? "PASS" : "FAIL",
      detail: resampleOk
        ? `${stats.ctxSampleRate} Hz -> ${LIVE_INPUT_SAMPLE_RATE} Hz (${stats.resampledLengthSample} samples/frame)`
        : "No resampled output produced",
      recommendation: resampleOk ? undefined : "Verify input frames are arriving before resampling.",
    },
    {
      key: "pcm",
      label: "PCM OUTPUT",
      status: pcmOk ? "PASS" : "FAIL",
      detail: pcmOk
        ? `pcmNonZeroFrames=${stats.pcmNonZeroFrames} (${stats.pcmSampleCount} Int16 samples/frame)`
        : "Int16 PCM output had zero non-zero frames",
      recommendation: pcmOk
        ? undefined
        : "Input amplitude may be too low (< 1e-4) or silent before Int16 quantization.",
    },
  ];
}

export function MicDiagnosticBot() {
  const [running, setRunning] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [stats, setStats] = useState<LiveStats>(INITIAL_STATS);
  const [completed, setCompleted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [lyraRunning, setLyraRunning] = useState(false);
  const [lyraSecondsLeft, setLyraSecondsLeft] = useState(0);
  const [lyraResult, setLyraResult] = useState<{
    frames: number;
    nonZeroFrames: number;
    maxRms: number;
    maxPeak: number;
    error: string | null;
  } | null>(null);

  const [copied, setCopied] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const lyraStopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      stopRef.current?.();
      lyraStopRef.current?.();
    };
  }, []);

  const runIndependentTest = useCallback(async () => {
    stopRef.current?.();
    setRunning(true);
    setCompleted(false);
    setErrorMsg(null);
    setSecondsLeft(10);
    setStats(INITIAL_STATS);

    const local: LiveStats = { ...INITIAL_STATS, stateTransitions: [] };
    let stopped = false;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let rafId = 0;
    let timerId = 0;
    let cleanupNode: (() => void) | null = null;

    const finish = () => {
      if (stopped) return;
      stopped = true;
      window.clearInterval(timerId);
      window.cancelAnimationFrame(rafId);
      cleanupNode?.();
      stream?.getTracks().forEach((t) => t.stop());
      if (ctx) void ctx.close().catch(() => {});
      setStats({ ...local });
      setRunning(false);
      setCompleted(true);
      setSecondsLeft(0);
    };
    stopRef.current = finish;

    try {
      if (navigator.permissions?.query) {
        try {
          const perm = await navigator.permissions.query({ name: "microphone" as PermissionName });
          local.permissionState = perm.state;
        } catch {
          local.permissionState = "unavailable";
        }
      }

      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      local.permissionState = "granted";

      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter((d) => d.kind === "audioinput");
      local.audioInputCount = audioInputs.length;

      const track = stream.getAudioTracks()[0];
      local.deviceLabel = track?.label ? track.label : `Microphone (${audioInputs.length} available)`;
      local.trackEnabled = track?.enabled ?? false;
      local.trackReadyState = track?.readyState ?? "none";
      local.trackMuted = track?.muted ?? null;
      local.trackSampleRate = track?.getSettings?.().sampleRate ?? null;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtx();
      local.ctxSampleRate = ctx.sampleRate;
      local.ctxState = ctx.state;
      local.stateTransitions.push(ctx.state);
      ctx.onstatechange = () => {
        if (!ctx) return;
        local.ctxState = ctx.state;
        local.stateTransitions.push(ctx.state);
      };
      if (ctx.state === "suspended") {
        await Promise.race([
          ctx.resume().catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 1000)),
        ]);
        local.ctxState = ctx.state;
      }

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const processFrame = (raw: Float32Array) => {
        if (stopped || !ctx) return;
        local.framesCaptured += 1;
        const { rms, peak } = computeEnergy(raw);
        local.rms = rms;
        local.peak = peak;
        if (rms > local.maxRms) local.maxRms = rms;
        if (peak > local.maxPeak) local.maxPeak = peak;
        if (peak > 0.0001) local.nonZeroFrames += 1;
        if (rms > 0.01 || peak > 0.03) local.speechLikeDetected = true;

        const resampled = resampleFloat32(raw, ctx.sampleRate, LIVE_INPUT_SAMPLE_RATE);
        local.resampledLengthSample = resampled.length;
        const pcm = float32ToInt16Pcm(resampled);
        local.pcmSampleCount = pcm.length;
        let hasPcmNonZero = false;
        for (let i = 0; i < pcm.length; i++) {
          if (pcm[i] !== 0) {
            hasPcmNonZero = true;
            break;
          }
        }
        if (hasPcmNonZero) local.pcmNonZeroFrames += 1;
      };

      let workletOk = false;
      if (ctx.audioWorklet && typeof Blob !== "undefined") {
        try {
          const blob = new Blob([WORKLET_DIAG_SOURCE], { type: "application/javascript" });
          const url = URL.createObjectURL(blob);
          try {
            await ctx.audioWorklet.addModule(url);
          } finally {
            URL.revokeObjectURL(url);
          }
          const node = new AudioWorkletNode(ctx, "lyra-diag-capture");
          node.port.onmessage = (e: MessageEvent<Float32Array>) => {
            if (e.data) processFrame(e.data);
          };
          source.connect(node);
          const mute = ctx.createGain();
          mute.gain.value = 0;
          node.connect(mute);
          mute.connect(ctx.destination);
          cleanupNode = () => {
            node.port.onmessage = null;
            node.disconnect();
            mute.disconnect();
          };
          workletOk = true;
          local.workletUsed = true;
        } catch {
          workletOk = false;
        }
      }

      if (!workletOk) {
        local.scriptProcessorFallback = true;
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        const mute = ctx.createGain();
        mute.gain.value = 0;
        proc.onaudioprocess = (e) => processFrame(e.inputBuffer.getChannelData(0));
        source.connect(proc);
        proc.connect(mute);
        mute.connect(ctx.destination);
        cleanupNode = () => {
          proc.onaudioprocess = null;
          proc.disconnect();
          mute.disconnect();
        };
      }

      const timeBuf = new Float32Array(analyser.fftSize);
      const tickMeter = () => {
        if (stopped) return;
        analyser.getFloatTimeDomainData(timeBuf);
        const { rms, peak } = computeEnergy(timeBuf);
        local.rms = Math.max(local.rms, rms);
        local.peak = Math.max(local.peak, peak);
        setStats({ ...local });
        rafId = window.requestAnimationFrame(tickMeter);
      };
      rafId = window.requestAnimationFrame(tickMeter);

      let remaining = 10;
      timerId = window.setInterval(() => {
        remaining -= 1;
        setSecondsLeft(Math.max(0, remaining));
        if (remaining <= 0) finish();
      }, 1000);
    } catch (err) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      setErrorMsg(msg);
      finish();
    }
  }, []);

  const runLyraPipelineComparison = useCallback(async () => {
    lyraStopRef.current?.();
    setLyraRunning(true);
    setLyraSecondsLeft(10);
    const counters = { frames: 0, nonZeroFrames: 0, maxRms: 0, maxPeak: 0, error: null as string | null };
    setLyraResult({ ...counters });

    let timerId = 0;
    let micHandle: { stop(): void } | null = null;
    let stopped = false;

    const finish = () => {
      if (stopped) return;
      stopped = true;
      window.clearInterval(timerId);
      micHandle?.stop();
      setLyraResult({ ...counters });
      setLyraRunning(false);
      setLyraSecondsLeft(0);
    };
    lyraStopRef.current = finish;

    try {
      micHandle = await startLiveMicStream((base64Pcm16k) => {
        if (stopped) return;
        counters.frames += 1;
        const samples = pcmBase64ToFloat32(base64Pcm16k);
        const { rms, peak } = computeEnergy(samples);
        if (rms > counters.maxRms) counters.maxRms = rms;
        if (peak > counters.maxPeak) counters.maxPeak = peak;
        if (peak > 0.0005) counters.nonZeroFrames += 1;
        if (counters.frames % 5 === 0) setLyraResult({ ...counters });
      }, "diag-compare");

      let remaining = 10;
      timerId = window.setInterval(() => {
        remaining -= 1;
        setLyraSecondsLeft(Math.max(0, remaining));
        if (remaining <= 0) finish();
      }, 1000);
    } catch (err) {
      counters.error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      finish();
    }
  }, []);

  const verdicts = buildVerdicts(stats, completed, errorMsg);
  const meterPercent = Math.min(100, Math.round(stats.rms * 400));

  const copySummary = () => {
    const summary = {
      independentTest: {
        verdicts: verdicts.map((v) => ({ label: v.label, status: v.status, detail: v.detail })),
        stats: {
          permissionState: stats.permissionState,
          deviceLabel: stats.deviceLabel,
          audioInputCount: stats.audioInputCount,
          trackEnabled: stats.trackEnabled,
          trackReadyState: stats.trackReadyState,
          trackSampleRate: stats.trackSampleRate,
          ctxState: stats.ctxState,
          ctxSampleRate: stats.ctxSampleRate,
          stateTransitions: stats.stateTransitions,
          workletUsed: stats.workletUsed,
          scriptProcessorFallback: stats.scriptProcessorFallback,
          framesCaptured: stats.framesCaptured,
          nonZeroFrames: stats.nonZeroFrames,
          pcmNonZeroFrames: stats.pcmNonZeroFrames,
          maxRms: Number(stats.maxRms.toFixed(4)),
          maxPeak: Number(stats.maxPeak.toFixed(4)),
          speechLikeDetected: stats.speechLikeDetected,
        },
        error: errorMsg,
      },
      lyraPipelineComparison: lyraResult,
    };
    void navigator.clipboard.writeText(JSON.stringify(summary, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="lyra-stage min-h-dvh px-4 py-8 text-foreground">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <header className="border-b border-border/60 pb-4">
          <p className="text-xs font-semibold tracking-widest text-accent uppercase">
            Development-Only Hardware Diagnostic (No Gemini / No Audio Saved)
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold">
            LYRA Microphone Diagnostic Bot
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Tests browser microphone permission, MediaStream, AudioContext, AudioWorklet, 16 kHz
            resampling, and Int16 PCM output independently, then compares against{" "}
            <code>live-audio.ts</code>.
          </p>
        </header>

        <section className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={running || lyraRunning}
            onClick={() => void runIndependentTest()}
            className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-black disabled:opacity-50"
          >
            {running
              ? `Listening (${secondsLeft}s)… Speak naturally now`
              : "1. Run 10s Independent Mic Diagnostic"}
          </button>

          <button
            type="button"
            disabled={running || lyraRunning}
            onClick={() => void runLyraPipelineComparison()}
            className="rounded-lg border border-accent/60 px-4 py-2.5 text-sm font-semibold text-accent disabled:opacity-50"
          >
            {lyraRunning
              ? `Testing live-audio.ts (${lyraSecondsLeft}s)… Speak now`
              : "2. Compare with LYRA live-audio.ts (10s)"}
          </button>

          <button
            type="button"
            onClick={copySummary}
            className="rounded-lg border border-border px-3 py-2.5 text-xs text-muted-foreground hover:text-foreground"
          >
            {copied ? "Copied JSON!" : "Copy Diagnostic Summary (JSON)"}
          </button>
        </section>

        <section className="rounded-xl border border-border/70 bg-card/40 p-4">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium">Live Audio-Level Meter</span>
            <span className="text-xs text-muted-foreground">
              {stats.speechLikeDetected
                ? "Speech-like energy detected (energy check only, not STT)"
                : running
                  ? "Waiting for audible speech..."
                  : "Idle"}
            </span>
          </div>
          <div className="mt-2 h-4 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-accent transition-all duration-75"
              style={{ width: `${meterPercent}%` }}
            />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
            <div>RMS: {stats.rms.toFixed(4)}</div>
            <div>Peak: {stats.peak.toFixed(4)}</div>
            <div>Frames: {stats.framesCaptured}</div>
            <div>Non-Zero: {stats.nonZeroFrames}</div>
          </div>
        </section>

        <section className="rounded-xl border border-border/70 bg-card/40 p-4">
          <h2 className="text-sm font-semibold">Diagnostic Verdict</h2>
          <div className="mt-3 divide-y divide-border/50">
            {verdicts.map((item) => (
              <div key={item.key} className="py-2 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <span className="font-mono font-semibold">{item.label}</span>
                  <span
                    className={
                      item.status === "PASS"
                        ? "font-mono font-bold text-emerald-400"
                        : item.status === "FAIL"
                          ? "font-mono font-bold text-rose-400"
                          : "font-mono text-muted-foreground"
                    }
                  >
                    {item.status}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{item.detail}</p>
                {item.recommendation && (
                  <p className="mt-0.5 text-xs text-amber-300">
                    Recommended fix: {item.recommendation}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>

        {lyraResult && (
          <section className="rounded-xl border border-accent/40 bg-card/40 p-4 text-sm">
            <h2 className="font-semibold text-accent">LYRA live-audio.ts Comparison Result</h2>
            {lyraResult.error ? (
              <p className="mt-1 text-rose-400">Error: {lyraResult.error}</p>
            ) : (
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
                <div>Frames: {lyraResult.frames}</div>
                <div>Non-Zero PCM: {lyraResult.nonZeroFrames}</div>
                <div>Max RMS: {lyraResult.maxRms.toFixed(4)}</div>
                <div>Max Peak: {lyraResult.maxPeak.toFixed(4)}</div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
