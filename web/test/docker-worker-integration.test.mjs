// Explicit opt-in only: launches real containers on a disposable, local Linux
// Docker host. Never use an untrusted image or a shared/production Docker host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { denyAllDockerArgs } from '../agent-worker/docker-options.mjs';
import { superviseDenyAllWorker } from '../agent-worker/supervisor.mjs';

const image=process.env.VEYRA_DISPOSABLE_DOCKER_IMAGE;
const enabled=process.env.VEYRA_DISPOSABLE_DOCKER_TEST==='1' && !!image;
const docker='/usr/bin/docker';
function run(args) {
  return new Promise((resolve,reject)=>{
    const child=spawn(docker,args,{stdio:['ignore','pipe','pipe'],env:{PATH:'/usr/bin:/bin'},shell:false});let stdout='',size=0,settled=false;
    const timer=setTimeout(()=>{child.kill('SIGKILL');finish(new Error('Docker test timed out'));},20000);
    function finish(error,value){if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);}
    child.on('error',error=>finish(error));child.stdout.on('data',chunk=>{size+=chunk.length;if(size>16000){child.kill('SIGKILL');finish(new Error('Docker output exceeded limit'));}else stdout+=chunk;});
    child.stderr.resume();child.on('close',code=>code===0?finish(null,stdout):finish(new Error(`Docker command failed (${code})`)));
  });
}

test('disposable Docker host: isolated CLI worker, network namespace and container hardening', {skip:!enabled,timeout:90000},async()=>{
  // Validate digest before starting any process. This must refer to the trusted
  // VEYRA worker image built by the operator, already pulled to this host.
  const isolated=denyAllDockerArgs(image),portServer=createServer(socket=>socket.end('fixture'));
  await new Promise((resolve,reject)=>{portServer.once('error',reject);portServer.listen(0,'127.0.0.1',resolve)});
  try {
    const port=portServer.address().port;
    const probe=`const net=require('node:net');const s=net.connect({host:'127.0.0.1',port:${port}});s.setTimeout(1200);s.on('connect',()=>{console.log('CONNECTED');s.destroy()});s.on('error',()=>console.log('BLOCKED'));s.on('timeout',()=>{console.log('BLOCKED');s.destroy()})`;
    // Positive control ensures that this particular local host fixture is
    // reachable by a container using host networking before testing isolation.
    const host=['run','--rm','--network=host','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=65532:65532','--pull=never','--entrypoint=node',image,'-e',probe];
    assert.match(await run(host),/CONNECTED/);
    const args=isolated.slice(0,-1);args.push('--entrypoint=node',image,'-e',probe);assert.match(await run(args),/BLOCKED/);
    const inspect=`const fs=require('node:fs'),os=require('node:os');let writable=true;try{fs.writeFileSync('/app/veyra-should-not-write','x')}catch{writable=false}fs.writeFileSync('/tmp/veyra-fixture','x');const s=fs.readFileSync('/proc/self/status','utf8');console.log(JSON.stringify({uid:process.getuid(),gid:process.getgid(),writable,interfaces:Object.keys(os.networkInterfaces()),cap:(s.match(/^CapEff:\\s*(\\w+)/m)||[])[1],nnp:(s.match(/^NoNewPrivs:\\s*(\\w+)/m)||[])[1]}))`;
    const hardening=isolated.slice(0,-1);hardening.push('--entrypoint=node',image,'-e',inspect);const state=JSON.parse((await run(hardening)).trim());
    assert.equal(state.uid,65532);assert.equal(state.gid,65532);assert.equal(state.writable,false);assert.deepEqual(state.interfaces,['lo']);assert.match(state.cap,/^0+$/);assert.equal(state.nnp,'1');
    const job={task:'qzxvww',engagement:{id:randomUUID(),target:'example.test',inScope:['example.test'],outOfScope:[]}};
    const result=await superviseDenyAllWorker({image,job,apiKey:'sk-or-fixture-docker-key',model:'fixture/model'},{providerFetch:async()=>new Response(JSON.stringify({choices:[{message:{role:'assistant',content:'Fixture response. No scan ran.'}}]}),{status:200})});
    assert.equal(result.answer,'Fixture response. No scan ran.');
  } finally {await new Promise(resolve=>portServer.close(resolve));}
});
