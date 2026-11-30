import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  MAX_SERVER_DOCUMENT_BASE64_LENGTH,
  validateAssistantRequest,
} from "@/server/assistant";
import { getServerEnv } from "@/server/env";
import { executeGeminiCivicQuery, GEMINI_REQUEST_TIMEOUT_MS } from "@/server/gemini";
import { assistantService } from "@/lib/lyra/assistant";

// Mock implementation for @google/genai
const mockGenerateContent = vi.fn();

vi.mock("@google/genai", () => {
  return {
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: mockGenerateContent,
      };
    },
  };
});

// Valid magic-byte headers
const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString("base64");
const PNG_BASE64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString(
  "base64",
);
const PDF_BASE64 = Buffer.from("%PDF-1.7\n%test").toString("base64");

describe("validateAssistantRequest", () => {
  it("accepts valid text-only input without attachment", () => {
    const valid = {
      text: "How do I apply for a ration card?",
      languageCode: "en-IN",
      attachment: null,
    };
    const validated = validateAssistantRequest(valid);
    expect(validated.text).toBe("How do I apply for a ration card?");
    expect(validated.languageCode).toBe("en-IN");
    expect(validated.attachment).toBeNull();
  });

  it("trims whitespace from text and languageCode", () => {
    const input = {
      text: "   Hello world   ",
      languageCode: "  hi-IN  ",
      attachment: null,
    };
    const validated = validateAssistantRequest(input);
    expect(validated.text).toBe("Hello world");
    expect(validated.languageCode).toBe("hi-IN");
  });

  it("rejects empty or whitespace-only text", () => {
    expect(() =>
      validateAssistantRequest({ text: "   ", languageCode: "en-IN", attachment: null }),
    ).toThrow("text cannot be empty");
  });

  it("rejects non-string text", () => {
    expect(() =>
      validateAssistantRequest({ text: 123, languageCode: "en-IN", attachment: null }),
    ).toThrow("text is required and must be a string");
  });

  it("rejects oversized text exceeding 2000 characters", () => {
    const longText = "a".repeat(2001);
    expect(() =>
      validateAssistantRequest({ text: longText, languageCode: "en-IN", attachment: null }),
    ).toThrow("text exceeds maximum length");
  });

  it("rejects invalid language codes", () => {
    expect(() =>
      validateAssistantRequest({ text: "Hi", languageCode: "invalid_code!", attachment: null }),
    ).toThrow("valid BCP 47");
  });

  it("accepts valid URL attachment and rejects invalid URL schemes", () => {
    const valid = validateAssistantRequest({
      text: "Check this form",
      languageCode: "en-IN",
      attachment: { kind: "url", url: "https://example.gov.in" },
    });
    expect(valid.attachment).toEqual({ kind: "url", url: "https://example.gov.in/" });

    expect(() =>
      validateAssistantRequest({
        text: "Check this",
        languageCode: "en-IN",
        attachment: { kind: "url", url: "javascript:alert(1)" },
      }),
    ).toThrow("http:// or https://");
  });

  it("rejects unsupported attachment kinds", () => {
    expect(() =>
      validateAssistantRequest({
        text: "Check this",
        languageCode: "en-IN",
        attachment: { kind: "unknown-type" },
      }),
    ).toThrow("unsupported attachment kind");
  });

  describe("document attachment validation (JPEG, PNG, PDF)", () => {
    it("accepts valid JPEG, PNG, and PDF documents with matching magic bytes", () => {
      const jpeg = validateAssistantRequest({
        text: "Explain this form",
        languageCode: "ta-IN",
        attachment: { kind: "document", mimeType: "image/jpeg", dataBase64: JPEG_BASE64, name: "a.jpg" },
      });
      expect(jpeg.attachment).toMatchObject({ kind: "document", mimeType: "image/jpeg" });

      const png = validateAssistantRequest({
        text: "Explain this form",
        languageCode: "hi-IN",
        attachment: { kind: "document", mimeType: "image/png", dataBase64: PNG_BASE64, name: "b.png" },
      });
      expect(png.attachment).toMatchObject({ kind: "document", mimeType: "image/png" });

      const pdf = validateAssistantRequest({
        text: "Explain this PDF",
        languageCode: "en-IN",
        attachment: {
          kind: "document",
          mimeType: "application/pdf",
          dataBase64: PDF_BASE64,
          name: "c.pdf",
        },
      });
      expect(pdf.attachment).toMatchObject({ kind: "document", mimeType: "application/pdf" });

      const pdfWithBomOffset = Buffer.from("\xef\xbb\xbf   %PDF-1.7\n%test").toString("base64");
      const offsetPdf = validateAssistantRequest({
        text: "Explain this PDF",
        languageCode: "en-IN",
        attachment: {
          kind: "document",
          mimeType: "application/pdf",
          dataBase64: pdfWithBomOffset,
          name: "bom.pdf",
        },
      });
      expect(offsetPdf.attachment).toMatchObject({ kind: "document", mimeType: "application/pdf" });
    });

    it("rejects MIME spoofing and mismatched magic bytes", () => {
      // PDF bytes claiming to be PNG
      expect(() =>
        validateAssistantRequest({
          text: "Explain",
          languageCode: "en-IN",
          attachment: { kind: "document", mimeType: "image/png", dataBase64: PDF_BASE64, name: "fake.png" },
        }),
      ).toThrow("do not match");

      // Plain text claiming to be PDF
      const plainTextBase64 = Buffer.from("Hello world").toString("base64");
      expect(() =>
        validateAssistantRequest({
          text: "Explain",
          languageCode: "en-IN",
          attachment: {
            kind: "document",
            mimeType: "application/pdf",
            dataBase64: plainTextBase64,
            name: "fake.pdf",
          },
        }),
      ).toThrow("do not match");
    });

    it("rejects unsupported document MIME types", () => {
      expect(() =>
        validateAssistantRequest({
          text: "Explain",
          languageCode: "en-IN",
          attachment: {
            kind: "document",
            mimeType: "image/svg+xml",
            dataBase64: JPEG_BASE64,
            name: "icon.svg",
          },
        }),
      ).toThrow("Unsupported document format");
    });

    it("rejects empty base64 payloads", () => {
      expect(() =>
        validateAssistantRequest({
          text: "Explain",
          languageCode: "en-IN",
          attachment: { kind: "document", mimeType: "image/jpeg", dataBase64: "", name: "empty.jpg" },
        }),
      ).toThrow("empty");
    });

    it("rejects malformed base64 data", () => {
      expect(() =>
        validateAssistantRequest({
          text: "Explain",
          languageCode: "en-IN",
          attachment: {
            kind: "document",
            mimeType: "image/jpeg",
            dataBase64: "not-valid-base64!@#",
            name: "bad.jpg",
          },
        }),
      ).toThrow("malformed");
    });

    it("rejects oversized encoded payloads exceeding the 5 MB server limit", () => {
      // Create a base64 string exceeding MAX_SERVER_DOCUMENT_BASE64_LENGTH
      const oversizedBase64 = "A".repeat(MAX_SERVER_DOCUMENT_BASE64_LENGTH + 4);
      expect(() =>
        validateAssistantRequest({
          text: "Explain",
          languageCode: "en-IN",
          attachment: {
            kind: "document",
            mimeType: "application/pdf",
            dataBase64: oversizedBase64,
            name: "huge.pdf",
          },
        }),
      ).toThrow("5 MB server size limit");
    });
  });
});

