import { useCallback, useEffect, useRef, useState } from "react";
import {
  ASSISTANT_NOT_CONNECTED,
  LANGUAGE_NOT_RECOGNISED,
  LANGUAGE_QUESTION,
  assistantService,
  fetchLyraRuntimeMode,
  type LyraRuntimeMode,
} from "@/lib/lyra/assistant";
import type { FormAttachment } from "@/lib/lyra/attachments";
import { DEFAULT_SPEECH_CODE, matchLanguage, type Language } from "@/lib/lyra/languages";
import {
  connectGeminiLiveVoice,
  isGeminiLiveSupported,
  type LiveVoiceController,
} from "@/lib/lyra/live-client";
import { recordLyraDiag } from "@/lib/lyra/diag";
import {
  VoiceError,
  isSpeechInputSupported,
  isSpeechOutputSupported,
  listen,
  requestMicrophone,
  speak,
  stopSpeaking,
  type ListeningSession,
  type SpeechHandle,
  type VoiceErrorCode,
} from "@/lib/lyra/speech";

export type VoiceStatus = "idle" | "listening" | "processing" | "speaking" | "error";

export interface VoicePreferences {
  spokenResponses: boolean;
  slowSpeech: boolean;
}

export interface LyraResponse {
  text: string;
  languageCode: string;
}

export interface VoiceSupport {
  input: boolean;
  output: boolean;
}

