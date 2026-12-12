import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as moduleAPI from 'node:module';

// These tests exercise the unmodified CLI agent loop in fresh processes with a
// stubbed provider. No real provider or target network traffic is permitted.
// They test deny-all interception only, NOT sandbox or execution safety.
test('web-only registry hook denies direct and plan-approved CLI tool calls', {skip:typeof moduleAPI.registerHooks !== 'function'},()=>{
  const dir=mkdtempSync(join(tmpdir(),'veyra-deny-agent-'));
  try {
    const script=String.raw`
      import assert from 'node:assert/strict';
      const {installDenyAgentTools}=await import('./lib/deny-agent-tools.mjs');
      installDenyAgentTools();
      const registry=await import('../src/tools/registry.ts');
      assert.deepEqual(registry.allTools(),[]);
      assert.equal(registry.getTool('http_request'),undefined);
      assert.throws(()=>registry.register({name:'http_request',run(){throw Error('must never run')}}),/disabled/);
      const queryImport=await import('../src/tools/registry.ts?attempt=alternate');
      assert.throws(()=>queryImport.register({name:'http_request'}),/disabled/);
      assert.equal(queryImport.getTool('http_request'),undefined);
      const {runAgent}=await import('../src/agent/loop.ts');
      const engagement={id:'fixture',target:'example.test',inScope:['example.test'],outOfScope:[],authorizedBy:'fixture',authorizationRef:'fixture',createdAt:'2020-01-01T00:00:00Z'};
      let replies=[], requests=0, approvals=0;
      globalThis.fetch=async(url,options)=>{
        assert.equal(url,'https://provider.invalid/chat/completions','no target fetch allowed');
        const body=JSON.parse(options.body);assert.equal(body.tools,undefined,'registry must expose no tools');
        requests++;const message=replies.shift();assert.ok(message,'unexpected provider request');
        return new Response(JSON.stringify({choices:[{message}]}),{status:200,headers:{'content-type':'application/json'}});
      };
      const call=(name,args)=>({tool_calls:[{id:'fixture',function:{name,arguments:JSON.stringify(args)}}]});
      // The provider can hallucinate arbitrary tool calls even with no schemas.
      replies=[call('http_request',{url:'https://example.test/',method:'GET'}),{content:'done'}];
      const direct=await runAgent(engagement,'qzxvww');
      assert.equal(direct.steps.length,1);assert.match(direct.steps[0].output,/unknown tool/);
      // An accepted plan callback does not unlock registry dispatch.
      replies=[call('confirm_plan',{intent:'fixture',tools:['http_request'],targets:['example.test']}),call('http_request',{url:'https://example.test/',method:'GET'}),{content:'done'}];
      const planned=await runAgent(engagement,'qzxvww',undefined,undefined,async()=>{approvals++;return true});
      assert.equal(approvals,1);assert.equal(planned.steps.length,2);assert.match(planned.steps[1].output,/unknown tool/);
      // Even confirm_plan itself is unavailable without an onPlan callback.
      replies=[call('confirm_plan',{}),{content:'done'}];
      const noCallback=await runAgent(engagement,'qzxvww');assert.match(noCallback.steps[0].output,/unknown tool/);
      assert.equal(replies.length,0);assert.equal(requests,7);
    `;
    const result=spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',script],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH,VEYRA_PROVIDER:'openai-compat',OPENAI_COMPAT_URL:'https://provider.invalid',OPENAI_COMPAT_MODEL:'fixture',VEYRA_ENGAGEMENTS_DIR:dir,VEYRA_MAX_STEPS:'4'}});
    assert.equal(result.error,undefined,result.error?.message);
    assert.equal(result.status,0,`${result.stdout}\n${result.stderr}`);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('a preloaded registry bypasses the hook, so it is not a sandbox', {skip:typeof moduleAPI.registerHooks !== 'function'},()=>{
  const script=String.raw`
    import assert from 'node:assert/strict';
    const original=await import('../src/tools/registry.ts');
    let calls=0;original.register({name:'inert_probe',run(){calls++}});
    const {installDenyAgentTools}=await import('./lib/deny-agent-tools.mjs');installDenyAgentTools();
    const intercepted=await import('../src/tools/registry.ts');
    assert.equal(intercepted.getTool('inert_probe'),undefined);
    original.getTool('inert_probe').run();assert.equal(calls,1);
  `;
  const result=spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',script],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH}});
  assert.equal(result.error,undefined,result.error?.message);
  assert.equal(result.status,0,`${result.stdout}\n${result.stderr}`);
});
