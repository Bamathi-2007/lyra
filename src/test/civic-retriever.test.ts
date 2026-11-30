import { describe, expect, it } from "vitest";
import {
  APPROVED_CIVIC_SOURCES,
  getApprovedSource,
  isApprovedSourceUrl,
  validateSchemeRecord,
} from "@/server/civic/registry";
import { retrieveCivicEvidence } from "@/server/civic/retriever";
import { CENTRAL_SCHEME_RECORDS } from "@/server/civic/schemes";
import type { CivicEvidence } from "@/server/civic/types";

describe("Central Government civic source registry", () => {
  it("allows only explicitly approved Central Government publishers and HTTPS URLs", () => {
    expect(APPROVED_CIVIC_SOURCES.length).toBeGreaterThanOrEqual(5);
    expect(getApprovedSource("moa-pmkisan")?.domain).toBe("pmkisan.gov.in");
    expect(isApprovedSourceUrl("moa-pmkisan", "https://pmkisan.gov.in/")).toBe(true);
    expect(isApprovedSourceUrl("nha-pmjay", "https://beneficiary.nha.gov.in/")).toBe(true);
  });

  it("rejects unregistered publishers, non-HTTPS URLs, and mismatched .gov.in domains", () => {
    expect(getApprovedSource("unregistered-blog")).toBeNull();
    expect(isApprovedSourceUrl("unregistered-blog", "https://example.gov.in/")).toBe(false);
    // HTTP (non-HTTPS) rejected
    expect(isApprovedSourceUrl("moa-pmkisan", "http://pmkisan.gov.in/")).toBe(false);
    // Mismatched .gov.in domain for publisher rejected
    expect(isApprovedSourceUrl("moa-pmkisan", "https://scholarships.gov.in/")).toBe(false);
    // Lookalike domain rejected
    expect(isApprovedSourceUrl("moa-pmkisan", "https://pmkisan.gov.in.fake.com/")).toBe(false);
  });

  it("validates every curated record in CENTRAL_SCHEME_RECORDS", () => {
    expect(CENTRAL_SCHEME_RECORDS.length).toBe(5);
    for (const record of CENTRAL_SCHEME_RECORDS) {
      const check = validateSchemeRecord(record);
      expect(check.valid).toBe(true);
      expect(check.source).not.toBeNull();
    }
  });
});

describe("retrieveCivicEvidence", () => {
  const fixedNow = new Date("2026-12-10T00:00:00Z");

  it("retrieves exact and partial scheme names", () => {
    const exact = retrieveCivicEvidence("PM-KISAN", { now: fixedNow });
    expect(exact.matched).toBe(true);
    expect(exact.evidence[0]?.id).toBe("pm-kisan");
    expect(exact.evidence[0]?.sourceUrl).toBe("https://pmkisan.gov.in/");

    const partial = retrieveCivicEvidence("How do I get Ayushman Bharat health coverage?", {
      now: fixedNow,
    });
    expect(partial.matched).toBe(true);
    expect(partial.evidence[0]?.id).toBe("ab-pmjay");
  });

  it("retrieves schemes using Indic-language aliases", () => {
    const hindi = retrieveCivicEvidence("मुझे किसान सम्मान निधि के बारे में बताएं", {
      now: fixedNow,
    });
    expect(hindi.matched).toBe(true);
    expect(hindi.evidence[0]?.id).toBe("pm-kisan");

    const tamil = retrieveCivicEvidence("ஆயுஷ்மான் பாரத் மருத்துவ காப்பீடு", {
      now: fixedNow,
    });
    expect(tamil.matched).toBe(true);
    expect(tamil.evidence[0]?.id).toBe("ab-pmjay");

    const telugu = retrieveCivicEvidence("అటల్ పెన్షన్ వివరాలు", { now: fixedNow });
    expect(telugu.matched).toBe(true);
    expect(telugu.evidence[0]?.id).toBe("atal-pension-yojana");
  });

  it("returns explicit no-match result for unrelated queries", () => {
    const res = retrieveCivicEvidence("What is the recipe for masala dosa?", { now: fixedNow });
    expect(res.matched).toBe(false);
    expect(res.evidence).toEqual([]);
    expect(res.hasStaleEvidence).toBe(false);
  });

  it("handles empty and malformed queries safely", () => {
    expect(retrieveCivicEvidence("", { now: fixedNow }).matched).toBe(false);
    expect(retrieveCivicEvidence("   ", { now: fixedNow }).matched).toBe(false);
    expect(retrieveCivicEvidence(null, { now: fixedNow }).matched).toBe(false);
    expect(retrieveCivicEvidence(12345, { now: fixedNow }).matched).toBe(false);
  });

  it("detects fresh vs. stale records based on staleAfterDays", () => {
    // 10 days after 2026-11-30: fresh for 90-day and 30-day thresholds
    const freshRes = retrieveCivicEvidence("Atal Pension Yojana", {
      now: new Date("2026-12-10T00:00:00Z"),
    });
    expect(freshRes.matched).toBe(true);
    expect(freshRes.hasStaleEvidence).toBe(false);
    expect(freshRes.evidence[0]?.isStale).toBe(false);
    expect(freshRes.evidence[0]?.ageDays).toBe(10);

    // 120 days after 2026-11-30: stale for 90-day threshold
    const staleRes = retrieveCivicEvidence("Atal Pension Yojana", {
      now: new Date("2027-03-30T00:00:00Z"),
    });
    expect(staleRes.matched).toBe(true);
    expect(staleRes.hasStaleEvidence).toBe(true);
    expect(staleRes.evidence[0]?.isStale).toBe(true);
    expect(staleRes.evidence[0]?.ageDays).toBe(120);
  });

  it("skips records with missing, unregistered, or invalid source metadata", () => {
    const badRecords: CivicEvidence[] = [
      {
        ...CENTRAL_SCHEME_RECORDS[0]!,
        id: "unregistered",
        sourceId: "fake-source",
      },
      {
        ...CENTRAL_SCHEME_RECORDS[0]!,
        id: "mismatched-url",
        sourceUrl: "https://unapproved.gov.in/",
      },
      {
        ...CENTRAL_SCHEME_RECORDS[0]!,
        id: "bad-date",
        lastVerifiedAt: "not-a-date",
      },
    ];

    const res = retrieveCivicEvidence("PM-KISAN", { records: badRecords, now: fixedNow });
    expect(res.matched).toBe(false);
    expect(res.evidence).toEqual([]);
  });
});
