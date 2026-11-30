import { validateSchemeRecord } from "./registry";
import { CENTRAL_SCHEME_RECORDS } from "./schemes";
import type { CivicEvidence, CivicEvidenceWithFreshness, RetrievalResult } from "./types";

const MAX_QUERY_LENGTH = 500;
const DEFAULT_MAX_RESULTS = 3;
const MINIMUM_RELEVANCE_SCORE = 15;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const STOPWORDS = new Set([
  "the",
  "for",
  "and",
  "with",
  "how",
  "what",
  "who",
  "can",
  "are",
  "you",
  "tell",
  "about",
  "give",
  "get",
  "apply",
  "scheme",
  "yojana",
  "government",
  "central",
  "india",
]);

function normalizeText(value: string): string {
  return value.trim().toLowerCase().normalize("NFC");
}

function tokenize(value: string): string[] {
  return normalizeText(value)
    .split(/[^\p{L}\p{N}-]+/u)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

function scoreRecord(queryNormalized: string, queryTokens: string[], record: CivicEvidence): number {
  let score = 0;
  const titleNorm = normalizeText(record.title);
  const ministryNorm = normalizeText(record.ministry);

  if (queryNormalized === titleNorm || titleNorm.includes(queryNormalized)) {
    score += 100;
  } else if (queryNormalized.includes(titleNorm)) {
    score += 90;
  }

  for (const alias of record.aliases) {
    const aliasNorm = normalizeText(alias);
    if (!aliasNorm) continue;
    if (queryNormalized === aliasNorm) {
      score += 100;
    } else if (queryNormalized.includes(aliasNorm)) {
      score += 60;
    }
  }

  if (queryNormalized.length >= 4 && ministryNorm.includes(queryNormalized)) {
    score += 35;
  }

  for (const tag of record.tags) {
    const tagNorm = normalizeText(tag);
    if (queryNormalized.includes(tagNorm) || queryTokens.includes(tagNorm)) {
      score += 20;
    }
  }

  if (queryTokens.length > 0) {
    const searchableTokens = new Set(tokenize(`${record.title} ${record.ministry} ${record.summary}`));
    for (const token of queryTokens) {
      if (searchableTokens.has(token)) {
        score += 8;
      }
    }
  }

  return score;
}

function computeAgeDays(lastVerifiedAt: string, now: Date): number {
  const verifiedMs = Date.parse(`${lastVerifiedAt}T00:00:00Z`);
  if (Number.isNaN(verifiedMs)) return Number.POSITIVE_INFINITY;
  const diff = now.getTime() - verifiedMs;
  return Math.max(0, Math.floor(diff / MS_PER_DAY));
}

export interface RetrieveCivicOptions {
  now?: Date;
  maxResults?: number;
  records?: readonly CivicEvidence[];
}

/**
 * Deterministically retrieves up to 3 verified Central Government scheme records
 * matching the user's query, enforcing source registry validation and freshness checks.
 * Returns an explicit no-match result when no relevant verified record exists.
 */
export function retrieveCivicEvidence(
  query: unknown,
  options: RetrieveCivicOptions = {},
): RetrievalResult {
  const now = options.now ?? new Date();
  const retrievedAt = now.toISOString();
  const maxResults = Math.min(3, Math.max(1, options.maxResults ?? DEFAULT_MAX_RESULTS));
  const candidates = options.records ?? CENTRAL_SCHEME_RECORDS;

  if (typeof query !== "string") {
    return { matched: false, evidence: [], hasStaleEvidence: false, retrievedAt };
  }

  const trimmed = query.trim().slice(0, MAX_QUERY_LENGTH);
  if (!trimmed) {
    return { matched: false, evidence: [], hasStaleEvidence: false, retrievedAt };
  }

  const queryNormalized = normalizeText(trimmed);
  const queryTokens = tokenize(trimmed);

  const scored: Array<{ score: number; item: CivicEvidenceWithFreshness }> = [];

  for (const record of candidates) {
    const { valid, source } = validateSchemeRecord(record);
    if (!valid || !source) continue;

    const score = scoreRecord(queryNormalized, queryTokens, record);
    if (score < MINIMUM_RELEVANCE_SCORE) continue;

    const ageDays = computeAgeDays(record.lastVerifiedAt, now);
    const isStale = ageDays > record.staleAfterDays;

    scored.push({
      score,
      item: {
        ...record,
        source,
        ageDays,
        isStale,
      },
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const evidence = scored.slice(0, maxResults).map((entry) => entry.item);

  return {
    matched: evidence.length > 0,
    evidence,
    hasStaleEvidence: evidence.some((item) => item.isStale),
    retrievedAt,
  };
}
