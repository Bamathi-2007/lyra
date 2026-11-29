import { useCallback, useEffect, useRef, useState } from "react";
import {
  ASSISTANT_NOT_CONNECTED,
  LANGUAGE_NOT_RECOGNISED,
  LANGUAGE_QUESTION,
  assistantService,
} from "@/lib/lyra/assistant";
import type { FormAttachment } from "@/lib/lyra/attachments";
import { DEFAULT_SPEECH_CODE, matchLanguage, type Language } from "@/lib/lyra/languages";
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

  const run = useRef(0);
  const session = useRef<ListeningSession | null>(null);
  const speech = useRef<SpeechHandle | null>(null);
  const languageRef = useRef<Language | null>(null);
  const helpAsked = useRef(false);
  const micReady = useRef(false);
  const stoppedByUser = useRef(false);
  const latest = useRef(options);

  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    setSupport({ input: isSpeechInputSupported(), output: isSpeechOutputSupported() });
    return () => {
      run.current++;
      session.current?.abort();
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

  const startTurn = useCallback(async () => {
    const id = ++run.current;
    const stale = () => id !== run.current;
    setError(null);
    try {
      if (!isSpeechInputSupported()) throw new VoiceError("unsupported");
      if (!micReady.current) {
        setStatus("processing");
        await requestMicrophone();
        if (stale()) return;
        micReady.current = true;
      }

      // At most two rounds: choosing the language, then the request itself.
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
  }, [say]);

  /** The one microphone control: start, stop recording, skip speech or retry. */
  const toggleMicrophone = useCallback(() => {
    if (status === "processing") return;
    if (status === "listening") {
      stoppedByUser.current = true;
      session.current?.stop();
      return;
    }
    if (status === "speaking") {
      speech.current?.cancel();
      return;
    }
    void startTurn();
  }, [status, startTurn]);

  /** Sets the language from settings instead of by voice. */
  const chooseLanguage = useCallback(
    (next: Language) => {
      const id = ++run.current;
      session.current?.abort();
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

  return { status, language, response, heard, error, support, toggleMicrophone, chooseLanguage };
}
