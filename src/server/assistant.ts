import { createServerFn } from "@tanstack/react-start";
import type { AssistantReply, LyraRuntimeMode, SerializedAssistantRequest } from "@/lib/lyra/assistant";
import {
  isSupportedDocumentMimeType,
  type SupportedDocumentMimeType,
} from "@/lib/lyra/attachments";
import { retrieveCivicEvidence } from "./civic/retriever";
import { buildDemoAssistantReply, isGeminiConfigured } from "./demo";
import { executeGeminiCivicQuery } from "./gemini";

const MAX_TEXT_LENGTH = 2000;
const BCP47_REGEX = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

/**
 * Conservative 5 MB decoded limit for Cloudflare Workers isolate memory safety
 * (JSON + base64 RPC overhead is ~2-3x raw size).
 */
export const MAX_SERVER_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const MAX_SERVER_DOCUMENT_BASE64_LENGTH = Math.ceil(MAX_SERVER_DOCUMENT_BYTES / 3) * 4;

const STRICT_BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

// In-memory sliding-window rate limiter (30 requests per minute)
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 30;
const requestTimestamps: number[] = [];

function checkRateLimit(): boolean {
  const now = Date.now();
  while (requestTimestamps.length > 0 && requestTimestamps[0]! < now - RATE_LIMIT_WINDOW_MS) {
    requestTimestamps.shift();
  }
  if (requestTimestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    return false;
  }
  requestTimestamps.push(now);
  return true;
}

