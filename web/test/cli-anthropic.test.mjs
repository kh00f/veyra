import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('CLI Anthropic adapter maps tool transcript and fixed provider endpoints', {skip:!process.allowedNodeEnvironmentFlags.has('--experimental-strip-types')},()=>{
 const script=String.raw`
  import assert from 'node:assert/strict';
  const {anthropicProvider}=await import('../src/models/anthropic.ts');
  let calls=0;
  globalThis.fetch=async(url,options)=>{
   assert.equal(url,'https://api.anthropic.com/v1/messages');assert.equal(options.redirect,'error');assert.equal(options.headers['x-api-key'],'fixture-key');
   const body=JSON.parse(options.body);assert.equal(body.model,'claude-fixture');assert.equal(body.tools[0].input_schema.type,'object');
   if(calls++===0)return Response.json({role:'assistant',content:[{type:'tool_use',id:'upstream-id',name:'probe',input:{target:'fixture.invalid'}}]});
   assert.equal(body.messages[1].content[0].type,'tool_use');assert.equal(body.messages[2].content[0].type,'tool_result');assert.equal(body.messages[1].content[0].id,body.messages[2].content[0].tool_use_id);
   return Response.json({role:'assistant',content:[{type:'text',text:'done'}]});
  };
  const provider=anthropicProvider('claude-fixture');const request={system:'fixture',messages:[{role:'user',content:'question'}],tools:[{name:'probe',description:'fixture',parameters:{type:'object',properties:{}}}]};
  const first=await provider.complete(request,'fixture-key');assert.equal(first.toolCall.name,'probe');assert.deepEqual(first.toolCall.arguments,{target:'fixture.invalid'});
  request.messages.push({role:'assistant',content:'',tool_calls:[{id:'call_0',function:{name:'probe',arguments:JSON.stringify(first.toolCall.arguments)}}]},{role:'tool',content:'result',tool_call_id:'call_0'});
  assert.equal((await provider.complete(request,'fixture-key')).text,'done');
  globalThis.fetch=async()=>Response.json({role:'assistant',content:[{type:'tool_use',name:'probe',input:{}},{type:'tool_use',name:'probe',input:{}}]});
  await assert.rejects(provider.complete(request,'fixture-key'),/Invalid Anthropic tool response/);
  globalThis.fetch=async()=>new Response('secret error detail',{status:401});
  await assert.rejects(provider.complete(request,'fixture-key'),e=>!e.message.includes('secret error detail'));
  process.env.VEYRA_PROVIDER='deepseek';process.env.DEEPSEEK_API_KEY='fixture-key';process.env.DEEPSEEK_MODEL='deepseek-fixture';
  globalThis.fetch=async(url,options)=>{assert.equal(url,'https://api.deepseek.com/chat/completions');assert.equal(JSON.parse(options.body).model,'deepseek-fixture');return Response.json({choices:[{message:{content:'ok'}}]})};
  const {complete}=await import('../src/models/router.ts');assert.equal((await complete({system:'fixture',messages:[{role:'user',content:'question'}]})).response.text,'ok');
 `;
 const result=spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',script],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH}});
 assert.equal(result.error,undefined,result.error?.message);assert.equal(result.status,0,`${result.stdout}\n${result.stderr}`);
});
