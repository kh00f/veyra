import { test } from 'node:test';
import assert from 'node:assert/strict';
import {encryptProviderKey,decryptProviderKey,providerStatus,validModel} from '../lib/provider-settings.mjs';

test('provider secrets use randomized authenticated encryption and fail closed',()=>{
  const master='a'.repeat(64),secret='sk-or-test-fixture-secret';
  const first=encryptProviderKey(secret,master),second=encryptProviderKey(secret,master);
  assert.notEqual(first,second);assert.ok(!first.includes(secret));assert.equal(decryptProviderKey(first,master),secret);
  assert.throws(()=>decryptProviderKey(first,'b'.repeat(64)),/unavailable/);
  const parts=first.split('.');parts[3]=(parts[3][0]==='a'?'b':'a')+parts[3].slice(1);assert.throws(()=>decryptProviderKey(parts.join('.'),master),/unavailable/);
  assert.throws(()=>encryptProviderKey(secret,'invalid'),/unavailable/);
  const status=providerStatus({model:'openrouter/free',key_envelope:first},'b'.repeat(64));assert.equal(status.keyConfigured,true);assert.equal(status.keyUsable,false);assert.ok(!JSON.stringify(status).includes(first));
  assert.equal(validModel('openrouter/free'),true);assert.equal(validModel('https://evil.test/?key=x'),false);assert.equal(validModel('vendor/model:online'),false);assert.equal(validModel('perplexity/sonar-pro'),false);
});
