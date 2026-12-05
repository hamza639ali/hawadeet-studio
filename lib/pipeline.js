// Episode pipeline: transcribe -> direct -> render horizontal -> render short -> mux.
const fs = require('fs');
const path = require('path');
const { probeDuration } = require('./media');
const { transcribe, pickShortEnd } = require('./transcribe');
const { direct, validate } = require('./director');
const { soundMix, renderVideo, mux, defaultWorkers, gpuName } = require('./render');
const STORE = require('./store');

const DATA = path.resolve(__dirname, '..', 'data');
const EPS = path.join(DATA, 'episodes');
fs.mkdirSync(EPS, { recursive: true });

const SETTINGS_FILE = path.join(DATA, 'settings.json');
const DEFAULTS = { useOllama: true, ollamaModel: 'auto', groqDirector: false, groqKey: '', geminiKey: '', openrouterKey: '', openrouterModel: 'openrouter/free', geminiModel: 'auto', groqModel: 'openai/gpt-oss-120b', lang: 'ar', fps: 30, workers: 0, shortMin: 40, shortMax: 50, capColor: '#FFC21A', quality: '1080' };
function getSettings() { let s = { ...DEFAULTS }; try { s = { ...s, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) }; } catch (e) {} if (!s.geminiKey && process.env.GEMINI_API_KEY) s.geminiKey = process.env.GEMINI_API_KEY; if (!s.groqKey && process.env.GROQ_API_KEY) s.groqKey = process.env.GROQ_API_KEY; if (!s.openrouterKey && process.env.OPENROUTER_API_KEY) s.openrouterKey = process.env.OPENROUTER_API_KEY; return s; }
function saveSettings(s) { const cur = getSettings(); const next = { ...cur, ...s }; fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2)); return next; }

const dir = id => path.join(EPS, id);
function readJ(id, f, d) { try { return JSON.parse(fs.readFileSync(path.join(dir(id), f), 'utf8')); } catch (e) { return d; } }
function writeJ(id, f, v) { fs.writeFileSync(path.join(dir(id), f), JSON.stringify(v, null, 2)); }

const RUNNING = new Map(); // id -> {stop:boolean}
// after a restart, anything left "running" was interrupted
for (const d of fs.readdirSync(EPS)) { try { const f = path.join(EPS, d, 'state.json'); const s = JSON.parse(fs.readFileSync(f, 'utf8')); if (s.status === 'running' || s.status === 'queued') { s.status = 'stopped'; s.error = 'الاستوديو اتقفل والحلقة شغالة. دوس "كمّل من الرندر".'; fs.writeFileSync(f, JSON.stringify(s, null, 2)); } } catch (e) {} }

function setState(id, patch) { const s = { ...readJ(id, 'state.json', {}), ...patch, updated: Date.now() }; writeJ(id, 'state.json', s); return s; }
function log(id, msg) { const s = readJ(id, 'state.json', {}); const l = (s.log || []).concat([`[${new Date().toLocaleTimeString('en-GB')}] ${msg}`]).slice(-200); setState(id, { log: l }); console.log(`[${id}] ${msg}`); }

function listEpisodes() {
  return fs.readdirSync(EPS).filter(d => fs.existsSync(path.join(EPS, d, 'state.json'))).map(d => readJ(d, 'state.json', {})).sort((a, b) => (b.created || 0) - (a.created || 0));
}

function createEpisode({ title, script, notes, audioName, audioBase64, style }) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  fs.mkdirSync(dir(id), { recursive: true });
  const ext = (path.extname(audioName || '') || '.mp3').toLowerCase().replace(/[^.a-z0-9]/g, '');
  const audio = 'voice' + ext;
  fs.writeFileSync(path.join(dir(id), audio), Buffer.from(audioBase64, 'base64'));
  writeJ(id, 'input.json', { title, script: script || '', notes: notes || '', audio, style: style || '3d' });
  setState(id, { id, title: title || 'حلقة من غير اسم', status: 'queued', step: 0, progress: 0, created: Date.now(), log: [] });
  STORE.push(id, dir(id), ['input.json', 'state.json', audio]);
  return id;
}

const STEPS = ['transcribe', 'direct', 'render_h', 'render_v', 'mux'];

