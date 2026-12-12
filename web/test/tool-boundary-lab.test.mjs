import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareCandidatePlan, simulateCandidateInvocation } from '../lib/tool-boundary-lab.mjs';

// Everything below is a fictional fixture: there is no real approval or tool call.
const tenant='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',engagementId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',session='cccccccc-cccc-4ccc-8ccc-cccccccccccc',requester='dddddddd-dddd-4ddd-8ddd-dddddddddddd',reviewer='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const request={tenantId:tenant,sessionId:session,engagement:{id:engagementId,tenantId:tenant,status:'active',attestation:true,inScope:['*.example.com'],outOfScope:['private.example.com']},intent:'Review resource',actions:[{tool:'http_request',input:{url:'https://app.example.com/resource',method:'GET'}},{tool:'http_request',input:{url:'https://example.com/',method:'HEAD'}}]};
const now=Date.parse('2029-01-01T00:00:00Z');
function fixture(){const review=prepareCandidatePlan(request);assert.equal(review.eligible,true);return {reviewedPlan:review.plan,reviewedDigest:review.planDigest,current:structuredClone(request),approval:{status:'approved',tenantStatus:'active',tenantId:tenant,engagementId,sessionId:session,planDigest:review.planDigest,requesterId:requester,reviewer:{id:reviewer,role:'employee',status:'active'},expiresAt:'2030-01-01T00:00:00Z'},invocation:structuredClone(request.actions[0]),actionIndex:0,usedActionIndexes:[],now,auditWouldSucceed:true};}
function rejects(f){const result=simulateCandidateInvocation(f);assert.equal(result.result,'would_reject');assert.equal(result.executionEnabled,false);}

test('candidate restricts the existing CLI tool to a narrow hypothetical schema',()=>{
  assert.equal(prepareCandidatePlan(request).eligible,true);
  const actions=[{tool:'web_fetch',input:{url:'https://example.com/',method:'GET'}},{tool:'http_request',input:{url:'https://example.com/',method:'POST'}},{tool:'http_request',input:{url:'https://example.com/',method:'get'}},{tool:'http_request',input:{url:'https://example.com/',method:'GET',headers:{Host:'private.example.com'}}},{tool:'http_request',input:{url:'https://example.com/',method:'GET',body:'x'}},{tool:'http_request',input:{url:'https://example.com/'}},{tool:'http_request',input:{url:'https://private.example.com/',method:'GET'}},{tool:'http_request',input:{url:'https://127.0.0.1/',method:'GET'}},{tool:'http_request',input:{url:'https://example.com/?q=secret',method:'GET'}}];
  for(const action of actions) assert.equal(prepareCandidatePlan({...request,actions:[action]}).eligible,false,JSON.stringify(action));
  assert.equal(prepareCandidatePlan({...request,actions:Array(1)}).eligible,false);
});
test('passing a simulated review never dispatches or authorizes',()=>{
  const f=fixture();const before=JSON.stringify(f);const result=simulateCandidateInvocation(f);
  assert.equal(result.result,'would_pass_fixture_checks');assert.equal(result.executionEnabled,false);assert.match(result.reason,/no authorization/);assert.equal(JSON.stringify(f),before);
});
test('fixture approval must bind an active tenant, distinct active staff reviewer and exact plan',()=>{
  for(const change of [a=>a.status='pending',a=>a.status='revoked',a=>a.tenantStatus='suspended',a=>a.reviewer.role='client',a=>a.reviewer.status='suspended',a=>a.reviewer.id=requester,a=>a.requesterId='bad',a=>a.tenantId=session,a=>a.engagementId=session,a=>a.sessionId=tenant,a=>a.planDigest='a'.repeat(64),a=>a.expiresAt='2029-01-01T00:00:00Z']){const f=fixture();change(f.approval);rejects(f);}
});
test('current identity, scope, tool policy and reviewed actions cannot drift',()=>{
  for(const change of [f=>f.current.sessionId=tenant,f=>f.current.engagement.status='closed',f=>f.current.engagement.attestation=false,f=>f.current.engagement.inScope=['other.test'],f=>f.current.engagement.outOfScope.push('app.example.com'),f=>f.current.actions[0].input.method='HEAD',f=>f.current.actions[0].input.headers={X:'x'},f=>f.reviewedPlan.actions[0].input.method='HEAD',f=>f.reviewedDigest='bad']){const f=fixture();change(f);rejects(f);}
});
test('exact action index, replay fixture, and simulated audit failure reject',()=>{
  for(const change of [f=>f.invocation.input.url='https://example.com/',f=>f.invocation.input.method='HEAD',f=>f.invocation.input.headers={},f=>f.actionIndex=1,f=>f.actionIndex=-1,f=>f.actionIndex=0.5,f=>f.actionIndex=2,f=>f.usedActionIndexes=[0],f=>f.usedActionIndexes=['0'],f=>f.auditWouldSucceed=false,f=>delete f.auditWouldSucceed]){const f=fixture();change(f);rejects(f);}
  const f=fixture();f.actionIndex=1;f.invocation=structuredClone(request.actions[1]);assert.equal(simulateCandidateInvocation(f).result,'would_pass_fixture_checks');
});
