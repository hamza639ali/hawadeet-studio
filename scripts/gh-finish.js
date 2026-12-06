// Step 3 on GitHub: join the rendered parts, add the voice, write captions.
const fs = require('fs');
const path = require('path');
const { ROOT, epDir, findAudio, summary } = require('./gh-common');
const { concat, mux, soundMix } = require('../lib/render');

function toSrt(caps) {
  const f = t => { const ms = Math.round(t * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
  return (caps || []).map((c, i) => `${i + 1}\n${f(c.s)} --> ${f(c.e)}\n${c.text}\n`).join('\n');
}

(async () => {
  const name = process.argv[2]; const chunksDir = process.argv[3] || path.join(ROOT, 'out');
  const dir = epDir(name); const ep = JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8'));
  const audio = path.join(dir, findAudio(dir));
  const final = path.join(ROOT, 'final'); fs.mkdirSync(final, { recursive: true });
  const all = fs.readdirSync(chunksDir).filter(f => /^chunk-[hv]-\d+\.mp4$/.test(f)).sort();
  const pick = fmt => all.filter(f => f.startsWith(`chunk-${fmt}-`)).map(f => path.join(chunksDir, f));
  const hFiles = pick('h'), vFiles = pick('v');
  if (!hFiles.length && !vFiles.length) throw new Error('مفيش أجزاء رندر');
  const mixed = await soundMix(path.join(dir, 'episode.json'), audio, path.join(final, 'mix.wav'), ep.sound || {});
  if (hFiles.length) { await concat(hFiles, path.join(final, 'h_video.mp4'), final); await mux(path.join(final, 'h_video.mp4'), mixed, path.join(final, 'horizontal.mp4')); }
  if (vFiles.length) { await concat(vFiles, path.join(final, 'v_video.mp4'), final); await mux(path.join(final, 'v_video.mp4'), mixed, path.join(final, 'short.mp4'), ep.shortEnd); }
  fs.writeFileSync(path.join(final, 'captions.srt'), toSrt(ep.captions));
  fs.copyFileSync(path.join(dir, 'episode.json'), path.join(final, 'episode.json'));
  ['h_video.mp4', 'v_video.mp4', 'mix.wav'].forEach(f => { try { fs.unlinkSync(path.join(final, f)); } catch (e) {} });
  fs.readdirSync(final).filter(f => f.startsWith('list_')).forEach(f => fs.unlinkSync(path.join(final, f)));
  if (!process.env.QUIET) summary(`### ✔ خلصت: ${ep.title}\nالفيديوهات في صفحة **Releases** في المستودع.`);
  console.log('✔ final:', fs.readdirSync(final).join(', '));
})().catch(e => { console.error('❌ ' + e.message); process.exit(1); });
