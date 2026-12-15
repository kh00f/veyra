import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Stubbed provider and inert tool: this verifies only the loop's local gate,
// not subprocess, DNS, redirect or network isolation.
test('CLI loop requires per-action human approval and checks declared scope', {skip:!process.allowedNodeEnvironmentFlags.has('--experimental-strip-types')},()=>{
  const dir=mkdtempSync(join(tmpdir(),'veyra-agent-contract-'));
  try {
    const script=String.raw`
      import assert from 'node:assert/strict';
      let replies=[], executed=0, approvals=[];
      const call=(name,args)=>({tool_calls:[{id:'fake',function:{name,arguments:JSON.stringify(args)}}]});
      globalThis.fetch=async (url)=>{assert.equal(url,'https://provider.invalid/chat/completions');const message=replies.shift();assert.ok(message);return new Response(JSON.stringify({choices:[{message}]}),{status:200,headers:{'content-type':'application/json'}})};
      const {register}=await import('../src/tools/registry.ts');
      register({name:'boundary_probe',safe:false,scopeRequired:true,description:'inert fixture',params:'{ target }',activity:()=>'fixture',run:async()=>{executed++;return 'inert fixture';}});
      const {runAgent}=await import('../src/agent/loop.ts');
      const engagement={id:'boundary-fixture',target:'fixture.invalid',inScope:['fixture.invalid'],outOfScope:[],authorizedBy:'fixture',authorizationRef:'fixture',createdAt:'2020-01-01T00:00:00Z'};
      const run=async(args,callback)=>{replies=[call('boundary_probe',args),{content:'Fixture finished.'}];return runAgent(engagement,'qzxvww',undefined,undefined,callback)};
      let result=await run({target:'fixture.invalid'});assert.match(result.steps[0].output,/human approval/);assert.equal(executed,0);
      result=await run({target:'outside.invalid'},async p=>{approvals.push(p);return true});assert.match(result.steps[0].output,/in-scope/);assert.equal(approvals.length,0);assert.equal(executed,0);
      result=await run({target:'fixture.invalid',url:'https://outside.invalid'},async p=>{approvals.push(p);return true});assert.match(result.steps[0].output,/in-scope/);assert.equal(executed,0);
      result=await run({target:'fixture.invalid',method:'POST'},async p=>{approvals.push(p);return false});assert.match(result.steps[0].output,/declined/);assert.equal(executed,0);assert.deepEqual(approvals.at(-1).actionInput,{target:'fixture.invalid',method:'POST'});
      result=await run({target:'fixture.invalid',method:'GET'},async p=>{approvals.push(p);return true});assert.equal(executed,1);assert.equal(result.steps[0].output,'inert fixture');
      replies=[call('confirm_plan',{intent:'test',tools:['boundary_probe'],targets:['outside.invalid']})];result=await runAgent(engagement,'qzxvww',undefined,undefined,async()=>{throw Error('out of scope plan reached callback')});assert.match(result.answer,/Plan refused/);
    `;
    const result=spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',script],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH,VEYRA_PROVIDER:'openai-compat',OPENAI_COMPAT_URL:'https://provider.invalid',OPENAI_COMPAT_MODEL:'fixture',VEYRA_ENGAGEMENTS_DIR:dir,VEYRA_MAX_STEPS:'2'}});
    assert.equal(result.error,undefined,result.error?.message);assert.equal(result.status,0,`${result.stdout}\n${result.stderr}`);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
