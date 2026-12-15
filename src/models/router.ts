// Provider selection. Picks exactly one provider from VEYRA_PROVIDER.
// No cascade. If the configured provider is missing its key, `complete`
// fails loudly with a clear message.

import { anthropicProvider } from "./anthropic.ts";
import { ollamaProvider } from "./ollama.ts";
import { openAICompatProvider } from "./openai-compat.ts";
import type { CompletionRequest, CompletionResponse, Provider } from "./provider.ts";

function providerApiKey(variable: string, provider: string): string | undefined {
  const encoded = process.env.VEYRA_PROVIDER_API_KEY_B64;
  if (encoded === undefined) return process.env[variable];
  if (process.env.VEYRA_PROVIDER_API_KEY_PROVIDER !== provider || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new Error("The exported provider key configuration is invalid or does not match VEYRA_PROVIDER.");
  }
  const key = Buffer.from(encoded, "base64").toString("utf8");
  if (Buffer.from(key, "utf8").toString("base64") !== encoded || !/^[\x21-\x7e]{8,512}$/.test(key)) {
    throw new Error("The exported provider key configuration is invalid or does not match VEYRA_PROVIDER.");
  }
  return key;
}

function pickProvider(): { provider: Provider; key: string } {
  const which = process.env.VEYRA_PROVIDER;
  if (!which) {
    throw new Error(
      "VEYRA_PROVIDER is not set. Run `veyra setup` to configure a provider.",
    );
  }
  const whichNorm = which.toLowerCase();

  switch (whichNorm) {
    case "groq": {
      const key = providerApiKey("GROQ_API_KEY", "groq");
      if (!key) throw new Error("GROQ_API_KEY is not set. Get a free key at https://console.groq.com/keys and put it in .env");
      return {
        provider: openAICompatProvider(
          "groq",
          "https://api.groq.com/openai/v1",
          process.env.GROQ_MODEL || "openai/gpt-oss-20b",
        ),
        key,
      };
    }
    case "cerebras": {
      const key = providerApiKey("CEREBRAS_API_KEY", "cerebras");
      if (!key) throw new Error("CEREBRAS_API_KEY is not set. Get a free key at https://cloud.cerebras.ai/");
      return {
        provider: openAICompatProvider(
          "cerebras",
          "https://api.cerebras.ai/v1",
          process.env.CEREBRAS_MODEL || "gpt-oss-120b",
        ),
        key,
      };
    }
    case "mistral": {
      const key = providerApiKey("MISTRAL_API_KEY", "mistral");
      if (!key) throw new Error("MISTRAL_API_KEY is not set. Get a free key at https://console.mistral.ai/");
      return {
        provider: openAICompatProvider(
          "mistral",
          "https://api.mistral.ai/v1",
          process.env.MISTRAL_MODEL || "mistral-small-latest",
        ),
        key,
      };
    }
    case "anthropic": {
      const key = providerApiKey("ANTHROPIC_API_KEY", "anthropic");
      if (!key) throw new Error("ANTHROPIC_API_KEY is not set.");
      return {provider:anthropicProvider(process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5"),key};
    }
    case "deepseek": {
      const key = providerApiKey("DEEPSEEK_API_KEY", "deepseek");
      if (!key) throw new Error("DEEPSEEK_API_KEY is not set.");
      return {provider:openAICompatProvider("deepseek","https://api.deepseek.com",process.env.DEEPSEEK_MODEL || "deepseek-chat"),key};
    }
    case "openrouter": {
      const key = providerApiKey("OPENROUTER_API_KEY", "openrouter");
      if (!key) throw new Error("OPENROUTER_API_KEY is not set. Get one at https://openrouter.ai/keys");
      return {
        provider: openAICompatProvider(
          "openrouter",
          "https://openrouter.ai/api/v1",
          process.env.OPENROUTER_MODEL || "openrouter/free",
        ),
        key,
      };
    }
    case "openai-compat": {
      const url = process.env.OPENAI_COMPAT_URL;
      const key = process.env.OPENAI_COMPAT_KEY ?? "";
      const model = process.env.OPENAI_COMPAT_MODEL;
      if (!url || !model) throw new Error("OPENAI_COMPAT_URL and OPENAI_COMPAT_MODEL must be set for VEYRA_PROVIDER=openai-compat");
      return { provider: openAICompatProvider("openai-compat", url, model), key };
    }
    case "ollama":
      return { provider: ollamaProvider, key: "" };
    default:
      throw new Error(
        `unknown VEYRA_PROVIDER "${whichNorm}" — use groq | cerebras | mistral | openrouter | anthropic | deepseek | openai-compat | ollama`,
      );
  }
}

export async function complete(
  req: CompletionRequest,
): Promise<{ response: CompletionResponse; provider: string }> {
  const { provider, key } = pickProvider();
  const response = await provider.complete(req, key);
  return { response, provider: provider.label };
}

export function currentProviderLabel(): string {
  try {
    return pickProvider().provider.label;
  } catch (e: any) {
    return `(misconfigured: ${e?.message ?? e})`;
  }
}
