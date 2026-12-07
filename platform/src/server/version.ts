import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_ROOT } from './paths';

/** The app version from package.json, shown by /api/health. */
export const APP_VERSION: string = (() => {
  try {
    return (JSON.parse(readFileSync(join(APP_ROOT, 'package.json'), 'utf8')) as { version: string }).version;
  } catch {
    return '0.0.0';
  }
})();
