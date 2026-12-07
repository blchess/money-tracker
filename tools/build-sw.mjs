// Regenerates sw.js with the list of files to cache offline and a content hash as version.
// Run after any change:  node tools/build-sw.mjs
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
const root = new URL('..', import.meta.url).pathname;
const skip = /^(tests|tools|\.git|node_modules)(\/|$)|^(sw\.js|package\.json|README\.md|\.nojekyll)$|\.map$|LICENSE/;
const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); const r = relative(root, p); if (skip.test(r) || f.startsWith('.')) continue; statSync(p).isDirectory() ? walk(p) : files.push(r); } })(root);
files.sort();
const h = createHash('sha256'); for (const f of files) { h.update(f); h.update(readFileSync(join(root, f))); }
const version = h.digest('hex').slice(0, 10);
const tpl = readFileSync(join(root, 'tools/sw.template.js'), 'utf8');
writeFileSync(join(root, 'sw.js'), tpl.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['./', ...files], null, 1)));
console.log(`sw.js: ${files.length} files, version ${version}`);
