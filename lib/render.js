// Renders an episode with the 3D engine in headless Chromium, in parallel chunks, then joins them.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { FFMPEG, run } = require('./media');

let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { chromium = null; }

const ENGINE = 'file://' + path.resolve(__dirname, '..', 'engine', 'engine.html').replace(/\\/g, '/');

async function renderVideo({ ep, w, h, fps, start, end, outFile, workers, onProgress, tmpDir, shouldStop }) {
  if (!chromium) throw new Error('Playwright مش متسطب. شغّل ملف التشغيل تاني علشان يسطبه.');
  const total = Math.max(1, Math.round((end - start) * fps));
  const n = Math.max(1, Math.min(workers, Math.ceil(total / 60)));
  const per = Math.ceil(total / n);
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-dev-shm-usage'] });
  const done = new Array(n).fill(0);
  const chunks = [];
  try {
    await Promise.all(Array.from({ length: n }, async (_, k) => {
      const f0 = k * per, f1 = Math.min(total, f0 + per); if (f1 <= f0) return;
      const file = path.join(tmpDir, `chunk_${w}x${h}_${String(k).padStart(3, '0')}.mp4`); chunks[k] = file;
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      page.on('pageerror', e => console.error('[engine]', e.message));
      await page.goto(`${ENGINE}?w=${w}&h=${h}`);
      await page.evaluate(() => window.fontsReady());
      await page.evaluate(e => window.loadEpisode(e), ep);
      const ff = spawn(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', file], { stdio: ['pipe', 'ignore', 'pipe'] });
      let ferr = ''; ff.stderr.on('data', d => ferr += d);
      const closed = new Promise((res, rej) => ff.on('close', c => c === 0 ? res() : rej(new Error('ffmpeg: ' + ferr.slice(-400)))));
      for (let f = f0; f < f1; f++) {
        if (shouldStop && shouldStop()) throw new Error('اتلغى');
        const b64 = await page.evaluate(([t, q]) => window.grab(t, q), [start + f / fps, 0.92]);
        if (!ff.stdin.write(Buffer.from(b64, 'base64'))) await new Promise(r => ff.stdin.once('drain', r));
        done[k] = f - f0 + 1;
        if (f % 10 === 0) onProgress && onProgress(done.reduce((a, b) => a + b, 0) / total, done.map((d, i) => d / Math.max(1, Math.min(total, (i + 1) * per) - i * per)));
      }
      ff.stdin.end(); await closed; await page.close();
    }));
  } finally { await browser.close(); }
  onProgress && onProgress(1, done.map(() => 1));
  const list = path.join(tmpDir, `list_${w}x${h}.txt`);
  fs.writeFileSync(list, chunks.filter(Boolean).map(f => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
  await run(['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', outFile]);
  chunks.filter(Boolean).forEach(f => { try { fs.unlinkSync(f); } catch (e) {} });
  return outFile;
}

async function mux(video, audio, out, dur) {
  const args = ['-y', '-loglevel', 'error', '-i', video, '-i', audio];
  if (dur) args.push('-t', dur.toFixed(3));
  args.push('-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out);
  await run(args);
}

function defaultWorkers() { return Math.max(1, Math.min(6, Math.floor(os.cpus().length / 2))); }

module.exports = { renderVideo, mux, defaultWorkers };
