// Renders an episode with the 3D engine in headless Chromium.
// renderFrames(): one range of frames -> one mp4 (used by each GitHub Actions job)
// renderVideo():  splits into parallel parts on one machine (used by the local server)
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { FFMPEG, run } = require('./media');

let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { chromium = null; }

const ENGINE = 'file://' + path.resolve(__dirname, '..', 'engine', 'engine.html').replace(/\\/g, '/');
const BASE_ARGS = ['--allow-file-access-from-files', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader'];

// launch a browser that really has WebGL2. On a PC with a graphics card (e.g. RTX) it uses the GPU;
// on servers it falls back to software rendering.
let GPU_NAME = '';
async function launchBrowser() {
  if (!chromium) throw new Error('Playwright مش متسطب.');
  const win = process.platform === 'win32', mac = process.platform === 'darwin';
  const gpu = ['--enable-gpu', '--use-angle=' + (win ? 'd3d11' : mac ? 'metal' : 'default')];
  const tries = [{ channel: 'chromium', args: BASE_ARGS.concat(gpu) }, { args: BASE_ARGS.concat(gpu) }, { args: BASE_ARGS },
    { args: BASE_ARGS.concat(['--use-angle=swiftshader', '--use-gl=angle']) }, { args: BASE_ARGS.concat(['--use-gl=swiftshader']) }];
  for (const opt of tries) {
    let b; try { b = await chromium.launch(opt); } catch (e) { continue; }
    const p = await b.newPage();
    const info = await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); if (!g) return null;
      const d = g.getExtension('WEBGL_debug_renderer_info'); return d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'webgl2'; });
    await p.close();
    if (info) { if (GPU_NAME !== info) { GPU_NAME = info; console.log('🎮 الرندر على: ' + info); } return b; }
    await b.close();
  }
  throw new Error('المتصفح مفيهوش WebGL2، مش هينفع يرندر 3D.');
}
function gpuName() { return GPU_NAME; }

async function openEngine(browser, ep, w, h) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', e => console.error('[engine]', e.message));
  await page.goto(`${ENGINE}?w=${w}&h=${h}`);
  await page.evaluate(() => window.fontsReady());
  await page.evaluate(e => window.loadEpisode(e), ep);
  return page;
}

async function renderFrames({ browser, ep, w, h, fps, f0, f1, outFile, onFrame, shouldStop }) {
  const own = !browser; if (own) browser = await launchBrowser();
  try {
    const page = await openEngine(browser, ep, w, h);
    const ff = spawn(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(fps), outFile], { stdio: ['pipe', 'ignore', 'pipe'] });
    let ferr = ''; ff.stderr.on('data', d => ferr += d);
    const closed = new Promise((res, rej) => ff.on('close', c => c === 0 ? res() : rej(new Error('ffmpeg: ' + ferr.slice(-400)))));
    for (let f = f0; f < f1; f++) {
      if (shouldStop && shouldStop()) { ff.stdin.end(); throw new Error('اتلغى'); }
      const b64 = await page.evaluate(([t, q]) => window.grab(t, q), [f / fps, 0.92]);
      if (!ff.stdin.write(Buffer.from(b64, 'base64'))) await new Promise(r => ff.stdin.once('drain', r));
      onFrame && onFrame(f - f0 + 1, f1 - f0);
    }
    ff.stdin.end(); await closed; await page.close();
  } finally { if (own) await browser.close(); }
  return outFile;
}

async function concat(files, outFile, tmpDir) {
  const list = path.join(tmpDir, 'list_' + path.basename(outFile) + '.txt');
  fs.writeFileSync(list, files.map(f => `file '${path.resolve(f).replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
  await run(['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', outFile]);
}

async function renderVideo({ ep, w, h, fps, start, end, outFile, workers, onProgress, tmpDir, shouldStop }) {
  const F0 = Math.round(start * fps), F1 = Math.max(F0 + 1, Math.round(end * fps)), total = F1 - F0;
  const n = Math.max(1, Math.min(workers, Math.ceil(total / 60))), per = Math.ceil(total / n);
  const browser = await launchBrowser(); const done = new Array(n).fill(0); const files = [];
  try {
    await Promise.all(Array.from({ length: n }, async (_, k) => {
      const f0 = F0 + k * per, f1 = Math.min(F1, f0 + per); if (f1 <= f0) return;
      files[k] = path.join(tmpDir, `chunk_${w}x${h}_${String(k).padStart(3, '0')}.mp4`);
      await renderFrames({ browser, ep, w, h, fps, f0, f1, outFile: files[k], shouldStop,
        onFrame: (i, tot) => { done[k] = i / tot; if (i % 10 === 0) onProgress && onProgress(done.reduce((a, b) => a + b, 0) / n, done.slice()); } });
    }));
  } finally { await browser.close(); }
  onProgress && onProgress(1, done.map(() => 1));
  await concat(files.filter(Boolean), outFile, tmpDir);
  files.filter(Boolean).forEach(f => { try { fs.unlinkSync(f); } catch (e) {} });
  return outFile;
}

async function mux(video, audio, out, dur) {
  const args = ['-y', '-loglevel', 'error', '-i', video, '-i', audio];
  if (dur) args.push('-t', dur.toFixed(3));
  args.push('-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out);
  await run(args);
}

// Sound design: effects + ambience + music bed under the voice (scripts/sound_mix.py). Falls back to the plain voice.
async function soundMix(epFile, voice, outWav, sound = {}) {
  const py = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const args = [path.join(__dirname, '..', 'scripts', 'sound_mix.py'), epFile, voice, outWav];
  if (sound.music === false) args.push('--no-music');
  if (sound.sfx === false) args.push('--no-sfx', '--no-amb');
  try {
    await new Promise((res, rej) => { const p = spawn(py, args, { env: { ...process.env, FFMPEG }, stdio: ['ignore', 'inherit', 'pipe'] }); let err = '';
      p.stderr.on('data', d => err += d); p.on('error', rej); p.on('close', c => c === 0 ? res() : rej(new Error(err.slice(-400) || 'exit ' + c))); });
    return outWav; } catch (e) { console.error('sound mix skipped:', e.message); return voice; }
}

function defaultWorkers() { return Math.max(2, Math.min(4, Math.floor(os.cpus().length / 2))); }

module.exports = { soundMix, renderVideo, renderFrames, concat, mux, defaultWorkers, launchBrowser, gpuName };
