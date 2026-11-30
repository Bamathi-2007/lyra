export type SourceAccessMethod = "curated-official" | "api-setu" | "data-gov-in" | "rss-pib";

export interface CivicSource {
  id: string;
  publisher: string;
  ministry: string;
  domain: string;
  accessMethod: SourceAccessMethod;
}

export interface CivicEvidence {
  id: string;
  title: string;
  aliases: string[];
  ministry: string;
  sourceId: string;
  sourceUrl: string;
  publishedOrEffectiveDate?: string;
  lastVerifiedAt: string;
  staleAfterDays: number;
  summary: string;
  eligibilityPoints: string[];
  requiredDocuments: string[];
  applicationChannel: string;
  tags: string[];
}

export interface CivicEvidenceWithFreshness extends CivicEvidence {
  source: CivicSource;
  ageDays: number;
  isStale: boolean;
}

export interface RetrievalResult {
  matched: boolean;
  evidence: CivicEvidenceWithFreshness[];
  hasStaleEvidence: boolean;
  retrievedAt: string;
}
