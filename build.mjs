// Builds the app into ./dist and copies index.html to the project root.
// Output is a classic (non-module) script so index.html works from file://.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('dist', { recursive: true });

// The "My database" converter runs in Web Workers; its URL carries a content hash too.
await build({
  entryPoints: ['src/localdbWorker.js'],
  bundle: true,
  format: 'iife',
  minify: true,
  target: ['es2020'],
  outfile: 'dist/localdb-worker.js',
  legalComments: 'eof',
});
const workerHash = createHash('sha256').update(readFileSync('dist/localdb-worker.js')).digest('hex').slice(0, 10);

await build({
  define: { WORKER_URL: JSON.stringify(`dist/localdb-worker.js?v=${workerHash}`) },
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  minify: true,
  target: ['es2020'],
  outfile: 'dist/app.js',
  legalComments: 'eof',
});

await build({
  entryPoints: ['src/style.css'],
  bundle: true,
  minify: true,
  outfile: 'dist/app.css',
  loader: { '.svg': 'dataurl', '.png': 'dataurl' },
});

// Stamp each asset link with a content hash, so browsers fetch the new files
// after an update instead of reusing a cached old copy.
const hash = (f) => createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 10);
const html = readFileSync('src/index.html', 'utf8')
  .replace('dist/app.js"', `dist/app.js?v=${hash('dist/app.js')}"`)
  .replace('dist/app.css"', `dist/app.css?v=${hash('dist/app.css')}"`);
writeFileSync('index.html', html);
console.log('Built dist/app.js, dist/localdb-worker.js, dist/app.css and index.html');
