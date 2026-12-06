/**
 * Where the app's own files are: migrations, the built website and the
 * Korean word list. Found from this file's location, so the same code works
 * from src/ (tsx, tests) and from the bundled dist/server/*.js, whatever the
 * current folder is. APP_ROOT overrides it.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Walk up from `start` to the folder that has package.json and drizzle/. */
export function findAppRoot(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'drizzle'))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export const APP_ROOT: string = process.env.APP_ROOT ? resolve(process.env.APP_ROOT) : (findAppRoot(dirname(fileURLToPath(import.meta.url))) ?? process.cwd());

/** SQL migrations made by drizzle-kit. */
export const MIGRATIONS_DIR = join(APP_ROOT, 'drizzle');
/** The built website (vite build). */
export const WEB_DIR = join(APP_ROOT, 'dist', 'web');
/** The Korean app's 2,000-word list, next to the platform folder. */
export const PLAN_DIR = resolve(APP_ROOT, '..', 'data', 'plan');
