export interface LyraDiagEntry {
  ts: string;
  turnId: string;
  stage: string;
  detail?: Record<string, unknown>;
}

interface LyraDiagWindow {
  __LYRA_DIAG__?: LyraDiagEntry[];
  __LYRA_EXPORT_DIAG__?: () => string;
}

function ensureDiagStore(): LyraDiagEntry[] | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as LyraDiagWindow;
  if (!Array.isArray(scope.__LYRA_DIAG__)) {
    scope.__LYRA_DIAG__ = [];
  }
  if (typeof scope.__LYRA_EXPORT_DIAG__ !== "function") {
    scope.__LYRA_EXPORT_DIAG__ = () => JSON.stringify(scope.__LYRA_DIAG__ ?? [], null, 2);
  }
  return scope.__LYRA_DIAG__;
}

// Initialize immediately on browser load so window.__LYRA_DIAG__ is never undefined.
if (typeof window !== "undefined") {
  ensureDiagStore();
}

/** Records non-sensitive stage diagnostics (never audio, tokens, or PII). */
export function recordLyraDiag(
  turnId: string,
  stage: string,
  detail?: Record<string, unknown>,
): void {
  const entry: LyraDiagEntry = {
    ts: new Date().toISOString(),
    turnId,
    stage,
    ...(detail ? { detail } : {}),
  };
  const list = ensureDiagStore();
  if (list) {
    list.push(entry);
    if (list.length > 250) list.splice(0, list.length - 250);
  }
  console.info("[LYRA Diag]", entry.ts, turnId, stage, detail ?? "");
}
