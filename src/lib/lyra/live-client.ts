import type { LiveServerMessage, Session } from "@google/genai";
import { createGeminiLiveSession, lookupCivicSchemeForLive } from "@/server/live";
import { findLanguage, type Language } from "./languages";
import { recordLyraDiag } from "./diag";
import {
  createLiveAudioPlayer,
  isLiveAudioSupported,
  startLiveMicStream,
  type LiveAudioPlayer,
  type LiveMicStream,
} from "./live-audio";

export interface LiveVoiceCallbacks {
  onStateChange: (state: "connecting" | "listening" | "processing" | "speaking") => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string, languageCode: string) => void;
  onLanguageSwitch: (language: Language) => void;
  onTurnComplete: () => void;
  onFallbackRequired: (reason: string) => void;
}

export interface LiveVoiceController {
  startListening(): Promise<void>;
  stopListening(): void;
  interruptSpeaking(): void;
  isConnected(): boolean;
  close(): void;
}

export function isGeminiLiveSupported(): boolean {
  return isLiveAudioSupported() && typeof WebSocket !== "undefined";
}

/**
 * Manages a bidirectional Gemini Live voice session using a server-minted
 * ephemeral token (`auth_tokens/...`), real-time 16kHz/24kHz PCM streaming,
 * barge-in interruption, and Stage 3 civic tool calling.
 */
