// Step 2 on GitHub (runs in many jobs at once): render one range of frames.
// usage: node scripts/gh-render-chunk.js <episode> <h|v> <k> <f0> <f1>
const fs = require('fs');
const path = require('path');
const { ROOT, config, dims, epDir } = require('./gh-common');
const { renderFrames } = require('../lib/render');

(async () => {
  const [name, fmt, k, f0, f1] = process.argv.slice(2);
  const cfg = config(); const [w, h] = dims(cfg, fmt); const fps = +cfg.fps || 30;
  const ep = JSON.parse(fs.readFileSync(path.join(epDir(name), 'episode.json'), 'utf8'));
  ep.imgBase = require('url').pathToFileURL(epDir(name)).href + '/';
  const outDir = path.join(ROOT, 'out'); fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `chunk-${fmt}-${String(k).padStart(3, '0')}.mp4`);
  const t0 = Date.now();
  await renderFrames({ ep, w, h, fps, f0: +f0, f1: +f1, outFile: out,
    onFrame: (i, n) => { if (i % 60 === 0 || i === n) console.log(`${fmt}#${k}: ${i}/${n} فريم · ${((Date.now() - t0) / 1000).toFixed(0)} ث`); } });
  console.log('✔ ' + out);
})().catch(e => { console.error('❌ ' + e.message); process.exit(1); });
