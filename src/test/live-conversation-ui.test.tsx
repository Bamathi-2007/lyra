import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LyraScreen } from "@/components/lyra/LyraScreen";
import { useLyraConversation } from "@/hooks/use-lyra-conversation";
import { LANGUAGES } from "@/lib/lyra/languages";
import type { LiveVoiceCallbacks, LiveVoiceController } from "@/lib/lyra/live-client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  connectGeminiLiveVoice: vi.fn(),
  isGeminiLiveSupported: vi.fn(() => true),
  requestMicrophone: vi.fn(async () => {}),
  speak: vi.fn(() => ({ done: Promise.resolve(), cancel: vi.fn() })),
  stopSpeaking: vi.fn(),
  listen: vi.fn(),
}));

vi.mock("@/lib/lyra/live-client", () => ({
  connectGeminiLiveVoice: mocks.connectGeminiLiveVoice,
  isGeminiLiveSupported: mocks.isGeminiLiveSupported,
}));

vi.mock("@/lib/lyra/speech", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lyra/speech")>();
  return {
    ...actual,
    isSpeechInputSupported: () => true,
    isSpeechOutputSupported: () => true,
    requestMicrophone: mocks.requestMicrophone,
    speak: mocks.speak,
    stopSpeaking: mocks.stopSpeaking,
    listen: mocks.listen,
  };
});

let container: HTMLDivElement;
let root: Root;

function findButtonByText(pattern: RegExp): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll("button")).find((b) =>
    pattern.test(b.textContent ?? "") || pattern.test(b.getAttribute("aria-label") ?? ""),
  );
  if (!btn) throw new Error(`Button matching ${pattern} not found`);
  return btn;
}

describe("Stage 4: Live Voice UI & Consecutive-Turn Lifecycle", () => {
  let capturedCallbacks: LiveVoiceCallbacks | null = null;
  let connected = true;
  let startListeningCount = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    capturedCallbacks = null;
    connected = true;
    startListeningCount = 0;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    mocks.connectGeminiLiveVoice.mockImplementation(
      async (_opts: unknown, callbacks: LiveVoiceCallbacks): Promise<LiveVoiceController> => {
        capturedCallbacks = callbacks;
        return {
          startListening: vi.fn(async () => {
            startListeningCount += 1;
            callbacks.onStateChange("listening");
          }),
          stopListening: vi.fn(() => {
            callbacks.onStateChange("processing");
          }),
          interruptSpeaking: vi.fn(),
          isConnected: () => connected,
          close: vi.fn(() => {
            connected = false;
          }),
        };
      },
    );
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  async function flush() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it("updates visible user/assistant text across 3 consecutive turns after voice language selection", async () => {
    mocks.listen.mockReturnValueOnce({
      result: Promise.resolve(["English"]),
      stop: vi.fn(),
      abort: vi.fn(),
    });

    await act(async () => {
      root.render(<LyraScreen />);
    });

    // Turn 0: choose English by voice -> Live session starts listening for Question 1
    await act(async () => {
      findButtonByText(/Start speaking/i).click();
    });
    await flush();
    expect(container.textContent).toContain("You chose English");
    expect(startListeningCount).toBe(1);

    // Question 1
    await act(async () => {
      capturedCallbacks?.onInputTranscript("Tell me about PM-KISAN scheme.");
      capturedCallbacks?.onStateChange("speaking");
      capturedCallbacks?.onOutputTranscript("PM-KISAN provides ₹6,000 per year.", "en-IN");
    });
    expect(container.textContent).toContain("Tell me about PM-KISAN scheme.");
    expect(container.textContent).toContain("PM-KISAN provides ₹6,000 per year.");
    expect(container.textContent).not.toContain("You chose English");

    await act(async () => {
      capturedCallbacks?.onTurnComplete();
    });
    expect(findButtonByText(/Start speaking/i)).toBeTruthy();

    // Question 2 (reuses connected Live session; must NOT drop callbacks as stale!)
    await act(async () => {
      findButtonByText(/Start speaking/i).click();
    });
    await flush();
    expect(startListeningCount).toBe(2);

    await act(async () => {
      capturedCallbacks?.onInputTranscript("What documents are needed?");
      capturedCallbacks?.onOutputTranscript("You need Aadhaar and land records.", "en-IN");
      capturedCallbacks?.onTurnComplete();
    });
    expect(container.textContent).toContain("What documents are needed?");
    expect(container.textContent).toContain("You need Aadhaar and land records.");
    expect(findButtonByText(/Start speaking/i)).toBeTruthy();

    // Question 3 (text-only without audio also returns to ready)
    await act(async () => {
      findButtonByText(/Start speaking/i).click();
    });
    await flush();
    expect(startListeningCount).toBe(3);

    await act(async () => {
      capturedCallbacks?.onInputTranscript("How do I apply?");
      capturedCallbacks?.onOutputTranscript("Apply on pmkisan.gov.in.", "en-IN");
      capturedCallbacks?.onTurnComplete();
    });
    expect(container.textContent).toContain("Apply on pmkisan.gov.in.");
    expect(findButtonByText(/Start speaking/i)).toBeTruthy();
    expect(mocks.connectGeminiLiveVoice).toHaveBeenCalledTimes(1);
  });

  it("ignores late events from a previous Live session after language switch and recovers on fallback", async () => {
    let hookState: ReturnType<typeof useLyraConversation> | null = null;
    function Harness() {
      hookState = useLyraConversation({
        preferences: { spokenResponses: true, slowSpeech: false },
        attachment: null,
      });
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });

    const english = LANGUAGES.find((l) => l.code === "en-IN")!;
    const tamil = LANGUAGES.find((l) => l.code === "ta-IN")!;

    await act(async () => {
      hookState!.chooseLanguage(english);
    });
    await flush();

    await act(async () => {
      hookState!.toggleMicrophone();
    });
    await flush();
    expect(startListeningCount).toBe(1);
    const oldCallbacks = capturedCallbacks;

    // Switch language -> invalidates old Live session generation
    await act(async () => {
      hookState!.chooseLanguage(tamil);
    });
    await flush();

    await act(async () => {
      oldCallbacks?.onInputTranscript("Stale English transcript");
      oldCallbacks?.onOutputTranscript("Stale English response", "en-IN");
    });
    expect(hookState!.heard).toBeNull();
    expect(hookState!.response?.text).not.toContain("Stale English response");

    // Start new Tamil Live session and verify fallback recovery returns status to idle
    connected = true;
    await act(async () => {
      hookState!.toggleMicrophone();
    });
    await flush();
    expect(startListeningCount).toBe(2);

    await act(async () => {
      capturedCallbacks?.onFallbackRequired("live-connection-closed");
    });
    expect(hookState!.status).toBe("idle");
  });
});