export function useLyraConversation(options: {
  preferences: VoicePreferences;
  attachment: FormAttachment | null;
}) {
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [language, setLanguage] = useState<Language | null>(null);
  const [response, setResponse] = useState<LyraResponse | null>(null);
  const [heard, setHeard] = useState<string | null>(null);
  const [error, setError] = useState<VoiceErrorCode | null>(null);
  const [support, setSupport] = useState<VoiceSupport | null>(null);
  const [mode, setMode] = useState<LyraRuntimeMode | null>(null);

  const run = useRef(0);
  const liveGen = useRef(0);
  const session = useRef<ListeningSession | null>(null);
  const speech = useRef<SpeechHandle | null>(null);
  const liveRef = useRef<LiveVoiceController | null>(null);
  const liveActiveTurn = useRef(false);
  const languageRef = useRef<Language | null>(null);
  const helpAsked = useRef(false);
  const micReady = useRef(false);
  const stoppedByUser = useRef(false);
  const latest = useRef(options);

  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    setSupport({
      input: isSpeechInputSupported() || isGeminiLiveSupported(),
      output: isSpeechOutputSupported() || isGeminiLiveSupported(),
    });
    void fetchLyraRuntimeMode()
      .then((nextMode) => setMode(nextMode))
      .catch(() => setMode(null));
    return () => {
      run.current++;
      liveGen.current++;
      session.current?.abort();
      liveRef.current?.close();
      liveRef.current = null;
      stopSpeaking();
    };
  }, []);

  const say = useCallback(async (text: string, languageCode: string) => {
    setResponse({ text, languageCode });
    const { preferences } = latest.current;
    if (!preferences.spokenResponses || !isSpeechOutputSupported()) return;
    setStatus("speaking");
    const handle = speak(text, { lang: languageCode, rate: preferences.slowSpeech ? 0.8 : 1 });
    speech.current = handle;
    await handle.done;
    if (speech.current === handle) speech.current = null;
  }, []);

  const startLiveTurn = useCallback(
    async (id: number, currentLang: Language): Promise<boolean> => {
      const stale = () => id !== run.current;
      if (!isGeminiLiveSupported()) return false;

      try {
        setStatus("processing");
        if (!liveRef.current || !liveRef.current.isConnected()) {
          const gen = ++liveGen.current;
          const liveStale = () => gen !== liveGen.current;
          liveRef.current?.close();
          liveRef.current = await connectGeminiLiveVoice(
            {
              languageCode: currentLang.code,
              spokenResponses: latest.current.preferences.spokenResponses,
            },
            {
              onStateChange: (nextState) => {
                if (liveStale()) return;
                const mapped = nextState === "connecting" ? "processing" : nextState;
                recordLyraDiag(`ui-${run.current}`, "M.stateChange", { nextState: mapped });
                setStatus(mapped);
              },
              onInputTranscript: (text) => {
                if (!liveStale() && text) setHeard(text);
              },
              onOutputTranscript: (text, langCode) => {
                if (!liveStale() && text) setResponse({ text, languageCode: langCode });
              },
              onLanguageSwitch: (nextLang) => {
                if (liveStale()) return;
                languageRef.current = nextLang;
                setLanguage(nextLang);
              },
              onTurnComplete: () => {
                if (liveStale()) return;
                liveActiveTurn.current = false;
                recordLyraDiag(`ui-${run.current}`, "M.turnComplete-idle");
                setStatus("idle");
              },
              onFallbackRequired: (reason) => {
                if (liveStale()) return;
                liveActiveTurn.current = false;
                recordLyraDiag(`ui-${run.current}`, "M.fallback-idle", { reason });
                liveRef.current?.close();
                liveRef.current = null;
                setStatus("idle");
              },
            },
          );
        }

        if (stale()) {
          liveGen.current++;
          liveRef.current?.close();
          liveRef.current = null;
          return true;
        }
        setHeard(null);
        liveActiveTurn.current = true;
        await liveRef.current.startListening();
        if (stale()) {
          liveGen.current++;
          liveRef.current?.close();
          liveRef.current = null;
        }
        return true;
      } catch (caught) {
        console.error("[LYRA Live] Live turn failed; falling back if available:", caught);
        liveActiveTurn.current = false;
        liveRef.current?.close();
        liveRef.current = null;
        if (caught instanceof DOMException) {
          if (caught.name === "NotAllowedError" || caught.name === "SecurityError") {
            throw new VoiceError("permission-denied");
          }
          if (caught.name === "NotFoundError" || caught.name === "OverconstrainedError") {
            throw new VoiceError("no-microphone");
          }
        }
        return false;
      }
    },
    [],
  );

  const startTurn = useCallback(async () => {
    const id = ++run.current;
    const stale = () => id !== run.current;
    setError(null);
    liveActiveTurn.current = false;

    try {
      const canUseLive = mode !== "demo" && isGeminiLiveSupported();
      const canUseBrowserSpeech = isSpeechInputSupported();
      if (!canUseLive && !canUseBrowserSpeech) throw new VoiceError("unsupported");

      if (!micReady.current) {
        setStatus("processing");
        await requestMicrophone();
        if (stale()) return;
        micReady.current = true;
      }

      // If language is already chosen and no document attachment requires Stage 2's
      // binary upload path, prefer real-time Gemini Live bidirectional voice.
      const currentAttachment = latest.current.attachment;
      const isDocumentAttached =
        currentAttachment?.kind === "image" || currentAttachment?.kind === "pdf";

      if (languageRef.current && !isDocumentAttached && canUseLive) {
        const startedLive = await startLiveTurn(id, languageRef.current);
        if (startedLive) return;
      }

      if (!canUseBrowserSpeech) {
        throw new VoiceError("unsupported");
      }

      // Stage 1-3 fallback & document-attachment path (also used for initial voice language selection)
      for (let round = 0; round < 2; round++) {
        const current = languageRef.current;
        if (!current) {
          await say(LANGUAGE_QUESTION, DEFAULT_SPEECH_CODE);
        } else if (!helpAsked.current) {
          helpAsked.current = true;
          await say(current.helpPrompt, current.code);
        }
        if (stale()) return;

        stoppedByUser.current = false;
        setStatus("listening");
        const listening = listen({
          lang: current?.code ?? DEFAULT_SPEECH_CODE,
          onSpeechEnd: () => {
            if (!stale()) setStatus("processing");
          },
        });
        session.current = listening;
        let alternatives: string[];
        try {
          alternatives = await listening.result;
        } finally {
          if (session.current === listening) session.current = null;
        }
        if (stale()) return;
        setStatus("processing");
        const spoken = alternatives[0] ?? "";
        setHeard(spoken);

        if (!current) {
          const match = matchLanguage(alternatives);
          if (!match) {
            await say(LANGUAGE_NOT_RECOGNISED, DEFAULT_SPEECH_CODE);
            if (!stale()) setStatus("idle");
            return;
          }
          languageRef.current = match;
          setLanguage(match);
          helpAsked.current = true;
          await say(`${match.acknowledgement} ${match.helpPrompt}`, match.code);
          if (stale()) return;
          if (!isDocumentAttached && canUseLive) {
            const startedLive = await startLiveTurn(id, match);
            if (startedLive) return;
          }
          continue;
        }

        const reply = await assistantService.respond({
          text: spoken,
          languageCode: current.code,
          attachment: latest.current.attachment,
        });
        if (stale()) return;
        if (reply.kind === "answer") await say(reply.text, reply.languageCode);
        else await say(ASSISTANT_NOT_CONNECTED, DEFAULT_SPEECH_CODE);
        break;
      }
      if (!stale()) setStatus("idle");
    } catch (caught) {
      if (stale()) return;
      const code = caught instanceof VoiceError ? caught.code : "unknown";
      if (code === "aborted" || (code === "no-speech" && stoppedByUser.current)) {
        setStatus("idle");
        return;
      }
      setError(code);
      setStatus("error");
    }
  }, [say, startLiveTurn]);

  /** The one microphone control: start, stop recording, barge-in/skip speech or retry. */
  const toggleMicrophone = useCallback(() => {
    const turnId = `ui-${run.current}`;
    recordLyraDiag(turnId, "A.micClick", {
      statusBefore: status,
      hasLanguage: Boolean(languageRef.current),
      liveActive: liveActiveTurn.current,
    });
    if (status === "processing") {
      recordLyraDiag(turnId, "B.micClick-ignored-processing", { status });
      return;
    }
    if (status === "listening") {
      if (liveActiveTurn.current && liveRef.current) {
        liveRef.current.stopListening();
        return;
      }
      stoppedByUser.current = true;
      session.current?.stop();
      return;
    }
    if (status === "speaking") {
      if (liveActiveTurn.current && liveRef.current) {
        liveRef.current.interruptSpeaking();
        setHeard(null);
        void liveRef.current.startListening().catch(() => {
          liveActiveTurn.current = false;
          setStatus("idle");
        });
        return;
      }
      speech.current?.cancel();
      return;
    }
    void startTurn();
  }, [status, startTurn]);

  /** Sets the language from settings instead of by voice. */
  const chooseLanguage = useCallback(
    (next: Language) => {
      const id = ++run.current;
      liveGen.current++;
      session.current?.abort();
      liveRef.current?.close();
      liveRef.current = null;
      liveActiveTurn.current = false;
      speech.current?.cancel();
      languageRef.current = next;
      helpAsked.current = true;
      setLanguage(next);
      setError(null);
      setHeard(null);
      void say(`${next.acknowledgement} ${next.helpPrompt}`, next.code).then(() => {
        if (id === run.current) setStatus("idle");
      });
    },
    [say],
  );

  const runSampleQuery = useCallback(
    async (sampleText: string) => {
      const id = ++run.current;
      liveGen.current++;
      session.current?.abort();
      liveRef.current?.close();
      liveRef.current = null;
      liveActiveTurn.current = false;
      speech.current?.cancel();
      setError(null);
      setHeard(sampleText);
      setStatus("processing");
      const reply = await assistantService.respond({
        text: sampleText,
        languageCode: languageRef.current?.code ?? DEFAULT_SPEECH_CODE,
        attachment: latest.current.attachment,
      });
      if (id !== run.current) return;
      if (reply.kind === "answer") {
        await say(reply.text, reply.languageCode);
      } else {
        await say(ASSISTANT_NOT_CONNECTED, DEFAULT_SPEECH_CODE);
      }
      if (id === run.current) setStatus("idle");
    },
    [say],
  );

  return {
    status,
    language,
    response,
    heard,
    error,
    support,
    mode,
    toggleMicrophone,
    chooseLanguage,
    runSampleQuery,
  };
}
