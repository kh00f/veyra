// UNWIRED worker supervisor. This runs only the deny-all worker, NOT scanners.
// Docker lifecycle handling is not a sandbox proof; do not connect this to an
// API or enable tools until host isolation, identity and approvals are verified.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { validModel, validProviderKey } from '../lib/provider-settings.mjs';
import { denyAllDockerArgs } from './docker-options.mjs';
import { brokerOpenRouter } from './openrouter-broker.mjs';

const DOCKER = '/usr/bin/docker';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const execFileAsync = promisify(execFile);
async function removeContainer(name) {
  await execFileAsync(DOCKER,['rm','-f',name],{timeout:5000,env:{PATH:'/usr/bin:/bin'},maxBuffer:8192});
}
function validJob(job) {
  const e=job?.engagement;
  return job && Object.keys(job).sort().join(',')==='engagement,task' && typeof job.task==='string' && !!job.task.trim() && job.task.length<=500 &&
    e && typeof e==='object' && !Array.isArray(e) && Object.keys(e).sort().join(',')==='id,inScope,outOfScope,target' && UUID.test(e.id || '') &&
    typeof e.target==='string' && !!e.target.trim() && e.target.length<=500 && Array.isArray(e.inScope) && e.inScope.length>0 && e.inScope.length<=100 &&
    Array.isArray(e.outOfScope) && e.outOfScope.length<=100 && [...e.inScope,...e.outOfScope].every(x=>typeof x==='string' && !!x.trim() && x.length<=500);
}

/**
 * Run one tool-free CLI-loop worker with a fixed-provider broker. Caller must
 * establish authenticated tenant identity and consent; this function does not.
 * Test-only process/fetch dependencies are injection points, not API inputs.
 */
export async function superviseDenyAllWorker({image,job,apiKey,model,timeoutMs=45_000}, dependencies={}) {
  if (!validJob(job) || !validModel(model) || !validProviderKey(apiKey) || !Number.isSafeInteger(timeoutMs) || timeoutMs<100 || timeoutMs>60_000) throw new Error('Invalid worker request');
  const args=denyAllDockerArgs(image).filter(x=>x!=='--rm');
  const name=`veyra-deny-${randomUUID()}`;
  args.splice(1,0,'--name',name,'--label','org.veyra.component=deny-all-worker');
  const launch=dependencies.spawnProcess ?? spawn, cleanup=dependencies.cleanupContainer ?? removeContainer;
  const abort=new AbortController(); let proc,finished=false,finalResult,processError;
  try {
    proc=launch(DOCKER,args,{stdio:['pipe','pipe','pipe'],env:{PATH:'/usr/bin:/bin'},shell:false});
    finalResult=await new Promise((resolve,reject)=>{
      let state='provider',buffer='',total=0,brokerAnswer=null,result=null,settled=false;
      const decoder=new StringDecoder('utf8');
      const timer=setTimeout(()=>{abort.abort();fail();},timeoutMs);
      const fail=()=>{if(settled)return;settled=true;clearTimeout(timer);reject(new Error('Isolated worker failed.'));};
      const done=()=>{if(settled)return;settled=true;clearTimeout(timer);resolve(result);};
      proc.once('error',fail);proc.stdin.on('error',fail);proc.stderr.on('error',fail);proc.stdout.on('error',fail);
      // Drain stderr without persisting or displaying untrusted worker output.
      let stderrBytes=0;proc.stderr.on('data',chunk=>{stderrBytes+=chunk.length;if(stderrBytes>16_384)fail();});
      proc.stdout.on('data',chunk=>{
        if(settled)return;
        total+=chunk.length;if(total>180_000){fail();return;}
        buffer+=decoder.write(chunk);if(buffer.length>160_000){fail();return;}
        for(let index;(index=buffer.indexOf('\n'))>=0;){
          const line=buffer.slice(0,index);buffer=buffer.slice(index+1);let msg;
          try {msg=JSON.parse(line);} catch {fail();return;}
          if(state==='provider' && msg && Object.keys(msg).sort().join(',')==='body,type' && msg.type==='provider_request'){
            state='provider_pending';
            brokerOpenRouter(msg.body,{apiKey,model,fetchImpl:dependencies.providerFetch ?? globalThis.fetch,abortSignal:abort.signal}).then(answer=>{
              if(settled)return;brokerAnswer=answer;state='result';proc.stdin.write(`${JSON.stringify({type:'provider_response',text:answer})}\n`);
            }).catch(fail);
          } else if(state==='result' && msg && Object.keys(msg).sort().join(',')==='answer,skill,type' && msg.type==='result' && msg.answer===brokerAnswer && (msg.skill===null || (typeof msg.skill==='string' && msg.skill.length<=200))){
            result={answer:msg.answer,skill:msg.skill};state='exit';proc.stdin.end();
          } else {fail();return;}
        }
      });
      proc.once('close',code=>{finished=true;buffer+=decoder.end();if(code===0 && state==='exit' && !buffer)done();else fail();});
      proc.stdin.write(`${JSON.stringify({type:'start',...job})}\n`);
    });
  } catch (error) { processError=error; }
  finally {
    abort.abort();
    if(proc && !finished)proc.kill('SIGKILL');
    // This also runs on protocol errors and timeouts. A separate orphan reaper
    // is still required for crashes or Docker-daemon races before production.
    try { await cleanup(name); } catch { if(!processError)processError=new Error('Worker cleanup failed.'); }
  }
  if(processError)throw new Error('Isolated worker unavailable.');
  return finalResult;
}