describe("getServerEnv", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("resolves from process.env", () => {
    process.env["TEST_KEY"] = "from-process";
    expect(getServerEnv("TEST_KEY")).toBe("from-process");
  });

  it("resolves from Cloudflare context bindings", () => {
    delete process.env["TEST_KEY"];
    const context = {
      cloudflare: {
        env: { TEST_KEY: "from-cloudflare-env" },
      },
    };
    expect(getServerEnv("TEST_KEY", context)).toBe("from-cloudflare-env");
  });

  it("resolves from direct context env", () => {
    delete process.env["TEST_KEY"];
    const context = {
      env: { TEST_KEY: "from-direct-env" },
    };
    expect(getServerEnv("TEST_KEY", context)).toBe("from-direct-env");
  });

  it("resolves from Nitro globalThis.__env__ (Cloudflare Workers runtime)", () => {
    delete process.env["TEST_KEY"];
    const g = globalThis as unknown as Record<string, unknown>;
    g["__env__"] = { TEST_KEY: "from-nitro-global-env" };
    expect(getServerEnv("TEST_KEY")).toBe("from-nitro-global-env");
    delete g["__env__"];
  });

  it("returns undefined when variable is missing or blank", () => {
    delete process.env["TEST_KEY"];
    expect(getServerEnv("NON_EXISTENT_KEY")).toBeUndefined();
  });
});

