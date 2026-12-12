// Unwired worker prototype. Run only in a fresh, network-isolated container.
// The host owns credentials and mediates provider requests over stdio. This
// process has NO enabled tools; this is not an assessment or scan worker.
import { createInterface } from 'node:readline';
import { installDenyAgentTools } from '../lib/deny-agent-tools.mjs';

const MAX_LINE = 160_000;
const input = createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
const lines = input[Symbol.asyncIterator]();
async function read() {
  const line = await lines.next();
  if (line.done || line.value.length > MAX_LINE) throw new Error('invalid worker protocol');
  return JSON.parse(line.value);
}
function send(value) { process.stdout.write(`${JSON.stringify(value)}\n`); }

try {
  const job = await read();
  if (!job || job.type !== 'start' || typeof job.task !== 'string' || !job.task.trim() || job.task.length > 500 || !job.engagement || typeof job.engagement !== 'object') throw new Error('invalid job');
  const e = job.engagement;
  if (typeof e.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(e.id) || typeof e.target !== 'string' || e.target.length > 500 || !Array.isArray(e.inScope) || !e.inScope.length || e.inScope.length > 100 || !Array.isArray(e.outOfScope) || e.outOfScope.length > 100 || [...e.inScope,...e.outOfScope].some(x=>typeof x !== 'string' || x.length > 500)) throw new Error('invalid engagement');
  // These values select the CLI's existing provider adapter. No secret is sent
  // to this process; the sentinel URL is intercepted, not contacted.
  process.env.VEYRA_PROVIDER = 'openai-compat';
  process.env.OPENAI_COMPAT_URL = 'https://provider.invalid';
  process.env.OPENAI_COMPAT_MODEL = 'broker-owned-model';
  process.env.OPENAI_COMPAT_KEY = '';
  process.env.VEYRA_MAX_STEPS = '1';
  process.env.VEYRA_ENGAGEMENTS_DIR = '/tmp/veyra-agent-worker';
  installDenyAgentTools();
  globalThis.fetch = async (url, options) => {
    if (url !== 'https://provider.invalid/chat/completions' || options?.method !== 'POST' || typeof options.body !== 'string' || options.body.length > MAX_LINE) throw new Error('provider request refused');
    send({type:'provider_request',body:JSON.parse(options.body)});
    const reply = await read();
    if (reply?.type !== 'provider_response' || typeof reply.text !== 'string' || reply.text.length > 24_000) throw new Error('invalid provider response');
    return new Response(JSON.stringify({choices:[{message:{content:reply.text}}]}),{status:200,headers:{'content-type':'application/json'}});
  };
  const {runAgent} = await import('../../src/agent/loop.ts');
  const result = await runAgent({id:e.id,target:e.target,inScope:e.inScope,outOfScope:e.outOfScope,authorizedBy:'not supplied',authorizationRef:'not supplied',createdAt:'1970-01-01T00:00:00.000Z'},job.task);
  if (result.steps.length || typeof result.answer !== 'string' || result.answer.length > 24_000) throw new Error('unexpected agent result');
  send({type:'result',answer:result.answer,skill:result.skill});
} catch {
  // Do not echo provider messages, job contents, stack traces or credentials.
  send({type:'error',error:'Worker failed.'});
  process.exitCode = 1;
} finally { input.close(); }
