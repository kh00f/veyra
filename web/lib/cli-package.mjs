import { createGzip } from 'node:zlib';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';
import tar from 'tar-stream';

const REPOSITORY_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WEB_ROOT = fileURLToPath(new URL('../', import.meta.url));
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const PROVIDER_ENV = Object.freeze({
  openrouter: 'OPENROUTER_MODEL',
  anthropic: 'ANTHROPIC_MODEL',
  deepseek: 'DEEPSEEK_MODEL',
});

async function regularFiles(directory, root = directory) {
  const found = [];
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await regularFiles(fullPath, root));
    else if (entry.isFile()) found.push(relative(root, fullPath).split(sep).join('/'));
    else throw new Error('CLI package source contains an unsupported filesystem entry.');
  }
  return found;
}

function configurationFile({ provider, model, apiKey }) {
  const modelVariable = PROVIDER_ENV[provider];
  if (!modelVariable || typeof model !== 'string' || !model || typeof apiKey !== 'string' || !apiKey) {
    throw new Error('CLI provider configuration is invalid.');
  }
  const encodedKey = Buffer.from(apiKey, 'utf8').toString('base64');
  return [
    '# VEYRA CLI settings exported from your authenticated client account.',
    '# The key below is base64-encoded for safe dotenv parsing, not encrypted.',
    `VEYRA_PROVIDER=${provider}`,
    `VEYRA_PROVIDER_API_KEY_PROVIDER=${provider}`,
    `VEYRA_PROVIDER_API_KEY_B64=${encodedKey}`,
    `${modelVariable}=${model}`,
    'VEYRA_ENGAGEMENTS_DIR=./engagements',
    'VEYRA_MAX_STEPS=8',
    '',
  ].join('\n');
}

function entry(pack, name, content, mode) {
  return new Promise((resolve, reject) => {
    pack.entry({ name, size: content.length, mode, mtime: new Date(0) }, content, error => {
      if (error) reject(error);
      else resolve();
    });
  });
}

/** Build a source archive in memory; the provider key is never written to disk. */
export async function buildClientCliArchive({ provider, model, apiKey }) {
  const packageJson = JSON.parse(await readFile(join(REPOSITORY_ROOT, 'package.json'), 'utf8'));
  const rootFiles = [
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'LICENSE',
    'bin/veyra.js',
  ];
  const files = [
    ...rootFiles.map(path => ({ source: path, archive: path })),
    { source: 'cli-installer.sh', archive: 'install.sh', web: true },
    ...(await regularFiles(join(REPOSITORY_ROOT, 'src'))).map(path => ({ source: `src/${path}`, archive: `src/${path}` })),
    ...(await regularFiles(join(REPOSITORY_ROOT, 'skills'))).map(path => ({ source: `skills/${path}`, archive: `skills/${path}` })),
    { source: 'knowledge/cve/sources.json', archive: 'knowledge/cve/sources.json' },
    { source: 'cli-download-instructions.txt', archive: 'INSTALL.txt', web: true },
  ];
  const pack = tar.pack();
  const gzip = createGzip({ level: 9 });
  const chunks = [];
  let total = 0;
  const finished = new Promise((resolve, reject) => {
    gzip.on('data', chunk => chunks.push(chunk));
    gzip.on('end', resolve);
    gzip.on('error', reject);
    pack.on('error', reject);
  });
  pack.pipe(gzip);

  try {
    for (const file of files) {
      const root = file.web ? WEB_ROOT : REPOSITORY_ROOT;
      const content = await readFile(join(root, file.source));
      total += content.length;
      if (total > MAX_SOURCE_BYTES) throw new Error('CLI package exceeds the configured size limit.');
      const executable = file.archive === 'bin/veyra.js' || file.archive === 'install.sh';
      await entry(pack, `veyra-cli/${file.archive}`, content, executable ? 0o755 : 0o644);
    }
    await entry(pack, 'veyra-cli/.env', Buffer.from(configurationFile({ provider, model, apiKey })), 0o600);
    pack.finalize();
    await finished;
    return { archive: Buffer.concat(chunks), version: packageJson.version };
  } catch (error) {
    pack.destroy(error);
    gzip.destroy(error);
    await finished.catch(() => {});
    throw error;
  }
}
