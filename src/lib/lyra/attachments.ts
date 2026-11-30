export const SUPPORTED_DOCUMENT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "application/pdf",
] as const;

export type SupportedDocumentMimeType = (typeof SUPPORTED_DOCUMENT_MIME_TYPES)[number];

export type FormAttachment =
  | { kind: "image"; file: File; previewUrl: string }
  | { kind: "pdf"; file: File }
  | { kind: "url"; url: string };

export const MAX_FORM_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_FORM_DOCUMENT_BYTES = MAX_FORM_IMAGE_BYTES;

export type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

export function isSupportedDocumentMimeType(type: string): type is SupportedDocumentMimeType {
  const normalized = type.trim().toLowerCase();
  return (SUPPORTED_DOCUMENT_MIME_TYPES as readonly string[]).includes(normalized);
}

export function checkFormImage(file: { type: string; size: number }): Checked<true> {
  if (!isSupportedDocumentMimeType(file.type)) {
    return { ok: false, message: "Please choose a JPG, PNG, or PDF file." };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, message: "That file appears to be empty." };
  }
  if (file.size > MAX_FORM_IMAGE_BYTES) {
    return { ok: false, message: "That file is larger than 5 MB. Please choose a smaller one." };
  }
  return { ok: true, value: true };
}

export const checkFormDocument = checkFormImage;

const BASE64_CHUNK_BYTES = 30720; // Multiple of 3 so intermediate chunks have no '=' padding

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
    const slice = bytes.subarray(offset, Math.min(offset + BASE64_CHUNK_BYTES, bytes.length));
    let binary = "";
    for (let i = 0; i < slice.length; i++) {
      binary += String.fromCharCode(slice[i]!);
    }
    parts.push(btoa(binary));
  }
  return parts.join("");
}

/**
 * Safely reads a validated image or PDF File and encodes its bytes as base64.
 * Never truncates oversized files and handles read failures gracefully without
 * logging file contents or personal information.
 */
export async function readAttachmentAsBase64(
  file: Pick<File, "type" | "size" | "arrayBuffer">,
): Promise<Checked<string>> {
  const checked = checkFormImage(file);
  if (!checked.ok) return checked;

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return { ok: false, message: "Could not read that file. Please try choosing it again." };
  }

  if (buffer.byteLength === 0) {
    return { ok: false, message: "That file appears to be empty." };
  }
  if (buffer.byteLength > MAX_FORM_IMAGE_BYTES) {
    return { ok: false, message: "That file is larger than 5 MB. Please choose a smaller one." };
  }

  try {
    const base64 = bytesToBase64(new Uint8Array(buffer));
    return { ok: true, value: base64 };
  } catch {
    return { ok: false, message: "Could not process that file. Please try another one." };
  }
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
