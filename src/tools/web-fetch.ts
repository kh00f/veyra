// web_fetch — read-only HTTP fetch, subject to engagement scope and action approval.

import { register, type Tool } from "./registry.ts";
import { writeAudit } from "../safety/audit.ts";

const VEYRA_UA =
  process.env.VEYRA_USER_AGENT || "VEYRA/0.1 (authorized-security-testing)";

export const webFetch: Tool = {
  name: "web_fetch",
  safe: true,
  scopeRequired: true,
  description:
    "Fetch an in-scope URL as a read-only reference. " +
    "Use this only for a URL within the engagement scope (a profile page, " +
    "a documentation page, a blog post, a GitHub README). " +
    "Do NOT use this to probe, fuzz, or test a target — for that use http_request with an engagement. " +
    "Params: { url, method? }",
  params: "{ url, method? }",
  activity: (input: any) => `fetching ${input?.url ?? "?"}`,
  run: async (input: any, ctx) => {
    const url = String(input?.url ?? "").trim();
    if (!url) return "error: url is required";
    if (!/^https?:\/\//i.test(url)) return `error: url must start with http:// or https://`;

    const check = ctx.scopeCheck(url);
    ctx.audit({ tool: "web_fetch", input, allowed: check.allowed, reason: check.reason });
    if (!check.allowed) return `refused: ${check.reason}`;

    const method = String(input?.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      return `error: web_fetch only supports GET and HEAD (got ${method})`;
    }

    writeAudit({
      engagement: ctx.engagementId,
      kind: "tool_call",
      tool: "web_fetch",
      input: { url, method },
      allowed: true,
      reason: "scoped read",
    });

    try {
      const res = await fetch(url, {
        method,
        headers: { "User-Agent": VEYRA_UA },
        signal: AbortSignal.timeout(30_000),
        redirect: "manual",
      });
      const text = await res.text();
      const truncated =
        text.length > 6000
          ? text.slice(0, 6000) + `\n…(truncated ${text.length - 6000} chars)`
          : text;
      const headers = [...res.headers.entries()]
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n");
      return `HTTP ${res.status} ${res.statusText}\n${headers}\n\n${truncated}`;
    } catch (e: any) {
      const cause = e?.cause?.code ?? e?.cause?.message ?? e?.cause ?? "";
      return `fetch failed: ${e?.message ?? e}${cause ? ` (${cause})` : ""}`;
    }
  },
};

register(webFetch);
