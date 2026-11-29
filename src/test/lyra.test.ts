import { describe, expect, it } from "vitest";
import { checkFormImage, checkFormUrl, MAX_FORM_IMAGE_BYTES } from "@/lib/lyra/attachments";
import { matchLanguage } from "@/lib/lyra/languages";

describe("matchLanguage", () => {
  it("recognises a spoken language name", () => {
    expect(matchLanguage(["Tamil"])?.code).toBe("ta-IN");
  });
  it("finds the name inside a sentence", () => {
    expect(matchLanguage(["I would like to speak in Hindi please"])?.code).toBe("hi-IN");
  });
  it("recognises a name said in its own script", () => {
    expect(matchLanguage(["தமிழ்"])?.code).toBe("ta-IN");
  });
  it("falls back to a later guess from the recogniser", () => {
    expect(matchLanguage(["tell you", "Telugu"])?.code).toBe("te-IN");
  });
  it("returns nothing when no language is named", () => {
    expect(matchLanguage(["hello there"])).toBeNull();
  });
});

describe("checkFormUrl", () => {
  it("accepts an address without https://", () => {
    expect(checkFormUrl(" example.gov.in/form ")).toEqual({
      ok: true,
      value: "https://example.gov.in/form",
    });
  });
  it("rejects text that is not a web address", () => {
    expect(checkFormUrl("ration card").ok).toBe(false);
    expect(checkFormUrl("").ok).toBe(false);
  });
  it("rejects addresses that are not web pages", () => {
    expect(checkFormUrl("javascript:alert(1)").ok).toBe(false);
  });
});

describe("checkFormImage", () => {
  it("accepts a photo up to 10 MB", () => {
    expect(checkFormImage({ type: "image/jpeg", size: MAX_FORM_IMAGE_BYTES }).ok).toBe(true);
  });
  it("rejects larger photos and other file types", () => {
    expect(checkFormImage({ type: "image/jpeg", size: MAX_FORM_IMAGE_BYTES + 1 }).ok).toBe(false);
    expect(checkFormImage({ type: "application/pdf", size: 100 }).ok).toBe(false);
  });
});
