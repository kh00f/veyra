// Per-seat secrets. The context is authenticated so ciphertext copied to a
// different account/provider cannot decrypt. Never return secret material.
import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import {validModel,validProviderKey,masterKeyReady} from './provider-settings.mjs';
export const providers=Object.freeze({openrouter:'OpenRouter',anthropic:'Anthropic',deepseek:'DeepSeek'});
export function validateProvider(provider,model,key){return Object.hasOwn(providers,provider) && validModel(model) && validProviderKey(key);}
function context(tenantId,userId,provider){return Buffer.from(`veyra.client-provider.v1:${tenantId}:${userId}:${provider}`)}
export function sealClientKey(key,master,tenantId,userId,provider) {
  if(!validProviderKey(key)||!masterKeyReady(master)||!Object.hasOwn(providers,provider))throw new Error('provider encryption unavailable');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(master,'hex'),iv);cipher.setAAD(context(tenantId,userId,provider));
  const ciphertext=Buffer.concat([cipher.update(key,'utf8'),cipher.final()]);
  return `v1.${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${ciphertext.toString('hex')}`;
}
export function openClientKey(envelope,master,tenantId,userId,provider) {
  if(!masterKeyReady(master)||!Object.hasOwn(providers,provider)||typeof envelope!=='string')throw new Error('provider encryption unavailable');
  const p=envelope.split('.');if(p.length!==4||p[0]!=='v1'||!/^[a-f0-9]{24}$/.test(p[1])||!/^[a-f0-9]{32}$/.test(p[2])||!/^(?:[a-f0-9]{2}){8,512}$/.test(p[3]))throw new Error('provider encryption unavailable');
  try{const d=createDecipheriv('aes-256-gcm',Buffer.from(master,'hex'),Buffer.from(p[1],'hex'));d.setAAD(context(tenantId,userId,provider));d.setAuthTag(Buffer.from(p[2],'hex'));const value=Buffer.concat([d.update(Buffer.from(p[3],'hex')),d.final()]).toString('utf8');if(!validProviderKey(value))throw new Error();return value;}catch{throw new Error('provider encryption unavailable')}
}
export function fingerprintClientKey(key,master){if(!validProviderKey(key)||!masterKeyReady(master))throw new Error('provider encryption unavailable');return createHmac('sha256',Buffer.from(master,'hex')).update('veyra.client-provider.fingerprint.v1\0').update(key).digest('hex');}
export function clientProviderStatus(row,master){
 if(!row || !row.key_envelope)return {configured:false,ownership:row?.ownership ?? null,encryptionReady:masterKeyReady(master),executionEnabled:false};
 let usable=false;try{openClientKey(row.key_envelope,master,row.tenant_id,row.user_id,row.provider);usable=true}catch{}
 return {configured:true,provider:row.provider,model:row.model,ownership:row.ownership,revision:row.revision,usable,updatedAt:row.updated_at,encryptionReady:masterKeyReady(master),executionEnabled:false};
}
