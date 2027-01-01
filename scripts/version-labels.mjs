// Puts a version label on every shared script a page loads
// (shared/app-menu.js?v=1a2b3c4d), so a refreshed page never runs an old saved
// copy. The label comes from the file's contents: it changes only when the
// file does. Run before every commit that touches shared/:
//   node scripts/version-labels.mjs          put the labels right
//   node scripts/version-labels.mjs --check  only say whether they are
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url), check = process.argv.includes('--check');
// Line endings differ between this computer and GitHub, so they don't count.
const label = file => createHash('sha256').update(readFileSync(new URL(file, root), 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 8);

let wrong = 0;
for (const page of readdirSync(root).filter(f => f.endsWith('.html'))) {
  const url = new URL(page, root), was = readFileSync(url, 'utf8');
  const now = was.replace(/(<script src=")(shared\/[\w.-]+\.js)(?:\?v=\w+)?(")/g, (all, a, file, b) => {
    if (!existsSync(new URL(file, root))) throw new Error(`${page} loads ${file}, which isn't there`);
    return `${a}${file}?v=${label(file)}${b}`;
  });
  if (now === was) continue;
  wrong++;
  console.log(`${check ? 'out of date' : 'updated'}: ${page}`);
  if (!check) writeFileSync(url, now);
}
if (!wrong) console.log('All labels are right.');
if (check && wrong) process.exit(1);
