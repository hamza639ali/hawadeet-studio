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
  // animated shots (clips from Kaggle): turn each needed clip into frames stretched to the shot length
  { const { execFileSync } = require('child_process'); const FF = process.env.FFMPEG || 'ffmpeg'; const t0 = +f0 / fps - .5, t1 = +f1 / fps + .5;
    ep.scenes.forEach((sc, i) => { const clip = path.join(epDir(name), 'clips', String(i).padStart(3, '0') + '.mp4');
      if (!fs.existsSync(clip) || sc.end < t0 || sc.start > t1) return;
      const dur = Math.max(.3, sc.end - sc.start), d = path.join(epDir(name), 'frames', String(i).padStart(3, '0')); fs.mkdirSync(d, { recursive: true });
      try { const cd = parseFloat(execFileSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', clip]).toString()) || 2;
        execFileSync(FF, ['-v', 'error', '-y', '-i', clip, '-vf', `setpts=${(dur / cd).toFixed(4)}*PTS,fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h}`, '-q:v', '3', path.join(d, '%04d.jpg')]);
        const n = fs.readdirSync(d).filter(f => f.endsWith('.jpg')).length; if (n) sc.seq = { dir: `frames/${String(i).padStart(3, '0')}/`, n, fps };
      } catch (e) { console.log('⚠ clip ' + i + ': ' + e.message.slice(0, 120)); } }); }
  const outDir = path.join(ROOT, 'out'); fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `chunk-${fmt}-${String(k).padStart(3, '0')}.mp4`);
  const t0 = Date.now();
  await renderFrames({ ep, w, h, fps, f0: +f0, f1: +f1, outFile: out,
    onFrame: (i, n) => { if (i % 60 === 0 || i === n) console.log(`${fmt}#${k}: ${i}/${n} فريم · ${((Date.now() - t0) / 1000).toFixed(0)} ث`); } });
  console.log('✔ ' + out);
})().catch(e => { console.error('❌ ' + e.message); process.exit(1); });
