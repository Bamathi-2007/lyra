import { describe, expect, it } from "vitest";
import { serializeAssistantRequest } from "@/lib/lyra/assistant";
import {
  checkFormImage,
  checkFormUrl,
  MAX_FORM_IMAGE_BYTES,
  readAttachmentAsBase64,
} from "@/lib/lyra/attachments";
import { matchLanguage } from "@/lib/lyra/languages";

describe("matchLanguage", () => {
  it("recognises a spoken language name", () => {
    expect(matchLanguage(["Tamil"])?.code).toBe("ta-IN");
  });
  it("finds the name inside a sentence", () => {
    expect(matchLanguage(["I would like to speak in Hindi please"])?.code).toBe("hi-IN");
  });
  it("recognises a name said in its own script", () => {
    expect(matchLanguage(["தமிழ்"])?.code).toBe("ta-IN");
  });
  it("falls back to a later guess from the recogniser", () => {
    expect(matchLanguage(["tell you", "Telugu"])?.code).toBe("te-IN");
  });
  it("returns nothing when no language is named", () => {
    expect(matchLanguage(["hello there"])).toBeNull();
  });
});

describe("checkFormUrl", () => {
  it("accepts an address without https://", () => {
    expect(checkFormUrl(" example.gov.in/form ")).toEqual({
      ok: true,
      value: "https://example.gov.in/form",
    });
  });
  it("rejects text that is not a web address", () => {
    expect(checkFormUrl("ration card").ok).toBe(false);
    expect(checkFormUrl("").ok).toBe(false);
  });
  it("rejects addresses that are not web pages", () => {
    expect(checkFormUrl("javascript:alert(1)").ok).toBe(false);
  });
});

describe("checkFormImage (JPEG, PNG, PDF validation)", () => {
  it("accepts JPEG, PNG, and PDF files up to 5 MB", () => {
    expect(checkFormImage({ type: "image/jpeg", size: MAX_FORM_IMAGE_BYTES }).ok).toBe(true);
    expect(checkFormImage({ type: "image/png", size: 1024 }).ok).toBe(true);
    expect(checkFormImage({ type: "application/pdf", size: 2048 }).ok).toBe(true);
  });

  it("rejects files exceeding 5 MB and empty files", () => {
    expect(checkFormImage({ type: "image/jpeg", size: MAX_FORM_IMAGE_BYTES + 1 }).ok).toBe(false);
    expect(checkFormImage({ type: "application/pdf", size: MAX_FORM_IMAGE_BYTES + 1 }).ok).toBe(
      false,
    );
    expect(checkFormImage({ type: "image/png", size: 0 }).ok).toBe(false);
  });

  it("rejects SVG, WebP, executables, and unsupported formats", () => {
    expect(checkFormImage({ type: "image/svg+xml", size: 512 }).ok).toBe(false);
    expect(checkFormImage({ type: "image/webp", size: 512 }).ok).toBe(false);
    expect(checkFormImage({ type: "application/x-msdownload", size: 512 }).ok).toBe(false);
    expect(checkFormImage({ type: "text/plain", size: 512 }).ok).toBe(false);
  });
});

describe("readAttachmentAsBase64", () => {
  it("encodes valid file bytes as base64", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
    const mockFile = {
      type: "application/pdf",
      size: bytes.byteLength,
      arrayBuffer: async () => bytes.buffer,
    };
    const result = await readAttachmentAsBase64(mockFile);
    expect(result).toEqual({
      ok: true,
      value: Buffer.from(bytes).toString("base64"),
    });
  });

  it("handles file-read failures gracefully", async () => {
    const failingFile = {
      type: "image/png",
      size: 128,
      arrayBuffer: async () => {
        throw new Error("Disk read error");
      },
    };
    const result = await readAttachmentAsBase64(failingFile);
    expect(result.ok).toBe(false);
  });

  it("rejects when actual buffer exceeds 5 MB (no silent truncation)", async () => {
    const oversized = new Uint8Array(MAX_FORM_IMAGE_BYTES + 1);
    const lyingFile = {
      type: "image/jpeg",
      size: 100,
      arrayBuffer: async () => oversized.buffer,
    };
    const result = await readAttachmentAsBase64(lyingFile);
    expect(result.ok).toBe(false);
  });
});

describe("serializeAssistantRequest", () => {
  it("keeps no-attachment requests compatible", async () => {
    const result = await serializeAssistantRequest({
      text: "What schemes are available?",
      languageCode: "en-IN",
      attachment: null,
    });
    expect(result).toEqual({
      ok: true,
      value: {
        text: "What schemes are available?",
        languageCode: "en-IN",
        attachment: null,
      },
    });
  });

  it("keeps URL attachments compatible", async () => {
    const result = await serializeAssistantRequest({
      text: "Explain this portal",
      languageCode: "hi-IN",
      attachment: { kind: "url", url: "https://myscheme.gov.in/" },
    });
    expect(result).toEqual({
      ok: true,
      value: {
        text: "Explain this portal",
        languageCode: "hi-IN",
        attachment: { kind: "url", url: "https://myscheme.gov.in/" },
      },
    });
  });

  it("serializes image/PDF files to document payload without blob preview URL", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const file = new File([bytes], "form.jpg", { type: "image/jpeg" });
    // Ensure arrayBuffer is available in jsdom
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => bytes.buffer,
    });

    const result = await serializeAssistantRequest({
      text: "Help me fill this form",
      languageCode: "ta-IN",
      attachment: {
        kind: "image",
        file,
        previewUrl: "blob:http://localhost:5173/123456",
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.attachment).toEqual({
        kind: "document",
        mimeType: "image/jpeg",
        dataBase64: Buffer.from(bytes).toString("base64"),
        name: "form.jpg",
      });
      expect(JSON.stringify(result.value)).not.toContain("blob:");
    }
  });
});