function decodeBase64Prefix(base64: string, charCount = 12): Uint8Array {
  const slice = base64.slice(0, Math.min(charCount, base64.length));
  const binary = atob(slice);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function matchesMagicBytes(mimeType: SupportedDocumentMimeType, bytes: Uint8Array): boolean {
  switch (mimeType) {
    case "image/jpeg":
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/png":
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    case "application/pdf": {
      // PDF spec allows %PDF- within the first 1024 bytes (e.g., leading BOM/whitespace)
      const limit = Math.min(bytes.length, 1024) - 5;
      for (let i = 0; i <= limit; i++) {
        if (
          bytes[i] === 0x25 &&
          bytes[i + 1] === 0x50 &&
          bytes[i + 2] === 0x44 &&
          bytes[i + 3] === 0x46 &&
          bytes[i + 4] === 0x2d
        ) {
          return true;
        }
      }
      return false;
    }
  }
}

function validateDocumentAttachment(att: Record<string, unknown>): {
  kind: "document";
  mimeType: SupportedDocumentMimeType;
  dataBase64: string;
  name: string;
} {
  const rawMime = att["mimeType"];
  const rawBase64 = att["dataBase64"];
  const rawName = att["name"];

  if (typeof rawMime !== "string" || !isSupportedDocumentMimeType(rawMime)) {
    throw new Error("Unsupported document format. Please upload a JPG, PNG, or PDF file.");
  }
  const mimeType = rawMime.trim().toLowerCase() as SupportedDocumentMimeType;

  if (typeof rawName !== "string") {
    throw new Error("Invalid document request.");
  }

  if (typeof rawBase64 !== "string" || rawBase64.length === 0) {
    throw new Error("Uploaded document is empty.");
  }

  // Reject oversized encoded payloads before regex/decoding to avoid unnecessary copies
  if (rawBase64.length > MAX_SERVER_DOCUMENT_BASE64_LENGTH) {
    throw new Error("Uploaded document exceeds the 5 MB server size limit.");
  }

  if (rawBase64.length % 4 !== 0 || !STRICT_BASE64_REGEX.test(rawBase64)) {
    throw new Error("Uploaded document data is malformed.");
  }

  const padding = rawBase64.endsWith("==") ? 2 : rawBase64.endsWith("=") ? 1 : 0;
  const decodedBytes = (rawBase64.length * 3) / 4 - padding;
  if (decodedBytes <= 0) {
    throw new Error("Uploaded document is empty.");
  }
  if (decodedBytes > MAX_SERVER_DOCUMENT_BYTES) {
    throw new Error("Uploaded document exceeds the 5 MB server size limit.");
  }

  let headerBytes: Uint8Array;
  try {
    const prefixChars = mimeType === "application/pdf" ? 1368 : 12;
    headerBytes = decodeBase64Prefix(rawBase64, prefixChars);
  } catch {
    throw new Error("Uploaded document data is malformed.");
  }

  if (!matchesMagicBytes(mimeType, headerBytes)) {
    throw new Error("The file contents do not match the declared JPG, PNG, or PDF format.");
  }

  return {
    kind: "document",
    mimeType,
    dataBase64: rawBase64,
    name: rawName,
  };
}

/**
 * Validates and sanitizes the incoming SerializedAssistantRequest.
 * Enforces text limits, BCP 47 language tags, URL checks, and magic-byte verification
 * for uploaded documents.
 */
export function validateAssistantRequest(input: unknown): SerializedAssistantRequest {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid payload: expected an object.");
  }

  const raw = input as Record<string, unknown>;

  // 1. Validate text
  const rawText = raw["text"];
  if (typeof rawText !== "string") {
    throw new Error("Invalid request: text is required and must be a string.");
  }
  const trimmedText = rawText.trim();
  if (trimmedText.length === 0) {
    throw new Error("Invalid request: text cannot be empty.");
  }
  if (trimmedText.length > MAX_TEXT_LENGTH) {
    throw new Error(
      `Invalid request: text exceeds maximum length of ${MAX_TEXT_LENGTH} characters.`,
    );
  }

  // 2. Validate languageCode
  const rawLang = raw["languageCode"];
  if (typeof rawLang !== "string") {
    throw new Error("Invalid request: languageCode is required and must be a string.");
  }
  const trimmedLang = rawLang.trim();
  if (!BCP47_REGEX.test(trimmedLang) || trimmedLang.length > 35) {
    throw new Error("Invalid request: languageCode must be a valid BCP 47 language tag.");
  }

  // 3. Validate attachment
  let validAttachment: SerializedAssistantRequest["attachment"] = null;
  const rawAttachment = raw["attachment"];
  if (rawAttachment !== null && rawAttachment !== undefined) {
    if (typeof rawAttachment !== "object" || Array.isArray(rawAttachment)) {
      throw new Error("Invalid request: attachment must be an object or null.");
    }
    const att = rawAttachment as Record<string, unknown>;
    const kind = att["kind"];
    if (kind === "document") {
      validAttachment = validateDocumentAttachment(att);
    } else if (kind === "url") {
      const urlValue = att["url"];
      if (typeof urlValue !== "string") {
        throw new Error("Invalid request: url attachment must be a string.");
      }
      let parsed: URL;
      try {
        parsed = new URL(urlValue);
      } catch {
        throw new Error("Invalid request: url attachment must be a valid web address.");
      }
      if (
        (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
        !parsed.hostname.includes(".")
      ) {
        throw new Error("Invalid request: url attachment must use http:// or https://.");
      }
      validAttachment = {
        kind: "url",
        url: parsed.toString(),
      };
    } else {
      throw new Error("Invalid request: unsupported attachment kind.");
    }
  }

  return {
    text: trimmedText,
    languageCode: trimmedLang,
    attachment: validAttachment,
  };
}

/**
 * Server function entry point for the LYRA Gemini assistant.
 * Enforces rate limiting, payload validation, and server-side execution.
 */
export const askGeminiAssistant = createServerFn({ method: "POST" })
  .validator((input: unknown): SerializedAssistantRequest => {
    return validateAssistantRequest(input);
  })
  .handler(async ({ data, context }): Promise<AssistantReply> => {
    if (!checkRateLimit()) {
      console.warn("[LYRA Assistant] Rate limit exceeded for civic queries.");
      return { kind: "unavailable" };
    }

    const document =
      data.attachment?.kind === "document"
        ? {
            mimeType: data.attachment.mimeType,
            dataBase64: data.attachment.dataBase64,
          }
        : null;

    const civicRetrieval = retrieveCivicEvidence(data.text);

    if (!isGeminiConfigured(context)) {
      return buildDemoAssistantReply({
        hasDocument: document !== null,
        civicRetrieval,
      });
    }

    return await executeGeminiCivicQuery({
      text: data.text,
      languageCode: data.languageCode,
      document,
      civicRetrieval,
      context,
    });
  });

/**
 * Exposes only whether the server is running in live mode (key configured)
 * or keyless demo mode. Never exposes API key values or lengths.
 */
export const getLyraRuntimeMode = createServerFn({ method: "GET" }).handler(
  async ({ context }): Promise<{ mode: LyraRuntimeMode }> => {
    return { mode: isGeminiConfigured(context) ? "live" : "demo" };
  },
);
