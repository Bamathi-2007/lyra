import {
  isSupportedDocumentMimeType,
  readAttachmentAsBase64,
  type Checked,
  type FormAttachment,
  type SupportedDocumentMimeType,
} from "./attachments";
import { askGeminiAssistant, getLyraRuntimeMode } from "@/server/assistant";

export type LyraRuntimeMode = "live" | "demo";

export async function fetchLyraRuntimeMode(): Promise<LyraRuntimeMode> {
  const res = await getLyraRuntimeMode();
  return res.mode;
}

/**
 * Integration point for the AI, form-reading and civic information services.
 * Delegates to the server function `askGeminiAssistant` to keep API credentials
 * and SDK execution strictly on the server.
 */
export interface AssistantRequest {
  text: string;
  languageCode: string;
  attachment: FormAttachment | null;
}

export type SerializedAttachment =
  | {
      kind: "document";
      mimeType: SupportedDocumentMimeType;
      dataBase64: string;
      name: string;
    }
  | { kind: "url"; url: string };

export interface SerializedAssistantRequest {
  text: string;
  languageCode: string;
  attachment: SerializedAttachment | null;
}

export type AssistantReply =
  { kind: "answer"; text: string; languageCode: string } | { kind: "unavailable" };

export interface AssistantService {
  respond(request: AssistantRequest): Promise<AssistantReply>;
}

/**
 * Serializes an `AssistantRequest` for RPC transmission.
 * Reads image or PDF `File` bytes into base64 only at request time and never
 * serializes client-only `blob:` preview URLs.
 */
export async function serializeAssistantRequest(
  request: AssistantRequest,
): Promise<Checked<SerializedAssistantRequest>> {
  const { attachment } = request;
  if (!attachment) {
    return {
      ok: true,
      value: { text: request.text, languageCode: request.languageCode, attachment: null },
    };
  }

  if (attachment.kind === "url") {
    return {
      ok: true,
      value: {
        text: request.text,
        languageCode: request.languageCode,
        attachment: { kind: "url", url: attachment.url },
      },
    };
  }

  const normalizedMime = attachment.file.type.trim().toLowerCase();
  if (!isSupportedDocumentMimeType(normalizedMime)) {
    return { ok: false, message: "Please choose a JPG, PNG, or PDF file." };
  }

  const encoded = await readAttachmentAsBase64(attachment.file);
  if (!encoded.ok) {
    return encoded;
  }

  return {
    ok: true,
    value: {
      text: request.text,
      languageCode: request.languageCode,
      attachment: {
        kind: "document",
        mimeType: normalizedMime,
        dataBase64: encoded.value,
        name: attachment.file.name,
      },
    },
  };
}

export const assistantService: AssistantService = {
  async respond(request: AssistantRequest): Promise<AssistantReply> {
    try {
      const serialized = await serializeAssistantRequest(request);
      if (!serialized.ok) {
        return { kind: "unavailable" };
      }
      const response = await askGeminiAssistant({ data: serialized.value });
      return response;
    } catch {
      return { kind: "unavailable" };
    }
  },
};

export const LANGUAGE_QUESTION = "Which language would you like to speak?";
export const LANGUAGE_NOT_RECOGNISED =
  "Sorry, I didn't recognise that language. Tap the microphone to say it again, or choose it in settings.";
export const ASSISTANT_NOT_CONNECTED =
  "I heard you. I can't answer yet, because LYRA's guidance service is not connected in this preview.";
