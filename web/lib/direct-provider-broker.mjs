// Explicit HTTPS endpoints only; no custom URLs, redirects, tools or streaming.
import {brokerOpenRouter} from '../agent-worker/openrouter-broker.mjs';
import {validateProvider} from './client-providers.mjs';
const endpoints=Object.freeze({anthropic:'https://api.anthropic.com/v1/messages',deepseek:'https://api.deepseek.com/chat/completions'});
async function readLimited(response,limit){if(!response.body)throw new Error('Provider response unavailable');const reader=response.body.getReader();let size=0;const chunks=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw new Error('Provider response too large');chunks.push(value)}}catch(e){await reader.cancel().catch(()=>{});throw e}return Buffer.concat(chunks.map(c=>Buffer.from(c))).toString('utf8')}
export async function brokerClientProvider({provider,model,apiKey,system,conversation,fetchImpl=globalThis.fetch}) {
 if(!validateProvider(provider,model,apiKey)||typeof system!=='string'||typeof conversation!=='string'||Buffer.byteLength(system)+Buffer.byteLength(conversation)>65536)throw new Error('Provider request refused');
 const user={role:'user',content:conversation};
 if(provider==='openrouter')return brokerOpenRouter({model:'broker-owned-model',messages:[{role:'system',content:system},user]},{apiKey,model,fetchImpl});
 const safeSystem=system+'\n\nYou have no tools and cannot access or test any targets. Do not claim that a scan or tool ran.';
 const headers={'content-type':'application/json'};
 let payload;if(provider==='anthropic'){headers['x-api-key']=apiKey;headers['anthropic-version']='2023-06-01';payload={model,system:safeSystem,messages:[user],max_tokens:1024,stream:false}}else{headers.authorization=`Bearer ${apiKey}`;payload={model,messages:[{role:'system',content:safeSystem},user],max_tokens:1024,stream:false}}
 const response=await fetchImpl(endpoints[provider],{method:'POST',headers,body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!response.ok){await response.body?.cancel().catch(()=>{});throw new Error('Provider unavailable')}
 let data;try{data=JSON.parse(await readLimited(response,65536))}catch{throw new Error('Invalid provider response')}
 let answer;
 if(provider==='anthropic'){
   if(data?.role!=='assistant'||!Array.isArray(data.content)||data.content.length===0||data.content.some(block=>block?.type!=='text'||typeof block.text!=='string'))throw new Error('Invalid provider response');
   answer=data.content.map(block=>block.text).join('\n');
 }else {const message=data?.choices?.[0]?.message;if(!message||message.role!=='assistant'||(message.tool_calls!=null&&(!Array.isArray(message.tool_calls)||message.tool_calls.length))||message.function_call!=null)throw new Error('Invalid provider response');answer=message.content}
 if(typeof answer!=='string'||!answer.trim()||answer.length>24000)throw new Error('Invalid provider response');return answer;
}
