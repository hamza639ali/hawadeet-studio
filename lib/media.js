// ffmpeg helpers: duration, silence detection, encoding, muxing
const { spawn } = require('child_process');

let FFMPEG = 'ffmpeg';
try { const p = require('ffmpeg-static'); if (p) FFMPEG = p; } catch (e) { /* use system ffmpeg */ }

function run(args, { onStderr } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { const s = d.toString(); err += s; if (err.length > 200000) err = err.slice(-100000); if (onStderr) onStderr(s); });
    p.on('error', e => reject(new Error('ffmpeg مش متاح: ' + e.message)));
    p.on('close', code => code === 0 ? resolve(err) : reject(new Error('ffmpeg فشل (' + code + '): ' + err.slice(-600))));
  });
}

async function probeDuration(file) {
  let err = '';
  try { err = await run(['-hide_banner', '-i', file, '-f', 'null', '-']); } catch (e) { err = e.message; }
  const m = err.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  if (!m) throw new Error('مش قادر أقرا مدة الملف الصوتي');
  return (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
}

// returns speech regions [{s,e}] and silences [{s,e}]
async function silences(file, duration, noise = -35, minDur = 0.25) {
  const err = await run(['-hide_banner', '-i', file, '-af', `silencedetect=noise=${noise}dB:d=${minDur}`, '-f', 'null', '-']);
  const sil = []; let cur = null;
  for (const line of err.split('\n')) {
    let m = line.match(/silence_start:\s*([\d.]+)/); if (m) cur = { s: parseFloat(m[1]) };
    m = line.match(/silence_end:\s*([\d.]+)/); if (m && cur) { cur.e = parseFloat(m[1]); sil.push(cur); cur = null; }
  }
  if (cur) { cur.e = duration; sil.push(cur); }
  const speech = []; let t = 0;
  for (const s of sil) { if (s.s - t > 0.05) speech.push({ s: t, e: s.s }); t = s.e; }
  if (duration - t > 0.05) speech.push({ s: t, e: duration });
  return { sil, speech };
}

module.exports = { FFMPEG, run, probeDuration, silences };
