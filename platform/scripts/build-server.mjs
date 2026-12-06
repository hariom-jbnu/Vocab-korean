/**
 * Bundle the server and its command-line tools into dist/server/*.js, so
 * production runs plain `node` with no TypeScript compiler in memory.
 * npm packages stay external: they load from node_modules as usual.
 */
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

const ENTRIES = ['index', 'seed', 'importKorean', 'backup', 'restore', 'reset', 'admin'];

rmSync('dist/server', { recursive: true, force: true });
const result = await build({
  entryPoints: ENTRIES.map((name) => `src/server/${name}.ts`),
  outdir: 'dist/server',
  bundle: true,
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  sourcemap: true,
  metafile: true,
  logLevel: 'warning',
});

const outputs = Object.entries(result.metafile.outputs).filter(([file]) => file.endsWith('.js'));
const kb = outputs.reduce((sum, [, o]) => sum + o.bytes, 0) / 1024;
console.log(`dist/server: ${ENTRIES.length} entry points, ${outputs.length} files, ${kb.toFixed(0)} KB`);
