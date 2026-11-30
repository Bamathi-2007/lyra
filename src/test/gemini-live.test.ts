import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGUAGES } from "@/lib/lyra/languages";
import {
  float32ToInt16Pcm,
  int16ToBase64,
  pcmBase64ToFloat32,
  resampleFloat32,
} from "@/lib/lyra/live-audio";
import {
  validateLiveCivicLookupRequest,
  validateLiveSessionRequest,
} from "@/server/live";
import {
  buildLiveSystemInstruction,
  DEFAULT_GEMINI_LIVE_MODEL,
  mintGeminiLiveEphemeralToken,
} from "@/server/live-token";

const mockAuthTokensCreate = vi.fn();

vi.mock("@google/genai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@google/genai")>();
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      authTokens = {
        create: mockAuthTokensCreate,
      };
    },
  };
});

describe("Stage 4: Server Live Ephemeral Token & Validation", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    mockAuthTokensCreate.mockReset();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("validates BCP-47 languageCode for Live session requests", () => {
    expect(validateLiveSessionRequest({ languageCode: "ta-IN" })).toEqual({
      languageCode: "ta-IN",
    });
    expect(() => validateLiveSessionRequest({ languageCode: "bad_lang!" })).toThrow();
    expect(() => validateLiveSessionRequest(null)).toThrow();
  });

  it("validates civic tool lookup requests", () => {
    expect(validateLiveCivicLookupRequest({ query: "  PM-KISAN  " })).toEqual({
      query: "PM-KISAN",
    });
    expect(() => validateLiveCivicLookupRequest({ query: "   " })).toThrow();
  });

  it("includes all 12 configured languages in buildLiveSystemInstruction", () => {
    const instruction = buildLiveSystemInstruction("hi-IN");
    expect(instruction).toContain("Hindi (hi-IN)");
    for (const lang of LANGUAGES) {
      expect(instruction).toContain(lang.code);
    }
    expect(instruction).toContain("lookup_civic_scheme");
    expect(instruction).toContain("switch_language");
  });

  it("returns missing-key gracefully when GEMINI_API_KEY is absent", async () => {
    delete process.env["GEMINI_API_KEY"];
    const res = await mintGeminiLiveEphemeralToken({ languageCode: "en-IN" });
    expect(res).toEqual({ ok: false, reason: "missing-key" });
  });

  it("mints a single-use ephemeral token without exposing GEMINI_API_KEY", async () => {
    process.env["GEMINI_API_KEY"] = "secret-permanent-key";
    mockAuthTokensCreate.mockResolvedValueOnce({
      name: "auth_tokens/ephemeral-12345",
    });

    const res = await mintGeminiLiveEphemeralToken({ languageCode: "ta-IN" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.token).toBe("auth_tokens/ephemeral-12345");
      expect(res.token).not.toContain("secret-permanent-key");
      expect(res.model).toBe(DEFAULT_GEMINI_LIVE_MODEL);
    }

    const callConfig = mockAuthTokensCreate.mock.calls[0]?.[0]?.config;
    expect(callConfig?.uses).toBe(1);
    expect(callConfig?.liveConnectConstraints?.model).toBe("gemini-3.8-live");
  });

  it("handles SDK errors gracefully without throwing", async () => {
    process.env["GEMINI_API_KEY"] = "secret-permanent-key";
    mockAuthTokensCreate.mockRejectedValueOnce(new Error("Quota exceeded"));

    const res = await mintGeminiLiveEphemeralToken({ languageCode: "en-IN" });
    expect(res).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("Stage 4: Real-Time PCM Audio Conversion & Resampling", () => {
  it("converts Float32 <-> Int16 PCM base64 accurately", () => {
    const input = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const pcm = float32ToInt16Pcm(input);
    expect(pcm[0]).toBe(0);
    expect(pcm[3]).toBe(32767);
    expect(pcm[4]).toBe(-32768);

    const b64 = int16ToBase64(pcm);
    const decoded = pcmBase64ToFloat32(b64);
    expect(decoded.length).toBe(input.length);
    expect(decoded[1]).toBeCloseTo(0.5, 3);
    expect(decoded[2]).toBeCloseTo(-0.5, 3);
  });

  it("resamples 48kHz audio down to 16kHz", () => {
    const input48k = new Float32Array(480);
    input48k.fill(0.25);
    const out16k = resampleFloat32(input48k, 48000, 16000);
    expect(out16k.length).toBe(160);
    expect(out16k[0]).toBeCloseTo(0.25, 4);
  });
});
