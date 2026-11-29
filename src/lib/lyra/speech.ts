/**
 * Provisional voice layer: the browser's own speech recognition and speech
 * synthesis. To move to a real speech-to-text or text-to-speech service, keep
 * the exported function signatures and replace the bodies.
 * Browser-only: call these from event handlers or effects, never during render.
 */

export type VoiceErrorCode =
  | "unsupported"
  | "permission-denied"
  | "no-microphone"
  | "no-speech"
  | "network"
  | "aborted"
  | "unknown";

export class VoiceError extends Error {
  readonly code: VoiceErrorCode;
  constructor(code: VoiceErrorCode) {
    super(code);
    this.name = "VoiceError";
    this.code = code;
  }
}

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  readonly length: number;
  readonly isFinal: boolean;
  [index: number]: RecognitionAlternative | undefined;
}
interface RecognitionEvent {
  results: { readonly length: number; [index: number]: RecognitionResult | undefined };
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onspeechend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function isSpeechInputSupported(): boolean {
  return recognitionConstructor() !== null;
}

export function isSpeechOutputSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/** Asks the browser for microphone access and releases the microphone again. */
export async function requestMicrophone(): Promise<void> {
  const devices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (!devices?.getUserMedia) return;
  try {
    const stream = await devices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new VoiceError("permission-denied");
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
      throw new VoiceError("no-microphone");
    }
    throw new VoiceError("unknown");
  }
}

function recognitionError(code: string): VoiceError {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return new VoiceError("permission-denied");
    case "audio-capture":
      return new VoiceError("no-microphone");
    case "no-speech":
      return new VoiceError("no-speech");
    case "network":
      return new VoiceError("network");
    case "aborted":
      return new VoiceError("aborted");
    default:
      return new VoiceError("unknown");
  }
}

export interface ListeningSession {
  /** What was heard, best guess first. Rejects with a VoiceError. */
  result: Promise<string[]>;
  /** Stop recording and keep what was heard so far. */
  stop(): void;
  /** Stop recording and discard it. */
  abort(): void;
}

export function listen(options: { lang: string; onSpeechEnd?: () => void }): ListeningSession {
  const Constructor = recognitionConstructor();
  if (!Constructor) {
    return {
      result: Promise.reject(new VoiceError("unsupported")),
      stop: () => {},
      abort: () => {},
    };
  }
  const recognition = new Constructor();
  recognition.lang = options.lang;
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 3;

  const result = new Promise<string[]>((resolve, reject) => {
    const heard: string[] = [];
    let failure: VoiceError | null = null;
    recognition.onresult = (event) => {
      for (let i = 0; i < event.results.length; i++) {
        const item = event.results[i];
        if (!item?.isFinal) continue;
        for (let j = 0; j < item.length; j++) {
          const transcript = item[j]?.transcript.trim();
          if (transcript) heard.push(transcript);
        }
      }
    };
    recognition.onspeechend = () => options.onSpeechEnd?.();
    recognition.onerror = (event) => {
      failure = recognitionError(event.error);
    };
    recognition.onend = () => {
      if (heard.length > 0) resolve(heard);
      else reject(failure ?? new VoiceError("no-speech"));
    };
    try {
      recognition.start();
    } catch {
      reject(new VoiceError("unknown"));
    }
  });

  return {
    result,
    stop: () => recognition.stop(),
    abort: () => recognition.abort(),
  };
}

export interface SpeechHandle {
  /** Settles when speaking ends, fails or is cancelled. */
  done: Promise<void>;
  cancel(): void;
}

export function speak(text: string, options: { lang: string; rate: number }): SpeechHandle {
  if (!isSpeechOutputSupported()) return { done: Promise.resolve(), cancel: () => {} };
  const synth = window.speechSynthesis;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = options.lang;
  utterance.rate = options.rate;
  const wanted = options.lang.toLowerCase();
  const voices = synth.getVoices().map((voice) => ({
    voice,
    lang: voice.lang.replace("_", "-").toLowerCase(),
  }));
  const voice =
    voices.find((entry) => entry.lang === wanted) ??
    voices.find((entry) => entry.lang.startsWith(wanted.slice(0, 2)));
  if (voice) utterance.voice = voice.voice;

  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  // Some browsers never report the end of speech; don't leave the screen stuck.
  const timer = window.setTimeout(finish, Math.max(4000, text.length * 150));
  const settle = () => {
    window.clearTimeout(timer);
    finish();
  };
  utterance.onend = settle;
  utterance.onerror = settle;
  synth.speak(utterance);
  return {
    done,
    cancel: () => {
      synth.cancel();
      settle();
    },
  };
}

export function stopSpeaking(): void {
  if (isSpeechOutputSupported()) window.speechSynthesis.cancel();
}
