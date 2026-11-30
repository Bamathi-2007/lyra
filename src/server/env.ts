/**
 * Safely resolves runtime environment variables across both Node.js (local dev)
 * and Cloudflare Workers (Nitro deployment).
 *
 * Checks:
 * 1. process.env (Node.js runtime / Nitro polyfills)
 * 2. TanStack Start / Nitro execution context (Cloudflare bindings)
 * 3. Global worker scope (globalThis.env)
 */
export function getServerEnv(key: string, context?: unknown): string | undefined {
  // 1. Check process.env (standard Node.js and Vite dev)
  if (typeof process !== "undefined" && process.env && typeof process.env[key] === "string") {
    const val = process.env[key]?.trim();
    if (val) return val;
  }

  // 2. Check context / Cloudflare env bindings if passed
  if (context && typeof context === "object") {
    const record = context as Record<string, unknown>;
    const directVal = record[key];
    if (typeof directVal === "string") {
      const val = directVal.trim();
      if (val) return val;
    }
    const envObj = record["env"];
    if (envObj && typeof envObj === "object") {
      const subEnv = envObj as Record<string, unknown>;
      const subVal = subEnv[key];
      if (typeof subVal === "string") {
        const val = subVal.trim();
        if (val) return val;
      }
    }
    const cfObj = record["cloudflare"];
    if (cfObj && typeof cfObj === "object") {
      const cf = cfObj as Record<string, unknown>;
      const cfEnvObj = cf["env"];
      if (cfEnvObj && typeof cfEnvObj === "object") {
        const cfEnv = cfEnvObj as Record<string, unknown>;
        const cfVal = cfEnv[key];
        if (typeof cfVal === "string") {
          const val = cfVal.trim();
          if (val) return val;
        }
      }
    }
  }

  // 3. Check global scope in Cloudflare Workers (including Nitro's globalThis.__env__)
  const g = globalThis as unknown as Record<string, unknown>;
  const globalDirect = g[key];
  if (typeof globalDirect === "string") {
    const val = globalDirect.trim();
    if (val) return val;
  }
  const globalEnvObj = g["env"] ?? g["__env__"];
  if (globalEnvObj && typeof globalEnvObj === "object") {
    const gEnv = globalEnvObj as Record<string, unknown>;
    const gVal = gEnv[key];
    if (typeof gVal === "string") {
      const val = gVal.trim();
      if (val) return val;
    }
  }

  return undefined;
}
