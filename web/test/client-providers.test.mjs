import {test} from 'node:test';import assert from 'node:assert/strict';
import {sealClientKey,openClientKey,fingerprintClientKey,validateProvider} from '../lib/client-providers.mjs';
import {brokerClientProvider} from '../lib/direct-provider-broker.mjs';
const master='ab'.repeat(32),tenant='tenant-one',user='user-one',key='fixture-secret-api-key';
test('per-account provider envelopes authenticate their account and provider',()=>{
 const a=sealClientKey(key,master,tenant,user,'openrouter'),b=sealClientKey(key,master,tenant,user,'openrouter');assert.notEqual(a,b);assert.ok(!a.includes(key));
 assert.equal(openClientKey(a,master,tenant,user,'openrouter'),key);
 for(const [t,u,p] of [['other',user,'openrouter'],[tenant,'other','openrouter'],[tenant,user,'anthropic']])assert.throws(()=>openClientKey(a,master,t,u,p));
 assert.notEqual(fingerprintClientKey(key,master),fingerprintClientKey('different-api-secret',master));assert.equal(fingerprintClientKey(key,master),fingerprintClientKey(key,master));
 assert.equal(validateProvider('http://evil.test','model',key),false);assert.equal(validateProvider('openrouter','perplexity/sonar',key),false);
});
test('direct providers use fixed URLs, no tools, reject redirects and invalid output',async()=>{
 let seen;const fetchImpl=async(url,opts)=>{seen={url,opts,body:JSON.parse(opts.body)};return new Response(JSON.stringify(url.includes('anthropic')?{role:'assistant',content:[{type:'text',text:'Hello'}]}:{choices:[{message:{role:'assistant',content:'Hello'}}]}),{status:200})};
 for(const provider of ['anthropic','deepseek','openrouter']){
   const result=await brokerClientProvider({provider,model:'fixture-model',apiKey:key,system:'System',conversation:'Conversation',fetchImpl});assert.equal(result,'Hello');
   assert.equal(seen.url,({anthropic:'https://api.anthropic.com/v1/messages',deepseek:'https://api.deepseek.com/chat/completions',openrouter:'https://openrouter.ai/api/v1/chat/completions'})[provider]);
   assert.equal(seen.opts.redirect,'error');assert.equal(seen.body.tools,undefined);assert.equal(seen.body.stream,false);
 }
 await assert.rejects(brokerClientProvider({provider:'http://evil.test',model:'x',apiKey:key,system:'x',conversation:'x',fetchImpl}));
 await assert.rejects(brokerClientProvider({provider:'anthropic',model:'x',apiKey:key,system:'x',conversation:'x',fetchImpl:async()=>new Response(JSON.stringify({role:'assistant',content:[{type:'tool_use',id:'x'}]}))}));
 await assert.rejects(brokerClientProvider({provider:'deepseek',model:'x',apiKey:key,system:'x',conversation:'x',fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{role:'assistant',content:'x',tool_calls:[{}]}}]}))}));
});
