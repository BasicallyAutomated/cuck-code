// The sample's size budget: no file a budget names may pass its line count.
import { readdirSync, readFileSync } from 'node:fs';

const budgets = JSON.parse(readFileSync('budgets.json', 'utf8'));
let over = 0;
for (const [glob, max] of Object.entries(budgets)) {
  const [dir, pattern] = glob.split('/');
  const suffix = pattern.replace('*', '');
  for (const name of readdirSync(dir).filter((file) => file.endsWith(suffix))) {
    const lines = readFileSync(`${dir}/${name}`, 'utf8').split('\n').length;
    if (lines > max) {
      console.error(`${dir}/${name}: ${lines} lines, over the budget of ${max}`);
      over += 1;
    }
  }
}
if (over > 0) process.exit(1);
console.log('budgets: ok');
