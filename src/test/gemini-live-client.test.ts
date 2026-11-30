import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectGeminiLiveVoice } from "@/lib/lyra/live-client";

const mocks = vi.hoisted(() => ({
  createGeminiLiveSession: vi.fn(),
  lookupCivicSchemeForLive: vi.fn(),
  liveConnect: vi.fn(),
  playerClear: vi.fn(),
  playerEnqueue: vi.fn(),
  playerWaitUntilDrained: vi.fn().mockResolvedValue(undefined),
  playerClose: vi.fn(),
  micStop: vi.fn(),
}));

vi.mock("@/server/live", () => ({
  createGeminiLiveSession: (...args: unknown[]) => mocks.createGeminiLiveSession(...args),
  lookupCivicSchemeForLive: (...args: unknown[]) => mocks.lookupCivicSchemeForLive(...args),
}));

vi.mock("@/lib/lyra/live-audio", () => ({
  isLiveAudioSupported: () => true,
  createLiveAudioPlayer: () => ({
    enqueuePcm24k: mocks.playerEnqueue,
    clear: mocks.playerClear,
    waitUntilDrained: mocks.playerWaitUntilDrained,
    close: mocks.playerClose,
  }),
  startLiveMicStream: vi.fn().mockResolvedValue({ stop: mocks.micStop }),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockClientGenAI {
    live = {
      connect: mocks.liveConnect,
    };
  },
}));

