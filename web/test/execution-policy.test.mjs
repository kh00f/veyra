import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareReviewPlan, compareReviewedPlan } from '../lib/execution-policy.mjs';

// Fictional profile only: no production adapter or tool execution exists.
const tenantId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const engagementId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const sessionId='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const profiles={ hypothetical_http:{safe:false,scopeRequired:true,targetField:'url',parameters:{url:'string',method:'string',depth:'integer'}} };
const engagement={id:engagementId,tenantId,status:'active',attestation:true,inScope:['*.example.com'],outOfScope:['*.excluded.example.com']};
const actions=[{tool:'hypothetical_http',input:{url:'https://app.example.com/path',method:'GET',depth:1}}];
function request(overrides={}) { return {tenantId,sessionId,engagement,intent:'Review the declared resource',actions,profiles,...overrides}; }
function assessUrl(url, scope=engagement) { return prepareReviewPlan(request({engagement:scope,actions:[{tool:'hypothetical_http',input:{url,method:'GET',depth:1}}]})); }
function compare(review,current=request(),expiresAt='2030-01-01T00:00:00.000Z',now=Date.parse('2029-01-01T00:00:00Z')) { return compareReviewedPlan({reviewedPlan:review.plan,reviewedDigest:review.planDigest,current,expiresAt,now}); }

test('empty production adapter catalogue denies every candidate',()=>{
  assert.equal(prepareReviewPlan(request({profiles:undefined})).eligible,false);
  assert.equal(prepareReviewPlan(request({profiles:{}})).eligible,false);
  assert.equal(prepareReviewPlan(request({actions:[]})).eligible,false);
});
test('offline review is deterministic and does not authorize execution',()=>{
  const a=prepareReviewPlan(request()), b=prepareReviewPlan(request({actions:[{tool:'hypothetical_http',input:{depth:1,url:'https://APP.EXAMPLE.COM/path',method:'GET'}}]}));
  assert.equal(a.eligible,true);assert.equal(a.planDigest,b.planDigest);
  assert.equal(a.plan.actions[0].target,'https://app.example.com/path');
  assert.equal(compare(a).matches,true);assert.match(compare(a).reason,/no execution authorization/);
});
test('identity, attestation and active engagement are mandatory',()=>{
  for(const patch of [{tenantId:'not-a-uuid'},{sessionId:'not-a-uuid'},{engagement:{...engagement,tenantId:sessionId}},{engagement:{...engagement,status:'pending_review'}},{engagement:{...engagement,attestation:false}}]) assert.equal(prepareReviewPlan(request(patch)).eligible,false);
});
test('scope is strict, denial takes precedence and wildcards include the apex',()=>{
  for(const url of ['https://example.com','https://app.example.com/path']) assert.equal(assessUrl(url).eligible,true,url);
  for(const url of ['https://example.com.evil.test/','https://excluded.example.com','https://a.excluded.example.com','https://notexample.com']) assert.equal(assessUrl(url).eligible,false,url);
  for(const invalid of [['https://example.com'],['*.'],['example.com:443'],[' example.com'],['127.0.0.1'],['']]) assert.equal(assessUrl('https://app.example.com',{...engagement,outOfScope:invalid}).eligible,false,invalid.join());
});
test('ambiguous network targets are rejected before review',()=>{
  const urls=['http://app.example.com','https://user@app.example.com/','https://app.example.com:443/','https://app.example.com/?q=1','https://app.example.com/#fragment','https://app.example.com/a%2fb','https://app.example.com/../admin','https://app.example.com/./x','https://127.0.0.1/','https://127.1/','https://0x7f.0.0.1/','https://[::1]/','https://localhost/','https://service.local/','https://app.example.com\\@evil.test/','https://app.example.com/\n'];
  for(const url of urls) assert.equal(assessUrl(url).eligible,false,url);
});
test('only trusted explicit schemas and exact input fields are accepted',()=>{
  const choices=[{tool:'unknown',input:actions[0].input},{...actions[0],input:{...actions[0].input,flags:'--unsafe'}},{...actions[0],input:{url:actions[0].input.url,method:'GET'}},{...actions[0],input:{...actions[0].input,depth:'1'}},{...actions[0],input:{...actions[0].input,depth:1.5}}];
  for(const action of choices) assert.equal(prepareReviewPlan(request({actions:[action]})).eligible,false);
  assert.equal(prepareReviewPlan(request({profiles:{hypothetical_http:{...profiles.hypothetical_http,scopeRequired:false}}})).eligible,false);
  assert.equal(prepareReviewPlan(request({profiles:{hypothetical_http:{...profiles.hypothetical_http,parameters:{url:'object'}}}})).eligible,false);
});
test('review snapshots reject mutations, scope and policy drift, expiry, and session changes',()=>{
  const review=prepareReviewPlan(request()); assert.equal(review.eligible,true);
  assert.equal(compare(review,request({actions:[{...actions[0],input:{...actions[0].input,method:'POST'}}]})).matches,false);
  assert.equal(compare(review,request({engagement:{...engagement,outOfScope:['secret.example.com']}})).matches,false);
  assert.equal(compare(review,request({engagement:{...engagement,status:'closed'}})).matches,false);
  assert.equal(compare(review,request({sessionId:'dddddddd-dddd-4ddd-8ddd-dddddddddddd'})).matches,false);
  assert.equal(compare(review,request({profiles:{hypothetical_http:{...profiles.hypothetical_http,safe:true}}})).matches,false);
  assert.equal(compare(review,request(),'2029-01-01T00:00:00Z').matches,false);
  assert.equal(compare(review,request(),'not-a-date').matches,false);
  const altered=structuredClone(review.plan);altered.actions[0].input.method='POST';
  assert.equal(compareReviewedPlan({reviewedPlan:altered,reviewedDigest:review.planDigest,current:request(),expiresAt:'2030-01-01T00:00:00Z',now:0}).matches,false);
});
test('scope ordering does not change the snapshot; extra actions do',()=>{
  const scope={...engagement,inScope:['*.example.com','example.net'],outOfScope:['*.excluded.example.com','private.example.com']};
  const review=prepareReviewPlan(request({engagement:scope}));
  assert.equal(compare(review,request({engagement:{...scope,inScope:[...scope.inScope].reverse(),outOfScope:[...scope.outOfScope].reverse()}})).matches,true);
  assert.equal(compare(review,request({engagement:scope,actions:[...actions,...actions]})).matches,false);
});


test('malformed sparse inputs and snapshots fail closed',()=>{
  assert.equal(prepareReviewPlan(request({actions:Array(1)})).eligible,false);
  assert.equal(assessUrl('https://example.com',{...engagement,outOfScope:Array(1)}).eligible,false);
  const circular={};circular.self=circular;
  assert.equal(compareReviewedPlan({reviewedPlan:circular,reviewedDigest:'a'.repeat(64),current:request(),expiresAt:'2030-01-01T00:00:00Z',now:0}).matches,false);
});
