// The sample's unit check: every module's selfTest() passes, and the database it was given opens and has `meta`.
import { readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

let failed = 0;
for (const name of readdirSync('src').filter((file) => file.endsWith('.js'))) {
  const module = await import(pathToFileURL(`src/${name}`).href);
  if (typeof module.selfTest === 'function' && module.selfTest() !== true) {
    console.error(`src/${name}: selfTest failed`);
    failed += 1;
  }
}
const db = new DatabaseSync(process.env.BP_DB);
db.prepare('select count(*) as n from meta').get();
db.close();
if (failed > 0) process.exit(1);
console.log('unit: ok');
