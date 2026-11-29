export type FormAttachment =
  { kind: "image"; file: File; previewUrl: string } | { kind: "url"; url: string };

export const MAX_FORM_IMAGE_BYTES = 10 * 1024 * 1024;

export type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

export function checkFormImage(file: { type: string; size: number }): Checked<true> {
  if (!file.type.startsWith("image/")) {
    return { ok: false, message: "Please choose a photo (JPG, PNG or similar)." };
  }
  if (file.size > MAX_FORM_IMAGE_BYTES) {
    return { ok: false, message: "That photo is larger than 10 MB. Please choose a smaller one." };
  }
  return { ok: true, value: true };
}

/** Accepts a web address with or without https:// and returns it normalised. */
export function checkFormUrl(input: string): Checked<string> {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, message: "Enter the web address of the form." };
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, message: "That doesn't look like a web address." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, message: "The address must start with http:// or https://." };
  }
  if (!url.hostname.includes(".") || /\s/.test(trimmed)) {
    return { ok: false, message: "That doesn't look like a web address." };
  }
  return { ok: true, value: url.toString() };
}
