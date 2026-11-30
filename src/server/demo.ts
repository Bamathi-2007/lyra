import type { AssistantReply, LyraRuntimeMode } from "@/lib/lyra/assistant";
import type { RetrievalResult } from "./civic/types";
import { getServerEnv } from "./env";
import { buildServerCitations, filterApprovedEvidence } from "./gemini";

export type { LyraRuntimeMode };

export function isGeminiConfigured(context?: unknown): boolean {
  return Boolean(getServerEnv("GEMINI_API_KEY", context));
}

const DEMO_HEADER =
  "[DEMO MODE — Sample offline preview; live Gemini AI is not connected because GEMINI_API_KEY is not configured.]";

/**
 * Deterministic demo-mode response grounded strictly in Stage 3B's verified
 * scheme registry (no fabricated citations, eligibility decisions, or submission claims).
 */
export function buildDemoAssistantReply(params: {
  hasDocument: boolean;
  civicRetrieval: RetrievalResult;
}): AssistantReply {
  const approved = filterApprovedEvidence(params.civicRetrieval);
  const citations = buildServerCitations(approved);

  if (params.hasDocument) {
    const schemeNote =
      approved.length > 0
        ? `\n\nMatched offline scheme record: ${approved[0]!.title} — ${approved[0]!.summary}${citations ? `\n\n${citations}` : ""}`
        : "";
    return {
      kind: "answer",
      languageCode: "en-IN",
      text: `${DEMO_HEADER}\n\nReal AI document and PDF analysis is disabled in demo mode. LYRA never submits government forms on your behalf. Configure GEMINI_API_KEY in .env.local to enable document understanding.${schemeNote}`,
    };
  }

  if (approved.length > 0) {
    const top = approved[0]!;
    const eligibility = top.eligibilityPoints.slice(0, 2).join(" ");
    return {
      kind: "answer",
      languageCode: "en-IN",
      text: `${DEMO_HEADER}\n\n${top.title} (${top.ministry}): ${top.summary}\nIndicative eligibility (not an official decision): ${eligibility}${citations ? `\n\n${citations}` : ""}`,
    };
  }

  return {
    kind: "answer",
    languageCode: "en-IN",
    text: `${DEMO_HEADER}\n\nGemini Live voice and open-ended AI answers are disabled in demo mode. Try asking about PM-KISAN, Ayushman Bharat (PM-JAY), PM Awas Yojana, PMMVY, or NSAP, or set GEMINI_API_KEY in .env.local for live mode.`,
  };
}
