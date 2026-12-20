// Assemble the static site in dist/: the page from site/, the runtime shim, d3 and the data files.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const datasets = readFileSync(join(root, 'site/data/datasets.json'), 'utf8');
const params = readFileSync(join(root, 'site/data/params.json'), 'utf8');
JSON.parse(datasets); JSON.parse(params); // fail the build on bad JSON

// The page was written for an app that saves holdings to the user's account; here they stay in this browser and, once set up, sync to the site's own storage.
const page = readFileSync(join(root, 'site/page.html'), 'utf8')
  .replace('Holdings you add here are saved to your account and only you can see them.', '<span data-sync-status>Holdings and cash are saved in this browser only.</span>');
const html = readFileSync(join(root, 'runtime/shell.html'), 'utf8')
  .replace('/*DATASETS*/', datasets.trim())
  .replace('/*PARAMS*/', params.trim())
  .replace('<!--PAGE-->', page);
writeFileSync(join(out, 'index.html'), html);

for (const f of ['portfolio.css', 'signals.js', 'mood.js', 'options.js', 'chart.js']) cpSync(join(root, 'site', f), join(out, f));
for (const f of ['dash-lite.js', 'base.css']) cpSync(join(root, 'runtime', f), join(out, f));
writeFileSync(join(out, 'portfolio.js'), readFileSync(join(root, 'site/portfolio.js'), 'utf8')
  .replace('only you can see what you save here.', 'only you can open them.'));
cpSync(join(root, 'site/data'), join(out, 'data'), { recursive: true });
cpSync(join(root, 'node_modules/d3/dist/d3.min.js'), join(out, 'd3.min.js'));

// Keep search engines and caches away from a private site.
writeFileSync(join(out, '_headers'), '/*\n  X-Robots-Tag: noindex, nofollow\n  Cache-Control: no-store\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n');
writeFileSync(join(out, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
console.log('Built dist/');
