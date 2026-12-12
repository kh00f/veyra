// Server-only encrypted OpenRouter configuration. Never include plaintext key or
// encrypted envelope in an API response or audit event. Key management,
// backup, rotation and access to the host environment remain operational duties.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
const AAD = Buffer.from('veyra.openrouter.api-key.v1');
const modelPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const secretPattern = /^[\x21-\x7e]{8,512}$/;
// Known search-enabled model variants are not suitable for the tool-free
// assistant. This denylist is not exhaustive; operators must verify the model.
export function validModel(value) { return typeof value === 'string' && modelPattern.test(value) && !/(?:^perplexity\/sonar|:online(?:$|:))/i.test(value); }
export function validProviderKey(value) { return typeof value === 'string' && secretPattern.test(value); }
export function masterKeyReady(value) { return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value); }
export function encryptProviderKey(secret, masterKey) {
  if (!validProviderKey(secret) || !masterKeyReady(masterKey)) throw new Error('provider encryption unavailable');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(masterKey,'hex'),iv);cipher.setAAD(AAD);
  const encrypted=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
  return `v1.${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${encrypted.toString('hex')}`;
}
export function decryptProviderKey(envelope, masterKey) {
  if (!masterKeyReady(masterKey) || typeof envelope !== 'string') throw new Error('provider encryption unavailable');
  const parts=envelope.split('.');
  if (parts.length!==4 || parts[0]!=='v1' || !/^[a-f0-9]{24}$/.test(parts[1]) || !/^[a-f0-9]{32}$/.test(parts[2]) || !/^(?:[a-f0-9]{2}){8,512}$/.test(parts[3])) throw new Error('provider encryption unavailable');
  try {
    const cipher=createDecipheriv('aes-256-gcm',Buffer.from(masterKey,'hex'),Buffer.from(parts[1],'hex'));cipher.setAAD(AAD);cipher.setAuthTag(Buffer.from(parts[2],'hex'));
    const secret=Buffer.concat([cipher.update(Buffer.from(parts[3],'hex')),cipher.final()]).toString('utf8');
    if (!validProviderKey(secret)) throw new Error(); return secret;
  } catch { throw new Error('provider encryption unavailable'); }
}
export function providerStatus(row, masterKey) {
  if (!row) throw new Error('provider settings unavailable');
  const keyConfigured=!!row.key_envelope;
  let keyUsable=false;
  if (keyConfigured) { try { decryptProviderKey(row.key_envelope,masterKey);keyUsable=true; } catch {} }
  return {provider:'openrouter',model:row.model,keyConfigured,keyUsable,encryptionReady:masterKeyReady(masterKey),updatedAt:row.updated_at,executionEnabled:false};
}
