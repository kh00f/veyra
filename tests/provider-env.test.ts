import test from "node:test";
import assert from "node:assert/strict";
import { complete } from "../src/models/router.ts";

test("the downloadable CLI can safely decode a base64 provider key for its selected provider", async () => {
  const names = [
    "VEYRA_PROVIDER",
    "VEYRA_PROVIDER_API_KEY_PROVIDER",
    "VEYRA_PROVIDER_API_KEY_B64",
    "DEEPSEEK_API_KEY",
    "DEEPSEEK_MODEL",
  ];
  const saved = new Map(names.map(name => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const apiKey = "client-key-with-#-and-quotes-\"-123";
  let capturedAuthorization: string | undefined;
  try {
    process.env.VEYRA_PROVIDER = "deepseek";
    process.env.VEYRA_PROVIDER_API_KEY_PROVIDER = "deepseek";
    process.env.VEYRA_PROVIDER_API_KEY_B64 = Buffer.from(apiKey).toString("base64");
    process.env.DEEPSEEK_MODEL = "deepseek-chat";
    delete process.env.DEEPSEEK_API_KEY;
    globalThis.fetch = async (_url, options) => {
      capturedAuthorization = (options?.headers as Record<string, string> | undefined)?.Authorization;
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ready" } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const result = await complete({ system: "test", messages: [{ role: "user", content: "ping" }] });
    assert.equal(result.response.text, "ready");
    assert.equal(capturedAuthorization, `Bearer ${apiKey}`);

    process.env.VEYRA_PROVIDER_API_KEY_PROVIDER = "anthropic";
    await assert.rejects(
      complete({ system: "test", messages: [{ role: "user", content: "ping" }] }),
      /does not match VEYRA_PROVIDER/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
