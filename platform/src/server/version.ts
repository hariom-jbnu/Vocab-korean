import { readFileSync } from 'node:fs';

/** The app version from package.json, shown by /api/health. */
export const APP_VERSION: string = (() => {
  try {
    return (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;
  } catch {
    return '0.0.0';
  }
})();
