// Direct Anthropic Messages adapter for the CLI. No custom endpoint or redirects.
import type {CompletionRequest, CompletionResponse, Provider} from "./provider.ts";

export function anthropicProvider(model: string): Provider {
  return {
    id: "anthropic", tier: "premium", label: `anthropic:${model}`,
    complete: async (req: CompletionRequest, key: string): Promise<CompletionResponse> => {
      const messages: any[] = [];
      let nextId = 0, pendingId: string | null = null;
      for (const msg of req.messages) {
        const calls = (msg as any).tool_calls;
        if (msg.role === "assistant" && calls !== undefined) {
          if (!Array.isArray(calls) || calls.length !== 1 || pendingId) throw new Error("Invalid tool transcript");
          const fn = calls[0]?.function;
          if (typeof fn?.name !== "string" || typeof fn.arguments !== "string") throw new Error("Invalid tool transcript");
          let input: any; try { input = JSON.parse(fn.arguments); } catch { throw new Error("Invalid tool transcript"); }
          if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid tool transcript");
          pendingId = `veyra_${++nextId}`;
          messages.push({role:"assistant",content:[{type:"tool_use",id:pendingId,name:fn.name,input}]});
        } else if (msg.role === "tool") {
          if (!pendingId || typeof msg.content !== "string") throw new Error("Invalid tool transcript");
          messages.push({role:"user",content:[{type:"tool_result",tool_use_id:pendingId,content:msg.content}]});
          pendingId = null;
        } else {
          if (pendingId || (msg.role !== "assistant" && msg.role !== "user")) throw new Error("Invalid tool transcript");
          messages.push({role:msg.role,content:msg.content});
        }
      }
      if (pendingId) throw new Error("Invalid tool transcript");
      const body: any = {model, system:req.system, messages, max_tokens:4096, stream:false};
      if (req.tools?.length) body.tools = req.tools.map(t => ({name:t.name,description:t.description,input_schema:t.parameters}));
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method:"POST", headers:{"content-type":"application/json","anthropic-version":"2023-06-01","x-api-key":key},
        body:JSON.stringify(body), redirect:"error", signal:AbortSignal.timeout(120_000),
      });
      if (!res.ok) { await res.body?.cancel().catch(()=>{}); throw new Error(`Anthropic provider unavailable (${res.status})`); }
      if (!res.body) throw new Error("Invalid Anthropic response");
      const reader = res.body.getReader(), chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const {done,value} = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 1_000_000) throw new Error("Anthropic response too large");
          chunks.push(value);
        }
      } catch (error) { await reader.cancel().catch(()=>{}); throw error; }
      let data: any;
      try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
      catch { throw new Error("Invalid Anthropic response"); }
      if (data?.role !== "assistant" || !Array.isArray(data.content) || !data.content.length) throw new Error("Invalid Anthropic response");
      const uses = data.content.filter((b: any) => b?.type === "tool_use");
      if (uses.length) {
        if (uses.length !== 1 || data.content.some((b: any) => b?.type !== "tool_use" && b?.type !== "text")) throw new Error("Invalid Anthropic tool response");
        const call = uses[0];
        if (typeof call.name !== "string" || !call.input || typeof call.input !== "object" || Array.isArray(call.input)) throw new Error("Invalid Anthropic tool response");
        return {text:null,toolCall:{name:call.name,arguments:call.input}};
      }
      if (data.content.some((b: any) => b?.type !== "text" || typeof b.text !== "string")) throw new Error("Invalid Anthropic response");
      return {text:data.content.map((b: any)=>b.text).join("\n"),toolCall:null};
    },
  };
}