export async function connectGeminiLiveVoice(
  options: {
    languageCode: string;
    spokenResponses: boolean;
  },
  callbacks: LiveVoiceCallbacks,
): Promise<LiveVoiceController> {
  if (!isGeminiLiveSupported()) {
    throw new Error("Live audio is not supported in this browser.");
  }

  let activeLanguageCode = options.languageCode;
  let spokenResponses = options.spokenResponses;
  let closed = false;
  let session: Session | null = null;
  let mic: LiveMicStream | null = null;
  let player: LiveAudioPlayer | null = createLiveAudioPlayer();
  let expiresAtMs = 0;

  let currentInput = "";
  let currentOutput = "";
  let pendingCitations: string[] = [];
  let hasReceivedAudioInTurn = false;
  let awaitingToolResponse = false;
  let turnActive = false;
  let framesProduced = 0;
  let framesSent = 0;
  let bytesTransmitted = 0;
  let sendErrors = 0;
  let liveTurnCounter = 0;
  let activeTurnId = "live-0";
  let processingTimer: ReturnType<typeof setTimeout> | null = null;
  let firstServerMessageLogged = false;

  function getWsReadyState(s: Session | null): string {
    if (!s) return "no-session";
    const conn = (s as unknown as { conn?: { ws?: { readyState?: number } } }).conn;
    const state = conn?.ws?.readyState;
    if (state === 0) return "CONNECTING(0)";
    if (state === 1) return "OPEN(1)";
    if (state === 2) return "CLOSING(2)";
    if (state === 3) return "CLOSED(3)";
    return "session-present";
  }

  function clearProcessingTimer() {
    if (processingTimer !== null) {
      clearTimeout(processingTimer);
      processingTimer = null;
    }
  }

  async function openSession(): Promise<Session> {
    const tokenRes = await createGeminiLiveSession({
      data: { languageCode: activeLanguageCode },
    });

    if (!tokenRes.ok) {
      throw new Error(`Ephemeral token unavailable: ${tokenRes.reason}`);
    }

    expiresAtMs = Date.parse(tokenRes.expiresAt);

    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({
      apiKey: tokenRes.token,
      httpOptions: { apiVersion: "v1alpha" },
    });

    firstServerMessageLogged = false;
    recordLyraDiag(activeTurnId, "I.ws-connectStart", {
      model: tokenRes.model,
      lang: activeLanguageCode,
    });
    const connected = await ai.live.connect({
      model: tokenRes.model,
      callbacks: {
        onopen: () => {
          if (closed) return;
          recordLyraDiag(activeTurnId, "I.ws-open", {
            model: tokenRes.model,
            lang: activeLanguageCode,
          });
          console.info(`[LYRA Live] WebSocket open (model=${tokenRes.model}, lang=${activeLanguageCode})`);
        },
        onmessage: (msg: LiveServerMessage) => {
          if (closed) return;
          const msgKeys = Object.keys(msg as unknown as Record<string, unknown>);
          if (!firstServerMessageLogged) {
            firstServerMessageLogged = true;
            recordLyraDiag(activeTurnId, "I.ws-firstServerMessage", { keys: msgKeys });
          }
          if (msg.setupComplete) {
            recordLyraDiag(activeTurnId, "I.ws-setupComplete");
          }
          if (msg.goAway) {
            recordLyraDiag(activeTurnId, "I.ws-goAway", {
              timeLeft: (msg.goAway as { timeLeft?: string }).timeLeft ?? "unknown",
            });
          }
          void handleServerMessage(msg);
        },
        onerror: (event: unknown) => {
          if (closed) return;
          clearProcessingTimer();
          turnActive = false;
          const errObj = event as { message?: string; code?: string | number } | undefined;
          recordLyraDiag(activeTurnId, "I.ws-error", {
            wsState: getWsReadyState(session),
            code: errObj?.code ?? "unknown",
            message: errObj?.message ? String(errObj.message).slice(0, 120) : "WebSocket error",
          });
          console.error("[LYRA Live] WebSocket error:", event);
          callbacks.onFallbackRequired("live-connection-error");
        },
        onclose: (event: unknown) => {
          if (closed) return;
          const closeEvent = event as { code?: number; reason?: string } | undefined;
          recordLyraDiag(activeTurnId, "I.ws-close", {
            code: closeEvent?.code ?? "unknown",
            reason: closeEvent?.reason || "none",
            turnActive,
            framesSent,
          });
          console.warn(
            `[LYRA Live] WebSocket closed (code=${closeEvent?.code ?? "unknown"}, reason=${closeEvent?.reason || "none"})`,
          );
          session = null;
          clearProcessingTimer();
          if (turnActive) {
            turnActive = false;
            callbacks.onFallbackRequired("live-connection-closed");
          }
        },
      },
    });

    return connected;
  }

  async function handleToolCalls(msg: LiveServerMessage) {
    const calls = msg.toolCall?.functionCalls;
    if (!calls || calls.length === 0 || !session) return;

    const functionResponses: Array<{
      id?: string;
      name?: string;
      response: Record<string, unknown>;
    }> = [];

    for (const call of calls) {
      if (call.name === "lookup_civic_scheme") {
        const query =
          typeof call.args?.["query"] === "string" ? call.args["query"] : currentInput;
        try {
          const lookup = await lookupCivicSchemeForLive({ data: { query: query || "scheme" } });
          if (lookup.matched && lookup.citationsText) {
            pendingCitations.push(lookup.citationsText.trim());
          }
          functionResponses.push({
            ...(call.id !== undefined ? { id: call.id } : {}),
            ...(call.name !== undefined ? { name: call.name } : {}),
            response: { result: lookup },
          });
        } catch {
          functionResponses.push({
            ...(call.id !== undefined ? { id: call.id } : {}),
            ...(call.name !== undefined ? { name: call.name } : {}),
            response: { result: { matched: false, evidence: [] } },
          });
        }
      } else if (call.name === "switch_language") {
        const code =
          typeof call.args?.["languageCode"] === "string" ? call.args["languageCode"] : "";
        const nextLang = findLanguage(code);
        if (nextLang) {
          activeLanguageCode = nextLang.code;
          callbacks.onLanguageSwitch(nextLang);
          functionResponses.push({
            ...(call.id !== undefined ? { id: call.id } : {}),
            ...(call.name !== undefined ? { name: call.name } : {}),
            response: { result: { switched: true, languageCode: nextLang.code } },
          });
        } else {
          functionResponses.push({
            ...(call.id !== undefined ? { id: call.id } : {}),
            ...(call.name !== undefined ? { name: call.name } : {}),
            response: { result: { switched: false } },
          });
        }
      }
    }

    if (functionResponses.length > 0 && session && !closed) {
      session.sendToolResponse({ functionResponses });
    }
  }

  async function handleServerMessage(msg: LiveServerMessage) {
    if (msg.toolCall) {
      clearProcessingTimer();
      awaitingToolResponse = true;
      recordLyraDiag(activeTurnId, "K.toolCall-received", {
        names: msg.toolCall.functionCalls?.map((c) => c.name) ?? [],
      });
      console.info(
        `[LYRA Live] Tool call received: ${msg.toolCall.functionCalls?.map((c) => c.name).join(", ") ?? "unknown"}`,
      );
      callbacks.onStateChange("processing");
      await handleToolCalls(msg);
      return;
    }

    const content = msg.serverContent;
    if (!content) return;

    if (content.interrupted) {
      clearProcessingTimer();
      player?.clear();
      hasReceivedAudioInTurn = false;
      currentOutput = "";
      pendingCitations = [];
      callbacks.onStateChange("listening");
      return;
    }

    if (content.inputTranscription?.text) {
      if (!currentInput) {
        recordLyraDiag(activeTurnId, "J.inputTranscription-received", {
          length: content.inputTranscription.text.length,
        });
      }
      currentInput = `${currentInput}${content.inputTranscription.text}`.trim();
      callbacks.onInputTranscript(currentInput);
    }

    if (content.outputTranscription?.text) {
      clearProcessingTimer();
      awaitingToolResponse = false;
      if (!currentOutput) {
        recordLyraDiag(activeTurnId, "K.outputTranscription-received", {
          length: content.outputTranscription.text.length,
        });
      }
      currentOutput = `${currentOutput}${content.outputTranscription.text}`;
      callbacks.onOutputTranscript(currentOutput.trim(), activeLanguageCode);
    }

    if (content.modelTurn?.parts) {
      for (const part of content.modelTurn.parts) {
        if (part.inlineData?.data && part.inlineData.mimeType?.startsWith("audio/pcm")) {
          clearProcessingTimer();
          awaitingToolResponse = false;
          if (spokenResponses) {
            if (!hasReceivedAudioInTurn) {
              hasReceivedAudioInTurn = true;
              recordLyraDiag(activeTurnId, "K.serverAudio-firstChunk");
              callbacks.onStateChange("speaking");
            }
            player?.enqueuePcm24k(part.inlineData.data);
          }
        }
      }
    }

    if (content.turnComplete) {
      clearProcessingTimer();
      // Gemini Live emits an intermediate turnComplete right after toolCall before
      // tool responses are spoken; wait for the post-tool model response turn.
      if (awaitingToolResponse && !hasReceivedAudioInTurn && !currentOutput.trim()) {
        return;
      }
      awaitingToolResponse = false;
      recordLyraDiag(activeTurnId, "L.turnComplete-received", {
        hasAudio: hasReceivedAudioInTurn,
        hasOutput: Boolean(currentOutput.trim()),
        citations: pendingCitations.length,
      });
      console.info(
        `[LYRA Live] turnComplete (hasAudio=${hasReceivedAudioInTurn}, hasOutput=${Boolean(currentOutput.trim())}, citations=${pendingCitations.length})`,
      );
      const citationBlock =
        pendingCitations.length > 0 ? `\n\n${Array.from(new Set(pendingCitations)).join("\n")}` : "";
      if (currentOutput.trim() || citationBlock) {
        callbacks.onOutputTranscript(`${currentOutput.trim()}${citationBlock}`.trim(), activeLanguageCode);
      }
      try {
        await player?.waitUntilDrained();
      } catch (err) {
        console.warn("[LYRA Audio] Playback drain error; completing turn:", err);
      }
      mic?.stop();
      mic = null;
      currentInput = "";
      currentOutput = "";
      pendingCitations = [];
      hasReceivedAudioInTurn = false;
      turnActive = false;
      if (!closed) {
        callbacks.onTurnComplete();
      }
    }
  }

  async function ensureConnected(): Promise<Session> {
    const expired = expiresAtMs > 0 && Date.now() >= expiresAtMs - 15000;
    if (session && !expired) return session;
    if (session) {
      try {
        session.close();
      } catch {
        // ignore close errors
      }
      session = null;
    }
    session = await openSession();
    return session;
  }

  // Establish initial session eagerly during connect
  session = await openSession();

  return {
    async startListening() {
      if (closed) return;
      clearProcessingTimer();
      player?.clear();
      currentInput = "";
      currentOutput = "";
      pendingCitations = [];
      hasReceivedAudioInTurn = false;
      awaitingToolResponse = false;
      framesProduced = 0;
      framesSent = 0;
      bytesTransmitted = 0;
      sendErrors = 0;
      liveTurnCounter += 1;
      activeTurnId = `live-${liveTurnCounter}`;
      turnActive = true;

      recordLyraDiag(activeTurnId, "I.startListening-wsBefore", {
        connected: session !== null,
        wsState: getWsReadyState(session),
      });
      callbacks.onStateChange("connecting");
      const activeSession = await ensureConnected();
      recordLyraDiag(activeTurnId, "I.startListening-wsReady", {
        connected: session !== null,
        wsState: getWsReadyState(activeSession),
      });

      mic?.stop();
      mic = await startLiveMicStream((base64Pcm16k) => {
        framesProduced += 1;
        if (closed || !session) return;
        try {
          activeSession.sendRealtimeInput({
            audio: {
              data: base64Pcm16k,
              mimeType: "audio/pcm;rate=16000",
            },
          });
          framesSent += 1;
          bytesTransmitted += Math.floor((base64Pcm16k.length * 3) / 4);
          if (framesSent === 1) {
            recordLyraDiag(activeTurnId, "H.audioFrame-firstSent", {
              mimeType: "audio/pcm;rate=16000",
              wsState: getWsReadyState(activeSession),
            });
            console.info("[LYRA Live] First audio frame transmitted (audio/pcm;rate=16000).");
          }
        } catch (err) {
          sendErrors += 1;
          console.error("[LYRA Live] Failed to send audio frame:", err);
        }
      }, activeTurnId);

      if (!closed) {
        callbacks.onStateChange("listening");
      }
    },

    stopListening() {
      mic?.stop();
      mic = null;
      recordLyraDiag(activeTurnId, "H.stopListening", {
        framesProduced,
        framesSent,
        bytesTransmitted,
        sendErrors,
        wsState: getWsReadyState(session),
      });
      console.info(
        `[LYRA Live] Stopped listening (produced=${framesProduced}, sent=${framesSent}, bytes=${bytesTransmitted}, errors=${sendErrors}).`,
      );
      if (session && !closed) {
        try {
          session.sendRealtimeInput({ audioStreamEnd: true });
        } catch {
          // ignore
        }
        callbacks.onStateChange("processing");
        clearProcessingTimer();
        processingTimer = setTimeout(() => {
          if (!closed && turnActive) {
            console.warn("[LYRA Live] Processing timed out waiting for turnComplete; returning to idle.");
            turnActive = false;
            callbacks.onTurnComplete();
          }
        }, 15000);
      } else {
        turnActive = false;
        callbacks.onTurnComplete();
      }
    },

    interruptSpeaking() {
      player?.clear();
      hasReceivedAudioInTurn = false;
    },

    isConnected() {
      return !closed && session !== null;
    },

    close() {
      closed = true;
      turnActive = false;
      clearProcessingTimer();
      mic?.stop();
      mic = null;
      player?.close();
      player = null;
      if (session) {
        try {
          session.close();
        } catch {
          // ignore
        }
        session = null;
      }
    },
  };
}
