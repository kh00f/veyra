import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// Exercise the real CLI tool without editing it or making network requests.
// Run in a separate process so the fetch stub and registry cannot affect other tests.
test('CLI http_request contract: scope and audit ordering, redirects, and unsafe input surface', {skip: !process.allowedNodeEnvironmentFlags.has('--experimental-strip-types')}, ()=>{
  const script = String.raw`
    import assert from 'node:assert/strict';
    const calls=[], events=[];
    // Install before importing the tool; every fetch is intercepted in-process.
    globalThis.fetch=async (url,opts)=>{events.push('fetch');calls.push({url,opts});return new Response('fixture',{status:200,headers:{'content-type':'text/plain'}})};
    const {httpRequest}=await import('../src/tools/http-request.ts');
    assert.equal(httpRequest.name,'http_request');assert.equal(httpRequest.safe,true);assert.equal(httpRequest.scopeRequired,true);
    const allow={engagementId:'fixture',scopeCheck:url=>{events.push('scope');return {allowed:true,reason:'fixture'}},audit:event=>{events.push('audit');assert.equal(event.allowed,true)}};
    const result=await httpRequest.run({url:'https://fixture.invalid/',method:'GET'},allow);
    assert.match(result,/HTTP 200/);assert.deepEqual(events,['scope','audit','fetch']);assert.equal(calls[0].opts.redirect,'manual');
    events.length=0;calls.length=0;
    const denied=await httpRequest.run({url:'https://fixture.invalid/'},{...allow,scopeCheck:()=>({allowed:false,reason:'denied'}),audit:event=>assert.equal(event.allowed,false)});
    assert.match(denied,/refused/);assert.equal(calls.length,0);
    await assert.rejects(()=>httpRequest.run({url:'https://fixture.invalid/'},{...allow,audit:()=>{throw new Error('audit failed')}}),/audit failed/);assert.equal(calls.length,0);
    // CLI accepts more than the lab candidate, despite safe=true. Never infer
    // web authorization or a read-only method from the CLI metadata.
    await httpRequest.run({url:'https://fixture.invalid/',method:'POST',headers:{'X-Test':'fixture'},body:'fixture'},allow);
    assert.equal(calls[0].opts.method,'POST');assert.equal(calls[0].opts.body,'fixture');assert.equal(calls[0].opts.headers['X-Test'],'fixture');
  `;
  const result=spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',script],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:15000});
  assert.equal(result.error,undefined,result.error?.message);assert.equal(result.status,0,`${result.stdout}\n${result.stderr}`);
});
