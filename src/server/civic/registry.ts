import type { CivicEvidence, CivicSource } from "./types";

/**
 * Explicitly approved Central Government publishers and authoritative domains.
 * Unregistered sources—even on `.gov.in`—are rejected unless explicitly listed
 * and matched to their authoritative domain.
 */
export const APPROVED_CIVIC_SOURCES: readonly CivicSource[] = [
  {
    id: "moa-pmkisan",
    publisher: "Department of Agriculture & Farmers Welfare",
    ministry: "Ministry of Agriculture and Farmers Welfare",
    domain: "pmkisan.gov.in",
    accessMethod: "curated-official",
  },
  {
    id: "nha-pmjay",
    publisher: "National Health Authority (NHA)",
    ministry: "Ministry of Health and Family Welfare",
    domain: "nha.gov.in",
    accessMethod: "curated-official",
  },
  {
    id: "mohua-pmay",
    publisher: "Ministry of Housing and Urban Affairs",
    ministry: "Ministry of Housing and Urban Affairs",
    domain: "pmaymis.gov.in",
    accessMethod: "curated-official",
  },
  {
    id: "dfs-jansuraksha",
    publisher: "Department of Financial Services",
    ministry: "Ministry of Finance",
    domain: "jansuraksha.gov.in",
    accessMethod: "curated-official",
  },
  {
    id: "moe-nsp",
    publisher: "National Scholarship Portal (Department of Higher Education)",
    ministry: "Ministry of Education",
    domain: "scholarships.gov.in",
    accessMethod: "curated-official",
  },
  {
    id: "negd-myscheme",
    publisher: "National e-Governance Division (NeGD)",
    ministry: "Ministry of Electronics and Information Technology",
    domain: "myscheme.gov.in",
    accessMethod: "curated-official",
  },
] as const;

const SOURCE_BY_ID = new Map<string, CivicSource>(
  APPROVED_CIVIC_SOURCES.map((source) => [source.id, source]),
);

export function getApprovedSource(sourceId: string): CivicSource | null {
  return SOURCE_BY_ID.get(sourceId) ?? null;
}

/**
 * Verifies that `url` uses HTTPS and its hostname matches the registered
 * authoritative domain (or a subdomain of it) for `sourceId`.
 */
export function isApprovedSourceUrl(sourceId: string, url: string): boolean {
  const source = getApprovedSource(sourceId);
  if (!source) return false;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;

  const host = parsed.hostname.toLowerCase();
  const allowedDomain = source.domain.toLowerCase();
  return host === allowedDomain || host.endsWith(`.${allowedDomain}`);
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates that a scheme record references an approved publisher, uses an
 * authoritative URL for that publisher, and has valid freshness metadata.
 */
export function validateSchemeRecord(record: CivicEvidence): {
  valid: boolean;
  source: CivicSource | null;
} {
  const source = getApprovedSource(record.sourceId);
  if (!source) {
    return { valid: false, source: null };
  }
  if (!isApprovedSourceUrl(record.sourceId, record.sourceUrl)) {
    return { valid: false, source: null };
  }
  if (!ISO_DATE_REGEX.test(record.lastVerifiedAt)) {
    return { valid: false, source: null };
  }
  const verifiedMs = Date.parse(`${record.lastVerifiedAt}T00:00:00Z`);
  if (Number.isNaN(verifiedMs)) {
    return { valid: false, source: null };
  }
  if (!Number.isFinite(record.staleAfterDays) || record.staleAfterDays <= 0) {
    return { valid: false, source: null };
  }
  if (!record.title.trim() || !record.summary.trim()) {
    return { valid: false, source: null };
  }
  return { valid: true, source };
}