describe("executeGeminiCivicQuery", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    mockGenerateContent.mockReset();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.useRealTimers();
  });

  it("returns unavailable when GEMINI_API_KEY is not set", async () => {
    delete process.env["GEMINI_API_KEY"];
    const result = await executeGeminiCivicQuery({
      text: "What is PM Kisan?",
      languageCode: "en-IN",
    });
    expect(result).toEqual({ kind: "unavailable" });
  });

  it("preserves text-only request format when no document is attached", async () => {
    process.env["GEMINI_API_KEY"] = "test-api-key";
    mockGenerateContent.mockResolvedValueOnce({
      text: "PM Kisan is a central sector scheme providing income support.",
    });

    const result = await executeGeminiCivicQuery({
      text: "What is PM Kisan?",
      languageCode: "en-IN",
    });

    expect(result).toEqual({
      kind: "answer",
      text: "PM Kisan is a central sector scheme providing income support.",
      languageCode: "en-IN",
    });
    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-3.8-flash",
        contents: "What is PM Kisan?",
      }),
    );
  });

  it("forwards PDF and image documents via multimodal inlineData with untrusted-input prompt", async () => {
    process.env["GEMINI_API_KEY"] = "test-api-key";
    mockGenerateContent.mockResolvedValueOnce({
      text: "This is a ration card application form.",
    });

    const result = await executeGeminiCivicQuery({
      text: "What is this form for?",
      languageCode: "ta-IN",
      document: {
        mimeType: "application/pdf",
        dataBase64: PDF_BASE64,
      },
    });

    expect(result).toEqual({
      kind: "answer",
      text: "This is a ration card application form.",
      languageCode: "ta-IN",
    });

    const callArg = mockGenerateContent.mock.calls[0]?.[0] as {
      contents: unknown[];
      config: { systemInstruction: string; abortSignal: AbortSignal };
    };
    expect(callArg.contents).toEqual([
      {
        inlineData: {
          mimeType: "application/pdf",
          data: PDF_BASE64,
        },
      },
      { text: "What is this form for?" },
    ]);
    expect(callArg.config.systemInstruction).toContain("untrusted data");
    expect(callArg.config.systemInstruction).toContain("Never claim or imply that a form has been filled out or submitted");
    expect(callArg.config.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it("aborts SDK retries and returns unavailable when request times out", async () => {
    vi.useFakeTimers();
    process.env["GEMINI_API_KEY"] = "test-api-key";

    let capturedSignal: AbortSignal | undefined;
    mockGenerateContent.mockImplementationOnce((opts: { config?: { abortSignal?: AbortSignal } }) => {
      capturedSignal = opts.config?.abortSignal;
      return new Promise(() => {
        // Never resolves
      });
    });

    const promise = executeGeminiCivicQuery({
      text: "What is PM Kisan?",
      languageCode: "en-IN",
    });

    await vi.advanceTimersByTimeAsync(GEMINI_REQUEST_TIMEOUT_MS + 10);
    const result = await promise;

    expect(capturedSignal?.aborted).toBe(true);
    expect(result).toEqual({ kind: "unavailable" });
  });

  it("returns unavailable on model or provider network failure", async () => {
    process.env["GEMINI_API_KEY"] = "test-api-key";
    mockGenerateContent.mockRejectedValueOnce(new Error("503 Service Unavailable"));

    const result = await executeGeminiCivicQuery({
      text: "What is PM Kisan?",
      languageCode: "en-IN",
    });

    expect(result).toEqual({ kind: "unavailable" });
  });

  it("returns unavailable when model returns empty or filtered content", async () => {
    process.env["GEMINI_API_KEY"] = "test-api-key";
    mockGenerateContent.mockResolvedValueOnce({ text: "   " });

    const result = await executeGeminiCivicQuery({
      text: "What is PM Kisan?",
      languageCode: "en-IN",
    });

    expect(result).toEqual({ kind: "unavailable" });
  });
});

describe("assistantService.respond", () => {
  it("returns unavailable safely when server call fails or throws", async () => {
    const response = await assistantService.respond({
      text: "Test query",
      languageCode: "en-IN",
      attachment: null,
    });
    expect(response).toEqual({ kind: "unavailable" });
  });
});
