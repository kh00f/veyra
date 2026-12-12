import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { brokerOpenRouter } from '../agent-worker/openrouter-broker.mjs';
import { denyAllDockerArgs } from '../agent-worker/docker-options.mjs';
import * as moduleAPI from 'node:module';

const body={model:'broker-owned-model',messages:[{role:'system',content:'Fixture system'},{role:'user',content:'Fixture question'}]};
const ok=text=>new Response(JSON.stringify({choices:[{message:{role:'assistant',content:text}}]}),{status:200});
test('OpenRouter broker owns endpoint, model and key; refuses tool calls',async()=>{
  let requests=0;
  const fetchImpl=async(url,options)=>{requests++;assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');assert.equal(options.redirect,'error');assert.equal(options.headers.authorization,'Bearer fixture-secret');const payload=JSON.parse(options.body);assert.equal(payload.model,'example/model');assert.equal(payload.tools,undefined);assert.equal(payload.max_tokens,1024);assert.match(payload.messages[0].content,/no tools/);return ok('Fixture answer');};
  assert.equal(await brokerOpenRouter(body,{apiKey:'fixture-secret',model:'example/model',fetchImpl}),'Fixture answer');assert.equal(requests,1);
  for(const bad of [{...body,tools:[{}]},{...body,model:'attacker-model'},{...body,messages:[...body.messages,{role:'tool',content:'x'}]}]) await assert.rejects(brokerOpenRouter(bad,{apiKey:'fixture-secret',model:'example/model',fetchImpl}),/refused/);
  await assert.rejects(brokerOpenRouter(body,{apiKey:'',model:'example/model',fetchImpl}),/not configured/);
  await assert.rejects(brokerOpenRouter(body,{apiKey:'fixture-secret',model:'example/model',fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{role:'assistant',content:'',tool_calls:[{function:{name:'http_request'}}]}}]}),{status:200})}),/Invalid provider response/);
  await assert.rejects(brokerOpenRouter(body,{apiKey:'fixture-secret',model:'example/model',fetchImpl:async()=>new Response('x'.repeat(70_000),{status:200})}),/Invalid provider response/);
  assert.equal(requests,1);
});

test('Docker prototype arguments fail closed on unpinned images and disable network',()=>{
  const image=`veyra-worker@sha256:${'a'.repeat(64)}`, args=denyAllDockerArgs(image);
  for(const option of ['--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=64','--memory=256m','--user=65532:65532','--pull=never']) assert.ok(args.includes(option));
  assert.equal(args.at(-1),image);assert.ok(!args.some(x=>x.startsWith('--mount')||x.startsWith('--volume')||x.startsWith('--privileged')));
  for(const bad of ['veyra-worker:latest',`veyra-worker@sha256:${'a'.repeat(64)} --privileged`,`-v@sha256:${'a'.repeat(64)}`]) assert.throws(()=>denyAllDockerArgs(bad),/digest-pinned/);
});

test('actual CLI agent runs tool-free through the broker with a stubbed OpenRouter', {skip:typeof moduleAPI.registerHooks !== 'function',timeout:15000},async()=>{
  const id=randomUUID(); const proc=spawn(process.execPath,['--experimental-strip-types','--no-warnings','agent-worker/worker.mjs'],{cwd:new URL('..',import.meta.url),stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH}});
  const exited=new Promise((resolve,reject)=>{proc.once('error',reject);proc.once('close',resolve)});
  const lines=createInterface({input:proc.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();let stderr='';proc.stderr.on('data',chunk=>stderr+=chunk);
  try {
    proc.stdin.write(JSON.stringify({type:'start',task:'qzxvww',engagement:{id,target:'example.test',inScope:['example.test'],outOfScope:[]}})+'\n');
    const request=JSON.parse((await lines.next()).value);assert.equal(request.type,'provider_request');assert.equal(request.body.tools,undefined);
    let seen=false;
    const text=await brokerOpenRouter(request.body,{apiKey:'fixture-secret',model:'example/model',fetchImpl:async(url,opts)=>{seen=true;assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');assert.equal(JSON.parse(opts.body).messages[1].content,'qzxvww');return ok('No scan was run.');}});
    assert.equal(seen,true);proc.stdin.write(JSON.stringify({type:'provider_response',text})+'\n');
    const result=JSON.parse((await lines.next()).value);assert.equal(result.type,'result');assert.equal(result.answer,'No scan was run.');assert.equal(result.skill,null);proc.stdin.end();
    const code=await exited;assert.equal(code,0,stderr);
  } finally {proc.kill('SIGKILL');await rm(`/tmp/veyra-agent-worker/${id}.audit.jsonl`,{force:true});}
});