describe("Stage 4: Live Voice Client (Barge-In, Tool Citations, Language Switch, Fallback)", () => {
  let capturedCallbacks: {
    onopen?: () => void;
    onmessage?: (msg: unknown) => void;
    onerror?: () => void;
    onclose?: () => void;
  } = {};

  const mockSession = {
    sendRealtimeInput: vi.fn(),
    sendToolResponse: vi.fn(),
    close: vi.fn(),
  };

  beforeEach(() => {
    (globalThis as unknown as { WebSocket?: unknown }).WebSocket = function MockWS() {};
    mocks.createGeminiLiveSession.mockReset();
    mocks.lookupCivicSchemeForLive.mockReset();
    mocks.liveConnect.mockReset();
    mocks.playerClear.mockReset();
    mocks.playerEnqueue.mockReset();
    mocks.playerClose.mockReset();
    mocks.micStop.mockReset();
    mockSession.sendRealtimeInput.mockReset();
    mockSession.sendToolResponse.mockReset();
    mockSession.close.mockReset();

    mocks.createGeminiLiveSession.mockResolvedValue({
      ok: true,
      token: "auth_tokens/ephemeral-live-test",
      model: "gemini-3.8-live",
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });

    mocks.liveConnect.mockImplementation(async (opts: { callbacks: typeof capturedCallbacks }) => {
      capturedCallbacks = opts.callbacks;
      capturedCallbacks.onopen?.();
      return mockSession;
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("streams mic PCM, plays 24kHz audio, appends civic citations on turnComplete, and switches language", async () => {
    const onStateChange = vi.fn();
    const onInputTranscript = vi.fn();
    const onOutputTranscript = vi.fn();
    const onLanguageSwitch = vi.fn();
    const onTurnComplete = vi.fn();
    const onFallbackRequired = vi.fn();

    const controller = await connectGeminiLiveVoice(
      { languageCode: "en-IN", spokenResponses: true },
      {
        onStateChange,
        onInputTranscript,
        onOutputTranscript,
        onLanguageSwitch,
        onTurnComplete,
        onFallbackRequired,
      },
    );

    await controller.startListening();
    expect(onStateChange).toHaveBeenCalledWith("listening");

    await capturedCallbacks.onmessage?.({
      serverContent: { inputTranscription: { text: "Tell me about PM-KISAN" } },
    });
    expect(onInputTranscript).toHaveBeenCalledWith("Tell me about PM-KISAN");

    mocks.lookupCivicSchemeForLive.mockResolvedValueOnce({
      matched: true,
      hasStaleEvidence: false,
      citationsText:
        "Official sources:\n- Pradhan Mantri Kisan Samman Nidhi (PM-KISAN) — Department of Agriculture & Farmers Welfare (https://pmkisan.gov.in/, last verified 2026-11-30, verified)",
      evidence: [{ id: "pm-kisan", title: "PM-KISAN" }],
    });

    await capturedCallbacks.onmessage?.({
      toolCall: {
        functionCalls: [
          { id: "call-1", name: "lookup_civic_scheme", args: { query: "PM-KISAN" } },
          { id: "call-2", name: "switch_language", args: { languageCode: "ta-IN" } },
        ],
      },
    });

    expect(mocks.lookupCivicSchemeForLive).toHaveBeenCalledWith({ data: { query: "PM-KISAN" } });
    expect(onLanguageSwitch).toHaveBeenCalledWith(expect.objectContaining({ code: "ta-IN" }));
    expect(mockSession.sendToolResponse).toHaveBeenCalled();

    await capturedCallbacks.onmessage?.({
      serverContent: {
        outputTranscription: { text: "PM-KISAN provides ₹6,000 per year." },
        modelTurn: {
          parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "AAAA" } }],
        },
        turnComplete: true,
      },
    });

    expect(mocks.playerEnqueue).toHaveBeenCalledWith("AAAA");
    expect(onOutputTranscript).toHaveBeenLastCalledWith(
      expect.stringContaining("https://pmkisan.gov.in/"),
      "ta-IN",
    );
    expect(onTurnComplete).toHaveBeenCalled();

    await capturedCallbacks.onmessage?.({
      serverContent: { interrupted: true },
    });
    expect(mocks.playerClear).toHaveBeenCalled();
    expect(onStateChange).toHaveBeenCalledWith("listening");

    capturedCallbacks.onerror?.();
    expect(onFallbackRequired).toHaveBeenCalledWith("live-connection-error");

    controller.close();
    expect(mocks.playerClose).toHaveBeenCalled();
  });

  it("throws when ephemeral token cannot be minted so hook falls back to Stage 1-3", async () => {
    mocks.createGeminiLiveSession.mockResolvedValueOnce({
      ok: false,
      reason: "unavailable",
    });

    await expect(
      connectGeminiLiveVoice(
        { languageCode: "en-IN", spokenResponses: true },
        {
          onStateChange: vi.fn(),
          onInputTranscript: vi.fn(),
          onOutputTranscript: vi.fn(),
          onLanguageSwitch: vi.fn(),
          onTurnComplete: vi.fn(),
          onFallbackRequired: vi.fn(),
        },
      ),
    ).rejects.toThrow("Ephemeral token unavailable");
  });

  it("does not cancel processing timeout on non-content server messages and populates diagnostics", async () => {
    vi.useFakeTimers();
    try {
      const onTurnComplete = vi.fn();
      let capturedCallbacks: {
        onmessage?: (msg: Record<string, unknown>) => Promise<void> | void;
      } = {};

      mocks.liveConnect.mockImplementationOnce(
        async (params: { callbacks: typeof capturedCallbacks }) => {
          capturedCallbacks = params.callbacks;
          return {
            sendRealtimeInput: vi.fn(),
            sendToolResponse: vi.fn(),
            close: vi.fn(),
          };
        },
      );

      const controller = await connectGeminiLiveVoice(
        { languageCode: "en-IN", spokenResponses: true },
        {
          onStateChange: vi.fn(),
          onInputTranscript: vi.fn(),
          onOutputTranscript: vi.fn(),
          onLanguageSwitch: vi.fn(),
          onTurnComplete,
          onFallbackRequired: vi.fn(),
        },
      );

      await controller.startListening();
      controller.stopListening();

      // Non-content messages (e.g. sessionResumptionUpdate / voiceActivity) must not clear processingTimer
      await capturedCallbacks.onmessage?.({ setupComplete: {} });
      await capturedCallbacks.onmessage?.({});

      await vi.advanceTimersByTimeAsync(15000);
      expect(onTurnComplete).toHaveBeenCalledTimes(1);

      const diagWindow = window as unknown as {
        __LYRA_DIAG__?: unknown[];
        __LYRA_EXPORT_DIAG__?: () => string;
      };
      expect(Array.isArray(diagWindow.__LYRA_DIAG__)).toBe(true);
      expect(typeof diagWindow.__LYRA_EXPORT_DIAG__?.()).toBe("string");
      controller.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("completes turn even when audio playback drain rejects", async () => {
    const onTurnComplete = vi.fn();
    let capturedCallbacks: {
      onmessage?: (msg: Record<string, unknown>) => Promise<void> | void;
    } = {};

    mocks.liveConnect.mockImplementationOnce(
      async (params: { callbacks: typeof capturedCallbacks }) => {
        capturedCallbacks = params.callbacks;
        return {
          sendRealtimeInput: vi.fn(),
          sendToolResponse: vi.fn(),
          close: vi.fn(),
        };
      },
    );
    mocks.playerWaitUntilDrained.mockRejectedValueOnce(new Error("AudioContext error"));

    const controller = await connectGeminiLiveVoice(
      { languageCode: "en-IN", spokenResponses: true },
      {
        onStateChange: vi.fn(),
        onInputTranscript: vi.fn(),
        onOutputTranscript: vi.fn(),
        onLanguageSwitch: vi.fn(),
        onTurnComplete,
        onFallbackRequired: vi.fn(),
      },
    );

    await controller.startListening();
    await capturedCallbacks.onmessage?.({
      serverContent: {
        outputTranscription: { text: "Response text" },
        turnComplete: true,
      },
    });

    expect(onTurnComplete).toHaveBeenCalledTimes(1);
    controller.close();
  });
});
