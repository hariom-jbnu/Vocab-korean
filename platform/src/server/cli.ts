/**
 * How to run another command-line tool, worded for where this one runs:
 * `npm run backup --` from a source checkout, `node dist/server/backup.js`
 * from the bundle (npm start, Docker).
 */
const bundled = /[\\/]dist[\\/]server[\\/][^\\/]+\.js$/.test(process.argv[1] ?? '');

export function command(script: 'backup' | 'restore' | 'seed' | 'admin' | 'importKorean'): string {
  if (bundled) return `node dist/server/${script}.js`;
  return script === 'importKorean' ? 'npm run import:korean --' : `npm run ${script} --`;
}
