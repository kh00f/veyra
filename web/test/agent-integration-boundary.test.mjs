import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// This test imports the unmodified CLI loop in a separate process, registers a
// deliberately inert fake tool, and replaces every provider fetch before import.
// It demonstrates the existing safety gap; it is NOT an execution boundary.
test('real CLI loop does not enforce plan approval before dispatching a tool', {skip:!process.allowedNodeEnvironmentFlags.has('--experimental-strip-types')},()=>{
  const dir=mkdtempSync(join(tmpdir(),'veyra-agent-contract-'));
  try {
    const script=String.raw`
      import assert from 'node:assert/strict';
      let sent=0, executed=0, planCalls=0;
      const responses=[
        {tool_calls:[{id:'fake',function:{name:'boundary_probe',arguments:'{}'}}]},
        {content:'Fixture finished.'},
        {tool_calls:[{id:'fake',function:{name:'confirm_plan',arguments:JSON.stringify({intent:'test',tools:['boundary_probe'],targets:['fixture.invalid']})}}]},
      ];
      globalThis.fetch=async (url)=>{assert.equal(url,'https://provider.invalid/chat/completions');const message=responses[sent++];assert.ok(message);return new Response(JSON.stringify({choices:[{message}]}),{status:200,headers:{'content-type':'application/json'}})};
      const {register}=await import('../src/tools/registry.ts');
      register({name:'boundary_probe',safe:false,scopeRequired:true,description:'inert fixture',params:'{}',activity:()=>'fixture',run:async()=>{executed++;return 'inert fixture';}});
      const {runAgent}=await import('../src/agent/loop.ts');
      const engagement={id:'boundary-fixture',target:'fixture.invalid',inScope:['fixture.invalid'],outOfScope:[],authorizedBy:'fixture',authorizationRef:'fixture',createdAt:'2020-01-01T00:00:00Z'};
      const noPlan=await runAgent(engagement,'qzxvww',undefined,undefined,async()=>{planCalls++;return false});
      assert.equal(noPlan.answer,'Fixture finished.');assert.equal(executed,1);assert.equal(planCalls,0);
      const declined=await runAgent(engagement,'qzxvww',undefined,undefined,async()=>{planCalls++;return false});
      assert.match(declined.answer,/Plan declined/);assert.equal(executed,1);assert.equal(planCalls,1);assert.equal(sent,3);
    `;
    const result=spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',script],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH,VEYRA_PROVIDER:'openai-compat',OPENAI_COMPAT_URL:'https://provider.invalid',OPENAI_COMPAT_MODEL:'fixture',VEYRA_ENGAGEMENTS_DIR:dir,VEYRA_MAX_STEPS:'2'}});
    assert.equal(result.error,undefined,result.error?.message);assert.equal(result.status,0,`${result.stdout}\n${result.stderr}`);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
