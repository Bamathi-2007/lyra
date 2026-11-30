import { GoogleGenAI, Modality, Type, type FunctionDeclaration } from "@google/genai";
import { findLanguage, LANGUAGES } from "@/lib/lyra/languages";
import { getServerEnv } from "./env";

export const DEFAULT_GEMINI_LIVE_MODEL = "gemini-3.8-live";
const TOKEN_TTL_MS = 10 * 60 * 1000;
const NEW_SESSION_WINDOW_MS = 60 * 1000;

// Sliding-window rate limiter for Live session minting (20 sessions/min)
const SESSION_RATE_WINDOW_MS = 60 * 1000;
const MAX_SESSIONS_PER_WINDOW = 20;
const sessionTimestamps: number[] = [];

function checkLiveSessionRateLimit(): boolean {
  const now = Date.now();
  while (sessionTimestamps.length > 0 && sessionTimestamps[0]! < now - SESSION_RATE_WINDOW_MS) {
    sessionTimestamps.shift();
  }
  if (sessionTimestamps.length >= MAX_SESSIONS_PER_WINDOW) {
    return false;
  }
  sessionTimestamps.push(now);
  return true;
}

export const LOOKUP_CIVIC_SCHEME_DECLARATION: FunctionDeclaration = {
  name: "lookup_civic_scheme",
  description:
    "Look up verified Indian Central Government scheme facts, eligibility criteria, required documents, and official portals from LYRA's registry. Always call this before stating scheme details.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: "The Central Government scheme name, topic, or citizen question.",
      },
    },
    required: ["query"],
  },
};

export const SWITCH_LANGUAGE_DECLARATION: FunctionDeclaration = {
  name: "switch_language",
  description:
    "Switch LYRA's active conversation language when the citizen explicitly asks to speak in another supported Indian language.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      languageCode: {
        type: Type.STRING,
        description:
          "BCP-47 language code from LYRA's supported languages: en-IN, hi-IN, ta-IN, te-IN, kn-IN, ml-IN, bn-IN, mr-IN, gu-IN, pa-IN, or-IN, ur-IN.",
      },
    },
    required: ["languageCode"],
  },
};

export function buildLiveSystemInstruction(languageCode: string): string {
  const lang = findLanguage(languageCode);
  const langLabel = lang ? `${lang.name} (${lang.code})` : languageCode;
  const supportedList = LANGUAGES.map((l) => `${l.name} (${l.code})`).join(", ");

  return [
    "You are LYRA (Language-enabled Your Rights Assistant), an empathetic, voice-first multilingual civic services assistant for citizens across India.",
    `Start and respond in ${langLabel} unless the citizen explicitly asks to switch to another supported language (${supportedList}).`,
    "If the citizen explicitly asks to switch languages, call switch_language with the matching BCP-47 code and continue in that language.",
    "Civic grounding rules:",
    "1. Before stating any Central Government scheme benefits, eligibility criteria, amounts, required documents, or application steps, call the lookup_civic_scheme tool.",
    "2. Ground all scheme answers strictly in the verified evidence returned by lookup_civic_scheme. Never invent eligibility rules, benefits, deadlines, documents, or URLs.",
    "3. Present eligibility as indicative only, never as official approval, and never claim that a form has been submitted.",
    "4. If lookup_civic_scheme returns no match, clearly state that you could not verify that scheme in LYRA's current official records.",
    "5. Ask at most one short, clear clarification question at a time when more information is needed.",
    "6. Never ask citizens for OTPs, PINs, passwords, Aadhaar numbers, or bank account numbers.",
    "7. Keep spoken responses concise, warm, and natural (2 to 4 short sentences).",
  ].join("\n");
}

export interface LiveSessionRequest {
  languageCode: string;
}

export type LiveSessionResponse =
  | {
      ok: true;
      token: string;
      model: string;
      expiresAt: string;
    }
  | {
      ok: false;
      reason: "missing-key" | "rate-limited" | "unavailable";
    };

/**
 * Mints a short-lived, single-use, constrained ephemeral token for the browser
 * to connect directly to Gemini Live (`BidiGenerateContentConstrained`) without
 * exposing `GEMINI_API_KEY`.
 */
export async function mintGeminiLiveEphemeralToken(
  request: LiveSessionRequest,
  context?: unknown,
): Promise<LiveSessionResponse> {
  const apiKey = getServerEnv("GEMINI_API_KEY", context);
  if (!apiKey) {
    console.warn("[LYRA Live] GEMINI_API_KEY is not configured in server environment.");
    return { ok: false, reason: "missing-key" };
  }

  if (!checkLiveSessionRateLimit()) {
    console.warn("[LYRA Live] Ephemeral token rate limit exceeded.");
    return { ok: false, reason: "rate-limited" };
  }

  const model = getServerEnv("GEMINI_LIVE_MODEL", context) ?? DEFAULT_GEMINI_LIVE_MODEL;
  const now = Date.now();
  const expireTime = new Date(now + TOKEN_TTL_MS).toISOString();
  const newSessionExpireTime = new Date(now + NEW_SESSION_WINDOW_MS).toISOString();

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1alpha" },
    });

    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        liveConnectConstraints: {
          model,
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [
              {
                functionDeclarations: [
                  LOOKUP_CIVIC_SCHEME_DECLARATION,
                  SWITCH_LANGUAGE_DECLARATION,
                ],
              },
            ],
            systemInstruction: buildLiveSystemInstruction(request.languageCode),
          },
        },
      },
    });

    if (!token.name || !token.name.startsWith("auth_tokens/")) {
      console.warn("[LYRA Live] Ephemeral token response missing expected token name.");
      return { ok: false, reason: "unavailable" };
    }

    return {
      ok: true,
      token: token.name,
      model,
      expiresAt: expireTime,
    };
  } catch (error: unknown) {
    const err = error as { name?: string; status?: number; code?: string };
    console.error(
      `[LYRA Live] Ephemeral token error (${err.name || "Error"}, code: ${err.status || err.code || "unknown"})`,
    );
    return { ok: false, reason: "unavailable" };
  }
}
