import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import tar from 'tar-stream';
import { buildClientCliArchive } from '../lib/cli-package.mjs';

async function unpack(archive) {
  const extract=tar.extract(),files=new Map();
  extract.on('entry',(header,stream,next)=>{
    const chunks=[];stream.on('data',chunk=>chunks.push(chunk));
    stream.on('end',()=>{files.set(header.name,{content:Buffer.concat(chunks),mode:header.mode});next();});
    stream.on('error',next);
  });
  await pipeline(Readable.from([archive]),createGunzip(),extract);
  return files;
}

test('CLI package contains the current source and a private client-owned provider configuration',async()=>{
  const apiKey='test-private-key-#-with-quotes-"-123';
  const {archive,version}=await buildClientCliArchive({provider:'anthropic',model:'claude-sonnet-4-5',apiKey});
  assert.ok(archive.length>0);
  const files=await unpack(archive),config=files.get('veyra-cli/.env');
  assert.ok(config);
  const text=config.content.toString('utf8');
  assert.match(text,/^VEYRA_PROVIDER=anthropic$/m);
  assert.match(text,/^VEYRA_PROVIDER_API_KEY_PROVIDER=anthropic$/m);
  assert.ok(text.includes(`VEYRA_PROVIDER_API_KEY_B64=${Buffer.from(apiKey).toString('base64')}`));
  assert.match(text,/^ANTHROPIC_MODEL=claude-sonnet-4-5$/m);
  assert.ok(!text.includes(apiKey));
  assert.equal(config.mode & 0o777,0o600);
  assert.ok(files.has('veyra-cli/src/cli/index.ts'));
  assert.ok(files.has('veyra-cli/src/models/router.ts'));
  assert.ok(files.has('veyra-cli/skills/owasp/a03-injection/SKILL.md'));
  assert.ok(files.has('veyra-cli/bin/veyra.js'));
  assert.ok(files.has('veyra-cli/install.sh'));
  const installer=files.get('veyra-cli/install.sh').content.toString('utf8');
  assert.match(installer,/npm ci/);assert.ok(!installer.includes('git clone'));assert.ok(!installer.includes('github.com'));
  assert.ok(files.has('veyra-cli/INSTALL.txt'));
  assert.ok(!files.has('veyra-cli/web/server.mjs'));
  assert.equal(files.get('veyra-cli/install.sh').mode & 0o777,0o755);
  assert.equal(version,'0.1.0');
});
