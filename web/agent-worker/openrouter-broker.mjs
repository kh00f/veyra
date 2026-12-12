// Fixed-endpoint provider broker. The portal uses it for tool-free assistant
// responses; the worker prototype remains unwired. Never pass keys to workers.
// It supports one plain-text response only; it does not dispatch tools.
const URL = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_BODY_BYTES = 131_072;
const MAX_RESPONSE_BYTES = 65_536;

async function readLimited(response, limit) {
  if (!response.body) throw new Error('Provider response unavailable');
  const reader = response.body.getReader(); let total = 0; const chunks = [];
  try {
    while (true) {
      const {done,value} = await reader.read(); if (done) break;
      total += value.byteLength; if (total > limit) throw new Error('Provider response too large');
      chunks.push(value);
    }
  } catch (e) { await reader.cancel().catch(()=>{}); throw e; }
  return Buffer.concat(chunks.map(chunk=>Buffer.from(chunk))).toString('utf8');
}

/** Request one no-tools completion. fetchImpl is for isolated tests only. */
export async function brokerOpenRouter(body, {apiKey,model,fetchImpl=globalThis.fetch,abortSignal} = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim() || apiKey.length > 4096 || /[\r\n]/.test(apiKey) || typeof model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(model)) throw new Error('OpenRouter is not configured');
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join(',') !== 'messages,model' || body.model !== 'broker-owned-model' || !Array.isArray(body.messages) || body.messages.length !== 2 || body.messages[0]?.role !== 'system' || body.messages[1]?.role !== 'user' || body.messages.some(m=>!m || Object.keys(m).sort().join(',') !== 'content,role' || typeof m.content !== 'string' || !m.content.trim()) || Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) throw new Error('Provider request refused');
  const messages=[{role:'system',content:body.messages[0].content+'\n\nYou have no tools and cannot access or test any targets. Do not claim that a scan or tool ran.'},body.messages[1]];
  const response = await fetchImpl(URL,{method:'POST',headers:{'content-type':'application/json','authorization':`Bearer ${apiKey}`},body:JSON.stringify({model,messages,max_tokens:1024,stream:false}),redirect:'error',signal:abortSignal ? AbortSignal.any([abortSignal,AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000)});
  if (!response.ok) { await response.body?.cancel().catch(()=>{}); throw new Error('Provider unavailable'); }
  let data; try { data=JSON.parse(await readLimited(response, MAX_RESPONSE_BYTES)); } catch { throw new Error('Invalid provider response'); }
  const message=data?.choices?.[0]?.message;
  if (!message || message.role !== 'assistant' || typeof message.content !== 'string' || !message.content.trim() || message.content.length > 24_000 || (message.tool_calls != null && (!Array.isArray(message.tool_calls) || message.tool_calls.length !== 0)) || message.function_call != null) throw new Error('Invalid provider response');
  return message.content;
}