async function runEpisode(id, from = 'transcribe') {
  if (RUNNING.has(id)) return;
  const ctl = { stop: false }; RUNNING.set(id, ctl);
  const L = m => log(id, m);
  const S = getSettings();
  const inp = readJ(id, 'input.json', {});
  const audio = path.join(dir(id), inp.audio);
  const tmp = path.join(dir(id), 'tmp'); fs.mkdirSync(tmp, { recursive: true });
  const startIdx = Math.max(0, STEPS.indexOf(from));
  const big = S.quality === '720' ? [1280, 720] : [1920, 1080];
  const workers = S.workers > 0 ? S.workers : defaultWorkers();
  try {
    setState(id, { status: 'running', error: null });
    let ep = readJ(id, 'episode.json', null);
    const duration = await probeDuration(audio);
    if (startIdx <= 0 || !ep) {
      setState(id, { step: 0, stepName: 'transcribe', progress: 0 }); L(`بدأ تفريغ الصوت (${duration.toFixed(1)} ثانية)...`);
      const tr = await transcribe({ audio, duration, script: inp.script, settings: S, log: L });
      const shortEnd = pickShortEnd(tr.captions, tr.silences, duration, S.shortMin, S.shortMax);
      ep = { title: inp.title, duration, captions: tr.captions, words: tr.words.length, transcribedBy: tr.source, shortEnd, capColor: S.capColor, scenes: [] };
      writeJ(id, 'episode.json', ep);
      L(`التفريغ خلص: ${tr.words.length} كلمة، ${tr.captions.length} سطر كابشن. الشورت هيقف عند ${shortEnd.toFixed(1)} ث.`);
    }
    if (startIdx <= 1 || !ep.scenes || !ep.scenes.length) {
      setState(id, { step: 1, stepName: 'direct', progress: 0 }); L('المخرج بيقرا الحدوتة...');
      const d = await direct({ captions: ep.captions, duration, title: inp.title, notes: inp.notes, shortEnd: ep.shortEnd, settings: S, log: L });
      ep.scenes = d.scenes; ep.directedBy = d.by; writeJ(id, 'episode.json', ep);
      if (d.fixes && d.fixes.length) L('الفحص بدّل: ' + [...new Set(d.fixes)].slice(0, 6).join('، '));
    }
    ep.capColor = S.capColor;
    const fps = +S.fps || 30;
    setState(id, { step: 2, stepName: 'render_h', progress: 0 }); L(`رندر الحلقة العرضي ${big[0]}x${big[1]} على ${workers} أجزاء...`);
    const hv = path.join(tmp, 'h_video.mp4');
    await renderVideo({ ep, w: big[0], h: big[1], fps, start: 0, end: duration, outFile: hv, workers, tmpDir: tmp, shouldStop: () => ctl.stop,
      onProgress: (p, parts) => setState(id, { progress: p, parts }) });
    L('الرندر شغال على: ' + (gpuName() || '?'));
    L('العرضي خلص. رندر الشورت الطولي...');
    setState(id, { step: 3, stepName: 'render_v', progress: 0, parts: null });
    const vv = path.join(tmp, 'v_video.mp4');
    await renderVideo({ ep, w: big[1], h: big[0], fps, start: 0, end: ep.shortEnd, outFile: vv, workers, tmpDir: tmp, shouldStop: () => ctl.stop,
      onProgress: (p, parts) => setState(id, { progress: p, parts }) });
    setState(id, { step: 4, stepName: 'mux', progress: 0, parts: null }); L('بيركّب الصوت...');
    const epf = path.join(tmp, 'ep_sound.json'); fs.writeFileSync(epf, JSON.stringify(ep));
    const mixed = await soundMix(epf, audio, path.join(tmp, 'mix.wav'), { music: S.music !== false, sfx: S.sfx !== false });
    await mux(hv, mixed, path.join(dir(id), 'horizontal.mp4'));
    await mux(vv, mixed, path.join(dir(id), 'short.mp4'), ep.shortEnd);
    fs.writeFileSync(path.join(dir(id), 'captions.srt'), toSrt(ep.captions));
    try { fs.unlinkSync(hv); fs.unlinkSync(vv); } catch (e) {}
    setState(id, { status: 'done', step: 5, progress: 1, outputs: { horizontal: 'horizontal.mp4', short: 'short.mp4', srt: 'captions.srt' }, duration, shortEnd: ep.shortEnd, scenes: ep.scenes.length, finished: Date.now() });
    L('خلصت! الفيديوهين جاهزين.');
    if (STORE.enabled()) { L('بيحفظ الحلقة في التخزين الخاص...'); await STORE.push(id, dir(id), ['state.json', 'episode.json', 'input.json', 'horizontal.mp4', 'short.mp4', 'captions.srt']); }
  } catch (e) {
    console.error(e); L('❌ ' + e.message); setState(id, { status: ctl.stop ? 'stopped' : 'error', error: e.message }); STORE.push(id, dir(id), ['state.json', 'episode.json']);
  } finally { RUNNING.delete(id); }
}

function stopEpisode(id) { const c = RUNNING.get(id); if (c) c.stop = true; }

function updateScenes(id, scenes) {
  const ep = readJ(id, 'episode.json', null); if (!ep) throw new Error('الحلقة مش موجودة');
  const v = validate({ scenes }, ep.duration, ep.captions); if (!v) throw new Error('المشاهد مش سليمة');
  ep.scenes = v.scenes; writeJ(id, 'episode.json', ep); return ep;
}
function updateNotes(id, notes) { const inp = readJ(id, 'input.json', {}); inp.notes = notes; writeJ(id, 'input.json', inp); }

function toSrt(caps) {
  const f = t => { const ms = Math.round(t * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
  return (caps || []).map((c, i) => `${i + 1}\n${f(c.s)} --> ${f(c.e)}\n${c.text}\n`).join('\n');
}

function deleteEpisode(id) { stopEpisode(id); fs.rmSync(dir(id), { recursive: true, force: true }); }

module.exports = { STORE, EPS, getSettings, saveSettings, listEpisodes, createEpisode, runEpisode, stopEpisode, updateScenes, updateNotes, deleteEpisode, readJ, dir };
