import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentControl } from "@/components/lyra/AttachmentControl";
import { FormImageUpload } from "@/components/lyra/FormImageUpload";
import { serializeAssistantRequest } from "@/lib/lyra/assistant";
import { MAX_FORM_IMAGE_BYTES } from "@/lib/lyra/attachments";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

function dispatchFileChange(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, "files", {
    value: [file],
    configurable: true,
  });
  act(() => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("FormImageUpload", () => {
  it("configures accept attribute for JPEG, PNG, and PDF", () => {
    act(() => {
      root.render(<FormImageUpload onSelect={vi.fn()} />);
    });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.accept).toBe("image/jpeg,image/png,application/pdf");
    expect(input.getAttribute("aria-label")).toBe("Form photo or PDF");
  });

  it("accepts JPEG, PNG, and PDF files", () => {
    const onSelect = vi.fn();
    act(() => {
      root.render(<FormImageUpload onSelect={onSelect} />);
    });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff])], "form.jpg", { type: "image/jpeg" });
    dispatchFileChange(input, jpeg);
    expect(onSelect).toHaveBeenCalledWith(jpeg);

    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "form.png", {
      type: "image/png",
    });
    dispatchFileChange(input, png);
    expect(onSelect).toHaveBeenCalledWith(png);

    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "form.pdf", {
      type: "application/pdf",
    });
    dispatchFileChange(input, pdf);
    expect(onSelect).toHaveBeenCalledWith(pdf);
  });

  it("rejects unsupported MIME types and files over 5 MB with alert message", () => {
    const onSelect = vi.fn();
    act(() => {
      root.render(<FormImageUpload onSelect={onSelect} />);
    });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    const svg = new File(["<svg/>"], "icon.svg", { type: "image/svg+xml" });
    dispatchFileChange(input, svg);
    expect(onSelect).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("JPG, PNG, or PDF");

    const hugeFile = {
      name: "huge.pdf",
      type: "application/pdf",
      size: MAX_FORM_IMAGE_BYTES + 1,
    } as unknown as File;
    dispatchFileChange(input, hugeFile);
    expect(onSelect).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("larger than 5 MB");
  });
});

describe("AttachmentControl", () => {
  it("renders a compact PDF badge and filename without an image preview", () => {
    const pdf = new File(
      [new Uint8Array([0x25, 0x50, 0x44, 0x46])],
      "ration-card-application-form-2026.pdf",
      { type: "application/pdf" },
    );
    act(() => {
      root.render(<AttachmentControl attachment={{ kind: "pdf", file: pdf }} onChange={vi.fn()} />);
    });

    const pdfBadge = container.querySelector('[role="img"][aria-label="PDF document"]');
    expect(pdfBadge).not.toBeNull();
    expect(container.querySelector('img[alt="Preview of the attached form"]')).toBeNull();
    expect(container.textContent).toContain("ration-card-application-form-2026.pdf");
    expect(container.textContent).not.toContain("Reading forms is not connected yet");
    expect(container.textContent).toContain("LYRA can read uploaded images and PDFs");
  });

  it("preserves image preview behavior", () => {
    const img = new File([new Uint8Array([0xff, 0xd8, 0xff])], "water-form.jpg", {
      type: "image/jpeg",
    });
    act(() => {
      root.render(
        <AttachmentControl
          attachment={{ kind: "image", file: img, previewUrl: "blob:http://localhost:5173/abc" }}
          onChange={vi.fn()}
        />,
      );
    });

    const preview = container.querySelector(
      'img[alt="Preview of the attached form"]',
    ) as HTMLImageElement;
    expect(preview).not.toBeNull();
    expect(preview.src).toBe("blob:http://localhost:5173/abc");
    expect(container.textContent).toContain("water-form.jpg");
  });

  it("supports removing an attachment", () => {
    const onChange = vi.fn();
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "form.pdf", {
      type: "application/pdf",
    });
    act(() => {
      root.render(
        <AttachmentControl attachment={{ kind: "pdf", file: pdf }} onChange={onChange} />,
      );
    });

    const removeBtn = container.querySelector(
      'button[aria-label="Remove attached form"]',
    ) as HTMLButtonElement;
    expect(removeBtn).not.toBeNull();
    act(() => {
      removeBtn.click();
    });
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("preserves URL attachment rendering", () => {
    act(() => {
      root.render(
        <AttachmentControl
          attachment={{ kind: "url", url: "https://myscheme.gov.in/form" }}
          onChange={vi.fn()}
        />,
      );
    });
    expect(container.textContent).toContain("https://myscheme.gov.in/form");
  });
});

describe("Conversation integration (language & PDF serialization)", () => {
  it("preserves selected languageCode when serializing a PDF attachment", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const pdf = new File([bytes], "scheme.pdf", { type: "application/pdf" });
    Object.defineProperty(pdf, "arrayBuffer", { value: async () => bytes.buffer });

    const serialized = await serializeAssistantRequest({
      text: "இந்த படிவத்தை விளக்குங்கள்",
      languageCode: "ta-IN",
      attachment: { kind: "pdf", file: pdf },
    });

    expect(serialized.ok).toBe(true);
    if (serialized.ok) {
      expect(serialized.value.languageCode).toBe("ta-IN");
      expect(serialized.value.attachment).toEqual({
        kind: "document",
        mimeType: "application/pdf",
        dataBase64: Buffer.from(bytes).toString("base64"),
        name: "scheme.pdf",
      });
    }
  });
});
