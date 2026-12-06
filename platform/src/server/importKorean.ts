/**
 * npm run import:korean                  import ../data/plan (the Korean app's word list)
 * npm run import:korean -- --from <dir>  import another folder of day-NN.txt / fill-NN.txt files
 * npm run import:korean -- --no-parts    only the full 2,000-word deck, no per-day decks
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { command } from './cli';
import { loadConfig } from './config';
import { PLAN_DIR } from './paths';
import { createContainer } from './container';
import { importKoreanLibrary, readPlanFolder } from './library/korean';

const args = process.argv.slice(2);
const fromIdx = args.indexOf('--from');
if (fromIdx >= 0 && !args[fromIdx + 1]) {
  console.error(`Usage: ${command('importKorean')} --from <folder>`);
  process.exit(1);
}
const dir = fromIdx >= 0 ? resolve(args[fromIdx + 1]) : PLAN_DIR;
if (!existsSync(dir)) {
  console.error(`No word list at ${dir}. Pass --from <folder>.`);
  process.exit(1);
}

const config = loadConfig();
const c = createContainer({ dbFile: config.dbFile, mediaDir: config.mediaDir });
try {
  const report = await importKoreanLibrary(c, readPlanFolder(dir), { parts: !args.includes('--no-parts') });
  console.log(`Imported ${report.words} Korean words for /@${report.creator.slug}:`);
  for (const d of report.decks) console.log(`  ${d.code}  ${d.title} (${d.cards} cards, ${d.action})`);
  for (const p of report.problems) console.warn(`  ! ${p.part} line ${p.line}: ${p.message}`);
} finally {
  c.close();
}
