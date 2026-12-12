import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import * as moduleAPI from 'node:module';
import { superviseDenyAllWorker } from '../agent-worker/supervisor.mjs';

const image=`veyra-worker@sha256:${'a'.repeat(64)}`;
const job=()=>({task:'qzxvww',engagement:{id:randomUUID(),target:'example.test',inScope:['example.test'],outOfScope:[]}});
const config=j=>({image,job:j,apiKey:'sk-or-fixture-test-key',model:'fixture/model',timeoutMs:5000});
const response=()=>new Response(JSON.stringify({choices:[{message:{role:'assistant',content:'No scan ran. مرحبا'}}]}),{status:200});

test('supervisor brokers the actual CLI worker without passing credentials to it', {skip:typeof moduleAPI.registerHooks!=='function',timeout:15000},async()=>{
  const input=job(),cleaned=[],calls=[];
  try {
    const result=await superviseDenyAllWorker(config(input),{
      spawnProcess(binary,args,options){
        assert.equal(binary,'/usr/bin/docker');assert.ok(args.includes('--network=none'));assert.ok(args.includes('--read-only'));assert.ok(args.includes('--cap-drop=ALL'));assert.ok(args.includes('--label'));assert.ok(!args.includes('--rm'));assert.equal(args.at(-1),image);assert.ok(!JSON.stringify(options).includes('sk-or-fixture-test-key'));
        return spawn(process.execPath,['--experimental-strip-types','--no-warnings','agent-worker/worker.mjs'],{cwd:new URL('..',import.meta.url),...options});
      },
      cleanupContainer:async name=>{assert.match(name,/^veyra-deny-[0-9a-f-]{36}$/);cleaned.push(name);},
      providerFetch:async(url,options)=>{calls.push(url);assert.equal(options.headers.authorization,'Bearer sk-or-fixture-test-key');assert.equal(JSON.parse(options.body).tools,undefined);return response();},
    });
    assert.equal(result.answer,'No scan ran. مرحبا');assert.equal(result.skill,null);assert.deepEqual(calls,['https://openrouter.ai/api/v1/chat/completions']);assert.equal(cleaned.length,1);
  } finally {await rm(`/tmp/veyra-agent-worker/${input.engagement.id}.audit.jsonl`,{force:true});}
});

test('supervisor fails closed and cleans up on invalid protocol and timeout', {timeout:15000},async()=>{
  let cleanup=0,fetches=0;
  const deps={cleanupContainer:async()=>{cleanup++;},providerFetch:async()=>{fetches++;return response();}};
  const badProc=(_bin,_args,opts)=>spawn(process.execPath,['-e',"process.stdin.resume();process.stdout.write(JSON.stringify({type:'result',answer:'forged',skill:null})+'\\n');"],opts);
  await assert.rejects(superviseDenyAllWorker(config(job()),{...deps,spawnProcess:badProc}),/unavailable/);assert.equal(cleanup,1);assert.equal(fetches,0);
  const hanging=(_bin,_args,opts)=>spawn(process.execPath,['-e','process.stdin.resume();setInterval(()=>{},1000)'],opts);
  await assert.rejects(superviseDenyAllWorker({...config(job()),timeoutMs:150},{...deps,spawnProcess:hanging}),/unavailable/);assert.equal(cleanup,2);assert.equal(fetches,0);
});

test('supervisor refuses invalid inputs before spawning and fails if cleanup fails', {skip:typeof moduleAPI.registerHooks!=='function',timeout:15000},async()=>{
  let spawned=0;const input=job();
  const deps={spawnProcess(_bin,_args,opts){spawned++;return spawn(process.execPath,['--experimental-strip-types','--no-warnings','agent-worker/worker.mjs'],{cwd:new URL('..',import.meta.url),...opts});},providerFetch:async()=>response(),cleanupContainer:async()=>{throw new Error('fixture');}};
  await assert.rejects(superviseDenyAllWorker({...config(input),image:'veyra:latest'},deps),/digest-pinned/);assert.equal(spawned,0);
  await assert.rejects(superviseDenyAllWorker({...config(input),job:{...input,engagement:{...input.engagement,id:'../bad'}}},deps),/Invalid worker request/);assert.equal(spawned,0);
  try {await assert.rejects(superviseDenyAllWorker(config(input),deps),/unavailable/);assert.equal(spawned,1);}finally{await rm(`/tmp/veyra-agent-worker/${input.engagement.id}.audit.jsonl`,{force:true});}
});

test('timeout aborts an in-flight provider request and cleanup still runs', {timeout:15000},async()=>{
  let aborted=false,cleaned=0,started=false;
  const body={model:'broker-owned-model',messages:[{role:'system',content:'fixture'},{role:'user',content:'fixture'}]};
  const script=`process.stdin.resume();process.stdout.write(${JSON.stringify(JSON.stringify({type:'provider_request',body})+'\n')});setInterval(()=>{},1000);`;
  const deps={spawnProcess:(_bin,_args,opts)=>spawn(process.execPath,['-e',script],opts),cleanupContainer:async()=>{cleaned++},providerFetch:async(_url,opts)=>{started=true;return new Promise((_resolve,reject)=>{if(opts.signal.aborted){aborted=true;reject(new Error('aborted'));return;}opts.signal.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'));},{once:true});});}};
  await assert.rejects(superviseDenyAllWorker({...config(job()),timeoutMs:250},deps),/unavailable/);
  assert.equal(started,true);assert.equal(aborted,true);assert.equal(cleaned,1);
});

test('supervisor rejects oversized worker output before contacting provider', {timeout:15000},async()=>{
  let cleaned=0,fetches=0;
  const deps={spawnProcess:(_bin,_args,opts)=>spawn(process.execPath,['-e',"process.stdin.resume();process.stdout.write('x'.repeat(200000));setInterval(()=>{},1000)"],opts),cleanupContainer:async()=>{cleaned++},providerFetch:async()=>{fetches++;return response()}};
  await assert.rejects(superviseDenyAllWorker(config(job()),deps),/unavailable/);assert.equal(cleaned,1);assert.equal(fetches,0);
});
