import type { FormAttachment } from "./attachments";

/**
 * Integration point for the future AI, form-reading (OCR) and civic
 * information services. Connect them by replacing `assistantService` with an
 * implementation that calls a server function; keep credentials on the server.
 * Until then it reports "unavailable" so the screen never shows invented answers.
 */
export interface AssistantRequest {
  text: string;
  languageCode: string;
  attachment: FormAttachment | null;
}

export type AssistantReply =
  { kind: "answer"; text: string; languageCode: string } | { kind: "unavailable" };

export interface AssistantService {
  respond(request: AssistantRequest): Promise<AssistantReply>;
}

export const assistantService: AssistantService = {
  async respond() {
    return { kind: "unavailable" };
  },
};

export const LANGUAGE_QUESTION = "Which language would you like to speak?";
export const LANGUAGE_NOT_RECOGNISED =
  "Sorry, I didn't recognise that language. Tap the microphone to say it again, or choose it in settings.";
export const ASSISTANT_NOT_CONNECTED =
  "I heard you. I can't answer yet, because LYRA's guidance service is not connected in this preview.";
