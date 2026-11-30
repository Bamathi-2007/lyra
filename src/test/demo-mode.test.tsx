import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LyraScreen } from "@/components/lyra/LyraScreen";
import { retrieveCivicEvidence } from "@/server/civic/retriever";
import { buildDemoAssistantReply, isGeminiConfigured } from "@/server/demo";
import { mintGeminiLiveEphemeralToken } from "@/server/live-token";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  fetchLyraRuntimeMode: vi.fn(async () => "demo" as const),
  respond: vi.fn(),
}));

vi.mock("@/lib/lyra/assistant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lyra/assistant")>();
  return {
    ...actual,
    fetchLyraRuntimeMode: mocks.fetchLyraRuntimeMode,
    assistantService: {
      respond: mocks.respond,
    },
  };
});

vi.mock("@/lib/lyra/speech", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lyra/speech")>();
  return {
    ...actual,
    isSpeechInputSupported: () => true,
    isSpeechOutputSupported: () => false,
    speak: vi.fn(() => ({ done: Promise.resolve(), cancel: vi.fn() })),
    stopSpeaking: vi.fn(),
  };
});

let container: HTMLDivElement;
let root: Root;

describe("Keyless Demo Mode & Live Mode Selection", () => {
  const originalKey = process.env["GEMINI_API_KEY"];

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env["GEMINI_API_KEY"];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    if (originalKey !== undefined) {
      process.env["GEMINI_API_KEY"] = originalKey;
    } else {
      delete process.env["GEMINI_API_KEY"];
    }
  });

  it("detects demo mode when GEMINI_API_KEY is absent and live mode when configured", () => {
    expect(isGeminiConfigured()).toBe(false);
    expect(isGeminiConfigured({ GEMINI_API_KEY: "test-key-value" })).toBe(true);
  });

  it("returns clearly labelled demo responses from verified offline records without fabricated citations", () => {
    const retrieval = retrieveCivicEvidence("Tell me about PM-KISAN");
    const reply = buildDemoAssistantReply({ hasDocument: false, civicRetrieval: retrieval });
    expect(reply.kind).toBe("answer");
    if (reply.kind === "answer") {
      expect(reply.text).toContain("[DEMO MODE");
      expect(reply.text).toContain("PM-KISAN");
      expect(reply.text).toContain("https://pmkisan.gov.in/");
    }

    const docReply = buildDemoAssistantReply({
      hasDocument: true,
      civicRetrieval: retrieveCivicEvidence("unrelated"),
    });
    expect(docReply.kind).toBe("answer");
    if (docReply.kind === "answer") {
      expect(docReply.text).toContain("[DEMO MODE");
      expect(docReply.text).toContain("disabled in demo mode");
      expect(docReply.text).toContain("never submits");
    }
  });

  it("returns missing-key cleanly from Live token minting without GEMINI_API_KEY", async () => {
    const res = await mintGeminiLiveEphemeralToken({ languageCode: "en-IN" });
    expect(res).toEqual({ ok: false, reason: "missing-key" });
  });

  it("loads homepage in demo mode, runs sample interaction, and never exposes API keys", async () => {
    const retrieval = retrieveCivicEvidence("PM-KISAN");
    mocks.respond.mockResolvedValueOnce(
      buildDemoAssistantReply({ hasDocument: false, civicRetrieval: retrieval }),
    );

    await act(async () => {
      root.render(<LyraScreen />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain("DEMO MODE");
    expect(container.textContent).toContain("Gemini Live voice and AI document analysis require GEMINI_API_KEY");
    expect(container.textContent).not.toContain("AIza");

    const sampleBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      /Sample: Tell me about PM-KISAN/i.test(b.textContent ?? ""),
    );
    expect(sampleBtn).toBeTruthy();

    await act(async () => {
      sampleBtn!.click();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain("[DEMO MODE");
    expect(container.textContent).toContain("PM-KISAN");
  });
});
