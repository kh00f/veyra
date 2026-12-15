import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('CLI web_fetch checks scope and does not follow redirects', {skip:!process.allowedNodeEnvironmentFlags.has('--experimental-strip-types')},()=>{
 const dir=mkdtempSync(join(tmpdir(),'veyra-fetch-'));
 try {
  const script=String.raw`
   import assert from 'node:assert/strict';
   let sent=0;globalThis.fetch=async(url,opts)=>{sent++;assert.equal(url,'https://fixture.invalid/');assert.equal(opts.redirect,'manual');return new Response('redirect', {status:302,headers:{location:'https://outside.invalid/'}})};
   const {webFetch}=await import('../src/tools/web-fetch.ts');assert.equal(webFetch.scopeRequired,true);
   const audit=[];const ctx={engagementId:'fixture',scopeCheck:t=>({allowed:t==='https://fixture.invalid/',reason:'fixture'}),audit:e=>audit.push(e)};
   assert.match(await webFetch.run({url:'https://outside.invalid/'},ctx),/refused/);assert.equal(sent,0);assert.equal(audit[0].allowed,false);
   assert.match(await webFetch.run({url:'https://fixture.invalid/'},ctx),/HTTP 302/);assert.equal(sent,1);
  `;
  const r=spawnSync(process.execPath,['--experimental-strip-types','--no-warnings','--input-type=module','-e',script],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH,VEYRA_ENGAGEMENTS_DIR:dir}});
  assert.equal(r.error,undefined,r.error?.message);assert.equal(r.status,0,`${r.stdout}\n${r.stderr}`);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
