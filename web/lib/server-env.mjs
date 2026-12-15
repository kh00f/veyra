import { config } from 'dotenv';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const REQUIRED_ACCOUNT_ENV = ['DATABASE_URL', 'OPERATIONS_DATABASE_URL', 'APP_ORIGIN'];

/** Load optional local server configuration without overriding deployment env vars. */
export function loadWebEnvironment({ webDirectory, repositoryDirectory, environment = process.env }) {
  const paths = [
    join(webDirectory, '.env'),
    join(repositoryDirectory, '.env'),
  ].filter(existsSync);

  if (paths.length > 0) config({ path: paths, processEnv: environment, quiet: true });

  return {
    loaded: paths.length > 0,
    missing: REQUIRED_ACCOUNT_ENV.filter((name) => !String(environment[name] ?? '').trim()),
  };
}
