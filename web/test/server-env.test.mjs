import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadWebEnvironment } from '../lib/server-env.mjs';

test('loads local web and root env files without overriding deployment variables', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'veyra-env-'));
  const webDirectory = join(directory, 'web');
  await mkdir(webDirectory);
  try {
    await writeFile(join(directory, '.env'), [
      'DATABASE_URL=postgresql://root-runtime',
      'OPERATIONS_DATABASE_URL=postgresql://root-ops',
      'APP_ORIGIN=http://root.example',
    ].join('\n'));
    await writeFile(join(webDirectory, '.env'), [
      'DATABASE_URL=postgresql://web-runtime',
      'APP_ORIGIN=http://web.example',
    ].join('\n'));

    const environment = { APP_ORIGIN: 'https://deployment.example' };
    const status = loadWebEnvironment({ webDirectory, repositoryDirectory: directory, environment });

    assert.equal(status.loaded, true);
    assert.deepEqual(status.missing, []);
    assert.equal(environment.DATABASE_URL, 'postgresql://web-runtime');
    assert.equal(environment.OPERATIONS_DATABASE_URL, 'postgresql://root-ops');
    assert.equal(environment.APP_ORIGIN, 'https://deployment.example');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('reports missing account-service settings without exposing values', () => {
  const status = loadWebEnvironment({
    webDirectory: '/nonexistent/veyra-web',
    repositoryDirectory: '/nonexistent/veyra',
    environment: {},
  });
  assert.equal(status.loaded, false);
  assert.deepEqual(status.missing, ['DATABASE_URL', 'OPERATIONS_DATABASE_URL', 'APP_ORIGIN']);
});
