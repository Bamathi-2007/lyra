import { createServerFn } from "@tanstack/react-start";
import { retrieveCivicEvidence } from "./civic/retriever";
import { buildServerCitations, filterApprovedEvidence } from "./gemini";
import {
  mintGeminiLiveEphemeralToken,
  type LiveSessionRequest,
  type LiveSessionResponse,
} from "./live-token";

const BCP47_REGEX = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;
const MAX_TOOL_QUERY_LENGTH = 500;

export function validateLiveSessionRequest(input: unknown): LiveSessionRequest {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid Live session request.");
  }
  const raw = input as Record<string, unknown>;
  const rawLang = raw["languageCode"];
  if (typeof rawLang !== "string") {
    throw new Error("languageCode is required.");
  }
  const trimmedLang = rawLang.trim();
  if (!BCP47_REGEX.test(trimmedLang) || trimmedLang.length > 35) {
    throw new Error("languageCode must be a valid BCP-47 tag.");
  }
  return { languageCode: trimmedLang };
}

export const createGeminiLiveSession = createServerFn({ method: "POST" })
  .validator((input: unknown): LiveSessionRequest => validateLiveSessionRequest(input))
  .handler(async ({ data, context }): Promise<LiveSessionResponse> => {
    return await mintGeminiLiveEphemeralToken(data, context);
  });

export interface LiveCivicLookupRequest {
  query: string;
}

export interface LiveCivicLookupResponse {
  matched: boolean;
  hasStaleEvidence: boolean;
  citationsText: string;
  evidence: Array<{
    id: string;
    title: string;
    ministry: string;
    publisher: string;
    sourceUrl: string;
    lastVerifiedAt: string;
    isStale: boolean;
    summary: string;
    eligibilityPoints: string[];
    requiredDocuments: string[];
    applicationChannel: string;
  }>;
}

export function validateLiveCivicLookupRequest(input: unknown): LiveCivicLookupRequest {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid lookup request.");
  }
  const raw = input as Record<string, unknown>;
  const rawQuery = raw["query"];
  if (typeof rawQuery !== "string" || rawQuery.trim().length === 0) {
    throw new Error("query is required.");
  }
  return { query: rawQuery.trim().slice(0, MAX_TOOL_QUERY_LENGTH) };
}

/**
 * Executes Stage 3B retrieval + registry validation + server-controlled citation
 * construction when Gemini Live calls `lookup_civic_scheme`.
 */
export const lookupCivicSchemeForLive = createServerFn({ method: "POST" })
  .validator((input: unknown): LiveCivicLookupRequest => validateLiveCivicLookupRequest(input))
  .handler(async ({ data }): Promise<LiveCivicLookupResponse> => {
    const retrieval = retrieveCivicEvidence(data.query);
    const approved = filterApprovedEvidence(retrieval);
    const citationsText = buildServerCitations(approved);

    return {
      matched: approved.length > 0,
      hasStaleEvidence: approved.some((item) => item.isStale),
      citationsText,
      evidence: approved.map((item) => ({
        id: item.id,
        title: item.title,
        ministry: item.ministry,
        publisher: item.source.publisher,
        sourceUrl: item.sourceUrl,
        lastVerifiedAt: item.lastVerifiedAt,
        isStale: item.isStale,
        summary: item.summary,
        eligibilityPoints: item.eligibilityPoints,
        requiredDocuments: item.requiredDocuments,
        applicationChannel: item.applicationChannel,
      })),
    };
  });
